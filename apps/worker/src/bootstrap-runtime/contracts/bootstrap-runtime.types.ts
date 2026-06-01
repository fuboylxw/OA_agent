import type {
  LearnedQueryRuntimeDefinition,
  PageFlowDefinition,
  RuntimeFieldContract,
  NetworkFieldExecutionContract,
  RuntimeFieldInteractionProtocol,
  RuntimeFieldReadbackProtocol,
} from '@uniflow/shared-types';

export type BootstrapAgentName =
  | 'plan_agent'
  | 'modeling_agent'
  | 'runtime_agent'
  | 'critic_agent'
  | 'publisher';

export type BootstrapArtifactType =
  | 'source_bundle'
  | 'plan'
  | 'material_map'
  | 'flow_ir'
  | 'flow_definition'
  | 'field_semantics'
  | 'draft_ir'
  | 'semantic_audit'
  | 'flow_model_ir'
  | 'runtime_hypothesis'
  | 'runtime_evidence'
  | 'runtime_patch'
  | 'flow_probe_task'
  | 'field_probe'
  | 'verification_report'
  | 'critic_report'
  | 'self_healing_trace'
  | 'validation_decision'
  | 'runtime_contract';

export type BootstrapTaskType =
  | 'planning'
  | 'modeling'
  | 'runtime'
  | 'critic'
  | 'publish';

export interface BootstrapSourceBundleItem {
  id?: string;
  sourceType: string;
  sourceUrl?: string | null;
  sourceContent?: string | null;
  metadata?: Record<string, any> | null;
}

export interface BootstrapSourceBundle {
  jobId: string;
  tenantId: string;
  connectorId?: string | null;
  connectorName?: string | null;
  jobName?: string | null;
  oaUrl?: string | null;
  status: string;
  identityScope?: string | null;
  accessMode?: string | null;
  bootstrapMode?: string | null;
  authType?: string | null;
  hasAuthSeed: boolean;
  queueJobId?: string | null;
  recoveryTrigger?: string | null;
  sources: BootstrapSourceBundleItem[];
}

export interface BootstrapTaskBudget {
  maxToolCalls?: number;
  maxBrowserRounds?: number;
  maxNetworkRounds?: number;
  maxRepairAttempts?: number;
}

export interface BootstrapTaskSpec {
  taskType: BootstrapTaskType;
  assignedAgent: BootstrapAgentName;
  goal: string;
  whyNow: string;
  inputArtifactKeys: string[];
  allowedTools: string[];
  successCriteria: string[];
  escalationWhen: string[];
  budget?: BootstrapTaskBudget;
}

export interface BootstrapPlanResult {
  roundNo: number;
  objective: string;
  rationale: string;
  tasks: BootstrapTaskSpec[];
}

export interface BootstrapMaterialMap {
  detectedSourceKinds: string[];
  candidateAccessModes: string[];
  hasApiDocSource: boolean;
  hasPageFlowSource: boolean;
  hasTextGuideSource: boolean;
  hasStructuredFlowDefinitions: boolean;
  flowCandidateCount: number;
  notes: string[];
}

export interface BootstrapFlowIrArtifact {
  flowCode: string;
  processName: string;
  category?: string | null;
  description?: string | null;
  fieldCount: number;
  hasSubmitCapability: boolean;
  hasQueryCapability: boolean;
  accessMode: 'api' | 'url' | 'rpa' | 'unknown';
}

export interface BootstrapFlowDefinitionArtifact {
  processCode: string;
  processName: string;
  sourceType: string;
  definition: PageFlowDefinition;
  sourceMaturity?: 'executable' | 'semantic_draft';
}

export type BootstrapFlowFieldRole =
  | 'applicant_input'
  | 'attachment'
  | 'instruction'
  | 'approval_node'
  | 'system_derived'
  | 'readonly'
  | 'runtime_feedback'
  | 'picker'
  | 'subtable_input'
  | 'unknown';

export type BootstrapFlowStage =
  | 'launch'
  | 'approval'
  | 'post_submit'
  | 'runtime_feedback'
  | 'unknown';

