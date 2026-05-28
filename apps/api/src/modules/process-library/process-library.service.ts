import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import {
  buildProcessRuntimeManifest,
  hasPageFlowNetworkRequest,
  isDirectLinkPageFlowDefinition,
  normalizeProcessName,
  parsePageFlowDefinitions,
  shouldExposePageFieldToApplicant,
  toExecutionModesFromRuntimeManifest,
  withDirectLinkRuntimeCompletionKind,
} from '@uniflow/shared-types';
import { PrismaService } from '../common/prisma.service';
import { CreateProcessTemplateDto } from './dto/create-process-template.dto';
import { PreviewProcessTemplateDto } from './dto/preview-process-template.dto';
import { resolveAllowedIdentityScopes } from '../common/identity-scope.util';
import {
  buildProcessLibraryFlowDefinitions,
  buildPageAutomationFlowBundleFromStructuredGuideDocument,
  type ProcessLibraryApiToolDefinition,
  type ProcessLibraryAccessMode,
  type ProcessLibraryAuthoringMode,
  type ProcessLibraryInputMethod,
  type StructuredGuideDocument,
} from './process-library-authoring.util';
import { TextGuideLlmParserService } from '../bootstrap/text-guide-llm-parser.service';
import { BootstrapRuntimeProbeValidationService } from '../bootstrap/bootstrap-runtime-probe-validation.service';
import { BootstrapRuntimeLearningService } from '../bootstrap/bootstrap-runtime-learning.service';
import { ProcessToolRegistryService } from './process-tool-registry.service';

type ProcessLibraryItem = {
  id: string;
  processCode: string;
  processName: string;
  processCategory: string | null;
  description: string | null;
  version: number;
  status: string;
  falLevel: string | null;
  uiHints: Record<string, any> | null;
  createdAt: Date;
  updatedAt: Date;
  sourceType: 'published';
  connector?: {
    id: string;
    name: string;
    identityScope: string;
    oaType: string;
    oclLevel: string;
  } | null;
};

type ProcessLibrarySummaryItem = {
  id: string;
  processCode: string;
  processName: string;
  processCategory: string | null;
  version: number;
  status: string;
  falLevel: string | null;
  uiHints: Record<string, any> | null;
  sourceType: 'published';
  connector?: {
    id: string;
    name: string;
  } | null;
};

type ProcessLibraryAccessContext = {
  identityType?: string;
  roles?: string[];
};

type ManualProcessTemplatePayload = {
  connectorId: string;
  processCode: string;
  processName: string;
  processCategory: string | null;
  description: string | null;
  falLevel: string;
  accessMode: ProcessLibraryAccessMode;
  authoringMode: ProcessLibraryAuthoringMode;
  inputMethod: ProcessLibraryInputMethod;
  authoringText: string | null;
  definition: Record<string, any>;
  apiTools: ProcessLibraryApiToolDefinition[];
  schemaFields: Array<{
    key: string;
    label: string;
    type: string;
    required: boolean;
  }>;
  sourceHash: string;
  hasApiSubmit: boolean;
  hasApiQuery: boolean;
  hasUrlSubmit: boolean;
  hasUrlQuery: boolean;
  hasRpaSubmit: boolean;
  hasRpaQuery: boolean;
};

type ProcessLibraryMutationActor = {
  userId?: string;
};

type ProcessValidationStatus = 'running' | 'passed' | 'failed' | 'blocked' | 'pending';

