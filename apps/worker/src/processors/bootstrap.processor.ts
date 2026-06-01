import { Process, Processor } from '@nestjs/bull';
import { Job } from 'bull';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../services/prisma.service';
import axios from 'axios';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { ApiAnalyzerAgent, BusinessProcess, Endpoint } from '../agents/api-analyzer.agent';
import { BootstrapRepairAgent } from '../agents/bootstrap-repair.agent';
import { recordRuntimeDiagnostic } from '@uniflow/agent-kernel';
import { SystemInferenceEngine } from '@uniflow/compat-engine';
import { BootstrapOrchestratorService } from '../bootstrap-runtime/bootstrap-orchestrator.service';
import {
  annotatePageFieldWithRuntimeContract,
  BOOTSTRAP_JOB_HEARTBEAT_INTERVAL_MS,
  BOOTSTRAP_PUBLISH_TRANSACTION_MAX_WAIT_MS,
  BOOTSTRAP_PUBLISH_TRANSACTION_TIMEOUT_MS,
  BOOTSTRAP_TERMINAL_STATUSES,
  buildProcessToolRuntimeBundle,
  buildProcessToolSchema,
  buildProcessRuntimeManifest,
  buildFullUrl,
  getNestedValue,
  hasPageFlowNetworkRequest,
  isDirectLinkPageFlowDefinition,
  isRuntimeVerifiedPageField,
  normalizeDirectLinkPageFlowDefinition,
  normalizePageFieldRole,
  normalizeProcessName,
  parsePageFlowDefinitions,
  resolveAssistantFieldPresentation,
  runtimeFieldIdentitiesMatch,
  shouldExposePageFieldToApplicant,
  toExecutionModesFromRuntimeManifest,
  type PageActionDefinition,
  type PageFieldBinding,
  type PageFlowDefinition,
  type PageStepDefinition,
  type RuntimeFieldContract,
} from '@uniflow/shared-types';
import type {
  BootstrapFlowExecutionContract,
  BootstrapRuntimeContract,
  BootstrapRuntimeEvidence,
  BootstrapValidationDecision,
} from '../bootstrap-runtime/contracts/bootstrap-runtime.types';
import { StructuredGuideToolsService } from '../bootstrap-runtime/tools/structured-guide-tools.service';
import { SharedToolsService } from '../bootstrap-runtime/tools/shared-tools.service';
import { ModelingToolsService } from '../bootstrap-runtime/tools/modeling-tools.service';
import { BootstrapArtifactService } from '../bootstrap-runtime/bootstrap-artifact.service';
import type {
  BootstrapArtifactRecord,
  BootstrapFlowModelArtifact,
  BootstrapSemanticAuditArtifact,
} from '../bootstrap-runtime/contracts/bootstrap-runtime.types';
import {
  hasBootstrapPageFlowMaterialSourceType,
  normalizeDefinitionsForBootstrapSourceContext,
  scoreBootstrapPageFlowSourceCandidate,
} from '../utils/bootstrap-page-flow-source.util';

type ValidationOverall = 'passed' | 'partial' | 'failed';
type ValidationFailureType =
  | 'auth_failed'
  | 'network_unreachable'
  | 'endpoint_not_found'
  | 'param_error'
  | 'mapping_error'
  | 'purpose_mismatch'
  | 'server_error'
  | 'missing_submit'
  | 'no_base_url'
  | 'truth_missing'
  | 'field_verification_incomplete'
  | 'probe_timeout'
  | 'locator_missing'
  | 'unknown';

const USER_INPUT_VALIDATION_FAILURE_TYPES = new Set<ValidationFailureType>([
  'param_error',
  'mapping_error',
  'missing_submit',
  'no_base_url',
  'purpose_mismatch',
]);

type RepairAttemptStatus = 'fixed' | 'failed' | 'skipped' | 'rejected';

type EndpointProbeStatus = 'passed' | 'failed' | 'skipped';

interface EndpointProbeResult {
  endpointName: string;
  category: string;
  method: string;
  path: string;
  status: EndpointProbeStatus;
  checkedWith: 'core_validation' | 'endpoint_probe';
  reachable: boolean;
  usable: boolean;
  statusCode?: number | null;
  responseStructureValid?: boolean | null;
  statusFound?: boolean | null;
  failureType?: ValidationFailureType;
  reason?: string | null;
}

interface ProcessValidationResult {
  processCode: string;
  overall: ValidationOverall;
  validationSkipped?: boolean;
  checkedMode?: string;
  failureType?: ValidationFailureType;
  repairable?: boolean;
  paramStructure?: any;
  submit?: any;
  query?: any;
  cancel?: any;
  runtimeFieldContracts?: any[];
  fieldContracts?: any[];
  flowBlueprint?: Record<string, any> | null;
  declaredFieldCoverage?: any[];
  businessRecordEvidence?: any;
  fieldProbeResults?: any[];
  fieldProbeSummary?: any;
  probeAttempts?: any[];
  probeSummary?: {
    totalAttempts: number;
    submitAttempts: number;
    fieldProbeAttempts: number;
    statusQueryAttempts: number;
    llmAssistUsed: boolean;
    confirmedBy?: 'declared_query_status' | 'dynamic_query_status' | 'field_probe' | null;
  };
  diagnostics?: any;
  endpointChecks?: EndpointProbeResult[];
  reason?: string;
}

interface ValidationSummary {
  validationResults: ProcessValidationResult[];
  passedProcesses: BusinessProcess[];
  passedCount: number;
  partialCount: number;
  failedCount: number;
}

interface ValidationOptions {
  reportId?: string;
  evidenceType?: string;
  evidenceLabel?: string;
}

interface FlowRepairSummary {
  automated: boolean;
  attempts: number;
  lastStatus: RepairAttemptStatus | 'not_attempted';
  lastFailureType: ValidationFailureType | null;
  lastSummary: string | null;
  lastConfidence: number | null;
  lastAttemptAt: string | null;
}

interface BootstrapProcessJobPayload {
  jobId: string;
  queueJobId?: string;
  recoveryTrigger?: string;
}

const MAX_SELF_HEAL_ATTEMPTS = 2;
const REPAIRABLE_FAILURE_TYPES = new Set<ValidationFailureType>([
  'param_error',
  'endpoint_not_found',
  'mapping_error',
  'missing_submit',
  'purpose_mismatch',
  'field_verification_incomplete',
  'locator_missing',
  'probe_timeout',
]);

@Processor('bootstrap')
@Injectable()
export class BootstrapProcessor {
  private readonly logger = new Logger(BootstrapProcessor.name);
  private readonly apiAnalyzer = new ApiAnalyzerAgent();
  private readonly bootstrapRepairAgent = new BootstrapRepairAgent();
  private readonly systemInferenceEngine = new SystemInferenceEngine();
  private readonly prisma: PrismaService;
  private readonly structuredGuideTools = new StructuredGuideToolsService();
  private readonly sharedTools = new SharedToolsService();
  private readonly modelingTools = new ModelingToolsService(this.sharedTools, this.structuredGuideTools);
  private cookieSessionCache: Map<string, { cookie: string; expiresAt: number }> = new Map();
  private missingBootstrapArtifactsTableLogged = false;

  constructor(
    @Inject('PrismaService') prisma: PrismaService,
    @Optional() private readonly bootstrapOrchestrator?: BootstrapOrchestratorService,
    @Optional() private readonly bootstrapArtifactService?: BootstrapArtifactService,
  ) {
    this.prisma = prisma;
  }

  @Process('process')
  async handleBootstrap(job: Job<BootstrapProcessJobPayload>) {
    const { jobId, queueJobId } = job.data;
    let stopHeartbeat: (() => void) | undefined;

    try {
      this.logger.log(`Processing job ${jobId}${queueJobId ? ` (queue ${queueJobId})` : ''}`);

      let bootstrapJob = await this.loadBootstrapJob(jobId);

      if (!bootstrapJob) {
        throw new Error(`Job ${jobId} not found`);
      }

      const queueGuard = this.shouldSkipQueuedExecution(bootstrapJob, queueJobId);
      if (queueGuard.skip) {
        this.logger.warn(`Skipping bootstrap job ${jobId}: ${queueGuard.reason}`);
        return { success: false, skipped: true, reason: queueGuard.reason };
      }

      stopHeartbeat = this.startJobHeartbeat(jobId);
      await this.touchJobHeartbeat(jobId);

      if (this.bootstrapOrchestrator) {
        try {
          await this.bootstrapOrchestrator.initializeContext({
            bootstrapJob,
            queueJobId,
            recoveryTrigger: job.data.recoveryTrigger,
          });
        } catch (error: any) {
          throw new Error(`Bootstrap runtime initialization failed for ${jobId}: ${error?.message || error || 'unknown error'}`);
        }
      }

      // 1. DISCOVERING
      await this.transitionState(jobId, 'DISCOVERING');
      const apiDoc = await this.runDiscovery(bootstrapJob);

      // 2. PARSING
      await this.transitionState(jobId, 'PARSING');
      const parsedProcesses = await this.runParsing(bootstrapJob, apiDoc);

      const totalEp = parsedProcesses.reduce((sum, process) => sum + process.endpoints.length, 0);
      const pageFlowSummary = this.summarizePageFlowValidation(parsedProcesses);
      const report = await this.prisma.bootstrapReport.create({
        data: {
          bootstrapJobId: jobId,
          oclLevel: 'OCL0',
          coverage: 0,
          confidence: 0.5,
          risk: 'medium',
          evidence: [{
            type: this.isPageFlowOnlyBootstrap(bootstrapJob) ? 'page_flow_analysis' : 'llm_analysis',
            description: this.isPageFlowOnlyBootstrap(bootstrapJob)
              ? `${pageFlowSummary.label} identified ${parsedProcesses.length} business processes with ${totalEp} synthetic actions`
              : `LLM Agent identified ${parsedProcesses.length} business processes with ${totalEp} endpoints`,
            confidence: 0.5,
          }],
          recommendation: '',
        },
      });
      const reportId = report.id;

      if (parsedProcesses.length === 0) {
        const userFacingReason = '未从你提供的初始化材料中识别出可办理的业务流程。请检查文档或模板是否包含流程名称、办理步骤、提交接口/提交动作，以及必要的字段说明。';
        this.logger.warn(`No business processes identified for job ${jobId}`);
        await this.appendReportEvidence(reportId, [{
          type: 'parsing_failure',
          description: userFacingReason,
          confidence: 0,
        }], {
          oclLevel: 'OCL0',
          coverage: 0,
          confidence: 0,
          risk: 'high',
          recommendation: userFacingReason,
        });
        await this.transitionState(jobId, 'FAILED', {
          completedAt: new Date(),
          lastError: userFacingReason,
          stalledReason: userFacingReason,
        });
        if (this.bootstrapOrchestrator) {
          await this.bootstrapOrchestrator.recordRuntimeOutcome({
            bootstrapJobId: jobId,
            finalStatus: 'FAILED',
            reason: userFacingReason,
          }).catch(() => undefined);
        }
        return { success: false, reason: 'no_business_processes' };
      }

      // 3. AUTH_PROBING — 自动探测认证方式
      const pageFlowOnlyBootstrap = this.isPageFlowOnlyBootstrap(bootstrapJob);

      if (!pageFlowOnlyBootstrap) {
        await this.transitionState(jobId, 'AUTH_PROBING');
        await this.runAuthProbing(bootstrapJob, parsedProcesses, apiDoc);
        bootstrapJob = await this.loadBootstrapJob(jobId);

        if (!bootstrapJob) {
          throw new Error(`Job ${jobId} not found after auth probing`);
        }
      }

      await this.transitionState(jobId, 'VALIDATING');
      let workingProcesses = parsedProcesses;
      const bootstrapValidationSkipped = this.shouldSkipBootstrapValidation(bootstrapJob);
      let validationSummary = bootstrapValidationSkipped
        ? await this.buildSkippedBootstrapValidationSummary(bootstrapJob, workingProcesses, reportId)
        : pageFlowOnlyBootstrap
          ? await this.buildPageFlowValidationSummary(bootstrapJob, workingProcesses, reportId)
          : await this.runValidation(bootstrapJob, workingProcesses, {
              reportId,
              evidenceType: 'deep_validation',
              evidenceLabel: 'Initial validation',
            });

      if (!bootstrapValidationSkipped && !pageFlowOnlyBootstrap && validationSummary.failedCount + validationSummary.partialCount > 0) {
        const selfHealingResult = await this.runSelfHealing(
          bootstrapJob,
          apiDoc,
          workingProcesses,
          validationSummary,
          reportId,
        );
        workingProcesses = selfHealingResult.processes;
        validationSummary = selfHealingResult.validationSummary;
      }

      // 5. NORMALIZING
      await this.transitionState(jobId, 'NORMALIZING');
      await this.runNormalization(jobId, workingProcesses, validationSummary.validationResults, reportId);

      let prePublishRound: {
        runtimeEvidence: BootstrapRuntimeEvidence;
        decision: BootstrapValidationDecision;
        runtimeContract: BootstrapRuntimeContract;
        publishableFlowCodes: string[];
        runtimeReachableFlowCodes: string[];
        contractIncompleteFlowCodes: string[];
        blockedFlowCodes: string[];
      } | null = null;
      if (!bootstrapValidationSkipped && this.bootstrapOrchestrator) {
        try {
          prePublishRound = await this.bootstrapOrchestrator.runRuntimeValidationRound({
            bootstrapJobId: jobId,
            validationResults: validationSummary.validationResults,
            flowModels: this.buildBootstrapFlowModels(bootstrapJob),
          });
          const runtimeEnrichedJob = await this.loadBootstrapJob(jobId);
          if (!runtimeEnrichedJob) {
            throw new Error(`Job ${jobId} not found after runtime validation round`);
          }
          bootstrapJob = runtimeEnrichedJob;
        } catch (error: any) {
          throw new Error(`Bootstrap runtime gate failed for ${jobId}: ${error?.message || error || 'unknown error'}`);
        }
      }
      const publishableFlowCodes = prePublishRound
        ? [...new Set(prePublishRound.publishableFlowCodes)]
        : validationSummary.passedProcesses.map((process) => process.processCode);
      const runtimeReachableFlowCodes = prePublishRound
        ? [...new Set(prePublishRound.runtimeReachableFlowCodes)]
        : publishableFlowCodes;
      const runtimePassedFlowCodes = prePublishRound?.decision?.criticReports?.length
        ? [
            ...new Set(
              prePublishRound.decision.criticReports
                .filter((report) => report.publishable === true)
                .map((report) => String(report.processCode || '').trim())
                .filter(Boolean),
            ),
          ]
        : publishableFlowCodes;
      if (prePublishRound) {
        validationSummary = this.applyRuntimeDecisionToValidationSummary(
          workingProcesses,
          validationSummary,
          runtimePassedFlowCodes,
          prePublishRound.blockedFlowCodes,
          prePublishRound.runtimeEvidence,
        );
      }
      const blockedFlowCodes = prePublishRound
        ? [...new Set([
            ...prePublishRound.blockedFlowCodes,
            ...validationSummary.validationResults
              .filter((result) =>
                result.overall !== 'passed'
                && !runtimeReachableFlowCodes.includes(result.processCode),
              )
              .map((result) => result.processCode),
          ])]
        : validationSummary.validationResults
          .filter((result) => result.overall !== 'passed')
          .map((result) => result.processCode);
      const failureReason = this.buildUserFacingBootstrapFailureReason(
        workingProcesses,
        validationSummary,
        prePublishRound?.decision.reason || '初始化校验未通过，未发布流程。',
      );
      const finalStatus: 'PUBLISHED' | 'VALIDATION_FAILED' = publishableFlowCodes.length === workingProcesses.length
        ? 'PUBLISHED'
        : 'VALIDATION_FAILED';

      if (prePublishRound) {
        await this.appendRuntimeGateReportEvidence(
          reportId,
          workingProcesses,
          validationSummary,
          finalStatus,
          prePublishRound,
        );
      }

      const gatedPublishableFlowCodes = publishableFlowCodes.length > 0
        ? new Set(publishableFlowCodes)
        : null;
      const gatedPassedProcesses = gatedPublishableFlowCodes
        ? workingProcesses.filter((process) => gatedPublishableFlowCodes.has(process.processCode))
        : validationSummary.passedProcesses;
      const combinedFailedProcessCodes = validationSummary.validationResults
        .filter((result) =>
          result.overall === 'failed'
          || (result.overall !== 'passed' && !runtimeReachableFlowCodes.includes(result.processCode)),
        )
        .map((result) => String(result.processCode || '').trim())
        .filter(Boolean);

      if (finalStatus === 'VALIDATION_FAILED') {
        const authPendingConnectorId = await this.provisionAuthPendingConnectorIfNeeded({
          bootstrapJob,
          processes: workingProcesses,
          validationSummary,
        });

        if (authPendingConnectorId) {
          await this.transitionState(jobId, 'AUTH_PENDING', {
            completedAt: new Date(),
            lastError: failureReason,
            stalledReason: '等待认证绑定或后端登录配置后继续实测',
            connector: {
              connect: {
                id: authPendingConnectorId,
              },
            },
          });
          await this.prisma.adapterBuild.create({
            data: {
              bootstrapJobId: jobId,
              adapterType: pageFlowOnlyBootstrap ? 'rpa' : 'mcp',
              generatedCode: '// Bootstrap blocked by auth readiness; connector provisioned for delegated auth continuation',
              buildStatus: 'failed',
              buildLog: JSON.stringify(validationSummary.validationResults),
            },
          });
          if (this.bootstrapOrchestrator) {
            await this.bootstrapOrchestrator.recordRuntimeOutcome({
              bootstrapJobId: jobId,
              finalStatus: 'AUTH_PENDING',
              reason: failureReason,
              failedProcessCodes: combinedFailedProcessCodes,
              publishedCount: 0,
              publishableFlowCodes: [],
              runtimeReachableFlowCodes,
              contractIncompleteFlowCodes: prePublishRound?.contractIncompleteFlowCodes || [],
              blockedFlowCodes: combinedFailedProcessCodes,
            }).catch(() => undefined);
          }
          return { success: false, reason: 'auth_pending' };
        }

        await this.disableArtifactsForFailedProcesses(bootstrapJob, combinedFailedProcessCodes);
        await this.transitionState(jobId, 'VALIDATION_FAILED', {
          completedAt: new Date(),
          lastError: failureReason,
        });
        await this.prisma.adapterBuild.create({
          data: {
            bootstrapJobId: jobId,
            adapterType: pageFlowOnlyBootstrap ? 'rpa' : 'mcp',
            generatedCode: pageFlowOnlyBootstrap
              ? '// Validation failed: no page flows were eligible for publishing'
              : '// Validation failed: no flows were eligible for MCP registration',
            buildStatus: 'failed',
            buildLog: JSON.stringify(validationSummary.validationResults),
          },
        });
        if (this.bootstrapOrchestrator) {
          await this.bootstrapOrchestrator.recordRuntimeOutcome({
            bootstrapJobId: jobId,
            finalStatus: 'VALIDATION_FAILED',
            reason: failureReason,
            failedProcessCodes: combinedFailedProcessCodes,
            publishedCount: 0,
            publishableFlowCodes: [],
            runtimeReachableFlowCodes,
            contractIncompleteFlowCodes: prePublishRound?.contractIncompleteFlowCodes || [],
            blockedFlowCodes: combinedFailedProcessCodes,
          }).catch(() => undefined);
        }
        return { success: false, reason: 'validation_failed' };
      }

      // 6. COMPILING (包含 MCP Generation + Publishing)
      await this.transitionState(jobId, 'COMPILING');
      const compileStatus: 'PUBLISHED' = 'PUBLISHED';
      await this.runCompiling(
        bootstrapJob,
        gatedPassedProcesses,
        validationSummary.validationResults,
        compileStatus,
        combinedFailedProcessCodes,
        prePublishRound,
      );

      if (this.bootstrapOrchestrator) {
        await this.bootstrapOrchestrator.recordRuntimeOutcome({
          bootstrapJobId: jobId,
          finalStatus: compileStatus,
          reason: compileStatus === 'PUBLISHED'
            ? 'Bootstrap runtime pipeline completed and all validated flows were published.'
            : 'Bootstrap runtime pipeline partially published validated flows and left failed flows blocked.',
          failedProcessCodes: combinedFailedProcessCodes,
          publishedCount: gatedPassedProcesses.length,
          publishableFlowCodes,
          runtimeReachableFlowCodes,
          contractIncompleteFlowCodes: prePublishRound?.contractIncompleteFlowCodes || [],
          blockedFlowCodes,
        }).catch(() => undefined);
      }

      this.logger.log(`Job ${jobId} completed successfully`);
      return { success: true };
    } catch (error: any) {
      this.logger.error(`Job ${jobId} failed: ${error.message}`, error.stack);
      recordRuntimeDiagnostic({
        source: 'worker',
        category: 'system',
        eventType: 'worker_error',
        level: 'error',
        scope: 'bootstrap.handleBootstrap',
        message: error.message,
        data: {
          jobId,
          queueJobId,
          stack: error.stack,
        },
      });
      await this.transitionState(jobId, 'FAILED', {
        completedAt: new Date(),
        lastError: error.message || 'Bootstrap pipeline failed',
      }).catch(() => {});
      if (this.bootstrapOrchestrator) {
        await this.bootstrapOrchestrator.recordRuntimeOutcome({
          bootstrapJobId: jobId,
          finalStatus: 'FAILED',
          reason: error.message || 'Bootstrap pipeline failed',
        }).catch(() => undefined);
      }
      throw error;
    } finally {
      stopHeartbeat?.();
    }
  }

  // ============================================================
  // DISCOVERY 阶段
  // ============================================================

  private async runDiscovery(bootstrapJob: any): Promise<string | null> {
    this.logger.log(`Running discovery for ${bootstrapJob.oaUrl || 'uploaded doc'}`);

    if (this.getBootstrapMode(bootstrapJob) === 'page_flow_only') {
      this.logger.log('Skipping API discovery because the job is configured for page automation only');
      return null;
    }

    // 1. 优先使用上传的文档内容
    const docSource = bootstrapJob.sources.find(
      (s: any) => s.sourceContent && ['openapi', 'swagger', 'custom'].includes(s.sourceType),
    );

    if (docSource?.sourceContent) {
      this.logger.log(`Using inline API doc (${docSource.sourceType})`);
      let enrichedContent = docSource.sourceContent;

      // 如果有 OA URL 和认证信息，尝试拉取真实表单数据丰富文档
      if (bootstrapJob.oaUrl && bootstrapJob.authConfig) {
        enrichedContent = await this.enrichWithLiveFormData(
          docSource.sourceContent,
          bootstrapJob.oaUrl,
          bootstrapJob.authConfig,
        );
      }

      return enrichedContent;
    }

    // 2. 尝试从 URL 获取文档
    const openApiSource = bootstrapJob.sources.find(
      (s: any) => s.sourceType === 'openapi' && s.sourceUrl,
    );

    if (openApiSource?.sourceUrl) {
      try {
        const response = await axios.get(openApiSource.sourceUrl, { timeout: 30000 });
        const content = typeof response.data === 'string'
          ? response.data
          : JSON.stringify(response.data, null, 2);
        this.logger.log(`Fetched API doc from URL (${content.length} chars)`);
        return content;
      } catch (error: any) {
        this.logger.warn(`Failed to fetch API doc: ${error.message}`);
      }
    }

    this.logger.warn(`No API doc found for job ${bootstrapJob.id}`);
    return null;
  }

  /**
   * 从 OA 系统拉取真实流程模板数据，合并到 API 文档中
   */
  private async enrichWithLiveFormData(
    documentContent: string,
    oaUrl: string,
    authConfig: any,
  ): Promise<string> {
    this.logger.log(`Attempting to enrich doc with live form data from ${oaUrl}`);

    try {
      const auth = authConfig || {};

      if (!auth.username || !auth.password) {
        this.logger.warn('username or password not configured in authConfig, skipping enrichment');
        return documentContent;
      }

      // 1. 登录获取 session（复用 loginForCookie 的缓存逻辑）
      const cookieHeader = await this.loginForCookie(oaUrl, auth);
      if (!cookieHeader) {
        this.logger.warn('Failed to get cookie session, skipping enrichment');
        return documentContent;
      }

      // 2. 拉取流程模板列表
      const formsPath = auth.formsPath || this.findFormsEndpointPath(documentContent);
      if (!formsPath) {
        this.logger.warn('No forms endpoint detected from API document, skipping enrichment');
        return documentContent;
      }
      const formsRes = await axios.get(buildFullUrl(oaUrl, formsPath), {
        timeout: 10000,
        headers: { Cookie: cookieHeader },
        validateStatus: () => true,
      });

      if (formsRes.status >= 400 || !formsRes.data?.forms) {
        this.logger.warn('Forms endpoint not available or returned no data');
        return documentContent;
      }

      const forms = formsRes.data.forms;
      if (!Array.isArray(forms) || forms.length === 0) {
        return documentContent;
      }

      this.logger.log(`Fetched ${forms.length} form templates from OA system`);

      // 3. 将流程模板数据追加到文档内容中
      const formsSection = `

=== OA 系统实际流程模板数据（来自 ${formsPath} 接口的真实返回） ===
以下是 OA 系统中实际注册的所有流程模板，每个流程通过统一接口提交，
使用 formCode 字段区分不同流程类型。请为每个流程模板都生成对应的 process 定义。

${JSON.stringify(forms, null, 2)}

=== 重要说明 ===
- 上面每个 form 对象就是一个独立的业务流程
- formCode 对应 processCode（需转为大写下划线格式）
- fields 数组包含了每个流程的完整字段定义
- workflow 数组包含了审批流程步骤
- 请确保为每一个 form 都生成对应的 process，不要遗漏
`;

      return documentContent + formsSection;
    } catch (error: any) {
      this.logger.warn(`Failed to enrich with live form data: ${error.message}`);
      return documentContent;
    }
  }

  // ============================================================
  // PARSING 阶段
  // ============================================================

  private async runParsing(bootstrapJob: any, apiDoc: string | null): Promise<BusinessProcess[]> {
    if (!apiDoc) {
      const pageFlowDefinitions = this.getPageFlowDefinitions(bootstrapJob);
      if (pageFlowDefinitions.length > 0) {
        this.logger.log(`No API doc found, building ${pageFlowDefinitions.length} page-flow processes`);
        return this.buildProcessesFromPageFlowDefinitions(pageFlowDefinitions);
      }

      this.logger.log('No API doc found, skipping parsing');
      return [];
    }

    this.logger.log(`Analyzing API documentation with LLM Agent`);
    const baseUrl = this.resolveBaseUrl(bootstrapJob);

    const result = await this.apiAnalyzer.execute(
      { docContent: apiDoc, oaUrl: bootstrapJob.oaUrl ?? undefined, baseUrl },
      { tenantId: bootstrapJob.tenantId, traceId: bootstrapJob.id },
    );

    if (!result.success || !result.data) {
      this.logger.error(`API Analyzer failed: ${result.error}`);
      return [];
    }

    this.logger.log(
      `Identified ${result.data.processes.length} business processes, ${result.data.totalEndpoints} endpoints`,
    );
    return result.data.processes;
  }

  private buildBootstrapFlowModels(bootstrapJob: any): BootstrapFlowModelArtifact[] {
    const artifactFlowModels = this.getBootstrapFlowModelsFromArtifacts(bootstrapJob);
    if (artifactFlowModels.length > 0) {
      return this.applySemanticAuditsToBootstrapFlowModels(
        artifactFlowModels,
        this.getBootstrapSemanticAuditsFromArtifacts(bootstrapJob),
      );
    }

    try {
      const sourceBundle = this.sharedTools.buildSourceBundle({ bootstrapJob });
      const flowModels = this.modelingTools.buildDraftFlowModelArtifacts(sourceBundle);
      return this.applySemanticAuditsToBootstrapFlowModels(
        flowModels,
        this.modelingTools.buildSemanticAuditArtifacts(sourceBundle, flowModels),
      );
    } catch {
      return [];
    }
  }

  private async buildPageFlowValidationSummary(
    bootstrapJob: any,
    processes: BusinessProcess[],
    reportId: string,
  ): Promise<ValidationSummary> {
    const flowModels = this.buildBootstrapFlowModels(bootstrapJob);
    const pageFlowDefinitions = this.getPageFlowDefinitions(bootstrapJob);
    const definitionByCode = new Map(pageFlowDefinitions.map((definition) => [String(definition.processCode || '').trim(), definition]));
    const validationResults: ProcessValidationResult[] = [];
    await this.persistFlowProbeTaskQueue({
      bootstrapJobId: bootstrapJob.id,
      reportId,
      processes,
      definitions: pageFlowDefinitions,
      flowModels,
    });
    for (let index = 0; index < processes.length; index += 1) {
      const process = processes[index];
      await this.persistPageFlowValidationProgress({
        bootstrapJobId: bootstrapJob.id,
        reportId,
        process,
        processIndex: index,
        processCount: processes.length,
        validationResults,
        stage: 'running',
      });
      const pageFlowKind = this.inferPageFlowKind(process);
      const definition = definitionByCode.get(process.processCode);

      if (!definition) {
        validationResults.push({
          processCode: process.processCode,
          overall: 'failed',
          failureType: 'missing_submit',
          repairable: false,
          reason: `${this.describePageFlowLabel(pageFlowKind)} missing executable page-flow definition`,
          endpointChecks: process.endpoints.map((endpoint) => ({
            endpointName: endpoint.name,
            category: endpoint.category,
            method: endpoint.method,
            path: endpoint.path,
            status: 'failed',
            checkedWith: 'core_validation',
            reachable: false,
            usable: false,
            reason: '未找到可执行的流程定义',
          })),
        });
        await this.persistPageFlowValidationProgress({
          bootstrapJobId: bootstrapJob.id,
          reportId,
          process,
          processIndex: index,
          processCount: processes.length,
          validationResults,
          stage: 'completed',
        });
        continue;
      }

      try {
        const probe = await this.runInlineRuntimeProbeValidation(bootstrapJob, process, definition);
        validationResults.push({
          processCode: process.processCode,
          overall: probe.overall,
          failureType: this.normalizeValidationFailureType(probe.failureType),
          repairable: probe.repairable === true,
          submit: probe.execution?.submitResult,
          query: probe.queryResult?.statusResult,
          runtimeFieldContracts: Array.isArray(probe.runtimeFieldContracts)
            ? probe.runtimeFieldContracts
            : undefined,
          fieldContracts: Array.isArray(probe.fieldContracts)
            ? probe.fieldContracts
            : undefined,
          flowBlueprint: probe.flowBlueprint && typeof probe.flowBlueprint === 'object'
            ? probe.flowBlueprint
            : undefined,
          declaredFieldCoverage: Array.isArray(probe.declaredFieldCoverage)
            ? probe.declaredFieldCoverage
            : undefined,
          businessRecordEvidence: probe.businessRecordEvidence && typeof probe.businessRecordEvidence === 'object'
            ? probe.businessRecordEvidence
            : undefined,
          fieldProbeResults: Array.isArray(probe.fieldProbeResults)
            ? probe.fieldProbeResults
            : undefined,
          fieldProbeSummary: probe.fieldProbeSummary && typeof probe.fieldProbeSummary === 'object'
            ? probe.fieldProbeSummary
            : undefined,
          probeAttempts: Array.isArray(probe.probeAttempts)
            ? probe.probeAttempts
            : undefined,
          probeSummary: probe.probeSummary && typeof probe.probeSummary === 'object'
            ? probe.probeSummary
            : undefined,
          diagnostics: probe.diagnostics && typeof probe.diagnostics === 'object'
            ? probe.diagnostics
            : undefined,
          reason: probe.reason,
          endpointChecks: Array.isArray(probe.endpointChecks)
            ? probe.endpointChecks.map((endpoint: any) => ({
              endpointName: String(endpoint.endpointName || '').trim() || `${process.processName} ${endpoint.category || 'action'}`,
              category: String(endpoint.category || '').trim() || 'submit',
              method: String(endpoint.method || (this.isDirectLinkDefinition(definition) ? 'URL' : 'RPA')).trim() || (this.isDirectLinkDefinition(definition) ? 'URL' : 'RPA'),
              path: String(endpoint.path || '').trim() || `inline://${process.processCode}/${endpoint.category || 'submit'}`,
              status: endpoint.status === 'passed' || endpoint.status === 'failed' ? endpoint.status : 'skipped',
              checkedWith: endpoint.checkedWith === 'system_submit_probe' ? 'endpoint_probe' : 'core_validation',
              reachable: endpoint.reachable === true,
              usable: endpoint.usable === true && probe.overall === 'passed',
              failureType: endpoint.status === 'passed'
                ? undefined
                : this.normalizeValidationFailureType(endpoint.failureType),
              reason: typeof endpoint.reason === 'string' ? endpoint.reason : null,
            }))
            : [],
        });
        await this.persistRuntimeFieldProbeResults({
          bootstrapJobId: bootstrapJob.id,
          reportId,
          process,
          runtimeFieldContracts: Array.isArray(probe.runtimeFieldContracts)
            ? probe.runtimeFieldContracts
            : [],
          declaredFieldCoverage: Array.isArray(probe.declaredFieldCoverage)
            ? probe.declaredFieldCoverage
            : [],
          probe,
        });
      } catch (error: any) {
        const failureType = this.mapRuntimeProbeFailureType({
          status: 'failed',
          reason: error?.message || 'unknown error',
        }) || 'unknown';
        validationResults.push({
          processCode: process.processCode,
          overall: 'failed',
          failureType,
          repairable: REPAIRABLE_FAILURE_TYPES.has(failureType),
          reason: `Internal page-flow probe failed: ${error.message || 'unknown error'}`,
          endpointChecks: process.endpoints.map((endpoint) => ({
            endpointName: endpoint.name,
            category: endpoint.category,
            method: endpoint.method,
            path: endpoint.path,
            status: 'failed',
            checkedWith: 'endpoint_probe',
            reachable: false,
            usable: false,
            failureType,
            reason: error.message || 'internal page-flow probe failed',
          })),
        });
      }
      await this.persistPageFlowValidationProgress({
        bootstrapJobId: bootstrapJob.id,
        reportId,
        process,
        processIndex: index,
        processCount: processes.length,
        validationResults,
        stage: 'completed',
      });
    }

    const passedProcesses = processes.filter((process) =>
      validationResults.some((result) => result.processCode === process.processCode && result.overall === 'passed'),
    );

    const summary: ValidationSummary = {
      validationResults,
      passedProcesses,
      passedCount: validationResults.filter((item) => item.overall === 'passed').length,
      partialCount: validationResults.filter((item) => item.overall === 'partial').length,
      failedCount: validationResults.filter((item) => item.overall === 'failed').length,
    };
    const pageFlowSummary = this.summarizePageFlowValidation(processes);

    await this.appendReportEvidence(reportId, [{
      type: 'page_flow_validation',
      description: `${pageFlowSummary.label}: ${summary.passedCount} passed, ${summary.partialCount} partial, ${summary.failedCount} failed`,
      confidence: summary.failedCount === 0 && summary.partialCount === 0 ? 0.82 : summary.passedCount > 0 ? 0.58 : 0.34,
      passed: summary.passedCount,
      partial: summary.partialCount,
      failed: summary.failedCount,
    }], {
      oclLevel: summary.passedCount > 0 ? this.computeOclLevel(passedProcesses) : 'OCL0',
      coverage: processes.length > 0 ? summary.passedCount / processes.length : 0,
      confidence: summary.failedCount === 0 && summary.partialCount === 0 ? 0.82 : summary.passedCount > 0 ? 0.58 : 0.34,
      risk: summary.failedCount === 0 && summary.partialCount === 0 ? 'medium' : summary.passedCount > 0 ? 'medium' : 'high',
      recommendation: summary.failedCount === 0 && summary.partialCount === 0
        ? pageFlowSummary.successRecommendation
        : '部分流程虽然具备提交能力，但仍停留在语义草稿或字段契约未验证状态；需继续 runtime probe 完成真实字段结构学习后再发布。',
    });

    return summary;
  }

