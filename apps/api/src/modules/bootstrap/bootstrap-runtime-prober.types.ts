import type {
  DeliveryStatusExecutionResult,
  DeliverySubmitExecutionResult,
} from '../delivery-runtime/delivery-agent.types';
import type { RuntimeExecutionObserver } from '../delivery-runtime/runtime-execution-observer';
import type { DeliveryPath, RuntimeFieldContract, RuntimeFieldOptionBinding } from '@uniflow/shared-types';
import type { PageFlowFieldProbeAttempt } from '../adapter-runtime/page-flow-executor';

export type BootstrapRuntimeProbeAttemptPhase = 'submit' | 'status_query' | 'field_probe';
export type BootstrapRuntimeProbeAttemptMode = 'deterministic' | 'llm_assisted';
export type BootstrapRuntimeProbeAttemptStrategy =
  | 'delivery_submit'
  | 'declared_query_status'
  | 'dynamic_query_status'
  | 'field_evidence_evaluation';
export type BootstrapRuntimeProbeAttemptAccessPath =
  | 'api'
  | 'url'
  | 'browser'
  | 'unknown';

export interface BootstrapRuntimeProbeAttempt {
  phase: BootstrapRuntimeProbeAttemptPhase;
  strategy: BootstrapRuntimeProbeAttemptStrategy;
  accessPath: BootstrapRuntimeProbeAttemptAccessPath;
  mode: BootstrapRuntimeProbeAttemptMode;
  startedAt: string;
  finishedAt: string;
  success: boolean;
  confirmed?: boolean;
  candidateIndex?: number;
  candidateDescriptor?: Record<string, any> | null;
  error?: string | null;
  details?: Record<string, any>;
}

export type BootstrapRuntimeFieldProbeStatus = 'verified' | 'needs_probe' | 'blocked' | 'skipped';

export interface BootstrapRuntimeFieldProbeResult {
  fieldKey: string;
  label?: string | null;
  required: boolean;
  role?: string | null;
  declaredControlType?: string | null;
  probeStatus: BootstrapRuntimeFieldProbeStatus;
  controlFamily?: RuntimeFieldContract['controlFamily'] | null;
  writeContract?: RuntimeFieldContract['writeContract'] | null;
  readbackContract?: RuntimeFieldContract['readbackContract'] | null;
  interactionProtocol?: RuntimeFieldContract['interactionProtocol'] | null;
  readbackProtocol?: RuntimeFieldContract['readbackProtocol'] | null;
  strategyTried?: RuntimeFieldContract['probeStrategy'] | 'unknown' | null;
  verifyStrategy?: RuntimeFieldContract['verifyStrategy'] | 'unknown' | null;
  matchedRuntimeFieldKey?: string | null;
  outcomeState?: string | null;
  uiReadbackVerified?: boolean;
  readbackVerified: boolean;
  requestVerified?: boolean;
  businessVerified?: boolean;
  optionBindings?: RuntimeFieldOptionBinding[];
  requestPath?: string | null;
  readbackPath?: string | null;
  requestBound: boolean;
  systemResolved: boolean;
  readonlyResolved: boolean;
  evidence: string[];
  runtimeAttemptCount?: number;
  runtimeFailedAttemptCount?: number;
  runtimeLastAttempt?: PageFlowFieldProbeAttempt | null;
  runtimeFailureKinds?: string[];
  runtimeExhaustedProtocols?: string[];
  runtimeExhaustedTargets?: Array<{
    protocol?: string | null;
    selector?: string | null;
    elementRef?: string | null;
  }>;
  blockingReason?: string | null;
  nextProbePlan?: {
    objective: 'locate_and_write_field' | 'verify_written_value' | 'verify_system_resolved_field' | 'none';
    needsLlm: boolean;
    requiredEvidence: string[];
    candidateHints?: Record<string, any>;
    interactionProtocol?: RuntimeFieldContract['interactionProtocol'] | null;
    readbackProtocol?: RuntimeFieldContract['readbackProtocol'] | null;
  } | null;
}

