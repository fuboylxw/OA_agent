import { Injectable } from '@nestjs/common';
import { LLMClientFactory, sanitizeStructuredData, type BaseLLMClient, type LLMMessage } from '@uniflow/agent-kernel';
import { randomUUID } from 'crypto';
import {
  buildCanonicalRuntimeFieldContractIdentityIndex,
  buildRuntimeFieldContractsFromPreflight,
  collectExecutablePageFieldKeys,
  expandRuntimeFieldIdentityAliases,
  extractPreflightValuesFromExecutionPayload,
  getRuntimeFieldContractSemanticIdentities,
  hasPageFlowNetworkRequest,
  isHardRuntimePageField,
  isRuntimeCandidateOnlyPageField,
  isSemanticOnlyPageField,
  isDirectLinkPageFlowDefinition,
  resolveProcessRuntimeManifest,
  runtimeFieldIdentitiesMatch,
  shouldExposePageFieldToApplicant,
  type PageNetworkMappingRule,
  type PageActionDefinition,
  type PageNetworkRequestDefinition,
  type PageStepDefinition,
  type RuntimeFieldContract,
  type RuntimeFieldOptionBinding,
} from '@uniflow/shared-types';
import type {
  DeliveryStatusExecutionResult,
  DeliverySubmitExecutionResult,
} from '../delivery-runtime/delivery-agent.types';
import type { RuntimeExecutionObserver } from '../delivery-runtime/runtime-execution-observer';
import type { PageFlowFieldProbeAttempt } from '../adapter-runtime/page-flow-executor';
import { AdapterRuntimeService } from '../adapter-runtime/adapter-runtime.service';
import { PrismaService } from '../common/prisma.service';
import {
  hasConfirmedSubmitNetworkBusinessTruth,
  hasConfirmedStatusQueryBusinessTruth,
  inferSubmissionCompletionKind,
} from '../common/submission-status.util';
import { normalizeExternalSubmissionId } from '../delivery-runtime/page-flow-submit-confirmation.util';
import { DeliveryOrchestratorService } from '../delivery-runtime/delivery-orchestrator.service';
import { isStubExecutionMetadata } from '../delivery-runtime/delivery-mode.util';
import { BootstrapRuntimeFieldProbeExecutorService } from './bootstrap-runtime-field-probe-executor.service';
import { BootstrapRuntimeProberService } from './bootstrap-runtime-prober.service';
import type {
  BootstrapRuntimeFieldContractArtifact,
  BootstrapRuntimeFlowBlueprintArtifact,
  BootstrapRuntimeDynamicStatusDiscoveryInput,
  BootstrapRuntimeFieldProbeResult,
  BootstrapRuntimeFieldProbeSummary,
  BootstrapRuntimeProbeAttempt,
  BootstrapRuntimeProbeExecutionResult,
  BootstrapRuntimeStatusDiscoveryOutcome,
} from './bootstrap-runtime-prober.types';
import { BootstrapRuntimeProbeExecutionError } from './bootstrap-runtime-prober.types';

export type BootstrapRuntimeProbeStatus = 'passed' | 'blocked' | 'failed';
export type BootstrapRuntimeProbeOverall = 'passed' | 'partial' | 'failed';
export type BootstrapRuntimeProbeAccessMode = 'api' | 'url' | 'rpa' | 'page_flow';
export type BootstrapRuntimeProbeFailureType =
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

export type BootstrapRuntimeProbeEndpointCheck = {
  endpointName: string;
  category: string;
  method: string;
  path: string;
  status: 'passed' | 'failed' | 'skipped';
  checkedWith: 'system_submit_probe' | 'system_preflight';
  reachable: boolean;
  usable: boolean;
  failureType?: BootstrapRuntimeProbeFailureType;
  reason?: string | null;
};

type SubmitRequestEvidenceTarget = {
  scope: string;
  value: unknown;
};

export type BootstrapRuntimeProbeResult = {
  status: BootstrapRuntimeProbeStatus;
  overall: BootstrapRuntimeProbeOverall;
  reason: string;
  checkedMode: 'system_preflight' | 'system_submit_probe';
  checkedAt: string;
  failureType?: BootstrapRuntimeProbeFailureType;
  repairable?: boolean;
  execution?: DeliverySubmitExecutionResult;
  queryResult?: DeliveryStatusExecutionResult | null;
  runtimeFieldContracts?: RuntimeFieldContract[];
  declaredFieldCoverage?: Array<{
    fieldKey: string;
    label?: string | null;
    required: boolean;
    role?: string | null;
    controlType?: string | null;
    generated: boolean;
    filled: boolean;
    evidence?: Array<string>;
    runtimeCandidateOnly?: boolean;
  }>;
  fieldProbeResults?: BootstrapRuntimeFieldProbeResult[];
  fieldProbeSummary?: BootstrapRuntimeFieldProbeSummary;
  fieldContracts?: BootstrapRuntimeFieldContractArtifact[];
  flowBlueprint?: BootstrapRuntimeFlowBlueprintArtifact | null;
  businessRecordEvidence?: {
    hasBusinessRecord: boolean;
    recordIds: string[];
    queryConfirmed: boolean;
    submitConfirmed?: boolean;
    completionKind: 'draft' | 'submitted' | 'unknown';
  };
  probeAttempts?: BootstrapRuntimeProbeAttempt[];
  probeSummary?: {
    totalAttempts: number;
    submitAttempts: number;
    fieldProbeAttempts: number;
    statusQueryAttempts: number;
    llmAssistUsed: boolean;
    confirmedBy: 'declared_query_status' | 'dynamic_query_status' | 'field_probe' | null;
  };
  endpointChecks: BootstrapRuntimeProbeEndpointCheck[];
  diagnostics?: Record<string, any>;
};

type BootstrapRuntimeProbeDiagnosticTrace = {
  stage: string;
  stages: Array<{
    stage: string;
    at: string;
    details?: Record<string, any>;
  }>;
};

type BootstrapRuntimeProbeExecutionControl = {
  observer: RuntimeExecutionObserver;
  abort: () => void;
};

type BusinessRecordEvidence = NonNullable<BootstrapRuntimeProbeResult['businessRecordEvidence']>;

type DynamicPageFlowStatusCandidate =
  | { kind: 'network'; networkStatus: PageNetworkRequestDefinition }
  | { kind: 'browser'; queryStatusAction: PageActionDefinition };

type BootstrapResolvedValidationAuth =
  | {
      ok: true;
      authConfig: Record<string, any> | null;
    }
  | {
      ok: false;
      result: BootstrapRuntimeProbeResult;
    };

const DEFAULT_RUNTIME_PROBE_TIMEOUT_MS = 240_000;
const MAX_RUNTIME_PROBE_TIMEOUT_MS = 270_000;
const MIN_RUNTIME_PROBE_TIMEOUT_MS = 10;