export type BootstrapControlType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'file'
  | 'picker'
  | 'table_cell'
  | 'unknown';

export type BootstrapPickerType =
  | 'dialog_picker'
  | 'tree_picker'
  | 'search_picker'
  | 'association_lookup'
  | 'member_picker';

export type BootstrapAttachmentRole =
  | 'required_upload'
  | 'optional_upload'
  | 'template_reference'
  | 'supporting_material'
  | 'returned_output'
  | 'post_approval_upload';

export interface BootstrapFieldConstraint {
  type: 'max_days' | 'date_range' | 'count_limit' | 'amount_limit' | 'requires_template' | 'cross_field' | 'custom';
  description: string;
  value?: string | number | boolean | null;
}

export interface BootstrapRuntimeFieldOptionBindingArtifact {
  label?: string | null;
  value?: string | null;
  requestValue?: string | null;
  requestPath?: string | null;
  selectedValue?: string | null;
  unselectedValue?: string | null;
  verified?: boolean | null;
  evidence?: Array<'dom_binding' | 'request_binding' | 'readback_verified' | 'format_verified' | 'option_binding' | 'upload_binding' | 'system_derived' | 'readonly'>;
}

export interface BootstrapRuntimeFieldContractArtifact {
  fieldKey: string;
  canonicalFieldKey?: string | null;
  aliases?: string[];
  label?: string | null;
  selector?: string | null;
  id?: string | null;
  name?: string | null;
  placeholder?: string | null;
  stage?: BootstrapFlowStage;
  controlFamily?: BootstrapControlType | 'readonly' | 'system_derived';
  probeStrategy?: 'direct_input' | 'choice_click' | 'upload_attach' | 'picker_select' | 'date_input' | 'date_pick' | 'read_only' | 'system_derived' | 'subtable_row';
  verifyStrategy?: 'dom_readback' | 'hidden_value' | 'request_binding' | 'uploaded_listing' | 'business_query' | 'choice_state' | 'system_state';
  interactionProtocol?: RuntimeFieldInteractionProtocol;
  readbackProtocol?: RuntimeFieldReadbackProtocol;
  truthLevel?: 'none' | 'located' | 'written' | 'readback_verified' | 'request_verified' | 'business_verified';
  scopeSignature?: string | null;
  requestFieldName?: string | null;
  requestPatches?: Array<Record<string, any>>;
  options?: BootstrapRuntimeFieldOptionBindingArtifact[];
  evidence: Array<'dom_binding' | 'request_binding' | 'readback_verified' | 'format_verified' | 'option_binding' | 'upload_binding' | 'system_derived' | 'readonly'>;
  source:
    | 'runtime_field_contracts'
    | 'resolved_field_bindings'
    | 'resolved_field_mappings'
    | 'attachment_field_map'
    | 'filled_fields'
    | 'field_outcomes'
    | 'request_capture';
  filled?: boolean | null;
  requestedValue?: string | null;
  readbackValue?: string | null;
  readbackPath?: string | null;
  readbackVerified?: boolean | null;
  verificationStatus?: 'located' | 'written' | 'request_verified' | 'readback_verified' | 'business_verified' | 'submit_bound' | 'system_resolved' | null;
}

export interface BootstrapFieldSemanticArtifact {
  fieldKey: string;
  label: string;
  groupId?: string | null;
  tableId?: string | null;
  stage: BootstrapFlowStage;
  role: BootstrapFlowFieldRole;
  controlType: BootstrapControlType;
  pickerType?: BootstrapPickerType | null;
  required: boolean;
  multiple: boolean;
  editable: boolean;
  options?: string[];
  description?: string | null;
  example?: string | null;
  constraints?: BootstrapFieldConstraint[];
  contractStatus?: 'semantic_only' | 'runtime_verified';
  contractEvidence?: Array<'dom_binding' | 'request_binding' | 'readback_verified' | 'format_verified' | 'option_binding' | 'upload_binding' | 'system_derived' | 'readonly'>;
  interactionProtocol?: RuntimeFieldInteractionProtocol;
  readbackProtocol?: RuntimeFieldReadbackProtocol;
  interactionDigest?: Record<string, any> | null;
  expectedRuntimeLearning?: string[];
  runtimeBinding?: BootstrapRuntimeFieldContractArtifact | null;
  confidence: number;
  sourceEvidenceRefs: string[];
}