  private shouldSkipBootstrapValidation(bootstrapJob: any): boolean {
    const authConfig = (bootstrapJob?.authConfig as Record<string, any> | null) || {};
    if (authConfig.validationEnabled === true || authConfig.enableValidation === true) {
      return false;
    }
    if (authConfig.validationEnabled === false || authConfig.enableValidation === false) {
      return true;
    }

    const envFlag = String(process.env.BOOTSTRAP_RUNTIME_VALIDATION_ENABLED || '').trim().toLowerCase();
    if (['false', '0', 'off', 'disabled'].includes(envFlag)) {
      return true;
    }
    if (['true', '1', 'on', 'enabled'].includes(envFlag)) {
      return false;
    }

    return false;
  }

  private async buildSkippedBootstrapValidationSummary(
    bootstrapJob: any,
    processes: BusinessProcess[],
    reportId: string,
  ): Promise<ValidationSummary> {
    const flowModels = this.buildBootstrapFlowModels(bootstrapJob);
    const pageFlowDefinitions = this.getPageFlowDefinitions(bootstrapJob);
    await this.persistFlowProbeTaskQueue({
      bootstrapJobId: bootstrapJob.id,
      reportId,
      processes,
      definitions: pageFlowDefinitions,
      flowModels,
    });

    const reason = '初始化校验未执行：当前配置关闭了真实 runtime 校验，流程不能视为验证通过。';
    const validationResults = processes.map<ProcessValidationResult>((process) => ({
      processCode: process.processCode,
      overall: 'partial',
      validationSkipped: true,
      checkedMode: 'bootstrap_validation_reserved',
      repairable: false,
      reason,
      endpointChecks: process.endpoints.map((endpoint) => ({
        endpointName: endpoint.name,
        category: endpoint.category,
        method: endpoint.method,
        path: endpoint.path,
        status: 'skipped',
        checkedWith: 'core_validation',
        reachable: false,
        usable: false,
        reason,
      })),
    }));
    const summary = this.summarizeValidationResults(processes, validationResults);

    await this.prisma.bootstrapJob.update({
      where: { id: bootstrapJob.id },
      data: {
        currentStage: 'VALIDATING',
        lastHeartbeatAt: new Date(),
        stalledReason: `初始化校验已跳过；${processes.length} 个流程不会按“已验证通过”发布。`,
      },
    }).catch(() => undefined);

    await this.appendReportEvidence(reportId, [{
      type: 'bootstrap_validation_reserved',
      description: `Bootstrap validation skipped by current configuration: ${processes.length} flows marked publishable with validation reserved.`,
      passed: summary.passedCount,
      partial: summary.partialCount,
      failed: summary.failedCount,
      skipped: processes.length,
      details: validationResults as any,
      timestamp: new Date().toISOString(),
    }], {
      oclLevel: this.computeOclLevel(processes),
      coverage: processes.length > 0 ? 1 : 0,
      confidence: 0.5,
      risk: 'medium',
      recommendation: '当前初始化不执行真实校验，仅保留校验位并继续发布。后续开启真实校验后可重新验证字段契约和业务终态。',
    });

    return summary;
  }

  private async persistFlowProbeTaskQueue(input: {
    bootstrapJobId: string;
    reportId: string;
    processes: BusinessProcess[];
    definitions: PageFlowDefinition[];
    flowModels: BootstrapFlowModelArtifact[];
  }) {
    const definitionByCode = new Map(
      input.definitions.map((definition) => [String(definition.processCode || '').trim(), definition] as const),
    );
    const flowModelByCode = new Map(
      input.flowModels.map((flowModel) => [String(flowModel.processCode || '').trim(), flowModel] as const),
    );

    for (const [index, process] of input.processes.entries()) {
      const definition = definitionByCode.get(process.processCode);
      const flowModel = flowModelByCode.get(process.processCode);
      const exposedDefinitionFieldKeys = new Set(
        (definition?.fields || [])
          .filter((field) => shouldExposePageFieldToApplicant(field as PageFieldBinding))
          .map((field) => String((field as Record<string, any>).key || '').trim())
          .filter(Boolean),
      );
      const fieldQueue = (flowModel?.fieldSemantics || [])
        .filter((field) => field.stage === 'launch')
        .filter((field) => {
          const fieldKey = String(field.fieldKey || '').trim();
          if (definition?.fields?.length) {
            return Boolean(fieldKey && exposedDefinitionFieldKeys.has(fieldKey));
          }
          return shouldExposePageFieldToApplicant({
            role: this.mapBootstrapRoleToPageFieldRole(field.role),
            type: field.controlType,
            uiHints: {
              readonly: field.editable === false,
            },
          });
        })
        .map((field, fieldIndex) => ({
          order: fieldIndex + 1,
          fieldKey: field.fieldKey,
          label: field.label,
          role: field.role,
          controlType: field.controlType,
          required: field.required,
          multiple: field.multiple,
          stage: field.stage,
          contractStatus: field.contractStatus,
          sourceEvidenceRefs: field.sourceEvidenceRefs,
        }));

      await this.bootstrapArtifactService?.createArtifact({
        bootstrapJobId: input.bootstrapJobId,
        roundNo: 0,
        artifactType: 'flow_probe_task',
        artifactKey: `flow_probe_task:${process.processCode}`,
        producerAgent: 'plan_agent',
        status: 'active',
        confidence: flowModel?.verificationState.completenessScore || 0,
        content: {
          reportId: input.reportId,
          processIndex: index,
          processCode: process.processCode,
          processName: process.processName,
          endpointCount: process.endpoints.length,
          pageFlowKind: this.inferPageFlowKind(process),
          definition: definition || null,
          flowModel: flowModel || null,
          fieldQueue,
        },
      }).catch(() => undefined);

      for (const field of fieldQueue) {
        await this.bootstrapArtifactService?.createArtifact({
          bootstrapJobId: input.bootstrapJobId,
          roundNo: 0,
          artifactType: 'field_probe',
          artifactKey: `field_probe:${process.processCode}:${field.fieldKey}`,
          producerAgent: 'runtime_agent',
          status: 'active',
          confidence: typeof flowModel?.verificationState.completenessScore === 'number'
            ? flowModel.verificationState.completenessScore
            : 0,
          content: {
            reportId: input.reportId,
            processCode: process.processCode,
            processName: process.processName,
            fieldOrder: field.order,
            field,
          },
        }).catch(() => undefined);
      }
    }
  }

  private async persistRuntimeFieldProbeResults(input: {
    bootstrapJobId: string;
    reportId: string;
    process: BusinessProcess;
    runtimeFieldContracts: any[];
    declaredFieldCoverage: any[];
    probe: Record<string, any>;
  }) {
    if (!this.bootstrapArtifactService) {
      return;
    }

    const coverageByFieldKey = new Map(
      input.declaredFieldCoverage
        .map((item) => [String(item?.fieldKey || '').trim(), item] as const)
        .filter(([fieldKey]) => Boolean(fieldKey)),
    );
    const contractByFieldKey = new Map(
      input.runtimeFieldContracts
        .map((contract) => [String(contract?.fieldKey || '').trim(), contract] as const)
        .filter(([fieldKey]) => Boolean(fieldKey)),
    );
    const fieldProbeByFieldKey = new Map(
      (Array.isArray(input.probe?.fieldProbeResults) ? input.probe.fieldProbeResults : [])
        .map((result: any) => [String(result?.fieldKey || '').trim(), result] as const)
        .filter(([fieldKey]) => Boolean(fieldKey)),
    );
    const fieldContractByFieldKey = new Map(
      (Array.isArray(input.probe?.fieldContracts) ? input.probe.fieldContracts : [])
        .map((contract: any) => [String(contract?.fieldKey || '').trim(), contract] as const)
        .filter(([fieldKey]) => Boolean(fieldKey)),
    );
    const fieldKeys = new Set([
      ...coverageByFieldKey.keys(),
      ...contractByFieldKey.keys(),
      ...fieldProbeByFieldKey.keys(),
    ]);
    const allProbeAttempts = Array.isArray(input.probe?.probeAttempts)
      ? input.probe.probeAttempts
      : [];

    for (const fieldKey of fieldKeys) {
      const coverage = coverageByFieldKey.get(fieldKey);
      const contract = contractByFieldKey.get(fieldKey);
      const fieldProbe = this.mergeRuntimeFieldProbeArtifactFieldProbe({
        fieldProbe: fieldProbeByFieldKey.get(fieldKey),
        fieldContract: fieldContractByFieldKey.get(fieldKey),
        runtimeContract: contract,
        coverage,
        probeAttempts: allProbeAttempts,
        fieldKey,
      });
      const artifactStatus = this.resolveRuntimeFieldProbeArtifactStatus(fieldProbe, coverage, contract);
      await this.bootstrapArtifactService.createArtifact({
        bootstrapJobId: input.bootstrapJobId,
        roundNo: 0,
        artifactType: 'field_probe',
        artifactKey: `field_probe:${input.process.processCode}:${fieldKey}:runtime_result`,
        producerAgent: 'runtime_agent',
        status: artifactStatus,
        confidence: this.resolveRuntimeFieldProbeArtifactConfidence(fieldProbe, artifactStatus, coverage, contract),
        content: {
          reportId: input.reportId,
          processCode: input.process.processCode,
          processName: input.process.processName,
          fieldKey,
          fieldProbe: fieldProbe || null,
          coverage: coverage || null,
          contract: contract || null,
          fieldContracts: Array.isArray(input.probe?.fieldContracts)
            ? input.probe.fieldContracts
            : [],
          flowBlueprint: input.probe?.flowBlueprint && typeof input.probe.flowBlueprint === 'object'
            ? input.probe.flowBlueprint
            : null,
          runtimeOverall: input.probe?.overall || null,
          runtimeFailureType: input.probe?.failureType || null,
          runtimeReason: input.probe?.reason || null,
          fieldProbeSummary: input.probe?.fieldProbeSummary || null,
          probeSummary: input.probe?.probeSummary || null,
          probeAttempts: this.filterFieldScopedProbeAttempts(allProbeAttempts, {
            fieldKey,
            label: String(fieldProbe?.label || coverage?.label || contract?.label || '').trim() || null,
          }),
        },
      }).catch(() => undefined);
    }
  }

  private mergeRuntimeFieldProbeArtifactFieldProbe(input: {
    fieldProbe: any;
    fieldContract: any;
    runtimeContract: any;
    coverage: any;
    probeAttempts: any[];
    fieldKey: string;
  }) {
    const base = input.fieldProbe && typeof input.fieldProbe === 'object' ? { ...input.fieldProbe } : {
      fieldKey: input.fieldKey,
      label: input.coverage?.label || input.fieldContract?.label || null,
    };
    const fieldContract = input.fieldContract && typeof input.fieldContract === 'object'
      ? input.fieldContract
      : null;
    const runtimeContract = input.runtimeContract && typeof input.runtimeContract === 'object'
      ? input.runtimeContract
      : null;
    const scopedAttempts = this.filterFieldScopedProbeAttempts(input.probeAttempts, {
      fieldKey: input.fieldKey,
      label: String(base.label || input.coverage?.label || fieldContract?.label || runtimeContract?.label || '').trim() || null,
    });
    const latestFieldAttempt = [...scopedAttempts]
      .reverse()
      .find((attempt) => String(attempt?.phase || '').trim() === 'field_probe');
    const latestDetails = latestFieldAttempt && typeof latestFieldAttempt.details === 'object' && latestFieldAttempt.details && !Array.isArray(latestFieldAttempt.details)
      ? latestFieldAttempt.details as Record<string, any>
      : {};

    const runtimeVerificationStatus = String(
      runtimeContract?.verificationStatus || runtimeContract?.truthLevel || '',
    ).trim();
    const runtimeEvidence = Array.isArray(runtimeContract?.evidence)
      ? runtimeContract.evidence.map((item: unknown) => String(item || '').trim()).filter(Boolean)
      : [];
    const runtimeBusinessVerified = runtimeVerificationStatus === 'business_verified';
    const runtimeReadbackVerified = runtimeContract?.readbackVerified === true
      || runtimeBusinessVerified
      || runtimeVerificationStatus === 'readback_verified'
      || runtimeEvidence.includes('readback_verified');
    const runtimeRequestVerified = runtimeVerificationStatus === 'request_verified';
    const runtimeRequestBound = runtimeRequestVerified
      || runtimeEvidence.includes('request_binding')
      || Boolean(runtimeContract?.writeContract?.target?.requestFieldName)
      || Boolean(runtimeContract?.requestFieldName);
    const runtimeSystemResolved = runtimeVerificationStatus === 'system_resolved'
      || runtimeEvidence.includes('system_derived');
    const runtimeReadonlyResolved = runtimeEvidence.includes('readonly')
      || String(runtimeContract?.controlFamily || '').trim() === 'readonly';

    const businessVerified = runtimeBusinessVerified || fieldContract?.businessVerified === true || base.businessVerified === true;
    const readbackVerified = runtimeReadbackVerified || fieldContract?.readbackVerified === true || base.readbackVerified === true;
    const requestVerified = runtimeRequestVerified || fieldContract?.requestVerified === true || base.requestVerified === true;
    const requestBound = runtimeRequestBound || fieldContract?.requestBound === true || base.requestBound === true;
    const systemResolved = runtimeSystemResolved || fieldContract?.systemResolved === true || base.systemResolved === true;
    const readonlyResolved = runtimeReadonlyResolved || fieldContract?.readonlyResolved === true || base.readonlyResolved === true;
    const probeStatus = businessVerified || readbackVerified || systemResolved || readonlyResolved
      ? 'verified'
      : (fieldContract?.verificationStatus === 'blocked' || base.probeStatus === 'blocked')
        ? 'blocked'
        : 'needs_probe';

    return {
      ...base,
      label: base.label || input.coverage?.label || fieldContract?.label || runtimeContract?.label || null,
      probeStatus,
      businessVerified,
      readbackVerified,
      requestVerified,
      requestBound,
      systemResolved,
      readonlyResolved,
      requestPath: fieldContract?.requestPath || base.requestPath || latestDetails.requestPath || null,
      readbackPath: fieldContract?.readbackPath
        || runtimeContract?.readbackPath
        || runtimeContract?.readbackContract?.target?.readbackPath
        || base.readbackPath
        || latestDetails.readbackPath
        || null,
      blockingReason: probeStatus === 'verified'
        ? null
        : (base.blockingReason || fieldContract?.blockingReason || latestDetails.blockingReason || null),
      runtimeAttemptCount: Array.isArray(scopedAttempts)
        ? scopedAttempts.filter((attempt) => String(attempt?.phase || '').trim() === 'field_probe').length
        : 0,
      runtimeFailedAttemptCount: Array.isArray(scopedAttempts)
        ? scopedAttempts.filter((attempt) => String(attempt?.phase || '').trim() === 'field_probe' && attempt?.success !== true).length
        : 0,
      runtimeLastAttempt: latestFieldAttempt || null,
      runtimeFailureKinds: Array.from(new Set(
        (Array.isArray(scopedAttempts) ? scopedAttempts : [])
          .filter((attempt) => String(attempt?.phase || '').trim() === 'field_probe' && attempt?.success !== true)
          .map((attempt) => String((attempt?.details as any)?.failureKind || attempt?.error || '').trim())
          .filter(Boolean),
      )),
    };
  }

  private filterFieldScopedProbeAttempts(
    probeAttempts: any[],
    declared: {
      fieldKey: string;
      label?: string | null;
    },
  ) {
    const attempts = Array.isArray(probeAttempts) ? probeAttempts : [];
    return attempts.filter((attempt) => {
      if (!attempt || typeof attempt !== 'object') {
        return false;
      }
      if (String(attempt.phase || '').trim() !== 'field_probe') {
        return true;
      }
      const details = typeof attempt.details === 'object' && attempt.details && !Array.isArray(attempt.details)
        ? attempt.details as Record<string, any>
        : {};
      const attemptFieldKey = String(details.fieldKey || '').trim();
      const attemptLabel = String(details.label || '').trim();
      if (attemptFieldKey && attemptFieldKey === declared.fieldKey) {
        return true;
      }
      if (
        declared.label
        && attemptLabel
        && String(declared.label).trim() === attemptLabel
      ) {
        return true;
      }
      return false;
    });
  }

  private resolveRuntimeFieldProbeArtifactStatus(
    fieldProbe: any,
    coverage: any,
    contract: any,
  ) {
    const probeStatus = String(fieldProbe?.probeStatus || '').trim();
    if (probeStatus === 'verified') {
      return 'verified';
    }
    if (probeStatus === 'blocked') {
      return 'blocked';
    }
    if (probeStatus === 'needs_probe') {
      return 'active';
    }
    if (probeStatus === 'skipped') {
      return 'skipped';
    }
    return coverage?.filled === true || contract ? 'verified' : 'observed';
  }

  private resolveRuntimeFieldProbeArtifactConfidence(
    fieldProbe: any,
    artifactStatus: string,
    coverage: any,
    contract: any,
  ) {
    if (typeof fieldProbe?.confidence === 'number') {
      return fieldProbe.confidence;
    }
    if (artifactStatus === 'verified') {
      return 0.92;
    }
    if (artifactStatus === 'blocked') {
      return 0.32;
    }
    if (artifactStatus === 'active') {
      return 0.52;
    }
    if (artifactStatus === 'skipped') {
      return 0.2;
    }
    return coverage?.filled === true || contract ? 0.82 : 0.42;
  }

  private async persistPageFlowValidationProgress(input: {
    bootstrapJobId: string;
    reportId: string;
    process: BusinessProcess;
    processIndex: number;
    processCount: number;
    validationResults: ProcessValidationResult[];
    stage: 'running' | 'completed';
  }) {
    const completedCount = input.validationResults.length;
    const currentOrdinal = input.processIndex + 1;
    const stageLabel = input.stage === 'running'
      ? `正在校验流程 ${currentOrdinal}/${input.processCount}: ${input.process.processName}`
      : `已完成流程 ${currentOrdinal}/${input.processCount}: ${input.process.processName}`;

    await this.prisma.bootstrapJob.update({
      where: { id: input.bootstrapJobId },
      data: {
        currentStage: 'VALIDATING',
        lastHeartbeatAt: new Date(),
        stalledReason: `${stageLabel}，当前已产出 ${completedCount}/${input.processCount} 条校验结果`,
      },
    }).catch(() => undefined);

    await this.appendReportEvidence(input.reportId, [{
      type: 'page_flow_validation_progress',
      description: stageLabel,
      confidence: 0.35,
      processCode: input.process.processCode,
      processName: input.process.processName,
      completedCount,
      totalCount: input.processCount,
      latestResult: input.stage === 'completed'
        ? (input.validationResults[input.validationResults.length - 1] || null)
        : null,
    }]).catch(() => undefined);

    if (this.bootstrapArtifactService) {
      await this.bootstrapArtifactService.createArtifact({
        bootstrapJobId: input.bootstrapJobId,
        roundNo: 0,
        artifactType: 'verification_report',
        artifactKey: `verification_report:page_flow_progress:${input.process.processCode}`,
        producerAgent: 'runtime_agent',
        content: {
          stage: input.stage,
          processIndex: input.processIndex,
          processCount: input.processCount,
          processCode: input.process.processCode,
          processName: input.process.processName,
          completedCount,
          validationResults: input.validationResults,
        },
      }).catch(() => undefined);
    }
  }

  // ============================================================
  // AUTH_PROBING 阶段 — 自动探测认证方式
  // ============================================================

  private async runAuthProbing(
    bootstrapJob: any,
    processes: BusinessProcess[],
    apiDoc: string | null,
  ): Promise<void> {
    const baseUrl = this.resolveBaseUrl(bootstrapJob);
    if (!baseUrl || baseUrl === 'http://localhost') {
      this.logger.warn('No valid baseUrl, skipping auth probing');
      return;
    }

    const userAuth = (bootstrapJob.authConfig as Record<string, any>) || {};

    // 如果用户已经明确指定了 authType 且有完整凭证，跳过探测
    if (userAuth.authType && this.hasCredentials(userAuth)) {
      this.logger.log(`Auth type already specified: ${userAuth.authType}, skipping probing`);
      return;
    }

    this.logger.log('Starting auth probing...');
    const probeLog: string[] = [];
    const systemInference = await this.systemInferenceEngine.infer({
      baseUrl,
      oaUrl: bootstrapJob.oaUrl || baseUrl,
      openApiUrl: bootstrapJob.openApiUrl || undefined,
      apiDoc,
      processes,
      userAuth,
      trace: {
        scope: 'worker.bootstrap.auth_inference',
        traceId: `${bootstrapJob.id}:auth-probing`,
        tenantId: bootstrapJob.tenantId,
      },
    });

    const authHint = systemInference.authHint || null;
    const loginEndpoints = systemInference.loginEndpoints.map((endpoint) => ({
      method: endpoint.method,
      path: endpoint.path,
    }));

    probeLog.push(`systemInference: ${JSON.stringify({
      source: systemInference.source,
      preferredAuthType: systemInference.preferredAuthType,
      oaType: systemInference.oaType,
      authCandidates: systemInference.authCandidates,
      authHint: systemInference.authHint,
      loginEndpoints: systemInference.loginEndpoints,
      signals: systemInference.signals,
    })}`);
    probeLog.push(`authHint: ${JSON.stringify(authHint)}`);
    probeLog.push(`loginEndpoints: ${loginEndpoints.map(e => `${e.method} ${e.path}`).join(', ') || 'none'}`);

    // 2. 先尝试无认证访问
    const probeTargets = systemInference.noAuthProbeTargets.length > 0
      ? systemInference.noAuthProbeTargets
      : this.buildNoAuthProbeTargets(baseUrl, processes, apiDoc, userAuth);
    probeLog.push(`probeTargets: ${probeTargets.join(', ') || 'none'}`);
    const noAuthResult = await this.probeNoAuth(probeTargets);
    if (noAuthResult) {
      probeLog.push(`No auth required — direct access works on ${noAuthResult}`);
      await this.updateAuthConfig(bootstrapJob.id, { ...userAuth, authType: 'none' }, probeLog);
      return;
    }

    // 3. 如果共享推理给出了 token/header 方向，优先按该方向探测
    if (authHint?.type && userAuth.token && ['apikey', 'oauth2', 'bearer'].includes(authHint.type)) {
      const rankedHintCandidates = systemInference.authCandidates.filter((candidate) => candidate.type === authHint.type);
      const hintResult = await this.probeTokenHeaders(
        baseUrl,
        userAuth.token,
        rankedHintCandidates.length > 0 ? rankedHintCandidates : [authHint],
      );
      if (hintResult) {
        probeLog.push(`authHint probe succeeded: ${hintResult.authType}, header=${hintResult.headerName}`);
        await this.updateAuthConfig(bootstrapJob.id, { ...userAuth, ...hintResult }, probeLog);
        return;
      }
      probeLog.push('authHint probe failed, falling back to login probing');
    }

    // 4. 用 loginEndpoints 尝试登录
    if (userAuth.username && userAuth.password && loginEndpoints.length > 0) {
      for (const ep of loginEndpoints) {
        const loginUrl = buildFullUrl(baseUrl, ep.path);
        probeLog.push(`Trying login: POST ${loginUrl}`);

        const loginResult = await this.probeLogin(baseUrl, loginUrl, userAuth.username, userAuth.password);
        if (loginResult) {
          probeLog.push(`Login probe succeeded: ${loginResult.authType}`);
          await this.updateAuthConfig(bootstrapJob.id, {
            ...userAuth,
            ...loginResult,
            loginPath: ep.path,
          }, probeLog);
          return;
        }
        probeLog.push(`Login probe failed for ${ep.path}`);
      }
    }

    // 5. 尝试 Basic Auth
    if (userAuth.username && userAuth.password) {
      probeLog.push('Trying Basic Auth');
      const basicResult = await this.probeBasicAuth(baseUrl, userAuth.username, userAuth.password);
      if (basicResult) {
        probeLog.push('Basic Auth probe succeeded');
        await this.updateAuthConfig(bootstrapJob.id, {
          ...userAuth,
          authType: 'basic',
        }, probeLog);
        return;
      }
      probeLog.push('Basic Auth probe failed');
    }

    // 6. 如果用户提供了 token，按共享推理给出的候选顺序探测 header 方式
    if (userAuth.token) {
      const rankedTokenCandidates = systemInference.authCandidates.filter((candidate) =>
        ['apikey', 'oauth2', 'bearer'].includes(candidate.type),
      );
      probeLog.push(`Trying token with ranked candidates: ${rankedTokenCandidates.map((candidate) => `${candidate.type}:${candidate.headerName || 'default'}`).join(', ') || 'default'}`);
      const tokenResult = await this.probeTokenHeaders(baseUrl, userAuth.token, rankedTokenCandidates);
      if (tokenResult) {
        probeLog.push(`Token probe succeeded: header=${tokenResult.headerName}`);
        await this.updateAuthConfig(bootstrapJob.id, {
          ...userAuth,
          ...tokenResult,
        }, probeLog);
        return;
      }
      probeLog.push('Token probe failed');
    }

    // 7. 全部失败
    probeLog.push('All auth probing methods failed');
    this.logger.warn(`Auth probing failed for job ${bootstrapJob.id}`);

    // 保留用户原始配置，记录探测日志
    await this.updateAuthConfig(bootstrapJob.id, {
      ...userAuth,
      authType: userAuth.authType || 'unknown',
      _probeStatus: 'failed',
    }, probeLog);
  }

  // ── Auth probing helpers ────────────────────────────────────

  private hasCredentials(auth: Record<string, any>): boolean {
    return !!(auth.token || (auth.username && auth.password));
  }

  private extractAuthHint(apiDoc: string | null): { type?: string; headerName?: string } | null {
    if (!apiDoc) return null;
    try {
      const doc = JSON.parse(apiDoc.split('\n===')[0]); // 去掉 enrichment 部分
      const schemes = doc.components?.securitySchemes || doc.securityDefinitions || {};
      for (const [, scheme] of Object.entries(schemes)) {
        const s = scheme as any;
        if (s.type === 'oauth2') return { type: 'oauth2' };
        if (s.type === 'apiKey' && s.in === 'cookie') return { type: 'cookie', headerName: s.name };
        if (s.type === 'apiKey') return { type: 'apikey', headerName: s.name };
        if (s.type === 'http' && s.scheme === 'basic') return { type: 'basic' };
        if (s.type === 'http' && s.scheme === 'bearer') return { type: 'bearer' };
      }
    } catch {
      // not JSON or no security schemes
    }
    return null;
  }

  private findLoginEndpoints(
    processes: BusinessProcess[],
    apiDoc: string | null,
  ): Array<{ method: string; path: string }> {
    const results: Array<{ method: string; path: string }> = [];
    const seen = new Set<string>();

    // 从 LLM 解析的 processes 中找
    for (const proc of processes) {
      for (const ep of proc.endpoints) {
        if (this.isLoginEndpoint(ep.method, ep.path) && !seen.has(ep.path)) {
          results.push({ method: ep.method, path: ep.path });
          seen.add(ep.path);
        }
      }
    }

    // 从原始 API 文档的 paths 中找
    if (apiDoc) {
      try {
        const doc = JSON.parse(apiDoc.split('\n===')[0]);
        for (const [path, pathItem] of Object.entries(doc.paths || {})) {
          for (const method of Object.keys(pathItem as any)) {
            if (this.isLoginEndpoint(method, path) && !seen.has(path)) {
              results.push({ method: method.toUpperCase(), path });
              seen.add(path);
            }
          }
        }
      } catch {
        // not JSON
      }
    }

    // fallback 常见路径
    const fallbacks = ['/api/auth/login', '/api/login', '/login', '/auth/login', '/api/token', '/oauth/token'];
    for (const path of fallbacks) {
      if (!seen.has(path)) {
        results.push({ method: 'POST', path });
      }
    }

    return results;
  }

  private isLoginEndpoint(method: string, path: string): boolean {
    if (method.toUpperCase() !== 'POST') return false;
    const p = path.toLowerCase();
    return p.includes('/login')
      || p.includes('/signin')
      || p.includes('/auth/token')
      || p.includes('/oauth/token')
      || p.includes('/session');
  }

  private buildNoAuthProbeTargets(
    baseUrl: string,
    processes: BusinessProcess[],
    apiDoc: string | null,
    authConfig: Record<string, any>,
  ): string[] {
    const targets = new Set<string>();

    for (const process of processes) {
      for (const endpoint of process.endpoints) {
        if (endpoint.method === 'GET' && !endpoint.path.includes('{')) {
          targets.add(buildFullUrl(baseUrl, endpoint.path));
        }
      }
    }

    if (authConfig.formsPath) {
      targets.add(buildFullUrl(baseUrl, authConfig.formsPath));
    }

    targets.add(buildFullUrl(baseUrl, '/api/forms'));
    targets.add(buildFullUrl(baseUrl, '/api/applications'));

    if (apiDoc) {
      try {
        const doc = JSON.parse(apiDoc.split('\n===')[0]);
        for (const [path, pathItem] of Object.entries(doc.paths || {})) {
          if (path.includes('{')) continue;
          if (!this.isCandidateBusinessPath(path)) continue;
          const hasGet = !!(pathItem as any)?.get;
          if (hasGet) {
            targets.add(buildFullUrl(baseUrl, path));
          }
        }
      } catch {
        // ignore non-JSON doc
      }
    }

    return Array.from(targets);
  }

  private async probeNoAuth(targets: string[]): Promise<string | null> {
    for (const target of targets) {
      try {
        const resp = await axios.get(target, { timeout: 5000, validateStatus: () => true });
        if (resp.status === 401 || resp.status === 403) {
          continue;
        }

        const contentType = String(resp.headers['content-type'] || '').toLowerCase();
        const isHtml = contentType.includes('text/html') || this.looksLikeHtmlPage(resp.data);
        if (resp.status >= 200 && resp.status < 300 && !isHtml) {
          return target;
        }
      } catch {
        // continue
      }
    }

    return null;
  }

  private isCandidateBusinessPath(path: string): boolean {
    const lower = path.toLowerCase();
    if (lower.includes('{')) return false;
    if (/(auth|login|logout|health|metrics|swagger|docs|admin|config|system)/i.test(lower)) {
      return false;
    }
    return /(form|application|request|submission|workflow|process)/i.test(lower);
  }

  private looksLikeHtmlPage(data: any): boolean {
    return typeof data === 'string' && /<html|<!doctype html/i.test(data);
  }

  private async probeWithHint(
    baseUrl: string,
    hint: { type?: string; headerName?: string },
    userAuth: Record<string, any>,
  ): Promise<{ authType: string; headerName?: string; headerPrefix?: string } | null> {
    const token = userAuth.token;
    if (!token) return null;

    const attempts: Array<{ headerName: string; headerValue: string; authType: string; headerPrefix?: string }> = [];

    if (hint.type === 'bearer') {
      attempts.push({ headerName: 'Authorization', headerValue: `Bearer ${token}`, authType: 'bearer', headerPrefix: 'Bearer ' });
    } else if (hint.type === 'apikey' && hint.headerName) {
      attempts.push({ headerName: hint.headerName, headerValue: token, authType: 'apikey' });
    }

    for (const attempt of attempts) {
      try {
        const resp = await axios.get(baseUrl, {
          timeout: 5000,
          headers: { [attempt.headerName]: attempt.headerValue },
          validateStatus: () => true,
        });
        if (resp.status >= 200 && resp.status < 400) {
          return { authType: attempt.authType, headerName: attempt.headerName, headerPrefix: attempt.headerPrefix };
        }
      } catch {
        // continue
      }
    }
    return null;
  }

