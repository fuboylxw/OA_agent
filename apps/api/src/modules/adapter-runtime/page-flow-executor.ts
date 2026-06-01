import type {
  BrowserPageSnapshot,
  PageFlowDefinition,
  PageLocatorKind,
  PageRuntimeDefinition,
  PageStepActionType,
  RuntimeFieldReadbackContract,
  RuntimeFieldWriteContract,
} from '@uniflow/shared-types';
import type { RuntimeExecutionObserver } from '../delivery-runtime/runtime-execution-observer';

export type PageFlowExecutionAction = 'submit' | 'queryStatus';
export type PageFlowExecutorMode = 'local' | 'browser';

export interface PageFlowExecutionTicket {
  ticket?: string;
  jumpUrl?: string;
  headers?: Record<string, string>;
  metadata?: Record<string, any>;
}

export interface PageFlowExecutionInput {
  action: PageFlowExecutionAction;
  flow: PageFlowDefinition;
  runtime: PageRuntimeDefinition;
  payload: Record<string, any>;
  ticket: PageFlowExecutionTicket;
  runtimeObserver?: RuntimeExecutionObserver;
}

export interface PageFlowExecutionTimelineItem {
  timestamp: string;
  status: string;
  operator?: string;
  comment?: string;
}

export interface PageFlowExecutedStep {
  index: number;
  type: PageStepActionType;
  selector?: string;
  fieldKey?: string;
  status: 'simulated' | 'planned' | 'executed' | 'recovered' | 'skipped' | 'failed';
  value?: any;
  description?: string;
  elementRef?: string;
  targetKind?: PageLocatorKind;
  snapshotId?: string;
  errorMessage?: string;
  fieldOutcome?: {
    state: 'filled' | 'choice_selected' | 'upload_attached' | 'system_derived' | 'readonly' | 'unresolved';
    reason?: string;
    interactionProtocol?: string;
    readbackProtocol?: string;
    controlRole?: string;
    controlType?: string;
    actualControlRole?: string;
    actualControlType?: string;
    actualComponentType?: string;
    actualFieldKey?: string;
    actualFieldLabel?: string;
    actualFieldId?: string;
    actualFieldName?: string;
    actualFieldSelector?: string;
    requestFieldKey?: string;
    requestFieldSelector?: string;
    requestFieldLabel?: string;
    selector?: string;
    fieldSelector?: string;
    fieldName?: string;
    fieldId?: string;
    fieldLabel?: string;
    previousValue?: string;
    requestedValue?: string;
    readbackValue?: string;
    readbackVerified?: boolean;
    writeContract?: RuntimeFieldWriteContract | null;
    readbackContract?: RuntimeFieldReadbackContract | null;
    readbackReason?: string;
    readbackObservedKind?: 'value' | 'choice' | 'toggle' | 'hidden_value' | 'text' | 'unknown';
    readbackObservedValues?: string[];
    readbackSource?: 'structured';
    interactionDiagnostics?: Record<string, any>;
  };
}

export interface PageFlowRecoveryAttempt {
  stepIndex: number;
  reason: string;
  recovered: boolean;
  snapshotId?: string;
}

export interface PageFlowFieldProbeAttempt {
  fieldKey: string;
  label?: string;
  selector?: string;
  elementRef?: string;
  controlFamily?: string;
  protocol?: string;
  phase?: string;
  failureKind?: string;
  success: boolean;
  reason?: string;
  requestedValue?: string;
  readbackValue?: string;
  writeContract?: RuntimeFieldWriteContract | null;
  readbackContract?: RuntimeFieldReadbackContract | null;
  at?: string;
}

export interface PageFlowExecutionResult {
  success: boolean;
  submissionId?: string;
  status?: string;
  exists?: boolean | null;
  found?: boolean | null;
  recordExists?: boolean | null;
  businessRecordExists?: boolean | null;
  businessRecordId?: string | null;
  businessRecordIds?: string[];
  message?: string;
  timeline?: PageFlowExecutionTimelineItem[];
  executedSteps: PageFlowExecutedStep[];
  extractedValues?: Record<string, any>;
  jumpUrl?: string;
  ticketIssued: boolean;
  ticketMetadata?: Record<string, any>;
  snapshots?: BrowserPageSnapshot[];
  finalSnapshot?: BrowserPageSnapshot;
  recoveryAttempts?: PageFlowRecoveryAttempt[];
  fieldProbeAttempts?: PageFlowFieldProbeAttempt[];
  session?: {
    executor: PageFlowExecutorMode;
    provider?: string;
    requestedProvider?: string;
    sessionId?: string;
    entryUrl?: string;
    jumpUrl?: string;
    headless?: boolean;
  };
}

export interface PageFlowExecutor {
  execute(input: PageFlowExecutionInput): Promise<PageFlowExecutionResult>;
}