export interface BootstrapGroupSchemaArtifact {
  groupId: string;
  groupName: string;
  groupType: 'basic' | 'attachments' | 'table' | 'approval' | 'feedback' | 'unknown';
  fieldKeys: string[];
  stage: BootstrapFlowStage;
  visibilityCondition?: string | null;
}

export interface BootstrapTableColumnArtifact {
  columnKey: string;
  label: string;
  controlType: BootstrapControlType;
  required: boolean;
  multiple?: boolean;
  options?: string[];
}

export interface BootstrapTableSchemaArtifact {
  tableId: string;
  tableName: string;
  stage: BootstrapFlowStage;
  rowMode: 'single' | 'repeatable';
  rowOperations: Array<'add' | 'copy' | 'delete' | 'delete_all' | 'import'>;
  columns: BootstrapTableColumnArtifact[];
  minRows?: number | null;
  maxRows?: number | null;
  runtimeVerified: boolean;
}

export interface BootstrapControlGraphNode {
  controlId: string;
  label?: string | null;
  fieldKey?: string | null;
  groupId?: string | null;
  tableId?: string | null;
  controlType: BootstrapControlType;
  pickerType?: BootstrapPickerType | null;
  framePath?: string[];
  locatorHints?: Record<string, any>;
  editable: boolean;
  visibleByDefault: boolean;
  opensDialog: boolean;
  opensPicker: boolean;
  affectsOtherControls: boolean;
  confidence: number;
}

export interface BootstrapBranchRuleArtifact {
  branchId: string;
  triggerSource: string;
  condition: string;
  effect: string;
  verified: boolean;
}

export interface BootstrapAttachmentSemanticArtifact {
  attachmentId: string;
  fieldKey?: string | null;
  label: string;
  role: BootstrapAttachmentRole;
  location: 'main_form' | 'table_row' | 'dialog' | 'unknown';
  multiple: boolean;
  allowedTypes?: string[];
  precondition?: string | null;
  missingIfNotUploaded: boolean;
}

export interface BootstrapPostActionArtifact {
  actionId: string;
  actionType: 'print' | 'sign' | 'scan_upload' | 'offline_present' | 'offline_handle' | 'follow_up_upload' | 'custom';
  description: string;
  stage: BootstrapFlowStage;
  blocking: boolean;
  businessCompletionRelevant: boolean;
}

export interface BootstrapRuntimeModelArtifact {
  accessMode: string;
  authRequirements: string[];
  preflightInteractions: string[];
  submitStrategy: 'network_submit' | 'browser_submit' | 'api_submit' | 'unknown';
  statusStrategy: 'network_status' | 'browser_status' | 'none' | 'unknown';
  resultVerificationStrategy: 'page_success_only' | 'business_record_query' | 'hybrid' | 'unknown';
  fallbackStrategy: 'retry_runtime_probe' | 'manual_review' | 'none';
  learnedQueryRuntime?: LearnedQueryRuntimeDefinition | null;
}

export interface BootstrapVerificationIssue {
  issueId: string;
  severity: 'low' | 'medium' | 'high';
  category: 'field' | 'control' | 'table' | 'branch' | 'attachment' | 'post_action' | 'runtime' | 'truth';
  message: string;
  fieldKey?: string | null;
  tableId?: string | null;
}

export interface BootstrapVerificationStateArtifact {
  completenessScore: number;
  fieldCoverageScore: number;
  controlCoverageScore: number;
  tableCoverageScore: number;
  branchCoverageScore: number;
  submitReliabilityScore: number;
  businessTruthScore: number;
  semanticOnlyFieldCount?: number;
  runtimeVerifiedFieldCount?: number;
  publishRisk: 'low' | 'medium' | 'high';
  unresolvedItems: BootstrapVerificationIssue[];
}