  private async probeLogin(
    baseUrl: string,
    loginUrl: string,
    username: string,
    password: string,
  ): Promise<{ authType: string; headerName?: string; headerPrefix?: string; token?: string } | null> {
    try {
      const resp = await axios.post(
        loginUrl,
        { username, password },
        { timeout: 10000, validateStatus: () => true },
      );

      if (resp.status >= 400) return null;

      // Case A: Set-Cookie → cookie 模式
      const setCookies = resp.headers['set-cookie'];
      if (setCookies && setCookies.length > 0) {
        // 验证 cookie 是否有效
        const cookie = setCookies.map((c: string) => c.split(';')[0]).join('; ');
        const verifyResp = await axios.get(baseUrl, {
          timeout: 5000,
          headers: { Cookie: cookie },
          validateStatus: () => true,
        });
        if (verifyResp.status >= 200 && verifyResp.status < 400) {
          return { authType: 'cookie' };
        }
      }

      // Case B: 响应 body 中有 token
      const body = resp.data;
      const token = this.extractTokenFromBody(body);
      if (token) {
        // 尝试各种 header 携带方式
        const headerResult = await this.probeTokenHeaders(baseUrl, token);
        if (headerResult) {
          return { ...headerResult, token };
        }
      }

      return null;
    } catch {
      return null;
    }
  }

  private extractTokenFromBody(body: any): string | null {
    if (!body || typeof body !== 'object') return null;

    // 直接字段
    const directFields = ['token', 'access_token', 'accessToken', 'sessionId', 'session_id', 'jwt'];
    for (const field of directFields) {
      if (typeof body[field] === 'string' && body[field].length > 0) {
        return body[field];
      }
    }

    // 嵌套在 data 字段中
    const data = body.data || body.result || body.response;
    if (data && typeof data === 'object') {
      for (const field of directFields) {
        if (typeof data[field] === 'string' && data[field].length > 0) {
          return data[field];
        }
      }
    }

    return null;
  }

  private async probeTokenHeaders(
    baseUrl: string,
    token: string,
    candidates: Array<{ type?: string; headerName?: string; headerPrefix?: string }> = [],
  ): Promise<{ authType: string; headerName: string; headerPrefix?: string } | null> {
    const attempts = this.buildTokenHeaderAttempts(token, candidates);

    for (const attempt of attempts) {
      try {
        const resp = await axios.get(baseUrl, {
          timeout: 5000,
          headers: { [attempt.headerName]: attempt.headerValue },
          validateStatus: () => true,
        });
        if (resp.status >= 200 && resp.status < 400) {
          return { authType: attempt.authType, headerName: attempt.headerName, headerPrefix: attempt.headerPrefix };
        }
      } catch {
        // continue
      }
    }
    return null;
  }

  private buildTokenHeaderAttempts(
    token: string,
    candidates: Array<{ type?: string; headerName?: string; headerPrefix?: string }> = [],
  ): Array<{ headerName: string; headerValue: string; authType: string; headerPrefix?: string }> {
    const attempts: Array<{ headerName: string; headerValue: string; authType: string; headerPrefix?: string }> = [];
    const seen = new Set<string>();

    const pushAttempt = (attempt: { headerName: string; headerValue: string; authType: string; headerPrefix?: string }) => {
      const key = `${attempt.authType}|${attempt.headerName}|${attempt.headerValue}`;
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      attempts.push(attempt);
    };

    for (const candidate of candidates) {
      if (!candidate?.type) {
        continue;
      }

      if (candidate.type === 'oauth2' || candidate.type === 'bearer') {
        const headerName = candidate.headerName || 'Authorization';
        const headerPrefix = candidate.headerPrefix || 'Bearer ';
        pushAttempt({
          headerName,
          headerValue: `${headerPrefix}${token}`,
          authType: candidate.type,
          headerPrefix,
        });
        continue;
      }

      if (candidate.type === 'apikey') {
        const headerName = candidate.headerName || 'x-token';
        const headerPrefix = candidate.headerPrefix || '';
        pushAttempt({
          headerName,
          headerValue: `${headerPrefix}${token}`,
          authType: 'apikey',
          headerPrefix: headerPrefix || undefined,
        });
      }
    }

    pushAttempt({ headerName: 'Authorization', headerValue: `Bearer ${token}`, authType: 'bearer', headerPrefix: 'Bearer ' });
    pushAttempt({ headerName: 'x-token', headerValue: token, authType: 'apikey' });
    pushAttempt({ headerName: 'Authorization', headerValue: token, authType: 'apikey' });
    pushAttempt({ headerName: 'X-API-Key', headerValue: token, authType: 'apikey' });
    pushAttempt({ headerName: 'X-Access-Token', headerValue: token, authType: 'apikey' });

    return attempts;
  }

  private async probeBasicAuth(baseUrl: string, username: string, password: string): Promise<boolean> {
    try {
      const resp = await axios.get(baseUrl, {
        timeout: 5000,
        headers: {
          Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
        },
        validateStatus: () => true,
      });
      return resp.status >= 200 && resp.status < 400;
    } catch {
      return false;
    }
  }

  private async updateAuthConfig(
    jobId: string,
    authConfig: Record<string, any>,
    probeLog: string[],
  ): Promise<void> {
    await this.prisma.bootstrapJob.update({
      where: { id: jobId },
      data: {
        authConfig: { ...authConfig, _probeLog: probeLog },
      },
    });
    this.logger.log(`Auth config updated for job ${jobId}: authType=${authConfig.authType}`);
  }

  // ============================================================
  // VALIDATING 阶段 — 深度验证
  // ============================================================

  private async runValidation(
    bootstrapJob: any,
    processes: BusinessProcess[],
    options: ValidationOptions = {},
  ): Promise<ValidationSummary> {
    if (processes.length === 0) {
      this.logger.log('No processes to validate');
      return {
        validationResults: [],
        passedProcesses: [],
        passedCount: 0,
        partialCount: 0,
        failedCount: 0,
      };
    }

    const baseUrl = this.resolveBaseUrl(bootstrapJob);
    if (!baseUrl || baseUrl === 'http://localhost') {
      this.logger.warn('No valid baseUrl available, skipping validation');
      const validationResults = processes.map<ProcessValidationResult>((process) => ({
        processCode: process.processCode,
        overall: 'failed',
        failureType: 'no_base_url',
        repairable: false,
        reason: 'No valid baseUrl available for validation',
      }));
      const summary = this.summarizeValidationResults(processes, validationResults);
      if (options.reportId) {
        await this.appendReportEvidence(options.reportId, [{
          type: options.evidenceType || 'deep_validation',
          description: `${options.evidenceLabel || 'Validation'}: ${summary.passedCount} passed, ${summary.partialCount} partial, ${summary.failedCount} failed`,
          passed: summary.passedCount,
          partial: summary.partialCount,
          failed: summary.failedCount,
          details: validationResults as any,
          timestamp: new Date().toISOString(),
        }]);
      }
      return summary;
    }

    const authConfig = bootstrapJob.authConfig || {};
    this.logger.log(`Deep validating ${processes.length} processes`);

    const validationResults: ProcessValidationResult[] = [];

    // 为 cookie auth 预先登录获取 session
    let cookieSession: string | undefined;
    if (authConfig.authType === 'cookie') {
      cookieSession = await this.loginForCookie(baseUrl, authConfig);
    }

    for (const process of processes) {
      const result = await this.validateApiProcessRuntimeFirst(
        bootstrapJob,
        baseUrl,
        process,
        authConfig,
        cookieSession,
      );
      validationResults.push(result);
    }

    const summary = this.summarizeValidationResults(processes, validationResults);

    if (options.reportId) {
      await this.appendReportEvidence(options.reportId, [{
        type: options.evidenceType || 'deep_validation',
        description: `${options.evidenceLabel || 'Validation'}: ${summary.passedCount} passed, ${summary.partialCount} partial, ${summary.failedCount} failed`,
        passed: summary.passedCount,
        partial: summary.partialCount,
        failed: summary.failedCount,
        details: validationResults as any,
        timestamp: new Date().toISOString(),
      }]);
    }

    this.logger.log(
      `Validation complete: ${summary.passedCount} passed, ${summary.partialCount} partial, ${summary.failedCount} failed. ` +
      `${summary.passedProcesses.length}/${processes.length} processes retained for MCP registration`,
    );

    return summary;
  }

  private async runSelfHealing(
    bootstrapJob: any,
    apiDoc: string | null,
    processes: BusinessProcess[],
    validationSummary: ValidationSummary,
    reportId: string,
  ): Promise<{ processes: BusinessProcess[]; validationSummary: ValidationSummary }> {
    if (!apiDoc) {
      return { processes, validationSummary };
    }

    const currentProcesses = processes.map((process) => this.cloneProcess(process));
    const validationByFlow = new Map(
      validationSummary.validationResults.map((result) => [result.processCode, { ...result }]),
    );

    const existingAttempts = await this.prisma.bootstrapRepairAttempt.findMany({
      where: { bootstrapJobId: bootstrapJob.id },
      select: { flowCode: true, attemptNo: true },
    });
    const attemptCountByFlow = new Map<string, number>();
    for (const attempt of existingAttempts) {
      const current = attemptCountByFlow.get(attempt.flowCode) || 0;
      attemptCountByFlow.set(attempt.flowCode, Math.max(current, attempt.attemptNo));
    }

    const baseUrl = this.resolveBaseUrl(bootstrapJob);
    const authConfig = bootstrapJob.authConfig || {};
    let cookieSession: string | undefined;

    for (let round = 1; round <= MAX_SELF_HEAL_ATTEMPTS; round++) {
      const targets = currentProcesses
        .map((process) => ({
          process,
          validation: validationByFlow.get(process.processCode),
          attempts: attemptCountByFlow.get(process.processCode) || 0,
        }))
        .filter((item) =>
          item.validation &&
          item.validation.overall !== 'passed' &&
          item.attempts < MAX_SELF_HEAL_ATTEMPTS &&
          this.shouldAttemptAutoRepair(item.validation),
        );

      if (targets.length === 0) {
        break;
      }

      await this.transitionState(bootstrapJob.id, 'SELF_HEALING');

      const roundEvidence: Array<Record<string, any>> = [];
      let attemptedRepairs = 0;
      let revalidatingStarted = false;

      for (const target of targets) {
        const currentValidation = target.validation!;
        const attemptNo = (attemptCountByFlow.get(target.process.processCode) || 0) + 1;
        attemptCountByFlow.set(target.process.processCode, attemptNo);
        attemptedRepairs++;

        const agentResult = await this.bootstrapRepairAgent.execute(
          {
            docContent: apiDoc,
            baseUrl,
            failureType: currentValidation.failureType || 'unknown',
            process: this.cloneProcess(target.process),
            validationResult: this.buildRepairValidationContext(currentValidation) as any,
          },
          {
            tenantId: bootstrapJob.tenantId,
            traceId: `${bootstrapJob.id}:repair:${target.process.processCode}:${attemptNo}`,
          },
        );

        const baseAttempt = {
          bootstrapJobId: bootstrapJob.id,
          flowCode: target.process.processCode,
          attemptNo,
          triggerReason: currentValidation.failureType || 'unknown',
        };

        if (!agentResult.success || !agentResult.data) {
          await this.prisma.bootstrapRepairAttempt.create({
            data: {
              ...baseAttempt,
              status: 'failed',
              result: { validationResult: currentValidation } as any,
              errorMessage: agentResult.error || 'LLM repair failed',
            },
          });
          roundEvidence.push({
            flowCode: target.process.processCode,
            attemptNo,
            status: 'failed',
            reason: agentResult.error || 'LLM repair failed',
          });
          continue;
        }

        const proposal = agentResult.data;
        if (!proposal.repairable || !proposal.updatedProcess) {
          await this.prisma.bootstrapRepairAttempt.create({
            data: {
              ...baseAttempt,
              status: 'skipped',
              confidence: proposal.confidence,
              proposedPatch: proposal as any,
              result: { validationResult: currentValidation } as any,
              errorMessage: proposal.summary,
            },
          });
          roundEvidence.push({
            flowCode: target.process.processCode,
            attemptNo,
            status: 'skipped',
            reason: proposal.summary,
          });
          continue;
        }

        const sanitized = this.sanitizeRepairedProcess(
          target.process,
          proposal.updatedProcess,
          apiDoc,
        );
        if (!sanitized.accepted || !sanitized.process) {
          await this.prisma.bootstrapRepairAttempt.create({
            data: {
              ...baseAttempt,
              status: 'rejected',
              confidence: proposal.confidence,
              proposedPatch: proposal as any,
              errorMessage: sanitized.reason || 'Rejected unsafe repair patch',
            },
          });
          roundEvidence.push({
            flowCode: target.process.processCode,
            attemptNo,
            status: 'rejected',
            reason: sanitized.reason || 'Rejected unsafe repair patch',
          });
          continue;
        }

        if (!revalidatingStarted) {
          await this.transitionState(bootstrapJob.id, 'REVALIDATING');
          revalidatingStarted = true;
          if (authConfig.authType === 'cookie') {
            cookieSession = await this.loginForCookie(baseUrl, authConfig);
          }
        }

        const nextValidation = await this.validateApiProcessRuntimeFirst(
          bootstrapJob,
          baseUrl,
          sanitized.process,
          authConfig,
          cookieSession,
        );
        const adopted = this.shouldAdoptRepair(currentValidation, nextValidation);
        if (adopted) {
          const processIndex = currentProcesses.findIndex(
            (process) => process.processCode === target.process.processCode,
          );
          if (processIndex >= 0) {
            currentProcesses[processIndex] = sanitized.process;
          }
          validationByFlow.set(target.process.processCode, nextValidation);
        }

        const status: RepairAttemptStatus = nextValidation.overall === 'passed' ? 'fixed' : 'failed';
        await this.prisma.bootstrapRepairAttempt.create({
          data: {
            ...baseAttempt,
            status,
            confidence: proposal.confidence,
            proposedPatch: proposal as any,
            appliedPatch: {
              summary: proposal.summary,
              changedFields: sanitized.changedFields,
              adopted,
            } as any,
            result: {
              adopted,
              validationResult: nextValidation,
            } as any,
            errorMessage: adopted ? null : 'Repair did not improve validation outcome',
          },
        });
        roundEvidence.push({
          flowCode: target.process.processCode,
          attemptNo,
          status,
          adopted,
          summary: proposal.summary,
          validation: nextValidation,
        });
      }

      const nextSummary = this.summarizeValidationResults(
        currentProcesses,
        currentProcesses
          .map((process) => validationByFlow.get(process.processCode))
          .filter((result): result is ProcessValidationResult => !!result),
      );

      await this.appendReportEvidence(reportId, [{
        type: 'self_heal_round',
        round,
        attemptedRepairs,
        description: `Self-healing round ${round}: ${nextSummary.passedCount} passed, ${nextSummary.partialCount} partial, ${nextSummary.failedCount} failed`,
        details: roundEvidence as any,
        timestamp: new Date().toISOString(),
      }]);

      validationSummary = nextSummary;
      if (validationSummary.failedCount + validationSummary.partialCount === 0) {
        break;
      }

      if (!revalidatingStarted) {
        break;
      }
    }

    return {
      processes: currentProcesses,
      validationSummary,
    };
  }

  private summarizeValidationResults(
    processes: BusinessProcess[],
    validationResults: ProcessValidationResult[],
  ): ValidationSummary {
    const byCode = new Map(validationResults.map((result) => [result.processCode, result]));
    const passedProcesses = processes.filter((process) => byCode.get(process.processCode)?.overall === 'passed');
    const passedCount = validationResults.filter((result) => result.overall === 'passed').length;
    const partialCount = validationResults.filter((result) => result.overall === 'partial').length;
    const failedCount = validationResults.filter((result) => result.overall === 'failed').length;

    return {
      validationResults,
      passedProcesses,
      passedCount,
      partialCount,
      failedCount,
    };
  }

  private applyRuntimeDecisionToValidationSummary(
    processes: BusinessProcess[],
    summary: ValidationSummary,
    publishableFlowCodes: string[],
    blockedFlowCodes: string[],
    runtimeEvidence: BootstrapRuntimeEvidence,
  ): ValidationSummary {
    const publishableSet = new Set(
      publishableFlowCodes
        .map((code) => String(code || '').trim())
        .filter(Boolean),
    );
    const blockedSet = new Set(
      blockedFlowCodes
        .map((code) => String(code || '').trim())
        .filter(Boolean),
    );
    const findingsByCode = new Map(
      (runtimeEvidence.processFindings || [])
        .map((finding) => [String(finding.processCode || '').trim(), finding] as const),
    );

    const nextValidationResults = summary.validationResults.map((result) => {
      const processCode = String(result.processCode || '').trim();
      const finding = findingsByCode.get(processCode);
      if (publishableSet.has(processCode)) {
        return {
          ...result,
          overall: 'passed' as const,
          reason: finding?.reason || result.reason,
          failureType: undefined,
        };
      }

      if (blockedSet.has(processCode) && result.overall === 'passed') {
        return {
          ...result,
          overall: (finding?.overall === 'failed' ? 'failed' : 'partial') as ValidationOverall,
          reason: finding?.blockedReasons?.length
            ? finding.blockedReasons.join('；')
            : finding?.reason || result.reason,
          failureType: (finding?.failureType as ValidationFailureType | undefined) || result.failureType,
        };
      }

      return result;
    });

    return this.summarizeValidationResults(processes, nextValidationResults);
  }

  private buildUserFacingBootstrapFailureReason(
    processes: BusinessProcess[],
    summary: ValidationSummary,
    fallback: string,
  ) {
    const processNameByCode = new Map(
      processes.map((process) => [process.processCode, process.processName || process.processCode] as const),
    );
    const userInputIssues = summary.validationResults
      .filter((result) => result.overall !== 'passed' && this.isUserInputValidationFailure(result))
      .slice(0, 5)
      .map((result) => {
        const processName = processNameByCode.get(result.processCode) || result.processCode;
        const reason = this.toUserFacingValidationReason(result.reason || result.submit?.errorMessage || result.submit?.error || result.failureType || '校验未通过');
        return `${processName}: ${reason}`;
      });

    if (userInputIssues.length === 0) {
      return fallback;
    }

    const suffix = summary.validationResults.length > userInputIssues.length
      ? '。其余流程可能还存在运行时校验问题，请在详情报告中查看。'
      : '';
    return `用户传入的初始化材料存在问题，请修改后重试：${userInputIssues.join('；')}${suffix}`;
  }

  private isUserInputValidationFailure(result: ProcessValidationResult) {
    if (result.failureType && USER_INPUT_VALIDATION_FAILURE_TYPES.has(result.failureType)) {
      return true;
    }

    const text = [
      result.reason,
      result.submit?.errorMessage,
      result.submit?.error,
      result.endpointChecks?.map((check) => check.reason).filter(Boolean).join(' '),
    ].filter(Boolean).join(' ');

    if (/字段未被真实覆盖|字段未真实覆盖|field verification incomplete|runtime_field_lacks_strong_verification|request_binding_without_readback/i.test(text)) {
      return false;
    }

    return /参数|字段|样例|模板|流程定义|提交接口|提交动作|网络提交定义|系统网址|接口地址|格式|JSON|未识别|无法识别|缺少|必填|required|missing submit|No submit endpoint|Parameter structure|Response structure|body|payload/i.test(text);
  }

  private toUserFacingValidationReason(reason: string) {
    const normalized = String(reason || '').trim();
    if (!normalized) {
      return '校验未通过';
    }
    if (/^No submit endpoint$/i.test(normalized)) {
      return '未提供提交接口或提交动作';
    }
    if (/missing executable page-flow definition/i.test(normalized)) {
      return '未找到可执行的流程定义';
    }
    if (/^Parameter structure mismatch$/i.test(normalized)) {
      return '参数结构与业务接口不匹配';
    }
    if (/^Response structure mismatch$/i.test(normalized)) {
      return '响应结构映射不正确';
    }
    if (/字段未被真实覆盖|字段未真实覆盖|field verification incomplete|runtime_field_lacks_strong_verification|request_binding_without_readback/i.test(normalized)) {
      return '系统已完成试跑，但仍有字段未完成真实写入验证';
    }
    return normalized;
  }

  private async appendRuntimeGateReportEvidence(
    reportId: string,
    processes: BusinessProcess[],
    validationSummary: ValidationSummary,
    finalStatus: 'PUBLISHED' | 'VALIDATION_FAILED',
    prePublishRound: {
      runtimeEvidence: BootstrapRuntimeEvidence;
      decision: BootstrapValidationDecision;
      runtimeContract: BootstrapRuntimeContract;
      publishableFlowCodes: string[];
      runtimeReachableFlowCodes: string[];
      contractIncompleteFlowCodes: string[];
      blockedFlowCodes: string[];
    },
  ) {
    const passedCount = validationSummary.validationResults.filter((result) => result.overall === 'passed').length;
    const partialCount = validationSummary.validationResults.filter((result) => result.overall === 'partial').length;
    const failedCount = validationSummary.validationResults.filter((result) => result.overall === 'failed').length;
    const passedProcesses = processes.filter((process) =>
      validationSummary.validationResults.some((result) =>
        result.processCode === process.processCode && result.overall === 'passed',
      ),
    );
    const passedEndpoints = passedProcesses.reduce((sum, process) => sum + process.endpoints.length, 0);
    const { oclLevel, coverage, confidence } = this.computeOclMetrics(passedProcesses, passedEndpoints);
    const risk = finalStatus === 'PUBLISHED'
      ? 'low'
      : 'high';

    await this.appendReportEvidence(reportId, [{
      type: 'runtime_gate',
      description: `Runtime gate: ${passedCount} passed, ${partialCount} partial, ${failedCount} failed`,
      passed: passedCount,
      partial: partialCount,
      failed: failedCount,
      finalStatus,
      details: validationSummary.validationResults as any,
      publishableFlowCodes: prePublishRound.publishableFlowCodes,
      runtimeReachableFlowCodes: prePublishRound.runtimeReachableFlowCodes,
      contractIncompleteFlowCodes: prePublishRound.contractIncompleteFlowCodes,
      blockedFlowCodes: prePublishRound.blockedFlowCodes,
    }], {
      oclLevel,
      coverage,
      confidence,
      risk,
      recommendation: finalStatus === 'PUBLISHED'
        ? `Runtime gate verified ${passedCount} flows and all eligible flows were published successfully.`
        : `Runtime gate blocked publishing. Continue runtime learning or repair until every flow reaches publishable state.`,
    });
  }

  private shouldAttemptAutoRepair(validation: ProcessValidationResult): boolean {
    return validation.overall !== 'passed' && validation.repairable === true;
  }

  private shouldAdoptRepair(
    previous: ProcessValidationResult,
    next: ProcessValidationResult,
  ): boolean {
    return this.rankValidationOverall(next.overall) > this.rankValidationOverall(previous.overall);
  }

  private rankValidationOverall(overall: ValidationOverall): number {
    switch (overall) {
      case 'passed':
        return 3;
      case 'partial':
        return 2;
      default:
        return 1;
    }
  }

  private mapSubmitFailureType(failureReason?: string): ValidationFailureType {
    switch (failureReason) {
      case 'param_error':
        return 'param_error';
      case 'auth_failed':
        return 'auth_failed';
      case 'not_found':
        return 'endpoint_not_found';
      case 'server_error':
        return 'server_error';
      case 'network_error':
        return 'network_unreachable';
      default:
        return 'unknown';
    }
  }

  private async validateApiProcessRuntimeFirst(
    bootstrapJob: any,
    baseUrl: string,
    process: BusinessProcess,
    authConfig: any,
    cookieSession?: string,
  ): Promise<ProcessValidationResult> {
    try {
      const probe = await this.runInlineApiRuntimeProbeValidation(bootstrapJob, process, baseUrl);
      if (probe.status === 'passed' || probe.status === 'blocked') {
        return this.mapRuntimeProbeToValidationResult(process, probe);
      }

      const diagnosticValidation = await this.runDiagnosticValidation(
        baseUrl,
        process,
        authConfig,
        cookieSession,
      );

      return this.mergeDiagnosticValidationWithRuntimeProbeFailure(process, diagnosticValidation, probe);
    } catch (error: any) {
      const runtimeReason = `Runtime probe unavailable for ${process.processCode}: ${error?.message || error || 'unknown error'}`;
      this.logger.warn(runtimeReason);
      let diagnosticValidation: ProcessValidationResult;
      try {
        diagnosticValidation = await this.runDiagnosticValidation(
          baseUrl,
          process,
          authConfig,
          cookieSession,
        );
      } catch (legacyError: any) {
        diagnosticValidation = {
          processCode: process.processCode,
          overall: 'failed',
          failureType: this.mapRuntimeProbeFailureType({
            status: 'failed',
            reason: legacyError?.message || legacyError || 'Diagnostic validation unavailable',
          }),
          repairable: false,
          endpointChecks: [],
          reason: `Diagnostic validation unavailable: ${legacyError?.message || legacyError || 'unknown error'}`,
        };
      }

      return this.mergeDiagnosticValidationWithRuntimeProbeFailure(
        process,
        diagnosticValidation,
        {
          status: 'failed',
          probeAvailability: 'unavailable',
          failureType: 'network_unreachable',
          reason: runtimeReason,
          endpointChecks: [],
        },
      );
    }
  }

  private mapRuntimeProbeToValidationResult(
    process: BusinessProcess,
    probe: Record<string, any>,
  ): ProcessValidationResult {
    const overall: ValidationOverall = probe.status === 'passed'
      ? 'passed'
      : probe.status === 'blocked'
        ? 'partial'
        : 'failed';
    const runtimeFailureType = this.mapRuntimeProbeFailureType(probe);
    return {
      processCode: process.processCode,
      overall,
      failureType: runtimeFailureType,
      repairable: probe.repairable === true,
      submit: probe.execution?.submitResult,
      query: probe.queryResult?.statusResult,
      endpointChecks: this.mapRuntimeProbeEndpointChecks(process, probe.endpointChecks),
      reason: String(probe.reason || '').trim() || 'Runtime probe did not return a validation reason',
    };
  }

  private mergeDiagnosticValidationWithRuntimeProbeFailure(
    process: BusinessProcess,
    diagnosticValidation: ProcessValidationResult,
    probe: Record<string, any>,
  ): ProcessValidationResult {
    const runtimeReason = String(probe.reason || '').trim() || 'Runtime probe failed';
    const diagnosticReason = String(diagnosticValidation.reason || '').trim();
    const runtimeFailureType = this.mapRuntimeProbeFailureType(probe);
    const runtimeProbeUnavailable = String(probe.probeAvailability || '').trim() === 'unavailable';
    const mergedEndpointChecks = [
      ...this.mapRuntimeProbeEndpointChecks(process, probe.endpointChecks),
      ...((diagnosticValidation.endpointChecks || []).filter((item) =>
        !((probe.endpointChecks || []) as Array<any>).some((probeItem) =>
          String(probeItem?.category || '').trim() === String(item.category || '').trim()
          && String(probeItem?.path || '').trim() === String(item.path || '').trim(),
        ),
      )),
    ];

    return {
      ...diagnosticValidation,
      overall: 'failed',
      reason: diagnosticReason ? `${runtimeReason}；diagnostic validation: ${diagnosticReason}` : runtimeReason,
      endpointChecks: mergedEndpointChecks,
      repairable: runtimeProbeUnavailable ? false : (probe.repairable === true),
      failureType: runtimeProbeUnavailable
        ? (runtimeFailureType || 'network_unreachable')
        : (runtimeFailureType || diagnosticValidation.failureType),
    };
  }

  private mapRuntimeProbeFailureType(probe: Record<string, any>): ValidationFailureType | undefined {
    const explicitFailureType = this.normalizeValidationFailureType(probe.failureType);
    if (explicitFailureType && explicitFailureType !== 'unknown') {
      return explicitFailureType;
    }

    const reason = String(probe.reason || '').trim();
    if (probe.status === 'passed') {
      return undefined;
    }
    if (String(probe.failureType || '').trim() === 'missing_submit') {
      return 'missing_submit';
    }
    if (/unable to build locator|locator .*missing|browser element .*required|无法.*定位|定位.*失败/i.test(reason)) {
      return 'locator_missing';
    }
    if (/timeout of \d+ms exceeded|probe.*timeout|runtime.*timeout|timed out/i.test(reason)) {
      return 'probe_timeout';
    }
    if (/认证|登录态|会话|cookie|token|unauthori|forbidden|401|403/i.test(reason)) {
      return 'auth_failed';
    }
    if (/参数|样例|字段|missing|required|payload|body/i.test(reason)) {
      return 'param_error';
    }
    if (/未找到|not found|404/i.test(reason)) {
      return 'endpoint_not_found';
    }
    if (/网络|network|connect|timeout|timed out|econn/i.test(reason)) {
      return 'network_unreachable';
    }
    if (/500|502|503|server|服务端/i.test(reason)) {
      return 'server_error';
    }
    return 'unknown';
  }

  private mapRuntimeProbeEndpointChecks(
    process: BusinessProcess,
    rawChecks: unknown,
  ): EndpointProbeResult[] {
    if (!Array.isArray(rawChecks)) {
      return [];
    }
    return rawChecks.map((endpoint: any) => ({
      endpointName: String(endpoint?.endpointName || '').trim() || `${process.processName} ${endpoint?.category || 'action'}`,
      category: String(endpoint?.category || '').trim() || 'submit',
      method: String(endpoint?.method || 'API').trim() || 'API',
      path: String(endpoint?.path || '').trim() || `inline://${process.processCode}/${endpoint?.category || 'submit'}`,
      status: endpoint?.status === 'passed' || endpoint?.status === 'failed' ? endpoint.status : 'skipped',
      checkedWith: endpoint?.checkedWith === 'system_submit_probe' ? 'endpoint_probe' : 'core_validation',
      reachable: endpoint?.reachable === true,
      usable: endpoint?.usable === true,
      failureType: endpoint?.status === 'passed'
        ? undefined
        : (this.normalizeValidationFailureType(endpoint?.failureType) || this.mapRuntimeProbeFailureType({
            status: 'failed',
            reason: endpoint?.reason,
            failureType: undefined,
          })),
      reason: typeof endpoint?.reason === 'string' ? endpoint.reason : null,
    }));
  }

  private normalizeValidationFailureType(value: unknown): ValidationFailureType | undefined {
    switch (String(value || '').trim()) {
      case 'auth_failed':
      case 'network_unreachable':
      case 'endpoint_not_found':
      case 'param_error':
      case 'mapping_error':
      case 'purpose_mismatch':
      case 'server_error':
      case 'missing_submit':
      case 'no_base_url':
      case 'truth_missing':
      case 'field_verification_incomplete':
      case 'probe_timeout':
      case 'locator_missing':
      case 'unknown':
        return String(value).trim() as ValidationFailureType;
      default:
        return undefined;
    }
  }

