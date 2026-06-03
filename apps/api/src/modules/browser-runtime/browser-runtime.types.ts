import type {
  BrowserPageSnapshot,
  PageFlowDefinition,
  PageRuntimeDefinition,
  RuntimeFieldReadbackContract,
  RuntimeFieldWriteContract,
} from '@uniflow/shared-types';
import type { RuntimeExecutionObserver } from '../delivery-runtime/runtime-execution-observer';
import type {
  PageFlowExecutedStep,
  PageFlowExecutionAction,
  PageFlowExecutionTicket,
  PageFlowRecoveryAttempt,
} from '../adapter-runtime/page-flow-executor';

export interface BrowserTaskRequest {
  action: PageFlowExecutionAction;
  flow: PageFlowDefinition;
  runtime: PageRuntimeDefinition;
  payload: Record<string, any>;
  ticket: PageFlowExecutionTicket;
  runtimeObserver?: RuntimeExecutionObserver;
}

export interface BrowserTaskWarning {
  code: string;
  message: string;
}

export interface BrowserCapturedRegion {
  id: string;
  role: 'header' | 'navigation' | 'main' | 'form' | 'table' | 'dialog' | 'sidebar' | 'footer' | 'status';
  name: string;
  summary?: string;
  elementSelectors?: string[];
}

export interface BrowserCapturedFormField {
  label?: string;
  fieldKey?: string;
  required?: boolean;
  selector?: string;
}

export interface BrowserCapturedForm {
  id: string;
  name: string;
  fields: BrowserCapturedFormField[];
}

export interface BrowserCapturedTable {
  id: string;
  name: string;
  summary?: string;
}

export interface BrowserCapturedDialog {
  id: string;
  title: string;
  summary?: string;
}

export interface BrowserPageCapture {
  title: string;
  url: string;
  regions?: BrowserCapturedRegion[];
  forms?: BrowserCapturedForm[];
  tables?: BrowserCapturedTable[];
  dialogs?: BrowserCapturedDialog[];
  importantTexts?: string[];
  interactiveElements: Array<Omit<BrowserPageSnapshot['interactiveElements'][number], 'ref'>>;
}

export interface BrowserObservedFieldState {
  kind: 'value' | 'choice' | 'toggle' | 'hidden_value' | 'text' | 'unknown';
  value: string;
  values: string[];
  checked?: boolean;
  ariaChecked?: string | null;
  selectedTexts?: string[];
  selectedValues?: string[];
  hiddenValues?: string[];
}

export interface BrowserElementReadbackCapture {
  imagePath: string;
  targetSelector?: string;
  targetLabel?: string;
}

export interface BrowserFieldOutcome {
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
  readbackObservedKind?: BrowserObservedFieldState['kind'];
  readbackObservedValues?: string[];
  readbackSource?: 'structured';
  interactionDiagnostics?: Record<string, any>;
}

export type BrowserFieldProbeControlFamily =
  | 'plain_input'
  | 'textarea'
  | 'date_family'
  | 'single_choice_family'
  | 'multi_choice_family'
  | 'select_panel_family'
  | 'file_upload_family'
  | 'picker_dialog_family'
  | 'subtable_family'
  | 'readonly_family'
  | 'unknown';

export type BrowserFieldProbeFailureKind =
  | 'locator_failed'
  | 'protocol_failed'
  | 'readback_failed'
  | 'business_failed'
  | 'timeout'
  | 'unknown';

export type BrowserFieldProbeAttemptPhase =
  | 'initial'
  | 'retry'
  | 'repair'
  | 'scope_alignment'
  | 'react_fallback';

export interface BrowserFieldProbeAttemptRecord {
  fieldKey: string;
  label?: string;
  selector?: string;
  elementRef?: string;
  controlFamily: BrowserFieldProbeControlFamily;
  protocol: string;
  phase: BrowserFieldProbeAttemptPhase;
  failureKind?: BrowserFieldProbeFailureKind;
  success: boolean;
  reason?: string;
  requestedValue?: string;
  readbackValue?: string;
  writeContract?: RuntimeFieldWriteContract | null;
  readbackContract?: RuntimeFieldReadbackContract | null;
  diagnostics?: Record<string, any>;
  at: string;
}

export interface BrowserTabRecord {
  tabId: string;
  url: string;
  title: string;
  action: PageFlowExecutionAction;
  flow: PageFlowDefinition;
  payload: Record<string, any>;
  ticket: PageFlowExecutionTicket;
  history: string[];
  formValues: Record<string, any>;
  uploads: Array<{ fieldKey?: string; filename: string }>;
  extractedValues: Record<string, any>;
  artifacts: Record<string, any>;
  fieldProbeAttempts?: BrowserFieldProbeAttemptRecord[];
  pageVersion: number;
  lastSnapshotId?: string;
  lastInteractionAt: string;
}

export interface BrowserSessionRecord {
  sessionId: string;
  provider: string;
  requestedProvider: string;
  browserExecutablePath?: string;
  runtimeObserver?: RuntimeExecutionObserver;
  storageState?: Record<string, any> | string;
  cookies?: Array<Record<string, any>>;
  cookieHeader?: string;
  cookieOrigin?: string;
  headless: boolean;
  createdAt: string;
  activeTabId: string;
  tabs: Map<string, BrowserTabRecord>;
  warnings: BrowserTaskWarning[];
}

export interface BrowserTaskRunResult {
  success: boolean;
  errorMessage?: string;
  sessionId: string;
  provider: string;
  requestedProvider: string;
  headless: boolean;
  snapshots: BrowserPageSnapshot[];
  finalSnapshot?: BrowserPageSnapshot;
  executedSteps: PageFlowExecutedStep[];
  recoveryAttempts: PageFlowRecoveryAttempt[];
  warnings: BrowserTaskWarning[];
  extractedValues: Record<string, any>;
  fieldProbeAttempts?: BrowserFieldProbeAttemptRecord[];
}