export interface BootstrapRuntimeFieldProbeSummary {
  totalFields: number;
  hardFields: number;
  verifiedFields: number;
  needsProbeFields: number;
  blockedFields: number;
  skippedFields: number;
  readbackVerifiedFields: number;
  requestVerifiedFields?: number;
  businessVerifiedFields?: number;
  requestBoundOnlyFields: number;
  unverifiedHardFieldKeys: string[];
}

export interface BootstrapRuntimeFieldDependency {
  fieldKey: string;
  relation: 'depends_on' | 'activates' | 'rerenders_after_write';
  targetFieldKey: string;
  reason?: string | null;
}

export interface BootstrapRuntimeFieldContractArtifact {
  fieldKey: string;
  label?: string | null;
  required: boolean;
  role?: string | null;
  declaredControlType?: string | null;
  controlFamily?: RuntimeFieldContract['controlFamily'] | null;
  interactionProtocol?: RuntimeFieldContract['interactionProtocol'] | null;
  readbackProtocol?: RuntimeFieldContract['readbackProtocol'] | null;
  verificationStatus: BootstrapRuntimeFieldProbeStatus;
  truthLevel?: RuntimeFieldContract['truthLevel'] | null;
  requestPath?: string | null;
  readbackPath?: string | null;
  writeContract?: RuntimeFieldContract['writeContract'] | null;
  readbackContract?: RuntimeFieldContract['readbackContract'] | null;
  requestBound: boolean;
  readbackVerified: boolean;
  requestVerified?: boolean;
  businessVerified?: boolean;
  optionBindings?: RuntimeFieldOptionBinding[];
  systemResolved: boolean;
  readonlyResolved: boolean;
  matchedRuntimeFieldKey?: string | null;
  outcomeState?: string | null;
  evidence: string[];
  blockingReason?: string | null;
  dependencies?: BootstrapRuntimeFieldDependency[];
}

export interface BootstrapRuntimeFlowBlueprintArtifact {
  processCode: string;
  processName: string;
  accessMode: 'page_flow' | 'api';
  orderedFieldKeys: string[];
  verifiedFieldKeys: string[];
  unresolvedFieldKeys: string[];
  definition: Record<string, any>;
  uiHints: Record<string, any>;
}

export interface BootstrapRuntimeStatusDiscoveryOutcome {
  queryResult: DeliveryStatusExecutionResult | null;
  attempts: BootstrapRuntimeProbeAttempt[];
  usedLlm: boolean;
  candidateCount: number;
}

export interface BootstrapRuntimeDynamicStatusDiscoveryInput {
  templateId?: string | null;
  connectorId: string;
  processCode: string;
  processName: string;
  uiHints: Record<string, any>;
  tenantId: string;
  userId?: string;
  submissionId: string;
  formData?: Record<string, any>;
  execution: DeliverySubmitExecutionResult;
  existingQueryResult: DeliveryStatusExecutionResult | null;
  runtimeObserver?: RuntimeExecutionObserver;
}

export interface BootstrapRuntimeProbeExecutionInput {
  accessMode: 'api' | 'page_flow';
  templateId?: string | null;
  connectorId: string;
  processCode: string;
  processName: string;
  uiHints: Record<string, any>;
  tenantId: string;
  userId?: string;
  formData: Record<string, any>;
  attachments: Array<{
    filename: string;
    content: Buffer;
    mimeType?: string;
    fieldKey?: string | null;
  }>;
  queryPaths: DeliveryPath[];
  statusAvailable: boolean;
  runtimeObserver?: RuntimeExecutionObserver;
  attemptDynamicStatusDiscovery?: (
    input: BootstrapRuntimeDynamicStatusDiscoveryInput,
  ) => Promise<BootstrapRuntimeStatusDiscoveryOutcome | null>;
}

export interface BootstrapRuntimeProbeExecutionResult {
  execution: DeliverySubmitExecutionResult;
  queryResult: DeliveryStatusExecutionResult | null;
  statusAvailable: boolean;
  probeAttempts: BootstrapRuntimeProbeAttempt[];
  llmAssistUsed: boolean;
}

export class BootstrapRuntimeProbeExecutionError extends Error {
  constructor(
    message: string,
    readonly probeAttempts: BootstrapRuntimeProbeAttempt[],
  ) {
    super(message);
    this.name = 'BootstrapRuntimeProbeExecutionError';
  }
}