@Injectable()
export class ProcessLibraryService {
  private readonly logger = new Logger(ProcessLibraryService.name);
  private missingBootstrapArtifactsTableLogged = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly textGuideLlmParserService: TextGuideLlmParserService,
    private readonly bootstrapRuntimeLearningService: BootstrapRuntimeLearningService,
    private readonly processToolRegistryService: ProcessToolRegistryService,
    @Optional() private readonly bootstrapRuntimeProbeValidationService?: BootstrapRuntimeProbeValidationService,
  ) {}

  async list(
    tenantId: string,
    category?: string,
    connectorId?: string,
    access?: ProcessLibraryAccessContext,
  ) {
    const connectorScopeFilter = this.buildConnectorScopeFilter(access);
    const publishedTemplates = await this.prisma.processTemplate.findMany({
      where: {
        tenantId,
        status: 'published',
        connector: {
          is: {
            tenantId,
            bootstrapJobs: {
              some: {},
            },
            ...(connectorScopeFilter || {}),
          },
        },
        ...(category && { processCategory: category }),
        ...(connectorId && { connectorId }),
      },
      include: {
        connector: {
          select: {
            id: true,
            name: true,
            identityScope: true,
            oaType: true,
            oclLevel: true,
          },
        },
      },
      orderBy: [
        { processCategory: 'asc' },
        { processName: 'asc' },
      ],
    });
    const hydratedTemplates = await this.hydrateBootstrapValidationResults(publishedTemplates);

    const publishedItems: ProcessLibraryItem[] = hydratedTemplates.map((template) => ({
      id: template.id,
      processCode: template.processCode,
      processName: normalizeProcessName({
        processName: template.processName,
        processCode: template.processCode,
      }),
      processCategory: template.processCategory || null,
      description: template.description || null,
      version: template.version,
      status: template.status,
      falLevel: template.falLevel,
      uiHints: (template.uiHints as Record<string, any> | null) || null,
      createdAt: template.createdAt,
      updatedAt: template.updatedAt,
      sourceType: 'published',
      connector: template.connector,
    }));

    return [...publishedItems].sort((a, b) => {
      const categoryCompare = (a.processCategory || '').localeCompare(b.processCategory || '', 'zh-CN');
      if (categoryCompare !== 0) {
        return categoryCompare;
      }

      return a.processName.localeCompare(b.processName, 'zh-CN');
    });
  }

  async listSummary(
    tenantId: string,
    category?: string,
    connectorId?: string,
    access?: ProcessLibraryAccessContext,
  ) {
    const connectorScopeFilter = this.buildConnectorScopeFilter(access);
    const publishedTemplates = await this.prisma.processTemplate.findMany({
      where: {
        tenantId,
        status: 'published',
        connector: {
          is: {
            tenantId,
            bootstrapJobs: {
              some: {},
            },
            ...(connectorScopeFilter || {}),
          },
        },
        ...(category && { processCategory: category }),
        ...(connectorId && { connectorId }),
      },
      select: {
        id: true,
        processCode: true,
        processName: true,
        processCategory: true,
        version: true,
        status: true,
        falLevel: true,
        uiHints: true,
        connector: {
          select: {
            id: true,
            name: true,
          },
        },
      },
      orderBy: [
        { processCategory: 'asc' },
        { processName: 'asc' },
      ],
    });

    const publishedItems: ProcessLibrarySummaryItem[] = publishedTemplates.map((template) => ({
      id: template.id,
      processCode: template.processCode,
      processName: normalizeProcessName({
        processName: template.processName,
        processCode: template.processCode,
      }),
      processCategory: template.processCategory || null,
      version: template.version,
      status: template.status,
      falLevel: template.falLevel,
      uiHints: (template.uiHints as Record<string, any> | null) || null,
      sourceType: 'published',
      connector: template.connector,
    }));

    return [...publishedItems].sort((a, b) => {
      const categoryCompare = (a.processCategory || '').localeCompare(b.processCategory || '', 'zh-CN');
      if (categoryCompare !== 0) {
        return categoryCompare;
      }

      return a.processName.localeCompare(b.processName, 'zh-CN');
    });
  }

  async createManualProcessTemplate(
    tenantId: string,
    dto: CreateProcessTemplateDto,
    actor?: ProcessLibraryMutationActor,
  ) {
    const connector = await this.getManageableConnector(tenantId, dto.connectorId);
    const payload = await this.buildManualTemplatePayload(dto, connector);
    return this.publishManualProcessTemplate(tenantId, connector, payload, undefined, actor);
  }

  async updateManualProcessTemplate(
    tenantId: string,
    templateId: string,
    dto: CreateProcessTemplateDto,
    actor?: ProcessLibraryMutationActor,
  ) {
    const existing = await this.prisma.processTemplate.findFirst({
      where: {
        id: templateId,
        tenantId,
      },
      select: {
        id: true,
        connectorId: true,
      },
    });

    if (!existing) {
      throw new NotFoundException('要修改的流程不存在');
    }

    if (existing.connectorId !== dto.connectorId) {
      throw new BadRequestException('修改流程时不允许变更所属连接器');
    }

    const connector = await this.getManageableConnector(tenantId, dto.connectorId);
    const payload = await this.buildManualTemplatePayload(dto, connector);
    return this.publishManualProcessTemplate(tenantId, connector, payload, templateId, actor);
  }

  async previewManualProcessTemplate(tenantId: string, dto: PreviewProcessTemplateDto) {
    const connector = dto.connectorId
      ? await this.getManageableConnector(tenantId, dto.connectorId)
      : {
          id: 'preview-connector',
          name: '流程预解析',
          identityScope: null,
          oaType: 'form-page',
          baseUrl: null,
        };

    const payload = await this.buildManualTemplatePayload({
      connectorId: dto.connectorId || connector.id,
      processName: dto.processName,
      description: dto.description,
      accessMode: dto.accessMode,
      authoringMode: dto.authoringMode,
      pageFlowContent: dto.pageFlowContent,
    }, connector);

    return {
      processCode: payload.processCode,
      processName: payload.processName,
      description: payload.description,
      accessMode: payload.accessMode,
    };
  }

  async archiveManualProcessTemplate(tenantId: string, templateId: string) {
    const existing = await this.prisma.processTemplate.findFirst({
      where: {
        id: templateId,
        tenantId,
      },
      select: {
        id: true,
        connectorId: true,
        processCode: true,
        remoteProcessId: true,
        status: true,
      },
    });

    if (!existing) {
      throw new NotFoundException('要删除的流程不存在');
    }

    return this.prisma.$transaction(async (tx) => {
      const archived = await tx.processTemplate.updateMany({
        where: {
          tenantId,
          connectorId: existing.connectorId,
          processCode: existing.processCode,
          NOT: {
            status: 'archived',
          },
        },
        data: {
          status: 'archived',
        },
      });

      if (existing.remoteProcessId) {
        await tx.remoteProcess.update({
          where: {
            id: existing.remoteProcessId,
          },
          data: {
            latestTemplateId: null,
            status: 'disabled',
          },
        });
      }

      if (tx.mCPTool?.updateMany) {
        await tx.mCPTool.updateMany({
          where: {
            connectorId: existing.connectorId,
            flowCode: existing.processCode,
            toolName: {
              startsWith: `manual_${existing.processCode}_`,
            },
          },
          data: {
            enabled: false,
          },
        });
      }

      return {
        success: true,
        archivedCount: archived.count,
        processCode: existing.processCode,
      };
    });
  }

  async getByCode(
    tenantId: string,
    processCode: string,
    version?: number,
    connectorId?: string,
    access?: ProcessLibraryAccessContext,
  ) {
    const connectorScopeFilter = this.buildConnectorScopeFilter(access);
    const template = await this.prisma.processTemplate.findFirst({
      where: {
        tenantId,
        processCode,
        status: 'published',
        ...(connectorId ? { connectorId } : {}),
        connector: {
          is: {
            tenantId,
            bootstrapJobs: {
              some: {},
            },
            ...(connectorScopeFilter || {}),
          },
        },
        ...(version && { version }),
      },
      include: {
        connector: true,
      },
      orderBy: {
        version: 'desc',
      },
    });

    if (!template) {
      throw new NotFoundException('Process template not found');
    }

    const [hydratedTemplate] = await this.hydrateBootstrapValidationResults([template]);
    return hydratedTemplate || template;
  }

  async getById(id: string, tenantId: string, access?: ProcessLibraryAccessContext) {
    const connectorScopeFilter = this.buildConnectorScopeFilter(access);
    const template = await this.prisma.processTemplate.findFirst({
      where: {
        id,
        tenantId,
        connector: {
          is: {
            tenantId,
            bootstrapJobs: {
              some: {},
            },
            ...(connectorScopeFilter || {}),
          },
        },
      },
      include: {
        connector: true,
      },
    });

    if (!template) {
      throw new NotFoundException('Process template not found');
    }

    const [hydratedTemplate] = await this.hydrateBootstrapValidationResults([template]);
    return hydratedTemplate || template;
  }

  async listVersions(tenantId: string, processCode: string, access?: ProcessLibraryAccessContext) {
    const connectorScopeFilter = this.buildConnectorScopeFilter(access);
    const templates = await this.prisma.processTemplate.findMany({
      where: {
        tenantId,
        processCode,
        connector: {
          is: {
            tenantId,
            bootstrapJobs: {
              some: {},
            },
            ...(connectorScopeFilter || {}),
          },
        },
      },
      orderBy: {
        version: 'desc',
      },
    });
    return this.hydrateBootstrapValidationResults(templates);
  }

  private normalizeProcessCode(value: string) {
    return value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  private deriveProcessCode(input: {
    explicitCode?: string | null;
    processName?: string | null;
  }) {
    const normalizedExplicitCode = this.normalizeProcessCode(String(input.explicitCode || ''));
    if (normalizedExplicitCode) {
      return normalizedExplicitCode;
    }

    const normalizedFromName = String(input.processName || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (normalizedFromName) {
      return normalizedFromName;
    }

    const stableSuffix = createHash('sha1')
      .update(String(input.processName || '').trim() || 'process_library_flow')
      .digest('hex')
      .slice(0, 8);
    return `flow_${stableSuffix}`;
  }

  private templateContainsProcessCodeLine(source: string) {
    return String(source || '')
      .split(/\r?\n/)
      .some((line) => /^(?:流程编码|processCode)\s*[:：]/iu.test(String(line || '').trim()));
  }

  private async hydrateBootstrapValidationResults<
    T extends {
      connectorId?: string | null;
      processCode?: string | null;
      uiHints?: unknown;
    },
  >(templates: T[]): Promise<T[]> {
    const targets = templates.filter((template) =>
      template.connectorId
      && template.processCode,
    );
    if (targets.length === 0) {
      return templates;
    }

    const connectorIds = Array.from(new Set(
      targets
        .map((template) => String(template.connectorId || '').trim())
        .filter(Boolean),
    ));
    const processCodes = Array.from(new Set(
      targets
        .map((template) => String(template.processCode || '').trim())
        .filter(Boolean),
    ));
    if (connectorIds.length === 0 || processCodes.length === 0) {
      return templates;
    }

    const bootstrapJobs = await this.findBootstrapValidationJobs(connectorIds, processCodes);

    const fallbackByTemplateKey = new Map<string, Record<string, any>>();
    const runtimeSummaryByTemplateKey = new Map<string, Record<string, any>>();
    const runtimeValidationByTemplateKey = new Map<string, Record<string, any>>();
    for (const job of bootstrapJobs) {
      const connectorId = String(job.connectorId || '').trim();
      if (!connectorId) {
        continue;
      }
      for (const flow of job.flowIRs || []) {
        const flowCode = String(flow.flowCode || '').trim();
        if (!flowCode) {
          continue;
        }
        const key = `${connectorId}::${flowCode}`;
        if (fallbackByTemplateKey.has(key)) {
          continue;
        }
        const validationResult = this.buildBootstrapValidationResultFromFlowIr(
          flow.metadata,
          job.completedAt || job.updatedAt || null,
        );
        if (validationResult) {
          fallbackByTemplateKey.set(key, validationResult);
        }
      }
      for (const artifact of job.artifacts || []) {
        const artifactKey = String(artifact.artifactKey || '').trim();
        const flowCode = artifactKey.startsWith('flow_model_ir:')
          ? artifactKey.slice('flow_model_ir:'.length).trim()
          : '';
        if (!flowCode) {
          continue;
        }
        const key = `${connectorId}::${flowCode}`;
        if (runtimeSummaryByTemplateKey.has(key)) {
          continue;
        }
        const runtimeSummary = this.buildBootstrapRuntimeSummaryFromFlowModel(
          artifact.content,
          artifact.createdAt || job.completedAt || job.updatedAt || null,
        );
        if (runtimeSummary) {
          runtimeSummaryByTemplateKey.set(key, runtimeSummary);
        }
      }
      const runtimeValidation = this.extractRuntimeValidation(job);
      if (runtimeValidation?.processCode) {
        const key = `${connectorId}::${String(runtimeValidation.processCode || '').trim()}`;
        if (key && !runtimeValidationByTemplateKey.has(key)) {
          runtimeValidationByTemplateKey.set(key, runtimeValidation);
        }
      }
    }

    return templates.map((template) => {
      const connectorId = String(template.connectorId || '').trim();
      const processCode = String(template.processCode || '').trim();
      const key = `${connectorId}::${processCode}`;
      const existingValidation = this.extractValidationResult(template.uiHints);
      const fallbackValidation = fallbackByTemplateKey.get(key);
      const runtimeSummary = runtimeSummaryByTemplateKey.get(key);
      const runtimeValidation = runtimeValidationByTemplateKey.get(key);
      const mergedValidation = this.mergeBootstrapValidationResult(
        existingValidation || fallbackValidation || null,
        runtimeSummary || null,
      );
      if (!mergedValidation) {
        return template;
      }
      const uiHints = template.uiHints && typeof template.uiHints === 'object' && !Array.isArray(template.uiHints)
        ? { ...(template.uiHints as Record<string, any>) }
        : {};
      return {
        ...template,
        uiHints: {
          ...uiHints,
          validationResult: mergedValidation,
          ...(runtimeValidation ? { runtimeValidation } : {}),
        },
      };
    });
  }

  private async findBootstrapValidationJobs(connectorIds: string[], processCodes: string[]) {
    const flowModelArtifactKeys = processCodes.map((processCode) => `flow_model_ir:${processCode}`);
    const baseWhere = {
      connectorId: {
        in: connectorIds,
      },
      status: {
        in: ['PUBLISHED'],
      },
    } satisfies Prisma.BootstrapJobWhereInput;
    const flowIrSelection = {
      where: {
        flowCode: {
          in: processCodes,
        },
      },
      select: {
        flowCode: true,
        metadata: true,
      },
    } satisfies Prisma.FlowIRFindManyArgs;
    const runtimeArtifactSelection = {
      where: {
        OR: [
          {
            artifactType: 'flow_model_ir',
            artifactKey: {
              in: flowModelArtifactKeys,
            },
          },
          {
            artifactType: {
              in: ['runtime_evidence', 'runtime_contract', 'validation_decision', 'critic_report'],
            },
          },
        ],
      },
      select: {
        artifactType: true,
        artifactKey: true,
        content: true,
        createdAt: true,
      },
      orderBy: [
        { createdAt: 'desc' },
      ],
    } satisfies Prisma.BootstrapArtifactFindManyArgs;

    try {
      return await this.prisma.bootstrapJob.findMany({
        where: {
          ...baseWhere,
          OR: [
            {
              flowIRs: {
                some: {
                  flowCode: {
                    in: processCodes,
                  },
                },
              },
            },
            {
              artifacts: {
                some: {
                  OR: [
                    {
                      artifactType: 'flow_model_ir',
                      artifactKey: {
                        in: flowModelArtifactKeys,
                      },
                    },
                    {
                      artifactType: {
                        in: ['runtime_evidence', 'runtime_contract', 'validation_decision', 'critic_report'],
                      },
                    },
                  ],
                },
              },
            },
          ],
        },
        select: {
          connectorId: true,
          completedAt: true,
          updatedAt: true,
          flowIRs: flowIrSelection,
          artifacts: runtimeArtifactSelection,
        },
        orderBy: {
          updatedAt: 'desc',
        },
      });
    } catch (error) {
      if (!this.isMissingBootstrapArtifactsTableError(error)) {
        throw error;
      }

      this.logMissingBootstrapArtifactsTableOnce();
      const jobs = await this.prisma.bootstrapJob.findMany({
        where: {
          ...baseWhere,
          flowIRs: {
            some: {
              flowCode: {
                in: processCodes,
              },
            },
          },
        },
        select: {
          connectorId: true,
          completedAt: true,
          updatedAt: true,
          flowIRs: flowIrSelection,
        },
        orderBy: {
          updatedAt: 'desc',
        },
      });

      return jobs.map((job) => ({
        ...job,
        artifacts: [],
      }));
    }
  }

  private isMissingBootstrapArtifactsTableError(error: unknown) {
    const candidate = error as { code?: string; meta?: { table?: string } } | null;
    return candidate?.code === 'P2021'
      && String(candidate?.meta?.table || '').includes('bootstrap_artifacts');
  }

  private logMissingBootstrapArtifactsTableOnce() {
    if (this.missingBootstrapArtifactsTableLogged) {
      return;
    }
    this.missingBootstrapArtifactsTableLogged = true;
    this.logger.warn('bootstrap_artifacts table is missing; process-library runtime hydration will fall back to flow IR validation only');
  }

  private hasValidationResult(uiHints: unknown) {
    return Boolean(
      uiHints
      && typeof uiHints === 'object'
      && !Array.isArray(uiHints)
      && (uiHints as Record<string, any>).validationResult
      && typeof (uiHints as Record<string, any>).validationResult === 'object'
      && !Array.isArray((uiHints as Record<string, any>).validationResult),
    );
  }

  private extractValidationResult(uiHints: unknown) {
    if (!this.hasValidationResult(uiHints)) {
      return null;
    }
    return this.normalizeReservedValidationResult(
      (uiHints as Record<string, any>).validationResult as Record<string, any>,
    );
  }

  private extractRuntimeValidation(job: any) {
    if (!job || typeof job !== 'object') {
      return null;
    }
    let runtimeEvidence: Record<string, any> | null = null;
    let runtimeContract: Record<string, any> | null = null;
    let validationDecision: Record<string, any> | null = null;
    const criticReports: Record<string, any>[] = [];
    let processCode = '';

    for (const artifact of job.artifacts || []) {
      const artifactType = String(artifact?.artifactType || '').trim();
      const content = artifact?.content;
      if (!content || typeof content !== 'object' || Array.isArray(content)) {
        continue;
      }

      const record = content as Record<string, any>;
      if (artifactType === 'runtime_evidence') {
        runtimeEvidence = record;
        processCode ||= String((Array.isArray(record.processFindings) ? record.processFindings[0]?.processCode : '') || '').trim();
        continue;
      }
      if (artifactType === 'runtime_contract') {
        runtimeContract = record;
        processCode ||= String((Array.isArray(record.flowContracts) ? record.flowContracts[0]?.processCode : '') || '').trim();
        continue;
      }
      if (artifactType === 'validation_decision') {
        validationDecision = record.decision || record.validationDecision || record;
        const reports = Array.isArray(record.criticReports) ? record.criticReports : [];
        for (const report of reports) {
          if (report && typeof report === 'object' && !Array.isArray(report)) {
            criticReports.push(report as Record<string, any>);
          }
        }
        processCode ||= String((Array.isArray(record.criticReports) ? record.criticReports[0]?.processCode : record.processCode) || '').trim();
        continue;
      }
      if (artifactType === 'critic_report') {
        criticReports.push(record);
        processCode ||= String(record.processCode || '').trim();
      }
    }

    if (!processCode || (!runtimeEvidence && !runtimeContract && !validationDecision && criticReports.length === 0)) {
      return null;
    }

    return {
      processCode,
      runtimeEvidence,
      runtimeContract,
      validationDecision,
      criticReports: criticReports.length > 0 ? criticReports : null,
    };
  }

  private buildBootstrapValidationResultFromFlowIr(
    metadata: unknown,
    checkedAt: Date | null,
  ) {
    const flowMetadata = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? metadata as Record<string, any>
      : null;
    const validation = flowMetadata?.validation && typeof flowMetadata.validation === 'object' && !Array.isArray(flowMetadata.validation)
      ? flowMetadata.validation as Record<string, any>
      : null;
    if (!validation) {
      return null;
    }

    const rawStatus = String(validation.status || '').trim();
    const status = validation.validationSkipped === true
      ? 'pending'
      : rawStatus === 'passed'
        ? 'passed'
        : rawStatus === 'partial'
          ? 'blocked'
          : rawStatus || 'failed';

    return {
      status,
      reason: String(validation.reason || '').trim() || (validation.validationSkipped === true
        ? '初始化校验未执行：当前配置关闭了真实 runtime 校验，流程不能视为验证通过。'
        : '初始化中心已完成流程校验。'),
      ...(checkedAt ? { checkedAt: checkedAt.toISOString() } : {}),
      checkedMode: String(validation.checkedMode || '').trim() || (validation.validationSkipped === true
        ? 'bootstrap_validation_reserved'
        : 'bootstrap_validation'),
      ...(validation.validationSkipped === true ? { validationSkipped: true } : {}),
      ...(validation.failureType !== undefined ? { failureType: validation.failureType } : {}),
      ...(validation.repairable !== undefined ? { repairable: validation.repairable } : {}),
      ...(validation.endpointCheckedCount !== undefined ? { endpointCheckedCount: validation.endpointCheckedCount } : {}),
      ...(validation.endpointPassedCount !== undefined ? { endpointPassedCount: validation.endpointPassedCount } : {}),
      ...(validation.endpointFailedCount !== undefined ? { endpointFailedCount: validation.endpointFailedCount } : {}),
      ...(Array.isArray(validation.failedEndpoints) ? { failedEndpoints: validation.failedEndpoints } : {}),
      ...(validation.error !== undefined ? { error: validation.error } : {}),
    };
  }

  private normalizeReservedValidationResult(validation: Record<string, any> | null | undefined) {
    if (!validation || typeof validation !== 'object' || Array.isArray(validation)) {
      return null;
    }

    if (validation.validationSkipped !== true) {
      return validation;
    }

    const normalizedStatus = String(validation.status || '').trim().toLowerCase();
    return {
      ...validation,
      status: normalizedStatus === 'pending' || normalizedStatus === 'blocked'
        ? normalizedStatus
        : 'pending',
      reason: String(validation.reason || '').trim()
        || '初始化校验未执行：当前配置关闭了真实 runtime 校验，流程不能视为验证通过。',
      checkedMode: String(validation.checkedMode || '').trim() || 'bootstrap_validation_reserved',
    };
  }

  private buildBootstrapRuntimeSummaryFromFlowModel(
    content: unknown,
    learnedAt: Date | null,
  ) {
    if (!content || typeof content !== 'object' || Array.isArray(content)) {
      return null;
    }
    const flowModel = content as Record<string, any>;
    const verificationState = flowModel.verificationState && typeof flowModel.verificationState === 'object' && !Array.isArray(flowModel.verificationState)
      ? flowModel.verificationState as Record<string, any>
      : null;
    if (!verificationState) {
      return null;
    }

    const semanticOnlyFieldCount = Number(verificationState.semanticOnlyFieldCount ?? 0);
    const runtimeVerifiedFieldCount = Number(verificationState.runtimeVerifiedFieldCount ?? 0);
    const completenessScore = Number(verificationState.completenessScore ?? 0);
    const publishRisk = String(verificationState.publishRisk || '').trim();
    const sourceMaturity = String(flowModel.sourceMaturity || '').trim();

    return {
      runtimeVerifiedFieldCount,
      semanticOnlyFieldCount,
      completenessScore: Number.isFinite(completenessScore) ? completenessScore : undefined,
      publishRisk: publishRisk || undefined,
      sourceMaturity: sourceMaturity || undefined,
      controlCoverageScore: Number.isFinite(Number(verificationState.controlCoverageScore))
        ? Number(verificationState.controlCoverageScore)
        : undefined,
      tableCoverageScore: Number.isFinite(Number(verificationState.tableCoverageScore))
        ? Number(verificationState.tableCoverageScore)
        : undefined,
      branchCoverageScore: Number.isFinite(Number(verificationState.branchCoverageScore))
        ? Number(verificationState.branchCoverageScore)
        : undefined,
      businessTruthScore: Number.isFinite(Number(verificationState.businessTruthScore))
        ? Number(verificationState.businessTruthScore)
        : undefined,
      runtimeLearnedAt: learnedAt ? learnedAt.toISOString() : undefined,
    };
  }

  private mergeBootstrapValidationResult(
    base: Record<string, any> | null,
    runtimeSummary: Record<string, any> | null,
  ) {
    if (!base && !runtimeSummary) {
      return null;
    }

    if (!base) {
      return runtimeSummary;
    }

    if (!runtimeSummary) {
      return base;
    }

    return {
      ...base,
      ...runtimeSummary,
      status: base.status,
      reason: base.reason,
      checkedMode: base.checkedMode,
      checkedAt: base.checkedAt,
      latencyMs: base.latencyMs,
      endpointCheckedCount: base.endpointCheckedCount,
      endpointPassedCount: base.endpointPassedCount,
      endpointFailedCount: base.endpointFailedCount,
      failedEndpoints: base.failedEndpoints,
      error: base.error,
    };
  }

  private buildConnectorScopeFilter(access?: ProcessLibraryAccessContext) {
    if (access?.roles?.some((role) => role === 'admin' || role === 'flow_manager')) {
      return undefined;
    }

    return {
      identityScope: {
        in: resolveAllowedIdentityScopes(access?.identityType),
      },
    } satisfies Prisma.ConnectorWhereInput;
  }

  private scheduleAutoValidation(input: {
    tenantId: string;
    templateId: string;
    connectorId: string;
    processCode: string;
    processName: string;
    accessMode: ProcessLibraryAccessMode;
    userId?: string;
  }) {
    setTimeout(() => {
      void this.autoValidatePublishedTemplate(input).catch((error) => {
        const message = error instanceof Error ? error.message : '自动校验失败';
        this.logger.warn(`Auto validation failed for ${input.processCode}: ${message}`);
        void this.updateTemplateValidationResult(input.templateId, {
          status: 'failed',
          reason: `系统自动校验失败：${message}`,
          checkedAt: new Date().toISOString(),
          checkedMode: 'system_preflight',
        }).catch(() => undefined);
      });
    }, 0);
  }

  private async autoValidatePublishedTemplate(input: {
    tenantId: string;
    templateId: string;
    connectorId: string;
    processCode: string;
    processName: string;
    accessMode: ProcessLibraryAccessMode;
    userId?: string;
  }) {
    const currentTemplate = await this.prisma.processTemplate.findUnique({
      where: { id: input.templateId },
      select: {
        id: true,
        uiHints: true,
      },
    });
    const uiHints = currentTemplate?.uiHints && typeof currentTemplate.uiHints === 'object' && !Array.isArray(currentTemplate.uiHints)
      ? currentTemplate.uiHints as Record<string, any>
      : {};
    const validationUiHints = this.buildDraftValidationUiHints(uiHints);
    if (!this.bootstrapRuntimeProbeValidationService) {
      throw new Error('BootstrapRuntimeProbeValidationService is unavailable');
    }
    const probe = await this.bootstrapRuntimeProbeValidationService.validateRuntime({
      tenantId: input.tenantId,
      templateId: input.templateId,
      connectorId: input.connectorId,
      processCode: input.processCode,
      processName: input.processName,
      uiHints: validationUiHints,
      userId: input.userId,
      accessMode: input.accessMode,
    });
    const endpointChecks = Array.isArray(probe.endpointChecks) ? probe.endpointChecks : [];
    if (probe.execution) {
      await this.bootstrapRuntimeLearningService.learnFromDeliveryProbe({
        tenantId: input.tenantId,
        connectorId: input.connectorId,
        processCode: input.processCode,
        execution: probe.queryResult
          ? {
              submitResult: probe.execution.submitResult,
              packet: probe.execution.packet,
              queryResult: probe.queryResult.statusResult,
            }
          : probe.execution,
      }).catch((error) => {
        this.logger.warn(`Bootstrap runtime learning bridge skipped for ${input.processCode}: ${error.message}`);
      });
    }
    if (probe.execution?.submitResult.success) {
      await this.processToolRegistryService.learnCallableProjectionFromExecution({
        templateId: input.templateId,
        execution: probe.execution,
      }).catch((error) => {
        this.logger.warn(`Process tool projection learning skipped for ${input.processCode}: ${error.message}`);
      });
    }
    await this.updateTemplateValidationResult(input.templateId, {
      status: probe.status,
      reason: probe.reason,
      checkedAt: probe.checkedAt,
      checkedMode: probe.checkedMode,
      runtimeValidation: {
        runtimeEvidence: probe.execution
          ? {
              processFindings: [{
                processCode: input.processCode,
                overall: probe.overall,
                reason: probe.reason,
                submitEvidence: Boolean(probe.execution?.submitResult?.success),
                queryEvidence: Boolean(probe.queryResult),
                checkedEndpointCount: endpointChecks.length,
                usableEndpointCount: endpointChecks.filter((item) => item.usable).length,
              }],
            }
          : null,
        runtimeContract: {
          publishableFlowCodes: probe.status === 'passed' ? [input.processCode] : [],
          blockedFlowCodes: probe.status === 'passed' ? [] : [input.processCode],
          flowContracts: [{
            processCode: input.processCode,
            publishable: probe.status === 'passed',
            overall: probe.overall,
            reason: probe.reason,
            failureType: probe.failureType || null,
          }],
        },
        validationDecision: {
          decision: probe.status === 'passed' ? 'pass' : (probe.status === 'blocked' ? 'retry' : 'block'),
          publishable: probe.status === 'passed',
          reason: probe.reason,
        },
        criticReports: [{
          processCode: input.processCode,
          processName: input.processName,
          publishable: probe.status === 'passed',
          publishRisk: probe.status === 'passed' ? 'low' : 'high',
          blockedReasons: probe.status === 'passed' ? [] : [probe.reason],
        }],
      },
    });
  }

  private async updateTemplateValidationResult(
    templateId: string,
    patch: {
      status: ProcessValidationStatus;
      reason: string;
      checkedAt?: string;
      checkedMode?: string;
      latencyMs?: number;
      runtimeValidation?: Record<string, any> | null;
    },
  ) {
    const existing = await this.prisma.processTemplate.findUnique({
      where: { id: templateId },
      select: {
        id: true,
        uiHints: true,
      },
    });

    if (!existing) {
      return;
    }

    const uiHints = existing.uiHints && typeof existing.uiHints === 'object' && !Array.isArray(existing.uiHints)
      ? { ...(existing.uiHints as Record<string, any>) }
      : {};
    const previousValidation = uiHints.validationResult && typeof uiHints.validationResult === 'object' && !Array.isArray(uiHints.validationResult)
      ? this.normalizeReservedValidationResult(uiHints.validationResult as Record<string, any>) || {}
      : {};

    const updated = await this.prisma.processTemplate.update({
      where: { id: templateId },
      data: {
        uiHints: {
          ...uiHints,
          validationResult: {
            ...previousValidation,
            status: patch.status,
            reason: patch.reason,
            ...(patch.checkedAt ? { checkedAt: patch.checkedAt } : {}),
            ...(patch.checkedMode ? { checkedMode: patch.checkedMode } : {}),
            ...(typeof patch.latencyMs === 'number' ? { latencyMs: patch.latencyMs } : {}),
          },
          ...(patch.runtimeValidation ? { runtimeValidation: patch.runtimeValidation } : {}),
        } as Prisma.InputJsonValue,
      },
    });

    await this.processToolRegistryService.syncTemplateValidation({
      id: updated.id,
      tenantId: (updated as any).tenantId,
      connectorId: (updated as any).connectorId,
      processCode: (updated as any).processCode,
      uiHints: updated.uiHints,
    }, (updated.uiHints as any)?.validationResult || null).catch((error) => {
      this.logger.warn(`Failed to sync process tool validation for template ${templateId}: ${error.message}`);
    });
  }

  private isDirectLinkDefinition(definition: Record<string, any> | null | undefined) {
    return isDirectLinkPageFlowDefinition(definition);
  }

  private buildDraftValidationUiHints(uiHints: Record<string, any>) {
    const nextUiHints = { ...uiHints };
    const runtimeManifest = nextUiHints.runtimeManifest && typeof nextUiHints.runtimeManifest === 'object' && !Array.isArray(nextUiHints.runtimeManifest)
      ? { ...(nextUiHints.runtimeManifest as Record<string, any>) }
      : null;
    const runtimeDefinition = runtimeManifest?.definition && typeof runtimeManifest.definition === 'object' && !Array.isArray(runtimeManifest.definition)
      ? runtimeManifest.definition as Record<string, any>
      : null;
    const pageFlowDefinition = nextUiHints.pageFlowDefinition && typeof nextUiHints.pageFlowDefinition === 'object' && !Array.isArray(nextUiHints.pageFlowDefinition)
      ? nextUiHints.pageFlowDefinition as Record<string, any>
      : null;

    if (runtimeDefinition && this.isDirectLinkDefinition(runtimeDefinition)) {
      runtimeManifest!.definition = withDirectLinkRuntimeCompletionKind({
        definition: runtimeDefinition as any,
        completionKind: 'draft',
      });
      nextUiHints.runtimeManifest = runtimeManifest;
    }

    if (pageFlowDefinition && this.isDirectLinkDefinition(pageFlowDefinition)) {
      nextUiHints.pageFlowDefinition = withDirectLinkRuntimeCompletionKind({
        definition: pageFlowDefinition as any,
        completionKind: 'draft',
      });
    }

    return nextUiHints;
  }

  private hasNetworkRequest(value: unknown) {
    return hasPageFlowNetworkRequest(value);
  }

  private async getManageableConnector(tenantId: string, connectorId: string) {
    const connector = await this.prisma.connector.findFirst({
      where: {
        id: connectorId,
        tenantId,
        bootstrapJobs: {
          some: {},
        },
      },
      select: {
        id: true,
        name: true,
        identityScope: true,
        oaType: true,
        baseUrl: true,
      },
    });

    if (!connector) {
      throw new NotFoundException('所属连接器不存在');
    }

    return connector;
  }

  private async buildManualTemplatePayload(
    dto: CreateProcessTemplateDto,
    connector: {
      id: string;
      name: string;
      identityScope: string | null;
      oaType: string;
      baseUrl: string | null;
    },
  ): Promise<ManualProcessTemplatePayload> {
    const processCodeHint = this.normalizeProcessCode(String(dto.processCode || ''));
    const processNameHint = String(dto.processName || '').trim() || undefined;

    const hintedDefinitions = parsePageFlowDefinitions(dto.pageFlowContent);
    const resolvedAccessMode = dto.accessMode === 'rpa' || dto.accessMode === 'url' || dto.accessMode === 'api'
      ? dto.accessMode
      : (hintedDefinitions.some((definition) => this.isDirectLinkDefinition(definition as Record<string, any>)) ? 'url' : 'rpa');
    const resolvedAuthoringMode = dto.authoringMode === 'json' ? 'json' : 'text';
    const resolvedInputMethod: ProcessLibraryInputMethod = dto.inputMethod === 'file' ? 'file' : 'manual';
    const parsed = await this.parseManualProcessLibraryFlowDefinitions({
      content: dto.pageFlowContent,
      accessMode: resolvedAccessMode,
      authoringMode: resolvedAuthoringMode,
      connectorBaseUrl: connector.baseUrl,
      processName: processNameHint,
      processCode: processCodeHint,
      connectorName: connector.name,
    });

    if (parsed.definitions.length !== 1) {
      throw new BadRequestException('单个添加流程只能提交一个流程定义');
    }

    const baseDefinition = parsed.definitions[0];
    const processName = String(processNameHint || baseDefinition.processName || '').trim();
    if (!processName) {
      throw new BadRequestException('未从模板正文中识别出流程名称，请在模板里填写“流程: 流程名称”');
    }

    const processCode = this.deriveProcessCode({
      explicitCode: String(processCodeHint || baseDefinition.processCode || '').trim(),
      processName,
    });
    const processCategory = dto.processCategory?.trim() || baseDefinition.category || null;
    const description = dto.description?.trim()
      || String(baseDefinition.description || '').trim()
      || null;

    const definition = {
      ...baseDefinition,
      processCode,
      processName,
      ...(processCategory ? { category: processCategory } : {}),
      ...(description ? { description } : {}),
    } as Record<string, any>;

    const parsedApiTools = 'apiTools' in parsed && Array.isArray(parsed.apiTools)
      ? parsed.apiTools
      : [];
    const directLinkDefinition = this.isDirectLinkDefinition(definition);
    const submitSteps = definition.actions?.submit?.steps;
    const hasApiSubmit = resolvedAccessMode === 'api'
      && parsedApiTools.some((tool) => tool.category === 'submit');
    const hasApiQuery = resolvedAccessMode === 'api'
      && parsedApiTools.some((tool) => tool.category === 'query');
    const hasRpaSubmit = resolvedAccessMode !== 'api'
      && !directLinkDefinition
      && Array.isArray(submitSteps)
      && submitSteps.length > 0;
    const hasUrlSubmit = directLinkDefinition && this.hasNetworkRequest(definition.runtime?.networkSubmit);
    if (!hasApiSubmit && !hasRpaSubmit && !hasUrlSubmit) {
      throw new BadRequestException(
        resolvedAccessMode === 'api'
          ? 'API 流程至少需要提供一个提交接口'
          : directLinkDefinition
          ? '链接直达流程定义必须包含网络提交定义'
          : '流程定义必须包含可执行的提交步骤',
      );
    }

    const hasRpaQuery = resolvedAccessMode !== 'api'
      && !directLinkDefinition
      && Array.isArray(definition.actions?.queryStatus?.steps)
      && definition.actions.queryStatus.steps.length > 0;
    const hasUrlQuery = directLinkDefinition && this.hasNetworkRequest(definition.runtime?.networkStatus);

    const schemaFields = (definition.fields || [])
      .filter((field: any) => shouldExposePageFieldToApplicant(field))
      .map((field: any, index: number) => ({
      key: String(field?.key || '').trim() || `field_${index + 1}`,
      label: String(field?.label || field?.key || `字段${index + 1}`).trim(),
      type: String(field?.type || 'text').trim() || 'text',
      required: Boolean(field?.required),
      defaultValue: field?.defaultValue,
      options: Array.isArray(field?.options)
        ? field.options.map((option: any) => {
            if (typeof option === 'string') {
              const normalized = option.trim();
              return normalized
                ? {
                    label: normalized,
                    value: normalized,
                  }
                : null;
            }

            const label = String(option?.label || option?.value || '').trim();
            const value = String(option?.value || option?.label || '').trim();
            return label && value
              ? { label, value }
              : null;
          }).filter(Boolean)
        : undefined,
      validation: Array.isArray(field?.validation) ? field.validation : undefined,
      description: typeof field?.description === 'string' ? field.description.trim() : undefined,
      example: typeof field?.example === 'string' ? field.example.trim() : undefined,
      multiple: field?.multiple === true,
      uiHints: field?.uiHints && typeof field.uiHints === 'object' && !Array.isArray(field.uiHints)
        ? field.uiHints
        : undefined,
      role: typeof field?.role === 'string' ? field.role.trim() : undefined,
      verification: field?.verification && typeof field.verification === 'object' && !Array.isArray(field.verification)
        ? field.verification
        : undefined,
    }));

    const sourceHash = createHash('sha256')
      .update(JSON.stringify(definition))
      .digest('hex');

    return {
      connectorId: dto.connectorId,
      processCode,
      processName,
      processCategory,
      description,
      falLevel: dto.falLevel || 'F2',
      accessMode: resolvedAccessMode === 'api'
        ? 'api'
        : (directLinkDefinition ? 'url' : 'rpa'),
      authoringMode: parsed.normalizedAuthoringMode,
      inputMethod: resolvedInputMethod,
      authoringText: parsed.authoringText
        ? this.syncAuthoringTextTemplate(parsed.authoringText, {
            processName,
            processCode,
            description,
            persistProcessCode: this.templateContainsProcessCodeLine(parsed.authoringText) || Boolean(processCodeHint),
          })
        : null,
      definition,
      apiTools: parsedApiTools,
      schemaFields,
      sourceHash,
      hasApiSubmit,
      hasApiQuery,
      hasUrlSubmit,
      hasUrlQuery,
      hasRpaSubmit,
      hasRpaQuery,
    };
  }

  private async parseManualProcessLibraryFlowDefinitions(input: {
    content: string;
    accessMode: ProcessLibraryAccessMode;
    authoringMode: ProcessLibraryAuthoringMode;
    connectorBaseUrl?: string | null;
    processName?: string;
    processCode?: string;
    connectorName?: string | null;
  }): Promise<{
    definitions: Record<string, any>[];
    normalizedAuthoringMode: ProcessLibraryAuthoringMode;
    authoringText?: string;
    apiTools?: ProcessLibraryApiToolDefinition[];
  }> {
    const content = String(input.content || '').trim();
    const parsedDefinitions = parsePageFlowDefinitions(content);
    const canTryLlm = parsedDefinitions.length === 0
      && input.authoringMode !== 'json'
      && input.accessMode !== 'api';

    if (canTryLlm) {
      try {
        return buildProcessLibraryFlowDefinitions({
          content,
          accessMode: input.accessMode,
          authoringMode: input.authoringMode,
          connectorBaseUrl: input.connectorBaseUrl,
          processName: input.processName,
          processCode: input.processCode,
        });
      } catch {
        // Fall through to LLM only when the deterministic structured-template parser
        // cannot understand the provided text.
      }

      const parsedDocument = await this.tryBuildTextGuideFlowBundleWithLlm(content, {
        connectorName: input.connectorName || input.processName,
        oaUrl: input.connectorBaseUrl || undefined,
      });
      if (parsedDocument) {
        const bundle = buildPageAutomationFlowBundleFromStructuredGuideDocument({
          parsedDocument,
          accessMode: input.accessMode as 'rpa' | 'url',
          connectorBaseUrl: input.connectorBaseUrl,
          processName: input.processName,
          processCode: input.processCode,
        });

        return {
          definitions: bundle.flows || [],
          normalizedAuthoringMode: 'text' as const,
          authoringText: content,
        };
      }
    }

    return buildProcessLibraryFlowDefinitions({
      content,
      accessMode: input.accessMode,
      authoringMode: input.authoringMode,
      connectorBaseUrl: input.connectorBaseUrl,
      processName: input.processName,
      processCode: input.processCode,
    });
  }

  private async tryBuildTextGuideFlowBundleWithLlm(
    guideText: string,
    input: {
      connectorName?: string;
      oaUrl?: string;
    },
  ): Promise<StructuredGuideDocument | null> {
    try {
      const parsedDocument = await this.textGuideLlmParserService.parse({
        guideText,
        connectorName: input.connectorName,
        oaUrl: input.oaUrl,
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
    } catch {
      return null;
    }
  }

  private syncAuthoringTextTemplate(
    source: string,
    input: {
      processName: string;
      processCode: string;
      description: string | null;
      persistProcessCode?: boolean;
    },
  ) {
    const lines = String(source || '').split(/\r?\n/);
    const nextLines = [...lines];

    const replaceOrInsert = (pattern: RegExp, value: string, insertIndex: number) => {
      const index = nextLines.findIndex((line) => pattern.test(String(line || '').trim()));
      if (index >= 0) {
        nextLines[index] = value;
        return;
      }
      nextLines.splice(insertIndex, 0, value);
    };

    replaceOrInsert(/^(?:#{1,6}\s*)?流程\s*(?:[:：]|\s+)/u, `流程: ${input.processName}`, 0);

    const flowLineIndex = nextLines.findIndex((line) => /^(?:#{1,6}\s*)?流程\s*(?:[:：]|\s+)/u.test(String(line || '').trim()));
    const processCodeLineIndex = nextLines.findIndex((line) => /^(?:流程编码|processCode)\s*[:：]/iu.test(String(line || '').trim()));
    if (processCodeLineIndex >= 0) {
      nextLines[processCodeLineIndex] = `流程编码: ${input.processCode}`;
    } else if (input.persistProcessCode) {
      nextLines.splice(flowLineIndex >= 0 ? flowLineIndex + 1 : 1, 0, `流程编码: ${input.processCode}`);
    }

    const descriptionIndex = nextLines.findIndex((line) => /^(?:描述|说明|简介|流程描述|description)\s*[:：]/iu.test(String(line || '').trim()));
    if (input.description) {
      const normalizedDescription = `描述: ${input.description}`;
      if (descriptionIndex >= 0) {
        nextLines[descriptionIndex] = normalizedDescription;
      } else {
        const processCodeIndex = nextLines.findIndex((line) => /^(?:流程编码|processCode)\s*[:：]/iu.test(String(line || '').trim()));
        nextLines.splice(processCodeIndex >= 0 ? processCodeIndex + 1 : 2, 0, normalizedDescription);
      }
    } else if (descriptionIndex >= 0) {
      nextLines.splice(descriptionIndex, 1);
    }

    return nextLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  private async publishManualProcessTemplate(
    tenantId: string,
    connector: {
      id: string;
      name: string;
      identityScope: string | null;
      oaType: string;
      baseUrl: string | null;
    },
    payload: ManualProcessTemplatePayload,
    expectedSupersedesId?: string,
    actor?: ProcessLibraryMutationActor,
  ) {
    const template = await this.prisma.$transaction(async (tx) => {
      const latestTemplate = await tx.processTemplate.findFirst({
        where: {
          tenantId,
          connectorId: connector.id,
          processCode: payload.processCode,
        },
        orderBy: {
          version: 'desc',
        },
      });

      if (expectedSupersedesId && latestTemplate && latestTemplate.id !== expectedSupersedesId) {
        throw new BadRequestException('当前流程已有更新版本，请刷新后重试');
      }

      const remoteProcess = await tx.remoteProcess.upsert({
        where: {
          connectorId_remoteProcessId: {
            connectorId: connector.id,
            remoteProcessId: payload.processCode,
          },
        },
        create: {
          tenantId,
          connectorId: connector.id,
          remoteProcessId: payload.processCode,
          remoteProcessCode: payload.processCode,
          remoteProcessName: payload.processName,
          processCategory: payload.processCategory,
          sourceHash: payload.sourceHash,
          sourceVersion: '1',
          status: 'active',
          metadata: {
            source: 'process_library_manual',
            description: payload.description,
          },
          lastSchemaSyncAt: new Date(),
          lastDriftCheckAt: new Date(),
        },
        update: {
          remoteProcessCode: payload.processCode,
          remoteProcessName: payload.processName,
          processCategory: payload.processCategory,
          sourceHash: payload.sourceHash,
          status: 'active',
          metadata: {
            source: 'process_library_manual',
            description: payload.description,
          },
          lastSchemaSyncAt: new Date(),
          lastDriftCheckAt: new Date(),
        },
      });

      if (tx.mCPTool?.updateMany && payload.accessMode === 'api') {
        await tx.mCPTool.updateMany({
          where: {
            connectorId: connector.id,
            flowCode: payload.processCode,
            toolName: {
              startsWith: `manual_${payload.processCode}_`,
            },
          },
          data: {
            enabled: false,
          },
        });
      }

      const nextVersion = (latestTemplate?.version || 0) + 1;
      const primaryApiTool = payload.apiTools.find((tool) => tool.category === 'submit');
      const publishedDefinition = this.isDirectLinkDefinition(payload.definition)
        ? withDirectLinkRuntimeCompletionKind({
          definition: payload.definition as any,
          completionKind: 'submitted',
        })
        : payload.definition;
      const publishedRuntimeDefinition = this.isDirectLinkDefinition(publishedDefinition)
        ? this.ensureDirectLinkQueryRuntime(publishedDefinition as Record<string, any>)
        : publishedDefinition;
      const submitModes = this.isDirectLinkDefinition(publishedRuntimeDefinition)
        ? (this.hasNetworkRequest(publishedRuntimeDefinition.runtime?.networkSubmit) ? ['url'] : [])
        : (payload.hasApiSubmit
          ? ['api']
          : (payload.hasRpaSubmit ? ['vision'] : []));
      const queryModes = this.isDirectLinkDefinition(publishedRuntimeDefinition)
        ? (this.hasNetworkRequest(publishedRuntimeDefinition.runtime?.networkStatus) ? ['url'] : [])
        : (payload.hasApiQuery
          ? ['api']
          : (payload.hasRpaQuery ? ['vision'] : []));
      const runtimeManifest = buildProcessRuntimeManifest({
        submitPaths: submitModes,
        queryStatusPaths: queryModes,
        definition: publishedRuntimeDefinition as any,
        endpoints: payload.apiTools.map((tool) => ({
          path: tool.apiEndpoint,
          method: tool.httpMethod,
          category: tool.category,
        })),
      });
      const executionModes = toExecutionModesFromRuntimeManifest(runtimeManifest);
      const uiHints = {
        runtimeManifest,
        executionModes,
        pageFlowDefinition: publishedRuntimeDefinition,
        source: 'process_library_manual',
        ...(primaryApiTool
          ? {
              apiMethod: primaryApiTool.httpMethod,
              apiPath: primaryApiTool.apiEndpoint,
              endpoints: this.buildApiUiHintsEndpoints(payload.apiTools),
            }
          : {}),
        authoring: {
          mode: payload.authoringMode,
          accessMode: payload.accessMode,
          inputMethod: payload.inputMethod,
          textTemplate: payload.authoringText,
        },
        validationResult: {
          status: 'running',
          reason: '系统正在自动校验该流程的接入链路，请稍候。',
          checkedMode: 'system_preflight',
        },
      } as unknown as Prisma.InputJsonValue;

      const template = await tx.processTemplate.create({
        data: {
          tenantId,
          connectorId: connector.id,
          remoteProcessId: remoteProcess.id,
          processCode: payload.processCode,
          processName: payload.processName,
          processCategory: payload.processCategory,
          description: payload.description,
          version: nextVersion,
          status: 'published',
          falLevel: payload.falLevel,
          sourceHash: payload.sourceHash,
          sourceVersion: String(nextVersion),
          supersedesId: latestTemplate?.id,
          schema: {
            fields: payload.schemaFields,
          },
          rules: null,
          permissions: null,
          uiHints,
          lastSyncedAt: new Date(),
          publishedAt: new Date(),
        },
        include: {
          connector: {
            select: {
              id: true,
              name: true,
              oaType: true,
              oclLevel: true,
            },
          },
        },
      });

      await tx.processTemplate.updateMany({
        where: {
          tenantId,
          connectorId: connector.id,
          processCode: payload.processCode,
          status: 'published',
          NOT: { id: template.id },
        },
        data: {
          status: 'archived',
        },
      });

      await tx.remoteProcess.update({
        where: { id: remoteProcess.id },
        data: {
          latestTemplateId: template.id,
          sourceVersion: String(template.version),
        },
      });

      await this.processToolRegistryService.registerPublishedTemplate({
        id: template.id,
        tenantId,
        connectorId: connector.id,
        processCode: template.processCode,
        processName: template.processName,
        description: template.description,
        version: template.version,
        falLevel: template.falLevel,
        schema: template.schema,
        uiHints: template.uiHints,
      }, {
        sourceType: 'manual',
        accessMode: payload.accessMode,
        transaction: tx,
      });

      return template;
    });

    this.scheduleAutoValidation({
      tenantId,
      templateId: template.id,
      connectorId: connector.id,
      processCode: payload.processCode,
      processName: payload.processName,
      accessMode: payload.accessMode,
      userId: actor?.userId,
    });

    return template;
  }

  private ensureDirectLinkQueryRuntime(definition: Record<string, any>) {
    const runtime = definition.runtime && typeof definition.runtime === 'object' && !Array.isArray(definition.runtime)
      ? definition.runtime as Record<string, any>
      : {};
    const existingNetworkStatus = runtime.networkStatus && typeof runtime.networkStatus === 'object' && !Array.isArray(runtime.networkStatus)
      ? runtime.networkStatus as Record<string, any>
      : {};
    if (Object.keys(existingNetworkStatus).length > 0) {
      return definition;
    }

    return {
      ...definition,
      runtime: {
        ...runtime,
      },
    };
  }

  private buildApiUiHintsEndpoints(apiTools: ProcessLibraryApiToolDefinition[]) {
    return apiTools.map((tool) => ({
      toolName: tool.toolName,
      category: tool.category === 'query' ? 'query' : 'submit',
      method: tool.httpMethod,
      path: tool.apiEndpoint,
    }));
  }
}