  /**
   * 验证单个流程
   */
  private async runDiagnosticValidation(
    baseUrl: string,
    process: BusinessProcess,
    authConfig: any,
    cookieSession?: string,
  ): Promise<ProcessValidationResult> {
    const submitEndpoint = process.endpoints.find((ep) => ep.category === 'submit');
    const queryEndpoint = process.endpoints.find((ep) => ep.category === 'query');
    const cancelEndpoint = process.endpoints.find((ep) => ep.category === 'cancel');
    const endpointChecks: EndpointProbeResult[] = [];
    if (!submitEndpoint) {
      return {
        processCode: process.processCode,
        overall: 'failed',
        failureType: 'missing_submit',
        repairable: true,
        endpointChecks,
        reason: 'No submit endpoint',
      };
    }

    // Level 1: 参数结构验证
    const paramValidation = await this.validateParamStructure(
      baseUrl,
      submitEndpoint,
      process,
      authConfig,
      cookieSession,
    );

    // Level 2: 真实提交验证
    const submitValidation = await this.validateRealSubmit(
      baseUrl,
      submitEndpoint,
      process,
      authConfig,
      cookieSession,
    );
    endpointChecks.push(this.buildSubmitEndpointCheck(submitEndpoint, submitValidation));

    // Level 3: 查询和辅助端点验证
    let queryValidation = null;
    let cancelValidation = null;

    if (submitValidation.success && submitValidation.submissionId && queryEndpoint) {
      queryValidation = await this.validateQuery(
        baseUrl,
        queryEndpoint,
        submitValidation.submissionId,
        authConfig,
        cookieSession,
      );
      endpointChecks.push(this.buildQueryEndpointCheck(queryEndpoint, queryValidation));
    } else if (queryEndpoint) {
      endpointChecks.push({
        endpointName: queryEndpoint.name,
        category: queryEndpoint.category || 'query',
        method: queryEndpoint.method,
        path: queryEndpoint.path,
        status: 'failed',
        checkedWith: 'core_validation',
        reachable: false,
        usable: false,
        failureType: 'missing_submit',
        reason: 'Cannot validate query endpoint without a successful submit result',
      });
    }

    endpointChecks.push(...await this.probeSupplementalEndpoints(
      baseUrl,
      process,
      submitEndpoint,
      submitValidation.success ? submitValidation.submissionId : undefined,
      authConfig,
      cookieSession,
    ));

    if (submitValidation.success && submitValidation.submissionId && cancelEndpoint) {
      cancelValidation = await this.validateCancel(
        baseUrl,
        cancelEndpoint,
        submitValidation.submissionId,
        authConfig,
        cookieSession,
      );
      endpointChecks.push(this.buildCancelEndpointCheck(cancelEndpoint, cancelValidation));
    } else if (cancelEndpoint) {
      endpointChecks.push({
        endpointName: cancelEndpoint.name,
        category: cancelEndpoint.category || 'cancel',
        method: cancelEndpoint.method,
        path: cancelEndpoint.path,
        status: 'failed',
        checkedWith: 'core_validation',
        reachable: false,
        usable: false,
        failureType: 'missing_submit',
        reason: 'Cannot validate cancel endpoint without a successful submit result',
      });
    }

    const responseStructureInvalid =
      submitValidation.success && submitValidation.responseStructureValid === false;

    let overall: ValidationOverall;
    let failureType: ValidationFailureType | undefined;
    let reason: string | undefined;

    if (!submitValidation.success) {
      overall = submitValidation.failureReason === 'param_error' ? 'partial' : 'failed';
      failureType = paramValidation.confidence < 0.3
        ? 'mapping_error'
        : this.mapSubmitFailureType(submitValidation.failureReason);
      reason = paramValidation.confidence < 0.3
        ? 'Parameter structure mismatch'
        : submitValidation.error || submitValidation.failureReason || 'Submit validation failed';
    } else if (responseStructureInvalid) {
      overall = 'partial';
      failureType = 'mapping_error';
      reason = 'Response structure mismatch';
    } else if (queryEndpoint && (!queryValidation?.success || !queryValidation?.statusFound)) {
      overall = queryValidation?.success ? 'partial' : 'failed';
      failureType = queryValidation?.success
        ? 'mapping_error'
        : queryValidation?.failureType || 'unknown';
      reason = queryValidation?.success
        ? 'Query endpoint returned success but no status field was found'
        : queryValidation?.reason || 'Query validation failed';
    } else if (cancelEndpoint && !cancelValidation?.success) {
      overall = 'failed';
      failureType = cancelValidation?.failureType || 'unknown';
      reason = cancelValidation?.reason || 'Cancel validation failed';
    } else {
      const supplementalFailure = this.summarizeEndpointProbeFailures(endpointChecks);
      if (supplementalFailure) {
        overall = supplementalFailure.overall;
        failureType = supplementalFailure.failureType;
        reason = supplementalFailure.reason;
      } else {
        overall = 'passed';
      }
    }

    return {
      processCode: process.processCode,
      overall,
      failureType,
      repairable: failureType ? REPAIRABLE_FAILURE_TYPES.has(failureType) : false,
      paramStructure: paramValidation,
      submit: submitValidation,
      query: queryValidation,
      cancel: cancelValidation,
      endpointChecks,
      reason,
    };
  }

  private buildSubmitEndpointCheck(
    endpoint: Endpoint,
    validation: {
      success: boolean;
      statusCode?: number;
      responseStructureValid: boolean;
      purposeMatch: boolean;
      failureReason?: 'param_error' | 'auth_failed' | 'not_found' | 'server_error' | 'network_error';
      error?: string;
    },
  ): EndpointProbeResult {
    const failureType = !validation.success
      ? this.mapSubmitFailureType(validation.failureReason)
      : validation.responseStructureValid === false
        ? 'mapping_error'
        : undefined;

    return {
      endpointName: endpoint.name,
      category: endpoint.category || 'submit',
      method: endpoint.method,
      path: endpoint.path,
      status: validation.success && validation.responseStructureValid !== false
        ? 'passed'
        : 'failed',
      checkedWith: 'core_validation',
      reachable: validation.success || !!validation.statusCode || failureType !== 'network_unreachable',
      usable: validation.success && validation.responseStructureValid !== false,
      statusCode: validation.statusCode ?? null,
      responseStructureValid: validation.responseStructureValid,
      failureType,
      reason: !validation.success
        ? validation.error || validation.failureReason || 'Submit validation failed'
        : validation.responseStructureValid === false
          ? 'Submit endpoint returned success but response mapping is invalid'
          : null,
    };
  }

  private buildQueryEndpointCheck(
    endpoint: Endpoint,
    validation: {
      success: boolean;
      statusFound: boolean;
      statusCode?: number;
      failureType?: ValidationFailureType;
      reason?: string;
    },
  ): EndpointProbeResult {
    const failureType = !validation.success
      ? validation.failureType || 'unknown'
      : validation.statusFound
        ? undefined
        : 'mapping_error';

    return {
      endpointName: endpoint.name,
      category: endpoint.category || 'query',
      method: endpoint.method,
      path: endpoint.path,
      status: validation.success && validation.statusFound ? 'passed' : 'failed',
      checkedWith: 'core_validation',
      reachable: validation.success || !!validation.statusCode || failureType !== 'network_unreachable',
      usable: validation.success && validation.statusFound,
      statusCode: validation.statusCode ?? null,
      statusFound: validation.statusFound,
      failureType,
      reason: validation.success && !validation.statusFound
        ? 'Query endpoint returned success but no status field was found'
        : validation.reason || null,
    };
  }

  private buildCancelEndpointCheck(
    endpoint: Endpoint,
    validation: {
      success: boolean;
      statusCode?: number;
      failureType?: ValidationFailureType;
      reason?: string;
    },
  ): EndpointProbeResult {
    return {
      endpointName: endpoint.name,
      category: endpoint.category || 'cancel',
      method: endpoint.method,
      path: endpoint.path,
      status: validation.success ? 'passed' : 'failed',
      checkedWith: 'core_validation',
      reachable: validation.success || !!validation.statusCode || validation.failureType !== 'network_unreachable',
      usable: validation.success,
      statusCode: validation.statusCode ?? null,
      failureType: validation.success ? undefined : validation.failureType || 'unknown',
      reason: validation.reason || null,
    };
  }

  private async probeSupplementalEndpoints(
    baseUrl: string,
    process: BusinessProcess,
    submitEndpoint: Endpoint,
    primarySubmissionId: string | undefined,
    authConfig: any,
    cookieSession?: string,
  ): Promise<EndpointProbeResult[]> {
    const results: EndpointProbeResult[] = [];
    const supplementalEndpoints = process.endpoints.filter(
      (endpoint) => !['submit', 'query', 'cancel'].includes(endpoint.category),
    );

    for (const endpoint of supplementalEndpoints) {
      let submissionId = primarySubmissionId;

      if (this.endpointNeedsFreshSubmission(endpoint)) {
        const probeSubmit = await this.validateRealSubmit(
          baseUrl,
          submitEndpoint,
          process,
          authConfig,
          cookieSession,
        );
        if (!probeSubmit.success || !probeSubmit.submissionId) {
          results.push({
            endpointName: endpoint.name,
            category: endpoint.category || 'other',
            method: endpoint.method,
            path: endpoint.path,
            status: 'failed',
            checkedWith: 'endpoint_probe',
            reachable: false,
            usable: false,
            statusCode: probeSubmit.statusCode ?? null,
            failureType: this.mapSubmitFailureType(probeSubmit.failureReason),
            reason: probeSubmit.error || 'Failed to create probe submission for endpoint validation',
          });
          continue;
        }
        submissionId = probeSubmit.submissionId;
      }

      results.push(await this.probeEndpoint(
        baseUrl,
        endpoint,
        authConfig,
        cookieSession,
        submissionId,
      ));
    }

    return results;
  }

  private endpointNeedsFreshSubmission(endpoint: Endpoint): boolean {
    if (endpoint.category === 'approve' || endpoint.category === 'urge') {
      return true;
    }

    return !['GET', 'HEAD', 'OPTIONS'].includes(endpoint.method.toUpperCase());
  }

  private async probeEndpoint(
    baseUrl: string,
    endpoint: Endpoint,
    authConfig: any,
    cookieSession: string | undefined,
    submissionId?: string,
  ): Promise<EndpointProbeResult> {
    const samples = this.buildEndpointProbeSamples(endpoint, submissionId);
    const resolvedPath = this.resolveEndpointPathWithSamples(endpoint.path, samples, submissionId);
    if (resolvedPath.unresolvedParams.length > 0) {
      return {
        endpointName: endpoint.name,
        category: endpoint.category || 'other',
        method: endpoint.method,
        path: endpoint.path,
        status: 'failed',
        checkedWith: 'endpoint_probe',
        reachable: false,
        usable: false,
        failureType: 'param_error',
        reason: `Missing path parameter context: ${resolvedPath.unresolvedParams.join(', ')}`,
      };
    }

    const url = new URL(buildFullUrl(baseUrl, resolvedPath.path));
    for (const param of endpoint.parameters || []) {
      if (param.in !== 'query') {
        continue;
      }
      const value = samples[param.name];
      if (value === undefined || value === null) {
        continue;
      }
      if (Array.isArray(value)) {
        for (const item of value) {
          url.searchParams.append(param.name, String(item));
        }
      } else {
        url.searchParams.set(param.name, String(value));
      }
    }

    const headers = this.buildAuthHeaders(authConfig, cookieSession);
    const body = this.buildEndpointProbeBody(endpoint, samples);

    try {
      const response = await axios({
        method: endpoint.method.toLowerCase(),
        url: url.toString(),
        headers,
        data: body,
        timeout: ['GET', 'HEAD', 'OPTIONS'].includes(endpoint.method.toUpperCase()) ? 10000 : 15000,
        validateStatus: () => true,
      });

      const responseStructureValid = this.verifyResponseStructure(response.data, endpoint.responseMapping);
      const statusFound = endpoint.category === 'query' || endpoint.category === 'status_query'
        ? this.findStatusField(response.data)
        : null;
      const contentType = String(response.headers['content-type'] || '').toLowerCase();
      const isHtml = contentType.includes('text/html') || this.looksLikeHtmlPage(response.data);

      if (response.status >= 200 && response.status < 300 && !isHtml && responseStructureValid && statusFound !== false) {
        return {
          endpointName: endpoint.name,
          category: endpoint.category || 'other',
          method: endpoint.method,
          path: endpoint.path,
          status: 'passed',
          checkedWith: 'endpoint_probe',
          reachable: true,
          usable: true,
          statusCode: response.status,
          responseStructureValid,
          statusFound,
        };
      }

      let failureType = this.mapHttpStatusToFailureType(response.status);
      let reason = this.describeHttpFailure(response.status);
      if (isHtml) {
        failureType = 'server_error';
        reason = 'Endpoint returned HTML instead of API JSON response';
      } else if (!responseStructureValid) {
        failureType = 'mapping_error';
        reason = 'Endpoint returned success but response mapping validation failed';
      } else if (statusFound === false) {
        failureType = 'mapping_error';
        reason = 'Endpoint returned success but no status field was found';
      }

      return {
        endpointName: endpoint.name,
        category: endpoint.category || 'other',
        method: endpoint.method,
        path: endpoint.path,
        status: 'failed',
        checkedWith: 'endpoint_probe',
        reachable: response.status > 0,
        usable: false,
        statusCode: response.status,
        responseStructureValid,
        statusFound,
        failureType,
        reason,
      };
    } catch (error: any) {
      return {
        endpointName: endpoint.name,
        category: endpoint.category || 'other',
        method: endpoint.method,
        path: endpoint.path,
        status: 'failed',
        checkedWith: 'endpoint_probe',
        reachable: false,
        usable: false,
        statusCode: error.response?.status ?? null,
        failureType: 'network_unreachable',
        reason: error.message,
      };
    }
  }

  private buildEndpointProbeSamples(
    endpoint: Endpoint,
    submissionId?: string,
  ): Record<string, any> {
    const samples: Record<string, any> = {};

    for (const param of endpoint.parameters || []) {
      if (param.defaultValue !== undefined) {
        samples[param.name] = param.defaultValue;
        continue;
      }

      if (submissionId && /(id|submissionid|applicationid|requestid|workid|taskid)$/i.test(param.name)) {
        samples[param.name] = submissionId;
        continue;
      }

      if (param.required || param.in === 'path') {
        samples[param.name] = this.getTestValue(param);
      }
    }

    return samples;
  }

  private resolveEndpointPathWithSamples(
    path: string,
    samples: Record<string, any>,
    submissionId?: string,
  ): { path: string; unresolvedParams: string[] } {
    const unresolvedParams: string[] = [];
    const resolvedPath = path.replace(/\{(\w+)\}/g, (_, key: string) => {
      const sample = samples[key];
      if (sample !== undefined && sample !== null) {
        return encodeURIComponent(String(sample));
      }
      if (submissionId && /(id|submissionid|applicationid|requestid|workid|taskid)$/i.test(key)) {
        return encodeURIComponent(submissionId);
      }
      unresolvedParams.push(key);
      return `{${key}}`;
    });

    return { path: resolvedPath, unresolvedParams };
  }

  private buildEndpointProbeBody(
    endpoint: Endpoint,
    samples: Record<string, any>,
  ): any {
    if (endpoint.bodyTemplate) {
      return this.buildRequestBody(samples, endpoint.bodyTemplate);
    }

    const bodyEntries = (endpoint.parameters || [])
      .filter((param) => param.in === 'body' && samples[param.name] !== undefined)
      .map((param) => [param.name, samples[param.name]]);

    return bodyEntries.length > 0 ? Object.fromEntries(bodyEntries) : undefined;
  }

  private summarizeEndpointProbeFailures(
    endpointChecks: EndpointProbeResult[],
  ): { overall: ValidationOverall; failureType: ValidationFailureType; reason: string } | null {
    const failures = endpointChecks.filter(
      (check) => check.checkedWith === 'endpoint_probe' && check.status !== 'passed',
    );
    if (failures.length === 0) {
      return null;
    }

    const primary = failures[0];
    const overall = failures.some((check) =>
      ['auth_failed', 'network_unreachable', 'endpoint_not_found', 'server_error', 'unknown'].includes(
        check.failureType || 'unknown',
      ),
    )
      ? 'failed'
      : 'partial';

    const reason = failures
      .slice(0, 3)
      .map((check) => `${check.method} ${check.path}: ${check.reason || this.describeFailureType(check.failureType)}`)
      .join('；');

    return {
      overall,
      failureType: primary.failureType || 'unknown',
      reason: failures.length > 3
        ? `Endpoint probes failed (${failures.length} endpoints): ${reason}；...`
        : `Endpoint probes failed: ${reason}`,
    };
  }

  private mapHttpStatusToFailureType(statusCode?: number): ValidationFailureType {
    if (statusCode === 400 || statusCode === 422) return 'param_error';
    if (statusCode === 401 || statusCode === 403) return 'auth_failed';
    if (statusCode === 404) return 'endpoint_not_found';
    if (statusCode && statusCode >= 500) return 'server_error';
    return 'unknown';
  }

  private describeHttpFailure(statusCode?: number): string {
    if (!statusCode) {
      return 'Request failed';
    }
    if (statusCode === 400 || statusCode === 422) return 'Endpoint rejected the probe parameters';
    if (statusCode === 401 || statusCode === 403) return 'Authentication or permission validation failed';
    if (statusCode === 404) return 'Endpoint not found';
    if (statusCode >= 500) return `Server error: HTTP ${statusCode}`;
    return `Unexpected status code: HTTP ${statusCode}`;
  }

  private describeFailureType(failureType?: ValidationFailureType): string {
    switch (failureType) {
      case 'auth_failed':
        return 'Authentication failed';
      case 'network_unreachable':
        return 'Network unreachable';
      case 'endpoint_not_found':
        return 'Endpoint not found';
      case 'param_error':
        return 'Parameter validation failed';
      case 'mapping_error':
        return 'Response mapping failed';
      case 'purpose_mismatch':
        return 'Purpose mismatch';
      case 'server_error':
        return 'Server error';
      case 'missing_submit':
        return 'Missing submit capability';
      case 'no_base_url':
        return 'No base URL';
      case 'truth_missing':
        return 'Business record evidence missing';
      case 'field_verification_incomplete':
        return 'Field verification incomplete';
      case 'probe_timeout':
        return 'Runtime probe timed out';
      case 'locator_missing':
        return 'Browser locator missing';
      default:
        return 'Unknown failure';
    }
  }

  private inferPageFlowKind(process: BusinessProcess): 'direct_link' | 'text_guide' | 'page_flow' {
    if (process.category === 'direct_link') {
      return 'direct_link';
    }
    if (process.endpoints.some((endpoint) => String(endpoint.path || '').startsWith('url://'))) {
      return 'direct_link';
    }
    if (process.category === 'rpa' || process.category === 'text_guide') {
      return 'text_guide';
    }
    if (process.endpoints.some((endpoint) => String(endpoint.path || '').startsWith('rpa://'))) {
      return 'text_guide';
    }
    return 'page_flow';
  }

  private describePageFlowLabel(kind: 'direct_link' | 'text_guide' | 'page_flow') {
    if (kind === 'direct_link') return 'Direct-link flow';
    if (kind === 'text_guide') return 'Text-guide flow';
    return 'Page flow';
  }

  private describeMissingSubmitReason(kind: 'direct_link' | 'text_guide' | 'page_flow') {
    if (kind === 'direct_link') {
      return 'Direct-link flow does not define network submit steps';
    }
    if (kind === 'text_guide') {
      return 'Text-guide flow does not define submit steps';
    }
    return 'Page flow does not define submit steps';
  }

  private describeMissingSubmitEndpointReason(kind: 'direct_link' | 'text_guide' | 'page_flow') {
    if (kind === 'direct_link') {
      return 'Missing direct-link submit definition';
    }
    if (kind === 'text_guide') {
      return 'Missing submit action';
    }
    return 'Missing submit definition';
  }

  private summarizePageFlowValidation(processes: BusinessProcess[]) {
    const kinds = new Set(processes.map((process) => this.inferPageFlowKind(process)));
    if (kinds.size === 1 && kinds.has('direct_link')) {
      return {
        label: 'Direct-link validation',
        successRecommendation: 'Uploaded direct-link definitions were accepted for publishing.',
        failureRecommendation: 'Some direct-link definitions are missing network submit steps and were not published.',
      };
    }
    if (kinds.size === 1 && kinds.has('text_guide')) {
      return {
        label: 'RPA validation',
        successRecommendation: 'Uploaded RPA definitions were accepted for publishing.',
        failureRecommendation: 'Some RPA definitions are missing submit actions and were not published.',
      };
    }
    return {
      label: 'Page-flow validation',
      successRecommendation: 'Uploaded page-flow definitions were accepted for publishing.',
      failureRecommendation: 'Some page-flow definitions are missing submit capability and were not published.',
    };
  }

  /**
   * Level 1: 参数结构验证（发送空 body）
   */
  private async validateParamStructure(
    baseUrl: string,
    endpoint: Endpoint,
    process: BusinessProcess,
    authConfig: any,
    cookieSession?: string,
  ): Promise<{
    confidence: number;
    discoveredFields: string[];
    expectedFields: string[];
      missingFields: string[];
      extraFields: string[];
  }> {
    const expectedFields = endpoint.parameters
      .filter((p) => p.in === 'body')
      .map((p) => p.name);

    if (endpoint.bodyTemplate && expectedFields.length > 0) {
      return {
        confidence: 0.95,
        discoveredFields: expectedFields,
        expectedFields,
        missingFields: [],
        extraFields: [],
      };
    }

    const url = buildFullUrl(baseUrl, endpoint.path);
    const headers = this.buildAuthHeaders(authConfig, cookieSession);

    try {
      // 发送空 body
      const response = await axios.post(url, {}, {
        headers,
        timeout: 10000,
        validateStatus: () => true,
      });

      // 分析 400 错误信息
      if (response.status === 400 || response.status === 422) {
        const errorMsg = response.data?.message || JSON.stringify(response.data);
        const discoveredFields = this.extractFieldsFromError(errorMsg);

        const matchedFields = discoveredFields.filter((f) => expectedFields.includes(f));
        const confidence = matchedFields.length / Math.max(expectedFields.length, 1);

        return {
          confidence,
          discoveredFields,
          expectedFields,
          missingFields: expectedFields.filter((f) => !discoveredFields.includes(f)),
          extraFields: discoveredFields.filter((f) => !expectedFields.includes(f)),
        };
      }

      // 如果返回 200，说明接口不校验参数（可能是宽松设计，不直接判定失败）
      if (response.status === 200) {
        this.logger.warn(`${endpoint.path} accepts empty body, might be a lenient endpoint`);
        return {
          confidence: 0.6,
          discoveredFields: [],
          expectedFields,
          missingFields: expectedFields,
          extraFields: [],
        };
      }

      // 其他状态码
      return {
        confidence: 0,
        discoveredFields: [],
        expectedFields,
        missingFields: expectedFields,
        extraFields: [],
      };
    } catch (error: any) {
      this.logger.error(`Param structure validation failed: ${error.message}`);
      return {
        confidence: 0,
        discoveredFields: [],
        expectedFields,
        missingFields: expectedFields,
        extraFields: [],
      };
    }
  }

  /**
   * 从错误信息中提取字段名
   */
  private extractFieldsFromError(errorMsg: string): string[] {
    const fields = new Set<string>();

    // 匹配常见错误格式
    const patterns = [
      /['"]?(\w+)['"]?\s*(?:is\s+)?required/gi,
      /缺少.*?[:：]\s*([a-z_,\s]+)/gi,
      /字段\s*['"]?(\w+)['"]?/gi,
      /Field\s+['"]?(\w+)['"]?/gi,
      /参数\s*['"]?(\w+)['"]?/gi,
      /Missing\s+(?:field|parameter)\s*[:：]?\s*['"]?(\w+)['"]?/gi,
    ];

    patterns.forEach((pattern) => {
      let match;
      while ((match = pattern.exec(errorMsg)) !== null) {
        const fieldStr = match[1];
        fieldStr.split(/[,，\s]+/).forEach((f) => {
          const cleaned = f.trim().toLowerCase();
          if (cleaned && /^[a-z_]+$/.test(cleaned)) {
            fields.add(cleaned);
          }
        });
      }
    });

    return Array.from(fields);
  }

  /**
   * Level 2: 真实提交验证
   */
  private async validateRealSubmit(
    baseUrl: string,
    endpoint: Endpoint,
    process: BusinessProcess,
    authConfig: any,
    cookieSession?: string,
  ): Promise<{
    success: boolean;
    submissionId?: string;
    statusCode?: number;
    responseStructureValid: boolean;
    purposeMatch: boolean;
    failureReason?: 'param_error' | 'auth_failed' | 'not_found' | 'server_error' | 'network_error';
    error?: string;
  }> {
    const url = buildFullUrl(baseUrl, endpoint.path);
    const headers = this.buildAuthHeaders(authConfig, cookieSession);

    // 构造测试数据
    const testData = this.buildTestData(endpoint.parameters);
    const requestBody = endpoint.bodyTemplate
      ? this.buildRequestBody(testData, endpoint.bodyTemplate)
      : testData;

    try {
      const response = await axios.post(url, requestBody, {
        headers,
        timeout: 15000,
        validateStatus: () => true,
      });

      // 验证响应结构
      const responseStructureValid = this.verifyResponseStructure(
        response.data,
        endpoint.responseMapping,
      );

      // 不再对业务语义做关键词猜测；这里只保留结构化可达性验证
      const purposeMatch = response.status >= 200 && response.status < 300;

      // 提取 submissionId
      const submissionId = this.extractSubmissionId(response.data);

      // 根据状态码细化失败原因
      if (response.status >= 200 && response.status < 300) {
        return {
          success: true,
          submissionId,
          statusCode: response.status,
          responseStructureValid,
          purposeMatch,
        };
      }

      // 400: 参数错误 — 接口存在但测试数据不符合要求，标记为 partial
      if (response.status === 400 || response.status === 422) {
        return {
          success: false,
          statusCode: response.status,
          responseStructureValid: false,
          purposeMatch: true,
          failureReason: 'param_error',
          error: response.data?.message || 'Parameter validation failed',
        };
      }

      // 401/403: 认证失败
      if (response.status === 401 || response.status === 403) {
        return {
          success: false,
          statusCode: response.status,
          responseStructureValid: false,
          purposeMatch: false,
          failureReason: 'auth_failed',
          error: 'Authentication failed',
        };
      }

      // 404: 接口不存在
      if (response.status === 404) {
        return {
          success: false,
          statusCode: response.status,
          responseStructureValid: false,
          purposeMatch: false,
          failureReason: 'not_found',
          error: 'Endpoint not found',
        };
      }

      // 5xx: 服务器错误
      return {
        success: false,
        statusCode: response.status,
        responseStructureValid: false,
        purposeMatch: false,
        failureReason: 'server_error',
        error: `Server error: HTTP ${response.status}`,
      };
    } catch (error: any) {
      return {
        success: false,
        statusCode: error.response?.status,
        responseStructureValid: false,
        purposeMatch: false,
        failureReason: 'network_error',
        error: error.message,
      };
    }
  }

  /**
   * 构造测试数据
   */
  private buildTestData(parameters: any[]): Record<string, any> {
    const data: Record<string, any> = {};

    for (const param of parameters) {
      if (param.in !== 'body') continue; // 只填 body 参数
      if (!param.required) continue; // 只填必填字段

      data[param.name] = this.getTestValue(param);
    }

    return data;
  }

  private getTestValue(param: any): any {
    if (param.defaultValue !== undefined) {
      return param.defaultValue;
    }

    if (Array.isArray(param.enumValues) && param.enumValues.length > 0) {
      return param.enumValues[0];
    }

    const schemaValue = this.buildValueFromSchema(param.schema, param.name);
    if (schemaValue !== undefined) {
      return schemaValue;
    }

    const type = String(param.type || 'string').toLowerCase();
    const format = typeof param.format === 'string' ? param.format.toLowerCase() : undefined;

    switch (type) {
      case 'string': {
        if (format === 'date') {
          return this.buildTemporalSample(param.name, 'date');
        }
        if (format === 'date-time' || format === 'datetime') {
          return this.buildTemporalSample(param.name, 'date-time');
        }

        const namedSample = this.buildNamedStringSample(param.name);
        if (namedSample !== undefined) {
          return namedSample;
        }

        const maxLen = param.maxLength || param.max_length;
        const label = param.description || param.name;
        const value = `[TEST]${label}`;
        return maxLen && value.length > maxLen ? value.substring(0, maxLen) : value;
      }
      case 'number':
        return this.buildNumericSample(param, false);
      case 'integer':
        return this.buildNumericSample(param, true);
      case 'date':
        // 默认用明天，兼容"未来日期"约束
        return this.buildTemporalSample(param.name, 'date');
      case 'datetime':
        return this.buildTemporalSample(param.name, 'date-time');
      case 'boolean':
        return true;
      case 'array':
        return [this.buildFallbackArrayItem(param.name)];
      case 'object':
        return {};
      default:
        return 'test';
    }
  }

  /**
   * 验证响应结构
   */
  private buildValueFromSchema(schema: any, fieldName?: string, depth = 0): any {
    if (!schema || typeof schema !== 'object') {
      return undefined;
    }

    if (depth > 5) {
      return undefined;
    }

    if (schema.default !== undefined) {
      return schema.default;
    }

    if (Array.isArray(schema.enum) && schema.enum.length > 0) {
      return schema.enum[0];
    }

    if (Array.isArray(schema.anyOf)) {
      return this.buildValueFromSchema(
        schema.anyOf.find((variant: any) => !this.schemaAllowsOnlyNull(variant)) || schema.anyOf[0],
        fieldName,
        depth + 1,
      );
    }

    if (Array.isArray(schema.oneOf)) {
      return this.buildValueFromSchema(
        schema.oneOf.find((variant: any) => !this.schemaAllowsOnlyNull(variant)) || schema.oneOf[0],
        fieldName,
        depth + 1,
      );
    }

    if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
      const mergedObject: Record<string, any> = {};
      let hasObjectShape = false;

      for (const variant of schema.allOf) {
        const value = this.buildValueFromSchema(variant, fieldName, depth + 1);
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          Object.assign(mergedObject, value);
          hasObjectShape = true;
        } else if (value !== undefined) {
          return value;
        }
      }

      if (hasObjectShape) {
        return mergedObject;
      }
    }

    const type = this.getSchemaTypeForSample(schema);
    switch (type) {
      case 'string':
        return this.buildSchemaStringSample(schema, fieldName);
      case 'number':
        return this.buildNumericSample(schema, false);
      case 'integer':
        return this.buildNumericSample(schema, true);
      case 'boolean':
        return schema.default ?? true;
      case 'array': {
        const itemCount = Math.max(
          1,
          Math.min(typeof schema.minItems === 'number' ? schema.minItems : 1, 3),
        );
        const itemValue = this.buildValueFromSchema(schema.items, fieldName, depth + 1)
          ?? this.buildFallbackArrayItem(fieldName);
        return Array.from({ length: itemCount }, () => itemValue);
      }
      case 'object': {
        const properties = schema.properties || {};
        const propertyEntries = Object.entries(properties);
        if (propertyEntries.length === 0) {
          return {};
        }

        const required = Array.isArray(schema.required) ? schema.required : [];
        const keys = required.length > 0 ? required : propertyEntries.map(([key]) => key);
        const result: Record<string, any> = {};

        for (const key of keys) {
          const propertySchema = properties[key];
          const value = this.buildValueFromSchema(propertySchema, key, depth + 1);
          if (value !== undefined) {
            result[key] = value;
          }
        }

        return result;
      }
      default:
        return undefined;
    }
  }

  private getSchemaTypeForSample(schema: any): string | undefined {
    if (!schema || typeof schema !== 'object') {
      return undefined;
    }

    if (typeof schema.type === 'string' && schema.type !== 'null') {
      return schema.type;
    }

    if (Array.isArray(schema.type)) {
      const candidate = schema.type.find((value: unknown) => typeof value === 'string' && value !== 'null');
      if (typeof candidate === 'string') {
        return candidate;
      }
    }

    if (schema.properties) {
      return 'object';
    }

    if (schema.items) {
      return 'array';
    }

    return undefined;
  }

  private schemaAllowsOnlyNull(schema: any): boolean {
    if (!schema || typeof schema !== 'object') {
      return false;
    }

    if (schema.type === 'null') {
      return true;
    }

    return Array.isArray(schema.type) && schema.type.every((value: unknown) => value === 'null');
  }

  private buildSchemaStringSample(schema: any, fieldName?: string): string {
    const format = typeof schema?.format === 'string' ? schema.format.toLowerCase() : undefined;
    if (format === 'date') {
      return this.buildTemporalSample(fieldName, 'date');
    }
    if (format === 'date-time' || format === 'datetime') {
      return this.buildTemporalSample(fieldName, 'date-time');
    }

    const namedSample = this.buildNamedStringSample(fieldName);
    if (namedSample !== undefined) {
      return namedSample;
    }

    const label = schema?.title || fieldName || 'test';
    const maxLength = schema?.maxLength || schema?.max_length;
    const value = `[TEST]${label}`;
    return maxLength && value.length > maxLength ? value.substring(0, maxLength) : value;
  }

  private buildTemporalSample(
    fieldName: string | undefined,
    mode: 'date' | 'date-time',
  ): string {
    const base = new Date();
    base.setUTCDate(base.getUTCDate() + 1);

    if (mode === 'date') {
      if (fieldName && /(end|to|deadline|due)/i.test(fieldName)) {
        base.setUTCDate(base.getUTCDate() + 1);
      }
      return base.toISOString().split('T')[0];
    }

    if (fieldName && /(end|out|to|deadline|due)/i.test(fieldName)) {
      base.setUTCHours(18, 0, 0, 0);
    } else if (fieldName && /(start|begin|from|in)/i.test(fieldName)) {
      base.setUTCHours(9, 0, 0, 0);
    } else {
      base.setUTCHours(12, 0, 0, 0);
    }

    return base.toISOString();
  }

  private buildNamedStringSample(fieldName?: string): string | undefined {
    const normalized = String(fieldName || '').toLowerCase();
    if (!normalized) {
      return undefined;
    }

    if (/(phone|mobile|tel)/.test(normalized)) return '13800138000';
    if (/email/.test(normalized)) return 'test@example.com';
    if (/account/.test(normalized)) return '6222021234567890';
    if (/bank/.test(normalized)) return 'Test Bank';
    if (/plate/.test(normalized)) return 'TEST123';
    if (/name/.test(normalized)) return 'Test User';
    if (/(reason|purpose|remark|description|content)/.test(normalized)) return 'automation test';
    return undefined;
  }

  private buildNumericSample(schemaOrParam: any, integer: boolean): number {
    const minimum = this.extractNumericConstraint(schemaOrParam, 'minimum');
    const exclusiveMinimum = this.extractNumericConstraint(schemaOrParam, 'exclusiveMinimum');
    let value = 1;

    if (typeof exclusiveMinimum === 'number') {
      value = integer ? Math.floor(exclusiveMinimum) + 1 : exclusiveMinimum + 1;
    } else if (typeof minimum === 'number') {
      value = minimum;
    }

    if (integer) {
      return Number.isInteger(value) ? value : Math.ceil(value);
    }

    return value;
  }

  private extractNumericConstraint(schemaOrParam: any, key: 'minimum' | 'exclusiveMinimum'): number | undefined {
    if (!schemaOrParam || typeof schemaOrParam !== 'object') {
      return undefined;
    }

    const directValue = schemaOrParam[key];
    if (typeof directValue === 'number') {
      return directValue;
    }

    const schemaValue = schemaOrParam.schema?.[key];
    if (typeof schemaValue === 'number') {
      return schemaValue;
    }

    const unionSchemas = [
      ...(Array.isArray(schemaOrParam.anyOf) ? schemaOrParam.anyOf : []),
      ...(Array.isArray(schemaOrParam.oneOf) ? schemaOrParam.oneOf : []),
      ...(Array.isArray(schemaOrParam.schema?.anyOf) ? schemaOrParam.schema.anyOf : []),
      ...(Array.isArray(schemaOrParam.schema?.oneOf) ? schemaOrParam.schema.oneOf : []),
    ];

    for (const candidate of unionSchemas) {
      if (candidate && typeof candidate[key] === 'number') {
        return candidate[key];
      }
    }

    return undefined;
  }

  private buildFallbackArrayItem(fieldName?: string): any {
    return this.buildNamedStringSample(fieldName) ?? 'test';
  }

  private verifyResponseStructure(
    response: any,
    responseMapping?: Record<string, string>,
  ): boolean {
    if (!responseMapping || Object.keys(responseMapping).length === 0) {
      return true; // 没有定义 mapping，跳过验证
    }

    const mappedEntries = Object.entries(responseMapping)
      .filter(([, path]) => typeof path === 'string' && path.length > 0);
    if (mappedEntries.length === 0) {
      return true;
    }

    const existingKeys = mappedEntries
      .filter(([, path]) => getNestedValue(response, path) !== undefined)
      .map(([field]) => field);

    if (existingKeys.length === 0) {
      return false;
    }

    const dataBearingKeys = ['data', 'id', 'submissionId'];
    const declaredDataKeys = mappedEntries
      .map(([field]) => field)
      .filter((field) => dataBearingKeys.includes(field));
    if (declaredDataKeys.length > 0) {
      return declaredDataKeys.some((field) => existingKeys.includes(field));
    }

    return true;
  }

  private extractSubmissionId(response: any): string | undefined {
    // 尝试多种可能的字段名
    const candidates = [
      response.submissionId,
      response.id,
      response.application?.id,
      response.data?.submissionId,
      response.data?.id,
      response.data?.application?.id,
      response.result?.submissionId,
      response.result?.id,
    ];

    const matched = candidates.find((value) =>
      (typeof value === 'string' && value.length > 0) || typeof value === 'number',
    );

    if (matched === undefined || matched === null) {
      return undefined;
    }

    return String(matched);
  }

  /**
   * Level 3: 查询验证
   */
  private async validateQuery(
    baseUrl: string,
    endpoint: Endpoint,
    submissionId: string,
    authConfig: any,
    cookieSession?: string,
  ): Promise<{
    success: boolean;
    statusFound: boolean;
    statusCode?: number;
    failureType?: ValidationFailureType;
    reason?: string;
  }> {
    const path = this.resolveSubmissionPath(endpoint.path, submissionId);
    const url = buildFullUrl(baseUrl, path);
    const headers = this.buildAuthHeaders(authConfig, cookieSession);

    try {
      const response = await axios.get(url, {
        headers,
        timeout: 10000,
        validateStatus: () => true,
      });

      const statusFound = this.findStatusField(response.data);

      return {
        success: response.status >= 200 && response.status < 300,
        statusFound,
        statusCode: response.status,
        failureType: response.status >= 200 && response.status < 300
          ? undefined
          : this.mapHttpStatusToFailureType(response.status),
        reason: response.status >= 200 && response.status < 300
          ? undefined
          : this.describeHttpFailure(response.status),
      };
    } catch (error: any) {
      return {
        success: false,
        statusFound: false,
        statusCode: error.response?.status,
        failureType: 'network_unreachable',
        reason: error.message,
      };
    }
  }

  /**
   * Level 3: 撤回验证
   */
  private async validateCancel(
    baseUrl: string,
    endpoint: Endpoint,
    submissionId: string,
    authConfig: any,
    cookieSession?: string,
  ): Promise<{
    success: boolean;
    statusCode?: number;
    failureType?: ValidationFailureType;
    reason?: string;
  }> {
    const path = this.resolveSubmissionPath(endpoint.path, submissionId);
    const url = buildFullUrl(baseUrl, path);
    const headers = this.buildAuthHeaders(authConfig, cookieSession);

    try {
      const response = await axios({
        method: endpoint.method.toLowerCase(),
        url,
        headers,
        timeout: 10000,
        validateStatus: () => true,
      });

      return {
        success: response.status >= 200 && response.status < 300,
        statusCode: response.status,
        failureType: response.status >= 200 && response.status < 300
          ? undefined
          : this.mapHttpStatusToFailureType(response.status),
        reason: response.status >= 200 && response.status < 300
          ? undefined
          : this.describeHttpFailure(response.status),
      };
    } catch (error: any) {
      return {
        success: false,
        statusCode: error.response?.status,
        failureType: 'network_unreachable',
        reason: error.message,
      };
    }
  }

  private resolveSubmissionPath(path: string, submissionId: string): string {
    return path.replace(/\{([^}]+)\}/g, (placeholder, key: string) => (
      /(id|submission_?id|application_?id|request_?id|work_?id|task_?id)$/i.test(key)
        ? submissionId
        : placeholder
    ));
  }

  private findFormsEndpointPath(documentContent: string): string | null {
    try {
      const doc = JSON.parse(documentContent.split('\n===')[0]);
      const candidates = Object.entries(doc.paths || {})
        .flatMap(([path, pathItem]) =>
          Object.entries(pathItem as Record<string, any>).map(([method, operation]) => ({
            path,
            method: method.toUpperCase(),
            operation,
          })),
        )
        .filter(({ method }) => method === 'GET')
        .map(({ path, operation }) => {
          const op = operation as Record<string, any>;
          const tags = Array.isArray(op.tags) ? op.tags.join(' ') : '';
          const summary = [op.summary, op.description, tags].filter(Boolean).join(' ').toLowerCase();
          const responseSchema =
            op.responses?.['200']?.content?.['application/json']?.schema ||
            op.responses?.default?.content?.['application/json']?.schema;
          const responseProperties = Object.keys(responseSchema?.properties || {}).map((key) => key.toLowerCase());
          const score =
            (summary.includes('form') || summary.includes('流程模板') || summary.includes('模板列表') ? 3 : 0) +
            (responseProperties.includes('forms') ? 4 : 0) +
            (path.toLowerCase().includes('form') ? 2 : 0);
          return { path, score };
        })
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score);

      return candidates[0]?.path || null;
    } catch {
      return null;
    }
  }

  private findStatusField(value: any): boolean {
    if (!value || typeof value !== 'object') {
      return false;
    }

    const queue: any[] = [value];
    const visited = new Set<any>();
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current || typeof current !== 'object' || visited.has(current)) {
        continue;
      }
      visited.add(current);

      if (
        typeof current.status === 'string' ||
        typeof current.currentStatus === 'string' ||
        typeof current.workflowStatus === 'string'
      ) {
        return true;
      }

      for (const nested of Object.values(current)) {
        if (nested && typeof nested === 'object') {
          queue.push(nested);
        }
      }
    }