@Injectable()
export class BootstrapRuntimeProbeValidationService {
  private llmClient: BaseLLMClient | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly adapterRuntimeService: AdapterRuntimeService,
    private readonly deliveryOrchestrator: DeliveryOrchestratorService,
    private readonly runtimeProber: BootstrapRuntimeProberService,
    private readonly fieldProbeExecutor: BootstrapRuntimeFieldProbeExecutorService,
  ) {}

  async validateRuntime(input: {
    tenantId: string;
    templateId?: string | null;
    connectorId?: string | null;
    connectorSeed?: {
      name?: string | null;
      identityScope?: string | null;
      baseUrl: string;
      authType?: string | null;
      authConfig?: Record<string, any> | null;
      oaType?: string | null;
    } | null;
    processCode: string;
    processName: string;
    uiHints: Record<string, any>;
    userId?: string;
    accessMode?: BootstrapRuntimeProbeAccessMode | null;
  }): Promise<BootstrapRuntimeProbeResult> {
    const checkedAt = new Date().toISOString();
    const trace = this.createProbeDiagnosticTrace('received');
    const definition = this.resolveDefinition(input.uiHints);
    if (!definition) {
      return {
        status: 'failed',
        overall: 'failed',
        reason: '系统自动校验失败：未加载到可执行的流程定义',
        checkedMode: 'system_preflight',
        checkedAt,
        failureType: 'missing_submit',
        repairable: false,
        endpointChecks: [],
        diagnostics: this.finalizeProbeDiagnosticTrace(trace, {
          reason: 'definition_not_loaded',
        }),
      };
    }

    this.appendProbeDiagnosticTrace(trace, 'definition_loaded', {
      processCode: input.processCode,
      processName: input.processName,
    });
    const accessMode = this.resolveProbeAccessMode(input.accessMode, input.uiHints, definition);
    this.appendProbeDiagnosticTrace(trace, 'access_mode_resolved', {
      accessMode,
    });
    const submitAvailable = accessMode === 'api'
      ? this.hasApiSubmitCapability(input.uiHints, definition)
      : this.hasPageFlowSubmitCapability(definition);
    const statusAvailable = accessMode === 'api'
      ? this.hasApiStatusCapability(input.uiHints, definition)
      : this.hasPageFlowStatusCapability(definition);
    const endpointChecks = this.buildBaseEndpointChecks({
      processCode: input.processCode,
      processName: input.processName,
      accessMode,
      submitAvailable,
      statusAvailable,
      uiHints: input.uiHints,
      definition,
    });

    if (!submitAvailable) {
      return {
        status: 'failed',
        overall: 'failed',
        reason: '系统自动校验失败：当前流程未定义可执行的提交链路',
        checkedMode: 'system_preflight',
        checkedAt,
        failureType: 'missing_submit',
        repairable: false,
        endpointChecks: endpointChecks.map((item) => ({
          ...item,
          status: item.category === 'submit' ? 'failed' : 'skipped',
          reachable: false,
          usable: false,
          failureType: item.category === 'submit' ? 'missing_submit' : 'missing_submit',
          reason: item.category === 'submit' ? '未检测到可执行提交链路' : '提交链路未就绪，未执行状态查询',
        })),
        diagnostics: this.finalizeProbeDiagnosticTrace(trace, {
          reason: 'submit_capability_missing',
          accessMode,
        }),
      };
    }

    try {
      const connector = await this.resolveValidationConnector(input);
      this.appendProbeDiagnosticTrace(trace, 'connector_resolved', {
        connectorId: connector.id,
        temporary: connector.temporary,
      });
      try {
        const resolvedAuth = await this.resolveValidationAuth({
          checkedAt,
          connector,
          tenantId: input.tenantId,
          userId: input.userId,
          processCode: input.processCode,
          processName: input.processName,
          accessMode,
          endpointChecks,
          definition,
        });
        if (!resolvedAuth.ok) {
          const authFailure = resolvedAuth as Extract<BootstrapResolvedValidationAuth, { ok: false }>;
          this.appendProbeDiagnosticTrace(trace, 'auth_resolution_failed', {
            reason: authFailure.result.reason,
            failureType: authFailure.result.failureType,
          });
          const authFailureResult = authFailure.result;
          return {
            ...authFailureResult,
            diagnostics: this.finalizeProbeDiagnosticTrace(trace, {
              reason: 'auth_resolution_failed',
              failureType: authFailureResult.failureType,
            }),
          };
        }

        const authReadiness = this.evaluateAuthReadiness(resolvedAuth.authConfig, definition);
        this.appendProbeDiagnosticTrace(trace, 'auth_readiness_evaluated', {
          ready: authReadiness.ready,
        });
        if (!authReadiness.ready) {
          return {
            status: 'blocked',
            overall: 'partial',
            reason: authReadiness.reason,
            checkedMode: 'system_preflight',
            checkedAt,
            failureType: 'auth_failed',
            repairable: false,
            endpointChecks: endpointChecks.map((item) => ({
              ...item,
              status: 'skipped',
              reachable: false,
              usable: false,
              failureType: 'auth_failed',
              reason: authReadiness.reason,
            })),
            diagnostics: this.finalizeProbeDiagnosticTrace(trace, {
              reason: 'auth_not_ready',
              failureType: 'auth_failed',
            }),
          };
        }

        const safeCompletionKind = this.inferSafeCompletionKind(definition);
        this.appendProbeDiagnosticTrace(trace, 'safe_completion_kind_inferred', {
          safeCompletionKind,
        });
        if (safeCompletionKind !== 'draft') {
          return {
            status: 'blocked',
            overall: 'partial',
            reason: '系统已完成接入校验，但当前流程未明确标记为草稿/保存待发安全终态，未自动发起真实提交验证。',
            checkedMode: 'system_preflight',
            checkedAt,
            failureType: 'purpose_mismatch',
            repairable: false,
            endpointChecks: endpointChecks.map((item) => ({
              ...item,
              status: 'skipped',
              reachable: item.category === 'submit',
              usable: false,
              failureType: 'purpose_mismatch',
              reason: '当前流程未明确标记为草稿/保存待发安全终态',
            })),
            diagnostics: this.finalizeProbeDiagnosticTrace(trace, {
              reason: 'unsafe_completion_kind',
              safeCompletionKind,
            }),
          };
        }

        const preparedPayload = await this.augmentAutoValidationFormDataWithLlm(
          definition,
          this.resolveAutoValidationFormData(definition),
        );
        this.appendProbeDiagnosticTrace(trace, 'auto_validation_prepared', {
          missingRequiredFields: preparedPayload.missingRequiredFields,
          declaredFieldCount: preparedPayload.declaredFieldCoverage.length,
        });
        if (preparedPayload.missingRequiredFields.length > 0) {
          return {
            status: 'blocked',
            overall: 'partial',
            reason: `系统已完成接入校验，但存在无法生成初始化试跑值的声明字段：${preparedPayload.missingRequiredFields.join('、')}`,
            checkedMode: 'system_preflight',
            checkedAt,
              failureType: 'param_error',
              repairable: true,
              declaredFieldCoverage: preparedPayload.declaredFieldCoverage,
            endpointChecks: endpointChecks.map((item) => ({
              ...item,
              status: 'skipped',
              reachable: item.category === 'submit',
              usable: false,
              failureType: 'param_error',
                reason: '声明字段缺少初始化试跑值',
              })),
            diagnostics: this.finalizeProbeDiagnosticTrace(trace, {
              reason: 'missing_required_fields',
              missingRequiredFields: preparedPayload.missingRequiredFields,
            }),
          };
        }

        if (accessMode === 'api') {
          this.appendProbeDiagnosticTrace(trace, 'api_runtime_selected');
          return await this.runWithRuntimeProbeDeadline(
            (control) => this.validateApiRuntime({
              input,
              checkedAt,
              connector,
              definition,
              endpointChecks,
              statusAvailable,
              formData: preparedPayload.formData,
              attachments: preparedPayload.attachments,
              declaredFieldCoverage: preparedPayload.declaredFieldCoverage,
              safeCompletionKind,
        trace,
        runtimeObserver: control.observer,
            }),
            {
              checkedAt,
              processCode: input.processCode,
              processName: input.processName,
              accessMode,
              definition,
              endpointChecks,
              trace,
            },
          );
        }

        this.appendProbeDiagnosticTrace(trace, 'page_flow_runtime_selected');
        return await this.runWithRuntimeProbeDeadline(
          (control) => this.validatePageFlowRuntime({
            input,
            checkedAt,
            connector,
            definition,
            endpointChecks,
            statusAvailable,
            formData: preparedPayload.formData,
            attachments: preparedPayload.attachments,
            declaredFieldCoverage: preparedPayload.declaredFieldCoverage,
            safeCompletionKind,
            trace,
            runtimeObserver: control.observer,
          }),
          {
            checkedAt,
            processCode: input.processCode,
            processName: input.processName,
            accessMode,
            definition,
            endpointChecks,
            trace,
          });
      } finally {
        if (connector.temporary) {
          await this.prisma.connector.delete({
            where: { id: connector.id },
          }).catch(() => undefined);
        }
      }
    } catch (error: any) {
      const probeAttempts = error instanceof BootstrapRuntimeProbeExecutionError
        ? error.probeAttempts
        : undefined;
      const probeSummary = this.summarizeProbeAttempts(probeAttempts, false);
      return this.buildUnexpectedProbeFailureResult({
        checkedAt,
        processCode: input.processCode,
        processName: input.processName,
        accessMode,
        definition,
        reason: error?.message || 'unknown error',
        failureType: this.mapUnexpectedProbeFailureType(error),
        diagnostics: this.finalizeProbeDiagnosticTrace(trace, {
          reason: 'unexpected_failure',
          errorMessage: error?.message || 'unknown error',
          probeSummary,
        }),
        probeAttempts,
      });
    }
  }

  private async runWithRuntimeProbeDeadline(
    action: (control: BootstrapRuntimeProbeExecutionControl) => Promise<BootstrapRuntimeProbeResult>,
    input: {
      checkedAt: string;
      processCode: string;
      processName: string;
      accessMode: 'api' | 'page_flow';
      definition: Record<string, any>;
      endpointChecks: BootstrapRuntimeProbeEndpointCheck[];
      trace: BootstrapRuntimeProbeDiagnosticTrace;
    },
  ): Promise<BootstrapRuntimeProbeResult> {
    const timeoutMs = this.resolveRuntimeProbeTimeoutMs();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abortController = new AbortController();
    const startedAtMs = Date.now();
    const deadlineAtMs = startedAtMs + timeoutMs;
    const observer: RuntimeExecutionObserver = {
      signal: abortController.signal,
      startedAtMs,
      deadlineAtMs,
      stage: (stage, details) => {
        this.appendProbeDiagnosticTrace(input.trace, stage, details);
      },
    };
    const actionPromise = action({
      observer,
      abort: () => abortController.abort(),
    });
    actionPromise.catch(() => undefined);
    const timeoutPromise = new Promise<BootstrapRuntimeProbeResult>((resolve) => {
      timer = setTimeout(() => {
        abortController.abort();
        resolve(this.buildRuntimeProbeTimeoutResult({
          ...input,
          timeoutMs,
        }));
      }, timeoutMs);
    });

    try {
      return await Promise.race([actionPromise, timeoutPromise]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  private buildRuntimeProbeTimeoutResult(input: {
    checkedAt: string;
    processCode: string;
    processName: string;
    accessMode: 'api' | 'page_flow';
    definition: Record<string, any>;
    endpointChecks: BootstrapRuntimeProbeEndpointCheck[];
    trace: BootstrapRuntimeProbeDiagnosticTrace;
    timeoutMs: number;
  }): BootstrapRuntimeProbeResult {
    const activeStage = String(input.trace.stage || '').trim() || 'runtime_probe_started';
    const activeCategory = activeStage.includes('status_query') ? 'status_query' : 'submit';
    const seconds = Math.max(1, Math.round(input.timeoutMs / 1000));
    const reason = `系统自动试跑超时：超过 ${seconds} 秒仍未完成，当前停留在 ${activeStage}`;
    const failureType = 'probe_timeout';

    return {
      status: 'failed',
      overall: 'failed',
      reason,
      checkedMode: 'system_submit_probe',
      checkedAt: input.checkedAt,
      failureType,
      repairable: true,
      endpointChecks: input.endpointChecks.map((item) => {
        const isActiveEndpoint = item.category === activeCategory
          || (activeCategory === 'status_query' && (item.category === 'query' || item.category === 'status'));
        if (isActiveEndpoint) {
          return {
            ...item,
            status: 'failed',
            checkedWith: 'system_submit_probe',
            reachable: item.reachable || activeCategory === 'status_query',
            usable: false,
            failureType,
            reason,
          };
        }
        return {
          ...item,
          status: 'skipped',
          checkedWith: 'system_submit_probe',
          reachable: false,
          usable: false,
          reason: activeCategory === 'submit'
            ? '提交试跑超时，未执行后续状态查询'
            : '状态查询试跑超时，未确认最终业务记录',
        };
      }),
      diagnostics: this.finalizeProbeDiagnosticTrace(input.trace, {
        reason: 'runtime_probe_timeout',
        failureType,
        timeoutMs: input.timeoutMs,
        timedOutStage: activeStage,
        accessMode: input.accessMode,
        processCode: input.processCode,
        processName: input.processName,
      }),
    };
  }

  private resolveRuntimeProbeTimeoutMs() {
    const rawValue = Number(process.env.BOOTSTRAP_RUNTIME_PROBE_TIMEOUT_MS);
    if (!Number.isFinite(rawValue) || rawValue <= 0) {
      return DEFAULT_RUNTIME_PROBE_TIMEOUT_MS;
    }
    return Math.max(
      MIN_RUNTIME_PROBE_TIMEOUT_MS,
      Math.min(MAX_RUNTIME_PROBE_TIMEOUT_MS, Math.floor(rawValue)),
    );
  }

  private async validateApiRuntime(input: {
    input: {
      tenantId: string;
      templateId?: string | null;
      processCode: string;
      processName: string;
      uiHints: Record<string, any>;
      userId?: string;
    };
    checkedAt: string;
    connector: {
      id: string;
    };
    definition: Record<string, any>;
    endpointChecks: BootstrapRuntimeProbeEndpointCheck[];
    statusAvailable: boolean;
    formData: Record<string, any>;
    attachments: Array<{
      filename: string;
      content: Buffer;
      mimeType?: string;
      fieldKey?: string | null;
    }>;
    declaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']>;
    safeCompletionKind: 'draft' | 'submitted';
    trace: BootstrapRuntimeProbeDiagnosticTrace;
    runtimeObserver?: RuntimeExecutionObserver;
  }): Promise<BootstrapRuntimeProbeResult> {
    this.appendProbeDiagnosticTrace(input.trace, 'api_adapter_creating');
    const requestedFlow = [{
      flowCode: input.input.processCode,
      flowName: input.input.processName,
    }];
    const adapter = await this.adapterRuntimeService.createApiAdapterForConnector(
      input.connector.id,
      requestedFlow,
      {
        tenantId: input.input.tenantId,
        userId: input.input.userId,
      },
      input.input.templateId || undefined,
    );

    if (!adapter) {
      return {
        status: 'failed',
        overall: 'failed',
        reason: '系统自动校验失败：未找到可用的 API 适配器',
        checkedMode: 'system_preflight',
        checkedAt: input.checkedAt,
        failureType: 'missing_submit',
        repairable: true,
        endpointChecks: input.endpointChecks.map((item) => ({
          ...item,
          status: item.category === 'submit' ? 'failed' : 'skipped',
          reachable: false,
          usable: false,
          failureType: 'missing_submit',
          reason: item.category === 'submit' ? '未找到可用的 API 适配器' : '提交链路未就绪，未执行状态查询',
        })),
        diagnostics: this.finalizeProbeDiagnosticTrace(input.trace, {
          reason: 'api_adapter_missing',
          failureType: 'missing_submit',
        }),
      };
    }

    try {
      const health = await adapter.healthCheck();
      this.appendProbeDiagnosticTrace(input.trace, 'api_health_checked', {
        healthy: health.healthy,
        message: health.message || null,
      });
      if (!health.healthy) {
        return {
          status: 'failed',
          overall: 'failed',
          reason: `系统自动校验失败：${health.message || '接口健康检查未通过'}`,
          checkedMode: 'system_preflight',
          checkedAt: input.checkedAt,
          failureType: 'network_unreachable',
          repairable: false,
          endpointChecks: input.endpointChecks.map((item) => ({
            ...item,
            status: item.category === 'submit' ? 'failed' : 'skipped',
            reachable: false,
            usable: false,
            failureType: 'network_unreachable',
            reason: health.message || '接口健康检查未通过',
          })),
          diagnostics: this.finalizeProbeDiagnosticTrace(input.trace, {
            reason: 'api_health_check_failed',
            failureType: 'network_unreachable',
            message: health.message || null,
          }),
        };
      }

      this.appendProbeDiagnosticTrace(input.trace, 'api_submit_started');
      const probeExecution = await this.runtimeProber.probeExecution({
        accessMode: 'api',
        templateId: input.input.templateId || undefined,
        connectorId: input.connector.id,
        processCode: input.input.processCode,
        processName: input.input.processName,
        uiHints: input.input.uiHints,
        tenantId: input.input.tenantId,
        userId: input.input.userId,
        formData: input.formData,
        attachments: input.attachments,
        queryPaths: this.getProcessRuntimeQueryPaths(input.input.uiHints, input.definition),
        statusAvailable: input.statusAvailable,
        runtimeObserver: input.runtimeObserver,
      });

      return this.buildExecutionResult({
        checkedAt: input.checkedAt,
        endpointChecks: input.endpointChecks,
        execution: probeExecution.execution,
        queryResult: probeExecution.queryResult,
        statusAvailable: probeExecution.statusAvailable,
        safeCompletionKind: input.safeCompletionKind,
        declaredFieldCoverage: input.declaredFieldCoverage,
        probeAttempts: probeExecution.probeAttempts,
        llmAssistUsed: probeExecution.llmAssistUsed,
        trace: input.trace,
        formData: input.formData,
      });
    } finally {
      await this.adapterRuntimeService.destroyAdapter(adapter).catch(() => undefined);
    }
  }

  private async validatePageFlowRuntime(input: {
    input: {
      tenantId: string;
      templateId?: string | null;
      processCode: string;
      processName: string;
      uiHints: Record<string, any>;
      userId?: string;
    };
    checkedAt: string;
    connector: {
      id: string;
    };
    definition: Record<string, any>;
    endpointChecks: BootstrapRuntimeProbeEndpointCheck[];
    statusAvailable: boolean;
    formData: Record<string, any>;
    attachments: Array<{
      filename: string;
      content: Buffer;
      mimeType?: string;
      fieldKey?: string | null;
    }>;
    declaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']>;
    safeCompletionKind: 'draft' | 'submitted';
    trace: BootstrapRuntimeProbeDiagnosticTrace;
    runtimeObserver?: RuntimeExecutionObserver;
  }): Promise<BootstrapRuntimeProbeResult> {
    this.appendProbeDiagnosticTrace(input.trace, 'page_flow_submit_started');
    const probeExecution = await this.runtimeProber.probeExecution({
      accessMode: 'page_flow',
      templateId: input.input.templateId || undefined,
      connectorId: input.connector.id,
      processCode: input.input.processCode,
      processName: input.input.processName,
      uiHints: input.input.uiHints,
      tenantId: input.input.tenantId,
      userId: input.input.userId,
      formData: input.formData,
      attachments: input.attachments,
      queryPaths: this.getProcessRuntimeQueryPaths(input.input.uiHints, input.definition),
      statusAvailable: input.statusAvailable,
      runtimeObserver: input.runtimeObserver,
      attemptDynamicStatusDiscovery: (discoveryInput) => this.attemptDynamicPageFlowStatusDiscovery({
        ...discoveryInput,
        definition: input.definition,
        trace: input.trace,
      }),
    });
    const initialResult = this.buildExecutionResult({
      checkedAt: input.checkedAt,
      endpointChecks: input.endpointChecks,
      execution: probeExecution.execution,
      queryResult: probeExecution.queryResult,
      statusAvailable: probeExecution.statusAvailable,
      safeCompletionKind: input.safeCompletionKind,
      declaredFieldCoverage: input.declaredFieldCoverage,
      probeAttempts: probeExecution.probeAttempts,
      llmAssistUsed: probeExecution.llmAssistUsed,
      trace: input.trace,
      formData: input.formData,
    });
    const refinedExecution = await this.retryFieldProbeQueueIfNeeded({
      input: {
        ...input.input,
        connectorId: input.connector.id,
      },
      formData: input.formData,
      attachments: input.attachments,
      runtimeObserver: input.runtimeObserver,
      initialResult,
      initialExecution: probeExecution,
    });
    if (!refinedExecution) {
      return initialResult;
    }

    const mergedExecution = this.mergeFieldProbeRefinedExecution({
      initialExecution: probeExecution,
      refinedExecution,
    });

    return this.buildExecutionResult({
      checkedAt: input.checkedAt,
      endpointChecks: input.endpointChecks,
      execution: mergedExecution.execution,
      queryResult: mergedExecution.queryResult,
      statusAvailable: mergedExecution.statusAvailable,
      safeCompletionKind: input.safeCompletionKind,
      declaredFieldCoverage: input.declaredFieldCoverage,
      probeAttempts: mergedExecution.probeAttempts,
      llmAssistUsed: mergedExecution.llmAssistUsed,
      trace: input.trace,
      formData: input.formData,
    });
  }

  private mergeFieldProbeRefinedExecution(input: {
    initialExecution: BootstrapRuntimeProbeExecutionResult;
    refinedExecution: {
      execution: DeliverySubmitExecutionResult;
      queryResult: DeliveryStatusExecutionResult | null;
      statusAvailable: boolean;
      probeAttempts: BootstrapRuntimeProbeAttempt[];
      llmAssistUsed: boolean;
    };
  }): {
    execution: DeliverySubmitExecutionResult;
    queryResult: DeliveryStatusExecutionResult | null;
    statusAvailable: boolean;
    probeAttempts: BootstrapRuntimeProbeAttempt[];
    llmAssistUsed: boolean;
  } {
    const initialSubmitSucceeded = input.initialExecution.execution.submitResult?.success === true;
    const refinedSubmitSucceeded = input.refinedExecution.execution.submitResult?.success === true;
    const initialQueryConfirmed = hasConfirmedStatusQueryBusinessTruth(input.initialExecution.queryResult as any);
    const refinedQueryConfirmed = hasConfirmedStatusQueryBusinessTruth(input.refinedExecution.queryResult as any);
    const hasConfirmedFieldProbe = (Array.isArray(input.refinedExecution.probeAttempts)
      ? input.refinedExecution.probeAttempts
      : []
    ).some((attempt) =>
      attempt.phase === 'field_probe'
      && attempt.confirmed === true,
    );

    const preferInitialSubmit =
      initialSubmitSucceeded
      && hasConfirmedFieldProbe
      && !refinedSubmitSucceeded;

    const mergedExecution = this.mergeExecutionEvidenceFromFieldProbe({
      baseExecution: input.initialExecution.execution,
      fieldProbeExecution: input.refinedExecution.execution,
    });

    if (!refinedSubmitSucceeded) {
      return {
        execution: mergedExecution,
        queryResult: initialQueryConfirmed
          ? input.initialExecution.queryResult
          : (input.refinedExecution.queryResult || input.initialExecution.queryResult),
        statusAvailable: input.initialExecution.statusAvailable || input.refinedExecution.statusAvailable,
        probeAttempts: input.refinedExecution.probeAttempts,
        llmAssistUsed: input.initialExecution.llmAssistUsed || input.refinedExecution.llmAssistUsed,
      };
    }

    if (!preferInitialSubmit) {
      return {
        execution: mergedExecution,
        queryResult: initialQueryConfirmed && !refinedQueryConfirmed
          ? input.initialExecution.queryResult
          : (input.refinedExecution.queryResult || input.initialExecution.queryResult),
        statusAvailable: input.initialExecution.statusAvailable || input.refinedExecution.statusAvailable,
        probeAttempts: input.refinedExecution.probeAttempts,
        llmAssistUsed: input.initialExecution.llmAssistUsed || input.refinedExecution.llmAssistUsed,
      };
    }

    return {
      execution: mergedExecution,
      queryResult: input.initialExecution.queryResult || input.refinedExecution.queryResult,
      statusAvailable: input.initialExecution.statusAvailable || input.refinedExecution.statusAvailable,
      probeAttempts: input.refinedExecution.probeAttempts,
      llmAssistUsed: input.initialExecution.llmAssistUsed || input.refinedExecution.llmAssistUsed,
    };
  }

  private mergeExecutionEvidenceFromFieldProbe(input: {
    baseExecution: DeliverySubmitExecutionResult;
    fieldProbeExecution: DeliverySubmitExecutionResult;
  }): DeliverySubmitExecutionResult {
    const next = JSON.parse(JSON.stringify(input.baseExecution || {})) as DeliverySubmitExecutionResult;
    const baseSubmitMetadata = this.asRecord(next.submitResult?.metadata);
    const refinedSubmitMetadata = this.asRecord(input.fieldProbeExecution.submitResult?.metadata);
    const basePreflight = this.asRecord(baseSubmitMetadata.preflight);
    const refinedPreflight = this.asRecord(refinedSubmitMetadata.preflight);
    const baseExtractedValues = this.asRecord(basePreflight.extractedValues);
    const refinedExtractedValues = this.asRecord(refinedPreflight.extractedValues);

    const mergedExtractedValues = this.mergeProbeExtractedValues(
      baseExtractedValues,
      refinedExtractedValues,
    );

    if (mergedExtractedValues) {
      next.submitResult = {
        ...(next.submitResult || {}),
        metadata: {
          ...(baseSubmitMetadata || {}),
          preflight: {
            ...(basePreflight || {}),
            extractedValues: mergedExtractedValues,
          },
          pageFlowDefinition: refinedSubmitMetadata.pageFlowDefinition || baseSubmitMetadata.pageFlowDefinition,
          definition: refinedSubmitMetadata.definition || baseSubmitMetadata.definition,
          runtimeManifest: refinedSubmitMetadata.runtimeManifest || baseSubmitMetadata.runtimeManifest,
        },
      } as any;
    }

    return next;
  }

  private mergeProbeExtractedValues(
    baseExtractedValues: Record<string, any> | null,
    refinedExtractedValues: Record<string, any> | null,
  ): Record<string, any> | null {
    if (!baseExtractedValues && !refinedExtractedValues) {
      return null;
    }
    if (!baseExtractedValues) {
      return JSON.parse(JSON.stringify(refinedExtractedValues || {}));
    }
    if (!refinedExtractedValues) {
      return JSON.parse(JSON.stringify(baseExtractedValues || {}));
    }

    const merged = JSON.parse(JSON.stringify(baseExtractedValues)) as Record<string, any>;
    const nextFieldOutcomes = this.asRecord(merged.fieldOutcomes);
    const refinedFieldOutcomes = this.asRecord(refinedExtractedValues.fieldOutcomes);
    if (refinedFieldOutcomes && Object.keys(refinedFieldOutcomes).length > 0) {
      merged.fieldOutcomes = {
        ...(nextFieldOutcomes || {}),
        ...refinedFieldOutcomes,
      };
    }

    const nextFilledFields = this.asRecord(merged.filledFields);
    const refinedFilledFields = this.asRecord(refinedExtractedValues.filledFields);
    if (refinedFilledFields && Object.keys(refinedFilledFields).length > 0) {
      merged.filledFields = {
        ...(nextFilledFields || {}),
        ...refinedFilledFields,
      };
    }

    const nextArtifacts = this.asRecord(merged.artifacts);
    const refinedArtifacts = this.asRecord(refinedExtractedValues.artifacts);
    if (refinedArtifacts && Object.keys(refinedArtifacts).length > 0) {
      merged.artifacts = {
        ...(nextArtifacts || {}),
        ...refinedArtifacts,
      };
    }

    const nextAttempts = Array.isArray(merged.fieldProbeAttempts) ? merged.fieldProbeAttempts : [];
    const refinedAttempts = Array.isArray(refinedExtractedValues.fieldProbeAttempts)
      ? refinedExtractedValues.fieldProbeAttempts
      : [];
    if (refinedAttempts.length > 0) {
      merged.fieldProbeAttempts = [
        ...nextAttempts,
        ...refinedAttempts,
      ];
    }

    const nextCaptureEvents = Array.isArray(merged.submitCaptureEvents) ? merged.submitCaptureEvents : [];
    const refinedCaptureEvents = Array.isArray(refinedExtractedValues.submitCaptureEvents)
      ? refinedExtractedValues.submitCaptureEvents
      : [];
    if (refinedCaptureEvents.length > 0) {
      merged.submitCaptureEvents = [
        ...nextCaptureEvents,
        ...refinedCaptureEvents,
      ];
    }

    const nextCaptureCandidates = Array.isArray(merged.submitCaptureCandidates) ? merged.submitCaptureCandidates : [];
    const refinedCaptureCandidates = Array.isArray(refinedExtractedValues.submitCaptureCandidates)
      ? refinedExtractedValues.submitCaptureCandidates
      : [];
    if (refinedCaptureCandidates.length > 0) {
      merged.submitCaptureCandidates = [
        ...nextCaptureCandidates,
        ...refinedCaptureCandidates,
      ];
    }

    return merged;
  }

  private async retryFieldProbeQueueIfNeeded(input: {
    input: {
      tenantId: string;
      templateId?: string | null;
      connectorId: string;
      processCode: string;
      processName: string;
      uiHints: Record<string, any>;
      userId?: string;
    };
    formData: Record<string, any>;
    attachments: Array<{
      filename: string;
      content: Buffer;
      mimeType?: string;
      fieldKey?: string | null;
    }>;
    runtimeObserver?: RuntimeExecutionObserver;
    initialResult: BootstrapRuntimeProbeResult;
    initialExecution: {
      execution: DeliverySubmitExecutionResult;
      queryResult: DeliveryStatusExecutionResult | null;
      statusAvailable: boolean;
      probeAttempts: BootstrapRuntimeProbeAttempt[];
      llmAssistUsed: boolean;
    };
  }) {
    const unresolvedFieldProbeResults = this.collectQueueEligibleFieldProbeResults(
      Array.isArray(input.initialResult.fieldProbeResults)
        ? input.initialResult.fieldProbeResults
        : [],
    );
    if (unresolvedFieldProbeResults.length === 0) {
      return null;
    }

    const extractedValues = extractPreflightValuesFromExecutionPayload(input.initialExecution.execution.submitResult)
      || extractPreflightValuesFromExecutionPayload(input.initialExecution.execution.packet);
    if (!extractedValues || Object.keys(extractedValues).length === 0) {
      return null;
    }

    const definition = this.resolveDefinition(input.input.uiHints);
    if (!definition) {
      return null;
    }

    const queueResult = await this.fieldProbeExecutor.executeQueue({
      templateId: input.input.templateId || undefined,
      connectorId: input.input.connectorId,
      processCode: input.input.processCode,
      processName: input.input.processName,
      uiHints: input.input.uiHints,
      definition,
      tenantId: input.input.tenantId,
      userId: input.input.userId,
      formData: input.formData,
      attachments: input.attachments,
      queryPaths: this.getProcessRuntimeQueryPaths(input.input.uiHints, definition),
      statusAvailable: input.initialExecution.statusAvailable,
      fieldProbeResults: unresolvedFieldProbeResults,
      baselineSnapshot: this.resolveExecutionBaselineSnapshot(input.initialExecution.execution),
      baselineExtractedValues: this.resolveExecutionBaselineExtractedValues(input.initialExecution.execution),
      runtimeObserver: input.runtimeObserver,
    });
    const finalVerificationNeeded = false;
    const hasContractDiscoveryOutput = finalVerificationNeeded
      || queueResult.attempts.length > 0
      || Boolean(queueResult.latestProbeExecution);
    if (!hasContractDiscoveryOutput) {
      return null;
    }

    const combinedAttemptsPrefix = [
      ...input.initialExecution.probeAttempts,
      ...queueResult.runs.flatMap((run) => run.probeExecution.probeAttempts),
      ...queueResult.attempts,
    ];
    const effectiveProbeExecution = queueResult.finalProbeExecution || queueResult.latestProbeExecution;
    if (!effectiveProbeExecution) {
      if (queueResult.attempts.length === 0) {
        return null;
      }
      return {
        execution: input.initialExecution.execution,
        queryResult: input.initialExecution.queryResult,
        statusAvailable: input.initialExecution.statusAvailable,
        probeAttempts: [
          ...input.initialExecution.probeAttempts,
          ...queueResult.attempts,
        ],
        llmAssistUsed: input.initialExecution.llmAssistUsed,
      };
    }

    return {
      execution: effectiveProbeExecution.execution,
      queryResult: effectiveProbeExecution.queryResult,
      statusAvailable: effectiveProbeExecution.statusAvailable,
      probeAttempts: [
        ...combinedAttemptsPrefix,
        ...effectiveProbeExecution.probeAttempts,
      ],
      llmAssistUsed: input.initialExecution.llmAssistUsed || effectiveProbeExecution.llmAssistUsed,
    };
  }

  private definitionsStructurallyEqual(left: Record<string, any>, right: Record<string, any>) {
    try {
      return JSON.stringify(left ?? {}) === JSON.stringify(right ?? {});
    } catch {
      return false;
    }
  }

  private collectQueueEligibleFieldProbeResults(
    results: BootstrapRuntimeFieldProbeResult[],
  ) {
    return (Array.isArray(results) ? results : [])
      .filter((item) => {
        if (item.probeStatus === 'needs_probe' || item.probeStatus === 'blocked') {
          return true;
        }
        const selector = String(
          item.writeContract?.target?.selector
          || item.readbackContract?.target?.selector
          || '',
        ).trim();
        const hasGenericSelector = selector.includes('nth-of-type');
        return Boolean(
          hasGenericSelector
          && item.uiReadbackVerified === true
          && item.readbackVerified !== true
          && item.requestVerified !== true
          && item.businessVerified !== true,
        );
      })
      .sort((left, right) => {
        const leftRank = this.rankQueueEligibleFieldProbeResult(left);
        const rightRank = this.rankQueueEligibleFieldProbeResult(right);
        if (leftRank !== rightRank) {
          return leftRank - rightRank;
        }
        return String(left.fieldKey || '').localeCompare(String(right.fieldKey || ''));
      });
  }

  private rankQueueEligibleFieldProbeResult(item: BootstrapRuntimeFieldProbeResult) {
    if (item.probeStatus === 'blocked') {
      return 0;
    }
    if (item.probeStatus === 'needs_probe') {
      return 1;
    }
    return 2;
  }

  private async attemptDynamicPageFlowStatusDiscovery(input: BootstrapRuntimeDynamicStatusDiscoveryInput & {
    definition: Record<string, any>;
    trace: BootstrapRuntimeProbeDiagnosticTrace;
  }): Promise<BootstrapRuntimeStatusDiscoveryOutcome | null> {
    if (!isDirectLinkPageFlowDefinition(input.definition)) {
      return {
        queryResult: input.existingQueryResult,
        attempts: [],
        usedLlm: false,
        candidateCount: 0,
      };
    }

    const candidates = await this.generateDynamicPageFlowStatusCandidates({
      processCode: input.processCode,
      processName: input.processName,
      definition: input.definition,
      execution: input.execution,
      submissionId: input.submissionId,
      formData: input.formData || {},
      trace: input.trace,
    });
    if (candidates.length === 0) {
      return {
        queryResult: input.existingQueryResult,
        attempts: [],
        usedLlm: false,
        candidateCount: 0,
      };
    }

    const attempts: BootstrapRuntimeProbeAttempt[] = [];
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      const candidateDescriptor = this.describeDynamicStatusCandidate(candidate);
      const startedAt = new Date().toISOString();
      try {
        this.appendProbeDiagnosticTrace(input.trace, 'page_flow_dynamic_status_candidate_started', {
          index,
          ...candidateDescriptor,
        });
        const uiHints = this.injectDynamicPageFlowStatusCandidate({
          uiHints: input.uiHints,
          definition: input.definition,
          candidate,
        });
        const result = await this.deliveryOrchestrator.queryStatus({
          templateId: input.templateId || undefined,
          connectorId: input.connectorId,
          processCode: input.processCode,
          processName: input.processName,
          uiHints,
          tenantId: input.tenantId,
          userId: input.userId,
          submissionId: input.submissionId,
          selectedPath: 'url',
          fallbackPolicy: [],
          traceId: `bootstrap-runtime-validation-query-discovery:${input.processCode}:${randomUUID()}`,
          runtimeObserver: input.runtimeObserver,
        });
        const confirmed = hasConfirmedStatusQueryBusinessTruth(result as any);
        attempts.push({
          phase: 'status_query',
          strategy: 'dynamic_query_status',
          accessPath: candidate.kind === 'browser' ? 'browser' : 'url',
          mode: 'llm_assisted',
          startedAt,
          finishedAt: new Date().toISOString(),
          success: result?.packet?.success === true,
          confirmed,
          candidateIndex: index,
          candidateDescriptor,
          details: {
            status: result.statusResult?.status || null,
            packetSuccess: result.packet?.success === true,
          },
        });
        this.appendProbeDiagnosticTrace(input.trace, 'page_flow_dynamic_status_candidate_completed', {
          index,
          confirmed,
          status: result.statusResult?.status || null,
          packetSuccess: result.packet?.success === true,
          ...candidateDescriptor,
        });
        if (confirmed) {
          this.attachLearnedDynamicStatusCandidate(result, candidate);
          return {
            queryResult: result,
            attempts,
            usedLlm: true,
            candidateCount: candidates.length,
          };
        }
      } catch (error: any) {
        attempts.push({
          phase: 'status_query',
          strategy: 'dynamic_query_status',
          accessPath: candidate.kind === 'browser' ? 'browser' : 'url',
          mode: 'llm_assisted',
          startedAt,
          finishedAt: new Date().toISOString(),
          success: false,
          confirmed: false,
          candidateIndex: index,
          candidateDescriptor,
          error: String(error?.message || error || 'dynamic_query_failed'),
        });
        this.appendProbeDiagnosticTrace(input.trace, 'page_flow_dynamic_status_candidate_failed', {
          index,
          ...candidateDescriptor,
          reason: String(error?.message || error || 'dynamic_query_failed'),
        });
      }
    }

    return {
      queryResult: input.existingQueryResult,
      attempts,
      usedLlm: true,
      candidateCount: candidates.length,
    };
  }

  private async generateDynamicPageFlowStatusCandidates(input: {
    processCode: string;
    processName: string;
    definition: Record<string, any>;
    execution: DeliverySubmitExecutionResult;
    submissionId: string;
    formData?: Record<string, any>;
    trace: BootstrapRuntimeProbeDiagnosticTrace;
  }): Promise<DynamicPageFlowStatusCandidate[]> {
    const llmClient = this.getConfiguredLlmClient();
    if (!llmClient) {
      return [];
    }

    const submitRecord = this.asRecord(input.execution.submitResult);
    const submitMetadata = this.asRecord(submitRecord.metadata);
    const submitRequest = this.asRecord(submitMetadata.request);
    const submitResponse = this.asRecord(submitMetadata.response);
    const platform = this.asRecord(input.definition.platform);
    const completionKind = inferSubmissionCompletionKind(input.execution.submitResult) || 'draft';
    const businessRecordIds = this.dedupeStrings([
      input.submissionId,
      ...this.asStringArray(submitMetadata.businessRecordIds),
      ...this.asStringArray(submitMetadata.candidateCorrelationRecordIds),
    ]);
    const allowedOrigins = this.collectDynamicStatusAllowedOrigins({
      definition: input.definition,
      submitMetadata,
    });

    const messages: LLMMessage[] = [
      {
        role: 'system',
        content: [
          '你是一个“业务状态回查链路生成器”。',
          '目标：根据真实 submit 请求/响应上下文，生成只读 queryStatus 候选，用来确认业务系统里是否真的存在刚才提交/保存的记录。',
          '必须只输出 JSON，不要解释，不要 Markdown。',
          '候选可以是两类：',
          '1. mode=network：安全 HTTP 回查，GET 或 POST，只能同源、相对路径或已知业务域名。',
          '2. mode=browser：浏览器只读回读步骤，用 goto/click/wait/evaluate 进入业务系统自己的列表或详情页，最后必须用 builtin=verify_business_record_readback 精确验证记录 ID。',
          '如果 submitContext.expectedFieldValues 有值，browser 候选的 verify_business_record_readback.options.expectedFields 应尽量带上这些字段值，用于确认字段真实写入业务系统。',
          '禁止返回 save/submit/send/update/delete/create/upload/approve 等写操作端点或按钮。',
          '可使用模板变量 {{submissionId}}、{{jumpUrl}}。',
          'headers 不要包含 Cookie、Authorization、Token、密码等敏感信息。',
          '优先选择基于业务系统真实页面、列表或详情可回读的 browser 候选；没有页面线索时才给 network 候选。',
          '最多返回 5 个 candidates，按可信度从高到低排序。',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          processCode: input.processCode,
          processName: input.processName,
          completionKind,
          availableTemplateVariables: ['{{submissionId}}', '{{jumpUrl}}'],
          submitContext: {
            submissionId: input.submissionId,
            businessRecordIds,
            submitRequest: {
              url: String(submitRequest.url || '').trim() || null,
              method: String(submitRequest.method || '').trim().toUpperCase() || null,
              completionKind: String(submitRequest.completionKind || '').trim() || null,
              query: this.sanitizeStatusDiscoveryPromptValue(submitRequest.query),
              body: this.sanitizeStatusDiscoveryPromptValue(submitRequest.body),
            },
            submitResponse: {
              status: submitResponse.status ?? null,
              dataPreview: this.truncateStatusDiscoveryText(this.serializeStatusDiscoveryValue(submitResponse.data), 2400),
            },
            jumpUrl: String(submitMetadata.jumpUrl || platform.entryUrl || '').trim() || null,
            businessTruth: this.sanitizeStatusDiscoveryPromptValue(submitMetadata.businessTruth),
            candidateCorrelationSignals: this.sanitizeStatusDiscoveryPromptValue(submitMetadata.candidateCorrelationSignals),
            candidateCorrelationRecordIds: this.sanitizeStatusDiscoveryPromptValue(submitMetadata.candidateCorrelationRecordIds),
            expectedFieldValues: this.sanitizeStatusDiscoveryPromptValue(input.formData || {}),
          },
          flowContext: {
            entryUrl: String(platform.entryUrl || '').trim() || null,
            businessBaseUrl: String(platform.businessBaseUrl || '').trim() || null,
            targetBaseUrl: String(platform.targetBaseUrl || '').trim() || null,
            currentStatusRuntime: this.sanitizeStatusDiscoveryPromptValue(this.asRecord(input.definition.runtime).networkStatus),
            allowedOrigins,
          },
          expectedShape: {
            candidates: [
              {
                mode: 'browser | network',
                url: 'network candidate URL, or first browser goto URL',
                method: 'GET | POST for network only',
                successMode: 'http2xx',
                completionKind,
                query: { key: '{{submissionId}}' },
                headers: { key: 'value' },
                body: { key: '{{submissionId}}' },
                bodyMode: 'json | form',
                responseMapping: {
                  successPath: 'optional.string',
                  successValue: true,
                  submissionIdPath: 'optional.string',
                  statusPath: 'optional.string',
                  messagePath: 'optional.string',
                },
                steps: [
                  { type: 'goto', target: { kind: 'url', value: 'same-origin readback page URL' } },
                  { type: 'wait', timeoutMs: 1000 },
                  { type: 'evaluate', builtin: 'verify_business_record_readback', options: { recordIds: ['{{submissionId}}'], completionKind, expectedFields: [{ fieldKey: 'field_key', label: 'field label', value: 'submitted field value' }] } },
                ],
              },
            ],
          },
        }),
      },
    ];

    let responseContent = '';
    try {
      const response = await llmClient.chat(messages, {
        maxTokens: 2800,
        temperature: 0.1,
        trace: {
          scope: 'api.bootstrap.dynamic_status_discovery',
          metadata: {
            processCode: input.processCode,
            processName: input.processName,
          },
        },
      });
      if (response.finishReason === 'length') {
        this.appendProbeDiagnosticTrace(input.trace, 'page_flow_dynamic_status_llm_truncated', {
          processCode: input.processCode,
        });
        return [];
      }
      responseContent = String(response.content || '').trim();
    } catch (error: any) {
      this.appendProbeDiagnosticTrace(input.trace, 'page_flow_dynamic_status_llm_failed', {
        processCode: input.processCode,
        reason: String(error?.message || error || 'llm_failed'),
      });
      return [];
    }

    const payload = this.parseJsonObjectFromContent(responseContent);
    const rawCandidates = Array.isArray(payload)
      ? payload
      : Array.isArray(payload.candidates) ? payload.candidates : [];
    const candidates = rawCandidates
      .map((candidate) => this.normalizeDynamicPageFlowStatusCandidate(candidate, {
        definition: input.definition,
        submitMetadata,
        completionKind,
        formData: input.formData || {},
      }))
      .filter((candidate): candidate is DynamicPageFlowStatusCandidate => Boolean(candidate))
      .slice(0, 5);

    this.appendProbeDiagnosticTrace(input.trace, 'page_flow_dynamic_status_candidates_generated', {
      processCode: input.processCode,
      candidateCount: candidates.length,
      candidates: candidates.map((candidate) => this.describeDynamicStatusCandidate(candidate)),
    });
    return candidates;
  }

  private normalizeDynamicPageFlowStatusCandidate(
    candidate: unknown,
    context: {
      definition: Record<string, any>;
      submitMetadata: Record<string, any>;
      completionKind: 'draft' | 'submitted' | null;
      formData?: Record<string, any>;
    },
  ): DynamicPageFlowStatusCandidate | null {
    const record = this.asRecord(candidate);
    const mode = String(record.mode || record.kind || '').trim().toLowerCase();
    const browserSteps = this.normalizeDynamicStatusBrowserSteps(record.steps || record.browserSteps || record.querySteps, context);
    if ((mode === 'browser' || browserSteps.length > 0) && browserSteps.length > 0) {
      return {
        kind: 'browser',
        queryStatusAction: {
          steps: this.ensureDynamicReadbackVerificationStep(browserSteps, context),
        },
      };
    }

    const rawUrl = String(record.url || '').trim();
    if (!rawUrl) {
      return null;
    }

    const resolvedUrl = this.resolveDynamicStatusCandidateUrl(rawUrl, context);
    if (!resolvedUrl || this.isDynamicStatusCandidateMutating(resolvedUrl)) {
      return null;
    }

    const allowedOrigins = new Set(this.collectDynamicStatusAllowedOrigins(context).filter(Boolean));
    try {
      const origin = new URL(resolvedUrl).origin;
      if (allowedOrigins.size > 0 && !allowedOrigins.has(origin)) {
        return null;
      }
    } catch {
      return null;
    }

    const method = String(record.method || 'GET').trim().toUpperCase();
    if (method !== 'GET' && method !== 'POST') {
      return null;
    }

    const networkStatus: PageNetworkRequestDefinition = {
      url: resolvedUrl,
      method,
      successMode: 'http2xx',
      completionKind: context.completionKind === 'submitted' ? 'submitted' : 'draft',
    };

    const query = this.normalizeDynamicStatusStringMap(record.query);
    if (query && Object.keys(query).length > 0) {
      networkStatus.query = query;
    }

    const headers = this.normalizeDynamicStatusHeaders(record.headers);
    if (headers && Object.keys(headers).length > 0) {
      networkStatus.headers = headers;
    }

    const body = this.normalizeDynamicStatusBody(record.body);
    if (method !== 'GET' && body !== undefined) {
      networkStatus.body = body;
      const bodyMode = String(record.bodyMode || '').trim().toLowerCase();
      if (bodyMode === 'form' || bodyMode === 'json' || bodyMode === 'multipart') {
        networkStatus.bodyMode = bodyMode;
      }
    }

    const responseMapping = this.normalizeDynamicStatusResponseMapping(record.responseMapping);
    if (responseMapping && Object.keys(responseMapping).length > 0) {
      networkStatus.responseMapping = responseMapping;
    }

    return {
      kind: 'network',
      networkStatus,
    };
  }


  private normalizeDynamicStatusBrowserSteps(
    value: unknown,
    context: {
      definition: Record<string, any>;
      submitMetadata: Record<string, any>;
      completionKind: 'draft' | 'submitted' | null;
      formData?: Record<string, any>;
    },
  ): PageStepDefinition[] {
    if (!Array.isArray(value)) {
      return [];
    }

    return value
      .map((step) => this.normalizeDynamicStatusBrowserStep(step, context))
      .filter((step): step is PageStepDefinition => Boolean(step))
      .slice(0, 8);
  }

  private normalizeDynamicStatusBrowserStep(
    value: unknown,
    context: {
      definition: Record<string, any>;
      submitMetadata: Record<string, any>;
      completionKind: 'draft' | 'submitted' | null;
      formData?: Record<string, any>;
    },
  ): PageStepDefinition | null {
    const record = this.asRecord(value);
    const type = String(record.type || '').trim().toLowerCase();
    if (type === 'wait') {
      const timeoutMs = Number(record.timeoutMs || this.asRecord(record.options).timeoutMs || 1000);
      return {
        type: 'wait',
        timeoutMs: Number.isFinite(timeoutMs) ? Math.max(250, Math.min(Math.round(timeoutMs), 5000)) : 1000,
      } as PageStepDefinition;
    }

    if (type === 'evaluate') {
      const builtin = String(record.builtin || '').trim();
      if (builtin !== 'verify_business_record_readback') {
        return null;
      }
      return this.buildDynamicReadbackVerificationStep(context, record.options);
    }

    if (type === 'goto') {
      const rawTarget = this.normalizeDynamicBrowserStepUrl(record.target || record.value || record.url, context);
      if (!rawTarget || this.isDynamicStatusCandidateMutating(rawTarget)) {
        return null;
      }
      return {
        type: 'goto',
        target: {
          kind: 'url',
          value: rawTarget,
        },
        timeoutMs: 20000,
      } as PageStepDefinition;
    }

    if (type === 'click') {
      const target = this.asRecord(record.target);
      const valueText = String(target.value || record.value || record.text || record.selector || '').trim();
      if (!valueText || this.isDynamicStatusCandidateMutating(valueText)) {
        return null;
      }
      const kind = String(target.kind || (record.selector ? 'selector' : 'text')).trim().toLowerCase();
      if (kind !== 'text' && kind !== 'selector') {
        return null;
      }
      return {
        type: 'click',
        target: {
          kind: kind as any,
          value: valueText,
          ...(target.label ? { label: String(target.label).trim() } : {}),
        },
        timeoutMs: 15000,
      } as PageStepDefinition;
    }

    return null;
  }

  private normalizeDynamicBrowserStepUrl(
    value: unknown,
    context: {
      definition: Record<string, any>;
      submitMetadata: Record<string, any>;
      completionKind: 'draft' | 'submitted' | null;
      formData?: Record<string, any>;
    },
  ) {
    const target = this.asRecord(value);
    const raw = String(target.value || value || '').trim();
    if (!raw) {
      return '';
    }
    return this.resolveDynamicStatusCandidateUrl(raw, context);
  }

  private ensureDynamicReadbackVerificationStep(
    steps: PageStepDefinition[],
    context: {
      definition: Record<string, any>;
      submitMetadata: Record<string, any>;
      completionKind: 'draft' | 'submitted' | null;
      formData?: Record<string, any>;
    },
  ) {
    const normalized = steps.slice();
    const hasVerifier = normalized.some((step) => step.type === 'evaluate' && step.builtin === 'verify_business_record_readback');
    if (!hasVerifier) {
      normalized.push(this.buildDynamicReadbackVerificationStep(context));
    }
    return normalized;
  }

  private buildDynamicReadbackVerificationStep(
    context: {
      definition: Record<string, any>;
      submitMetadata: Record<string, any>;
      completionKind: 'draft' | 'submitted' | null;
      formData?: Record<string, any>;
    },
    options?: unknown,
  ): PageStepDefinition {
    const providedOptions = this.asRecord(options);
    const expectedFields = this.mergeDynamicReadbackExpectedFields(
      providedOptions.expectedFields,
      context,
    );
    const recordIds = this.dedupeStrings([
      '{{submissionId}}',
      ...this.asStringArray(providedOptions.recordIds),
      ...this.asStringArray(context.submitMetadata.businessRecordIds),
      ...this.asStringArray(context.submitMetadata.candidateCorrelationRecordIds),
    ]);
    return {
      type: 'evaluate',
      builtin: 'verify_business_record_readback',
      timeoutMs: 10000,
      options: {
        ...providedOptions,
        recordIds,
        ...(expectedFields.length > 0 ? { expectedFields } : {}),
        completionKind: context.completionKind === 'submitted' ? 'submitted' : 'draft',
      },
    } as PageStepDefinition;
  }

  private mergeDynamicReadbackExpectedFields(
    value: unknown,
    context: {
      definition: Record<string, any>;
      formData?: Record<string, any>;
    },
  ) {
    const fields = Array.isArray(context.definition?.fields)
      ? context.definition.fields as Array<Record<string, any>>
      : [];
    const fieldByKey = new Map(
      fields
        .map((field) => [String(field?.key || '').trim(), field] as const)
        .filter(([key]) => Boolean(key)),
    );
    const fromOptions = Array.isArray(value)
      ? value
        .map((item) => this.asRecord(item))
        .map((item) => ({
          fieldKey: String(item.fieldKey || item.key || '').trim(),
          label: String(item.label || '').trim(),
          value: item.value,
          controlType: String(item.controlType || item.type || '').trim(),
          multiple: item.multiple === true,
          selector: String(item.selector || '').trim(),
          id: String(item.id || '').trim(),
          name: String(item.name || '').trim(),
          readbackPath: String(item.readbackPath || '').trim(),
          interactionProtocol: String(item.interactionProtocol || '').trim(),
          readbackProtocol: String(item.readbackProtocol || '').trim(),
        }))
      : [];
    const fromFormData = Object.entries(context.formData || {})
      .map(([fieldKey, fieldValue]) => {
        const field = fieldByKey.get(String(fieldKey || '').trim());
        const verification = this.asRecord(field?.verification);
        const runtimeContract = this.asRecord(verification.runtimeContract || field?.runtimeContract);
        const writeContract = this.asRecord(runtimeContract.writeContract);
        const writeTarget = this.asRecord(writeContract.target);
        const readbackContract = this.asRecord(runtimeContract.readbackContract);
        const readbackTarget = this.asRecord(readbackContract.target);
        return {
          fieldKey: String(fieldKey || '').trim(),
          label: String(field?.label || fieldKey || '').trim(),
          value: fieldValue,
          controlType: String(field?.controlType || field?.type || runtimeContract.controlFamily || '').trim(),
          multiple: field?.multiple === true,
          selector: String(runtimeContract.selector || writeTarget.selector || readbackTarget.selector || '').trim(),
          id: String(runtimeContract.id || writeTarget.id || readbackTarget.id || '').trim(),
          name: String(runtimeContract.name || writeTarget.name || readbackTarget.name || runtimeContract.requestFieldName || writeTarget.requestFieldName || '').trim(),
          readbackPath: String(runtimeContract.readbackPath || readbackTarget.readbackPath || '').trim(),
          interactionProtocol: String(runtimeContract.interactionProtocol || writeContract.interactionProtocol || '').trim(),
          readbackProtocol: String(runtimeContract.readbackProtocol || readbackContract.readbackProtocol || '').trim(),
        };
      });
    const seen = new Set<string>();
    return [...fromOptions, ...fromFormData]
      .map((item) => {
        const fieldKey = String(item.fieldKey || '').trim();
        const declaredField = fieldByKey.get(fieldKey);
        const declaredLabel = String(declaredField?.label || '').trim();
        const values = Array.isArray(item.value)
          ? item.value.map((fieldValue) => String(fieldValue ?? '').trim()).filter(Boolean)
          : [String(item.value ?? '').trim()].filter(Boolean);
        return {
          fieldKey,
          label: declaredLabel || String(item.label || fieldKey || '').trim(),
          value: values.length > 1 ? values : values[0],
          controlType: String(
            declaredField?.controlType
            || declaredField?.type
            || item.controlType
            || ''
          ).trim(),
          multiple: declaredField?.multiple === true || item.multiple === true,
          selector: String(item.selector || '').trim(),
          id: String(item.id || '').trim(),
          name: String(item.name || '').trim(),
          readbackPath: String(item.readbackPath || '').trim(),
          interactionProtocol: String(item.interactionProtocol || '').trim(),
          readbackProtocol: String(item.readbackProtocol || '').trim(),
        };
      })
      .filter((item) => item.fieldKey && item.value)
      .filter((item) => {
        const key = `${item.fieldKey}|${Array.isArray(item.value) ? item.value.join('、') : item.value}`;
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      })
      .slice(0, 50);
  }

  private describeDynamicStatusCandidate(candidate: DynamicPageFlowStatusCandidate) {
    if (candidate.kind === 'network') {
      return {
        mode: 'network',
        url: candidate.networkStatus.url,
        method: candidate.networkStatus.method || 'GET',
      };
    }
    const firstGoto = candidate.queryStatusAction.steps.find((step) => step.type === 'goto');
    return {
      mode: 'browser',
      method: 'BROWSER',
      url: String(firstGoto?.target?.value || firstGoto?.value || '').trim() || null,
      stepCount: candidate.queryStatusAction.steps.length,
    };
  }

  private attachLearnedDynamicStatusCandidate(
    result: DeliveryStatusExecutionResult,
    candidate: DynamicPageFlowStatusCandidate,
  ) {
    if (candidate.kind !== 'browser') {
      return;
    }
    const statusDetail = this.asRecord(result.statusResult?.statusDetail);
    result.statusResult.statusDetail = {
      ...statusDetail,
      learnedQueryRuntime: {
        deliveryPath: 'url',
        queryStatusAction: JSON.parse(JSON.stringify(candidate.queryStatusAction)),
        evidenceSource: 'observed_browser_readback',
      },
    } as any;
  }


  private injectDynamicPageFlowStatusCandidate(input: {
    uiHints: Record<string, any>;
    definition: Record<string, any>;
    candidate: DynamicPageFlowStatusCandidate;
  }) {
    const nextDefinition = JSON.parse(JSON.stringify(input.definition || {})) as Record<string, any>;
    const runtime = this.asRecord(nextDefinition.runtime);
    if (input.candidate.kind === 'network') {
      nextDefinition.runtime = {
        ...runtime,
        networkStatus: JSON.parse(JSON.stringify(input.candidate.networkStatus)),
      };
    } else {
      const nextRuntime = {
        ...runtime,
        executorMode: 'browser',
        browserProvider: String(runtime.browserProvider || 'playwright').trim() || 'playwright',
      } as Record<string, any>;
      delete nextRuntime.networkStatus;
      nextDefinition.runtime = nextRuntime;
      nextDefinition.actions = {
        ...this.asRecord(nextDefinition.actions),
        queryStatus: {
          ...JSON.parse(JSON.stringify(input.candidate.queryStatusAction)),
          resultMapping: {
            submissionIdPath: 'businessRecordId',
            statusPath: 'status',
            messagePath: 'message',
          },
        },
      };
    }

    const resolvedManifest = resolveProcessRuntimeManifest(input.uiHints).manifest;
    const submitPaths = Array.isArray(resolvedManifest?.capabilities?.submit) && resolvedManifest.capabilities.submit.length > 0
      ? [...resolvedManifest.capabilities.submit]
      : ['url'];
    const queryStatusPaths = Array.isArray(resolvedManifest?.capabilities?.queryStatus)
      ? [...resolvedManifest.capabilities.queryStatus, 'url']
      : ['url'];

    return {
      ...input.uiHints,
      pageFlowDefinition: nextDefinition,
      runtimeManifest: {
        ...(resolvedManifest || {}),
        version: 1,
        capabilities: {
          submit: this.dedupeStrings(submitPaths) as Array<'api' | 'url' | 'vision'>,
          queryStatus: this.dedupeStrings(queryStatusPaths) as Array<'api' | 'url' | 'vision'>,
        },
        ...(resolvedManifest?.endpoints ? { endpoints: resolvedManifest.endpoints } : {}),
        definition: nextDefinition,
      },
      executionModes: {
        ...(this.asRecord((input.uiHints as Record<string, any>).executionModes)),
        submit: submitPaths,
        queryStatus: this.dedupeStrings(queryStatusPaths),
      },
    };
  }


  private collectDynamicStatusAllowedOrigins(input: {
    definition: Record<string, any>;
    submitMetadata: Record<string, any>;
  }) {
    const platform = this.asRecord(input.definition.platform);
    const submitRequest = this.asRecord(input.submitMetadata.request);
    return this.dedupeStrings([
      this.extractDynamicStatusOrigin(String(submitRequest.url || '').trim()),
      this.extractDynamicStatusOrigin(String(input.submitMetadata.jumpUrl || '').trim()),
      this.extractDynamicStatusOrigin(String(platform.entryUrl || '').trim()),
      this.extractDynamicStatusOrigin(String(platform.businessBaseUrl || '').trim()),
      this.extractDynamicStatusOrigin(String(platform.targetBaseUrl || '').trim()),
    ]).filter(Boolean);
  }

  private extractDynamicStatusOrigin(value: string) {
    const normalized = String(value || '').trim();
    if (!normalized) {
      return '';
    }
    try {
      return new URL(normalized).origin;
    } catch {
      return '';
    }
  }

  private resolveDynamicStatusCandidateUrl(
    rawUrl: string,
    context: {
      definition: Record<string, any>;
      submitMetadata: Record<string, any>;
      completionKind: 'draft' | 'submitted' | null;
    },
  ) {
    const normalized = String(rawUrl || '').trim();
    if (!normalized) {
      return '';
    }
    try {
      const absolute = new URL(normalized);
      return /^https?:$/i.test(absolute.protocol) ? absolute.toString() : '';
    } catch {
      // ignore and continue with relative resolution
    }

    const platform = this.asRecord(context.definition.platform);
    const submitRequest = this.asRecord(context.submitMetadata.request);
    const bases = this.dedupeStrings([
      String(submitRequest.url || '').trim(),
      String(context.submitMetadata.jumpUrl || '').trim(),
      String(platform.entryUrl || '').trim(),
      String(platform.businessBaseUrl || '').trim(),
      String(platform.targetBaseUrl || '').trim(),
    ]).filter(Boolean);

    for (const base of bases) {
      try {
        return new URL(normalized, base).toString();
      } catch {
        continue;
      }
    }

    return '';
  }

  private isDynamicStatusCandidateMutating(url: string) {
    const normalized = String(url || '').trim().toLowerCase();
    if (!normalized) {
      return true;
    }
    if (/(?:^|[?&#/_=.:-])(savedraft|saveorupdate|save|submit|send|approve|update|delete|remove|create|insert|upload)(?:$|[?&#/_=.:-])/i.test(normalized)) {
      return true;
    }
    return false;
  }

  private normalizeDynamicStatusStringMap(
    value: unknown,
  ): Record<string, string | PageNetworkMappingRule> {
    const record = this.asRecord(value);
    const entries: Array<readonly [string, string | PageNetworkMappingRule]> = [];
    for (const [key, item] of Object.entries(record)) {
      const normalizedKey = String(key || '').trim();
      if (!normalizedKey) {
        continue;
      }
      if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
        entries.push([normalizedKey, String(item)] as const);
        continue;
      }
      const rule = this.asRecord(item);
      if (typeof rule.source === 'string' && String(rule.source).trim()) {
        entries.push([normalizedKey, {
          source: String(rule.source).trim(),
          ...(rule.default !== undefined ? { default: rule.default } : {}),
          ...(this.normalizeDynamicStatusTransform(rule.transform)
            ? { transform: this.normalizeDynamicStatusTransform(rule.transform) }
            : {}),
        }] as const);
      }
    }
    return Object.fromEntries(entries);
  }

  private normalizeDynamicStatusHeaders(value: unknown) {
    const record = this.normalizeDynamicStatusStringMap(value);
    const filtered = Object.fromEntries(
      Object.entries(record).filter(([key]) => !/(cookie|authorization|token|secret|password|apikey)/i.test(key)),
    );
    return Object.keys(filtered).length > 0 ? filtered : undefined;
  }

  private normalizeDynamicStatusBody(value: unknown): any {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return value;
    }
    if (Array.isArray(value)) {
      return value
        .map((item) => this.normalizeDynamicStatusBody(item))
        .filter((item) => item !== undefined);
    }
    const record = this.asRecord(value);
    const normalizedEntries = Object.entries(record)
      .map(([key, item]) => {
        const normalizedKey = String(key || '').trim();
        if (!normalizedKey) {
          return null;
        }
        if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
          return [normalizedKey, item] as const;
        }
        const rule = this.asRecord(item);
        if (typeof rule.source === 'string' && String(rule.source).trim()) {
          return [normalizedKey, {
            source: String(rule.source).trim(),
            ...(rule.default !== undefined ? { default: rule.default } : {}),
            ...(this.normalizeDynamicStatusTransform(rule.transform)
              ? { transform: this.normalizeDynamicStatusTransform(rule.transform) }
              : {}),
          }] as const;
        }
        const nested = this.normalizeDynamicStatusBody(item);
        return nested === undefined ? null : [normalizedKey, nested] as const;
      })
      .filter((entry): entry is readonly [string, any] => Boolean(entry));
    return Object.fromEntries(normalizedEntries);
  }

  private normalizeDynamicStatusTransform(value: unknown): PageNetworkMappingRule['transform'] | undefined {
    const normalized = String(value || '').trim();
    if (
      normalized === 'toString'
      || normalized === 'toNumber'
      || normalized === 'toBoolean'
      || normalized === 'toUpperCase'
      || normalized === 'toLowerCase'
      || normalized === 'json'
    ) {
      return normalized;
    }
    return undefined;
  }

  private normalizeDynamicStatusResponseMapping(value: unknown) {
    const record = this.asRecord(value);
    const next = {
      ...(typeof record.successPath === 'string' && record.successPath.trim()
        ? { successPath: record.successPath.trim() }
        : {}),
      ...(record.successValue !== undefined ? { successValue: record.successValue } : {}),
      ...(typeof record.submissionIdPath === 'string' && record.submissionIdPath.trim()
        ? { submissionIdPath: record.submissionIdPath.trim() }
        : {}),
      ...(typeof record.statusPath === 'string' && record.statusPath.trim()
        ? { statusPath: record.statusPath.trim() }
        : {}),
      ...(typeof record.messagePath === 'string' && record.messagePath.trim()
        ? { messagePath: record.messagePath.trim() }
        : {}),
    };
    return Object.keys(next).length > 0 ? next : undefined;
  }

  private sanitizeStatusDiscoveryPromptValue(value: unknown): unknown {
    return sanitizeStructuredData(value);
  }

  private serializeStatusDiscoveryValue(value: unknown) {
    if (typeof value === 'string') {
      return value;
    }
    if (value === null || value === undefined) {
      return '';
    }
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  private truncateStatusDiscoveryText(value: string, maxLength: number) {
    const normalized = String(value || '').trim();
    if (!normalized) {
      return '';
    }
    if (normalized.length <= maxLength) {
      return normalized;
    }
    return `${normalized.slice(0, maxLength)}...<truncated:${normalized.length - maxLength}>`;
  }

  private buildExecutionResult(input: {
    checkedAt: string;
    endpointChecks: BootstrapRuntimeProbeEndpointCheck[];
    execution: DeliverySubmitExecutionResult;
    queryResult: DeliveryStatusExecutionResult | null;
    statusAvailable: boolean;
    safeCompletionKind: 'draft' | 'submitted';
    declaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']>;
    probeAttempts?: BootstrapRuntimeProbeAttempt[];
    llmAssistUsed?: boolean;
    trace?: BootstrapRuntimeProbeDiagnosticTrace;
    formData?: Record<string, any>;
  }): BootstrapRuntimeProbeResult {
    const completionKind = inferSubmissionCompletionKind(input.execution.submitResult) || input.safeCompletionKind;
    const extractedValues = extractPreflightValuesFromExecutionPayload(input.execution.submitResult)
      || extractPreflightValuesFromExecutionPayload(input.execution.packet);
    const runtimeFieldContracts = extractedValues
      ? buildRuntimeFieldContractsFromPreflight(extractedValues)
      : [];
    const initialDeclaredFieldCoverage = this.mergeDeclaredFieldCoverageWithRuntimeEvidence(
      input.declaredFieldCoverage,
      extractedValues,
      runtimeFieldContracts,
    );
    const initialFieldProbeResults = this.buildFieldProbeResults(
      input.declaredFieldCoverage,
      initialDeclaredFieldCoverage,
      extractedValues,
      runtimeFieldContracts,
      input.formData || {},
      input.execution.submitResult,
      input.queryResult,
      this.resolveRuntimeFieldProbeAttempts(input.execution),
      input.probeAttempts,
    );
    const augmentedRuntimeFieldContracts = this.mergeProbeVerifiedFieldContracts(
      runtimeFieldContracts,
      initialFieldProbeResults,
      input.declaredFieldCoverage,
    );
    const declaredFieldCoverage = this.mergeDeclaredFieldCoverageWithRuntimeEvidence(
      input.declaredFieldCoverage,
      extractedValues,
      augmentedRuntimeFieldContracts,
    );
    const fieldProbeResults = this.buildFieldProbeResults(
      input.declaredFieldCoverage,
      declaredFieldCoverage,
      extractedValues,
      augmentedRuntimeFieldContracts,
      input.formData || {},
      input.execution.submitResult,
      input.queryResult,
      this.resolveRuntimeFieldProbeAttempts(input.execution),
      input.probeAttempts,
    );
    const fieldProbeSummary = this.summarizeFieldProbeResults(fieldProbeResults);
    const fieldContracts = this.buildFieldContractArtifacts(
      fieldProbeResults,
      augmentedRuntimeFieldContracts,
    );
    const flowBlueprint = this.buildFlowBlueprintArtifact({
      execution: input.execution,
      processCode: this.resolveExecutionProcessCode(input.execution),
      processName: this.resolveExecutionProcessName(input.execution),
      runtimeFieldContracts: augmentedRuntimeFieldContracts,
      fieldProbeResults,
    });
    const businessRecordEvidence = this.collectBusinessRecordEvidence(
      input.execution.submitResult,
      input.queryResult,
      extractedValues,
      completionKind,
    );
    const hasBusinessRecord = businessRecordEvidence.hasBusinessRecord;
    const hasFieldCoverageGap = fieldProbeResults.some((item) =>
      item.probeStatus === 'needs_probe'
      || item.probeStatus === 'blocked',
    );
    const probePassed = input.execution.submitResult.success && hasBusinessRecord && !hasFieldCoverageGap;
    const missingBusinessTruth = input.execution.submitResult.success && !hasBusinessRecord;
    const runtimeFailureType = (
      input.execution.submitResult.success
        ? (probePassed
            ? undefined
            : missingBusinessTruth
              ? 'truth_missing'
              : 'field_verification_incomplete')
        : (this.resolveExecutionFailureType(input.execution) || 'unknown')
    ) as BootstrapRuntimeProbeFailureType | undefined;
    const successReason = completionKind === 'draft'
      ? '系统已自动实测通过，并成功到达保存待发/草稿态。'
      : '系统已自动实测通过，并成功完成提交流程。';
    const partialReason = missingBusinessTruth
      ? '系统已自动试跑，但未捕获到可验证的业务系统记录，不能判定为真实保存成功。'
      : '系统已自动试跑，但仍有声明字段未被真实覆盖。';
    const probeSummary = this.summarizeProbeAttempts(input.probeAttempts, input.llmAssistUsed === true);

    return {
      status: probePassed ? 'passed' : input.execution.submitResult.success ? 'blocked' : 'failed',
      overall: probePassed ? 'passed' : input.execution.submitResult.success ? 'partial' : 'failed',
      reason: input.execution.submitResult.success
        ? (probePassed ? successReason : partialReason)
        : `系统自动试跑失败：${input.execution.submitResult.errorMessage || '提交未成功'}`,
      checkedMode: 'system_submit_probe',
      checkedAt: input.checkedAt,
      failureType: runtimeFailureType,
      repairable: input.execution.submitResult.success
        ? false
        : this.resolveExecutionRepairable(input.execution),
      execution: input.execution,
      queryResult: input.queryResult,
      runtimeFieldContracts: augmentedRuntimeFieldContracts,
      declaredFieldCoverage,
      fieldProbeResults,
      fieldProbeSummary,
      fieldContracts,
      flowBlueprint,
      businessRecordEvidence,
      probeAttempts: input.probeAttempts,
      probeSummary,
      diagnostics: input.trace
        ? this.finalizeProbeDiagnosticTrace(input.trace, {
            reason: probePassed ? 'runtime_passed' : input.execution.submitResult.success ? 'runtime_partial' : 'runtime_failed',
            failureType: runtimeFailureType,
            submitMetadata: input.execution.submitResult.metadata,
            fallbackHint: input.execution.packet?.fallbackHint,
            probeSummary,
            fieldProbeSummary,
            fieldProbeResults,
          })
        : undefined,
      endpointChecks: input.endpointChecks.map((item) => {
        if (item.category === 'submit') {
          const submitFailureType = runtimeFailureType;
          return {
            ...item,
            status: probePassed ? 'passed' : 'failed',
            reachable: true,
            usable: probePassed,
            failureType: submitFailureType,
            reason: input.execution.submitResult.success
              ? (probePassed ? successReason : partialReason)
              : (input.execution.submitResult.errorMessage || '提交未成功'),
          };
        }
        if (!input.statusAvailable) {
          return {
            ...item,
            status: 'skipped',
            reachable: false,
            usable: false,
            reason: '当前流程未定义状态查询链路',
          };
        }
        if (!input.execution.submitResult.success) {
          return {
            ...item,
            status: 'skipped',
            reachable: false,
            usable: false,
            reason: '提交未成功，未执行状态查询',
          };
        }
        return {
          ...item,
          status: input.queryResult?.packet.success && hasBusinessRecord ? 'passed' : 'skipped',
          reachable: true,
          usable: Boolean(input.queryResult?.packet.success && hasBusinessRecord),
          reason: input.queryResult?.packet.success
            ? (hasBusinessRecord ? '状态查询已执行并确认业务记录存在' : '状态查询已执行，但未确认业务记录存在')
            : '未获取到状态查询结果',
        };
      }),
    };
  }

  private summarizeProbeAttempts(
    probeAttempts: BootstrapRuntimeProbeAttempt[] | undefined,
    llmAssistUsed: boolean,
  ): NonNullable<BootstrapRuntimeProbeResult['probeSummary']> | undefined {
    const attempts = Array.isArray(probeAttempts) ? probeAttempts : [];
    if (attempts.length === 0 && !llmAssistUsed) {
      return undefined;
    }
    const confirmedDynamic = attempts.some((attempt) =>
      attempt.phase === 'status_query'
      && attempt.strategy === 'dynamic_query_status'
      && attempt.confirmed === true,
    );
    const confirmedDeclared = attempts.some((attempt) =>
      attempt.phase === 'status_query'
      && attempt.strategy === 'declared_query_status'
      && attempt.confirmed === true,
    );
    const confirmedFieldProbe = attempts.some((attempt) =>
      attempt.phase === 'field_probe'
      && attempt.confirmed === true,
    );
    return {
      totalAttempts: attempts.length,
      submitAttempts: attempts.filter((attempt) => attempt.phase === 'submit').length,
      fieldProbeAttempts: attempts.filter((attempt) => attempt.phase === 'field_probe').length,
      statusQueryAttempts: attempts.filter((attempt) => attempt.phase === 'status_query').length,
      llmAssistUsed,
      confirmedBy: confirmedDynamic
        ? 'dynamic_query_status'
        : confirmedDeclared
          ? 'declared_query_status'
          : confirmedFieldProbe
            ? 'field_probe'
          : null,
    };
  }

  private buildFieldProbeResults(
    declaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']>,
    mergedDeclaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']>,
    extractedValues: Record<string, any> | null,
    runtimeFieldContracts: RuntimeFieldContract[],
    formData: Record<string, any>,
    submitResult: DeliverySubmitExecutionResult['submitResult'],
    queryResult: DeliveryStatusExecutionResult | null,
    runtimeFieldProbeAttempts: PageFlowFieldProbeAttempt[],
    probeAttempts?: BootstrapRuntimeProbeAttempt[],
  ): BootstrapRuntimeFieldProbeResult[] {
    const mergedByFieldKey = new Map(
      mergedDeclaredFieldCoverage.map((item) => [item.fieldKey, item]),
    );
    const submitBusinessConfirmed = hasConfirmedSubmitNetworkBusinessTruth(submitResult);
    const fieldOutcomes = extractedValues && typeof extractedValues.fieldOutcomes === 'object' && !Array.isArray(extractedValues.fieldOutcomes)
      ? extractedValues.fieldOutcomes as Record<string, any>
      : {};
    const contractByIdentity = this.buildRuntimeFieldContractIdentityIndex(runtimeFieldContracts);

    return declaredFieldCoverage.map((declared) => {
      const merged = mergedByFieldKey.get(declared.fieldKey) || declared;
      const attemptSummary = this.summarizeRuntimeFieldProbeAttempts(runtimeFieldProbeAttempts, declared);
      const queueProbeEvidence = this.summarizeQueueFieldProbeEvidence(probeAttempts, declared);
      if (declared.runtimeCandidateOnly === true) {
        const interactionProtocol = this.resolveRuntimeFieldInteractionProtocol(null, null, declared.controlType, null);
        const readbackProtocol = this.resolveRuntimeFieldReadbackProtocol(null, null, declared.controlType, null);
        return {
          fieldKey: declared.fieldKey,
          label: declared.label || null,
          required: declared.required === true,
          role: declared.role || null,
          declaredControlType: declared.controlType || null,
          probeStatus: 'skipped',
          controlFamily: this.inferRuntimeControlFamily(null, null, declared.controlType),
          interactionProtocol,
          readbackProtocol,
          strategyTried: null,
          verifyStrategy: null,
          matchedRuntimeFieldKey: null,
          outcomeState: null,
          readbackVerified: false,
          requestBound: false,
          systemResolved: false,
          readonlyResolved: false,
          requestVerified: false,
          businessVerified: false,
          requestPath: null,
          readbackPath: null,
          evidence: Array.from(new Set(Array.isArray(declared.evidence) ? declared.evidence : [])),
          runtimeAttemptCount: attemptSummary.total,
          runtimeFailedAttemptCount: attemptSummary.failed,
          runtimeLastAttempt: attemptSummary.lastAttempt,
          runtimeFailureKinds: attemptSummary.failureKinds,
          runtimeExhaustedProtocols: attemptSummary.exhaustedProtocols,
          runtimeExhaustedTargets: attemptSummary.exhaustedTargets,
          blockingReason: 'runtime_candidate_only',
          nextProbePlan: {
            objective: 'none',
            needsLlm: false,
            requiredEvidence: [],
          },
        } satisfies BootstrapRuntimeFieldProbeResult;
      }

      const outcome = this.resolveFieldOutcome(fieldOutcomes, declared);
      const outcomeAligned = this.isRuntimeFieldOutcomeAlignedWithDeclaredField(outcome, declared);
      const alignedOutcome = outcomeAligned ? outcome : null;
      const outcomeState = String(outcome?.state || '').trim() || null;
      const contract = this.findRuntimeFieldContractByDeclaredField(contractByIdentity, declared, alignedOutcome);
      const contractAligned = Boolean(
        contract
        && this.isRuntimeFieldContractAlignedWithDeclaredField(contract, declared, alignedOutcome),
      );
      const contractEvidence = contractAligned && Array.isArray(contract?.evidence)
        ? contract.evidence.map((item) => String(item || '').trim()).filter(Boolean)
        : [];
      const declaredEvidence = Array.isArray(merged.evidence)
        ? merged.evidence.map((item) => String(item || '').trim()).filter(Boolean)
        : [];
      const outcomeEvidence = outcomeState
        ? [`outcome_${outcomeState}`]
        : [];
      const requestedValue = this.resolveDeclaredFieldProbeValue(declared, formData, alignedOutcome, contractAligned ? contract : null);
      const requestEvidence = this.findFieldValueEvidenceInSubmitRequest({
        declared,
        contract: contractAligned ? contract : null,
        outcome: alignedOutcome,
        requestedValue,
        submitResult,
      });
      const businessEvidence = this.findFieldValueEvidenceInStatusReadback({
        declared,
        contract: contractAligned ? contract : null,
        outcome: alignedOutcome,
        requestedValue,
        queryResult,
      });
      const optionBindings = this.mergeRuntimeFieldOptionBindings(
        contractAligned ? contract?.options : undefined,
        queueProbeEvidence.optionBindings,
      );
      const optionRequestVerified = this.areRuntimeOptionBindingsRequestVerified(optionBindings, requestedValue);
      const requestVerified = requestEvidence.verified || optionRequestVerified;
      const businessVerified = businessEvidence.verified
        || queueProbeEvidence.businessVerified
        || (requestVerified && submitBusinessConfirmed);
      const weakOutcomeReadback = this.isWeakLabelEchoReadbackOutcome(alignedOutcome, declared);
      const weakContractReadback = this.isWeakLabelEchoReadbackContract(contractAligned ? contract : null, declared, requestedValue);
      const sharedSelectorConflict = this.hasSharedRuntimeSelectorConflict(
        this.resolveRuntimeFieldConflictIdentity(contractAligned ? contract : null, alignedOutcome, attemptSummary),
        declared.fieldKey,
        declaredFieldCoverage,
        fieldOutcomes,
        contractByIdentity,
      );
      const weakUiReadbackSelector = this.isWeakRuntimeUiReadbackSelector(
        this.resolveRuntimeSelectorForConflict(contractAligned ? contract : null, alignedOutcome),
      );
      const stableRuntimeActualIdentity = this.hasStableRuntimeActualIdentity(
        contractAligned ? contract : null,
        alignedOutcome,
        declared,
      );
      const outcomeReadbackVerified = alignedOutcome?.readbackVerified === true && !weakOutcomeReadback;
      const contractReadbackVerified = contractAligned && !weakContractReadback && (
        contract?.readbackVerified === true
        || contract?.verificationStatus === 'readback_verified'
        || contract?.verificationStatus === 'business_verified'
        || contract?.truthLevel === 'readback_verified'
        || contract?.truthLevel === 'business_verified'
        || contractEvidence.includes('readback_verified')
      );
      const uiReadbackVerified = Boolean(
        queueProbeEvidence.readbackVerified
        || outcomeReadbackVerified
        || contractReadbackVerified
      );
      const readbackVerified = Boolean(
        businessVerified
        || queueProbeEvidence.readbackVerified
        || (uiReadbackVerified && (
          stableRuntimeActualIdentity
          || (!sharedSelectorConflict && !weakUiReadbackSelector)
        )),
      );
      const requestBound = Boolean(
        contractEvidence.includes('request_binding')
        || requestVerified
        || queueProbeEvidence.requestVerified
        || String(alignedOutcome?.requestFieldName || alignedOutcome?.actualFieldName || alignedOutcome?.fieldName || '').trim(),
      );
      const systemResolved = Boolean(
        outcomeAligned && outcomeState === 'system_derived'
        || contractEvidence.includes('system_derived')
        || contract?.verificationStatus === 'system_resolved'
        || contract?.controlFamily === 'system_derived'
      );
      const readonlyResolved = Boolean(
        outcomeAligned && outcomeState === 'readonly'
        || contractEvidence.includes('readonly')
        || contract?.controlFamily === 'readonly'
      );
      const verified = Boolean(
        readbackVerified
        || systemResolved
        || readonlyResolved
        || (
          requestVerified
          && businessVerified
        ),
      );
      const misalignedOutcome = Boolean(outcome && !outcomeAligned);
      const unresolvedOutcome = Boolean(outcomeAligned && outcomeState === 'unresolved');
      const status: BootstrapRuntimeFieldProbeResult['probeStatus'] = verified
        ? 'verified'
        : (misalignedOutcome || unresolvedOutcome)
          ? 'blocked'
          : 'needs_probe';
      const controlFamily = this.inferRuntimeControlFamily(contractAligned ? contract : null, alignedOutcome, declared.controlType);
      const writeContract = this.resolveRuntimeFieldWriteContract(
        contractAligned ? contract : null,
        alignedOutcome,
        requestEvidence.path || null,
      );
      const readbackContract = this.resolveRuntimeFieldReadbackContract(
        contractAligned ? contract : null,
        alignedOutcome,
        businessEvidence.path || null,
      );
      const interactionProtocol = this.resolveRuntimeFieldInteractionProtocol(contractAligned ? contract : null, alignedOutcome, declared.controlType, controlFamily);
      const readbackProtocol = this.resolveRuntimeFieldReadbackProtocol(contractAligned ? contract : null, alignedOutcome, declared.controlType, controlFamily);
      const evidence = Array.from(new Set([
        ...declaredEvidence,
        ...contractEvidence,
        ...outcomeEvidence,
        ...(attemptSummary.total > 0 ? ['runtime_field_probe_attempted'] : []),
        ...attemptSummary.failureKinds.map((kind) => `runtime_field_probe_${kind}`),
        ...(requestVerified ? ['field_probe_request_verified'] : []),
        ...(businessVerified ? ['field_probe_business_verified'] : []),
        ...(readbackVerified ? ['field_probe_readback_verified'] : []),
        ...(queueProbeEvidence.requestVerified ? ['field_probe_queue_request_verified'] : []),
        ...(queueProbeEvidence.businessVerified ? ['field_probe_queue_business_verified'] : []),
        ...(queueProbeEvidence.readbackVerified ? ['field_probe_queue_readback_verified'] : []),
        ...(optionRequestVerified ? ['field_probe_option_bindings_verified'] : []),
        ...(requestBound ? ['field_probe_request_bound'] : []),
        ...(systemResolved ? ['field_probe_system_resolved'] : []),
        ...(readonlyResolved ? ['field_probe_readonly_resolved'] : []),
        ...(misalignedOutcome ? ['field_probe_misaligned_outcome'] : []),
      ]));
      if (contractAligned && contract && (requestVerified || businessVerified)) {
        contract.requestedValue = contract.requestedValue || this.normalizeProbeComparableValue(requestedValue) || undefined;
        contract.readbackValue = contract.readbackValue || this.normalizeProbeComparableValue(businessEvidence.value) || undefined;
        contract.readbackPath = contract.readbackPath || businessEvidence.path || undefined;
        contract.readbackVerified = contract.readbackVerified === true || businessVerified;
        contract.truthLevel = businessVerified ? 'business_verified' : contract.truthLevel;
        contract.verificationStatus = businessVerified
          ? 'business_verified'
          : requestVerified ? 'request_verified' : contract.verificationStatus;
        contract.evidence = Array.from(new Set([
          ...(contract.evidence || []),
          ...(requestVerified ? ['request_binding' as const] : []),
          ...(businessVerified ? ['readback_verified' as const] : []),
        ]));
      }
      const blockingReason = this.resolveFieldProbeBlockingReason({
        status,
        outcome,
        outcomeAligned,
        outcomeState,
        contract,
        requestBound,
        readbackVerified,
        systemResolved,
        readonlyResolved,
        interactionProtocol,
        readbackProtocol,
        attemptSummary,
      });
      const matchedRuntimeFieldKey = contractAligned
        ? contract?.fieldKey || null
        : outcomeAligned
          ? String(outcome?.actualFieldKey || outcome?.requestFieldKey || '').trim() || null
          : requestVerified
            ? declared.fieldKey
            : null;

      return {
        fieldKey: declared.fieldKey,
        label: declared.label || null,
        required: declared.required === true,
        role: declared.role || null,
        declaredControlType: declared.controlType || null,
        probeStatus: status,
        controlFamily,
        writeContract,
        readbackContract,
        interactionProtocol,
        readbackProtocol,
        strategyTried: this.inferRuntimeProbeStrategy(contractAligned ? contract : null, alignedOutcome, controlFamily),
        verifyStrategy: this.inferRuntimeVerifyStrategy(contractAligned ? contract : null, {
          readbackVerified,
          requestBound,
          systemResolved,
          readonlyResolved,
          evidence,
          outcomeState,
        }),
        matchedRuntimeFieldKey,
        outcomeState,
        uiReadbackVerified,
        readbackVerified,
        requestVerified: requestVerified || queueProbeEvidence.requestVerified,
        businessVerified: businessVerified || queueProbeEvidence.businessVerified,
        requestPath: requestEvidence.path || queueProbeEvidence.requestPath || null,
        readbackPath: businessEvidence.path || queueProbeEvidence.readbackPath || null,
        optionBindings: optionBindings.length > 0 ? optionBindings : undefined,
        requestBound,
        systemResolved,
        readonlyResolved,
        evidence,
        runtimeAttemptCount: attemptSummary.total,
        runtimeFailedAttemptCount: attemptSummary.failed,
        runtimeLastAttempt: attemptSummary.lastAttempt,
        runtimeFailureKinds: attemptSummary.failureKinds,
        runtimeExhaustedProtocols: attemptSummary.exhaustedProtocols,
        runtimeExhaustedTargets: attemptSummary.exhaustedTargets,
        blockingReason,
        nextProbePlan: this.buildNextFieldProbePlan({
          status,
          declared,
          contract: contractAligned ? contract : null,
          outcome: alignedOutcome,
          controlFamily,
          interactionProtocol,
          readbackProtocol,
          requestBound,
          readbackVerified,
          systemResolved,
          readonlyResolved,
          attemptSummary,
        }),
      } satisfies BootstrapRuntimeFieldProbeResult;
    });
  }

  private summarizeFieldProbeResults(
    results: BootstrapRuntimeFieldProbeResult[],
  ): BootstrapRuntimeFieldProbeSummary {
    const hardResults = results.filter((item) => item.probeStatus !== 'skipped');
    return {
      totalFields: results.length,
      hardFields: hardResults.length,
      verifiedFields: results.filter((item) => item.probeStatus === 'verified').length,
      needsProbeFields: results.filter((item) => item.probeStatus === 'needs_probe').length,
      blockedFields: results.filter((item) => item.probeStatus === 'blocked').length,
      skippedFields: results.filter((item) => item.probeStatus === 'skipped').length,
      readbackVerifiedFields: results.filter((item) => item.readbackVerified === true).length,
      requestVerifiedFields: results.filter((item) => item.requestVerified === true).length,
      businessVerifiedFields: results.filter((item) => item.businessVerified === true).length,
      requestBoundOnlyFields: hardResults.filter((item) =>
        item.requestBound === true
        && item.requestVerified !== true
        && item.businessVerified !== true
        && item.readbackVerified !== true
        && item.systemResolved !== true
        && item.readonlyResolved !== true).length,
      unverifiedHardFieldKeys: hardResults
        .filter((item) => item.probeStatus !== 'verified')
        .map((item) => item.fieldKey),
    };
  }

  private buildFieldContractArtifacts(
    fieldProbeResults: BootstrapRuntimeFieldProbeResult[],
    runtimeFieldContracts: RuntimeFieldContract[],
  ): BootstrapRuntimeFieldContractArtifact[] {
    const contractByIdentity = this.buildRuntimeFieldContractIdentityIndex(runtimeFieldContracts);
    return (Array.isArray(fieldProbeResults) ? fieldProbeResults : []).map((probe) => {
      const contract = this.findRuntimeFieldContractByDeclaredField(contractByIdentity, {
        fieldKey: probe.fieldKey,
        label: probe.label || null,
      }, null);
      return {
        fieldKey: probe.fieldKey,
        label: probe.label || null,
        required: probe.required === true,
        role: probe.role || null,
        declaredControlType: probe.declaredControlType || null,
        controlFamily: probe.controlFamily || contract?.controlFamily || null,
        interactionProtocol: probe.interactionProtocol || contract?.interactionProtocol || null,
        readbackProtocol: probe.readbackProtocol || contract?.readbackProtocol || null,
        verificationStatus: probe.probeStatus,
        truthLevel: contract?.truthLevel || null,
        requestPath: probe.requestPath || null,
        readbackPath: probe.readbackPath || null,
        writeContract: probe.writeContract || contract?.writeContract || null,
        readbackContract: probe.readbackContract || contract?.readbackContract || null,
        optionBindings: Array.isArray(probe.optionBindings) && probe.optionBindings.length > 0
          ? probe.optionBindings
          : Array.isArray(contract?.options) && contract.options.length > 0
            ? contract.options
            : undefined,
        requestBound: probe.requestBound === true,
        readbackVerified: probe.readbackVerified === true,
        requestVerified: probe.requestVerified === true,
        businessVerified: probe.businessVerified === true,
        systemResolved: probe.systemResolved === true,
        readonlyResolved: probe.readonlyResolved === true,
        matchedRuntimeFieldKey: probe.matchedRuntimeFieldKey || contract?.fieldKey || null,
        outcomeState: probe.outcomeState || null,
        evidence: [...probe.evidence],
        blockingReason: probe.blockingReason || null,
        dependencies: [],
      };
    });
  }

  private buildFlowBlueprintArtifact(input: {
    execution: DeliverySubmitExecutionResult;
    processCode: string;
    processName: string;
    runtimeFieldContracts: RuntimeFieldContract[];
    fieldProbeResults: BootstrapRuntimeFieldProbeResult[];
  }): BootstrapRuntimeFlowBlueprintArtifact | null {
    const definition = this.resolveDefinitionFromExecution(input.execution);
    if (!definition) {
      return null;
    }
    const orderedFieldKeys = Array.isArray(definition.fields)
      ? definition.fields
          .map((field: any) => String(field?.key || '').trim())
          .filter(Boolean)
      : [];
    const verifiedFieldKeys = (Array.isArray(input.fieldProbeResults) ? input.fieldProbeResults : [])
      .filter((item) => item.probeStatus === 'verified')
      .map((item) => item.fieldKey);
    const unresolvedFieldKeys = (Array.isArray(input.fieldProbeResults) ? input.fieldProbeResults : [])
      .filter((item) => item.probeStatus !== 'verified')
      .map((item) => item.fieldKey);
    return {
      processCode: input.processCode || String(definition.processCode || '').trim(),
      processName: input.processName || String(definition.processName || '').trim(),
      accessMode: 'page_flow',
      orderedFieldKeys,
      verifiedFieldKeys,
      unresolvedFieldKeys,
      definition,
      uiHints: {
        pageFlowDefinition: definition,
      },
    };
  }

  private resolveRuntimeFieldProbeAttempts(
    execution: DeliverySubmitExecutionResult,
  ): PageFlowFieldProbeAttempt[] {
    const metadata = this.asRecord(execution.submitResult?.metadata);
    const preflight = this.asRecord(metadata.preflight);
    const candidates = [
      metadata.fieldProbeAttempts,
      preflight.fieldProbeAttempts,
      this.asRecord(preflight.extractedValues).fieldProbeAttempts,
      this.asRecord(metadata.extractedValues).fieldProbeAttempts,
      this.asRecord(execution.packet?.evidence).fieldProbeAttempts,
      this.asRecord(execution.packet?.output).fieldProbeAttempts,
    ];
    for (const candidate of candidates) {
      if (Array.isArray(candidate) && candidate.length > 0) {
        return candidate
          .map((item) => this.normalizeRuntimeFieldProbeAttempt(item))
          .filter((item): item is PageFlowFieldProbeAttempt => Boolean(item));
      }
    }
    return [];
  }

  private normalizeRuntimeFieldProbeAttempt(value: unknown): PageFlowFieldProbeAttempt | null {
    const record = this.asRecord(value);
    const fieldKey = String(record.fieldKey || '').trim();
    if (!fieldKey) {
      return null;
    }
    return {
      fieldKey,
      label: String(record.label || '').trim() || undefined,
      selector: String(record.selector || '').trim() || undefined,
      elementRef: String(record.elementRef || '').trim() || undefined,
      controlFamily: String(record.controlFamily || '').trim() || undefined,
      protocol: String(record.protocol || '').trim() || undefined,
      phase: String(record.phase || '').trim() || undefined,
      failureKind: String(record.failureKind || '').trim() || undefined,
      success: record.success === true,
      reason: String(record.reason || '').trim() || undefined,
      requestedValue: String(record.requestedValue || '').trim() || undefined,
      readbackValue: String(record.readbackValue || '').trim() || undefined,
      at: String(record.at || '').trim() || undefined,
    };
  }

  private summarizeRuntimeFieldProbeAttempts(
    attempts: PageFlowFieldProbeAttempt[],
    declared: {
      fieldKey: string;
      label?: string | null;
    },
  ) {
    const matchingAttempts = (Array.isArray(attempts) ? attempts : [])
      .filter((attempt) => this.runtimeFieldProbeAttemptMatchesDeclared(attempt, declared));
    const failedAttempts = matchingAttempts.filter((attempt) => attempt.success !== true);
    const failureKinds = this.dedupeStrings(
      failedAttempts.map((attempt) => attempt.failureKind || '').filter(Boolean),
    );
    const exhaustedProtocols = this.dedupeStrings(
      failedAttempts
        .map((attempt) => String(attempt.protocol || '').trim())
        .filter(Boolean),
    );
    return {
      total: matchingAttempts.length,
      failed: failedAttempts.length,
      lastAttempt: matchingAttempts[matchingAttempts.length - 1] || null,
      failureKinds,
      exhaustedProtocols,
      exhaustedTargets: failedAttempts.map((attempt) => ({
        protocol: String(attempt.protocol || '').trim() || null,
        selector: String(attempt.selector || '').trim() || null,
        elementRef: String(attempt.elementRef || '').trim() || null,
      })).filter((target) => target.protocol || target.selector || target.elementRef),
      hasTimeout: failureKinds.includes('timeout'),
      hasLocatorFailure: failureKinds.includes('locator_failed'),
      hasProtocolFailure: failureKinds.includes('protocol_failed'),
      hasReadbackFailure: failureKinds.includes('readback_failed'),
    };
  }

  private summarizeQueueFieldProbeEvidence(
    probeAttempts: BootstrapRuntimeProbeAttempt[] | undefined,
    declared: {
      fieldKey: string;
      label?: string | null;
    },
  ) {
    const matchingAttempts = (Array.isArray(probeAttempts) ? probeAttempts : [])
      .filter((attempt) => attempt.phase === 'field_probe')
      .filter((attempt) => this.queueFieldProbeAttemptMatchesDeclared(attempt, declared));
    const lastConfirmed = [...matchingAttempts]
      .reverse()
      .find((attempt) => attempt.confirmed === true);
    const lastDetails = lastConfirmed
      ? this.asRecord(lastConfirmed.details)
      : {};
    const optionBindings = Array.isArray(lastDetails.optionBindings)
      ? lastDetails.optionBindings
      : [];
    const optionRequestVerified = optionBindings.length > 0
      && optionBindings.every((binding: any) => String(binding?.requestPath || '').trim());
    return {
      confirmed: Boolean(lastConfirmed),
      requestVerified: lastDetails.requestVerified === true || optionRequestVerified,
      readbackVerified: lastDetails.readbackVerified === true,
      businessVerified: lastDetails.businessVerified === true
        || (lastDetails.queryPacketSuccess === true && lastDetails.readbackVerified === true)
        || (optionRequestVerified && lastDetails.submitSuccess === true),
      requestPath: String(lastDetails.requestPath || '').trim() || null,
      readbackPath: String(lastDetails.readbackPath || '').trim() || null,
      optionBindings,
    };
  }

  private queueFieldProbeAttemptMatchesDeclared(
    attempt: BootstrapRuntimeProbeAttempt,
    declared: {
      fieldKey: string;
      label?: string | null;
    },
  ) {
    const details = this.asRecord(attempt.details);
    const declaredIdentities = this.dedupeStrings([
      declared.fieldKey,
      declared.label,
    ]);
    const attemptIdentities = this.dedupeStrings([
      String(details.fieldKey || '').trim(),
      String(details.label || '').trim(),
    ]);
    return attemptIdentities.some((left) =>
      declaredIdentities.some((right) => runtimeFieldIdentitiesMatch(left, right)));
  }

  private mergeRuntimeFieldOptionBindings(
    ...groups: Array<RuntimeFieldOptionBinding[] | undefined | null>
  ): RuntimeFieldOptionBinding[] {
    const result: RuntimeFieldOptionBinding[] = [];
    const seen = new Set<string>();
    for (const group of groups) {
      if (!Array.isArray(group)) {
        continue;
      }
      for (const value of group) {
        const binding = this.normalizeRuntimeFieldOptionBinding(value);
        if (!binding) {
          continue;
        }
        const key = [
          binding.requestScope || 'body',
          binding.requestPath || '',
          binding.label || '',
          binding.value || '',
        ].join('|');
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        result.push(binding);
      }
    }
    return result;
  }

  private normalizeRuntimeFieldOptionBinding(value: unknown): RuntimeFieldOptionBinding | null {
    const record = this.asRecord(value);
    const label = String(record.label || '').trim();
    const optionValue = String(record.value || '').trim();
    const requestPath = String(record.requestPath || '').trim();
    const explicitRequestScope = ['body', 'query', 'headers'].includes(String(record.requestScope || '').trim())
      ? String(record.requestScope).trim() as 'body' | 'query' | 'headers'
      : null;
    const evidence = Array.isArray(record.evidence)
      ? record.evidence
          .map((item) => String(item || '').trim())
          .filter((item): item is RuntimeFieldOptionBinding['evidence'][number] =>
            item === 'dom_binding'
            || item === 'request_binding'
            || item === 'readback_verified'
            || item === 'format_verified'
            || item === 'option_binding'
            || item === 'upload_binding'
            || item === 'system_derived'
            || item === 'readonly')
      : [];
    if (!label && !optionValue && !requestPath) {
      return null;
    }
    return {
      label: label || null,
      value: optionValue || null,
      requestScope: explicitRequestScope || (requestPath ? 'body' : null),
      requestPath: requestPath || null,
      requestValue: String(record.requestValue || record.selectedValue || '').trim() || null,
      selectedValue: String(record.selectedValue || record.requestValue || '').trim() || null,
      unselectedValue: record.unselectedValue === undefined || record.unselectedValue === null
        ? null
        : String(record.unselectedValue).trim(),
      verified: typeof record.verified === 'boolean' ? record.verified : undefined,
      evidence: Array.from(new Set(evidence)),
    };
  }

  private areRuntimeOptionBindingsRequestVerified(
    optionBindings: RuntimeFieldOptionBinding[],
    requestedValue: unknown,
  ) {
    const requestedValues = this.normalizeRuntimeRequestedOptionValues(requestedValue);
    if (requestedValues.length === 0 || optionBindings.length === 0) {
      return false;
    }
    return requestedValues.every((requested) =>
      optionBindings.some((binding) =>
        String(binding.requestPath || '').trim()
        && this.runtimeOptionBindingMatchesRequestedValue(binding, requested)));
  }

  private normalizeRuntimeRequestedOptionValues(value: unknown): string[] {
    const values: string[] = [];
    const push = (entry: unknown) => {
      if (entry === undefined || entry === null) {
        return;
      }
      if (Array.isArray(entry)) {
        entry.forEach(push);
        return;
      }
      if (entry && typeof entry === 'object') {
        const record = entry as Record<string, unknown>;
        push(record.value ?? record.label ?? record.name ?? record.text);
        return;
      }
      String(entry)
        .split(/[,\n，、;；|]/g)
        .map((item) => item.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .forEach((item) => values.push(item));
    };
    push(value);
    return this.dedupeStrings(values);
  }

  private runtimeOptionBindingMatchesRequestedValue(
    binding: RuntimeFieldOptionBinding,
    requestedValue: string,
  ) {
    const requested = this.normalizeRuntimeOptionComparable(requestedValue);
    if (!requested) {
      return false;
    }
    return [
      binding.label,
      binding.value,
    ]
      .map((value) => this.normalizeRuntimeOptionComparable(value))
      .filter(Boolean)
      .some((alias) =>
        alias === requested
        || alias.includes(requested)
        || requested.includes(alias));
  }

  private normalizeRuntimeOptionComparable(value: unknown) {
    return String(value ?? '')
      .replace(/\s+/g, '')
      .trim()
      .toLowerCase();
  }

  private resolveRuntimeFieldConflictIdentity(
    contract: RuntimeFieldContract | null,
    outcome: Record<string, any> | null,
    attemptSummary?: ReturnType<BootstrapRuntimeProbeValidationService['summarizeRuntimeFieldProbeAttempts']>,
  ) {
    return {
      selector: this.resolveRuntimeSelectorForConflict(contract, outcome),
      elementRef: String((outcome as any)?.actualElementRef || (outcome as any)?.elementRef || (contract as any)?.elementRef || attemptSummary?.lastAttempt?.elementRef || '').trim() || null,
      fieldId: String(contract?.id || outcome?.actualFieldId || outcome?.fieldId || '').trim() || null,
      fieldName: String(contract?.name || outcome?.actualFieldName || outcome?.fieldName || '').trim() || null,
    };
  }

  private runtimeFieldProbeAttemptMatchesDeclared(
    attempt: PageFlowFieldProbeAttempt,
    declared: {
      fieldKey: string;
      label?: string | null;
    },
  ) {
    const declaredIdentities = this.dedupeStrings([
      declared.fieldKey,
      declared.label,
    ]);
    const attemptIdentities = this.dedupeStrings([
      attempt.fieldKey,
      attempt.label,
    ]);
    return attemptIdentities.some((left) =>
      declaredIdentities.some((right) => runtimeFieldIdentitiesMatch(left, right)));
  }

  private mergeProbeVerifiedFieldContracts(
    runtimeFieldContracts: RuntimeFieldContract[],
    fieldProbeResults: BootstrapRuntimeFieldProbeResult[],
    declaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']>,
  ): RuntimeFieldContract[] {
    const next = [...runtimeFieldContracts];
    const contractByFieldKey = new Map(
      next.map((contract) => [String(contract.fieldKey || '').trim(), contract] as const)
        .filter(([fieldKey]) => Boolean(fieldKey)),
    );
    const declaredByFieldKey = new Map(
      declaredFieldCoverage
        .map((field) => [String(field.fieldKey || '').trim(), field] as const)
        .filter(([fieldKey]) => Boolean(fieldKey)),
    );

    for (const probe of fieldProbeResults) {
      if (probe.probeStatus !== 'verified') {
        continue;
      }
      const fieldKey = String(probe.fieldKey || '').trim();
      if (!fieldKey) {
        continue;
      }
      const declared = declaredByFieldKey.get(fieldKey);
      const existing = contractByFieldKey.get(fieldKey);
      const optionBindings = this.mergeRuntimeFieldOptionBindings(
        existing?.options,
        probe.optionBindings,
      );
      const hasOptionBindings = optionBindings.length > 0;
      const requestPatch = probe.requestVerified === true && probe.requestPath
        ? this.toNetworkVerifiedRequestPatch(probe.requestPath, fieldKey)
        : null;
      const evidence = Array.from(new Set([
        ...(existing?.evidence || []),
        ...(probe.requestVerified === true ? ['request_binding' as const] : []),
        ...(hasOptionBindings ? ['option_binding' as const, 'request_binding' as const] : []),
        ...((probe.readbackVerified === true || probe.businessVerified === true) ? ['readback_verified' as const] : []),
        ...(probe.systemResolved === true ? ['system_derived' as const] : []),
        ...(probe.readonlyResolved === true ? ['readonly' as const] : []),
      ]));
      const requestPatches = requestPatch
        ? this.mergeRuntimeRequestPatches(existing?.requestPatches, [requestPatch])
        : this.mergeRuntimeRequestPatches(existing?.requestPatches, []);
      const merged: RuntimeFieldContract = {
        ...(existing || {
          fieldKey,
          source: 'field_outcomes' as const,
          evidence: [],
        }),
        fieldKey,
        label: existing?.label || probe.label || declared?.label || undefined,
        controlFamily: existing?.controlFamily || probe.controlFamily || undefined,
        probeStrategy: existing?.probeStrategy || this.normalizeProbeStrategyForContract(probe.strategyTried),
        verifyStrategy: existing?.verifyStrategy
          || this.normalizeVerifyStrategyForContract(probe.verifyStrategy)
          || (probe.businessVerified === true ? 'business_query' : undefined)
          || (probe.readonlyResolved === true ? 'system_state' : undefined)
          || (probe.systemResolved === true ? 'system_state' : undefined)
          || 'dom_readback',
        requestPatches,
        writeContract: existing?.writeContract || {
          mode: requestPatch ? 'request_patch' : (probe.writeContract?.mode || 'dom'),
          target: {
            selector: existing?.selector || null,
            id: existing?.id || null,
            name: existing?.name || null,
            requestFieldName: requestPatch
              ? requestPatch.path.split('.').pop() || null
              : probe.writeContract?.target?.requestFieldName || null,
          },
          interactionProtocol: existing?.interactionProtocol || probe.interactionProtocol || 'direct_input',
          requestPatches,
          valueSource: 'declared_input',
          verified: true,
          verifiedBy: requestPatch ? 'request_binding' : 'runtime_outcome',
        },
        readbackContract: existing?.readbackContract || {
          mode: probe.readbackContract?.mode
            || (probe.businessVerified === true ? 'business_query' : 'structured_value'),
          target: {
            selector: existing?.selector || null,
            id: existing?.id || null,
            name: existing?.name || null,
            readbackPath: probe.readbackPath || null,
          },
          readbackProtocol: existing?.readbackProtocol || probe.readbackProtocol || 'structured_value',
          verifyStrategy: existing?.verifyStrategy
            || this.normalizeVerifyStrategyForContract(probe.verifyStrategy)
            || (probe.businessVerified === true ? 'business_query' : 'dom_readback'),
          verified: probe.readbackVerified === true || probe.businessVerified === true || probe.systemResolved === true || probe.readonlyResolved === true,
          verifiedBy: probe.businessVerified === true
            ? 'business_query'
            : probe.readbackVerified === true
              ? 'dom_readback'
              : probe.systemResolved === true || probe.readonlyResolved === true
                ? 'runtime_outcome'
                : 'unknown',
        },
        requestedValue: existing?.requestedValue || undefined,
        readbackValue: existing?.readbackValue || this.normalizeProbeComparableValue(probe.runtimeLastAttempt?.readbackValue) || undefined,
        readbackPath: existing?.readbackPath || probe.readbackPath || undefined,
        readbackVerified: probe.readbackVerified === true || probe.businessVerified === true,
        options: hasOptionBindings ? optionBindings : existing?.options,
        truthLevel: probe.businessVerified === true
          ? 'business_verified'
          : probe.readbackVerified === true
            ? 'readback_verified'
            : probe.requestVerified === true
              ? 'request_verified'
              : probe.systemResolved === true || probe.readonlyResolved === true
                ? 'readback_verified'
                : existing?.truthLevel,
        verificationStatus: probe.businessVerified === true
          ? 'business_verified'
          : probe.readbackVerified === true
            ? 'readback_verified'
            : probe.requestVerified === true
              ? 'request_verified'
              : probe.systemResolved === true || probe.readonlyResolved === true
                ? 'system_resolved'
                : existing?.verificationStatus,
        evidence,
        filled: true,
        interactionProtocol: existing?.interactionProtocol || probe.interactionProtocol || undefined,
        readbackProtocol: existing?.readbackProtocol || probe.readbackProtocol || undefined,
      };
      if (!merged.requestedValue) {
        merged.requestedValue = this.resolveProbeRequestedValueFromProbe(probe);
      }
      if (existing) {
        Object.assign(existing, merged);
      } else {
        next.push(merged);
        contractByFieldKey.set(fieldKey, merged);
      }
    }

    return next;
  }

  private resolveProbeRequestedValueFromProbe(
    probe: BootstrapRuntimeFieldProbeResult,
  ) {
    const fromWriteContract = this.asRecord(probe.writeContract).requestedValue;
    const fromLastAttempt = this.asRecord(probe.runtimeLastAttempt).requestedValue;
    const value = fromWriteContract ?? fromLastAttempt;
    const normalized = this.normalizeProbeComparableValue(value);
    return normalized || undefined;
  }

  private toNetworkVerifiedRequestPatch(path: string, fieldKey: string) {
    const normalized = String(path || '').trim();
    if (!normalized) {
      return null;
    }
    const parts = normalized.split('.');
    const scopeCandidate = parts[0];
    if (scopeCandidate !== 'body' && scopeCandidate !== 'query' && scopeCandidate !== 'headers') {
      return null;
    }
    const scope = scopeCandidate === 'query' || scopeCandidate === 'headers' ? scopeCandidate : 'body';
    const requestPath = parts.slice(1).join('.');
    if (!requestPath || requestPath === '$') {
      return null;
    }
    return {
      scope,
      path: requestPath,
      source: `formData.${fieldKey}`,
      transform: 'identity' as const,
    };
  }

  private mergeRuntimeRequestPatches(
    current: Array<Record<string, any>> | undefined,
    additions: Array<Record<string, any>>,
  ) {
    const seen = new Set<string>();
    return [...(Array.isArray(current) ? current : []), ...additions]
      .filter((patch) => patch && typeof patch === 'object' && !Array.isArray(patch))
      .filter((patch) => {
        const key = [
          String(patch.scope || 'body').trim(),
          String(patch.path || '').trim(),
          String(patch.source || '').trim(),
        ].join('|');
        if (!String(patch.path || '').trim() || seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      });
  }

  private normalizeProbeStrategyForContract(
    value: BootstrapRuntimeFieldProbeResult['strategyTried'],
  ): RuntimeFieldContract['probeStrategy'] | undefined {
    return value && value !== 'unknown' ? value : undefined;
  }

  private resolveRuntimeFieldInteractionProtocol(
    contract: RuntimeFieldContract | null | undefined,
    outcome: Record<string, any> | null,
    declaredControlType: string | null | undefined,
    controlFamily: RuntimeFieldContract['controlFamily'] | null | undefined,
  ): RuntimeFieldContract['interactionProtocol'] | null {
    const explicit = String(contract?.interactionProtocol || outcome?.interactionProtocol || '').trim();
    const probeStrategy = String(contract?.probeStrategy || outcome?.strategyTried || '').trim();
    const verifyStrategy = String(contract?.verifyStrategy || outcome?.verifyStrategy || '').trim();
    const actualControlType = String(
      contract?.controlFamily
      || outcome?.actualControlType
      || outcome?.actualComponentType
      || outcome?.actualControlRole
      || declaredControlType
      || '',
    ).trim().toLowerCase();
    const actualRole = String(outcome?.actualControlRole || outcome?.controlRole || '').trim().toLowerCase();
    const lowerControlFamily = String(controlFamily || '').trim().toLowerCase();
    if (lowerControlFamily === 'system_derived' || verifyStrategy === 'system_state' || outcome?.state === 'system_derived') {
      return 'system_derived';
    }
    if (lowerControlFamily === 'readonly' || verifyStrategy === 'read_only' || outcome?.state === 'readonly') {
      return 'readonly';
    }
    if (lowerControlFamily === 'file' || probeStrategy === 'upload_attach' || actualControlType.includes('file') || actualRole.includes('upload')) {
      return 'file_attachment';
    }
    if (lowerControlFamily === 'picker' || probeStrategy === 'picker_select' || actualControlType.includes('picker') || actualRole.includes('picker') || actualControlType.includes('dialog')) {
      return 'picker_dialog';
    }
    if (lowerControlFamily === 'date' || probeStrategy === 'date_input' || probeStrategy === 'date_pick' || actualControlType.includes('date') || actualControlType.includes('time')) {
      return 'date_with_format';
    }
    if (['select', 'radio', 'checkbox'].includes(lowerControlFamily) || probeStrategy === 'choice_click' || actualControlType.includes('select') || actualRole.includes('radio') || actualRole.includes('checkbox')) {
      return 'choice_group';
    }
    if (lowerControlFamily === 'table_cell' || probeStrategy === 'subtable_row' || actualControlType.includes('table') || actualRole.includes('subtable')) {
      return 'table_cell';
    }
    if (explicit) {
      return explicit as RuntimeFieldContract['interactionProtocol'];
    }
    return 'direct_input';
  }

  private resolveRuntimeFieldReadbackProtocol(
    contract: RuntimeFieldContract | null | undefined,
    outcome: Record<string, any> | null,
    declaredControlType: string | null | undefined,
    controlFamily: RuntimeFieldContract['controlFamily'] | null | undefined,
  ): RuntimeFieldContract['readbackProtocol'] | null {
    const explicit = String(contract?.readbackProtocol || outcome?.readbackProtocol || '').trim();
    const verifyStrategy = String(contract?.verifyStrategy || outcome?.verifyStrategy || '').trim();
    const lowerControlFamily = String(controlFamily || '').trim().toLowerCase();
    const actualControlType = String(
      contract?.controlFamily
      || outcome?.actualControlType
      || outcome?.actualComponentType
      || declaredControlType
      || '',
    ).trim().toLowerCase();
    if (lowerControlFamily === 'system_derived' || verifyStrategy === 'system_state' || outcome?.state === 'system_derived') {
      return 'system_state';
    }
    if (lowerControlFamily === 'readonly' || verifyStrategy === 'read_only' || outcome?.state === 'readonly') {
      return 'none';
    }
    if (lowerControlFamily === 'file' || verifyStrategy === 'uploaded_listing' || actualControlType.includes('file')) {
      return 'structured_value';
    }
    if (['select', 'radio', 'checkbox'].includes(lowerControlFamily) || verifyStrategy === 'choice_state') {
      return 'structured_choice';
    }
    if (lowerControlFamily === 'date' || actualControlType.includes('date') || actualControlType.includes('time')) {
      return 'structured_value';
    }
    if (verifyStrategy === 'hidden_value') {
      return 'hidden_value';
    }
    if (verifyStrategy === 'business_query') {
      return 'business_query';
    }
    if (explicit) {
      return explicit as RuntimeFieldContract['readbackProtocol'];
    }
    return 'structured_value';
  }

  private normalizeVerifyStrategyForContract(
    value: BootstrapRuntimeFieldProbeResult['verifyStrategy'],
  ): RuntimeFieldContract['verifyStrategy'] | undefined {
    return value && value !== 'unknown' ? value : undefined;
  }

  private resolveFieldProbeBlockingReason(input: {
    status: BootstrapRuntimeFieldProbeResult['probeStatus'];
    outcome: Record<string, any> | null;
    outcomeAligned: boolean;
    outcomeState: string | null;
    contract: RuntimeFieldContract | null;
    requestBound: boolean;
    readbackVerified: boolean;
    systemResolved: boolean;
    readonlyResolved: boolean;
    interactionProtocol?: RuntimeFieldContract['interactionProtocol'] | null;
    readbackProtocol?: RuntimeFieldContract['readbackProtocol'] | null;
    attemptSummary?: ReturnType<BootstrapRuntimeProbeValidationService['summarizeRuntimeFieldProbeAttempts']>;
  }) {
    if (input.status === 'verified' || input.status === 'skipped') {
      return null;
    }
    if (input.attemptSummary?.hasTimeout) {
      return 'runtime_field_probe_timeout';
    }
    if (input.attemptSummary?.hasLocatorFailure) {
      return 'runtime_field_locator_failed';
    }
    if (input.attemptSummary?.hasProtocolFailure) {
      return 'runtime_field_interaction_protocol_failed';
    }
    if (input.attemptSummary?.hasReadbackFailure) {
      return 'runtime_field_readback_failed';
    }
    if (input.outcome && !input.outcomeAligned) {
      return 'runtime_outcome_targets_different_control';
    }
    if (input.outcomeState === 'unresolved') {
      return String(input.outcome?.reason || '').trim() || 'runtime_field_unresolved';
    }
    if (input.requestBound && !input.readbackVerified) {
      return 'request_binding_without_readback';
    }
    if (!input.contract && !input.outcome) {
      return 'runtime_field_not_observed';
    }
    if (!input.readbackVerified && !input.systemResolved && !input.readonlyResolved) {
      return 'runtime_field_lacks_strong_verification';
    }
    return 'runtime_field_not_verified';
  }

  private buildNextFieldProbePlan(input: {
    status: BootstrapRuntimeFieldProbeResult['probeStatus'];
    declared: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']>[number];
    contract: RuntimeFieldContract | null;
    outcome: Record<string, any> | null;
    controlFamily: RuntimeFieldContract['controlFamily'] | null | undefined;
    interactionProtocol: RuntimeFieldContract['interactionProtocol'] | null | undefined;
    readbackProtocol: RuntimeFieldContract['readbackProtocol'] | null | undefined;
    requestBound: boolean;
    readbackVerified: boolean;
    systemResolved: boolean;
    readonlyResolved: boolean;
    attemptSummary?: ReturnType<BootstrapRuntimeProbeValidationService['summarizeRuntimeFieldProbeAttempts']>;
  }): BootstrapRuntimeFieldProbeResult['nextProbePlan'] {
    if (input.status === 'verified' || input.status === 'skipped') {
      return {
        objective: 'none',
        needsLlm: false,
        requiredEvidence: [],
      };
    }
    const requiredEvidence = input.requestBound && !input.readbackVerified
      ? ['readback_verified']
      : this.resolveRequiredFieldProbeEvidence(input.interactionProtocol, input.readbackProtocol, input.controlFamily);
    const objective = input.requestBound && !input.readbackVerified
      ? 'verify_written_value'
      : input.systemResolved || input.readonlyResolved
        ? 'verify_system_resolved_field'
        : 'locate_and_write_field';
    const preferredSelector = this.resolveNextProbeSelector(input.contract, input.outcome, input.declared);
    const preferredElementRef = this.resolveNextProbeElementRef(input.contract, input.outcome, input.attemptSummary);
    return {
      objective,
      needsLlm: objective === 'verify_written_value'
        ? !Boolean(input.contract?.selector || input.contract?.id || input.contract?.name || input.contract?.requestFieldName)
        : !input.contract || input.status === 'blocked' || !input.controlFamily || input.controlFamily === 'unknown',
      requiredEvidence,
      candidateHints: {
        fieldKey: input.declared.fieldKey,
        label: input.declared.label || null,
        declaredControlType: input.declared.controlType || null,
        selector: preferredSelector,
        elementRef: preferredElementRef,
        requestFieldName: input.contract?.requestFieldName || input.outcome?.requestFieldName || input.outcome?.actualFieldName || null,
        controlFamily: input.controlFamily || null,
        interactionProtocol: input.interactionProtocol || null,
        readbackProtocol: input.readbackProtocol || null,
        exhaustedProtocols: input.attemptSummary?.exhaustedProtocols || [],
        exhaustedTargets: input.attemptSummary?.exhaustedTargets || [],
        lastFailureKind: input.attemptSummary?.failureKinds[0] || null,
      },
      interactionProtocol: input.interactionProtocol || this.resolveRuntimeFieldInteractionProtocol(input.contract, input.outcome, input.declared.controlType, input.controlFamily),
      readbackProtocol: input.readbackProtocol || this.resolveRuntimeFieldReadbackProtocol(input.contract, input.outcome, input.declared.controlType, input.controlFamily),
    };
  }

  private resolveNextProbeSelector(
    contract: RuntimeFieldContract | null,
    outcome: Record<string, any> | null,
    declared: {
      label?: string | null;
      controlType?: string | null;
    },
  ) {
    const candidates = [
      String(contract?.selector || '').trim(),
      String(outcome?.actualFieldSelector || '').trim(),
      String(outcome?.selector || '').trim(),
    ].filter(Boolean);
    for (const candidate of candidates) {
      if (!this.isWeakReadbackSelectorCandidate(candidate, outcome, declared)) {
        return candidate;
      }
    }
    return null;
  }

  private resolveNextProbeElementRef(
    contract: RuntimeFieldContract | null,
    outcome: Record<string, any> | null,
    attemptSummary?: ReturnType<BootstrapRuntimeProbeValidationService['summarizeRuntimeFieldProbeAttempts']>,
  ) {
    const candidates = [
      String((outcome as any)?.elementRef || '').trim(),
      String((outcome as any)?.actualElementRef || '').trim(),
      String((contract as any)?.elementRef || '').trim(),
      String(attemptSummary?.lastAttempt?.elementRef || '').trim(),
    ].filter(Boolean);
    return candidates[0] || null;
  }

  private isWeakReadbackSelectorCandidate(
    selector: string,
    outcome: Record<string, any> | null,
    declared: {
      label?: string | null;
      controlType?: string | null;
    },
  ) {
    if (!selector) {
      return false;
    }
    if (outcome?.readbackVerified === true) {
      return false;
    }
    const readbackValue = String(outcome?.readbackValue || '').trim();
    const requestedValue = String(outcome?.requestedValue || '').trim();
    const declaredLabel = String(declared.label || '').trim();
    const controlType = String(declared.controlType || '').trim().toLowerCase();
    const normalizedReadback = readbackValue.replace(/\s+/g, '');
    const normalizedLabel = declaredLabel.replace(/\s+/g, '');
    const normalizedRequested = requestedValue.replace(/\s+/g, '');
    if (!normalizedReadback || !normalizedLabel) {
      return false;
    }
    const isLabelEcho = normalizedReadback === normalizedLabel;
    const mismatchedRequested = !normalizedRequested || normalizedReadback !== normalizedRequested;
    const formatLikeSelector = /_format$/i.test(selector) || selector.toLowerCase().includes('_format');
    if (isLabelEcho && mismatchedRequested) {
      return true;
    }
    if (formatLikeSelector && controlType !== 'date' && controlType !== 'datetime' && controlType !== 'time') {
      return true;
    }
    return false;
  }

  private resolveRequiredFieldProbeEvidence(
    interactionProtocol: RuntimeFieldContract['interactionProtocol'] | null | undefined,
    readbackProtocol: RuntimeFieldContract['readbackProtocol'] | null | undefined,
    controlFamily: RuntimeFieldContract['controlFamily'] | null | undefined,
  ) {
    switch (interactionProtocol) {
      case 'file_attachment':
        return ['upload_binding', 'readback_verified'];
      case 'picker_dialog':
        return ['request_binding', 'readback_verified'];
      case 'choice_group':
        return ['option_binding', 'readback_verified'];
      case 'table_cell':
        return ['dom_binding', 'readback_verified'];
      case 'date_with_format':
        return ['format_verified', 'readback_verified'];
      case 'readonly':
        return ['readonly'];
      case 'system_derived':
        return ['system_derived'];
      default:
        break;
    }
    switch (readbackProtocol) {
      case 'structured_choice':
        return ['option_binding', 'readback_verified'];
      case 'structured_toggle':
        return ['dom_binding', 'readback_verified'];
      case 'hidden_value':
        return ['hidden_value', 'readback_verified'];
      case 'business_query':
        return ['business_verified'];
      case 'system_state':
        return ['system_resolved'];
      case 'none':
        return ['readonly'];
      default:
        break;
    }
    if (controlFamily === 'file') {
      return ['upload_binding', 'readback_verified'];
    }
    if (controlFamily === 'select' || controlFamily === 'radio' || controlFamily === 'checkbox') {
      return ['option_binding', 'readback_verified'];
    }
    if (controlFamily === 'system_derived' || controlFamily === 'readonly') {
      return ['system_resolved'];
    }
    return ['dom_binding', 'readback_verified'];
  }

  private inferRuntimeControlFamily(
    contract: RuntimeFieldContract | null,
    outcome: Record<string, any> | null,
    declaredControlType: string | null | undefined,
  ): RuntimeFieldContract['controlFamily'] | null {
    if (contract?.controlFamily) {
      return contract.controlFamily;
    }
    const state = String(outcome?.state || '').trim();
    if (state === 'system_derived') {
      return 'system_derived';
    }
    if (state === 'readonly') {
      return 'readonly';
    }
    const text = [
      outcome?.actualControlType,
      outcome?.actualComponentType,
      outcome?.actualControlRole,
      outcome?.controlType,
      outcome?.controlRole,
      declaredControlType,
    ].map((item) => String(item || '').trim().toLowerCase()).filter(Boolean).join(' ');
    if (!text) {
      return null;
    }
    if (text.includes('textarea') || text.includes('multi_line')) return 'textarea';
    if (text.includes('upload') || text.includes('file')) return 'file';
    if (text.includes('checkbox')) return 'checkbox';
    if (text.includes('radio')) return 'radio';
    if (text.includes('select') || text.includes('option') || text.includes('dropdown')) return 'select';
    if (text.includes('picker') || text.includes('people') || text.includes('org')) return 'picker';
    if (text.includes('date') || text.includes('time')) return 'date';
    if (text.includes('number') || text.includes('numeric')) return 'number';
    if (text.includes('text') || text.includes('input')) return 'text';
    return 'unknown';
  }

  private inferRuntimeProbeStrategy(
    contract: RuntimeFieldContract | null,
    outcome: Record<string, any> | null,
    controlFamily: RuntimeFieldContract['controlFamily'] | null | undefined,
  ): BootstrapRuntimeFieldProbeResult['strategyTried'] {
    if (contract?.probeStrategy) {
      return contract.probeStrategy;
    }
    const state = String(outcome?.state || '').trim();
    if (state === 'filled') return 'direct_input';
    if (state === 'choice_selected') return 'choice_click';
    if (state === 'upload_attached') return 'upload_attach';
    if (state === 'system_derived') return 'system_derived';
    if (state === 'readonly') return 'read_only';
    if (controlFamily === 'file') return 'upload_attach';
    if (controlFamily === 'select' || controlFamily === 'radio' || controlFamily === 'checkbox') return 'choice_click';
    if (controlFamily === 'picker') return 'picker_select';
    if (controlFamily === 'date') return 'date_input';
    if (controlFamily === 'readonly') return 'read_only';
    if (controlFamily === 'system_derived') return 'system_derived';
    if (controlFamily === 'text' || controlFamily === 'textarea' || controlFamily === 'number') return 'direct_input';
    return 'unknown';
  }

  private inferRuntimeVerifyStrategy(
    contract: RuntimeFieldContract | null,
    evidence: {
      readbackVerified: boolean;
      requestBound: boolean;
      systemResolved: boolean;
      readonlyResolved: boolean;
      evidence: string[];
      outcomeState: string | null;
    },
  ): BootstrapRuntimeFieldProbeResult['verifyStrategy'] {
    if (contract?.verifyStrategy) {
      return contract.verifyStrategy;
    }
    if (evidence.systemResolved || evidence.readonlyResolved) {
      return 'system_state';
    }
    if (evidence.evidence.includes('upload_binding') && evidence.readbackVerified) {
      return 'uploaded_listing';
    }
    if (evidence.evidence.includes('option_binding') && evidence.readbackVerified) {
      return 'choice_state';
    }
    if (evidence.readbackVerified) {
      return 'dom_readback';
    }
    if (evidence.requestBound) {
      return 'request_binding';
    }
    return 'unknown';
  }

  private resolveExecutionFailureType(
    execution: DeliverySubmitExecutionResult,
  ): BootstrapRuntimeProbeFailureType | undefined {
    const fallbackErrorType = String(execution.packet?.fallbackHint?.errorType || '').trim();
    const classifiedRuntimeError = this.classifyRuntimeProbeFailureMessage([
      execution.submitResult.errorMessage,
      execution.packet?.fallbackHint?.reason,
      execution.packet?.evidence?.summary,
    ].filter(Boolean).join(' '));
    if (classifiedRuntimeError) {
      return classifiedRuntimeError;
    }
    switch (fallbackErrorType) {
      case 'api_not_configured':
      case 'url_not_configured':
      case 'vision_not_configured':
        return 'missing_submit';
      case 'delivery_failed':
      case 'api_submit_failed':
      case 'page_flow_submit_failed':
      case 'vision_submit_failed':
        return 'unknown';
      default:
        return undefined;
    }
  }

  private resolveExecutionRepairable(
    execution: DeliverySubmitExecutionResult,
  ): boolean {
    const failureType = this.resolveExecutionFailureType(execution);
    return failureType === 'missing_submit'
      || failureType === 'param_error'
      || failureType === 'field_verification_incomplete'
      || failureType === 'locator_missing'
      || failureType === 'probe_timeout';
  }

  private resolveProbeAccessMode(
    accessMode: BootstrapRuntimeProbeAccessMode | null | undefined,
    uiHints: Record<string, any>,
    definition: Record<string, any>,
  ) {
    const normalized = String(accessMode || '').trim().toLowerCase();
    if (normalized === 'api') {
      return 'api' as const;
    }
    if (normalized === 'url' || normalized === 'rpa' || normalized === 'page_flow') {
      return 'page_flow' as const;
    }

    const runtimeManifest = resolveProcessRuntimeManifest(uiHints).manifest;
    if (Array.isArray(runtimeManifest?.capabilities?.submit) && runtimeManifest.capabilities.submit.includes('api')) {
      return 'api' as const;
    }

    const manualApiTools = Array.isArray(definition?.metadata?.manualApi?.tools)
      ? definition.metadata.manualApi.tools as Array<Record<string, any>>
      : [];
    if (manualApiTools.some((tool) => String(tool?.category || '').trim().toLowerCase() === 'submit')) {
      return 'api' as const;
    }

    return 'page_flow' as const;
  }

  private resolveDefinition(uiHints: Record<string, any>) {
    const runtimeManifest = resolveProcessRuntimeManifest(uiHints).manifest;
    const definition = runtimeManifest?.definition
      || (uiHints.pageFlowDefinition && typeof uiHints.pageFlowDefinition === 'object' && !Array.isArray(uiHints.pageFlowDefinition)
        ? uiHints.pageFlowDefinition
        : null);
    return definition && typeof definition === 'object' && !Array.isArray(definition)
      ? definition as Record<string, any>
      : null;
  }

  private async resolveValidationConnector(input: {
    tenantId: string;
    connectorId?: string | null;
    connectorSeed?: {
      name?: string | null;
      identityScope?: string | null;
      baseUrl: string;
      authType?: string | null;
      authConfig?: Record<string, any> | null;
      oaType?: string | null;
    } | null;
  }) {
    const connectorId = String(input.connectorId || '').trim();
    if (connectorId) {
      const connector = await this.prisma.connector.findUnique({
        where: { id: connectorId },
        select: {
          id: true,
          authType: true,
          authConfig: true,
          secretRef: {
            select: {
              secretProvider: true,
              secretPath: true,
              secretVersion: true,
            },
          },
        },
      });
      if (!connector) {
        throw new Error(`Connector ${connectorId} not found for runtime validation`);
      }
      return {
        id: connector.id,
        authType: connector.authType,
        authConfig: (connector.authConfig as Record<string, any> | null) || {},
        secretRef: connector.secretRef || null,
        temporary: false,
      };
    }

    const connectorSeed = input.connectorSeed;
    if (!connectorSeed?.baseUrl) {
      throw new Error('Missing connector seed for runtime validation');
    }

    const created = await this.prisma.connector.create({
      data: {
        tenantId: input.tenantId,
        name: String(connectorSeed.name || `bootstrap_probe_${randomUUID().slice(0, 8)}`),
        identityScope: String(connectorSeed.identityScope || 'both'),
        oaType: String(connectorSeed.oaType || 'form-page'),
        baseUrl: String(connectorSeed.baseUrl).trim(),
        authType: String(connectorSeed.authType || 'cookie'),
        authConfig: ((connectorSeed.authConfig as Record<string, any> | null) || {}) as any,
        oclLevel: 'OCL0',
        status: 'inactive',
      },
      select: {
        id: true,
        authType: true,
        authConfig: true,
      },
    });

    return {
      id: created.id,
      authType: created.authType,
      authConfig: (created.authConfig as Record<string, any> | null) || {},
      secretRef: null,
      temporary: true,
    };
  }

  private evaluateAuthReadiness(
    authConfig: Record<string, any> | null | undefined,
    definition: Record<string, any>,
  ) {
    const config = authConfig && typeof authConfig === 'object' && !Array.isArray(authConfig)
      ? authConfig
      : {};
    const platformConfig = config.platformConfig && typeof config.platformConfig === 'object' && !Array.isArray(config.platformConfig)
      ? config.platformConfig as Record<string, any>
      : {};
    const storageState = platformConfig.storageState && typeof platformConfig.storageState === 'object' && !Array.isArray(platformConfig.storageState)
      ? platformConfig.storageState as Record<string, any>
      : {};
    const authType = String(config.authType || '').trim().toLowerCase();

    if (authType === 'none') {
      return { ready: true as const };
    }

    const hasCookie = Boolean(
      (typeof config.cookie === 'string' && config.cookie.trim())
      || (typeof config.sessionCookie === 'string' && config.sessionCookie.trim())
      || Array.isArray(storageState.cookies)
      || Array.isArray(platformConfig.cookies),
    );
    const hasToken = Boolean(
      config.token
      || config.accessToken
      || config.authorization
      || config.apikey,
    );
    const hasBasic = Boolean(config.username && config.password);
    const hasLoginSeed = Boolean(
      hasCookie
      || hasToken
      || hasBasic
      || platformConfig.oaBackendLogin
      || platformConfig.backendLogin
      || platformConfig.whiteListLogin
      || platformConfig.whitelistLogin,
    );

    if (!hasLoginSeed) {
      return {
        ready: false as const,
        reason: '系统已完成流程解析，但当前连接器缺少可复用登录态或后端登录配置，无法自动实测。请先完成该业务系统的认证绑定或配置可复用登录能力后再试。',
      };
    }

    const runtime = definition.runtime && typeof definition.runtime === 'object' && !Array.isArray(definition.runtime)
      ? definition.runtime as Record<string, any>
      : {};
    const needsPortalSession = Boolean(
      isDirectLinkPageFlowDefinition(definition)
      && (
        hasPageFlowNetworkRequest(runtime.networkSubmit)
        || hasPageFlowNetworkRequest(runtime.networkStatus)
        || runtime.preflight
      ),
    );

    if (needsPortalSession && !hasLoginSeed) {
      return {
        ready: false as const,
        reason: '当前 URL 页面流程需要登录态桥接，但连接器尚未配置可用会话信息。',
      };
    }

    return { ready: true as const };
  }

  private async resolveValidationAuth(input: {
    checkedAt: string;
    connector: {
      id: string;
      authType?: string | null;
      authConfig?: Record<string, any> | null;
      secretRef?: {
        secretProvider: string;
        secretPath: string;
        secretVersion?: string;
      } | null;
    };
    tenantId: string;
    userId?: string;
    processCode: string;
    processName: string;
    accessMode: 'api' | 'page_flow';
    endpointChecks: BootstrapRuntimeProbeEndpointCheck[];
    definition: Record<string, any>;
  }): Promise<BootstrapResolvedValidationAuth> {
    try {
      const resolvedAuthConfig = await this.adapterRuntimeService.resolveAuthConfigForExecution({
        id: input.connector.id,
        authType: input.connector.authType,
        authConfig: input.connector.authConfig,
        secretRef: input.connector.secretRef || null,
      }, {
        tenantId: input.tenantId,
        userId: input.userId,
      });

      return {
        ok: true,
        authConfig: resolvedAuthConfig,
      };
    } catch (error: any) {
      const reason = String(error?.message || '').trim() || '认证配置解析失败';
      return {
        ok: false,
        result: {
          status: 'failed',
          overall: 'failed',
          reason: `系统自动校验失败：认证绑定可见，但运行时认证解析未通过：${reason}`,
          checkedMode: 'system_preflight',
          checkedAt: input.checkedAt,
          failureType: 'auth_failed',
          repairable: false,
          endpointChecks: input.endpointChecks.map((item) => ({
            ...item,
            status: 'failed',
            reachable: false,
            usable: false,
            failureType: 'auth_failed',
            reason,
          })),
        },
      };
    }
  }

  private inferSafeCompletionKind(definition: Record<string, any>) {
    const metadata = definition?.metadata && typeof definition.metadata === 'object'
      ? definition.metadata as Record<string, any>
      : {};
    const runtime = definition?.runtime && typeof definition.runtime === 'object'
      ? definition.runtime as Record<string, any>
      : {};
    const networkSubmit = runtime.networkSubmit && typeof runtime.networkSubmit === 'object'
      ? runtime.networkSubmit as Record<string, any>
      : {};
    const triggerKind = this.inferCompletionKindFromCaptureTrigger(definition);
    if (triggerKind) {
      return triggerKind;
    }

    const explicitKind = String(networkSubmit.completionKind || '').trim().toLowerCase();
    if (explicitKind === 'draft' || explicitKind === 'submitted') {
      return explicitKind as 'draft' | 'submitted';
    }

    const clickLabels = Array.isArray(definition?.actions?.submit?.steps)
      ? (definition.actions.submit.steps as Array<Record<string, any>>)
        .filter((step) => String(step?.type || '').trim().toLowerCase() === 'click')
        .map((step) => String(step?.target?.label || step?.target?.value || step?.value || '').trim())
        .filter(Boolean)
      : [];
    const lastClickLabel = clickLabels[clickLabels.length - 1] || '';
    if (/保存|草稿|待发/u.test(lastClickLabel)) {
      return 'draft';
    }

    const manualApiTools = Array.isArray(metadata.manualApi?.tools)
      ? metadata.manualApi.tools as Array<Record<string, any>>
      : [];
    const submitApiTool = manualApiTools.find((tool) => String(tool?.category || '').trim().toLowerCase() === 'submit');
    const submitUrl = String(networkSubmit.url || submitApiTool?.apiEndpoint || '').trim();
    const inferredFromRequest = inferSubmissionCompletionKind({
      metadata: {
        request: {
          url: submitUrl,
        },
      },
    });
    return inferredFromRequest === 'draft' ? 'draft' : 'submitted';
  }

  private inferCompletionKindFromCaptureTrigger(definition: Record<string, any>) {
    const runtime = definition?.runtime && typeof definition.runtime === 'object'
      ? definition.runtime as Record<string, any>
      : {};
    const preflight = runtime.preflight && typeof runtime.preflight === 'object'
      ? runtime.preflight as Record<string, any>
      : {};
    const steps = Array.isArray(preflight.steps)
      ? preflight.steps as Array<Record<string, any>>
      : [];
    for (let index = steps.length - 1; index >= 0; index -= 1) {
      const step = steps[index];
      if (
        String(step?.type || '').trim().toLowerCase() !== 'evaluate'
        || String(step?.builtin || '').trim() !== 'capture_form_submit'
      ) {
        continue;
      }
      const trigger = step.options && typeof step.options === 'object'
        ? (step.options as Record<string, any>).trigger
        : null;
      const triggerText = String(
        trigger && typeof trigger === 'object'
          ? (trigger as Record<string, any>).text || (trigger as Record<string, any>).label || (trigger as Record<string, any>).value || ''
          : '',
      ).trim();
      const kind = this.inferCompletionKindFromTerminalText(triggerText);
      if (kind) {
        return kind;
      }
    }
    return null;
  }

  private inferCompletionKindFromTerminalText(value: string): 'draft' | 'submitted' | null {
    const normalized = String(value || '').trim();
    if (!normalized) {
      return null;
    }
    if (/(保存待发|草稿|待发|暂存|保存)/u.test(normalized)) {
      return 'draft';
    }
    if (/(提交|发送|送审|发起|确认)/u.test(normalized)) {
      return 'submitted';
    }
    return null;
  }

  private resolveAutoValidationFormData(definition: Record<string, any>) {
    const allFields = Array.isArray(definition?.fields)
      ? definition.fields as Array<Record<string, any>>
      : [];
    const executableFieldKeys = collectExecutablePageFieldKeys(definition);
    const fields = allFields.filter((field) => this.shouldIncludeFieldInAutoValidation(field, executableFieldKeys));
    const metadata = definition?.metadata && typeof definition.metadata === 'object'
      ? definition.metadata as Record<string, any>
      : {};
    const textTemplate = metadata.textTemplate && typeof metadata.textTemplate === 'object'
      ? metadata.textTemplate as Record<string, any>
      : {};
    const sampleData = textTemplate.sampleData && typeof textTemplate.sampleData === 'object'
      ? textTemplate.sampleData as Record<string, any>
      : {};

    const formData: Record<string, any> = {};
    const attachments: Array<{
      filename: string;
      content: Buffer;
      mimeType?: string;
      fieldKey?: string | null;
    }> = [];
    const missingRequiredFields: string[] = [];
    const declaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']> = [];

    for (const field of fields) {
      const fieldKey = String(field?.key || '').trim();
      const label = String(field?.label || fieldKey || '').trim();
      const type = String(field?.type || 'text').trim().toLowerCase();
      const required = field?.required !== false;
      const runtimeCandidateOnly = isRuntimeCandidateOnlyPageField(field as any, executableFieldKeys);
      const coverageItem = {
        fieldKey,
        label: label || null,
        required: runtimeCandidateOnly ? false : required,
        role: String(field?.role || field?.uiHints?.role || '').trim() || null,
        controlType: type || null,
        generated: false,
        filled: false,
        evidence: runtimeCandidateOnly ? ['runtime_candidate_only'] : [] as string[],
        runtimeCandidateOnly,
      };
      if (fieldKey) {
        declaredFieldCoverage.push(coverageItem);
      }
      const candidate = sampleData[fieldKey]
        ?? sampleData[label]
        ?? field?.example
        ?? field?.defaultValue
        ?? null;

      if (type === 'file') {
        if (!fieldKey) {
          continue;
        }
        const filename = String(candidate || `${fieldKey}.txt`).trim() || `${fieldKey}.txt`;
        attachments.push({
          filename,
          fieldKey,
          mimeType: this.inferAutoValidationMimeType(filename),
          content: Buffer.from(`Auto validation attachment for ${label || fieldKey}`, 'utf-8'),
        });
        coverageItem.generated = true;
        coverageItem.evidence.push('generated_attachment');
        continue;
      }

      let resolvedValue = candidate;
      if ((resolvedValue === null || resolvedValue === undefined || resolvedValue === '') && Array.isArray(field?.options) && field.options.length > 0) {
        const firstOption = field.options[0];
        resolvedValue = String(firstOption?.value || firstOption?.label || '').trim();
      }

      if (resolvedValue === null || resolvedValue === undefined || resolvedValue === '') {
        if (required && !runtimeCandidateOnly) {
          missingRequiredFields.push(label || fieldKey || '未命名字段');
        }
        continue;
      }

      if (field?.multiple === true && typeof resolvedValue === 'string') {
        const parts = resolvedValue
          .split(/[、,，\n]/)
          .map((item) => item.trim())
          .filter(Boolean);
        formData[fieldKey] = parts.length > 1 ? parts : resolvedValue;
        continue;
      }

      if (fieldKey) {
        formData[fieldKey] = resolvedValue;
        coverageItem.generated = true;
        coverageItem.evidence.push('generated_form_value');
      }
    }

    return {
      formData,
      attachments,
      missingRequiredFields,
      declaredFieldCoverage,
    };
  }

  private shouldIncludeFieldInAutoValidation(field: Record<string, any>, executableFieldKeys: Set<string>) {
    return shouldExposePageFieldToApplicant(field as any)
      && (
        isHardRuntimePageField(field as any, executableFieldKeys)
        || isSemanticOnlyPageField(field as any)
      );
  }

  private async augmentAutoValidationFormDataWithLlm(
    definition: Record<string, any>,
    preparedPayload: ReturnType<typeof this.resolveAutoValidationFormData>,
  ) {
    const pendingFields = preparedPayload.declaredFieldCoverage.filter((item) =>
      item.runtimeCandidateOnly !== true
      && item.generated !== true
      && Boolean(String(item.fieldKey || '').trim()),
    );
    if (pendingFields.length === 0) {
      return preparedPayload;
    }

    const llmClient = this.getConfiguredLlmClient();
    if (!llmClient) {
      return preparedPayload;
    }

    const sourceFields = Array.isArray(definition?.fields)
      ? definition.fields as Array<Record<string, any>>
      : [];
    const fieldPlans = pendingFields.map((item) => {
      const field = sourceFields.find((candidate) => String(candidate?.key || '').trim() === item.fieldKey);
      return {
        fieldKey: item.fieldKey,
        label: item.label || item.fieldKey,
        type: item.controlType || String(field?.type || 'text').trim().toLowerCase(),
        required: item.required,
        multiple: Boolean(field?.multiple),
        role: item.role || null,
        description: String(field?.description || '').trim() || null,
        example: String(field?.example || '').trim() || null,
        options: Array.isArray(field?.options)
          ? field.options.map((option: any) => ({
            label: String(option?.label || option?.value || '').trim(),
            value: String(option?.value || option?.label || '').trim(),
          })).filter((option: { label: string; value: string }) => Boolean(option.label || option.value))
          : [],
        semanticHints: Array.isArray(field?.semantic?.userExpressionHints)
          ? field.semantic.userExpressionHints.map((hint: any) => String(hint || '').trim()).filter(Boolean)
          : [],
      };
    });

    try {
      const suggestedValues = await this.requestAutoValidationFieldValues({
        definition,
        fieldPlans,
      });
      if (!suggestedValues) {
        return preparedPayload;
      }

      const nextFormData = { ...preparedPayload.formData };
      const nextAttachments = [...preparedPayload.attachments];
      const nextCoverage = preparedPayload.declaredFieldCoverage.map((item) => ({
        ...item,
        evidence: [...(item.evidence || [])],
      }));

      for (const [fieldKey, suggestion] of Object.entries(suggestedValues)) {
        const field = sourceFields.find((candidate) => String(candidate?.key || '').trim() === fieldKey);
        if (!field || suggestion === undefined || suggestion === null || suggestion === '') {
          continue;
        }

        const fieldType = String(field?.type || 'text').trim().toLowerCase();
        if (fieldType === 'file') {
          const attachmentNames = this.normalizeAutoValidationAttachmentNames(suggestion);
          if (attachmentNames.length === 0) {
            continue;
          }
          for (const filename of attachmentNames) {
            nextAttachments.push({
              filename,
              fieldKey,
              mimeType: this.inferAutoValidationMimeType(filename),
              content: Buffer.from(`Auto validation attachment synthesized for ${field.label || fieldKey}`, 'utf-8'),
            });
          }
        } else {
          nextFormData[fieldKey] = suggestion;
        }

        const coverage = nextCoverage.find((item) => item.fieldKey === fieldKey);
        if (coverage) {
          coverage.generated = true;
          coverage.evidence = Array.from(new Set([
            ...(coverage.evidence || []),
            'llm_generated_value',
          ]));
        }
      }

      return {
        formData: nextFormData,
        attachments: nextAttachments,
        missingRequiredFields: nextCoverage
          .filter((item) =>
            item.runtimeCandidateOnly !== true
            && item.required
            && item.generated !== true)
          .map((item) => item.label || item.fieldKey)
          .filter(Boolean) as string[],
        declaredFieldCoverage: nextCoverage,
      };
    } catch {
      return preparedPayload;
    }
  }

  private async requestAutoValidationFieldValues(input: {
    definition: Record<string, any>;
    fieldPlans: Array<Record<string, any>>;
  }): Promise<Record<string, any> | null> {
    const llmClient = this.getConfiguredLlmClient();
    if (!llmClient || input.fieldPlans.length === 0) {
      return null;
    }

    const messages: LLMMessage[] = [
      {
        role: 'system',
        content: [
          '你是初始化试跑值生成器。',
          '根据字段契约、说明、示例、选项，生成能用于真实业务系统初始化实测的字段值。',
          '只输出 JSON，不要解释，不要 Markdown。',
          '不要新增字段，不要改字段 key。',
          '如果字段已经有明确 example，应优先使用 example；如果只有 description，应根据 description 生成合理测试值。',
          '文件字段输出文件名或文件名数组；多选/多文件可输出数组。',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          processCode: String(input.definition?.processCode || '').trim() || null,
          processName: String(input.definition?.processName || '').trim() || null,
          fields: input.fieldPlans,
          expectedShape: {
            fieldValues: {
              fieldKey: 'string | string[] | number | boolean',
            },
          },
        }),
      },
    ];

    const response = await llmClient.chat(messages, {
      maxTokens: 2500,
      temperature: 0.2,
      trace: {
        scope: 'api.bootstrap.runtime_value_synthesis',
        metadata: {
          processCode: String(input.definition?.processCode || '').trim() || null,
          processName: String(input.definition?.processName || '').trim() || null,
          pendingFieldCount: input.fieldPlans.length,
        },
      },
    });
    if (response.finishReason === 'length') {
      throw new Error('runtime_value_synthesis_truncated');
    }

    const payload = this.parseJsonObjectFromContent(response.content);
    const fieldValues = this.asRecord(payload.fieldValues || payload.values || payload.formData);
    if (Object.keys(fieldValues).length === 0) {
      return null;
    }

    const allowed = new Set(input.fieldPlans.map((item) => String(item.fieldKey || '').trim()).filter(Boolean));
    return Object.fromEntries(
      Object.entries(fieldValues)
        .map(([key, value]) => [String(key || '').trim(), value] as const)
        .filter(([key]) => allowed.has(key)),
    );
  }

  private normalizeAutoValidationAttachmentNames(value: any): string[] {
    if (Array.isArray(value)) {
      return value.map((item) => String(item || '').trim()).filter(Boolean);
    }
    const normalized = String(value || '').trim();
    if (!normalized) {
      return [];
    }
    return normalized
      .split(/[、,，;\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  private parseJsonObjectFromContent(contentValue: unknown): any {
    let content = typeof contentValue === 'string' ? contentValue.trim() : '';
    if (!content) {
      return {};
    }
    if (content.startsWith('```')) {
      content = content.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim();
    }

    const parse = (value: string) => {
      try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        return null;
      }
    };

    const parsed = parse(content);
    if (parsed) {
      return parsed;
    }

    const firstObject = content.indexOf('{');
    const firstArray = content.indexOf('[');
    const starts = [firstObject, firstArray].filter((index) => index >= 0);
    const firstJson = starts.length > 0 ? Math.min(...starts) : -1;
    if (firstJson < 0) {
      return {};
    }
    const endChar = firstJson === firstArray ? ']' : '}';
    const lastJson = content.lastIndexOf(endChar);
    if (lastJson <= firstJson) {
      return {};
    }
    return parse(content.slice(firstJson, lastJson + 1)) || {};
  }

  private getConfiguredLlmClient() {
    if (this.llmClient) {
      return this.llmClient;
    }

    const provider = String(process.env.LLM_PROVIDER || 'openai').trim().toLowerCase();
    const apiKey = String(process.env.LLM_API_KEY || process.env.OPENAI_API_KEY || '').trim();
    const baseURL = String(process.env.LLM_BASE_URL || process.env.OPENAI_BASE_URL || '').trim();
    const enabled = String(process.env.BOOTSTRAP_RUNTIME_VALUE_LLM_ENABLED || 'true').trim().toLowerCase();
    if (enabled === 'false') {
      return null;
    }
    if (provider === 'custom' && !baseURL) {
      return null;
    }
    if (provider !== 'custom' && provider !== 'ollama' && !apiKey) {
      return null;
    }

    try {
      this.llmClient = LLMClientFactory.createFromEnv();
      return this.llmClient;
    } catch {
      return null;
    }
  }


  private mergeDeclaredFieldCoverageWithRuntimeEvidence(
    declaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']>,
    extractedValues: Record<string, any> | null,
    runtimeFieldContracts: RuntimeFieldContract[],
  ) {
    const filledFields = extractedValues && typeof extractedValues.filledFields === 'object' && !Array.isArray(extractedValues.filledFields)
      ? extractedValues.filledFields as Record<string, any>
      : {};
    const fieldOutcomes = extractedValues && typeof extractedValues.fieldOutcomes === 'object' && !Array.isArray(extractedValues.fieldOutcomes)
      ? extractedValues.fieldOutcomes as Record<string, any>
      : {};
    const contractByIdentity = this.buildRuntimeFieldContractIdentityIndex(runtimeFieldContracts);

    return declaredFieldCoverage.map((item) => {
      const outcome = this.resolveFieldOutcome(fieldOutcomes, item);
      const outcomeAligned = this.isRuntimeFieldOutcomeAlignedWithDeclaredField(outcome, item);
      const outcomeState = String(outcome?.state || '').trim();
      const outcomeHasReadbackDecision = typeof outcome?.readbackVerified === 'boolean';
      const outcomeReadbackAccepted = outcomeHasReadbackDecision
        && outcome?.readbackVerified === true
        && !this.isWeakLabelEchoReadbackOutcome(outcome, item);
      const outcomeFilled = outcomeAligned && outcomeReadbackAccepted && (
        outcomeState === 'filled'
        || outcomeState === 'choice_selected'
        || outcomeState === 'upload_attached'
      );
      const outcomeRuntimeResolved = outcomeAligned && (
        outcomeFilled
        || outcomeState === 'system_derived'
        || outcomeState === 'readonly'
      );
      const contract = this.findRuntimeFieldContractByDeclaredField(contractByIdentity, item, outcome);
      const requestedValue = this.resolveDeclaredFieldProbeValue(item, {}, outcome, contract);
      const weakContractReadback = this.isWeakLabelEchoReadbackContract(contract, item, requestedValue);
      const contractResolved = Boolean(
        contract
        && this.isRuntimeFieldContractAlignedWithDeclaredField(contract, item, outcome)
        && contract.filled !== false
        && !weakContractReadback
        && this.isRuntimeFieldContractPublishable(contract),
      );
      const contractBusinessVerified = Boolean(
        contract
        && this.isRuntimeFieldContractAlignedWithDeclaredField(contract, item, outcome)
        && !weakContractReadback
        && (
          contract.verificationStatus === 'business_verified'
          || contract.truthLevel === 'business_verified'
        ),
      );
      const fieldKeyFilled = this.isFilledByIdentity(filledFields, item.fieldKey);
      const labelFilled = this.isFilledByIdentity(filledFields, item.label);
      const bookkeepingResolved = (fieldKeyFilled || labelFilled)
        && (contractResolved || outcomeRuntimeResolved);
      const filled = contractResolved
        || outcomeRuntimeResolved
        || contractBusinessVerified
        || bookkeepingResolved;
      const evidence = [
        ...(Array.isArray(item.evidence) ? item.evidence : []),
        ...(fieldKeyFilled && (contractResolved || outcomeRuntimeResolved) ? ['runtime_filled_field'] : []),
        ...(labelFilled && (contractResolved || outcomeRuntimeResolved) ? ['runtime_filled_label'] : []),
        ...(contractBusinessVerified ? ['runtime_business_verified'] : []),
        ...(outcomeAligned && outcomeState && !outcomeFilled ? [`runtime_observed_${outcomeState}`] : []),
        ...(outcomeFilled ? [`runtime_${outcomeState}`] : []),
        ...(outcomeAligned && outcomeState === 'system_derived' ? ['runtime_system_derived'] : []),
        ...(outcomeAligned && outcomeState === 'readonly' ? ['runtime_readonly'] : []),
        ...(contractResolved ? (contract.evidence || []) : []),
      ];
      return {
        ...item,
        filled,
        evidence: Array.from(new Set(evidence)),
      };
    });
  }

  private getDeclaredFieldIdentities(item: {
    fieldKey: string;
    label?: string | null;
  }) {
    return [
      item.fieldKey,
      item.label,
    ]
      .flatMap((value) => this.expandFieldIdentities(value))
      .filter(Boolean);
  }

  private getRuntimeOutcomeRequestedIdentities(outcome: Record<string, any> | null) {
    if (!outcome) {
      return [];
    }
    return [
      outcome.requestFieldKey,
      outcome.requestFieldLabel,
    ]
      .flatMap((value) => this.expandFieldIdentities(value))
      .filter(Boolean);
  }

  private getRuntimeOutcomeActualIdentities(outcome: Record<string, any> | null) {
    if (!outcome) {
      return [];
    }
    return [
      outcome.actualFieldKey,
      outcome.actualFieldLabel,
      outcome.fieldLabel,
      outcome.label,
    ]
      .flatMap((value) => this.expandFieldIdentities(value))
      .filter(Boolean);
  }

  private getRuntimeContractActualIdentities(contract: RuntimeFieldContract | null) {
    if (!contract) {
      return [];
    }
    return [
      contract.canonicalFieldKey,
      ...(Array.isArray(contract.aliases) ? contract.aliases : []),
      contract.label,
    ]
      .flatMap((value) => this.expandFieldIdentities(value))
      .filter(Boolean);
  }

  private identitiesIntersect(left: string[], right: string[]) {
    return left.some((leftIdentity) =>
      right.some((rightIdentity) => runtimeFieldIdentitiesMatch(leftIdentity, rightIdentity)));
  }

  private isRuntimeFieldOutcomeAlignedWithDeclaredField(
    outcome: Record<string, any> | null,
    item: {
      fieldKey: string;
      label?: string | null;
    },
  ) {
    if (!outcome) {
      return false;
    }
    const declaredIdentities = this.getDeclaredFieldIdentities(item);
    const requestedIdentities = this.getRuntimeOutcomeRequestedIdentities(outcome);
    const actualIdentities = this.getRuntimeOutcomeActualIdentities(outcome);
    const hasStrongActualIdentity = actualIdentities.length > 0;
    const hasStrongReadbackEvidence = outcome.readbackVerified === true;
    if (
      requestedIdentities.length > 0
      && this.identitiesIntersect(requestedIdentities, declaredIdentities)
      && (hasStrongActualIdentity || hasStrongReadbackEvidence)
    ) {
      return true;
    }
    if (actualIdentities.length > 0) {
      return this.identitiesIntersect(actualIdentities, declaredIdentities);
    }
    return true;
  }

  private isRuntimeFieldContractPublishable(contract: RuntimeFieldContract | null | undefined) {
    if (!contract) {
      return false;
    }
    const evidence = Array.isArray(contract.evidence)
      ? contract.evidence.map((item) => String(item || '').trim()).filter(Boolean)
      : [];
    const status = String(contract.verificationStatus || '').trim();
    const truthLevel = String(contract.truthLevel || '').trim();
    return contract.readbackVerified === true
      || status === 'readback_verified'
      || status === 'business_verified'
      || status === 'system_resolved'
      || truthLevel === 'readback_verified'
      || truthLevel === 'business_verified'
      || evidence.includes('readback_verified')
      || evidence.includes('system_derived')
      || evidence.includes('readonly');
  }

  private isRuntimeFieldContractAlignedWithDeclaredField(
    contract: RuntimeFieldContract | null,
    item: {
      fieldKey: string;
      label?: string | null;
    },
    outcome?: Record<string, any> | null,
  ) {
    if (!contract) {
      return false;
    }
    if (outcome && !this.isRuntimeFieldOutcomeAlignedWithDeclaredField(outcome, item)) {
      return false;
    }
    const declaredIdentities = this.getDeclaredFieldIdentities(item);
    const actualIdentities = this.getRuntimeContractActualIdentities(contract);
    if (actualIdentities.length > 0) {
      return this.identitiesIntersect(actualIdentities, declaredIdentities);
    }
    if (contract.source === 'filled_fields') {
      return false;
    }
    const selfIdentities = [
      contract.fieldKey,
      contract.canonicalFieldKey,
      ...(Array.isArray(contract.aliases) ? contract.aliases : []),
      contract.label,
    ]
      .flatMap((value) => this.expandFieldIdentities(value))
      .filter(Boolean);
    if (selfIdentities.length > 0 && this.identitiesIntersect(selfIdentities, declaredIdentities)) {
      return true;
    }
    return false;
  }

  private findRuntimeFieldContractByDeclaredField(
    contractByIdentity: Map<string, RuntimeFieldContract[]>,
    item: {
      fieldKey: string;
      label?: string | null;
    },
    outcome?: Record<string, any> | null,
  ) {
    const candidates = [
      item.fieldKey,
      item.label,
    ]
      .flatMap((value) => this.expandFieldIdentities(value))
      .filter(Boolean);
    const contracts = candidates.flatMap((identity) => contractByIdentity.get(identity) || []);
    if (contracts.length === 0) {
      for (const [identity, identityContracts] of contractByIdentity.entries()) {
        if (candidates.some((candidate) => runtimeFieldIdentitiesMatch(candidate, identity))) {
          contracts.push(...identityContracts);
        }
      }
    }
    return contracts.find((contract) =>
      this.isRuntimeFieldContractAlignedWithDeclaredField(contract, item, outcome)
      && contract.filled !== false
      && this.isRuntimeFieldContractPublishable(contract))
      || contracts.find((contract) => this.isRuntimeFieldContractAlignedWithDeclaredField(contract, item, outcome))
      || null;
  }

  private isWeakLabelEchoReadbackOutcome(
    outcome: Record<string, any> | null,
    declared: {
      label?: string | null;
    },
  ) {
    if (!outcome) {
      return false;
    }
    return this.isWeakLabelEchoReadback({
      readbackValue: outcome.readbackValue,
      requestedValue: outcome.requestedValue,
      label: declared.label,
    });
  }

  private isWeakLabelEchoReadbackContract(
    contract: RuntimeFieldContract | null,
    declared: {
      label?: string | null;
    },
    requestedValue: unknown,
  ) {
    if (!contract) {
      return false;
    }
    return this.isWeakLabelEchoReadback({
      readbackValue: contract.readbackValue,
      requestedValue,
      label: declared.label || contract.label,
    });
  }

  private isWeakLabelEchoReadback(input: {
    readbackValue: unknown;
    requestedValue: unknown;
    label?: string | null;
  }) {
    const readback = this.compactProbeComparableValue(input.readbackValue);
    const label = this.compactProbeComparableValue(input.label);
    if (!readback || !label || readback !== label) {
      return false;
    }
    const requested = this.compactProbeComparableValue(input.requestedValue);
    return !requested || requested !== readback;
  }

  private resolveRuntimeSelectorForConflict(
    contract: RuntimeFieldContract | null,
    outcome: Record<string, any> | null,
  ) {
    return String(
      contract?.selector
      || contract?.writeContract?.target?.selector
      || contract?.readbackContract?.target?.selector
      || outcome?.actualFieldSelector
      || outcome?.selector
      || '',
    ).trim() || null;
  }

  private isWeakRuntimeUiReadbackSelector(selector: string | null) {
    const normalized = this.normalizeRuntimeSelectorForConflict(selector);
    if (!normalized) {
      return false;
    }
    return normalized.includes('nth-of-type')
      || normalized.includes('>input')
      || normalized.includes('>textarea');
  }

  private hasStableRuntimeActualIdentity(
    contract: RuntimeFieldContract | null,
    outcome: Record<string, any> | null,
    declared: {
      fieldKey: string;
      label?: string | null;
    },
  ) {
    const declaredIdentities = this.getDeclaredFieldIdentities(declared);
    const candidateIdentities = this.dedupeStrings([
      String(outcome?.actualFieldKey || '').trim(),
      String(outcome?.actualFieldId || '').trim(),
      String(outcome?.actualFieldName || '').trim(),
      String(contract?.id || '').trim(),
      String(contract?.name || '').trim(),
      String(contract?.requestFieldName || '').trim(),
      String(contract?.writeContract?.target?.id || '').trim(),
      String(contract?.writeContract?.target?.name || '').trim(),
      String(contract?.readbackContract?.target?.id || '').trim(),
      String(contract?.readbackContract?.target?.name || '').trim(),
      ...(Array.isArray(contract?.aliases) ? contract.aliases : []),
    ]);
    return candidateIdentities.some((candidate) =>
      this.expandFieldIdentities(candidate).some((identity) =>
        this.isConcreteRuntimeActualIdentity(identity, declaredIdentities)));
  }

  private isConcreteRuntimeActualIdentity(
    identity: string,
    declaredIdentities: string[],
  ) {
    const normalized = String(identity || '').trim();
    if (!normalized) {
      return false;
    }
    if (
      normalized.startsWith('#')
      || normalized.includes('>')
      || normalized.includes('nth-of-type')
      || normalized.includes('[')
      || normalized.includes(']')
    ) {
      return false;
    }
    if (/^field[_-]?\d+$/i.test(normalized)) {
      return false;
    }
    if (normalized.length <= 1) {
      return false;
    }
    return !declaredIdentities.some((declaredIdentity) =>
      runtimeFieldIdentitiesMatch(normalized, declaredIdentity));
  }

  private hasSharedRuntimeSelectorConflict(
    identity: {
      selector: string | null;
      elementRef: string | null;
      fieldId: string | null;
      fieldName: string | null;
    },
    currentFieldKey: string,
    declaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']>,
    fieldOutcomes: Record<string, any>,
    contractByIdentity: Map<string, RuntimeFieldContract[]>,
  ) {
    const normalizedSelector = this.normalizeRuntimeSelectorForConflict(identity.selector);
    if (!normalizedSelector) {
      return false;
    }
    const owners = new Set<string>();
    const exactOwners = new Set<string>();
    const normalizedElementRef = String(identity.elementRef || '').trim();
    const normalizedFieldId = String(identity.fieldId || '').trim().toLowerCase();
    const normalizedFieldName = String(identity.fieldName || '').trim().toLowerCase();
    for (const declared of declaredFieldCoverage) {
      const fieldKey = String(declared.fieldKey || '').trim();
      if (!fieldKey) {
        continue;
      }
      const outcome = this.resolveFieldOutcome(fieldOutcomes, declared);
      const alignedOutcome = this.isRuntimeFieldOutcomeAlignedWithDeclaredField(outcome, declared)
        ? outcome
        : null;
      const contract = this.findRuntimeFieldContractByDeclaredField(contractByIdentity, declared, alignedOutcome);
      const candidateIdentity = this.resolveRuntimeFieldConflictIdentity(contract, alignedOutcome);
      const candidateSelector = this.normalizeRuntimeSelectorForConflict(candidateIdentity.selector);
      if (candidateSelector && candidateSelector === normalizedSelector) {
        owners.add(fieldKey);
        const sameElementRef = normalizedElementRef
          && String(candidateIdentity.elementRef || '').trim() === normalizedElementRef;
        const sameFieldId = normalizedFieldId
          && String(candidateIdentity.fieldId || '').trim().toLowerCase() === normalizedFieldId;
        const sameFieldName = normalizedFieldName
          && String(candidateIdentity.fieldName || '').trim().toLowerCase() === normalizedFieldName;
        if (sameElementRef || sameFieldId || sameFieldName) {
          exactOwners.add(fieldKey);
        }
      }
      if (
        owners.size > 1
        && owners.has(currentFieldKey)
        && exactOwners.size === 0
      ) {
        return true;
      }
    }
    if (exactOwners.size > 0) {
      return exactOwners.size > 1;
    }
    return owners.size > 1;
  }

  private normalizeRuntimeSelectorForConflict(selector: unknown) {
    return String(selector || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  private buildRuntimeFieldContractIdentityIndex(runtimeFieldContracts: RuntimeFieldContract[]) {
    return buildCanonicalRuntimeFieldContractIdentityIndex(runtimeFieldContracts);
  }

  private getRuntimeFieldContractIdentities(contract: RuntimeFieldContract) {
    return getRuntimeFieldContractSemanticIdentities(contract);
  }

  private isFilledByIdentity(filledFields: Record<string, any>, identity: unknown) {
    const candidates = this.expandFieldIdentities(identity);
    if (candidates.length === 0) {
      return false;
    }
    return Object.entries(filledFields).some(([fieldIdentity, filled]) =>
      filled === true
      && candidates.some((candidate) => runtimeFieldIdentitiesMatch(candidate, fieldIdentity)));
  }

  private normalizeFieldIdentity(value: unknown) {
    return expandRuntimeFieldIdentityAliases(value)[0] || null;
  }

  private expandFieldIdentities(value: unknown) {
    return expandRuntimeFieldIdentityAliases(value);
  }

  private resolveDeclaredFieldProbeValue(
    declared: { fieldKey: string; label?: string | null },
    formData: Record<string, any>,
    outcome: Record<string, any> | null,
    contract: RuntimeFieldContract | null,
  ) {
    const candidates = [
      formData?.[declared.fieldKey],
      declared.label ? formData?.[declared.label] : undefined,
      outcome?.requestedValue,
      contract?.requestedValue,
    ];
    return candidates.find((value) => !this.isEmptyProbeComparableValue(value));
  }

  private findFieldValueEvidenceInSubmitRequest(input: {
    declared: { fieldKey: string; label?: string | null };
    contract: RuntimeFieldContract | null;
    outcome: Record<string, any> | null;
    requestedValue: any;
    submitResult: DeliverySubmitExecutionResult['submitResult'];
  }) {
    const metadata = this.asRecord(input.submitResult?.metadata);
    const requestTargets = this.buildSubmitRequestEvidenceTargets(metadata);
    const expectedPaths = this.collectFieldRequestEvidencePaths(input.declared, input.contract, input.outcome);
    for (const target of requestTargets) {
      for (const path of expectedPaths) {
        const actual = this.readProbePath(target.value, path);
        if (this.probeValuesMatch(actual, input.requestedValue, {
          contract: input.contract,
          outcome: input.outcome,
        })) {
          return {
            verified: true,
            path: path ? `${target.scope}.${path}` : target.scope,
            value: actual,
          };
        }
      }
    }
    for (const target of requestTargets) {
      const found = this.findProbeValuePath(target.value, input.requestedValue, {
        contract: input.contract,
        outcome: input.outcome,
      });
      if (found) {
        return {
          verified: true,
          path: `${target.scope}.${found.path}`,
          value: found.value,
        };
      }
    }
    return {
      verified: false,
      path: null,
      value: null,
    };
  }

  private buildSubmitRequestEvidenceTargets(metadata: Record<string, any>): SubmitRequestEvidenceTarget[] {
    const targets: SubmitRequestEvidenceTarget[] = [];
    const pushTarget = (scope: string, value: unknown) => {
      const normalizedScope = String(scope || '').trim();
      if (!normalizedScope || this.isEmptyRequestEvidenceValue(value)) {
        return;
      }
      targets.push({
        scope: normalizedScope,
        value,
      });
    };

    const request = this.asRecord(metadata.request);
    pushTarget('body', this.restoreMaskedBodyShape(request.body));
    pushTarget('query', request.query);
    pushTarget('headers', request.headers);

    const preflight = this.asRecord(metadata.preflight);
    const extractedValues = this.asRecord(preflight.extractedValues);
    this.appendCapturedSubmitRequestTargets(targets, extractedValues.submitCaptureEvents, 'captureEvents');
    this.appendCapturedSubmitRequestTargets(targets, extractedValues.submitCaptureCandidates, 'captureCandidates');
    this.appendCapturedSubmitRequestTargets(targets, this.asRecord(metadata.extractedValues).submitCaptureEvents, 'metadataCaptureEvents');
    this.appendCapturedSubmitRequestTargets(targets, this.asRecord(metadata.extractedValues).submitCaptureCandidates, 'metadataCaptureCandidates');
    return targets;
  }

  private appendCapturedSubmitRequestTargets(
    targets: SubmitRequestEvidenceTarget[],
    value: unknown,
    prefix: string,
  ) {
    if (!Array.isArray(value)) {
      return;
    }
    value.forEach((item, index) => {
      const event = this.asRecord(item);
      if (Object.keys(event).length === 0) {
        return;
      }
      const baseScope = `${prefix}.${index}`;
      const fields = this.restoreMaskedBodyShape(event.fields);
      if (!this.isEmptyRequestEvidenceValue(fields)) {
        targets.push({ scope: `${baseScope}.fields`, value: fields });
      }
      const parsedRawBody = this.parseSubmitRequestRawBody(event.rawBody, event.bodyMode);
      if (!this.isEmptyRequestEvidenceValue(parsedRawBody)) {
        targets.push({ scope: `${baseScope}.rawBody`, value: parsedRawBody });
      }
      const query = this.extractSubmitRequestQuery(event);
      if (!this.isEmptyRequestEvidenceValue(query)) {
        targets.push({ scope: `${baseScope}.query`, value: query });
      }
      if (!this.isEmptyRequestEvidenceValue(event.headers)) {
        targets.push({ scope: `${baseScope}.headers`, value: event.headers });
      }
    });
  }

  private parseSubmitRequestRawBody(rawBody: unknown, bodyMode: unknown) {
    if (rawBody === undefined || rawBody === null) {
      return null;
    }
    if (rawBody && typeof rawBody === 'object') {
      return rawBody;
    }
    const text = String(rawBody || '').trim();
    if (!text) {
      return null;
    }
    const parsedJson = this.tryParseProbeJson(text);
    if (parsedJson) {
      return parsedJson;
    }
    const mode = String(bodyMode || '').trim().toLowerCase();
    if (mode === 'form' || text.includes('=')) {
      const params = new URLSearchParams(text);
      const result: Record<string, any> = {};
      for (const [key, value] of params.entries()) {
        const parsedValue = this.tryParseProbeJson(value) ?? value;
        if (result[key] === undefined) {
          result[key] = parsedValue;
        } else if (Array.isArray(result[key])) {
          result[key].push(parsedValue);
        } else {
          result[key] = [result[key], parsedValue];
        }
      }
      if (Object.keys(result).length > 0) {
        return result;
      }
    }
    return text;
  }

  private extractSubmitRequestQuery(event: Record<string, any>) {
    const explicit = event.query;
    if (!this.isEmptyRequestEvidenceValue(explicit)) {
      return explicit;
    }
    const url = String(event.action || event.url || '').trim();
    if (!url) {
      return null;
    }
    try {
      const parsed = new URL(url);
      const result: Record<string, any> = {};
      parsed.searchParams.forEach((value, key) => {
        if (result[key] === undefined) {
          result[key] = value;
        } else if (Array.isArray(result[key])) {
          result[key].push(value);
        } else {
          result[key] = [result[key], value];
        }
      });
      return Object.keys(result).length > 0 ? result : null;
    } catch {
      return null;
    }
  }

  private isEmptyRequestEvidenceValue(value: unknown) {
    if (value === undefined || value === null) {
      return true;
    }
    if (typeof value === 'string') {
      return value.trim() === '';
    }
    if (Array.isArray(value)) {
      return value.length === 0;
    }
    if (typeof value === 'object') {
      return Object.keys(value as Record<string, any>).length === 0;
    }
    return false;
  }

  private findFieldValueEvidenceInStatusReadback(input: {
    declared: { fieldKey: string; label?: string | null };
    contract: RuntimeFieldContract | null;
    outcome: Record<string, any> | null;
    requestedValue: any;
    queryResult: DeliveryStatusExecutionResult | null;
  }) {
    if (!input.queryResult || this.isEmptyProbeComparableValue(input.requestedValue)) {
      return {
        verified: false,
        path: null,
        value: null,
      };
    }

    const statusResult = this.asRecord(input.queryResult.statusResult);
    const packet = this.asRecord(input.queryResult.packet);
    const packetOutput = this.asRecord(packet.output);
    const statusDetail = this.asRecord(statusResult.statusDetail);
    const readbackContract = this.resolveRuntimeFieldReadbackContract(input.contract, input.outcome);
    const candidates = this.buildStatusReadbackCandidates(statusResult, statusDetail, packetOutput);
    const explicitReadbackPath = String(
      readbackContract?.target?.readbackPath
      || input.contract?.readbackPath
      || '',
    ).trim();
    if (explicitReadbackPath) {
      for (const candidate of candidates) {
        const actual = this.readProbePath(candidate.value, explicitReadbackPath);
        if (this.probeValuesMatch(actual, input.requestedValue, {
          contract: input.contract,
          outcome: input.outcome,
        })) {
          return {
            verified: true,
            path: `${candidate.scope}.${explicitReadbackPath}`,
            value: actual,
          };
        }
      }
    }
    for (const candidate of candidates) {
      const found = this.findProbeValuePath(candidate.value, input.requestedValue, {
        contract: input.contract,
        outcome: input.outcome,
      });
      if (found) {
        return {
          verified: true,
          path: `${candidate.scope}.${found.path}`,
          value: found.value,
        };
      }
    }
    return {
      verified: false,
      path: null,
      value: null,
    };
  }

  private buildStatusReadbackCandidates(
    statusResult: Record<string, any>,
    statusDetail: Record<string, any>,
    packetOutput: Record<string, any>,
  ) {
    const sanitizedStatusResult = this.stripSyntheticStatusReadbackData(statusResult);
    const sanitizedStatusDetail = this.stripSyntheticStatusReadbackData(statusDetail);
    const sanitizedPacketOutput = this.stripSyntheticStatusReadbackData(packetOutput);
    return [
      { scope: 'statusResult', value: sanitizedStatusResult },
      { scope: 'statusDetail', value: sanitizedStatusDetail },
      { scope: 'packet.output', value: sanitizedPacketOutput },
    ];
  }

  private stripSyntheticStatusReadbackData(value: unknown): Record<string, any> {
    const record = this.asRecord(value);
    if (!record || Object.keys(record).length === 0) {
      return {};
    }
    return this.deepStripSyntheticStatusReadbackData(JSON.parse(JSON.stringify(record)));
  }

  private deepStripSyntheticStatusReadbackData(value: unknown): any {
    if (Array.isArray(value)) {
      return value
        .map((item) => this.deepStripSyntheticStatusReadbackData(item))
        .filter((item) => item !== undefined);
    }
    if (!value || typeof value !== 'object') {
      return value;
    }
    const record = value as Record<string, any>;
    const next: Record<string, any> = {};
    for (const [key, child] of Object.entries(record)) {
      if (['learnedQueryRuntime', 'executedSteps', 'stepResults', 'expectedFields'].includes(key)) {
        continue;
      }
      if (key === 'fieldReadbackEvidence' && Array.isArray(child)) {
        next[key] = child
          .map((item) => this.deepStripSyntheticStatusReadbackData(item))
          .filter((item) => {
            const candidate = this.asRecord(item);
            return Object.keys(candidate).length > 0 && !this.isSyntheticFieldReadbackEvidence(candidate);
          });
        continue;
      }
      next[key] = this.deepStripSyntheticStatusReadbackData(child);
    }
    return next;
  }

  private isSyntheticFieldReadbackEvidence(value: Record<string, any>) {
    const source = String(value.source || '').trim().toLowerCase();
    const path = String(value.path || '').trim().toLowerCase();
    return source.includes('expectedfield')
      || source.includes('learnedqueryruntime')
      || path.includes('learnedqueryruntime')
      || path.includes('expectedfields')
      || path.includes('executedsteps');
  }

  private collectFieldRequestEvidencePaths(
    declared: { fieldKey: string; label?: string | null },
    contract: RuntimeFieldContract | null,
    outcome: Record<string, any> | null,
  ) {
    const paths = new Set<string>();
    const writeContract = this.resolveRuntimeFieldWriteContract(contract, outcome);
    for (const patch of Array.isArray(writeContract?.requestPatches) ? writeContract.requestPatches : []) {
      const path = String(this.asRecord(patch).path || '').trim();
      if (path) {
        paths.add(path);
      }
    }
    for (const candidate of [
      writeContract?.target?.requestFieldName,
      contract?.requestFieldName,
      outcome?.requestFieldName,
      outcome?.actualFieldName,
      outcome?.fieldName,
      declared.fieldKey,
      declared.label,
    ]) {
      const normalized = String(candidate || '').trim();
      if (normalized) {
        paths.add(normalized);
      }
    }
    return [...paths];
  }

  private restoreMaskedBodyShape(value: unknown) {
    if (typeof value === 'string') {
      const parsed = this.tryParseProbeJson(value);
      return parsed ?? value;
    }
    return value;
  }

  private readProbePath(value: unknown, path: string) {
    const normalizedPath = String(path || '').trim();
    if (!normalizedPath) {
      return value;
    }
    const segments = normalizedPath.split('.').filter(Boolean);
    let current: any = value;
    for (const segment of segments) {
      if (typeof current === 'string') {
        const parsed = this.tryParseProbeJson(current);
        if (parsed === null) {
          return undefined;
        }
        current = parsed;
      }
      if (current === null || current === undefined || typeof current !== 'object') {
        return undefined;
      }
      current = Array.isArray(current) && /^\d+$/.test(segment)
        ? current[Number(segment)]
        : current[segment];
    }
    return current;
  }

  private findProbeValuePath(
    value: unknown,
    expected: unknown,
    context?: {
      contract?: RuntimeFieldContract | null;
      outcome?: Record<string, any> | null;
    },
    prefix = '',
    depth = 0,
  ): { path: string; value: any } | null {
    if (this.isEmptyProbeComparableValue(expected) || depth > 12) {
      return null;
    }
    const current = typeof value === 'string'
      ? this.tryParseProbeJson(value) ?? value
      : value;
    if (!current || typeof current !== 'object') {
      if (this.probeValuesMatch(current, expected, context)) {
        return {
          path: prefix || '$',
          value: current,
        };
      }
      return null;
    }
    if (Array.isArray(current)) {
      for (let index = 0; index < current.length; index += 1) {
        const result = this.findProbeValuePath(
          current[index],
          expected,
          context,
          prefix ? `${prefix}.${index}` : String(index),
          depth + 1,
        );
        if (result) {
          return result;
        }
      }
      if (this.probeValuesMatch(current, expected, context)) {
        return {
          path: prefix || '$',
          value: current,
        };
      }
      return null;
    }
    for (const [key, child] of Object.entries(current)) {
      const result = this.findProbeValuePath(
        child,
        expected,
        context,
        prefix ? `${prefix}.${key}` : key,
        depth + 1,
      );
      if (result) {
        return result;
      }
    }
    if (typeof value === 'string' && this.probeValuesMatch(value, expected, context)) {
      return {
        path: prefix || '$',
        value,
      };
    }
    return null;
  }

  private tryParseProbeJson(value: string) {
    const normalized = String(value || '').trim();
    if (!normalized || !((normalized.startsWith('{') && normalized.endsWith('}')) || (normalized.startsWith('[') && normalized.endsWith(']')))) {
      return null;
    }
    try {
      const parsed = JSON.parse(normalized);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  private probeValuesMatch(
    actual: unknown,
    expected: unknown,
    context?: {
      contract?: RuntimeFieldContract | null;
      outcome?: Record<string, any> | null;
    },
  ) {
    if (this.isEmptyProbeComparableValue(actual) || this.isEmptyProbeComparableValue(expected)) {
      return false;
    }
    if (this.shouldUseStrictMultiValueMatch(actual, expected, context)) {
      return this.matchStrictMultiValue(actual, expected);
    }
    const expectedValues = Array.isArray(expected) ? expected : [expected];
    const actualText = this.normalizeProbeComparableValue(actual);
    const actualCompact = this.compactProbeComparableValue(actualText);
    return expectedValues.some((item) => {
      const expectedText = this.normalizeProbeComparableValue(item);
      if (!expectedText) {
        return false;
      }
      const expectedCompact = this.compactProbeComparableValue(expectedText);
      return actualText === expectedText
        || (
          expectedCompact.length >= 4
          && actualCompact.length >= Math.max(expectedCompact.length, 4)
          && actualCompact.includes(expectedCompact)
        )
        || (actualCompact && expectedCompact && (
          actualCompact === expectedCompact
          || (
            expectedCompact.length >= 4
            && actualCompact.length >= Math.max(expectedCompact.length, 4)
            && actualCompact.includes(expectedCompact)
          )
        ));
    });
  }

  private shouldUseStrictMultiValueMatch(
    actual: unknown,
    expected: unknown,
    context?: {
      contract?: RuntimeFieldContract | null;
      outcome?: Record<string, any> | null;
    },
  ) {
    const controlFamily = String(
      context?.contract?.controlFamily
      || context?.outcome?.actualControlType
      || context?.outcome?.actualComponentType
      || context?.outcome?.actualControlRole
      || '',
    ).trim().toLowerCase();
    const interactionProtocol = String(
      context?.contract?.interactionProtocol
      || context?.outcome?.interactionProtocol
      || '',
    ).trim().toLowerCase();
    if (
      ['select', 'radio', 'checkbox', 'file'].includes(controlFamily)
      || interactionProtocol === 'choice_group'
      || interactionProtocol === 'file_attachment'
    ) {
      return true;
    }
    return this.extractComparableMultiValueTokens(actual).length > 1
      || this.extractComparableMultiValueTokens(expected).length > 1;
  }

  private matchStrictMultiValue(actual: unknown, expected: unknown) {
    const actualTokens = this.extractComparableMultiValueTokens(actual);
    const expectedTokens = this.extractComparableMultiValueTokens(expected);
    if (expectedTokens.length === 0 || actualTokens.length === 0) {
      return false;
    }
    if (expectedTokens.length === 1 && actualTokens.length === 1) {
      return actualTokens[0] === expectedTokens[0];
    }
    const actualSet = new Set(actualTokens);
    return expectedTokens.every((token) => actualSet.has(token));
  }

  private extractComparableMultiValueTokens(value: unknown) {
    const values = Array.isArray(value)
      ? value
      : this.normalizeProbeComparableValue(value)
        .split(/[、,，;；|\n]+/g)
        .map((item) => item.trim())
        .filter(Boolean);
    return [...new Set(values
      .map((item) => this.compactProbeComparableValue(this.normalizeProbeComparableValue(item)))
      .filter(Boolean))];
  }

  private normalizeProbeComparableValue(value: unknown) {
    if (Array.isArray(value)) {
      return value.map((item) => this.normalizeProbeComparableValue(item)).filter(Boolean).join('、');
    }
    if (value && typeof value === 'object') {
      return JSON.stringify(value);
    }
    return String(value ?? '').replace(/\s+/g, ' ').trim();
  }

  private compactProbeComparableValue(value: unknown) {
    return String(value ?? '').replace(/\s+/g, '').trim().toLowerCase();
  }

  private isEmptyProbeComparableValue(value: unknown) {
    if (Array.isArray(value)) {
      return value.length === 0 || value.every((item) => this.isEmptyProbeComparableValue(item));
    }
    return value === undefined || value === null || String(value).trim() === '';
  }

  private resolveRuntimeFieldWriteContract(
    contract: RuntimeFieldContract | null | undefined,
    outcome: Record<string, any> | null | undefined,
    requestPath?: string | null,
  ) {
    if (contract?.writeContract) {
      return contract.writeContract;
    }
    if (!contract && !outcome) {
      return null;
    }
    return {
      mode: 'unknown',
      target: {
        selector: String(contract?.selector || outcome?.actualFieldSelector || outcome?.selector || '').trim() || null,
        id: String(contract?.id || outcome?.actualFieldId || outcome?.fieldId || '').trim() || null,
        name: String(contract?.name || outcome?.actualFieldName || outcome?.fieldName || '').trim() || null,
        requestFieldName: String(contract?.requestFieldName || outcome?.requestFieldName || '').trim()
          || this.inferRequestFieldNameFromEvidencePath(requestPath)
          || null,
      },
      interactionProtocol: contract?.interactionProtocol || outcome?.interactionProtocol || null,
      requestPatches: Array.isArray(contract?.requestPatches) ? contract.requestPatches : undefined,
      valueSource: 'declared_input',
      verified: requestPath ? true : undefined,
      verifiedBy: requestPath ? 'request_binding' : 'unknown',
    } as RuntimeFieldContract['writeContract'];
  }

  private resolveRuntimeFieldReadbackContract(
    contract: RuntimeFieldContract | null | undefined,
    outcome: Record<string, any> | null | undefined,
    readbackPath?: string | null,
  ) {
    if (contract?.readbackContract) {
      return contract.readbackContract;
    }
    if (!contract && !outcome) {
      return null;
    }
    return {
      mode: 'unknown',
      target: {
        selector: String(contract?.selector || outcome?.actualFieldSelector || outcome?.selector || '').trim() || null,
        id: String(contract?.id || outcome?.actualFieldId || outcome?.fieldId || '').trim() || null,
        name: String(contract?.name || outcome?.actualFieldName || outcome?.fieldName || '').trim() || null,
        readbackPath: String(contract?.readbackPath || outcome?.readbackPath || '').trim() || readbackPath || null,
      },
      readbackProtocol: contract?.readbackProtocol || outcome?.readbackProtocol || null,
      verifyStrategy: contract?.verifyStrategy || outcome?.verifyStrategy || undefined,
      verified: typeof contract?.readbackVerified === 'boolean'
        ? contract.readbackVerified
        : typeof outcome?.readbackVerified === 'boolean'
          ? outcome.readbackVerified
          : readbackPath ? true : undefined,
      verifiedBy: readbackPath ? 'business_query' : 'unknown',
    } as RuntimeFieldContract['readbackContract'];
  }

  private inferRequestFieldNameFromEvidencePath(path: string | null | undefined) {
    const normalized = String(path || '').trim();
    if (!normalized) {
      return null;
    }
    const bodyPath = normalized.replace(/^(body|query|headers)\./, '');
    const parts = bodyPath.split('.').filter(Boolean);
    return parts.length > 0 ? parts[parts.length - 1] : null;
  }

  private collectBusinessRecordEvidence(
    submitResult: unknown,
    queryResult: DeliveryStatusExecutionResult | null,
    extractedValues: Record<string, any> | null,
    completionKind: 'draft' | 'submitted' | null,
  ): BusinessRecordEvidence {
    const submitRecord = this.asRecord(submitResult);
    const submitMetadata = this.asRecord(submitRecord.metadata);
    const submitResponse = this.asRecord(submitMetadata.response);
    const submitResponseData = this.asRecord(submitResponse.data);
    const submitStatusDetail = this.asRecord(submitRecord.statusDetail);
    const queryRecord = this.asRecord(queryResult?.statusResult);
    const queryStatusDetail = this.asRecord(queryRecord.statusDetail);
    const queryPacketOutput = this.asRecord(queryResult?.packet?.output);
    const extracted = this.asRecord(extractedValues);
    const submitIsStub = [
      submitRecord,
      submitMetadata,
      submitResponse,
      submitResponseData,
      submitStatusDetail,
    ].some((item) => isStubExecutionMetadata(item));
    const queryIsStub = [
      queryRecord,
      queryStatusDetail,
      queryPacketOutput,
    ].some((item) => isStubExecutionMetadata(item));
    if (submitIsStub || queryIsStub) {
      return {
        hasBusinessRecord: false,
        recordIds: [],
        queryConfirmed: false,
        completionKind: completionKind || 'unknown',
      };
    }
    const queryRecordIds = this.collectExternalRecordIds([
      queryRecord.submissionId,
      queryRecord.businessRecordId,
      queryRecord.recordId,
      ...this.asStringArray(queryRecord.businessRecordIds),
      queryStatusDetail.submissionId,
      queryStatusDetail.businessRecordId,
      ...this.asStringArray(queryStatusDetail.businessRecordIds),
      queryPacketOutput.submissionId,
      queryPacketOutput.businessRecordId,
      ...this.asStringArray(queryPacketOutput.businessRecordIds),
    ]);
    const submitRecordIds = this.collectExternalRecordIds([
      submitRecord.submissionId,
      submitRecord.businessRecordId,
      submitRecord.recordId,
      ...this.asStringArray(submitMetadata.businessRecordIds),
      String(submitResponseData.submissionId || '').trim(),
      String(submitResponseData.businessRecordId || '').trim(),
      String(submitResponseData.recordId || '').trim(),
    ]);
    const submitTruth = this.asRecord(submitMetadata.businessTruth);
    const submitTruthSignals = this.asStringArray(submitTruth.signals);
    const submitHasBusinessTruth = submitRecord.success === true
      && submitRecordIds.length > 0
      && (
        String(submitTruth.status || '').trim().toLowerCase() === 'positive'
        || this.asStringArray(submitMetadata.businessRecordSignals).length > 0
        || submitTruthSignals.length > 0
      );
    const queryConfirmed = Boolean(
      queryResult?.packet?.success === true
      && String(queryRecord.status || '').trim().toLowerCase() !== 'error'
      && queryRecordIds.length > 0
      && this.hasExplicitBusinessRecordSignal(queryRecord, queryStatusDetail, queryPacketOutput)
    );
    const hasBusinessRecord = queryConfirmed || submitHasBusinessTruth;
    return {
      hasBusinessRecord,
      recordIds: hasBusinessRecord ? this.dedupeStrings([...queryRecordIds, ...submitRecordIds]) : [],
      queryConfirmed,
      submitConfirmed: submitHasBusinessTruth,
      completionKind: completionKind || 'unknown',
    };
  }

  private collectExternalRecordIds(values: unknown[]) {
    return this.dedupeStrings(
      values
        .map((value) => normalizeExternalSubmissionId(value))
        .filter(Boolean),
    );
  }

  private hasExplicitBusinessRecordSignal(
    queryRecord: Record<string, any>,
    queryStatusDetail: Record<string, any>,
    queryPacketOutput: Record<string, any>,
  ) {
    if (Object.keys(queryRecord).length === 0 && Object.keys(queryStatusDetail).length === 0 && Object.keys(queryPacketOutput).length === 0) {
      return false;
    }

    const explicitFlags = [
      queryRecord.exists,
      queryRecord.found,
      queryRecord.recordExists,
      queryRecord.businessRecordExists,
      queryStatusDetail.exists,
      queryStatusDetail.found,
      queryStatusDetail.recordExists,
      queryStatusDetail.businessRecordExists,
      queryPacketOutput.exists,
      queryPacketOutput.found,
      queryPacketOutput.recordExists,
      queryPacketOutput.businessRecordExists,
    ];
    if (explicitFlags.some((value) => value === true)) {
      return true;
    }

    const explicitIdLists = [
      ...this.asStringArray(queryRecord.businessRecordIds),
      ...this.asStringArray(queryStatusDetail.businessRecordIds),
      ...this.asStringArray(queryPacketOutput.businessRecordIds),
    ];
    if (explicitIdLists.length > 0) {
      return true;
    }

    const explicitObjects = [
      queryStatusDetail.applicationId,
      queryStatusDetail.businessId,
      queryStatusDetail.workId,
      queryStatusDetail.instanceId,
      queryStatusDetail.processInstanceId,
      queryStatusDetail.rawResponse,
      queryPacketOutput.applicationId,
      queryPacketOutput.businessId,
      queryPacketOutput.workId,
      queryPacketOutput.instanceId,
      queryPacketOutput.processInstanceId,
    ];
    return explicitObjects.some((value) => String(value || '').trim().length > 0);
  }

  private dedupeStrings(values: unknown[]) {
    return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
  }

  private asStringArray(value: unknown) {
    if (!Array.isArray(value)) {
      return [];
    }
    return this.dedupeStrings(value);
  }

  private asRecord(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, any>;
  }

  private resolveExecutionBaselineSnapshot(
    execution: DeliverySubmitExecutionResult,
  ): Record<string, any> | null {
    const submitMetadata = this.asRecord(execution.submitResult?.metadata);
    const packetEvidence = this.asRecord(execution.packet?.evidence);
    const packetOutput = this.asRecord(execution.packet?.output);
    const candidates = [
      submitMetadata.finalSnapshot,
      this.asRecord(submitMetadata.preflight).finalSnapshot,
      packetEvidence.finalSnapshot,
      packetOutput.finalSnapshot,
    ];
    for (const candidate of candidates) {
      const record = this.asRecord(candidate);
      if (Array.isArray(record.interactiveElements) && record.interactiveElements.length > 0) {
        return record;
      }
    }
    return null;
  }

  private resolveExecutionBaselineExtractedValues(
    execution: DeliverySubmitExecutionResult,
  ): Record<string, any> | null {
    const extractedValues = extractPreflightValuesFromExecutionPayload(execution.submitResult)
      || extractPreflightValuesFromExecutionPayload(execution.packet)
      || null;
    return extractedValues && typeof extractedValues === 'object' && !Array.isArray(extractedValues)
      ? extractedValues as Record<string, any>
      : null;
  }

  private resolveDefinitionFromExecution(
    execution: DeliverySubmitExecutionResult,
  ): Record<string, any> | null {
    const submitMetadata = this.asRecord(execution.submitResult?.metadata);
    const candidates = [
      submitMetadata.pageFlowDefinition,
      submitMetadata.definition,
      this.asRecord(submitMetadata.runtimeManifest).definition,
    ];
    for (const candidate of candidates) {
      const record = this.asRecord(candidate);
      if (Object.keys(record).length > 0) {
        return record;
      }
    }
    return null;
  }

  private resolveExecutionProcessCode(
    execution: DeliverySubmitExecutionResult,
  ) {
    const definition = this.resolveDefinitionFromExecution(execution);
    return String(definition?.processCode || definition?.code || '').trim();
  }

  private resolveExecutionProcessName(
    execution: DeliverySubmitExecutionResult,
  ) {
    const definition = this.resolveDefinitionFromExecution(execution);
    return String(definition?.processName || definition?.name || '').trim();
  }

  private resolveFieldOutcome(fieldOutcomes: Record<string, any>, item: {
    fieldKey: string;
    label?: string | null;
  }) {
    const candidateKeys = [
      item.fieldKey,
      item.label,
    ]
      .flatMap((value) => this.expandFieldIdentities(value))
      .filter(Boolean);
    for (const key of candidateKeys) {
      const value = fieldOutcomes[key];
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value as Record<string, any>;
      }
    }
    for (const [key, value] of Object.entries(fieldOutcomes)) {
      if (
        value
        && typeof value === 'object'
        && !Array.isArray(value)
        && candidateKeys.some((candidate) => runtimeFieldIdentitiesMatch(candidate, key))
      ) {
        return value as Record<string, any>;
      }
    }
    return null;
  }

  private inferAutoValidationMimeType(filename: string) {
    const normalized = filename.trim().toLowerCase();
    if (normalized.endsWith('.pdf')) return 'application/pdf';
    if (normalized.endsWith('.png')) return 'image/png';
    if (normalized.endsWith('.jpg') || normalized.endsWith('.jpeg')) return 'image/jpeg';
    if (normalized.endsWith('.doc')) return 'application/msword';
    if (normalized.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (normalized.endsWith('.xls')) return 'application/vnd.ms-excel';
    if (normalized.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    return 'text/plain';
  }

  private getProcessRuntimeQueryPaths(uiHints: Record<string, any>, definition: Record<string, any>) {
    const runtimeManifest = uiHints?.runtimeManifest && typeof uiHints.runtimeManifest === 'object'
      ? uiHints.runtimeManifest as Record<string, any>
      : null;
    const runtime = definition?.runtime && typeof definition.runtime === 'object'
      ? definition.runtime as Record<string, any>
      : null;
    const queryStatusPaths = Array.isArray(runtimeManifest?.capabilities?.queryStatus)
      ? runtimeManifest.capabilities.queryStatus
      : Array.isArray(definition?.executionModes?.queryStatus)
        ? definition.executionModes.queryStatus
        : Array.isArray(runtime?.networkStatus?.paths)
          ? runtime.networkStatus.paths
          : [];
    return queryStatusPaths
      .map((item: any) => String(item || '').trim().toLowerCase())
      .filter((item: string): item is 'api' | 'url' | 'vision' =>
        item === 'api' || item === 'url' || item === 'vision');
  }

  private hasApiSubmitCapability(uiHints: Record<string, any>, definition: Record<string, any>) {
    const runtimeManifest = resolveProcessRuntimeManifest(uiHints).manifest;
    const submitCapabilities = Array.isArray(runtimeManifest?.capabilities?.submit)
      ? runtimeManifest.capabilities.submit
      : [];
    if (submitCapabilities.includes('api')) {
      return true;
    }
    const manualApiTools = Array.isArray(definition?.metadata?.manualApi?.tools)
      ? definition.metadata.manualApi.tools as Array<Record<string, any>>
      : [];
    return manualApiTools.some((tool) =>
      String(tool?.category || '').trim().toLowerCase() === 'submit'
      && String(tool?.apiEndpoint || tool?.url || '').trim(),
    );
  }

  private hasApiStatusCapability(uiHints: Record<string, any>, definition: Record<string, any>) {
    const runtimeManifest = resolveProcessRuntimeManifest(uiHints).manifest;
    const queryCapabilities = Array.isArray(runtimeManifest?.capabilities?.queryStatus)
      ? runtimeManifest.capabilities.queryStatus
      : [];
    if (queryCapabilities.includes('api')) {
      return true;
    }
    const manualApiTools = Array.isArray(definition?.metadata?.manualApi?.tools)
      ? definition.metadata.manualApi.tools as Array<Record<string, any>>
      : [];
    return manualApiTools.some((tool) =>
      String(tool?.category || '').trim().toLowerCase() === 'query'
      && String(tool?.apiEndpoint || tool?.url || '').trim(),
    );
  }

  private hasPageFlowSubmitCapability(definition: Record<string, any>) {
    if (isDirectLinkPageFlowDefinition(definition)) {
      return hasPageFlowNetworkRequest(definition.runtime?.networkSubmit)
        || Array.isArray(definition.runtime?.preflight?.steps);
    }
    return Array.isArray(definition.actions?.submit?.steps) && definition.actions.submit.steps.length > 0;
  }

  private hasPageFlowStatusCapability(definition: Record<string, any>) {
    if (isDirectLinkPageFlowDefinition(definition)) {
      return hasPageFlowNetworkRequest(definition.runtime?.networkStatus);
    }
    return Array.isArray(definition.actions?.queryStatus?.steps) && definition.actions.queryStatus.steps.length > 0;
  }

  private buildBaseEndpointChecks(input: {
    processCode: string;
    processName: string;
    accessMode: 'api' | 'page_flow';
    submitAvailable: boolean;
    statusAvailable: boolean;
    uiHints: Record<string, any>;
    definition: Record<string, any>;
  }): BootstrapRuntimeProbeEndpointCheck[] {
    if (input.accessMode === 'api') {
      const endpoints = this.resolveApiEndpointDescriptors(input.uiHints, input.definition);
      const submitEndpoint = endpoints.find((item) => item.category === 'submit');
      const queryEndpoint = endpoints.find((item) => item.category === 'query');
      return [
        {
          endpointName: submitEndpoint?.name || `${input.processName} submit`,
          category: 'submit',
          method: submitEndpoint?.method || 'API',
          path: submitEndpoint?.path || `inline://${input.processCode}/submit`,
          status: input.submitAvailable ? 'skipped' : 'failed',
          checkedWith: 'system_preflight',
          reachable: input.submitAvailable,
          usable: false,
        },
        {
          endpointName: queryEndpoint?.name || `${input.processName} status query`,
          category: 'status_query',
          method: queryEndpoint?.method || 'API',
          path: queryEndpoint?.path || `inline://${input.processCode}/status`,
          status: input.statusAvailable ? 'skipped' : 'failed',
          checkedWith: 'system_preflight',
          reachable: input.statusAvailable,
          usable: false,
        },
      ];
    }

    const pageFlowMethodLabel = isDirectLinkPageFlowDefinition(input.definition) ? 'URL' : 'RPA';
    return [
      {
        endpointName: `${input.processName} submit`,
        category: 'submit',
        method: pageFlowMethodLabel,
        path: `inline://${input.processCode}/submit`,
        status: input.submitAvailable ? 'skipped' : 'failed',
        checkedWith: 'system_preflight',
        reachable: input.submitAvailable,
        usable: false,
      },
      {
        endpointName: `${input.processName} status query`,
        category: 'status_query',
        method: pageFlowMethodLabel,
        path: `inline://${input.processCode}/status`,
        status: input.statusAvailable ? 'skipped' : 'failed',
        checkedWith: 'system_preflight',
        reachable: input.statusAvailable,
        usable: false,
      },
    ];
  }

  private resolveApiEndpointDescriptors(uiHints: Record<string, any>, definition: Record<string, any>) {
    const runtimeManifest = resolveProcessRuntimeManifest(uiHints).manifest;
    const manifestEndpoints = Array.isArray(runtimeManifest?.endpoints)
      ? runtimeManifest.endpoints as Array<Record<string, any>>
      : [];
    const normalizedManifestEndpoints = manifestEndpoints
      .map((endpoint) => ({
        name: String(endpoint.name || '').trim(),
        category: String(endpoint.category || '').trim().toLowerCase(),
        method: String(endpoint.method || 'POST').trim().toUpperCase(),
        path: String(endpoint.path || endpoint.url || '').trim(),
      }))
      .filter((endpoint) => endpoint.category && endpoint.path);
    if (normalizedManifestEndpoints.length > 0) {
      return normalizedManifestEndpoints;
    }

    const manualApiTools = Array.isArray(definition?.metadata?.manualApi?.tools)
      ? definition.metadata.manualApi.tools as Array<Record<string, any>>
      : [];
    return manualApiTools
      .map((tool) => {
        const category = String(tool?.category || '').trim().toLowerCase();
        if (category !== 'submit' && category !== 'query') {
          return null;
        }
        return {
          name: String(tool?.toolDescription || '').trim(),
          category,
          method: String(tool?.httpMethod || tool?.method || 'POST').trim().toUpperCase(),
          path: String(tool?.apiEndpoint || tool?.url || '').trim(),
        };
      })
      .filter(Boolean) as Array<{
        name: string;
        category: string;
        method: string;
        path: string;
      }>;
  }

  private mapUnexpectedProbeFailureType(error: unknown): BootstrapRuntimeProbeFailureType {
    const message = String((error as any)?.message || '').trim();
    const classifiedRuntimeError = this.classifyRuntimeProbeFailureMessage(message);
    if (classifiedRuntimeError) {
      return classifiedRuntimeError;
    }
    if (/connector .* not found|missing connector seed|未加载到可执行的流程定义|未定义可执行的提交链路/i.test(message)) {
      return 'missing_submit';
    }
    if (/auth|登录态|认证|cookie|token|401|403|forbidden|unauthori/i.test(message)) {
      return 'auth_failed';
    }
    if (/payload|parameter|param|required|字段|样例/i.test(message)) {
      return 'param_error';
    }
    if (/network|connect|econn|timeout|timed out/i.test(message)) {
      return 'network_unreachable';
    }
    if (/404|not found/i.test(message)) {
      return 'endpoint_not_found';
    }
    if (/500|502|503|server|服务端/i.test(message)) {
      return 'server_error';
    }
    return 'unknown';
  }

  private classifyRuntimeProbeFailureMessage(
    message: string,
  ): Extract<BootstrapRuntimeProbeFailureType, 'locator_missing' | 'probe_timeout'> | null {
    const normalized = String(message || '').trim();
    if (!normalized) {
      return null;
    }
    if (/unable to build locator|locator .*missing|browser element .*required|无法.*定位|定位.*失败/i.test(normalized)) {
      return 'locator_missing';
    }
    if (/timeout of \d+ms exceeded|probe.*timeout|runtime.*timeout|timed out/i.test(normalized)) {
      return 'probe_timeout';
    }
    return null;
  }

  private buildUnexpectedProbeFailureResult(input: {
    checkedAt: string;
    processCode: string;
    processName: string;
    accessMode: 'api' | 'page_flow';
    definition?: Record<string, any>;
    reason: string;
    failureType: BootstrapRuntimeProbeFailureType;
    diagnostics?: Record<string, any>;
    probeAttempts?: BootstrapRuntimeProbeAttempt[];
  }): BootstrapRuntimeProbeResult {
    const pageFlowMethodLabel = input.accessMode === 'page_flow' && input.definition && isDirectLinkPageFlowDefinition(input.definition)
      ? 'URL'
      : 'RPA';
    const endpointChecks = input.accessMode === 'api'
      ? [
          {
            endpointName: `${input.processName} submit`,
            category: 'submit',
            method: 'API',
            path: `inline://${input.processCode}/submit`,
            status: 'failed' as const,
            checkedWith: 'system_submit_probe' as const,
            reachable: false,
            usable: false,
            failureType: input.failureType,
            reason: input.reason,
          },
          {
            endpointName: `${input.processName} status query`,
            category: 'status_query',
            method: 'API',
            path: `inline://${input.processCode}/status`,
            status: 'skipped' as const,
            checkedWith: 'system_submit_probe' as const,
            reachable: false,
            usable: false,
            reason: '提交未成功，未执行状态查询',
          },
        ]
      : [
          {
            endpointName: `${input.processName} submit`,
            category: 'submit',
            method: pageFlowMethodLabel,
            path: `inline://${input.processCode}/submit`,
            status: 'failed' as const,
            checkedWith: 'system_submit_probe' as const,
            reachable: false,
            usable: false,
            failureType: input.failureType,
            reason: input.reason,
          },
          {
            endpointName: `${input.processName} status query`,
            category: 'status_query',
            method: pageFlowMethodLabel,
            path: `inline://${input.processCode}/status`,
            status: 'skipped' as const,
            checkedWith: 'system_submit_probe' as const,
            reachable: false,
            usable: false,
            reason: '提交未成功，未执行状态查询',
          },
        ];

    return {
      status: 'failed',
      overall: 'failed',
      reason: `系统自动试跑失败：${input.reason}`,
      checkedMode: 'system_submit_probe',
      checkedAt: input.checkedAt,
      failureType: input.failureType,
      repairable: input.failureType === 'missing_submit'
        || input.failureType === 'param_error'
        || input.failureType === 'field_verification_incomplete'
        || input.failureType === 'locator_missing'
        || input.failureType === 'probe_timeout',
      probeAttempts: input.probeAttempts,
      probeSummary: this.summarizeProbeAttempts(input.probeAttempts, false),
      endpointChecks,
      diagnostics: input.diagnostics,
    };
  }

  private createProbeDiagnosticTrace(stage: string): BootstrapRuntimeProbeDiagnosticTrace {
    return {
      stage,
      stages: [{
        stage,
        at: new Date().toISOString(),
      }],
    };
  }

  private appendProbeDiagnosticTrace(
    trace: BootstrapRuntimeProbeDiagnosticTrace,
    stage: string,
    details?: Record<string, any>,
  ) {
    trace.stage = stage;
    trace.stages.push({
      stage,
      at: new Date().toISOString(),
      ...(details ? { details: sanitizeStructuredData(details) } : {}),
    });
  }

  private finalizeProbeDiagnosticTrace(
    trace: BootstrapRuntimeProbeDiagnosticTrace,
    details?: Record<string, any>,
  ) {
    const compactedTrace = {
      ...trace,
      stages: this.compactProbeDiagnosticStages(trace.stages),
    };
    return sanitizeStructuredData({
      ...compactedTrace,
      ...(details ? { details: sanitizeStructuredData(details) } : {}),
    });
  }

  private compactProbeDiagnosticStages(stages: BootstrapRuntimeProbeDiagnosticTrace['stages']) {
    const items = Array.isArray(stages) ? stages : [];
    if (items.length <= 20) {
      return items;
    }

    const head = items.slice(0, 8);
    const tail = items.slice(-11);
    return [
      ...head,
      {
        stage: 'diagnostic_stages_omitted',
        at: new Date().toISOString(),
        details: {
          omittedStageCount: Math.max(0, items.length - head.length - tail.length),
        },
      },
      ...tail,
    ];
  }
}
