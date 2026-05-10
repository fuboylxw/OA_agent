import type {
  BrowserPageSnapshot,
  PageFlowDefinition,
  PageLocatorKind,
  PageRuntimeDefinition,
  PageStepActionType,
} from '@uniflow/shared-types';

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
  status: 'simulated' | 'planned' | 'executed' | 'recovered' | 'failed';
  value?: any;
  description?: string;
  elementRef?: string;
  targetKind?: PageLocatorKind;
  snapshotId?: string;
  errorMessage?: string;
  fieldOutcome?: {
    state: 'filled' | 'choice_selected' | 'upload_attached' | 'system_derived' | 'readonly' | 'unresolved';
    reason?: string;
    controlRole?: string;
    controlType?: string;
  };
}

export interface PageFlowRecoveryAttempt {
  stepIndex: number;
  reason: string;
  recovered: boolean;
  snapshotId?: string;
}

export interface PageFlowExecutionResult {
  success: boolean;
  submissionId?: string;
  status?: string;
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