export interface BootstrapFlowModelArtifact {
  processCode: string;
  processName: string;
  sourceType: string;
  sourceMaturity?: 'executable' | 'semantic_draft';
  accessMode: 'api' | 'url' | 'rpa' | 'unknown';
  flowIdentity: {
    processCode: string;
    processName: string;
    connectorName?: string | null;
    sourceFingerprint: string;
    versionTag: string;
  };
  flowScope: {
    identityScope?: string | null;
    connectorId?: string | null;
    connectorName?: string | null;
    entryUrl?: string | null;
    targetUrl?: string | null;
  };
  launchContext: {
    stage: 'launch';
    entryAction: string;
    launchFieldKeys: string[];
    launchInteractionCount: number;
  };
  fieldSemantics: BootstrapFieldSemanticArtifact[];
  groupSchemas: BootstrapGroupSchemaArtifact[];
  tableSchemas: BootstrapTableSchemaArtifact[];
  controlGraph: BootstrapControlGraphNode[];
  branchRules: BootstrapBranchRuleArtifact[];
  attachmentSemantics: BootstrapAttachmentSemanticArtifact[];
  postActions: BootstrapPostActionArtifact[];
  runtimeModel: BootstrapRuntimeModelArtifact;
  verificationState: BootstrapVerificationStateArtifact;
  sourceEvidenceRefs: string[];
}

export interface BootstrapSemanticAuditArtifact {
  processCode: string;
  processName: string;
  confirmedFieldKeys: string[];
  suspectedFieldKeys: string[];
  suspectedTableIds: string[];
  suspectedBranchIds: string[];
  noiseFieldKeys: string[];
  unresolvedItems: BootstrapVerificationIssue[];
  notes: string[];
}

export interface BootstrapRuntimePatchFieldChange {
  fieldKey: string;
  action: 'add' | 'update' | 'remove' | 'reclassify';
  changes: {
    contractStatus?: 'semantic_only' | 'runtime_verified';
    contractEvidence?: Array<'dom_binding' | 'request_binding' | 'readback_verified' | 'format_verified' | 'option_binding' | 'upload_binding' | 'system_derived' | 'readonly'>;
    expectedRuntimeLearning?: string[];
    runtimeBinding?: BootstrapRuntimeFieldContractArtifact | null;
    sourceEvidenceRefs?: string[];
    [key: string]: any;
  };
}

export interface BootstrapRuntimePatchArtifact {
  processCode: string;
  processName: string;
  probeSource: string;
  fieldPatches: BootstrapRuntimePatchFieldChange[];
  groupPatches: Array<Record<string, any>>;
  tablePatches: Array<Record<string, any>>;
  controlPatches: Array<Record<string, any>>;
  branchPatches: Array<Record<string, any>>;
  runtimePatches: Array<Record<string, any>>;
  runtimeModelPatch?: Partial<BootstrapRuntimeModelArtifact>;
  verificationUpdates?: Partial<BootstrapVerificationStateArtifact>;
  notes: string[];
}

export interface BootstrapCriticReportArtifact {
  processCode: string;
  processName: string;
  completenessScore: number;
  publishRisk: 'low' | 'medium' | 'high';
  runtimeReachable: boolean;
  contractComplete: boolean;
  publishable: boolean;
  blockedReasons: string[];
  missingEvidence: string[];
  unresolvedItems: BootstrapVerificationIssue[];
  recommendedNextAction: 'publish' | 'continue_runtime_validation' | 'manual_review' | 'blocked';
}

export interface BootstrapRuntimeHypothesis {
  accessMode: string;
  requiresAuthValidation: boolean;
  requiresReachabilityValidation: boolean;
  requiresRuntimeEvidence: boolean;
  candidateFlowCount: number;
  notes: string[];
}