    return false;
  }

  private buildRequestBody(params: Record<string, any>, template: any): any {
    if (!template) {
      return params;
    }

    if (typeof template === 'string') {
      const match = template.match(/^\{\{(\w+)\}\}$/);
      if (match) {
        return params[match[1]];
      }
      return template.replace(/\{\{(\w+)\}\}/g, (_, key) => params[key] ?? '');
    }

    if (Array.isArray(template)) {
      return template
        .map((item) => this.buildRequestBody(params, item))
        .filter((item) => item !== undefined);
    }

    if (typeof template === 'object' && template !== null) {
      const result: Record<string, any> = {};
      for (const [key, value] of Object.entries(template)) {
        const resolved = this.buildRequestBody(params, value);
        if (resolved !== undefined) {
          result[key] = resolved;
        }
      }
      return result;
    }

    return template;
  }

  /**
   * 构建认证请求头（简化版，不再重复登录）
   */
  private buildAuthHeaders(authConfig: any, cookieSession?: string): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };

    switch (authConfig.authType) {
      case 'apikey':
        headers[authConfig.headerName || 'x-token'] = authConfig.token;
        break;
      case 'basic':
        headers['Authorization'] = `Basic ${Buffer.from(`${authConfig.username}:${authConfig.password}`).toString('base64')}`;
        break;
      case 'oauth2':
      case 'bearer':
        headers['Authorization'] = `Bearer ${authConfig.accessToken || authConfig.token}`;
        break;
      case 'cookie':
        if (cookieSession) {
          headers['Cookie'] = cookieSession;
        }
        break;
    }

    return headers;
  }

  /**
   * Cookie auth 预登录（带缓存）
   */
  private async loginForCookie(baseUrl: string, authConfig: any): Promise<string | undefined> {
    // 检查缓存
    const cacheKey = `${baseUrl}:${authConfig.username}`;
    const cached = this.cookieSessionCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.cookie;
    }

    const loginPath = authConfig.loginPath || '/api/auth/login';

    try {
      const response = await axios.post(
        buildFullUrl(baseUrl, loginPath),
        {
          username: authConfig.username,
          password: authConfig.password,
        },
        { timeout: 10000, validateStatus: () => true },
      );

      const setCookies = response.headers['set-cookie'];
      if (setCookies && setCookies.length > 0) {
        const cookie = setCookies.map((c: string) => c.split(';')[0]).join('; ');
        // 缓存 1 小时
        this.cookieSessionCache.set(cacheKey, {
          cookie,
          expiresAt: Date.now() + 3600_000,
        });
        return cookie;
      }
    } catch (error: any) {
      this.logger.warn(`Cookie auth login failed: ${error.message}`);
    }

    return undefined;
  }

  // ============================================================
  // NORMALIZING 阶段
  // ============================================================

  private async runNormalization(
    jobId: string,
    processes: BusinessProcess[],
    validationResults: ProcessValidationResult[],
    reportId: string,
  ) {
    const normalizedProcesses = this.normalizeBusinessProcessNames(processes);
    this.logger.log(`Normalizing ${normalizedProcesses.length} business processes`);

    await this.prisma.fieldIR.deleteMany({ where: { bootstrapJobId: jobId } });
    await this.prisma.flowIR.deleteMany({ where: { bootstrapJobId: jobId } });
    const repairSummaries = await this.getFlowRepairSummaries(jobId);

    for (const proc of normalizedProcesses) {
      const validation = validationResults.find((result) => result.processCode === proc.processCode);
      const repair = repairSummaries[proc.processCode];
      await this.prisma.flowIR.upsert({
        where: {
          bootstrapJobId_flowCode: {
            bootstrapJobId: jobId,
            flowCode: proc.processCode,
          },
        },
        create: {
          bootstrapJobId: jobId,
          flowCode: proc.processCode,
          flowName: proc.processName,
          flowCategory: proc.category,
          entryUrl: proc.endpoints[0]?.path,
          submitUrl: proc.endpoints.find((e) => e.category === 'submit')?.path
            || proc.endpoints.find((e) => e.method === 'POST')?.path,
          queryUrl: proc.endpoints.find((e) => e.category === 'query' || e.category === 'status_query')?.path
            || proc.endpoints.find((e) => e.method === 'GET')?.path,
          metadata: {
            description: proc.description,
            endpointCount: proc.endpoints.length,
            validation: this.toFlowValidationMetadata(validation),
            repair: repair || null,
          } as any,
        },
        update: {
          flowName: proc.processName,
          flowCategory: proc.category,
          submitUrl: proc.endpoints.find((e) => e.category === 'submit')?.path
            || proc.endpoints.find((e) => e.method === 'POST')?.path,
          queryUrl: proc.endpoints.find((e) => e.category === 'query' || e.category === 'status_query')?.path
            || proc.endpoints.find((e) => e.method === 'GET')?.path,
          metadata: {
            description: proc.description,
            endpointCount: proc.endpoints.length,
            validation: this.toFlowValidationMetadata(validation),
            repair: repair || null,
          } as any,
        },
      });

      // 收集 body 参数作为表单字段（path/query 参数不是用户填写的）
      const uniqueParams = new Map<string, any>();
      for (const ep of proc.endpoints) {
        for (const p of ep.parameters || []) {
          if (p.in === 'body' && !uniqueParams.has(p.name)) {
            uniqueParams.set(p.name, p);
          }
        }
      }

      for (const [, param] of uniqueParams) {
        await this.prisma.fieldIR.upsert({
          where: {
            bootstrapJobId_flowCode_fieldKey: {
              bootstrapJobId: jobId,
              flowCode: proc.processCode,
              fieldKey: param.name,
            },
          },
          create: {
            bootstrapJobId: jobId,
            flowCode: proc.processCode,
            fieldKey: param.name,
            fieldLabel: param.description || param.name,
            fieldType: param.type || 'string',
            required: param.required || false,
          },
          update: {
            fieldLabel: param.description || param.name,
            fieldType: param.type || 'string',
            required: param.required || false,
          },
        });
      }
    }

    const totalEndpoints = processes.reduce((sum, p) => sum + p.endpoints.length, 0);
    const passedCount = validationResults.filter((result) => result.overall === 'passed').length;
    const partialCount = validationResults.filter((result) => result.overall === 'partial').length;
    const failedCount = validationResults.filter((result) => result.overall === 'failed').length;
    const passedProcesses = processes.filter((process) =>
      validationResults.some((result) => result.processCode === process.processCode && result.overall === 'passed'),
    );
    const passedEndpoints = passedProcesses.reduce((sum, process) => sum + process.endpoints.length, 0);

    // 动态计算 OCL 等级和置信度
    const { oclLevel, coverage, confidence, risk } = this.computeOclMetrics(passedProcesses, passedEndpoints);

    await this.appendReportEvidence(reportId, [{
      type: 'validation_gate',
      description: `Validation gate: ${passedCount} passed, ${partialCount} partial, ${failedCount} failed`,
      passed: passedCount,
      partial: partialCount,
      failed: failedCount,
      details: validationResults as any,
      repairSummary: repairSummaries as any,
    }], {
      oclLevel,
      coverage,
      confidence,
      risk,
      recommendation: passedCount > 0
        ? `Identified ${processes.length} business processes (${totalEndpoints} endpoints). ${passedCount} flows passed validation and are eligible for MCP registration.`
        : `Identified ${processes.length} business processes, but no flow passed validation. Please fix connectivity/authentication or endpoint mapping and retry.`,
    });

    this.logger.log(`Normalization complete: ${processes.length} processes, ${totalEndpoints} endpoints`);
  }

  // ============================================================
  // COMPILING 阶段（MCP Generation + Publishing）
  // ============================================================

  private async runCompiling(
    bootstrapJob: any,
    processes: BusinessProcess[],
    validationResults: ProcessValidationResult[],
    finalStatus: 'PUBLISHED',
    failedProcessCodes: string[],
    prePublishRound?: {
      runtimeEvidence: BootstrapRuntimeEvidence;
      decision: BootstrapValidationDecision;
      runtimeContract: BootstrapRuntimeContract;
      publishableFlowCodes: string[];
      blockedFlowCodes: string[];
    } | null,
  ) {
    const normalizedProcesses = this.normalizeBusinessProcessNames(processes);

    if (normalizedProcesses.length === 0) {
      this.logger.warn('No processes to compile, skipping MCP publication');
      return;
    }

    const pageFlowDefinitions = this.getPageFlowDefinitions(bootstrapJob);
    const pageFlowDefinitionMap = new Map(pageFlowDefinitions.map((definition) => [definition.processCode, definition]));
    const validationByProcessCode = new Map(
      validationResults.map((result) => [result.processCode, result]),
    );
    const hasPageFlowDefinitions = pageFlowDefinitions.length > 0;
    const hasApiEndpoints = normalizedProcesses.some((process) =>
      process.endpoints.some((endpoint) => endpoint.method.toUpperCase() !== 'RPA'),
    );
    const connectorOaType = hasApiEndpoints && hasPageFlowDefinitions
      ? 'hybrid'
      : hasPageFlowDefinitions
        ? 'form-page'
        : 'openapi';
    const adapterBuildType = hasApiEndpoints && hasPageFlowDefinitions
      ? 'hybrid'
      : hasPageFlowDefinitions
        ? 'rpa'
        : 'mcp';
    const baseUrl = this.resolveBaseUrl(bootstrapJob);
    const authConfig = this.inferBootstrapExecutionAuthConfig({
      bootstrapJob,
      pageFlowDefinitions,
      resolvedBaseUrl: baseUrl,
    });
    const authType = authConfig.authType || (hasPageFlowDefinitions ? 'cookie' : 'apikey');
    const oclLevel = this.computeOclLevel(processes);

    // 拆分 authConfig 为公开部分和敏感部分
    const { publicConfig, secretFields } = this.splitAuthConfig(authConfig);

    // 使用事务保证 Connector + Capability + SecretRef + MCPTool + RemoteProcess + ProcessTemplate 的一致性
    await this.prisma.$transaction(async (tx) => {
      const selectedConnector = bootstrapJob.connectorId
        ? await tx.connector.findFirst({
            where: {
              id: bootstrapJob.connectorId,
              tenantId: bootstrapJob.tenantId,
            },
            select: {
              id: true,
              name: true,
            },
          })
        : null;
      const connectorName = selectedConnector?.name || bootstrapJob.name || `OA-${bootstrapJob.id.substring(0, 8)}`;

      // ── 1. 创建或更新 Connector ──
      const connector = selectedConnector
        ? await tx.connector.update({
            where: { id: selectedConnector.id },
            data: {
              name: connectorName,
              identityScope: bootstrapJob.identityScope || 'both',
              oaType: connectorOaType,
              baseUrl,
              authType,
              authConfig: publicConfig,
              oclLevel,
              status: 'active',
            },
          })
        : await tx.connector.upsert({
            where: {
              tenantId_name: {
                tenantId: bootstrapJob.tenantId,
                name: connectorName,
              },
            },
            create: {
              tenantId: bootstrapJob.tenantId,
              name: connectorName,
              identityScope: bootstrapJob.identityScope || 'both',
              oaType: connectorOaType,
              baseUrl,
              authType,
              authConfig: publicConfig,
              oclLevel,
              status: 'active',
            },
            update: {
              identityScope: bootstrapJob.identityScope || 'both',
              oaType: connectorOaType,
              baseUrl,
              authType,
              authConfig: publicConfig,
              oclLevel,
              status: 'active',
            },
          });

      this.logger.log(`Connector upserted: ${connector.id} (${connectorName})`);

      if (failedProcessCodes.length > 0) {
        await this.disableConnectorArtifacts(tx, connector.id, failedProcessCodes);
      }

      // ── 2. 创建 ConnectorCapability（根据端点推断能力）──
      const capabilities = this.inferCapabilities(processes);
      await tx.connectorCapability.upsert({
        where: { connectorId: connector.id },
        create: {
          tenantId: bootstrapJob.tenantId,
          connectorId: connector.id,
          ...capabilities,
          syncModes: ['full'],
          metadata: {
            inferredFrom: 'bootstrap_pipeline',
            oclLevel,
          },
        },
        update: {
          ...capabilities,
          syncModes: ['full'],
          metadata: {
            inferredFrom: 'bootstrap_pipeline',
            oclLevel,
          },
        },
      });

      // ── 3. 创建 ConnectorSecretRef（如果有敏感字段）──
      if (secretFields) {
        await tx.connectorSecretRef.upsert({
          where: { connectorId: connector.id },
          create: {
            tenantId: bootstrapJob.tenantId,
            connectorId: connector.id,
            secretProvider: 'env',
            secretPath: `BOOTSTRAP_SECRET_${connector.id.replace(/-/g, '_').toUpperCase()}`,
          },
          update: {
            secretProvider: 'env',
            secretPath: `BOOTSTRAP_SECRET_${connector.id.replace(/-/g, '_').toUpperCase()}`,
          },
        });

        // 将敏感字段写入环境变量（运行时使用）
        const envKey = `BOOTSTRAP_SECRET_${connector.id.replace(/-/g, '_').toUpperCase()}`;
        process.env[envKey] = JSON.stringify(secretFields);
        this.logger.log(`Secret stored in env: ${envKey}`);
      }

      // ── 4. 创建 MCPTool ──
      let toolCount = 0;
      const usedNames = new Set<string>();

      for (const proc of normalizedProcesses) {
        for (const endpoint of proc.endpoints) {
          if (endpoint.method.toUpperCase() === 'RPA') {
            continue;
          }

          let toolName = this.generateToolName(proc.processCode, endpoint);

          if (usedNames.has(toolName)) {
            let suffix = 2;
            while (usedNames.has(`${toolName}_${suffix}`)) suffix++;
            toolName = `${toolName}_${suffix}`;
          }
          usedNames.add(toolName);

          // 构建 toolSchema（只包含 body 参数，path/query 参数由运行时处理）
          const properties: Record<string, any> = {};
          const required: string[] = [];

          for (const param of endpoint.parameters || []) {
            const property: Record<string, any> = {
              type: param.type || 'string',
              description: param.description || param.name,
            };
            if (param.defaultValue !== undefined) {
              property.default = param.defaultValue;
            }
            properties[param.name] = property;
            if (param.required) required.push(param.name);
          }

          // 构建 paramMapping（区分 path/query/body）
          const paramMapping: Record<string, any> = {};
          for (const param of endpoint.parameters || []) {
            paramMapping[param.name] = param.name;
          }

          // 使用 LLM 输出的 responseMapping，不硬编码
          const responseMapping = endpoint.responseMapping || {
            success: 'success',
            data: 'data',
            message: 'message',
          };

          try {
            await tx.mCPTool.upsert({
              where: {
                connectorId_toolName: {
                  connectorId: connector.id,
                  toolName,
                },
              },
              create: {
                tenantId: bootstrapJob.tenantId,
                connectorId: connector.id,
                toolName,
                toolDescription: `${proc.processName} - ${endpoint.description}`,
                toolSchema: { type: 'object', properties, required },
                apiEndpoint: buildFullUrl(baseUrl, endpoint.path),
                httpMethod: endpoint.method,
                headers: Prisma.JsonNull,
                bodyTemplate: endpoint.bodyTemplate ?? Prisma.JsonNull,
                paramMapping,
                responseMapping,
                flowCode: proc.processCode,
                category: endpoint.category || 'other',
                enabled: true,
                testInput: this.generateTestInput(endpoint.parameters),
                testOutput: Prisma.JsonNull,
              },
              update: {
                toolDescription: `${proc.processName} - ${endpoint.description}`,
                toolSchema: { type: 'object', properties, required },
                apiEndpoint: buildFullUrl(baseUrl, endpoint.path),
                httpMethod: endpoint.method,
                headers: Prisma.JsonNull,
                bodyTemplate: endpoint.bodyTemplate ?? Prisma.JsonNull,
                paramMapping,
                responseMapping,
                flowCode: proc.processCode,
                category: endpoint.category || 'other',
                enabled: true,
              },
            });
            toolCount++;
          } catch (error: any) {
            this.logger.warn(`Failed to upsert tool ${toolName}: ${error.message}`);
          }
        }
      }

      this.logger.log(`Generated ${toolCount} MCP tools`);

      // ── 5. 创建 RemoteProcess + ProcessTemplate（Publishing）──
      let publishedCount = 0;

      for (const proc of normalizedProcesses) {
        const validation = validationByProcessCode.get(proc.processCode);
        const sourceHash = createHash('sha256')
          .update(JSON.stringify({
            processCode: proc.processCode,
            processName: proc.processName,
            description: proc.description,
            endpoints: proc.endpoints.map((e) => ({ path: e.path, method: e.method })),
          }))
          .digest('hex');

        const remoteProcess = await tx.remoteProcess.upsert({
          where: {
            connectorId_remoteProcessId: {
              connectorId: connector.id,
              remoteProcessId: proc.processCode,
            },
          },
          create: {
            tenantId: bootstrapJob.tenantId,
            connectorId: connector.id,
            remoteProcessId: proc.processCode,
            remoteProcessCode: proc.processCode,
            remoteProcessName: proc.processName,
            processCategory: proc.category,
            sourceHash,
            sourceVersion: '1',
            status: 'active',
            metadata: {
              source: 'bootstrap_pipeline',
              description: proc.description,
              endpointCount: proc.endpoints.length,
            },
            lastSchemaSyncAt: new Date(),
            lastDriftCheckAt: new Date(),
          },
          update: {
            remoteProcessName: proc.processName,
            processCategory: proc.category,
            sourceHash,
            status: 'active',
            metadata: {
              source: 'bootstrap_pipeline',
              description: proc.description,
              endpointCount: proc.endpoints.length,
            },
            lastSchemaSyncAt: new Date(),
            lastDriftCheckAt: new Date(),
          },
        });

        const pageFlowDefinition = pageFlowDefinitionMap.get(proc.processCode);

        // 收集 body 参数作为表单 schema fields
        const schemaFields = proc.endpoints
          .flatMap((ep) => ep.parameters || [])
          .filter((p) => p.in === 'body')
          .reduce((acc, p) => {
            if (!acc.find((f: any) => f.key === p.name)) {
              const sourceField = pageFlowDefinition?.fields?.find((field) => field.key === p.name) as Record<string, any> | undefined;
              if (pageFlowDefinition?.fields?.length) {
                if (!sourceField) {
                  return acc;
                }
                if (!shouldExposePageFieldToApplicant(sourceField as PageFieldBinding)) {
                  return acc;
                }
              }
              const sourceOptions = this.normalizeTemplateFieldOptions(sourceField?.options);
              const rawLabel = this.sanitizeStructuredGuideLabel(
                sourceField?.label || p.description || p.name,
              );
              const rawType = String(sourceField?.type || p.type || '').trim()
                || this.mapFieldType(p.type);
              const presentation = resolveAssistantFieldPresentation({
                key: p.name,
                label: rawLabel,
                type: rawType,
                options: sourceOptions,
                processCode: proc.processCode,
              });
              acc.push({
                key: p.name,
                label: presentation.label,
                type: String(sourceField?.type || presentation.type || this.mapFieldType(p.type)).trim() || presentation.type,
                required: sourceField?.required ?? (p.required || false),
                ...(sourceOptions ? { options: sourceOptions } : {}),
                ...(sourceField?.description ? { description: sourceField.description } : {}),
                ...(sourceField?.example ? { example: sourceField.example } : {}),
                ...(sourceField?.multiple !== undefined ? { multiple: Boolean(sourceField.multiple) } : {}),
                ...(sourceField?.role ? { role: sourceField.role } : {}),
                ...(sourceField?.verification ? { verification: sourceField.verification } : {}),
              });
            }
            return acc;
          }, [] as any[]);

        const isDirectLink = this.isDirectLinkDefinition(pageFlowDefinition);
        const hasDirectLinkSubmit = isDirectLink && this.hasDirectLinkSubmitCapability(pageFlowDefinition);
        const hasDirectLinkQuery = isDirectLink && this.hasDirectLinkStatusCapability(pageFlowDefinition);
        const hasRpaSubmit = !isDirectLink && Boolean(pageFlowDefinition?.actions?.submit);
        const hasRpaQuery = !isDirectLink && Boolean(pageFlowDefinition?.actions?.queryStatus);

        // 确定 FAL level
        const hasSubmit = proc.endpoints.some((e) => e.category === 'submit');
        const hasQuery = proc.endpoints.some((e) => e.category === 'query' || e.category === 'list');
        let falLevel = 'F1';
        if (hasSubmit && hasQuery && schemaFields.length >= 3) falLevel = 'F3';
        else if (hasSubmit && schemaFields.length >= 1) falLevel = 'F2';

        const latestTemplate = await tx.processTemplate.findFirst({
          where: { connectorId: connector.id, processCode: proc.processCode },
          orderBy: { version: 'desc' },
        });
        const reusableTemplate = sourceHash
          ? await tx.processTemplate.findFirst({
            where: {
              connectorId: connector.id,
              processCode: proc.processCode,
              sourceHash,
            },
            orderBy: { version: 'desc' },
          })
          : null;

        const publishedPageFlowDefinition = pageFlowDefinition;
        const runtimeManifest = buildProcessRuntimeManifest({
          submitPaths: proc.endpoints.some((endpoint) => endpoint.category === 'submit' && endpoint.method.toUpperCase() !== 'RPA')
            ? [
                'api',
                ...(hasDirectLinkSubmit ? ['url'] : []),
                ...(hasRpaSubmit ? ['vision'] : []),
              ]
            : [
                ...(hasDirectLinkSubmit ? ['url'] : []),
                ...(hasRpaSubmit ? ['vision'] : []),
              ],
          queryStatusPaths: proc.endpoints.some((endpoint) =>
            ['query', 'status_query'].includes(endpoint.category) && endpoint.method.toUpperCase() !== 'RPA',
          )
            ? [
                'api',
                ...(hasDirectLinkQuery ? ['url'] : []),
                ...(hasRpaQuery ? ['vision'] : []),
              ]
            : [
                ...(hasDirectLinkQuery ? ['url'] : []),
                ...(hasRpaQuery ? ['vision'] : []),
              ],
          definition: (publishedPageFlowDefinition || null) as any,
          endpoints: proc.endpoints.map((e) => ({
            path: e.path,
            method: e.method,
            category: e.category,
          })),
        });
        const templateUiHints: Record<string, any> = {
          runtimeManifest,
          executionModes: toExecutionModesFromRuntimeManifest(runtimeManifest),
          pageFlowDefinition: (publishedPageFlowDefinition || null) as any,
          endpoints: proc.endpoints.map((e) => ({
            path: e.path,
            method: e.method,
            category: e.category,
          })),
          validationResult: this.toProcessTemplateValidationResult(validation),
          runtimeValidation: {
            runtimeEvidence: prePublishRound?.runtimeEvidence || null,
            runtimeContract: prePublishRound?.runtimeContract || null,
            validationDecision: prePublishRound?.decision || null,
            criticReports: prePublishRound?.decision?.criticReports || null,
          },
        };

        const templatePayload = {
          tenantId: bootstrapJob.tenantId,
          connectorId: connector.id,
          remoteProcessId: remoteProcess.id,
          processCode: proc.processCode,
          processName: proc.processName,
          processCategory: proc.category,
          description: proc.description,
          status: 'published',
          falLevel,
          sourceHash,
          schema: { fields: schemaFields },
          rules: Prisma.JsonNull,
          permissions: Prisma.JsonNull,
          uiHints: templateUiHints,
          lastSyncedAt: new Date(),
          publishedAt: new Date(),
        } satisfies Prisma.ProcessTemplateUncheckedCreateInput;

        const template = reusableTemplate
          ? await tx.processTemplate.update({
            where: { id: reusableTemplate.id },
            data: {
              remoteProcessId: remoteProcess.id,
              processName: proc.processName,
              processCategory: proc.category,
              description: proc.description,
              status: 'published',
              falLevel,
              sourceHash,
              sourceVersion: String(reusableTemplate.version),
              schema: { fields: schemaFields },
              rules: Prisma.JsonNull,
              permissions: Prisma.JsonNull,
              uiHints: templatePayload.uiHints,
              lastSyncedAt: new Date(),
              publishedAt: new Date(),
            },
          })
          : await tx.processTemplate.create({
            data: {
              ...templatePayload,
              version: latestTemplate ? latestTemplate.version + 1 : 1,
              sourceVersion: String(latestTemplate ? latestTemplate.version + 1 : 1),
              supersedesId: latestTemplate?.id,
            },
          });

        await tx.processTemplate.updateMany({
          where: {
            connectorId: connector.id,
            processCode: proc.processCode,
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

        await this.syncPublishedProcessToolRegistry(tx, {
          template,
          tenantId: bootstrapJob.tenantId,
          connectorId: connector.id,
          accessMode: hasSubmit ? (proc.endpoints.some((endpoint) => endpoint.category === 'submit' && endpoint.method.toUpperCase() !== 'RPA') ? 'api' : (hasDirectLinkSubmit ? 'url' : 'rpa')) : (hasDirectLinkSubmit ? 'url' : 'rpa'),
          sourceType: 'bootstrap',
        });

        publishedCount++;
      }

      this.logger.log(`Published ${publishedCount} process templates`);

      await tx.connector.update({
        where: { id: connector.id },
        data: { status: 'active' },
      });

      // ── 6. 回写 connectorId 到 BootstrapJob，状态 → PUBLISHED ──
      await tx.bootstrapJob.update({
        where: { id: bootstrapJob.id },
        data: {
          connectorId: connector.id,
          authConfig: authConfig as any,
          status: finalStatus,
          currentStage: finalStatus,
          stageStartedAt: new Date(),
          lastHeartbeatAt: new Date(),
          stalledReason: null,
          lastError: null,
          completedAt: new Date(),
        },
      });

      // ── 7. 记录 AdapterBuild ──
      await tx.adapterBuild.create({
        data: {
          bootstrapJobId: bootstrapJob.id,
          adapterType: adapterBuildType,
          generatedCode: `// ${adapterBuildType}-based adapter: ${toolCount} MCP tools, ${publishedCount} templates, ${pageFlowDefinitions.length} page flows`,
          buildStatus: 'success',
        },
      });
    }, {
      maxWait: BOOTSTRAP_PUBLISH_TRANSACTION_MAX_WAIT_MS,
      timeout: BOOTSTRAP_PUBLISH_TRANSACTION_TIMEOUT_MS,
    });
  }

  private async syncPublishedProcessToolRegistry(
    tx: any,
    input: {
      template: {
        id: string;
        tenantId: string;
        connectorId: string;
        processCode: string;
        processName: string;
        description?: string | null;
        version: number;
        falLevel?: string | null;
        schema?: unknown;
        uiHints?: unknown;
      };
      tenantId: string;
      connectorId: string;
      accessMode?: string | null;
      sourceType: string;
    },
  ) {
    if (!tx?.toolRegistry || !tx?.toolVersion) {
      return;
    }

    const uiHints = this.asRecord(input.template.uiHints);
    const runtimeManifest = uiHints.runtimeManifest && typeof uiHints.runtimeManifest === 'object'
      ? uiHints.runtimeManifest as Record<string, any>
      : null;
    if (!runtimeManifest) {
      return;
    }

    const validationResult = uiHints.validationResult && typeof uiHints.validationResult === 'object'
      ? uiHints.validationResult as Record<string, any>
      : null;
    const runtimeValidation = uiHints.runtimeValidation && typeof uiHints.runtimeValidation === 'object'
      ? uiHints.runtimeValidation as Record<string, any>
      : null;
    const schemaFields = this.extractProcessToolSchemaFields(input.template.schema);
    const runtimeBundle = buildProcessToolRuntimeBundle({
      tenantId: input.tenantId,
      connectorId: input.connectorId,
      templateId: input.template.id,
      templateVersion: input.template.version,
      processCode: input.template.processCode,
      processName: input.template.processName,
      description: input.template.description || null,
      accessMode: input.accessMode || null,
      falLevel: input.template.falLevel || null,
      schemaFields,
      runtimeManifest: runtimeManifest as any,
      validationResult,
      runtimeValidation,
      metadata: {
        sourceType: input.sourceType,
      },
    });
    const runtimeHash = createHash('sha256')
      .update(JSON.stringify(runtimeBundle))
      .digest('hex');
    const toolName = `process_${String(input.template.processCode || '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_') || 'flow'}`;
    const existingRegistry = await tx.toolRegistry.findFirst({
      where: {
        connectorId: input.connectorId,
        toolName,
      },
      select: {
        id: true,
        latestVersionNo: true,
      },
    });

    const registry = existingRegistry
      ? await tx.toolRegistry.update({
        where: { id: existingRegistry.id },
        data: {
          processTemplateId: input.template.id,
          processCode: input.template.processCode,
          displayName: input.template.processName,
          description: input.template.description || `${input.template.processName} 流程工具`,
          schema: buildProcessToolSchema(schemaFields) as Prisma.InputJsonValue,
          status: 'active',
          sourceType: input.sourceType,
          metadata: runtimeBundle.metadata as Prisma.InputJsonValue,
        },
      })
      : await tx.toolRegistry.create({
        data: {
          tenantId: input.tenantId,
          connectorId: input.connectorId,
          processTemplateId: input.template.id,
          processCode: input.template.processCode,
          toolKind: 'process',
          toolName,
          displayName: input.template.processName,
          description: input.template.description || `${input.template.processName} 流程工具`,
          schema: buildProcessToolSchema(schemaFields) as Prisma.InputJsonValue,
          status: 'active',
          sourceType: input.sourceType,
          metadata: runtimeBundle.metadata as Prisma.InputJsonValue,
        },
      });

    const version = await tx.toolVersion.create({
      data: {
        tenantId: input.tenantId,
        connectorId: input.connectorId,
        registryId: registry.id,
        processTemplateId: input.template.id,
        versionNo: (existingRegistry?.latestVersionNo || 0) + 1,
        status: 'active',
        runtimeBundle: runtimeBundle as unknown as Prisma.InputJsonValue,
        runtimeHash,
        validationState: validationResult as Prisma.InputJsonValue | undefined,
        metadata: runtimeBundle.metadata as Prisma.InputJsonValue | undefined,
        publishedAt: new Date(),
      },
    });

    await tx.toolRegistry.update({
      where: { id: registry.id },
      data: {
        activeVersionId: version.id,
        latestVersionNo: version.versionNo,
      },
    });

    if (validationResult && tx.verificationLedger) {
      await tx.verificationLedger.create({
        data: {
          tenantId: input.tenantId,
          connectorId: input.connectorId,
          registryId: registry.id,
          versionId: version.id,
          processTemplateId: input.template.id,
          verificationType: String(validationResult.checkedMode || 'bootstrap_publish'),
          status: String(validationResult.status || 'pending'),
          summary: String(validationResult.reason || 'Bootstrap 发布流程已同步到注册表'),
          details: validationResult as Prisma.InputJsonValue,
          checkedAt: this.toNullableDate(validationResult.checkedAt),
        },
      });
    }
  }

  private extractProcessToolSchemaFields(schema: unknown) {
    const record = this.asRecord(schema);
    const fields = Array.isArray(record.fields) ? record.fields : [];
    return fields
      .map((field) => {
        const item = this.asRecord(field);
        const key = String(item.key || '').trim();
        if (!key) {
          return null;
        }

        return {
          key,
          label: String(item.label || key).trim(),
          type: String(item.type || 'string').trim(),
          required: item.required !== false,
          ...(item.multiple === true ? { multiple: true } : {}),
        };
      })
      .filter(Boolean) as Array<{
        key: string;
        label: string;
        type: string;
        required: boolean;
        multiple?: boolean;
      }>;
  }

  private asRecord(value: unknown): Record<string, any> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, any>;
  }

  private toNullableDate(value: unknown) {
    if (typeof value !== 'string' || !value.trim()) {
      return null;
    }
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  // ============================================================
  // 辅助方法
  // ============================================================

  private async disableArtifactsForFailedProcesses(
    bootstrapJob: any,
    failedProcessCodes: string[],
  ): Promise<void> {
    if (failedProcessCodes.length === 0) {
      return;
    }

    const connectorName = bootstrapJob.name || `OA-${bootstrapJob.id.substring(0, 8)}`;
    const connector = await this.prisma.connector.findUnique({
      where: {
        tenantId_name: {
          tenantId: bootstrapJob.tenantId,
          name: connectorName,
        },
      },
      select: { id: true },
    });

    if (!connector) {
      return;
    }

    await this.prisma.$transaction(async (tx) => {
      await this.disableConnectorArtifacts(tx, connector.id, failedProcessCodes);
    });
  }

  private async disableConnectorArtifacts(
    tx: Prisma.TransactionClient,
    connectorId: string,
    processCodes: string[],
  ): Promise<void> {
    if (processCodes.length === 0) {
      return;
    }

    await tx.mCPTool.updateMany({
      where: {
        connectorId,
        flowCode: { in: processCodes },
      },
      data: { enabled: false },
    });

    await tx.processTemplate.updateMany({
      where: {
        connectorId,
        processCode: { in: processCodes },
        status: 'published',
      },
      data: {
        status: 'archived',
      },
    });

    await tx.remoteProcess.updateMany({
      where: {
        connectorId,
        remoteProcessId: { in: processCodes },
      },
      data: { status: 'disabled' },
    });

    const remainingEnabledTools = await tx.mCPTool.count({
      where: {
        connectorId,
        enabled: true,
      },
    });

    await tx.connector.update({
      where: { id: connectorId },
      data: {
        status: remainingEnabledTools > 0 ? 'active' : 'inactive',
      },
    });
  }

  private async appendReportEvidence(
    reportId: string,
    evidenceItems: Record<string, any>[],
    updates?: {
      oclLevel?: string;
      coverage?: number;
      confidence?: number;
      risk?: string;
      recommendation?: string;
    },
  ) {
    const report = await this.prisma.bootstrapReport.findUnique({
      where: { id: reportId },
      select: { evidence: true },
    });
    const existingEvidence = Array.isArray(report?.evidence) ? report.evidence : [];

    await this.prisma.bootstrapReport.update({
      where: { id: reportId },
      data: {
        ...(updates || {}),
        evidence: [...existingEvidence, ...evidenceItems] as any,
      },
    });
  }

  private async getFlowRepairSummaries(jobId: string): Promise<Record<string, FlowRepairSummary>> {
    const attempts = await this.prisma.bootstrapRepairAttempt.findMany({
      where: { bootstrapJobId: jobId },
      orderBy: [
        { flowCode: 'asc' },
        { attemptNo: 'asc' },
      ],
    });

    const summaries: Record<string, FlowRepairSummary> = {};
    for (const attempt of attempts) {
      const summary = summaries[attempt.flowCode] || {
        automated: true,
        attempts: 0,
        lastStatus: 'not_attempted',
        lastFailureType: null,
        lastSummary: null,
        lastConfidence: null,
        lastAttemptAt: null,
      };
      const proposedPatch = (attempt.proposedPatch as Record<string, any> | null) || {};
      summaries[attempt.flowCode] = {
        automated: true,
        attempts: summary.attempts + 1,
        lastStatus: attempt.status as FlowRepairSummary['lastStatus'],
        lastFailureType: (attempt.triggerReason as ValidationFailureType) || null,
        lastSummary: (proposedPatch.summary as string | undefined) || attempt.errorMessage || summary.lastSummary,
        lastConfidence: attempt.confidence ?? null,
        lastAttemptAt: attempt.createdAt.toISOString(),
      };
    }

    return summaries;
  }

  private getBootstrapMode(bootstrapJob: any): 'api_only' | 'page_flow_only' | 'hybrid' {
    const authConfig = (bootstrapJob.authConfig as Record<string, any> | null) || {};
    const configuredAccessMode = String(authConfig.accessMode || '').toLowerCase();
    if (configuredAccessMode === 'backend_api') return 'api_only';
    if (configuredAccessMode === 'direct_link' || configuredAccessMode === 'text_guide') return 'page_flow_only';

    const configuredMode = authConfig.bootstrapMode;
    if (configuredMode === 'page_flow_only' || configuredMode === 'hybrid' || configuredMode === 'api_only') {
      return configuredMode;
    }

    const hasApiSources = (bootstrapJob.sources || []).some((source: any) =>
      ['openapi', 'swagger', 'custom'].includes(source.sourceType),
    );
    const hasPageFlowArtifacts = this.getPageFlowDefinitionsFromArtifacts(bootstrapJob).length > 0;
    const hasPageFlowSources = hasPageFlowArtifacts || (bootstrapJob.sources || []).some((source: any) =>
      hasBootstrapPageFlowMaterialSourceType(source.sourceType)
      && this.resolveDefinitionsForSourceSelection(bootstrapJob, source).length > 0,
    );

    if (hasApiSources && hasPageFlowSources) return 'hybrid';
    if (hasPageFlowSources) return 'page_flow_only';
    return 'api_only';
  }

  private isPageFlowOnlyBootstrap(bootstrapJob: any): boolean {
    return this.getBootstrapMode(bootstrapJob) === 'page_flow_only';
  }

  private getPageFlowDefinitions(
    bootstrapJob: any,
    runtimeContractOverride?: BootstrapRuntimeContract | null,
  ): PageFlowDefinition[] {
    if (this.getBootstrapMode(bootstrapJob) === 'api_only') {
      return [];
    }

    const artifactDefinitions = this.getPageFlowDefinitionsFromArtifacts(bootstrapJob);
    if (artifactDefinitions.length > 0) {
      return this.mergeDefinitionsWithBootstrapArtifacts(
        bootstrapJob,
        artifactDefinitions,
        runtimeContractOverride || this.getBootstrapRuntimeContractFromArtifacts(bootstrapJob),
      );
    }

    const candidateSources = this.getPreferredPageFlowDefinitionSources(bootstrapJob);
    const definitions: PageFlowDefinition[] = [];

    for (const source of candidateSources) {
      if (!source.sourceContent) {
        continue;
      }

      const parsed = parsePageFlowDefinitions(source.sourceContent);
      const compiled = source.sourceType === 'page_source_structured' || source.sourceType === 'page_source_raw'
        ? this.structuredGuideTools.compileToFlowDefinitions({
            content: source.sourceContent,
            connectorBaseUrl: bootstrapJob.oaUrl || null,
            defaultAccessMode: String(((bootstrapJob.authConfig as Record<string, any> | null) || {}).accessMode || '').toLowerCase() === 'direct_link'
              ? 'direct_link'
              : 'text_guide',
            platformConfig: (source.metadata as Record<string, any> | null) || undefined,
          })
        : [];
      definitions.push(
        ...normalizeDefinitionsForBootstrapSourceContext({
          definitions: compiled.length > 0 ? compiled : parsed,
          source,
          oaUrl: bootstrapJob?.oaUrl || null,
          accessMode: String(((bootstrapJob?.authConfig as Record<string, any> | null) || {}).accessMode || '').trim().toLowerCase() || null,
        }),
      );
    }

    return this.mergeDefinitionsWithBootstrapArtifacts(
      bootstrapJob,
      definitions,
      runtimeContractOverride || this.getBootstrapRuntimeContractFromArtifacts(bootstrapJob),
    );
  }

  private getBootstrapFlowModelsFromArtifacts(bootstrapJob: any): BootstrapFlowModelArtifact[] {
    const artifacts = Array.isArray(bootstrapJob?.artifacts) ? bootstrapJob.artifacts as BootstrapArtifactRecord[] : [];
    const flowModelArtifacts = artifacts
      .filter((artifact) =>
        artifact?.artifactType === 'flow_model_ir'
        && typeof artifact?.artifactKey === 'string'
        && artifact.artifactKey.startsWith('flow_model_ir:')
        && artifact.status !== 'archived',
      )
      .sort((left, right) => {
        if (left.roundNo !== right.roundNo) {
          return right.roundNo - left.roundNo;
        }
        return new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime();
      });

    if (flowModelArtifacts.length === 0) {
      return [];
    }

    const deduped = new Map<string, BootstrapFlowModelArtifact>();
    for (const artifact of flowModelArtifacts) {
      const content = artifact.content as Record<string, any> | null;
      if (!content || typeof content !== 'object' || Array.isArray(content)) {
        continue;
      }

      const processCode = String(content.processCode || '').trim();
      if (!processCode || deduped.has(processCode)) {
        continue;
      }

      deduped.set(processCode, content as BootstrapFlowModelArtifact);
    }

    return [...deduped.values()];
  }

  private getPageFlowDefinitionsFromArtifacts(bootstrapJob: any): PageFlowDefinition[] {
    const artifacts = Array.isArray(bootstrapJob?.artifacts) ? bootstrapJob.artifacts as BootstrapArtifactRecord[] : [];
    const flowDefinitionArtifacts = artifacts
      .filter((artifact) =>
        artifact?.artifactType === 'flow_definition'
        && typeof artifact?.artifactKey === 'string'
        && artifact.artifactKey.startsWith('flow_definition:')
        && artifact.status !== 'archived',
      )
      .sort((left, right) => {
        if (left.roundNo !== right.roundNo) {
          return right.roundNo - left.roundNo;
        }
        return new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime();
      });

    if (flowDefinitionArtifacts.length === 0) {
      return [];
    }

    const deduped = new Map<string, PageFlowDefinition>();
    for (const artifact of flowDefinitionArtifacts) {
      const content = artifact.content as Record<string, any>;
      const definition = content?.definition;
      if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
        continue;
      }

      const processCode = String(
        (definition as Record<string, any>).processCode
        || content.processCode
        || '',
      ).trim();
      if (!processCode || deduped.has(processCode)) {
        continue;
      }

      deduped.set(processCode, definition as PageFlowDefinition);
    }

    return this.mergeDefinitionsWithBootstrapArtifacts(
      bootstrapJob,
      [...deduped.values()],
      this.getBootstrapRuntimeContractFromArtifacts(bootstrapJob),
    );
  }

  private mergeDefinitionsWithBootstrapArtifacts(
    bootstrapJob: any,
    definitions: PageFlowDefinition[],
    runtimeContract?: BootstrapRuntimeContract | null,
  ): PageFlowDefinition[] {
    if (!Array.isArray(definitions) || definitions.length === 0) {
      return [];
    }

    const flowModelByCode = new Map(
      this.getBootstrapFlowModelsFromArtifacts(bootstrapJob)
        .map((flowModel) => [flowModel.processCode, flowModel] as const),
    );
    const semanticAuditByCode = new Map(
      this.getBootstrapSemanticAuditsFromArtifacts(bootstrapJob)
        .map((semanticAudit) => [semanticAudit.processCode, semanticAudit] as const),
    );
    const flowExecutionContractByCode = new Map(
      ((runtimeContract?.flowExecutionContracts || []) as BootstrapFlowExecutionContract[])
        .map((contract) => [contract.processCode, contract] as const),
    );

    return definitions.map((definition) => {
      const processCode = String(definition?.processCode || '').trim();
      if (!processCode) {
        return definition;
      }
      return this.mergeDefinitionWithFlowModelContractHints(
        definition,
        flowModelByCode.get(processCode),
        semanticAuditByCode.get(processCode),
        flowExecutionContractByCode.get(processCode),
      );
    });
  }

  private getBootstrapRuntimeContractFromArtifacts(bootstrapJob: any): BootstrapRuntimeContract | null {
    const artifacts = Array.isArray(bootstrapJob?.artifacts) ? bootstrapJob.artifacts as BootstrapArtifactRecord[] : [];
    const runtimeContractArtifact = artifacts
      .filter((artifact) =>
        artifact?.artifactType === 'runtime_contract'
        && typeof artifact?.artifactKey === 'string'
        && artifact.artifactKey.startsWith('runtime_contract:')
        && artifact.status !== 'archived',
      )
      .sort((left, right) => {
        if (left.roundNo !== right.roundNo) {
          return right.roundNo - left.roundNo;
        }
        return new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime();
      })[0];
    if (!runtimeContractArtifact) {
      return null;
    }
    const content = runtimeContractArtifact.content as Record<string, any> | null;
    if (!content || typeof content !== 'object' || Array.isArray(content)) {
      return null;
    }
    return content as BootstrapRuntimeContract;
  }

  private getBootstrapSemanticAuditsFromArtifacts(bootstrapJob: any): BootstrapSemanticAuditArtifact[] {
    const artifacts = Array.isArray(bootstrapJob?.artifacts) ? bootstrapJob.artifacts as BootstrapArtifactRecord[] : [];
    const semanticAuditArtifacts = artifacts
      .filter((artifact) =>
        artifact?.artifactType === 'semantic_audit'
        && typeof artifact?.artifactKey === 'string'
        && artifact.artifactKey.startsWith('semantic_audit:')
        && artifact.status !== 'archived',
      )
      .sort((left, right) => {
        if (left.roundNo !== right.roundNo) {
          return right.roundNo - left.roundNo;
        }
        return new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime();
      });

    if (semanticAuditArtifacts.length === 0) {
      return [];
    }

    const deduped = new Map<string, BootstrapSemanticAuditArtifact>();
    for (const artifact of semanticAuditArtifacts) {
      const content = artifact.content as Record<string, any> | null;
      if (!content || typeof content !== 'object' || Array.isArray(content)) {
        continue;
      }

      const processCode = String(content.processCode || '').trim();
      if (!processCode || deduped.has(processCode)) {
        continue;
      }

      deduped.set(processCode, content as unknown as BootstrapSemanticAuditArtifact);
    }

    return [...deduped.values()];
  }

  private applySemanticAuditsToBootstrapFlowModels(
    flowModels: BootstrapFlowModelArtifact[],
    semanticAudits: BootstrapSemanticAuditArtifact[],
  ): BootstrapFlowModelArtifact[] {
    if (!Array.isArray(flowModels) || flowModels.length === 0 || !Array.isArray(semanticAudits) || semanticAudits.length === 0) {
      return flowModels || [];
    }

    const auditByProcessCode = new Map(
      semanticAudits.map((semanticAudit) => [semanticAudit.processCode, semanticAudit] as const),
    );

    return flowModels.map((flowModel) => {
      const semanticAudit = auditByProcessCode.get(flowModel.processCode);
      if (!semanticAudit) {
        return flowModel;
      }
      return this.applySemanticAuditToBootstrapFlowModel(flowModel, semanticAudit);
    });
  }

  private applySemanticAuditToBootstrapFlowModel(
    flowModel: BootstrapFlowModelArtifact,
    semanticAudit: BootstrapSemanticAuditArtifact,
  ): BootstrapFlowModelArtifact {
    const noisyFieldKeys = this.resolveSemanticAuditNoiseFieldKeys(semanticAudit);
    if (noisyFieldKeys.size === 0) {
      return flowModel;
    }

    const nextFieldSemantics = (flowModel.fieldSemantics || []).map((field) => {
      const fieldKey = String(field.fieldKey || '').trim();
      if (!fieldKey || !noisyFieldKeys.has(fieldKey)) {
        return field;
      }

      return {
        ...field,
        role: 'instruction' as const,
        required: false,
        editable: false,
        expectedRuntimeLearning: [],
        sourceEvidenceRefs: Array.from(new Set([
          ...(field.sourceEvidenceRefs || []),
          'semantic_audit:noise_field',
        ])),
      };
    });
    const nextLaunchFieldKeys = (flowModel.launchContext?.launchFieldKeys || [])
      .filter((fieldKey) => !noisyFieldKeys.has(String(fieldKey || '').trim()));
    const nextUnresolvedItems = (flowModel.verificationState?.unresolvedItems || []).filter((issue) => {
      const issueFieldKey = String(issue?.fieldKey || '').trim();
      if (issueFieldKey && noisyFieldKeys.has(issueFieldKey)) {
        return false;
      }
      const issueId = String(issue?.issueId || '').trim();
      if (!issueId) {
        return true;
      }
      return ![...noisyFieldKeys].some((fieldKey) =>
        issueId === `field_contract:${fieldKey}:unverified`
        || issueId === `field:noisy:${fieldKey}`
        || issueId.includes(`:${fieldKey}:`),
      );
    });

    return this.removeSemanticAuditNoiseFromFlowModelVerificationState(
      this.modelingTools.refreshFlowModelDerivedState({
        ...flowModel,
        fieldSemantics: nextFieldSemantics,
        launchContext: {
          ...flowModel.launchContext,
          launchFieldKeys: nextLaunchFieldKeys,
        },
        verificationState: {
          ...flowModel.verificationState,
          unresolvedItems: nextUnresolvedItems,
        },
      }),
      noisyFieldKeys,
    );
  }

  private removeSemanticAuditNoiseFromFlowModelVerificationState(
    flowModel: BootstrapFlowModelArtifact,
    noisyFieldKeys: Set<string>,
  ): BootstrapFlowModelArtifact {
    if (noisyFieldKeys.size === 0) {
      return flowModel;
    }

    const unresolvedItems = (flowModel.verificationState?.unresolvedItems || []).filter((issue) => {
      const issueFieldKey = String(issue?.fieldKey || '').trim();
      if (issueFieldKey && noisyFieldKeys.has(issueFieldKey)) {
        return false;
      }
      const issueId = String(issue?.issueId || '').trim();
      if (!issueId) {
        return true;
      }
      return ![...noisyFieldKeys].some((fieldKey) =>
        issueId === `field:noisy:${fieldKey}`
        || issueId === `field_contract:${fieldKey}:unverified`
        || issueId.includes(`:${fieldKey}:`),
      );
    });
    const fieldSemantics = flowModel.fieldSemantics || [];
    const contractRelevantFields = fieldSemantics.filter((field) => this.bootstrapFlowFieldRequiresRuntimeContract(field.role));
    const semanticOnlyFieldCount = contractRelevantFields.filter((field) => field.contractStatus === 'semantic_only').length;
    const runtimeVerifiedFieldCount = contractRelevantFields.filter((field) => field.contractStatus === 'runtime_verified').length;
    const approvalCount = unresolvedItems.filter((issue) => String(issue?.issueId || '').startsWith('field:approval')).length;
    const fieldCoverageScore = this.roundBootstrapScore(Math.min(1, Math.max(0.42, 1 - (approvalCount * 0.05))));
    const semanticOnlyPenalty = contractRelevantFields.length === 0
      ? 0
      : Math.min(0.45, semanticOnlyFieldCount / contractRelevantFields.length * 0.45);
    const verificationState = flowModel.verificationState;
    const completenessScore = this.roundBootstrapScore(
      ((fieldCoverageScore - semanticOnlyPenalty) * 0.24)
      + (Number(verificationState.controlCoverageScore || 0) * 0.16)
      + (Number(verificationState.tableCoverageScore || 0) * 0.16)
      + (Number(verificationState.branchCoverageScore || 0) * 0.12)
      + (Number(verificationState.submitReliabilityScore || 0) * 0.18)
      + (Number(verificationState.businessTruthScore || 0) * 0.14),
    );
    const publishRisk = unresolvedItems.some((issue) => issue.severity === 'high') || completenessScore < 0.6
      ? 'high'
      : unresolvedItems.length > 0 || completenessScore < 0.78
        ? 'medium'
        : 'low';

    return {
      ...flowModel,
      verificationState: {
        ...verificationState,
        completenessScore,
        fieldCoverageScore,
        semanticOnlyFieldCount,
        runtimeVerifiedFieldCount,
        publishRisk,
        unresolvedItems,
      },
    };
  }

  private bootstrapFlowFieldRequiresRuntimeContract(role: unknown) {
    const normalized = String(role || '').trim();
    return normalized === 'applicant_input'
      || normalized === 'attachment'
      || normalized === 'picker'
      || normalized === 'subtable_input';
  }

  private roundBootstrapScore(value: number) {
    return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
  }

  private resolveSemanticAuditNoiseFieldKeys(semanticAudit: BootstrapSemanticAuditArtifact) {
    const noisyFieldKeys = new Set<string>();
    for (const fieldKey of semanticAudit.noiseFieldKeys || []) {
      const normalized = String(fieldKey || '').trim();
      if (normalized) {
        noisyFieldKeys.add(normalized);
      }
    }
    for (const issue of semanticAudit.unresolvedItems || []) {
      const issueId = String(issue?.issueId || '').trim();
      const issueFieldKey = String(issue?.fieldKey || '').trim();
      if (issueId.startsWith('field:noisy:')) {
        const resolvedFieldKey = issueFieldKey || issueId.slice('field:noisy:'.length).trim();
        if (resolvedFieldKey) {
          noisyFieldKeys.add(resolvedFieldKey);
        }
      }
    }
    return noisyFieldKeys;
  }

  private mergeDefinitionWithFlowModelContractHints(
    definition: PageFlowDefinition,
    flowModel?: BootstrapFlowModelArtifact,
    semanticAudit?: BootstrapSemanticAuditArtifact,
    runtimeFlowContract?: BootstrapFlowExecutionContract,
  ): PageFlowDefinition {
    if ((!flowModel && !semanticAudit && !runtimeFlowContract) || !Array.isArray(definition.fields) || definition.fields.length === 0) {
      return definition;
    }

    const fieldSemanticByKey = new Map(
      (flowModel?.fieldSemantics || [])
        .map((field) => [String(field.fieldKey || '').trim(), field] as const),
    );
    const runtimeFieldContracts = Array.isArray(runtimeFlowContract?.runtimeFieldContracts)
      ? runtimeFlowContract.runtimeFieldContracts
      : [];
    const fieldIssues = new Map<string, string[]>();
    const noisyFieldKeys = new Set<string>();
    const approvalFieldKeys = new Set<string>();
    for (const fieldKey of semanticAudit?.noiseFieldKeys || []) {
      const normalizedFieldKey = String(fieldKey || '').trim();
      if (normalizedFieldKey) {
        noisyFieldKeys.add(normalizedFieldKey);
      }
    }
    for (const issue of [
      ...(flowModel?.verificationState?.unresolvedItems || []),
      ...(semanticAudit?.unresolvedItems || []),
    ]) {
      const fieldKey = String(issue?.fieldKey || '').trim();
      if (fieldKey) {
        const current = fieldIssues.get(fieldKey) || [];
        if (issue?.message) {
          current.push(String(issue.message).trim());
        }
        fieldIssues.set(fieldKey, current);
      }

      const issueId = String(issue?.issueId || '').trim();
      if (issueId.startsWith('field:noisy:')) {
        const resolvedKey = fieldKey || issueId.slice('field:noisy:'.length).trim();
        if (resolvedKey) {
          noisyFieldKeys.add(resolvedKey);
        }
      }
      if (issueId.startsWith('field:approval:')) {
        const resolvedKey = fieldKey || issueId.slice('field:approval:'.length).trim();
        if (resolvedKey) {
          approvalFieldKeys.add(resolvedKey);
        }
      }
    }

    const nextFields = definition.fields.map((field) => {
      const fieldKey = String((field as Record<string, any>).key || '').trim();
      if (!fieldKey) {
        return field;
      }

      const semantic = fieldSemanticByKey.get(fieldKey);
      let nextField = {
        ...(field as Record<string, any>),
      } as Record<string, any>;
      const runtimeBinding = this.resolvePublishedRuntimeBinding({
        fieldKey,
        field: nextField,
        semantic,
        runtimeFieldContracts,
      }) || semantic?.runtimeBinding || null;
      const blockedReason = (fieldIssues.get(fieldKey) || []).filter(Boolean).join('；') || null;
      const isNoisyField = noisyFieldKeys.has(fieldKey) || semantic?.role === 'instruction';
      const inferredRole = isNoisyField
        ? 'instruction'
        : approvalFieldKeys.has(fieldKey)
          ? 'approval_node'
          : this.mapBootstrapRoleToPageFieldRole(semantic?.role, nextField);

      if (inferredRole) {
        nextField.role = inferredRole;
      }
      if (isNoisyField) {
        nextField.required = false;
      }
      nextField.semantic = {
        ...(nextField.semantic && typeof nextField.semantic === 'object' && !Array.isArray(nextField.semantic)
          ? nextField.semantic
          : {}),
        ...(semantic?.sourceEvidenceRefs?.length
          ? { aliases: semantic.sourceEvidenceRefs.filter(Boolean) }
          : {}),
        sourceScope: nextField.semantic?.sourceScope || 'runtime_learning',
      };

      if (semantic?.description && !nextField.description) {
        nextField.description = semantic.description;
      }
      if (semantic?.example && !nextField.example) {
        nextField.example = semantic.example;
      }
      if (semantic?.required !== undefined) {
        nextField.required = Boolean(semantic.required);
      }
      if (isNoisyField) {
        nextField.required = false;
      }
      if (semantic?.multiple !== undefined) {
        nextField.multiple = Boolean(semantic.multiple);
      }
      if (
        (!Array.isArray(nextField.options) || nextField.options.length === 0)
        && Array.isArray(semantic?.options)
        && semantic.options.length > 0
      ) {
        nextField.options = semantic.options.map((option) => ({
          label: String(option || '').trim(),
          value: String(option || '').trim(),
        })).filter((option) => option.label || option.value);
      }
      nextField.uiHints = nextField.uiHints && typeof nextField.uiHints === 'object' && !Array.isArray(nextField.uiHints)
        ? nextField.uiHints
        : {};
      if (semantic?.pickerType && !nextField.uiHints.pickerType) {
        nextField.uiHints.pickerType = semantic.pickerType;
      }
      if (semantic?.tableId && !nextField.uiHints.tableId) {
        nextField.uiHints.tableId = semantic.tableId;
      }
      if (semantic?.groupId && !nextField.uiHints.groupId) {
        nextField.uiHints.groupId = semantic.groupId;
      }
      if (semantic?.editable === false) {
        nextField.uiHints.readonly = true;
      }

      nextField = annotatePageFieldWithRuntimeContract(
        nextField as PageFieldBinding,
        runtimeBinding as any,
        {
          blockedReason,
        },
      ) as Record<string, any>;
      nextField.verification = nextField.verification && typeof nextField.verification === 'object' && !Array.isArray(nextField.verification)
        ? nextField.verification
        : {};
      if (Array.isArray(semantic?.contractEvidence) && semantic.contractEvidence.length > 0) {
        nextField.verification.evidence = Array.from(new Set([
          ...((nextField.verification.evidence || []) as string[]),
          ...semantic.contractEvidence,
        ]));
      }
      nextField.verification.status = !shouldExposePageFieldToApplicant(nextField as PageFieldBinding)
        ? 'excluded'
        : (
            semantic?.contractStatus === 'runtime_verified'
            || isRuntimeVerifiedPageField(nextField as PageFieldBinding)
          )
          ? 'runtime_verified'
          : 'semantic_only';

      return nextField as typeof field;
    });
    const excludedExecutionFieldKeys = new Set(
      nextFields
        .filter((field) => !shouldExposePageFieldToApplicant(field as PageFieldBinding))
        .map((field) => String((field as Record<string, any>).key || '').trim())
        .filter(Boolean),
    );

    const runtimeBoundActions = this.applyRuntimeBindingsToPageFlowActions(definition.actions, nextFields);
    const runtimeBoundRuntime = this.applyRuntimeBindingsToPageFlowRuntime(definition.runtime, nextFields);
    const runtimeWithLearnedQueryRuntime = this.applyLearnedQueryRuntimeToPageFlowRuntime(
      definition,
      runtimeBoundRuntime,
      flowModel,
      runtimeFlowContract,
    );

    return {
      ...definition,
      fields: nextFields,
      actions: this.filterPageFlowActionsByExcludedFields(runtimeBoundActions, excludedExecutionFieldKeys),
      runtime: this.filterPageFlowRuntimeByExcludedFields(runtimeWithLearnedQueryRuntime, excludedExecutionFieldKeys),
    };
  }

  private applyLearnedQueryRuntimeToPageFlowRuntime(
    definition: PageFlowDefinition,
    runtime: PageFlowDefinition['runtime'],
    flowModel?: BootstrapFlowModelArtifact,
    runtimeFlowContract?: BootstrapFlowExecutionContract,
  ): PageFlowDefinition['runtime'] {
    const learnedQueryRuntime = runtimeFlowContract?.learnedQueryRuntime || flowModel?.runtimeModel?.learnedQueryRuntime;
    if (
      !learnedQueryRuntime
      || learnedQueryRuntime.deliveryPath !== 'url'
      || !learnedQueryRuntime.networkStatus
      || !this.isDirectLinkDefinition(definition)
    ) {
      return runtime;
    }

    return {
      ...(runtime || {}),
      networkStatus: JSON.parse(JSON.stringify(learnedQueryRuntime.networkStatus)),
    };
  }

  private resolvePublishedRuntimeBinding(input: {
    fieldKey: string;
    field: Record<string, any>;
    semantic?: {
      fieldKey?: string;
      label?: string;
    } | null;
    runtimeFieldContracts: RuntimeFieldContract[];
  }) {
    const fieldLabel = String(input.field.label || '').trim();
    const semanticLabel = String(input.semantic?.label || '').trim();
    const semanticFieldKey = String(input.semantic?.fieldKey || '').trim();
    const identities = [
      input.fieldKey,
      semanticFieldKey,
      fieldLabel,
      semanticLabel,
    ].filter(Boolean);

    return input.runtimeFieldContracts.find((candidate) => {
      const candidateIdentities = [
        String(candidate.fieldKey || '').trim(),
        String(candidate.canonicalFieldKey || '').trim(),
        String(candidate.label || '').trim(),
        ...(Array.isArray(candidate.aliases) ? candidate.aliases.map((alias) => String(alias || '').trim()) : []),
      ].filter(Boolean);
      return identities.some((identity) =>
        candidateIdentities.some((candidateIdentity) => runtimeFieldIdentitiesMatch(identity, candidateIdentity)),
      );
    }) || null;
  }

  private applyRuntimeBindingsToPageFlowActions(
    actions: PageFlowDefinition['actions'],
    fields: PageFlowDefinition['fields'],
  ): PageFlowDefinition['actions'] {
    if (!actions || !Array.isArray(fields) || fields.length === 0) {
      return actions;
    }

    return {
      ...actions,
      ...(actions.submit ? { submit: this.applyRuntimeBindingsToPageFlowAction(actions.submit, fields) } : {}),
      ...(actions.queryStatus ? { queryStatus: this.applyRuntimeBindingsToPageFlowAction(actions.queryStatus, fields) } : {}),
    };
  }

  private applyRuntimeBindingsToPageFlowRuntime(
    runtime: PageFlowDefinition['runtime'],
    fields: PageFlowDefinition['fields'],
  ): PageFlowDefinition['runtime'] {
    if (!runtime || !Array.isArray(fields) || fields.length === 0) {
      return runtime;
    }

    return {
      ...runtime,
      ...(runtime.preflight ? { preflight: this.applyRuntimeBindingsToPageFlowAction(runtime.preflight, fields) } : {}),
    };
  }

  private applyRuntimeBindingsToPageFlowAction<T extends PageActionDefinition>(
    action: T,
    fields: PageFlowDefinition['fields'],
  ): T {
    if (!action || !Array.isArray(action.steps) || action.steps.length === 0) {
      return action;
    }

    const fieldByKey = new Map(
      (fields || [])
        .map((field) => [String((field as Record<string, any>).key || '').trim(), field as Record<string, any>] as const)
        .filter(([fieldKey]) => Boolean(fieldKey)),
    );

    return {
      ...action,
      steps: action.steps.map((step) => this.applyRuntimeBindingToPageFlowStep(step, fieldByKey)),
    };
  }

  private applyRuntimeBindingToPageFlowStep(
    step: PageStepDefinition,
    fieldByKey: Map<string, Record<string, any>>,
  ): PageStepDefinition {
    const fieldKey = String(step?.fieldKey || '').trim();
    const field = fieldKey ? fieldByKey.get(fieldKey) : undefined;
    let nextStep = field ? this.applyRuntimeBindingToDirectFieldStep(step, field) : step;

    if (
      String(nextStep?.type || '').trim().toLowerCase() === 'evaluate'
      && String((nextStep as Record<string, any>).builtin || '').trim() === 'capture_form_submit'
    ) {
      nextStep = this.applyRuntimeBindingsToCaptureStep(nextStep, fieldByKey);
    }

    return nextStep;
  }

  private applyRuntimeBindingToDirectFieldStep(
    step: PageStepDefinition,
    field: Record<string, any>,
  ): PageStepDefinition {
    const selector = this.resolveVerifiedFieldSelector(field);
    const verification = field.verification && typeof field.verification === 'object' && !Array.isArray(field.verification)
      ? field.verification as Record<string, any>
      : {};
    const runtimeContract = verification.runtimeContract && typeof verification.runtimeContract === 'object' && !Array.isArray(verification.runtimeContract)
      ? verification.runtimeContract as Record<string, any>
      : {};
    const interactionProtocol = String(runtimeContract.interactionProtocol || '').trim();
    const readbackProtocol = String(runtimeContract.readbackProtocol || '').trim();
    const interactionDigest = runtimeContract.writeContract
      && typeof runtimeContract.writeContract === 'object'
      && !Array.isArray(runtimeContract.writeContract)
      && runtimeContract.writeContract.interactionDiagnostics
      && typeof runtimeContract.writeContract.interactionDiagnostics === 'object'
      && !Array.isArray(runtimeContract.writeContract.interactionDiagnostics)
      ? runtimeContract.writeContract.interactionDiagnostics as Record<string, any>
      : runtimeContract.readbackContract
        && typeof runtimeContract.readbackContract === 'object'
        && !Array.isArray(runtimeContract.readbackContract)
        && runtimeContract.readbackContract.interactionDiagnostics
        && typeof runtimeContract.readbackContract.interactionDiagnostics === 'object'
        && !Array.isArray(runtimeContract.readbackContract.interactionDiagnostics)
        ? runtimeContract.readbackContract.interactionDiagnostics as Record<string, any>
        : null;
    const options = step.options && typeof step.options === 'object' && !Array.isArray(step.options)
      ? step.options as Record<string, any>
      : {};
    const runtimeOptions = {
      ...(((options.__runtime || {}) as Record<string, any>)),
      ...(interactionProtocol ? { interactionProtocol } : {}),
      ...(readbackProtocol ? { readbackProtocol } : {}),
      ...(interactionDigest ? { interactionDigest } : {}),
    };
    if (!selector) {
      return Object.keys(runtimeOptions).length > 0
        ? {
            ...step,
            options: {
              ...options,
              __runtime: runtimeOptions,
            },
          }
        : step;
    }

    return {
      ...step,
      selector,
      target: {
        kind: 'selector',
        value: selector,
        label: String(step.target?.label || step.target?.value || field.label || field.key || '').trim() || undefined,
      },
      ...(Object.keys(runtimeOptions).length > 0
        ? {
            options: {
              ...options,
              __runtime: runtimeOptions,
            },
          }
        : {}),
    };
  }

  private applyRuntimeBindingsToCaptureStep(
    step: PageStepDefinition,
    fieldByKey: Map<string, Record<string, any>>,
  ): PageStepDefinition {
    const options = step.options && typeof step.options === 'object' && !Array.isArray(step.options)
      ? step.options as Record<string, any>
      : {};

    return {
      ...step,
      options: {
        ...options,
        ...(Array.isArray(options.fieldMappings)
          ? { fieldMappings: options.fieldMappings.map((mapping) => this.applyRuntimeBindingToCaptureMapping(mapping, fieldByKey)) }
          : {}),
        ...(Array.isArray(options.fileMappings)
          ? { fileMappings: options.fileMappings.map((mapping) => this.applyRuntimeBindingToCaptureMapping(mapping, fieldByKey)) }
          : {}),
      },
    };
  }

  private applyRuntimeBindingToCaptureMapping(
    mapping: any,
    fieldByKey: Map<string, Record<string, any>>,
  ) {
    const fieldKey = String(mapping?.fieldKey || '').trim();
    const field = fieldKey ? fieldByKey.get(fieldKey) : undefined;
    const selector = field ? this.resolveVerifiedFieldSelector(field) : '';
    if (!selector || !field) {
      return mapping;
    }

    const target = mapping?.target && typeof mapping.target === 'object' && !Array.isArray(mapping.target)
      ? mapping.target
      : {};
    return {
      ...mapping,
      target: {
        ...target,
        selector,
        label: String(target.label || field.label || field.key || fieldKey).trim() || undefined,
      },
    };
  }

  private resolveVerifiedFieldSelector(field: Record<string, any> | undefined) {
    if (!field) {
      return '';
    }
    const verification = field.verification && typeof field.verification === 'object' && !Array.isArray(field.verification)
      ? field.verification as Record<string, any>
      : {};
    const runtimeContract = verification.runtimeContract && typeof verification.runtimeContract === 'object' && !Array.isArray(verification.runtimeContract)
      ? verification.runtimeContract as Record<string, any>
      : {};
    const selector = String(field.selector || runtimeContract.selector || '').trim();
    const evidence = Array.isArray(verification.evidence)
      ? verification.evidence.map((item) => String(item || '').trim())
      : [];
    const contractEvidence = Array.isArray(runtimeContract.evidence)
      ? runtimeContract.evidence.map((item) => String(item || '').trim())
      : [];
    const hasDomEvidence = evidence.includes('dom_binding') || contractEvidence.includes('dom_binding');
    return selector && hasDomEvidence ? selector : '';
  }

  private filterPageFlowActionsByExcludedFields(
    actions: PageFlowDefinition['actions'],
    excludedFieldKeys: Set<string>,
  ): PageFlowDefinition['actions'] {
    if (!actions || excludedFieldKeys.size === 0) {
      return actions;
    }

    return {
      ...actions,
      ...(actions.submit
        ? { submit: this.filterPageFlowActionByExcludedFields(actions.submit, excludedFieldKeys) }
        : {}),
      ...(actions.queryStatus
        ? { queryStatus: this.filterPageFlowActionByExcludedFields(actions.queryStatus, excludedFieldKeys) }
        : {}),
    };
  }

  private filterPageFlowRuntimeByExcludedFields(
    runtime: PageFlowDefinition['runtime'],
    excludedFieldKeys: Set<string>,
  ): PageFlowDefinition['runtime'] {
    if (!runtime || excludedFieldKeys.size === 0) {
      return runtime;
    }

    return {
      ...runtime,
      ...(runtime.preflight
        ? { preflight: this.filterPageFlowActionByExcludedFields(runtime.preflight, excludedFieldKeys) }
        : {}),
    };
  }

  private filterPageFlowActionByExcludedFields<T extends { steps?: any[] }>(
    action: T,
    excludedFieldKeys: Set<string>,
  ): T {
    if (!action || !Array.isArray(action.steps) || action.steps.length === 0 || excludedFieldKeys.size === 0) {
      return action;
    }

    const steps = action.steps
      .filter((step) => {
        const fieldKey = String(step?.fieldKey || '').trim();
        return !fieldKey || !excludedFieldKeys.has(fieldKey);
      })
      .map((step) => this.filterPageFlowStepByExcludedFields(step, excludedFieldKeys));

    return {
      ...action,
      steps,
    };
  }

  private filterPageFlowStepByExcludedFields<T extends Record<string, any>>(
    step: T,
    excludedFieldKeys: Set<string>,
  ): T {
    if (!step || typeof step !== 'object' || Array.isArray(step) || excludedFieldKeys.size === 0) {
      return step;
    }

    const options = step.options && typeof step.options === 'object' && !Array.isArray(step.options)
      ? step.options as Record<string, any>
      : null;
    if (!options) {
      return step;
    }

    const nextOptions = { ...options };
    let changed = false;
    for (const mappingKey of ['fieldMappings', 'fileMappings']) {
      const mappings = Array.isArray(nextOptions[mappingKey]) ? nextOptions[mappingKey] : null;
      if (!mappings) {
        continue;
      }
      const filteredMappings = mappings.filter((mapping) => {
        const fieldKey = String(mapping?.fieldKey || mapping?.source || '').trim();
        return !fieldKey || !excludedFieldKeys.has(fieldKey);
      });
      if (filteredMappings.length !== mappings.length) {
        nextOptions[mappingKey] = filteredMappings;
        changed = true;
      }
    }

    if (!changed) {
      return step;
    }

    return {
      ...step,
      options: nextOptions,
    };
  }

  private mapBootstrapRoleToPageFieldRole(
    role: unknown,
    field?: Record<string, any> | null,
  ): PageFieldBinding['role'] | undefined {
    const normalizedRole = normalizePageFieldRole(role);
    if (normalizedRole) {
      return normalizedRole;
    }

    const rawRole = String(role || '').trim().toLowerCase();
    if (rawRole === 'approval_input') {
      return 'approval_node';
    }
    if (rawRole === 'approval_node') {
      return 'approval_node';
    }
    if (rawRole === 'feedback_only') {
      return 'runtime_feedback';
    }
    if (rawRole === 'runtime_feedback') {
      return 'runtime_feedback';
    }
    if (rawRole === 'readonly') {
      return 'readonly';
    }
    if (rawRole === 'system_derived') {
      return 'system_derived';
    }
    if (rawRole === 'instruction') {
      return 'instruction';
    }
    if (rawRole === 'attachment') {
      return 'attachment';
    }
    if (rawRole === 'picker') {
      return 'picker';
    }
    if (rawRole === 'subtable_input') {
      return 'subtable_input';
    }
    if (rawRole === 'user_input') {
      return String(field?.type || '').trim().toLowerCase() === 'file'
        ? 'attachment'
        : 'applicant_input';
    }
    if (rawRole === 'applicant_input') {
      return 'applicant_input';
    }
    if (!role && String(field?.type || '').trim().toLowerCase() === 'file') {
      return 'attachment';
    }
    return undefined;
  }

  private async loadBootstrapJob(jobId: string) {
    try {
      return await this.prisma.bootstrapJob.findUnique({
        where: { id: jobId },
        include: { sources: true, artifacts: true },
      });
    } catch (error) {
      if (!this.isMissingBootstrapArtifactsTableError(error)) {
        throw error;
      }

      if (!this.missingBootstrapArtifactsTableLogged) {
        this.missingBootstrapArtifactsTableLogged = true;
        this.logger.warn('bootstrap_artifacts table is missing; bootstrap jobs will run without artifact persistence');
      }

      const job = await this.prisma.bootstrapJob.findUnique({
        where: { id: jobId },
        include: { sources: true },
      });
      if (!job) {
        return job;
      }
      return {
        ...job,
        artifacts: [],
      };
    }
  }

  private isMissingBootstrapArtifactsTableError(error: unknown) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
      return false;
    }

    return error.code === 'P2021'
      && String((error.meta as Record<string, any> | undefined)?.table || '').includes('bootstrap_artifacts');
  }

  private getPreferredPageFlowDefinitionSources(bootstrapJob: any): Array<{
    sourceType: string;
    sourceContent?: string;
    metadata?: unknown;
  }> {
    const sources = Array.isArray(bootstrapJob.sources) ? bootstrapJob.sources : [];
    const candidates: Array<{
      source: {
        sourceType: string;
        sourceContent?: string;
        metadata?: unknown;
      };
      definitions: PageFlowDefinition[];
    }> = sources
      .filter((source: any) => typeof source?.sourceContent === 'string' && source.sourceContent.trim())
      .map((source: any) => ({
        source,
        definitions: this.resolveDefinitionsForSourceSelection(bootstrapJob, source),
      }))
      .filter((item: {
        source: {
          sourceType: string;
          sourceContent?: string;
          metadata?: unknown;
        };
        definitions: PageFlowDefinition[];
      }) => item.definitions.length > 0);

    if (candidates.length === 0) {
      return [];
    }

    const bestScore = Math.max(...candidates.map((item) => this.scorePageFlowSourceCandidate(item.source, item.definitions)));
    return candidates
      .filter((item) => this.scorePageFlowSourceCandidate(item.source, item.definitions) === bestScore)
      .map((item) => item.source);
  }

  private resolveDefinitionsForSourceSelection(bootstrapJob: any, source: any): PageFlowDefinition[] {
    if (!source?.sourceContent || typeof source.sourceContent !== 'string') {
      return [];
    }

    const compiled = source.sourceType === 'page_source_structured' || source.sourceType === 'page_source_raw'
      ? this.structuredGuideTools.compileToFlowDefinitions({
          content: source.sourceContent,
          connectorBaseUrl: bootstrapJob.oaUrl || null,
          defaultAccessMode: String(((bootstrapJob.authConfig as Record<string, any> | null) || {}).accessMode || '').toLowerCase() === 'direct_link'
            ? 'direct_link'
            : 'text_guide',
          platformConfig: (source.metadata as Record<string, any> | null) || undefined,
        })
      : [];

    return normalizeDefinitionsForBootstrapSourceContext({
      definitions: compiled.length > 0 ? compiled : parsePageFlowDefinitions(source.sourceContent),
      source,
      oaUrl: bootstrapJob?.oaUrl || null,
      accessMode: String(((bootstrapJob?.authConfig as Record<string, any> | null) || {}).accessMode || '').trim().toLowerCase() || null,
    });
  }

  private scorePageFlowSourceCandidate(
    source: { sourceType?: string },
    definitions: PageFlowDefinition[],
  ) {
    return scoreBootstrapPageFlowSourceCandidate(source, definitions, {
      hasDirectLinkSubmitCapability: (definition) => this.hasDirectLinkSubmitCapability(definition),
      hasDirectLinkStatusCapability: (definition) => this.hasDirectLinkStatusCapability(definition),
    });
  }

  private async runInlineRuntimeProbeValidation(
    bootstrapJob: any,
    process: BusinessProcess,
    definition: PageFlowDefinition,
  ) {
    const pageFlowDefinitions = this.getPageFlowDefinitions(bootstrapJob);
    const authConfig = this.buildBootstrapRuntimeProbeAuthConfig({
      bootstrapJob,
      pageFlowDefinitions,
      resolvedBaseUrl: this.resolveBaseUrl(bootstrapJob),
    });
    const runtimeManifest = buildProcessRuntimeManifest({
      submitPaths: this.resolveInlineProbeSubmitPaths(definition),
      queryStatusPaths: this.resolveInlineProbeQueryPaths(definition),
      definition,
      endpoints: [],
    });
    const payload = {
      tenantId: bootstrapJob.tenantId,
      userId: bootstrapJob.createdByUserId || undefined,
      connectorId: bootstrapJob.connectorId || undefined,
      connectorSeed: bootstrapJob.connectorId
        ? undefined
        : {
            name: bootstrapJob.name || process.processName,
            identityScope: bootstrapJob.identityScope || 'both',
            baseUrl: String(bootstrapJob.oaUrl || this.resolveBaseUrl(bootstrapJob) || '').trim(),
            authType: String((authConfig as Record<string, any> | null)?.authType || 'cookie').trim(),
            authConfig,
          },
      processCode: process.processCode,
      processName: process.processName,
      uiHints: {
        runtimeManifest,
        executionModes: toExecutionModesFromRuntimeManifest(runtimeManifest),
        pageFlowDefinition: definition,
        source: 'bootstrap_inline_probe',
      },
      accessMode: 'page_flow',
    };
    const baseUrl = this.resolveInternalBootstrapValidationBaseUrl();
    try {
      const response = await axios.post(
        `${baseUrl}/api/v1/bootstrap/internal/runtime-validate`,
        payload,
        {
          timeout: 300000,
        },
      );
      return response.data as Record<string, any>;
    } catch (error: any) {
      const responseData = error?.response?.data;
      if (responseData && typeof responseData === 'object' && !Array.isArray(responseData)) {
        const normalized = responseData as Record<string, any>;
        const reason = String(normalized.reason || normalized.message || '').trim();
        if (reason) {
          return {
            ...normalized,
            status: String(normalized.status || 'failed').trim() || 'failed',
            overall: String(normalized.overall || 'failed').trim() || 'failed',
            reason,
            failureType: this.normalizeValidationFailureType(normalized.failureType) || 'unknown',
          };
        }
      }
      const reason = String(error?.message || 'unknown error').trim();
      const failureType = this.mapRuntimeProbeFailureType({
        status: 'failed',
        reason,
      }) || 'unknown';
      const processEndpoints = Array.isArray(process.endpoints) && process.endpoints.length > 0
        ? process.endpoints
        : [{
            name: `${process.processName} submit`,
            category: 'submit',
            method: isDirectLinkPageFlowDefinition(definition) ? 'URL' : 'RPA',
            path: `inline://${process.processCode}/submit`,
          }];
      return {
        status: 'failed',
        overall: 'failed',
        reason: `Internal page-flow probe failed: ${reason}`,
        failureType,
        repairable: REPAIRABLE_FAILURE_TYPES.has(failureType),
        diagnostics: {
          stage: 'internal_probe_failed',
          reason,
        },
        endpointChecks: processEndpoints.map((endpoint) => ({
          endpointName: endpoint.name,
          category: endpoint.category,
          method: endpoint.method,
          path: endpoint.path,
          status: 'failed',
          checkedWith: 'system_submit_probe',
          reachable: false,
          usable: false,
          failureType,
          reason,
        })),
      };
    }
  }

  private async runInlineApiRuntimeProbeValidation(
    bootstrapJob: any,
    process: BusinessProcess,
    baseUrl: string,
  ) {
    const pageFlowDefinitions = this.getPageFlowDefinitions(bootstrapJob);
    const authConfig = this.buildBootstrapRuntimeProbeAuthConfig({
      bootstrapJob,
      pageFlowDefinitions,
      resolvedBaseUrl: this.resolveBaseUrl(bootstrapJob) || baseUrl,
    });
    const payload = {
      tenantId: bootstrapJob.tenantId,
      userId: bootstrapJob.createdByUserId || undefined,
      connectorId: bootstrapJob.connectorId || undefined,
      connectorSeed: bootstrapJob.connectorId
        ? undefined
        : {
            name: bootstrapJob.name || process.processName,
            identityScope: bootstrapJob.identityScope || 'both',
            baseUrl: this.resolveBaseUrl(bootstrapJob) || baseUrl,
            authType: String((authConfig as Record<string, any> | null)?.authType || 'cookie').trim(),
            authConfig,
            oaType: 'openapi',
          },
      processCode: process.processCode,
      processName: process.processName,
      uiHints: this.buildInlineApiRuntimeUiHints(process),
      accessMode: 'api',
    };
    const baseRuntimeUrl = this.resolveInternalBootstrapValidationBaseUrl();
    const response = await axios.post(
      `${baseRuntimeUrl}/api/v1/bootstrap/internal/runtime-validate`,
      payload,
      {
        timeout: 300000,
      },
    );
    return response.data as Record<string, any>;
  }

  private buildInlineApiRuntimeUiHints(process: BusinessProcess) {
    const submitEndpoint = process.endpoints.find((endpoint) => endpoint.category === 'submit');
    const queryEndpoint = process.endpoints.find((endpoint) =>
      endpoint.category === 'query' || endpoint.category === 'status_query',
    );
    const fields = submitEndpoint
      ? submitEndpoint.parameters.map((param) => ({
          key: String(param.name || '').trim(),
          label: this.sanitizeStructuredGuideLabel(param.description || param.name),
          type: String(param.type || 'string').trim() || 'string',
          required: Boolean(param.required),
          ...(param.defaultValue !== undefined ? { defaultValue: param.defaultValue } : {}),
          ...(Array.isArray(param.enumValues) && param.enumValues.length > 0
            ? {
                options: param.enumValues.map((value) => ({
                  label: String(value),
                  value: String(value),
                })),
              }
            : {}),
          ...(param.description ? { description: param.description } : {}),
          ...(param.format ? { uiHints: { format: param.format } } : {}),
        })).filter((field) => field.key)
      : [];

    const sampleData = submitEndpoint
      ? Object.fromEntries(
          submitEndpoint.parameters
            .map((param) => [String(param.name || '').trim(), this.getTestValue(param)] as const)
            .filter(([key, value]) => key && value !== undefined),
        )
      : {};

    const manualApiTools = process.endpoints
      .filter((endpoint) => endpoint.method.toUpperCase() !== 'RPA')
      .map((endpoint) => ({
        toolName: this.generateToolName(process.processCode, endpoint),
        toolDescription: `${process.processName} - ${endpoint.description || endpoint.name}`,
        apiEndpoint: endpoint.path,
        httpMethod: endpoint.method,
        headers: {},
        bodyTemplate: endpoint.bodyTemplate ?? this.buildInlineApiBodyTemplate(endpoint),
        paramMapping: Object.fromEntries(
          (endpoint.parameters || []).map((param) => [param.name, param.name]),
        ),
        responseMapping: endpoint.responseMapping || {
          success: 'success',
          data: 'data',
          message: 'message',
        },
        category: endpoint.category === 'status_query' ? 'query' : endpoint.category,
        flowCode: process.processCode,
      }));

    const definition = {
      processCode: process.processCode,
      processName: process.processName,
      category: process.category,
      description: process.description,
      fields,
      metadata: {
        manualApi: {
          tools: manualApiTools,
        },
        textTemplate: {
          sampleData,
        },
      },
    };
    const runtimeManifest = buildProcessRuntimeManifest({
      submitPaths: submitEndpoint ? ['api'] : [],
      queryStatusPaths: queryEndpoint ? ['api'] : [],
      definition,
      endpoints: process.endpoints.map((endpoint) => ({
        path: endpoint.path,
        method: endpoint.method,
        category: endpoint.category === 'status_query' ? 'query' : endpoint.category,
      })),
    });

    return {
      runtimeManifest,
      executionModes: toExecutionModesFromRuntimeManifest(runtimeManifest),
      pageFlowDefinition: definition,
      endpoints: process.endpoints.map((endpoint) => ({
        path: endpoint.path,
        method: endpoint.method,
        category: endpoint.category,
      })),
      source: 'bootstrap_inline_api_probe',
    };
  }

  private buildInlineApiBodyTemplate(endpoint: Endpoint) {
    const method = String(endpoint.method || '').trim().toUpperCase();
    if (!['POST', 'PUT', 'PATCH'].includes(method)) {
      return null;
    }
    const bodyKeys = (endpoint.parameters || [])
      .filter((param) => param.in === 'body')
      .map((param) => String(param.name || '').trim())
      .filter(Boolean);
    if (bodyKeys.length === 0) {
      return null;
    }
    return Object.fromEntries(bodyKeys.map((key) => [key, `{{${key}}}`]));
  }

  private resolveInternalBootstrapValidationBaseUrl() {
    const configured = [
      process.env.INTERNAL_API_BASE_URL,
      process.env.PUBLIC_API_BASE_URL,
      process.env.API_BASE_URL,
    ]
      .map((value) => String(value || '').trim().replace(/\/+$/, ''))
      .find(Boolean);
    if (configured) {
      return configured;
    }
    const port = String(process.env.API_PORT || '3001').trim() || '3001';
    return `http://127.0.0.1:${port}`;
  }

  private resolveInlineProbeSubmitPaths(definition: PageFlowDefinition) {
    if (this.isDirectLinkDefinition(definition)) {
      return this.hasDirectLinkSubmitCapability(definition) ? ['url'] : [];
    }
    return definition.actions?.submit ? ['vision'] : [];
  }

  private resolveInlineProbeQueryPaths(definition: PageFlowDefinition) {
    if (this.isDirectLinkDefinition(definition)) {
      return this.hasDirectLinkStatusCapability(definition) ? ['url'] : [];
    }
    return definition.actions?.queryStatus ? ['vision'] : [];
  }

  private buildProcessesFromPageFlowDefinitions(definitions: PageFlowDefinition[]): BusinessProcess[] {
    return definitions.map((definition) => {
      const endpoints: Endpoint[] = [];
      const fields = definition.fields || [];
      const isDirectLink = this.isDirectLinkDefinition(definition);
      const hasNetworkSubmit = isDirectLink && this.hasDirectLinkSubmitCapability(definition);
      const hasNetworkStatus = isDirectLink && this.hasDirectLinkStatusCapability(definition);
      const hasRpaSubmit = !isDirectLink && Boolean(definition.actions?.submit);
      const hasRpaStatus = !isDirectLink && Boolean(definition.actions?.queryStatus);

      if (hasRpaSubmit || hasNetworkSubmit) {
        endpoints.push({
          name: `${definition.processName} submit`,
          method: hasNetworkSubmit ? 'URL' : 'RPA',
          path: hasNetworkSubmit
            ? `url://${definition.processCode}/submit`
            : `rpa://${definition.processCode}/submit`,
          description: definition.description || `${definition.processName} submit flow`,
          category: 'submit',
          parameters: fields.map((field: NonNullable<PageFlowDefinition['fields']>[number]) => ({
            name: field.key,
            type: field.type || 'string',
            required: !!field.required,
            description: field.label || field.key,
            in: 'body',
            defaultValue: field.defaultValue,
          })),
          responseMapping: {
            success: 'success',
            data: 'data',
            id: 'submissionId',
            message: 'message',
          },
          bodyTemplate: {
            kind: hasNetworkSubmit ? 'url_submit' : 'rpa_submit',
            processCode: definition.processCode,
          },
        });
      }

      if (hasRpaStatus || hasNetworkStatus) {
        endpoints.push({
          name: `${definition.processName} status query`,
          method: hasNetworkStatus ? 'URL' : 'RPA',
          path: hasNetworkStatus
            ? `url://${definition.processCode}/status`
            : `rpa://${definition.processCode}/status`,
          description: `${definition.processName} status query flow`,
          category: 'status_query',
          parameters: [{
            name: 'submissionId',
            type: 'string',
            required: true,
            description: 'OA submission identifier',
            in: 'body',
          }],
          responseMapping: {
            success: 'success',
            data: 'data',
            status: 'status',
            message: 'message',
          },
          bodyTemplate: {
            kind: hasNetworkStatus ? 'url_status_query' : 'rpa_status_query',
            processCode: definition.processCode,
          },
        });
      }

      return {
        processName: definition.processName,
        processCode: definition.processCode,
        category: definition.category || (isDirectLink ? 'direct_link' : 'rpa'),
        description: definition.description || `${definition.processName} ${isDirectLink ? 'URL flow' : 'Text-guide flow'}`,
        endpoints,
      };
    });
  }

  private isDirectLinkDefinition(definition?: PageFlowDefinition | null): boolean {
    return isDirectLinkPageFlowDefinition(definition);
  }

  private hasDirectLinkSubmitCapability(definition?: PageFlowDefinition | null) {
    if (!this.isDirectLinkDefinition(definition)) {
      return false;
    }

    const runtime = ((definition?.runtime as Record<string, any> | undefined) || {});
    return this.hasNetworkRequest(runtime.networkSubmit) || this.hasCaptureFormSubmitStep(runtime);
  }

  private hasDirectLinkStatusCapability(definition?: PageFlowDefinition | null) {
    if (!this.isDirectLinkDefinition(definition)) {
      return false;
    }

    const runtime = ((definition?.runtime as Record<string, any> | undefined) || {});
    return this.hasNetworkRequest(runtime.networkStatus);
  }

  private hasCaptureFormSubmitStep(runtime?: Record<string, any> | null) {
    const steps = Array.isArray(runtime?.preflight?.steps)
      ? runtime.preflight.steps
      : [];

    return steps.some((step: any) =>
      step
      && typeof step === 'object'
      && (step as Record<string, any>).type === 'evaluate'
      && (step as Record<string, any>).builtin === 'capture_form_submit',
    );
  }

  private buildDefaultDirectLinkNetworkSubmit(runtime?: Record<string, any> | null) {
    const steps = Array.isArray(runtime?.preflight?.steps)
      ? runtime.preflight.steps
      : [];
    const captureStep = steps.find((step: any) =>
      step
      && typeof step === 'object'
      && (step as Record<string, any>).type === 'evaluate'
      && (step as Record<string, any>).builtin === 'capture_form_submit',
    ) as Record<string, any> | undefined;

    if (!captureStep) {
      return null;
    }

    const output = (captureStep.options && typeof captureStep.options === 'object'
      ? captureStep.options.output
      : null) as Record<string, any> | null;
    const captureKey = String(output?.captureKey || 'submitCapture').trim() || 'submitCapture';
    const fieldsKey = String(output?.fieldsKey || 'submitFields').trim() || 'submitFields';
    const bodyModeKey = String(output?.bodyModeKey || 'submitBodyMode').trim() || 'submitBodyMode';
    const originKey = String(output?.originKey || 'submitOrigin').trim() || 'submitOrigin';

    return {
      url: `{{preflight.${captureKey}.action}}`,
      method: `{{preflight.${captureKey}.method}}`,
      bodyMode: `{{preflight.${bodyModeKey}}}`,
      successMode: 'http2xx',
      completionKind: 'draft',
      headers: {
        Origin: `{{preflight.${originKey}}}`,
        Referer: '{{jumpUrl}}',
      },
      body: {
        source: `preflight.${fieldsKey}`,
      },
    };
  }

  private inferBootstrapExecutionAuthConfig(input: {
    bootstrapJob: any;
    pageFlowDefinitions: PageFlowDefinition[];
    resolvedBaseUrl: string;
  }) {
    const baseAuthConfig = this.asPlainObject(input.bootstrapJob?.authConfig);
    const directLinkDefinitions = input.pageFlowDefinitions.filter((definition) => this.isDirectLinkDefinition(definition));

    if (directLinkDefinitions.length === 0) {
      return baseAuthConfig;
    }

    const platformConfig = this.asPlainObject(baseAuthConfig.platformConfig);
    const portalUrl = this.resolveDirectLinkPortalUrl(directLinkDefinitions, platformConfig);
    const businessBaseUrl = this.resolveDirectLinkBusinessBaseUrl(
      directLinkDefinitions,
      platformConfig,
      input.resolvedBaseUrl,
    );
    const targetBaseUrl = this.resolveDirectLinkTargetBaseUrl(
      directLinkDefinitions,
      platformConfig,
      businessBaseUrl,
    );
    const portalOrigin = this.tryNormalizeOrigin(portalUrl);
    const businessOrigin = this.tryNormalizeOrigin(targetBaseUrl || businessBaseUrl);
    const hasCrossOriginBridge = Boolean(
      portalOrigin
      && businessOrigin
      && portalOrigin !== businessOrigin,
    );

    const nextPlatformConfig: Record<string, any> = {
      ...platformConfig,
      ...(portalUrl && !platformConfig.entryUrl ? { entryUrl: portalUrl } : {}),
      ...(businessBaseUrl && !platformConfig.businessBaseUrl ? { businessBaseUrl } : {}),
      ...(targetBaseUrl && !platformConfig.targetBaseUrl ? { targetBaseUrl } : {}),
    };

    if (hasCrossOriginBridge) {
      const existingDiscovery = this.asPlainObject(nextPlatformConfig.authDiscovery);
      nextPlatformConfig.authDiscovery = {
        ...existingDiscovery,
        mode: String(existingDiscovery.mode || '').trim() || 'portal_token_bridge',
        portalUrl: String(existingDiscovery.portalUrl || '').trim() || portalUrl,
        businessBaseUrl: String(existingDiscovery.businessBaseUrl || '').trim() || businessBaseUrl,
        targetBaseUrl: String(existingDiscovery.targetBaseUrl || '').trim() || targetBaseUrl || businessBaseUrl,
        requiresPortalPageInit: existingDiscovery.requiresPortalPageInit !== false,
        requiresAuthorizationHeader: existingDiscovery.requiresAuthorizationHeader !== false,
        discoveredBy: String(existingDiscovery.discoveredBy || '').trim() || 'bootstrap_pipeline',
      };
    }

    if (!this.hasBackendLoginConfig(baseAuthConfig, nextPlatformConfig)) {
      const inferredBackendLogin = this.inferSharedOauthBackendLoginConfig(portalUrl || businessBaseUrl);
      if (inferredBackendLogin) {
        nextPlatformConfig.oaBackendLogin = inferredBackendLogin;
      }
    }

    return {
      ...baseAuthConfig,
      ...(baseAuthConfig.authType ? {} : { authType: 'cookie' }),
      platformConfig: nextPlatformConfig,
    };
  }

  private buildBootstrapRuntimeProbeAuthConfig(input: {
    bootstrapJob: any;
    pageFlowDefinitions: PageFlowDefinition[];
    resolvedBaseUrl: string;
  }) {
    return this.inferBootstrapExecutionAuthConfig(input);
  }

  private async provisionAuthPendingConnectorIfNeeded(input: {
    bootstrapJob: any;
    processes: BusinessProcess[];
    validationSummary: ValidationSummary;
  }) {
    const validationResults = Array.isArray(input.validationSummary.validationResults)
      ? input.validationSummary.validationResults
      : [];
    if (validationResults.length === 0 || input.validationSummary.passedCount > 0) {
      return null;
    }

    const allBlockedByAuth = validationResults.every((result) => this.isAuthBlockedValidationResult(result));
    if (!allBlockedByAuth) {
      return null;
    }

    if (input.bootstrapJob.connectorId) {
      return String(input.bootstrapJob.connectorId).trim() || null;
    }

    const pageFlowDefinitions = this.getPageFlowDefinitions(input.bootstrapJob);
    const baseUrl = this.resolveBaseUrl(input.bootstrapJob);
    if (!baseUrl) {
      return null;
    }

    const hasPageFlowDefinitions = pageFlowDefinitions.length > 0;
    const hasApiEndpoints = input.processes.some((process) =>
      process.endpoints.some((endpoint) => endpoint.method.toUpperCase() !== 'RPA'),
    );
    const connectorOaType = hasApiEndpoints && hasPageFlowDefinitions
      ? 'hybrid'
      : hasPageFlowDefinitions
        ? 'form-page'
        : 'openapi';
    const authConfig = this.inferBootstrapExecutionAuthConfig({
      bootstrapJob: input.bootstrapJob,
      pageFlowDefinitions,
      resolvedBaseUrl: baseUrl,
    });
    const authType = authConfig.authType || (hasPageFlowDefinitions ? 'cookie' : 'apikey');
    const { publicConfig, secretFields } = this.splitAuthConfig(authConfig);
    const connectorName = String(input.bootstrapJob.name || `OA-${input.bootstrapJob.id.substring(0, 8)}`).trim();

    return this.prisma.$transaction(async (tx) => {
      const connector = await tx.connector.upsert({
        where: {
          tenantId_name: {
            tenantId: input.bootstrapJob.tenantId,
            name: connectorName,
          },
        },
        create: {
          tenantId: input.bootstrapJob.tenantId,
          name: connectorName,
          identityScope: input.bootstrapJob.identityScope || 'both',
          oaType: connectorOaType,
          baseUrl,
          authType,
          authConfig: publicConfig,
          oclLevel: 'OCL0',
          status: 'inactive',
        },
        update: {
          identityScope: input.bootstrapJob.identityScope || 'both',
          oaType: connectorOaType,
          baseUrl,
          authType,
          authConfig: publicConfig,
          oclLevel: 'OCL0',
          status: 'inactive',
        },
        select: {
          id: true,
        },
      });

      if (secretFields) {
        await tx.connectorSecretRef.upsert({
          where: { connectorId: connector.id },
          create: {
            tenantId: input.bootstrapJob.tenantId,
            connectorId: connector.id,
            secretProvider: 'env',
            secretPath: `BOOTSTRAP_SECRET_${connector.id.replace(/-/g, '_').toUpperCase()}`,
          },
          update: {
            secretProvider: 'env',
            secretPath: `BOOTSTRAP_SECRET_${connector.id.replace(/-/g, '_').toUpperCase()}`,
          },
        });
        const envKey = `BOOTSTRAP_SECRET_${connector.id.replace(/-/g, '_').toUpperCase()}`;
        process.env[envKey] = JSON.stringify(secretFields);
      }

      return connector.id;
    });
  }

  private isAuthBlockedValidationResult(result: ProcessValidationResult) {
    if (result.overall === 'passed') {
      return false;
    }

    if (result.failureType === 'auth_failed') {
      return true;
    }

    const reason = String(result.reason || '').trim();
    return /认证|登录态|会话|cookie|token|unauthori|forbidden|401|403/i.test(reason);
  }

  private hasNetworkRequest(value: unknown) {
    return hasPageFlowNetworkRequest(value);
  }

  private sanitizeRepairedProcess(
    original: BusinessProcess,
    candidate: BusinessProcess,
    apiDoc: string | null,
  ): { accepted: boolean; process?: BusinessProcess; changedFields: string[]; reason?: string } {
    if (!candidate.endpoints || candidate.endpoints.length === 0) {
      return { accepted: false, changedFields: [], reason: 'Repaired process has no endpoints' };
    }

    const documentedPaths = this.extractDocumentPaths(apiDoc);
    const normalizedProcess: BusinessProcess = {
      processName: candidate.processName || original.processName,
      processCode: original.processCode,
      category: candidate.category || original.category,
      description: candidate.description || original.description,
      endpoints: candidate.endpoints.map((endpoint) => ({
        ...endpoint,
        method: endpoint.method.toUpperCase(),
      })),
    };

    if (!normalizedProcess.endpoints.some((endpoint) => endpoint.category === 'submit')) {
      return { accepted: false, changedFields: [], reason: 'Repaired process is missing submit endpoint' };
    }

    if (documentedPaths.size > 0) {
      const hasUnknownPath = normalizedProcess.endpoints.some((endpoint) => !documentedPaths.has(endpoint.path));
      if (hasUnknownPath) {
        return { accepted: false, changedFields: [], reason: 'Repaired process introduced undocumented endpoint path' };
      }
    }

    return {
      accepted: true,
      process: normalizedProcess,
      changedFields: this.buildProcessDiff(original, normalizedProcess),
    };
  }

  private extractDocumentPaths(apiDoc: string | null): Set<string> {
    if (!apiDoc) {
      return new Set<string>();
    }

    try {
      const raw = apiDoc.split('\n===')[0];
      const doc = JSON.parse(raw);
      return new Set<string>(Object.keys(doc.paths || {}));
    } catch {
      return new Set<string>();
    }
  }

  private buildProcessDiff(original: BusinessProcess, candidate: BusinessProcess): string[] {
    const changes = new Set<string>();
    if (original.processName !== candidate.processName) changes.add('processName');
    if (original.category !== candidate.category) changes.add('category');
    if (original.description !== candidate.description) changes.add('description');
    if (original.endpoints.length !== candidate.endpoints.length) changes.add('endpoints.length');

    const maxLen = Math.max(original.endpoints.length, candidate.endpoints.length);
    for (let index = 0; index < maxLen; index++) {
      const prev = original.endpoints[index];
      const next = candidate.endpoints[index];
      if (!prev || !next) continue;
      if (prev.path !== next.path) changes.add(`endpoints[${index}].path`);
      if (prev.method !== next.method) changes.add(`endpoints[${index}].method`);
      if (prev.category !== next.category) changes.add(`endpoints[${index}].category`);
      if (JSON.stringify(prev.parameters || []) !== JSON.stringify(next.parameters || [])) {
        changes.add(`endpoints[${index}].parameters`);
      }
      if (JSON.stringify(prev.responseMapping || {}) !== JSON.stringify(next.responseMapping || {})) {
        changes.add(`endpoints[${index}].responseMapping`);
      }
      if (JSON.stringify(prev.bodyTemplate ?? null) !== JSON.stringify(next.bodyTemplate ?? null)) {
        changes.add(`endpoints[${index}].bodyTemplate`);
      }
    }

    return Array.from(changes);
  }

  private cloneProcess(process: BusinessProcess): BusinessProcess {
    return JSON.parse(JSON.stringify(process)) as BusinessProcess;
  }

  private toFlowValidationMetadata(validation?: ProcessValidationResult) {
    if (!validation) {
      return {
        status: 'failed',
        retryable: true,
        reason: 'Validation result missing',
      };
    }

    const endpointChecks = validation.endpointChecks || [];
    const checkedEndpointChecks = endpointChecks.filter((check) => check.status !== 'skipped');
    const failedEndpointChecks = endpointChecks.filter((check) => check.status === 'failed');

    return {
      status: validation.overall,
      validationSkipped: validation.validationSkipped === true,
      checkedMode: validation.checkedMode || null,
      retryable: validation.overall !== 'passed',
      failureType: validation.failureType || null,
      repairable: validation.repairable ?? false,
      reason: validation.reason || validation.submit?.failureReason || null,
      statusCode: validation.submit?.statusCode || null,
      paramConfidence: validation.paramStructure?.confidence ?? null,
      responseStructureValid: validation.submit?.responseStructureValid ?? null,
      purposeMatch: validation.submit?.purposeMatch ?? null,
      querySuccess: validation.query?.success ?? null,
      queryStatusFound: validation.query?.statusFound ?? null,
      cancelSuccess: validation.cancel?.success ?? null,
      endpointCheckedCount: checkedEndpointChecks.length,
      endpointPassedCount: endpointChecks.filter((check) => check.status === 'passed').length,
      endpointFailedCount: failedEndpointChecks.length,
      failedEndpoints: failedEndpointChecks.slice(0, 5).map((check) => ({
        name: check.endpointName,
        method: check.method,
        path: check.path,
        category: check.category,
        failureType: check.failureType || null,
        reason: check.reason || null,
        statusCode: check.statusCode ?? null,
      })),
      error: validation.submit?.error || null,
    };
  }

  private buildRepairValidationContext(validation: ProcessValidationResult) {
    const endpointChecks = Array.isArray(validation.endpointChecks)
      ? validation.endpointChecks.map((check) => ({
          endpointName: check.endpointName,
          category: check.category,
          method: check.method,
          path: check.path,
          status: check.status,
          reachable: check.reachable,
          usable: check.usable,
          failureType: check.failureType || null,
          reason: check.reason || null,
        }))
      : [];

    return {
      processCode: validation.processCode,
      overall: validation.overall,
      failureType: validation.failureType || 'unknown',
      repairable: validation.repairable ?? false,
      reason: validation.reason || null,
      submit: validation.submit
        ? {
            success: validation.submit.success ?? null,
            submissionId: validation.submit.submissionId ?? null,
            errorMessage: validation.submit.errorMessage ?? validation.submit.error ?? null,
            statusCode: validation.submit.statusCode ?? null,
          }
        : null,
      query: validation.query
        ? {
            success: validation.query.success ?? null,
            statusFound: validation.query.statusFound ?? null,
            failureType: validation.query.failureType ?? null,
            reason: validation.query.reason ?? null,
          }
        : null,
      endpointChecks,
    };
  }

  private toProcessTemplateValidationResult(validation?: ProcessValidationResult) {
    const metadata = this.toFlowValidationMetadata(validation);
    const overall = String(metadata.status || 'failed').trim();
    const validationSkipped = metadata.validationSkipped === true;
    const status = validationSkipped
      ? 'pending'
      : overall === 'passed'
        ? 'passed'
        : overall === 'partial'
          ? 'blocked'
          : 'failed';

    return {
      status,
      validationSkipped,
      reason: metadata.reason || (status === 'passed'
        ? '初始化中心已完成流程校验，可用于后续办理。'
        : validationSkipped
          ? '初始化校验未执行：当前配置关闭了真实 runtime 校验，流程不能视为验证通过。'
          : '初始化中心校验未通过。'),
      checkedAt: new Date().toISOString(),
      checkedMode: validationSkipped
        ? 'bootstrap_validation_reserved'
        : (metadata.checkedMode || 'bootstrap_validation'),
      failureType: metadata.failureType,
      repairable: metadata.repairable,
      endpointCheckedCount: metadata.endpointCheckedCount,
      endpointPassedCount: metadata.endpointPassedCount,
      endpointFailedCount: metadata.endpointFailedCount,
      failedEndpoints: metadata.failedEndpoints,
      error: metadata.error,
    };
  }

  /**
   * 拆分 authConfig 为公开部分和敏感部分
   */
  private splitAuthConfig(authConfig: any): {
    publicConfig: Record<string, any>;
    secretFields: Record<string, any> | null;
  } {
    if (!authConfig) return { publicConfig: {}, secretFields: null };

    const sensitiveKeys = new Set([
      'password',
      'token',
      'appSecret',
      'accessToken',
      'refreshToken',
      'secret',
      'serviceToken',
      'ticketHeaderValue',
    ]);
    const publicConfig: Record<string, any> = {};
    const secretFields: Record<string, any> = {};
    let hasSecret = false;

    for (const [key, value] of Object.entries(authConfig)) {
      if (key === 'platformConfig' && value && typeof value === 'object' && !Array.isArray(value)) {
        const publicPlatformConfig: Record<string, any> = {};
        const secretPlatformConfig: Record<string, any> = {};

        for (const [nestedKey, nestedValue] of Object.entries(value as Record<string, any>)) {
          if (sensitiveKeys.has(nestedKey)) {
            secretPlatformConfig[nestedKey] = nestedValue;
            hasSecret = true;
          } else {
            publicPlatformConfig[nestedKey] = nestedValue;
          }
        }

        if (Object.keys(publicPlatformConfig).length > 0) {
          publicConfig[key] = publicPlatformConfig;
        }
        if (Object.keys(secretPlatformConfig).length > 0) {
          secretFields[key] = secretPlatformConfig;
        }
        continue;
      }

      if (sensitiveKeys.has(key)) {
        secretFields[key] = value;
        hasSecret = true;
      } else {
        publicConfig[key] = value;
      }
    }

    return {
      publicConfig,
      secretFields: hasSecret ? secretFields : null,
    };
  }

  private generateToolName(processCode: string, ep: Endpoint): string {
    const method = ep.method.toLowerCase();

    const pathParts = ep.path
      .split('/')
      .filter((p: string) => p && !p.startsWith('{'));
    const resource = pathParts.slice(-2).join('_') || 'resource';
    return `${processCode}_${method}_${resource}`
      .replace(/[^a-z0-9_]/gi, '_')
      .toLowerCase()
      .substring(0, 120);
  }

  private generateTestInput(params: any[] | undefined): Record<string, any> {
    const input: Record<string, any> = {};
    for (const param of params || []) {
      if (param.required) {
        if (param.defaultValue !== undefined) {
          input[param.name] = param.defaultValue;
        } else {
          input[param.name] = param.type === 'number' ? 1 : 'test';
        }
      }
    }
    return input;
  }

  private mapFieldType(apiType: string): string {
    const typeMap: Record<string, string> = {
      string: 'text',
      number: 'number',
      integer: 'number',
      boolean: 'checkbox',
      array: 'select',
      object: 'json',
      file: 'file',
    };
    return typeMap[apiType] || 'text';
  }

  private sanitizeStructuredGuideLabel(value: unknown): string {
    const raw = String(value || '').trim();
    if (!raw || !raw.includes('|')) {
      return raw;
    }

    const segments = raw
      .split('|')
      .map((segment) => segment.trim())
      .filter(Boolean);
    if (segments.length <= 1) {
      return raw;
    }

    const metadataPattern = /^(?:必填|选填|required|optional|说明|解释|描述|含义|用途|description|desc|示例|样例|例子|参考值|example|sample|可选值|选项|候选值|options?|上传要求|附件要求|upload|可多选|多选|多选框|只能选一个|单选|单份|checkbox|radio|是否必填|required|是否可多选|multiple|是否支持多份|支持多份|允许多份)\b/iu;
    return segments.slice(1).every((segment) => metadataPattern.test(segment))
      ? segments[0]
      : raw;
  }

  private normalizeTemplateFieldOptions(options: unknown): Array<{ label: string; value: string }> | undefined {
    if (!Array.isArray(options) || options.length === 0) {
      return undefined;
    }

    const normalized = options
      .map((option) => {
        if (typeof option === 'string') {
          const value = option.trim();
          return value ? { label: value, value } : null;
        }

        if (!option || typeof option !== 'object' || Array.isArray(option)) {
          return null;
        }

        const label = String((option as Record<string, any>).label || (option as Record<string, any>).value || '').trim();
        const value = String((option as Record<string, any>).value || (option as Record<string, any>).label || '').trim();
        return label && value ? { label, value } : null;
      })
      .filter((option): option is { label: string; value: string } => Boolean(option));

    return normalized.length > 0 ? normalized : undefined;
  }

  private normalizeBusinessProcessNames(processes: BusinessProcess[]): BusinessProcess[] {
    return processes.map((process) => ({
      ...process,
      processName: normalizeProcessName({
        processName: process.processName,
        processCode: process.processCode,
      }),
    }));
  }

  /**
   * 根据实际发现的端点类型推断 ConnectorCapability
   */
  private inferCapabilities(processes: BusinessProcess[]): {
    supportsDiscovery: boolean;
    supportsSchemaSync: boolean;
    supportsReferenceSync: boolean;
    supportsStatusPull: boolean;
    supportsCancel: boolean;
    supportsUrge: boolean;
  } {
    const allCategories = new Set<string>();
    for (const proc of processes) {
      for (const ep of proc.endpoints) {
        allCategories.add(ep.category);
      }
    }

    return {
      supportsDiscovery: processes.length > 0,
      supportsSchemaSync: allCategories.has('submit') || allCategories.has('query'),
      supportsReferenceSync: allCategories.has('reference_data'),
      supportsStatusPull: allCategories.has('status_query') || allCategories.has('query') || allCategories.has('list'),
      supportsCancel: allCategories.has('cancel'),
      supportsUrge: allCategories.has('urge'),
    };
  }

  /**
   * 从 bootstrapJob 中解析 baseUrl
   * 对 URL / direct-link 模式，连接器应指向最终业务系统，而不是登录/认证入口。
   * 优先级：明确业务地址 > 跳转/提交目标地址 > oaUrl > openApiUrl 的 origin > API 文档 servers 字段 > 入口链接 > fallback
   */
  private resolveBaseUrl(bootstrapJob: any): string {
    const authConfig = (bootstrapJob.authConfig as Record<string, any> | null) || {};
    const platformConfig = (authConfig.platformConfig as Record<string, any> | null) || {};
    const pageFlowDefinitions = this.getPageFlowDefinitions(bootstrapJob);

    const tryOrigin = (value: unknown): string | null => {
      const raw = String(value || '').trim();
      if (!raw) return null;

      try {
        return new URL(raw).origin;
      } catch {
        return null;
      }
    };

    const tryActionStepOrigin = (): string | null => {
      for (const definition of pageFlowDefinitions) {
        const submitSteps = Array.isArray(definition?.actions?.submit?.steps)
          ? definition.actions.submit.steps
          : [];
        const querySteps = Array.isArray(definition?.actions?.queryStatus?.steps)
          ? definition.actions.queryStatus.steps
          : [];

        for (const step of [...submitSteps, ...querySteps]) {
          if (String(step?.type || '').trim().toLowerCase() !== 'goto') {
            continue;
          }
          const origin = tryOrigin((step as Record<string, any>).value);
          if (origin) {
            return origin;
          }
        }
      }

      return null;
    };

    const tryRuntimeOrigin = (): string | null => {
      for (const definition of pageFlowDefinitions) {
        const runtime = (definition?.runtime as Record<string, any> | null) || {};
        const networkSubmit = (runtime.networkSubmit as Record<string, any> | null) || {};
        const networkStatus = (runtime.networkStatus as Record<string, any> | null) || {};

        const directOrigin = tryOrigin(networkSubmit.url)
          || tryOrigin(networkStatus.url);
        if (directOrigin) {
          return directOrigin;
        }
      }

      return null;
    };

    const tryPlatformOrigin = (): string | null => {
      for (const definition of pageFlowDefinitions) {
        const platform = (definition?.platform as Record<string, any> | null) || {};
        const portalSsoBridge = (platform.portalSsoBridge as Record<string, any> | null) || {};

        const origin = tryOrigin(platform.businessBaseUrl)
          || tryOrigin(platform.targetBaseUrl)
          || tryOrigin(platform.jumpUrlTemplate)
          || tryOrigin(portalSsoBridge.businessBaseUrl)
          || tryOrigin(portalSsoBridge.targetBaseUrl);
        if (origin) {
          return origin;
        }
      }

      return null;
    };

    const explicitBusinessOrigin = tryOrigin(platformConfig.businessBaseUrl)
      || tryOrigin(platformConfig.targetBaseUrl)
      || tryPlatformOrigin()
      || tryRuntimeOrigin()
      || tryActionStepOrigin()
      || tryOrigin(platformConfig.jumpUrlTemplate);
    if (explicitBusinessOrigin) {
      return explicitBusinessOrigin;
    }

    // 1. 优先使用 oaUrl
    if (bootstrapJob.oaUrl) {
      return new URL(bootstrapJob.oaUrl).origin;
    }

    // 2. 尝试从 openApiUrl 推断 origin
    if (bootstrapJob.openApiUrl) {
      try {
        return new URL(bootstrapJob.openApiUrl).origin;
      } catch { /* ignore */ }
    }

    // 3. 尝试从 API 文档的 servers 字段提取
    const docSource = (bootstrapJob.sources || []).find(
      (s: any) => s.sourceContent && ['openapi', 'swagger'].includes(s.sourceType),
    );
    if (docSource?.sourceContent) {
      try {
        const doc = JSON.parse(docSource.sourceContent);
        const serverUrl = doc.servers?.[0]?.url;
        if (serverUrl) return serverUrl.replace(/\/+$/, '');
      } catch { /* ignore */ }
    }

    if (platformConfig.entryUrl) {
      try {
        return new URL(platformConfig.entryUrl).origin;
      } catch { /* ignore */ }
    }

    return 'http://localhost';
  }

  private asPlainObject(value: unknown): Record<string, any> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }

    return { ...(value as Record<string, any>) };
  }

  private resolveDirectLinkPortalUrl(
    definitions: PageFlowDefinition[],
    platformConfig: Record<string, any>,
  ) {
    const candidates = [
      platformConfig.entryUrl,
      ...definitions.flatMap((definition) => {
        const platform = this.asPlainObject(definition.platform);
        const portalSsoBridge = this.asPlainObject(platform.portalSsoBridge);
        return [
          portalSsoBridge.portalUrl,
          platform.entryUrl,
        ];
      }),
    ];

    return this.pickAbsoluteUrl(candidates);
  }

  private resolveDirectLinkBusinessBaseUrl(
    definitions: PageFlowDefinition[],
    platformConfig: Record<string, any>,
    resolvedBaseUrl: string,
  ) {
    const platformCandidate = this.pickAbsoluteUrl([
      platformConfig.businessBaseUrl,
      platformConfig.targetBaseUrl,
      platformConfig.targetSystem,
      platformConfig.jumpUrlTemplate,
      ...definitions.flatMap((definition) => {
        const platform = this.asPlainObject(definition.platform);
        const runtime = this.asPlainObject(definition.runtime);
        const networkSubmit = this.asPlainObject(runtime.networkSubmit);
        const networkStatus = this.asPlainObject(runtime.networkStatus);
        const preflightSteps = Array.isArray(runtime.preflight?.steps)
          ? runtime.preflight.steps as Array<Record<string, any>>
          : [];

        return [
          platform.businessBaseUrl,
          platform.targetBaseUrl,
          platform.targetSystem,
          platform.jumpUrlTemplate,
          networkSubmit.url,
          networkStatus.url,
          ...preflightSteps
            .filter((step) => String(step?.type || '').trim().toLowerCase() === 'goto')
            .map((step) => step?.value),
        ];
      }),
      resolvedBaseUrl,
    ]);

    return this.tryNormalizeOrigin(platformCandidate);
  }

  private resolveDirectLinkTargetBaseUrl(
    definitions: PageFlowDefinition[],
    platformConfig: Record<string, any>,
    businessBaseUrl?: string,
  ) {
    const candidate = this.pickAbsoluteUrl([
      platformConfig.targetBaseUrl,
      platformConfig.businessBaseUrl,
      platformConfig.targetSystem,
      ...definitions.flatMap((definition) => {
        const platform = this.asPlainObject(definition.platform);
        return [
          platform.targetBaseUrl,
          platform.businessBaseUrl,
          platform.targetSystem,
          platform.jumpUrlTemplate,
        ];
      }),
      businessBaseUrl,
    ]);

    return this.tryNormalizeOrigin(candidate);
  }

  private pickAbsoluteUrl(values: unknown[]) {
    for (const value of values) {
      const raw = String(value || '').trim();
      if (/^https?:\/\//i.test(raw)) {
        return raw;
      }
    }

    return '';
  }

  private tryNormalizeOrigin(value: unknown) {
    const raw = String(value || '').trim();
    if (!raw) {
      return '';
    }

    try {
      return new URL(raw).origin;
    } catch {
      return '';
    }
  }

  private hasBackendLoginConfig(
    authConfig: Record<string, any>,
    platformConfig: Record<string, any>,
  ) {
    return [
      platformConfig.oaBackendLogin,
      platformConfig.backendLogin,
      platformConfig.whiteListLogin,
      platformConfig.whitelistLogin,
      authConfig.oaBackendLogin,
      authConfig.backendLogin,
      authConfig.whiteListLogin,
      authConfig.whitelistLogin,
    ].some((value) => value && typeof value === 'object' && !Array.isArray(value));
  }

  private inferSharedOauthBackendLoginConfig(candidatePortalUrl?: string) {
    const loginUrl = this.resolveSharedOauthLoginUrl(candidatePortalUrl);
    if (!loginUrl) {
      return null;
    }

    const accountField = String(process.env.AUTH_OAUTH2_ACCOUNT_FIELD || '').trim() || 'username';
    const cookieOrigin = this.tryNormalizeOrigin(candidatePortalUrl)
      || this.tryNormalizeOrigin(process.env.AUTH_OAUTH2_BASE_URL)
      || this.tryNormalizeOrigin(loginUrl);

    return {
      enabled: true,
      loginUrl,
      method: 'GET',
      requestMode: 'query',
      clientIdEnv: 'AUTH_OAUTH2_CLIENT_ID',
      privateKeyEnv: 'AUTH_OAUTH2_PRIVATE_KEY',
      accountField,
      cookieOrigin: cookieOrigin || undefined,
      persistBinding: false,
      refreshOnExecute: true,
      discoveredBy: 'bootstrap_pipeline',
    };
  }

  private resolveSharedOauthLoginUrl(candidatePortalUrl?: string) {
    const clientId = String(process.env.AUTH_OAUTH2_CLIENT_ID || '').trim();
    const privateKey = String(process.env.AUTH_OAUTH2_PRIVATE_KEY || '').trim();
    if (!clientId || !privateKey) {
      return '';
    }

    const explicitLoginUrl = String(process.env.AUTH_OAUTH2_LOGIN_URL || '').trim();
    if (explicitLoginUrl) {
      const explicitOrigin = this.tryNormalizeOrigin(explicitLoginUrl);
      const portalOrigin = this.tryNormalizeOrigin(candidatePortalUrl);
      if (portalOrigin && explicitOrigin && portalOrigin !== explicitOrigin) {
        return '';
      }
      return explicitLoginUrl;
    }

    const baseUrl = String(process.env.AUTH_OAUTH2_BASE_URL || '').trim();
    if (!baseUrl) {
      return '';
    }

    const providerOrigin = this.tryNormalizeOrigin(baseUrl);
    const portalOrigin = this.tryNormalizeOrigin(candidatePortalUrl);
    if (portalOrigin && providerOrigin && portalOrigin !== providerOrigin) {
      return '';
    }

    try {
      return new URL('/auth2/api/v1/login', baseUrl).toString();
    } catch {
      return '';
    }
  }

  /**
   * 根据端点覆盖度动态计算 OCL 等级
   * OCL1: 仅有查询能力
   * OCL2: 有提交+查询能力
   * OCL3: 有提交+查询+审批/撤回等完整流程能力
   */
  private computeOclLevel(processes: BusinessProcess[]): string {
    const allCategories = new Set<string>();
    for (const proc of processes) {
      for (const ep of proc.endpoints) {
        allCategories.add(ep.category);
      }
    }

    const hasSubmit = allCategories.has('submit');
    const hasQuery = allCategories.has('query') || allCategories.has('list') || allCategories.has('status_query');
    const hasLifecycle = allCategories.has('approve') || allCategories.has('cancel') || allCategories.has('urge');

    if (hasSubmit && hasQuery && hasLifecycle) return 'OCL3';
    if (hasSubmit && hasQuery) return 'OCL2';
    if (hasQuery) return 'OCL1';
    return 'OCL0';
  }

  /**
   * 根据验证结果动态计算 OCL 指标（用于 BootstrapReport）
   */
  private computeOclMetrics(processes: BusinessProcess[], totalEndpoints: number): {
    oclLevel: string;
    coverage: number;
    confidence: number;
    risk: string;
  } {
    const oclLevel = this.computeOclLevel(processes);

    // coverage: 基于端点类型覆盖度
    const allCategories = new Set<string>();
    for (const proc of processes) {
      for (const ep of proc.endpoints) {
        allCategories.add(ep.category);
      }
    }
    const coreCategories = ['submit', 'query', 'list', 'approve', 'cancel', 'status_query'];
    const coveredCore = coreCategories.filter((c) => allCategories.has(c)).length;
    const coverage = Math.round((coveredCore / coreCategories.length) * 100) / 100;

    // confidence: 基于流程数和端点数
    let confidence = 0.5;
    if (processes.length >= 1 && totalEndpoints >= 3) confidence = 0.7;
    if (processes.length >= 2 && totalEndpoints >= 6) confidence = 0.8;
    if (processes.length >= 3 && totalEndpoints >= 10) confidence = 0.9;
    if (coveredCore >= 4) confidence = Math.min(confidence + 0.05, 0.95);

    // risk: 基于 OCL 等级
    let risk = 'high';
    if (oclLevel === 'OCL2') risk = 'medium';
    if (oclLevel === 'OCL3') risk = 'low';

    return { oclLevel, coverage, confidence, risk };
  }

  private shouldSkipQueuedExecution(
    bootstrapJob: { status: string; queueJobId?: string | null },
    queueJobId?: string,
  ): { skip: boolean; reason?: string } {
    if (BOOTSTRAP_TERMINAL_STATUSES.includes(bootstrapJob.status as any)) {
      return {
        skip: true,
        reason: `job already reached terminal status ${bootstrapJob.status}`,
      };
    }

    if (queueJobId && bootstrapJob.queueJobId && queueJobId !== bootstrapJob.queueJobId) {
      return {
        skip: true,
        reason: `queue token ${queueJobId} is stale; current token is ${bootstrapJob.queueJobId}`,
      };
    }

    if (!queueJobId && bootstrapJob.queueJobId) {
      return {
        skip: true,
        reason: 'missing queue token for runtime-managed bootstrap job',
      };
    }

    return { skip: false };
  }

  private startJobHeartbeat(jobId: string): () => void {
    const timer = setInterval(() => {
      void this.touchJobHeartbeat(jobId);
    }, BOOTSTRAP_JOB_HEARTBEAT_INTERVAL_MS);
    timer.unref();

    return () => {
      clearInterval(timer);
    };
  }

  private async touchJobHeartbeat(
    jobId: string,
    extraData: Prisma.BootstrapJobUpdateInput = {},
  ) {
    try {
      await this.prisma.bootstrapJob.update({
        where: { id: jobId },
        data: {
          lastHeartbeatAt: new Date(),
          ...extraData,
        },
      });
    } catch (error: any) {
      this.logger.warn(`Failed to update heartbeat for ${jobId}: ${error.message}`);
    }
  }

  private async transitionState(
    jobId: string,
    newState: string,
    extraData: Prisma.BootstrapJobUpdateInput = {},
  ) {
    this.logger.debug(`${jobId} -> ${newState}`);
    await this.prisma.bootstrapJob.update({
      where: { id: jobId },
      data: {
        status: newState,
        currentStage: newState,
        stageStartedAt: new Date(),
        lastHeartbeatAt: new Date(),
        ...(newState === 'FAILED' || newState === 'VALIDATION_FAILED'
          ? {}
          : {
            stalledReason: null,
          }),
        ...extraData,
      },
    });
  }
}
