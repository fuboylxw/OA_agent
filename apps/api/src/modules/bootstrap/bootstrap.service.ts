import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { CreateBootstrapJobDto } from './dto/create-bootstrap-job.dto';
import axios from 'axios';
import { WorkerAvailabilityService } from './worker-availability.service';
import { BootstrapRecoveryService } from './bootstrap-recovery.service';
import {
  hasAnyBootstrapPageFlowSourceType,
  hasPageFlowNetworkRequest,
  isDirectLinkPageFlowDefinition,
  parsePageFlowDefinitions,
} from '@uniflow/shared-types';
import { TextGuideLlmParserService } from './text-guide-llm-parser.service';
import { normalizeIdentityScope } from '../common/identity-scope.util';
import {
  buildPageAutomationFlowBundle,
  buildPageAutomationFlowBundleFromStructuredGuideDocument,
  parseStructuredTextGuideDocument,
  type StructuredGuideDocument,
} from '../process-library/process-library-authoring.util';

type BootstrapAccessMode = 'backend_api' | 'direct_link' | 'text_guide';
type InternalBootstrapMode = 'api_only' | 'page_flow_only' | 'hybrid';
type RawPageSourceType = 'page_source_raw';
type StructuredPageSourceType = 'page_source_structured';

const SSRF_BLOCKED_PATTERNS = [
  /^https?:\/\/169\.254\./,
  /^https?:\/\/10\./,
  /^https?:\/\/172\.(1[6-9]|2\d|3[01])\./,
  /^https?:\/\/192\.168\./,
  /^https?:\/\/127\./,
  /^https?:\/\/0\./,
  /^https?:\/\/localhost/i,
  /^https?:\/\/\[::1\]/,
  /^https?:\/\/\[fc/i,
  /^https?:\/\/\[fd/i,
  /^https?:\/\/\[fe80:/i,
];

function assertNotInternalUrl(url: string): void {
  for (const pattern of SSRF_BLOCKED_PATTERNS) {
    if (pattern.test(url)) {
      throw new BadRequestException('不允许访问内部网络地址');
    }
  }
}

const BOOTSTRAP_SENSITIVE_AUTH_KEYS = new Set([
  'username',
  'password',
  'token',
  'appSecret',
  'accessToken',
  'refreshToken',
  'secret',
  'serviceToken',
  'ticketHeaderValue',
]);

const ACCESS_MODE_TO_BOOTSTRAP_MODE: Record<BootstrapAccessMode, InternalBootstrapMode> = {
  backend_api: 'api_only',
  direct_link: 'page_flow_only',
  text_guide: 'page_flow_only',
};

@Injectable()
export class BootstrapService {
  private readonly logger = new Logger(BootstrapService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly workerAvailabilityService: WorkerAvailabilityService,
    private readonly textGuideLlmParserService: TextGuideLlmParserService,
    private readonly bootstrapRecoveryService: BootstrapRecoveryService,
  ) {}

  async createJob(dto: CreateBootstrapJobDto & { createdByUserId?: string | null }) {
    await this.workerAvailabilityService.assertBootstrapWorkerAvailable();

    const tenantId = (dto.tenantId || process.env.DEFAULT_TENANT_ID || '').trim();
    if (!tenantId) {
      throw new BadRequestException('缺少租户标识');
    }
    const selectedConnector = dto.connectorId
      ? await this.prisma.connector.findFirst({
          where: {
            id: dto.connectorId,
            tenantId,
          },
          select: {
            id: true,
            name: true,
            baseUrl: true,
            identityScope: true,
            authConfig: true,
          },
        })
      : null;
    if (dto.connectorId && !selectedConnector) {
      throw new NotFoundException('所属连接器不存在');
    }

    const effectiveName = (selectedConnector?.name || dto.name || '').trim() || undefined;
    const effectiveOaUrl = (selectedConnector?.baseUrl || dto.oaUrl || '').trim() || undefined;
    const requestedIdentityScope = typeof dto.identityScope === 'string' ? dto.identityScope.trim() : '';
    const effectiveIdentityScope = normalizeIdentityScope(selectedConnector?.identityScope || dto.identityScope);
    if (!selectedConnector && !effectiveOaUrl) {
      throw new BadRequestException('创建新连接器时必须提供系统网址');
    }
    if (!selectedConnector && !requestedIdentityScope) {
      throw new BadRequestException('创建新连接器时必须指定适用身份范围');
    }
    const now = new Date();
    const accessMode = this.resolveAccessMode({
      accessMode: dto.accessMode,
      bootstrapMode: dto.bootstrapMode,
      pageFlowContent: dto.pageFlowContent,
    });
    const normalizedRpaContent = dto.pageFlowContent
      ? await this.preparePageAutomationSource(dto.pageFlowContent, {
          accessMode,
          connectorName: effectiveName,
          oaUrl: effectiveOaUrl,
          platformConfig: dto.platformConfig,
        })
      : null;
    const hasDeclaredApiSource = Boolean(dto.apiDocContent || dto.apiDocUrl);
    const hasDeclaredRpaSource = Boolean(normalizedRpaContent?.hasRuntimeUsableSource);

    this.validateAccessModeSelection({
      accessMode,
      hasApiSource: hasDeclaredApiSource,
      hasRpaSource: hasDeclaredRpaSource,
    });

    let apiDocContent = dto.apiDocContent;
    if (dto.apiDocUrl && !apiDocContent) {
      assertNotInternalUrl(dto.apiDocUrl);
      try {
        const response = await axios.get(dto.apiDocUrl, { timeout: 30000 });
        apiDocContent = typeof response.data === 'string'
          ? response.data
          : JSON.stringify(response.data);
        this.logger.log(`Successfully fetched API doc from ${dto.apiDocUrl}, length: ${apiDocContent.length}`);
      } catch (error: any) {
        this.logger.warn(`Failed to fetch API doc from ${dto.apiDocUrl}: ${error.message}`);
        throw new BadRequestException(`获取接口文档失败: ${error.message}`);
      }
    }

    const bootstrapMode = this.resolveBootstrapMode({
      accessMode,
      bootstrapMode: dto.bootstrapMode as InternalBootstrapMode | undefined,
      hasApiSource: Boolean(apiDocContent || dto.apiDocUrl),
      hasRpaSource: hasDeclaredRpaSource,
    });

    if (!apiDocContent && !effectiveOaUrl && !normalizedRpaContent?.hasRuntimeUsableSource) {
      throw new BadRequestException('请提供接口文档、OA 地址或页面流程内容');
    }

    const inheritedAuthConfig = selectedConnector?.authConfig
      && typeof selectedConnector.authConfig === 'object'
      && !Array.isArray(selectedConnector.authConfig)
      ? (selectedConnector.authConfig as Record<string, any>)
      : undefined;
    const normalizedAuthConfig = dto.authConfig !== undefined
      ? this.normalizeAuthConfig(dto.authConfig)
      : this.normalizeAuthConfig(inheritedAuthConfig);
    const runtimeConfig = {
      ...(normalizedAuthConfig || {}),
      ...(dto.platformConfig ? { platformConfig: dto.platformConfig } : {}),
      ...(accessMode ? { accessMode } : {}),
      bootstrapMode,
    };
    const authConfig = Object.keys(runtimeConfig).length > 0 || dto.authType
      ? { ...(dto.authType ? { authType: dto.authType } : {}), ...runtimeConfig }
      : null;

    const job = await this.prisma.bootstrapJob.create({
      data: {
        tenantId,
        createdByUserId: dto.createdByUserId || null,
        connectorId: selectedConnector?.id,
        name: effectiveName,
        identityScope: effectiveIdentityScope,
        status: 'CREATED',
        currentStage: 'CREATED',
        stageStartedAt: now,
        lastHeartbeatAt: now,
        oaUrl: effectiveOaUrl,
        openApiUrl: dto.apiDocUrl,
        authConfig: authConfig ?? undefined,
      },
    });

    if (effectiveOaUrl) {
      await this.prisma.bootstrapSource.create({
        data: {
          bootstrapJobId: job.id,
          sourceType: 'oa_url',
          sourceUrl: effectiveOaUrl,
        },
      });
    }

    if (dto.apiDocUrl) {
      await this.prisma.bootstrapSource.create({
        data: {
          bootstrapJobId: job.id,
          sourceType: 'openapi',
          sourceUrl: dto.apiDocUrl,
        },
      });
    }

    if (apiDocContent) {
      await this.prisma.bootstrapSource.create({
        data: {
          bootstrapJobId: job.id,
          sourceType: dto.apiDocType || 'openapi',
          sourceContent: apiDocContent,
          metadata: {
            docType: dto.apiDocType || 'openapi',
            docUrl: dto.apiDocUrl,
            accessMode: accessMode || null,
            bootstrapMode,
          },
        },
      });
    }

    if (dto.pageFlowContent?.trim()) {
      await this.prisma.bootstrapSource.create({
        data: {
          bootstrapJobId: job.id,
          sourceType: this.resolveRawPageSourceType(),
          sourceContent: dto.pageFlowContent,
          metadata: {
            accessMode: accessMode || null,
            bootstrapMode,
            platformConfig: dto.platformConfig || null,
          },
        },
      });
    }

    if (normalizedRpaContent?.structuredGuide) {
      await this.prisma.bootstrapSource.create({
        data: {
          bootstrapJobId: job.id,
          sourceType: this.resolveStructuredPageSourceType(),
          sourceContent: normalizedRpaContent.compiledBundleContent
            || JSON.stringify(normalizedRpaContent.structuredGuide),
          metadata: {
            accessMode: accessMode || null,
            bootstrapMode,
            platformConfig: dto.platformConfig || null,
            sourceMaturity: normalizedRpaContent.sourceMaturity || null,
            containsExecutableDefinitions: normalizedRpaContent.containsExecutableDefinitions === true,
          },
        },
      });
    }

    await this.bootstrapRecoveryService.enqueueBootstrapJob(job.id, 'CREATED');

    const created = await this.prisma.bootstrapJob.findUnique({
      where: { id: job.id },
    });
    return this.sanitizeBootstrapJob(created);
  }

  async getJob(id: string, tenantId: string) {
    const job = await this.prisma.bootstrapJob.findFirst({
      where: { id, tenantId },
      include: {
        sources: true,
        reports: true,
        flowIRs: true,
        fieldIRs: true,
        ruleIRs: true,
        permissionIRs: true,
        adapterBuilds: true,
        repairAttempts: {
          orderBy: [
            { flowCode: 'asc' },
            { attemptNo: 'desc' },
          ],
        },
        replayCases: {
          include: {
            replayResults: true,
          },
        },
      },
    });
    return this.sanitizeBootstrapJob(job);
  }

  async listJobs(tenantId: string) {
    const jobs = await this.prisma.bootstrapJob.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        tenantId: true,
        connectorId: true,
        name: true,
        identityScope: true,
        status: true,
        currentStage: true,
        stageStartedAt: true,
        lastHeartbeatAt: true,
        stalledReason: true,
        lastError: true,
        oaUrl: true,
        openApiUrl: true,
        queueJobId: true,
        createdAt: true,
        updatedAt: true,
        authConfig: true,
      },
    });
    return jobs.map((job) => this.sanitizeBootstrapJob(job));
  }

  async getReport(jobId: string, tenantId: string) {
    return this.prisma.bootstrapReport.findFirst({
      where: {
        bootstrapJobId: jobId,
        bootstrapJob: {
          tenantId,
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async reactivate(
    jobId: string,
    tenantId: string,
    mode: 'reuse' | 'new',
    newDoc?: {
      apiDocContent?: string;
      apiDocUrl?: string;
      apiDocType?: string;
      pageFlowContent?: string;
      pageFlowSourceType?: string;
      platformConfig?: Record<string, any>;
      accessMode?: BootstrapAccessMode;
      bootstrapMode?: InternalBootstrapMode;
      oaUrl?: string;
      identityScope?: 'teacher' | 'student' | 'both';
      authConfig?: Record<string, any>;
    },
    actor?: {
      userId?: string | null;
    },
  ) {
    const job = await this.prisma.bootstrapJob.findFirst({
      where: { id: jobId, tenantId },
      include: { sources: true },
    });

    if (!job) throw new NotFoundException('初始化任务不存在');

    if (job.connectorId && job.status === 'PUBLISHED') {
      throw new BadRequestException('当前初始化任务绑定的连接器仍然存在，无需重新激活');
    }

    const shouldPreserveConnectorId = Boolean(
      job.connectorId
      && job.status !== 'PUBLISHED'
      && job.status !== 'CONNECTOR_DELETED',
    );

    let docUrlToPersist = job.openApiUrl;
    const existingAuthConfig = ((job.authConfig as Record<string, any> | null) || {});
    const nextIdentityScope = normalizeIdentityScope(newDoc?.identityScope || job.identityScope);
    const currentAccessMode = this.resolveAccessMode({
      accessMode: existingAuthConfig.accessMode,
      bootstrapMode: existingAuthConfig.bootstrapMode,
      currentPageFlowSources: job.sources || [],
    });
    const requestedAccessMode = this.resolveAccessMode({
      accessMode: newDoc?.accessMode,
      bootstrapMode: newDoc?.bootstrapMode,
      currentAccessMode,
      currentBootstrapMode: existingAuthConfig.bootstrapMode,
      pageFlowContent: newDoc?.pageFlowContent,
      currentPageFlowSources: mode === 'reuse' ? (job.sources || []) : undefined,
    });
    const reusableHasApiSource = this.hasHistoricalApiSource(job.sources || []) || Boolean(job.openApiUrl);
    const reusableHasRpaSource = this.hasReusablePageFlowSource(job.sources || []);
    const normalizedRpaContent = newDoc?.pageFlowContent
      ? await this.preparePageAutomationSource(newDoc.pageFlowContent, {
          accessMode: requestedAccessMode,
          connectorName: job.name || newDoc?.oaUrl || 'Page flow',
          oaUrl: newDoc?.oaUrl || job.oaUrl || undefined,
          platformConfig: newDoc?.platformConfig,
        })
      : null;
    let nextBootstrapMode = this.resolveBootstrapMode({
      accessMode: requestedAccessMode,
      bootstrapMode: newDoc?.bootstrapMode,
      hasApiSource: mode === 'reuse'
        ? reusableHasApiSource
        : Boolean(newDoc?.apiDocContent || newDoc?.apiDocUrl),
      hasRpaSource: mode === 'reuse'
        ? reusableHasRpaSource
        : Boolean(normalizedRpaContent?.hasRuntimeUsableSource),
      currentBootstrapMode: existingAuthConfig.bootstrapMode,
    });

    if (mode === 'reuse') {
      this.validateAccessModeSelection({
        accessMode: requestedAccessMode,
        hasApiSource: reusableHasApiSource,
        hasRpaSource: reusableHasRpaSource,
      });
    }

    if (mode === 'new') {
      let docContent = newDoc?.apiDocContent;
      if (!docContent && newDoc?.apiDocUrl) {
        assertNotInternalUrl(newDoc.apiDocUrl);
        try {
          const response = await axios.get(newDoc.apiDocUrl, { timeout: 30000 });
          docContent = typeof response.data === 'string'
            ? response.data
            : JSON.stringify(response.data);
        } catch (error: any) {
          throw new BadRequestException(`获取接口文档失败: ${error.message}`);
        }
      }
      this.validateAccessModeSelection({
        accessMode: requestedAccessMode,
        hasApiSource: Boolean(docContent || newDoc?.apiDocUrl),
        hasRpaSource: Boolean(normalizedRpaContent?.hasRuntimeUsableSource),
      });
      nextBootstrapMode = this.resolveBootstrapMode({
        accessMode: requestedAccessMode,
        bootstrapMode: newDoc?.bootstrapMode,
        hasApiSource: Boolean(docContent || newDoc?.apiDocUrl),
        hasRpaSource: Boolean(normalizedRpaContent?.hasRuntimeUsableSource),
        currentBootstrapMode: existingAuthConfig.bootstrapMode,
      });

      if (!docContent && !normalizedRpaContent?.hasRuntimeUsableSource) {
        throw new BadRequestException('请提供新的接口文档内容、接口文档链接或页面流程内容');
      }

      if (docContent) {
        docUrlToPersist = newDoc?.apiDocUrl || job.openApiUrl;

        await this.prisma.bootstrapSource.create({
          data: {
            bootstrapJobId: jobId,
            sourceType: newDoc?.apiDocType || 'openapi',
            sourceContent: docContent,
            metadata: {
              docType: newDoc?.apiDocType || 'openapi',
              docUrl: newDoc?.apiDocUrl,
              accessMode: requestedAccessMode || null,
              bootstrapMode: nextBootstrapMode,
              reactivatedAt: new Date().toISOString(),
            },
          },
        });
      } else if (nextBootstrapMode === 'page_flow_only') {
        docUrlToPersist = null;
      }

      if (newDoc?.pageFlowContent?.trim()) {
        await this.prisma.bootstrapSource.create({
          data: {
            bootstrapJobId: jobId,
            sourceType: this.resolveRawPageSourceType(),
            sourceContent: newDoc.pageFlowContent,
            metadata: {
              accessMode: requestedAccessMode || null,
              bootstrapMode: nextBootstrapMode,
              platformConfig: newDoc.platformConfig || null,
              reactivatedAt: new Date().toISOString(),
            },
          },
        });
      }

      if (normalizedRpaContent?.structuredGuide) {
        await this.prisma.bootstrapSource.create({
          data: {
            bootstrapJobId: jobId,
            sourceType: this.resolveStructuredPageSourceType(),
            sourceContent: normalizedRpaContent.compiledBundleContent
              || JSON.stringify(normalizedRpaContent.structuredGuide),
            metadata: {
              accessMode: requestedAccessMode || null,
              bootstrapMode: nextBootstrapMode,
              platformConfig: newDoc.platformConfig || null,
              reactivatedAt: new Date().toISOString(),
              sourceMaturity: normalizedRpaContent.sourceMaturity || null,
              containsExecutableDefinitions: normalizedRpaContent.containsExecutableDefinitions === true,
            },
          },
        });
      }

    } else {
      const latestSource = job.sources
        .filter((s) => s.sourceContent)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];

      if (!latestSource?.sourceContent) {
        throw new BadRequestException('没有可复用的历史初始化材料，请上传新的内容');
      }
    }

    if (nextBootstrapMode === 'page_flow_only') {
      docUrlToPersist = null;
    }

    const normalizedAuthConfig = newDoc?.authConfig !== undefined
      ? this.normalizeAuthConfig(newDoc.authConfig)
      : existingAuthConfig;
    const nextAuthConfig = this.mergeRuntimeConfig(
      normalizedAuthConfig,
      newDoc?.platformConfig,
      nextBootstrapMode,
      requestedAccessMode,
    );

    await this.prisma.bootstrapRepairAttempt.deleteMany({
      where: { bootstrapJobId: jobId },
    });

    await this.prisma.bootstrapJob.update({
      where: { id: jobId },
      data: {
        status: 'CREATED',
        currentStage: 'CREATED',
        queueJobId: null,
        stageStartedAt: new Date(),
        lastHeartbeatAt: new Date(),
        stalledReason: null,
        lastError: null,
        recoveryAttemptCount: 0,
        reconcileAttemptCount: 0,
        completedAt: null,
        connectorId: shouldPreserveConnectorId ? job.connectorId : null,
        createdByUserId: actor?.userId || job.createdByUserId || null,
        oaUrl: newDoc?.oaUrl || job.oaUrl,
        identityScope: nextIdentityScope,
        openApiUrl: docUrlToPersist,
        authConfig: nextAuthConfig as any,
      },
    });

    await this.bootstrapRecoveryService.enqueueBootstrapJob(jobId, 'CREATED');

    return { jobId, mode, status: 'CREATED' };
  }

  private normalizeAuthConfig(authConfig?: Record<string, any> | null) {
    if (authConfig === undefined) {
      return undefined;
    }
    if (!authConfig) {
      return null;
    }

    const normalized = Object.fromEntries(
      Object.entries(authConfig).filter(([key, value]) => !key.startsWith('_') && value !== ''),
    );

    return Object.keys(normalized).length > 0 ? normalized : {};
  }

  private mergeRuntimeConfig(
    normalizedAuthConfig: Record<string, any> | null | undefined,
    platformConfig: Record<string, any> | undefined,
    bootstrapMode: InternalBootstrapMode,
    accessMode?: BootstrapAccessMode,
  ) {
    const baseConfig = normalizedAuthConfig === undefined
      ? undefined
      : (normalizedAuthConfig || {});
    const runtimeConfig = {
      ...(baseConfig || {}),
      ...(platformConfig ? { platformConfig } : {}),
      ...(accessMode ? { accessMode } : {}),
      bootstrapMode,
    };

    return Object.keys(runtimeConfig).length > 0 ? runtimeConfig : null;
  }

  private async preparePageAutomationSource(
    pageFlowContent: string,
    input: {
      accessMode?: BootstrapAccessMode;
      connectorName?: string;
      oaUrl?: string;
      platformConfig?: Record<string, any>;
    },
  ): Promise<{
    hasRuntimeUsableSource: boolean;
    structuredGuide?: StructuredGuideDocument;
    compiledBundleContent?: string;
    containsExecutableDefinitions?: boolean;
    sourceMaturity?: 'executable' | 'semantic_draft';
  }> {
    const compilerAccessMode = input.accessMode === 'direct_link'
      ? 'direct_link'
      : (input.accessMode === 'text_guide' ? 'text_guide' : null);
    const definitions = parsePageFlowDefinitions(pageFlowContent);
    if (definitions.length > 0) {
      if (!compilerAccessMode) {
        throw new BadRequestException('页面流程内容无效，无法识别可执行步骤');
      }
      if (
        input.accessMode === 'text_guide'
        && definitions.some((definition) =>
          this.isDirectLinkDefinition(definition),
        )
      ) {
        throw new BadRequestException('文字示教接入不能使用链接直达流程定义，请改为链接直达模式');
      }
      buildPageAutomationFlowBundle({
        content: pageFlowContent,
        accessMode: compilerAccessMode,
        connectorBaseUrl: input.oaUrl,
        platformConfig: input.platformConfig,
        processName: input.connectorName,
      });
      return {
        hasRuntimeUsableSource: true,
        containsExecutableDefinitions: true,
        sourceMaturity: 'executable',
      };
    }

    const trimmedContent = pageFlowContent.trim();
    if (input.accessMode === 'direct_link' && /^[{\[]/.test(trimmedContent)) {
      throw new BadRequestException('页面流程内容无效，无法识别可执行步骤');
    }

    if (input.accessMode !== 'text_guide' && input.accessMode !== 'direct_link') {
      throw new BadRequestException('页面流程内容无效，无法识别可执行步骤');
    }

    const deterministicStructuredGuide = parseStructuredTextGuideDocument(pageFlowContent);
    if (deterministicStructuredGuide) {
      const compiledBundle = buildPageAutomationFlowBundleFromStructuredGuideDocument({
        parsedDocument: deterministicStructuredGuide,
        accessMode: compilerAccessMode,
        connectorBaseUrl: input.oaUrl,
        platformConfig: input.platformConfig,
        processName: input.connectorName,
      });
      return {
        hasRuntimeUsableSource: true,
        structuredGuide: deterministicStructuredGuide,
        compiledBundleContent: JSON.stringify(compiledBundle),
        containsExecutableDefinitions: false,
        sourceMaturity: 'semantic_draft',
      };
    }

    const llmStructuredGuide = await this.tryBuildTextGuideFlowBundleWithLlm(pageFlowContent, input);
    if (!llmStructuredGuide) {
      throw new BadRequestException('页面流程内容无效，无法识别可执行步骤');
    }

    const compiledBundle = buildPageAutomationFlowBundleFromStructuredGuideDocument({
      parsedDocument: llmStructuredGuide,
      accessMode: compilerAccessMode,
      connectorBaseUrl: input.oaUrl,
      platformConfig: input.platformConfig,
      processName: input.connectorName,
    });

    return {
      hasRuntimeUsableSource: true,
      structuredGuide: llmStructuredGuide,
      compiledBundleContent: JSON.stringify(compiledBundle),
      containsExecutableDefinitions: false,
      sourceMaturity: 'semantic_draft',
    };
  }

  private resolveBootstrapMode(input: {
    accessMode?: BootstrapAccessMode;
    bootstrapMode?: InternalBootstrapMode;
    hasApiSource: boolean;
    hasRpaSource: boolean;
    currentBootstrapMode?: unknown;
  }): InternalBootstrapMode {
    if (input.accessMode) {
      return ACCESS_MODE_TO_BOOTSTRAP_MODE[input.accessMode];
    }

    if (input.bootstrapMode) {
      if (input.bootstrapMode === 'hybrid' && !input.hasRpaSource) {
        throw new BadRequestException('混合模式必须提供页面流程内容');
      }
      if (input.bootstrapMode === 'page_flow_only' && !input.hasRpaSource) {
        throw new BadRequestException('页面流程模式必须提供页面流程内容');
      }
      return input.bootstrapMode;
    }

    if (input.hasApiSource && input.hasRpaSource) return 'hybrid';
    if (input.hasRpaSource) return 'page_flow_only';
    if (input.hasApiSource) return 'api_only';
    if (input.currentBootstrapMode === 'api_only' || input.currentBootstrapMode === 'page_flow_only' || input.currentBootstrapMode === 'hybrid') {
      return input.currentBootstrapMode;
    }
    return 'api_only';
  }

  private resolveAccessMode(input: {
    accessMode?: unknown;
    bootstrapMode?: unknown;
    currentAccessMode?: BootstrapAccessMode;
    currentBootstrapMode?: unknown;
    pageFlowContent?: string;
    currentPageFlowSources?: Array<{ sourceType?: string | null; sourceContent?: string | null }>;
  }): BootstrapAccessMode | undefined {
    const normalized = String(input.accessMode || '').trim().toLowerCase();
    if (normalized === 'backend_api' || normalized === 'direct_link' || normalized === 'text_guide') {
      return normalized;
    }

    const bootstrapMode = String(input.bootstrapMode || '').trim().toLowerCase();
    if (bootstrapMode === 'api_only') return 'backend_api';
    if (bootstrapMode === 'page_flow_only') {
      return this.inferCompatPageFlowAccessMode({
        pageFlowContent: input.pageFlowContent,
        currentPageFlowSources: input.currentPageFlowSources,
      }) || input.currentAccessMode;
    }

    if (input.currentAccessMode) {
      return input.currentAccessMode;
    }

    const currentBootstrapMode = String(input.currentBootstrapMode || '').trim().toLowerCase();
    if (currentBootstrapMode === 'api_only') return 'backend_api';
    if (currentBootstrapMode === 'page_flow_only') {
      return this.inferCompatPageFlowAccessMode({
        currentPageFlowSources: input.currentPageFlowSources,
      });
    }
    return undefined;
  }

  private inferCompatPageFlowAccessMode(input: {
    pageFlowContent?: string;
    currentPageFlowSources?: Array<{ sourceType?: string | null; sourceContent?: string | null }>;
  }): BootstrapAccessMode | undefined {
    const candidateContents = [
      input.pageFlowContent,
      ...(input.currentPageFlowSources || [])
        .filter((source) => hasAnyBootstrapPageFlowSourceType(source.sourceType))
        .map((source) => source.sourceContent || undefined),
    ]
      .map((content) => String(content || '').trim())
      .filter(Boolean);

    for (const content of candidateContents) {
      const detectedMode = this.detectPageFlowAccessModeFromContent(content);
      if (detectedMode) {
        return detectedMode;
      }
    }

    if (candidateContents.length > 0) {
      return 'text_guide';
    }

    return undefined;
  }

  private detectPageFlowAccessModeFromContent(content: string): BootstrapAccessMode | undefined {
    const definitions = parsePageFlowDefinitions(content);
    if (definitions.length > 0) {
      return definitions.some((definition) => this.isDirectLinkDefinition(definition))
        ? 'direct_link'
        : 'text_guide';
    }

    if (parseStructuredTextGuideDocument(content)) {
      return 'text_guide';
    }

    return undefined;
  }

  private validateAccessModeSelection(input: {
    accessMode?: BootstrapAccessMode;
    hasApiSource: boolean;
    hasRpaSource: boolean;
  }) {
    if (!input.accessMode) {
      return;
    }

    if (input.accessMode === 'backend_api') {
      if (!input.hasApiSource) {
        throw new BadRequestException('接口接入必须提供接口文档或接口文档链接');
      }
      if (input.hasRpaSource) {
        throw new BadRequestException('接口接入不需要填写页面流程内容');
      }
      return;
    }

    if (!input.hasRpaSource) {
      throw new BadRequestException(
        input.accessMode === 'text_guide'
          ? '文字示教接入必须填写操作步骤说明'
          : '链接直达接入必须提供页面流程内容',
      );
    }

    if (input.hasApiSource) {
      throw new BadRequestException(
        input.accessMode === 'text_guide'
          ? '文字示教接入不需要接口文档'
          : '链接直达接入不需要接口文档',
      );
    }
  }

  private resolveRawPageSourceType(): RawPageSourceType {
    return 'page_source_raw';
  }

  private resolveStructuredPageSourceType(): StructuredPageSourceType {
    return 'page_source_structured';
  }

  private hasHistoricalApiSource(sources: Array<{ sourceType?: string | null; sourceContent?: string | null; sourceUrl?: string | null }>) {
    return sources.some((source) =>
      ['openapi', 'swagger', 'custom'].includes(source.sourceType || '')
      && Boolean(source.sourceContent || source.sourceUrl),
    );
  }

  private hasReusablePageFlowSource(sources: Array<{ sourceType?: string | null }>) {
    return sources.some((source) =>
      hasAnyBootstrapPageFlowSourceType(source.sourceType),
    );
  }

  private async tryBuildTextGuideFlowBundleWithLlm(
    guideText: string,
    input: {
      connectorName?: string;
      oaUrl?: string;
      platformConfig?: Record<string, any>;
    },
  ): Promise<StructuredGuideDocument | null> {
    try {
      const parsedDocument = await this.textGuideLlmParserService.parse({
        guideText,
        connectorName: input.connectorName,
        oaUrl: input.oaUrl,
        platformConfig: input.platformConfig,
      });
      if (!parsedDocument) {
        return null;
      }

      return {
        sharedSteps: Array.isArray(parsedDocument.sharedSteps)
          ? parsedDocument.sharedSteps.map((step) => String(step || '').trim()).filter(Boolean)
          : [],
        platformConfig: parsedDocument.platformConfig && typeof parsedDocument.platformConfig === 'object' && !Array.isArray(parsedDocument.platformConfig)
          ? { ...parsedDocument.platformConfig }
          : {},
        flows: Array.isArray(parsedDocument.flows)
          ? parsedDocument.flows.map((flow) => ({
              processName: String(flow.processName || '').trim(),
              ...(String(flow.processCode || '').trim() ? { processCode: String(flow.processCode).trim() } : {}),
              ...(String(flow.description || '').trim() ? { description: String(flow.description).trim() } : {}),
              steps: Array.isArray(flow.steps)
                ? flow.steps.map((step) => String(step || '').trim()).filter(Boolean)
                : [],
              fields: Array.isArray(flow.fields)
                ? flow.fields.map((field) => ({
                    label: String(field.label || '').trim(),
                    ...(String(field.fieldKey || '').trim() ? { fieldKey: String(field.fieldKey).trim() } : {}),
                    ...(String(field.type || '').trim() ? { type: String(field.type).trim() } : {}),
                    ...(typeof field.required === 'boolean' ? { required: field.required } : {}),
                    ...(String(field.description || '').trim() ? { description: String(field.description).trim() } : {}),
                    ...(String(field.example || '').trim() ? { example: String(field.example).trim() } : {}),
                    ...(typeof field.multiple === 'boolean' ? { multiple: field.multiple } : {}),
                    ...(Array.isArray(field.options)
                      ? {
                          options: field.options
                            .map((option) => String(option || '').trim())
                            .filter(Boolean),
                        }
                      : {}),
                  })).filter((field) => field.label)
                : [],
              testData: flow.testData && typeof flow.testData === 'object' && !Array.isArray(flow.testData)
                ? Object.fromEntries(
                    Object.entries(flow.testData)
                      .map(([key, value]) => [String(key || '').trim(), String(value ?? '').trim()])
                      .filter(([key, value]) => key && value),
                  )
                : {},
              platformConfig: flow.platformConfig && typeof flow.platformConfig === 'object' && !Array.isArray(flow.platformConfig)
                ? { ...flow.platformConfig }
                : {},
            })).filter((flow) => flow.processName && flow.steps.length > 0)
          : [],
      };
    } catch (error: any) {
      this.logger.warn(`LLM text-guide parser failed, fallback to rules: ${error.message}`);
      return null;
    }
  }

  private async tryBuildStructuredGuideSource(
    guideText: string,
    input: {
      accessMode?: BootstrapAccessMode;
      connectorName?: string;
      oaUrl?: string;
      platformConfig?: Record<string, any>;
    },
  ): Promise<StructuredGuideDocument | null> {
    if (input.accessMode !== 'text_guide' && input.accessMode !== 'direct_link') {
      return null;
    }

    return this.tryBuildTextGuideFlowBundleWithLlm(guideText, {
      connectorName: input.connectorName,
      oaUrl: input.oaUrl,
      platformConfig: input.platformConfig,
    });
  }

  private isDirectLinkDefinition(definition: Record<string, any> | null | undefined) {
    return isDirectLinkPageFlowDefinition(definition)
      || hasPageFlowNetworkRequest((definition as Record<string, any> | null | undefined)?.runtime?.networkSubmit)
      || hasPageFlowNetworkRequest((definition as Record<string, any> | null | undefined)?.runtime?.networkStatus);
  }

  private sanitizeBootstrapJob<T extends { authConfig?: any } | null>(job: T): T {
    if (!job || !job.authConfig || typeof job.authConfig !== 'object' || Array.isArray(job.authConfig)) {
      return job;
    }

    return {
      ...job,
      authConfig: this.sanitizeAuthConfig(job.authConfig as Record<string, any>),
    };
  }

  private sanitizeAuthConfig(authConfig: Record<string, any>) {
    const sanitized = Object.fromEntries(
      Object.entries(authConfig).filter(([key]) => !BOOTSTRAP_SENSITIVE_AUTH_KEYS.has(key)),
    );

    const platformConfig = authConfig.platformConfig;
    if (platformConfig && typeof platformConfig === 'object' && !Array.isArray(platformConfig)) {
      sanitized.platformConfig = Object.fromEntries(
        Object.entries(platformConfig as Record<string, any>).filter(([key]) => !BOOTSTRAP_SENSITIVE_AUTH_KEYS.has(key)),
      );
    }

    return sanitized;
  }

  async deleteJob(jobId: string, tenantId: string) {
    const job = await this.prisma.bootstrapJob.findFirst({
      where: { id: jobId, tenantId },
    });

    if (!job) throw new NotFoundException('初始化任务不存在');

    if (job.connectorId && job.status === 'PUBLISHED') {
      throw new BadRequestException('已发布并绑定连接器的初始化任务不可删除');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.bootstrapJob.delete({ where: { id: jobId } });

      if (!job.connectorId) {
        return;
      }

      const connector = await tx.connector.findFirst({
        where: {
          id: job.connectorId,
          tenantId,
        },
        select: {
          id: true,
          _count: {
            select: {
              bootstrapJobs: true,
              processTemplates: true,
              remoteProcesses: true,
              mcpTools: true,
              toolRegistries: true,
              toolVersions: true,
              verificationLedgers: true,
              referenceDatasets: true,
              apiUploadJobs: true,
            },
          },
        },
      });

      if (!connector) {
        return;
      }

      const counts = connector._count;
      const onlyBootstrapJob = counts.bootstrapJobs === 0;
      const hasPublishedArtifacts = (
        counts.processTemplates
        + counts.remoteProcesses
        + counts.mcpTools
        + counts.toolRegistries
        + counts.toolVersions
        + counts.verificationLedgers
        + counts.referenceDatasets
        + counts.apiUploadJobs
      ) > 0;

      if (onlyBootstrapJob && !hasPublishedArtifacts) {
        await tx.connector.delete({
          where: { id: connector.id },
        });
      }
    });

    return { deleted: true, jobId };
  }

}