export interface BootstrapRuntimeEvidence {
  evidenceSource: string;
  candidateFlowCount: number;
  passedFlowCodes: string[];
  partialFlowCodes: string[];
  failedFlowCodes: string[];
  processFindings: Array<{
    processCode: string;
    overall: string;
    runtimeReachable?: boolean;
    contractComplete?: boolean;
    failureType?: string | null;
    reason?: string | null;
    submitEvidence: boolean;
    queryEvidence: boolean;
    usableEndpointCount: number;
    checkedEndpointCount: number;
    completenessScore?: number | null;
    publishRisk?: 'low' | 'medium' | 'high' | null;
    blockedReasons?: string[];
    fieldProbeSummary?: Record<string, any> | null;
    fieldProbeResults?: Array<Record<string, any>>;
    probeSummary?: {
      totalAttempts: number;
      submitAttempts: number;
      fieldProbeAttempts: number;
      statusQueryAttempts: number;
      llmAssistUsed: boolean;
      confirmedBy?: 'declared_query_status' | 'dynamic_query_status' | 'field_probe' | null;
    } | null;
    probeAttempts?: Array<Record<string, any>>;
  }>;
  notes: string[];
}

export interface BootstrapRuntimeEvidenceLedgerItem {
  ref: string;
  kind: 'field' | 'submit' | 'query_status' | 'business_record';
  truthLevel: 'none' | 'located' | 'written' | 'readback_verified' | 'request_verified' | 'business_verified';
  source: string;
  summary: string;
  verifiedAt?: string | null;
  detail?: Record<string, any> | null;
}

export interface BootstrapFlowExecutionContract {
  processCode: string;
  processName: string;
  accessMode: 'api' | 'url' | 'rpa' | 'unknown';
  publishable: boolean;
  overall: string;
  runtimeReachable: boolean;
  contractComplete: boolean;
  runtimeVerified: boolean;
  reason?: string | null;
  failureType?: string | null;
  runtimeFieldContracts: RuntimeFieldContract[];
  networkFieldContracts: NetworkFieldExecutionContract[];
  fieldContracts?: Array<Record<string, any>> | null;
  flowBlueprint?: Record<string, any> | null;
  interactionDigests?: Array<{
    fieldKey: string;
    digest: Record<string, any>;
  }> | null;
  learnedQueryRuntime?: LearnedQueryRuntimeDefinition | null;
  fieldProbeSummary?: Record<string, any> | null;
  fieldProbeResults?: Array<Record<string, any>> | null;
  businessRecordEvidence?: Record<string, any> | null;
  evidenceLedger: BootstrapRuntimeEvidenceLedgerItem[];
}

export interface BootstrapRuntimeContract {
  contractVersion?: 'runtime_execution_contract.v1';
  contractSource: string;
  publishableFlowCodes: string[];
  runtimeReachableFlowCodes: string[];
  contractIncompleteFlowCodes: string[];
  blockedFlowCodes: string[];
  flowContracts: Array<{
    processCode: string;
    publishable: boolean;
    overall: string;
    runtimeReachable: boolean;
    contractComplete: boolean;
    reason?: string | null;
    failureType?: string | null;
    completenessScore?: number | null;
    publishRisk?: 'low' | 'medium' | 'high' | null;
  }>;
  flowExecutionContracts?: BootstrapFlowExecutionContract[];
  fieldContracts?: Array<Record<string, any>> | null;
  flowBlueprint?: Record<string, any> | null;
  notes: string[];
}

export interface BootstrapValidationDecision {
  decision: 'pass' | 'retry' | 'block' | 'manual_review';
  publishable: boolean;
  reason: string;
  missingEvidence: string[];
  nextAction?: string;
  publishableFlowCodes?: string[];
  runtimeReachableFlowCodes?: string[];
  contractIncompleteFlowCodes?: string[];
  blockedFlowCodes?: string[];
  criticReports?: BootstrapCriticReportArtifact[];
}

export interface BootstrapArtifactRecord {
  id: string;
  bootstrapJobId: string;
  roundNo: number;
  artifactType: string;
  artifactKey: string;
  producerAgent: string;
  status: string;
  confidence?: number | null;
  content: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

export interface BootstrapTaskRunRecord {
  id: string;
  bootstrapJobId: string;
  roundNo: number;
  taskType: string;
  assignedAgent: string;
  status: string;
  inputRefs?: Record<string, any> | null;
  outputRefs?: Record<string, any> | null;
  budget?: Record<string, any> | null;
  errorMessage?: string | null;
  createdAt: Date;
  updatedAt: Date;
}
