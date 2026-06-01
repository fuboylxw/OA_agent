import type {
  RuntimeFieldContract,
  RuntimeFieldContractEvidence,
} from './runtime-field-contracts';

// ============================================================
// OA Compatibility Level (OCL)
// ============================================================
export enum OCLLevel {
  OCL0 = 'OCL0', // 不可接入
  OCL1 = 'OCL1', // 只读接入
  OCL2 = 'OCL2', // 半写接入
  OCL3 = 'OCL3', // 可自动提交
  OCL4 = 'OCL4', // 深度集成
  OCL5 = 'OCL5', // 全生命周期
}

// ============================================================
// Flow Automation Level (FAL)
// ============================================================
export enum FALLevel {
  F0 = 'F0', // 仅流程指引
  F1 = 'F1', // 智能填单
  F2 = 'F2', // 半自动
  F3 = 'F3', // 全自动提交
  F4 = 'F4', // 无人值守
}

// ============================================================
// Bootstrap Job Status
// ============================================================
export enum BootstrapJobStatus {
  CREATED = 'CREATED',
  DISCOVERING = 'DISCOVERING',
  PARSING = 'PARSING',
  AUTH_PROBING = 'AUTH_PROBING',
  VALIDATING = 'VALIDATING',
  SELF_HEALING = 'SELF_HEALING',
  REVALIDATING = 'REVALIDATING',
  NORMALIZING = 'NORMALIZING',
  COMPILING = 'COMPILING',
  AUTO_RECOVERING = 'AUTO_RECOVERING',
  AUTO_RECONCILING = 'AUTO_RECONCILING',
  REPLAYING = 'REPLAYING',
  REVIEW = 'REVIEW',
  PUBLISHED = 'PUBLISHED',
  PARTIALLY_PUBLISHED = 'PARTIALLY_PUBLISHED',
  AUTH_PENDING = 'AUTH_PENDING',
  VALIDATION_FAILED = 'VALIDATION_FAILED',
  MANUAL_REVIEW = 'MANUAL_REVIEW',
  CONNECTOR_DELETED = 'CONNECTOR_DELETED',
  FAILED = 'FAILED',
}

// ============================================================
// Bootstrap Source Type
// ============================================================
export enum BootstrapSourceType {
  OA_URL = 'oa_url',
  SOURCE_BUNDLE = 'source_bundle',
  OPENAPI = 'openapi',
  HAR = 'har',
  FILE = 'file',
}

// ============================================================
// OA Type
// ============================================================
export enum OAType {
  OPENAPI = 'openapi',
  FORM_PAGE = 'form-page',
  HYBRID = 'hybrid',
}

// ============================================================
// Auth Type
// ============================================================
export enum AuthType {
  OAUTH2 = 'oauth2',
  BASIC = 'basic',
  APIKEY = 'apikey',
  COOKIE = 'cookie',
}

// ============================================================
// Bootstrap Report
// ============================================================
export interface BootstrapReport {
  id: string;
  bootstrapJobId: string;
  oclLevel: OCLLevel;
  coverage: number; // 0.0-1.0
  confidence: number; // 0.0-1.0
  risk: 'low' | 'medium' | 'high';
  evidence: EvidenceItem[];
  recommendation: string;
  createdAt: Date;
}

export interface EvidenceItem {
  type: string;
  description: string;
  confidence: number;
  metadata?: Record<string, any>;
}

// ============================================================
// Intermediate Representation (IR)
// ============================================================
export interface FlowIR {
  id: string;
  bootstrapJobId: string;
  flowCode: string;
  flowName: string;
  flowCategory?: string;
  entryUrl?: string;
  submitUrl?: string;
  queryUrl?: string;
  metadata?: Record<string, any>;
  createdAt: Date;
}

export interface FieldIR {
  id: string;
  bootstrapJobId: string;
  flowCode: string;
  fieldKey: string;
  fieldLabel: string;
  fieldType: FieldType;
  required: boolean;
  defaultValue?: string;
  options?: FieldOption[];
  validation?: ValidationRule[];
  metadata?: Record<string, any>;
  createdAt: Date;
}

export enum FieldType {
  TEXT = 'text',
  NUMBER = 'number',
  DATE = 'date',
  SELECT = 'select',
  RADIO = 'radio',
  CHECKBOX = 'checkbox',
  FILE = 'file',
  TEXTAREA = 'textarea',
}

export interface FieldOption {
  label: string;
  value: string;
}

export interface ValidationRule {
  type: string;
  params?: Record<string, any>;
  message?: string;
}

export interface RuleIR {
  id: string;
  bootstrapJobId: string;
  flowCode: string;
  ruleType: 'validation' | 'calculation' | 'conditional';
  ruleExpression: string;
  errorLevel: 'error' | 'warn';
  errorMessage?: string;
  metadata?: Record<string, any>;
  createdAt: Date;
}

export interface PermissionIR {
  id: string;
  bootstrapJobId: string;
  flowCode: string;
  permissionType: 'role' | 'department' | 'custom';
  permissionRule: string;
  metadata?: Record<string, any>;
  createdAt: Date;
}

// ============================================================
// Adapter
// ============================================================
export enum AdapterType {
  API = 'api',
  RPA = 'rpa',
  HYBRID = 'hybrid',
}

export interface AdapterBuild {
  id: string;
  bootstrapJobId: string;
  adapterType: AdapterType;
  generatedCode: string;
  buildStatus: 'pending' | 'success' | 'failed';
  buildLog?: string;
  createdAt: Date;
  updatedAt: Date;
}

// ============================================================
// Replay Validation
// ============================================================
export interface ReplayCase {
  id: string;
  bootstrapJobId: string;
  flowCode: string;
  testData: Record<string, any>;
  expectedResult?: Record<string, any>;
  createdAt: Date;
}

export interface ReplayResult {
  id: string;
  replayCaseId: string;
  status: 'success' | 'failed' | 'error';
  actualResult?: Record<string, any>;
  errorMessage?: string;
  executedAt: Date;
}

// ============================================================
// Drift Detection
// ============================================================
export interface DriftEvent {
  id: string;
  bootstrapJobId: string;
  driftType: 'field_change' | 'url_change' | 'auth_change';
  driftDetails: Record<string, any>;
  detectedAt: Date;
  resolved: boolean;
}

export * from './worker-heartbeat';
export * from './bootstrap-runtime';
export * from './runtime-field-contracts';

// ============================================================
// Process Template
// ============================================================
export interface ProcessTemplate {
  id: string;
  tenantId: string;
  connectorId: string;
  processCode: string;
  processName: string;
  processCategory?: string;
  version: number;
  status: 'draft' | 'published' | 'archived';
  falLevel: FALLevel;
  schema: ProcessSchema;
  rules?: ProcessRule[];
  permissions?: ProcessPermission[];
  uiHints?: Record<string, any>;
  publishedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export * from './sync-utils';
export * from './probe-utils';
export * from './auth-session';
export * from './process-name';
export * from './field-presentation';

export interface ProcessSchema {
  fields: ProcessField[];
}

export interface ProcessField {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  defaultValue?: any;
  options?: FieldOption[];
  validation?: ValidationRule[];
  uiHints?: Record<string, any>;
}

export interface ProcessRule {
  type: 'validation' | 'calculation' | 'conditional';
  expression: string;
  errorLevel: 'error' | 'warn';
  errorMessage?: string;
}

export interface ProcessPermission {
  type: 'role' | 'department' | 'custom';
  rule: string;
}

// ============================================================
// Submission
// ============================================================
export interface Submission {
  id: string;
  tenantId: string;
  userId: string;
  templateId: string;
  draftId?: string;
  idempotencyKey: string;
  formData: Record<string, any>;
  oaSubmissionId?: string;
  status:
    | 'draft_saved'
    | 'draft_unconfirmed'
    | 'pending'
    | 'accepted'
    | 'confirming'
    | 'submitted'
    | 'submitted_unconfirmed'
    | 'approved'
    | 'rejected'
    | 'failed'
    | 'cancelled';
  submitResult?: Record<string, any>;
  errorMsg?: string;
  submittedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

// ============================================================
// Chat Intent
// ============================================================
export enum ChatIntent {
  CREATE_SUBMISSION = 'create_submission',
  QUERY_STATUS = 'query_status',
  CANCEL_SUBMISSION = 'cancel_submission',
  URGE = 'urge',
  SUPPLEMENT = 'supplement',
  DELEGATE = 'delegate',
  SERVICE_REQUEST = 'service_request',
  UNKNOWN = 'unknown',
}

// ============================================================
// Audit Log
// ============================================================
export interface AuditLog {
  id: string;
  tenantId: string;
  traceId: string;
  userId?: string;
  action: string;
  resource?: string;
  result: 'success' | 'denied' | 'error';
  details?: Record<string, any>;
  ipAddress?: string;
  userAgent?: string;
  createdAt: Date;
}

// ============================================================
// Connector
// ============================================================
export interface Connector {
  id: string;
  tenantId: string;
  name: string;
  oaType: OAType;
  oaVendor?: string;
  oaVersion?: string;
  baseUrl: string;
  authType: AuthType;
  authConfig: Record<string, any>;
  healthCheckUrl?: string;
  oclLevel: OCLLevel;
  falLevel?: FALLevel;
  status: 'active' | 'inactive';
  lastHealthCheck?: Date;
  createdAt: Date;
  updatedAt: Date;
}

// ============================================================
// Page Flow Runtime
// ============================================================

export type PageStepActionType =
  | 'goto'
  | 'wait'
  | 'input'
  | 'click'
  | 'select'
  | 'upload'
  | 'extract'
  | 'evaluate'
  | 'download'
  | 'screenshot';

export type PageLocatorKind =
  | 'selector'
  | 'element_ref'
  | 'image'
  | 'text'
  | 'upload'
  | 'url';

export interface PageTargetRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageTargetDefinition {
  kind: PageLocatorKind;
  value: string;
  label?: string;
  description?: string;
  imageUrl?: string;
  confidenceThreshold?: number;
  region?: Partial<PageTargetRegion>;
}

export type PageFieldRole =
  | 'applicant_input'
  | 'attachment'
  | 'instruction'
  | 'approval_node'
  | 'readonly'
  | 'system_derived'
  | 'runtime_feedback'
  | 'picker'
  | 'subtable_input'
  | 'subtable_column'
  | 'unknown';

export type PageFieldSemanticSource =
  | 'declared_field'
  | 'step_inferred'
  | 'test_data'
  | 'runtime_learning'
  | 'unknown';

export type PageFieldVerificationStatus =
  | 'semantic_only'
  | 'runtime_verified'
  | 'excluded';

export interface PageFieldSemanticMetadata {
  aliases?: string[];
  userExpressionHints?: string[];
  sourceScope?: PageFieldSemanticSource;
  sourceText?: string;
  declaredSection?: 'fill' | 'upload' | 'generic' | 'unknown';
}

export interface PageFieldVerificationMetadata {
  status?: PageFieldVerificationStatus;
  evidence?: RuntimeFieldContractEvidence[];
  blockedReason?: string;
  verifiedAt?: string;
  runtimeContract?: RuntimeFieldContract | null;
}

export interface PageFieldBinding {
  key: string;
  label?: string;
  type?: string;
  required?: boolean;
  selector?: string;
  id?: string;
  name?: string;
  placeholder?: string;
  defaultValue?: any;
  description?: string;
  example?: string;
  multiple?: boolean;
  options?: FieldOption[];
  requestFieldName?: string;
  requestPatches?: PageFieldRequestPatch[];
  role?: PageFieldRole;
  aliases?: string[];
  semantic?: PageFieldSemanticMetadata;
  verification?: PageFieldVerificationMetadata;
  uiHints?: Record<string, any>;
}

export interface PageFieldRequestPatch {
  scope?: 'body' | 'query' | 'headers';
  path: string;
  source?: string;
  transform?:
    | 'toString'
    | 'toNumber'
    | 'toBoolean'
    | 'toUpperCase'
    | 'toLowerCase'
    | 'json'
    | 'joinComma'
    | 'joinChineseComma';
}

export function normalizePageFieldRole(value: unknown): PageFieldRole | undefined {
  switch (String(value || '').trim().toLowerCase()) {
    case 'applicant_input':
    case 'user_input':
      return 'applicant_input';
    case 'attachment':
    case 'file':
      return 'attachment';
    case 'instruction':
      return 'instruction';
    case 'approval_node':
    case 'approval_input':
      return 'approval_node';
    case 'readonly':
      return 'readonly';
    case 'system_derived':
      return 'system_derived';
    case 'runtime_feedback':
    case 'feedback_only':
      return 'runtime_feedback';
    case 'picker':
      return 'picker';
    case 'subtable_input':
    case 'table_cell':
      return 'subtable_input';
    case 'subtable_column':
      return 'subtable_column';
    case 'unknown':
      return 'unknown';
    default:
      return undefined;
  }
}

export function resolvePageFieldRole(field: Pick<PageFieldBinding, 'role' | 'type' | 'uiHints'> | null | undefined): PageFieldRole {
  const explicitRole = normalizePageFieldRole(field?.role);
  if (explicitRole) {
    return explicitRole;
  }

  const uiHints = field?.uiHints && typeof field.uiHints === 'object' && !Array.isArray(field.uiHints)
    ? field.uiHints
    : {};
  const hintedRole = normalizePageFieldRole((uiHints as Record<string, any>).role);
  if (hintedRole) {
    return hintedRole;
  }

  if ((uiHints as Record<string, any>).readonly === true) {
    return 'readonly';
  }
  if ((uiHints as Record<string, any>).systemDerived === true) {
    return 'system_derived';
  }

  const type = String(field?.type || '').trim().toLowerCase();
  if (type === 'file') {
    return 'attachment';
  }
  if (type === 'picker') {
    return 'picker';
  }
  if (type === 'table_cell') {
    return 'subtable_input';
  }
  return 'applicant_input';
}

export function isApplicantWritablePageField(field: Pick<PageFieldBinding, 'role' | 'type' | 'uiHints'> | null | undefined) {
  const role = resolvePageFieldRole(field);
  return role === 'applicant_input'
    || role === 'attachment'
    || role === 'picker'
    || role === 'subtable_input';
}

export function shouldExposePageFieldToApplicant(field: Pick<PageFieldBinding, 'role' | 'type' | 'uiHints'> | null | undefined) {
  return isApplicantWritablePageField(field);
}

export function shouldRequireApplicantInput(field: Pick<PageFieldBinding, 'role' | 'type' | 'required' | 'uiHints'> | null | undefined) {
  return Boolean(field?.required !== false && isApplicantWritablePageField(field));
}

export function isRuntimeVerifiedPageField(
  field: Pick<PageFieldBinding, 'verification' | 'requestFieldName' | 'requestPatches' | 'selector' | 'id' | 'name' | 'placeholder' | 'type'> | null | undefined,
) {
  const status = String(field?.verification?.status || '').trim().toLowerCase();
  if (status === 'runtime_verified') {
    return true;
  }

  const evidence = Array.isArray(field?.verification?.evidence)
    ? field?.verification?.evidence
    : [];
  if (evidence.length > 0) {
    return true;
  }

  if (field?.requestFieldName || (Array.isArray(field?.requestPatches) && field.requestPatches.length > 0)) {
    return true;
  }

  const type = String(field?.type || '').trim().toLowerCase();
  if (field?.selector || field?.id || field?.name || field?.placeholder) {
    return true;
  }
  if (type === 'file' && field?.requestFieldName) {
    return true;
  }

  return false;
}

export function isSemanticOnlyPageField(
  field: Pick<PageFieldBinding, 'verification'> | null | undefined,
) {
  return String(field?.verification?.status || '').trim().toLowerCase() === 'semantic_only';
}

export function collectExecutablePageFieldKeys(definition: Record<string, any> | null | undefined) {
  const keys = new Set<string>();
  const collectFromSteps = (steps: unknown) => {
    if (!Array.isArray(steps)) {
      return;
    }
    for (const step of steps) {
      if (!step || typeof step !== 'object' || Array.isArray(step)) {
        continue;
      }
      const fieldKey = String((step as Record<string, any>).fieldKey || '').trim();
      if (fieldKey) {
        keys.add(fieldKey);
      }
    }
  };

  collectFromSteps(definition?.actions?.submit?.steps);
  collectFromSteps(definition?.actions?.queryStatus?.steps);
  collectFromSteps(definition?.runtime?.preflight?.steps);

  const collectFromNetworkMapping = (value: unknown) => {
    if (!value || typeof value !== 'object') {
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        collectFromNetworkMapping(item);
      }
      return;
    }

    const record = value as Record<string, any>;
    const source = String(record.source || '').trim();
    if (source.startsWith('formData.')) {
      const key = source.slice('formData.'.length).split(/[.[\]]/u)[0]?.trim();
      if (key) {
        keys.add(key);
      }
    }
    for (const item of Object.values(record)) {
      collectFromNetworkMapping(item);
    }
  };

  collectFromNetworkMapping(definition?.runtime?.networkSubmit);
  collectFromNetworkMapping(definition?.runtime?.networkStatus);
  return keys;
}

export function isHardRuntimePageField(
  field: PageFieldBinding | null | undefined,
  executableFieldKeys?: Set<string>,
) {
  const fieldKey = String(field?.key || '').trim();
  return Boolean(
    fieldKey
    && (
      executableFieldKeys?.has(fieldKey)
      || isRuntimeVerifiedPageField(field)
    ),
  );
}

export function isRuntimeCandidateOnlyPageField(
  field: PageFieldBinding | null | undefined,
  executableFieldKeys?: Set<string>,
) {
  return isSemanticOnlyPageField(field)
    && !isHardRuntimePageField(field, executableFieldKeys);
}

export function annotatePageFieldWithRuntimeContract(
  field: PageFieldBinding,
  contract?: RuntimeFieldContract | null,
  input?: {
    verifiedAt?: string;
    blockedReason?: string | null;
  },
): PageFieldBinding {
  if (!field) {
    return field;
  }

  const nextField: PageFieldBinding = {
    ...field,
  };
  const nextVerification: PageFieldVerificationMetadata = {
    ...(nextField.verification || {}),
  };

  if (contract) {
    if (!nextField.label && contract.label) nextField.label = contract.label;
    if (!nextField.selector && contract.selector) nextField.selector = contract.selector;
    if (!nextField.id && contract.id) nextField.id = contract.id;
    if (!nextField.name && contract.name) nextField.name = contract.name;
    if (!nextField.placeholder && contract.placeholder) nextField.placeholder = contract.placeholder;
    if (!nextField.requestFieldName && contract.requestFieldName) nextField.requestFieldName = contract.requestFieldName;
    if (
      (!Array.isArray(nextField.requestPatches) || nextField.requestPatches.length === 0)
      && Array.isArray(contract.requestPatches)
      && contract.requestPatches.length > 0
    ) {
      nextField.requestPatches = contract.requestPatches as PageFieldRequestPatch[];
    }
    if (
      (!Array.isArray(nextField.options) || nextField.options.length === 0)
      && Array.isArray(contract.options)
      && contract.options.length > 0
    ) {
      nextField.options = contract.options
        .map((option) => {
          const label = String(option?.label || option?.value || '').trim();
          const value = String(option?.value || option?.label || '').trim();
          return label || value ? { label: label || value, value: value || label } : null;
        })
        .filter((option): option is FieldOption => Boolean(option));
    }
    nextVerification.runtimeContract = contract;
    nextVerification.evidence = Array.from(new Set([
      ...((nextVerification.evidence || []) as RuntimeFieldContractEvidence[]),
      ...(Array.isArray(contract.evidence) ? contract.evidence : []),
    ]));
  }

  if (input?.blockedReason) {
    nextVerification.blockedReason = String(input.blockedReason).trim();
  }

  if (isRuntimeVerifiedPageField({
    ...nextField,
    verification: nextVerification,
  })) {
    nextVerification.status = 'runtime_verified';
    if (input?.verifiedAt) {
      nextVerification.verifiedAt = input.verifiedAt;
    }
  } else if (!nextVerification.status) {
    nextVerification.status = 'semantic_only';
  }

  nextField.verification = nextVerification;
  return nextField;
}

export interface PageStepDefinition {
  type: PageStepActionType;
  selector?: string;
  fieldKey?: string;
  value?: string;
  script?: string;
  builtin?: string;
  options?: Record<string, any>;
  description?: string;
  timeoutMs?: number;
  target?: PageTargetDefinition;
  continueOnError?: boolean;
  stabilityKey?: string;
}

export interface PageAssertionDefinition {
  type: 'text' | 'selector' | 'status_field';
  value: string;
  selector?: string;
}

export interface PageActionDefinition {
  steps: PageStepDefinition[];
  successAssert?: PageAssertionDefinition;
  resultMapping?: {
    submissionIdPath?: string;
    statusPath?: string;
    messagePath?: string;
  };
}

export interface PagePlatformDefinition {
  entryUrl?: string;
  businessBaseUrl?: string;
  targetBaseUrl?: string;
  targetSystem?: string;
  ticketBrokerUrl?: string;
  jumpUrlTemplate?: string;
  portalSsoBridge?: PagePortalSsoBridgeDefinition;
  ticketHeaderName?: string;
  ticketHeaderValue?: string;
  serviceToken?: string;
  timeoutMs?: number;
}

export interface PagePortalSsoBridgeDefinition {
  enabled?: boolean;
  mode?: 'oa_info';
  portalUrl?: string;
  oaInfoUrl?: string;
  sourcePath?: string;
  targetPathTemplate?: string;
  required?: boolean;
}

export interface PageRuntimeDefinition {
  executorMode?: 'stub' | 'http' | 'local' | 'browser';
  browserProvider?: 'playwright' | 'stub';
  browserExecutablePath?: string;
  headless?: boolean;
  submitEndpoint?: string;
  statusEndpoint?: string;
  preflight?: PageActionDefinition;
  networkSubmit?: PageNetworkRequestDefinition;
  networkStatus?: PageNetworkRequestDefinition;
  timeoutMs?: number;
  stabilityTimeoutMs?: number;
  maxSteps?: number;
  maxRetries?: number;
  snapshotMode?: 'structured-text';
  headers?: Record<string, string>;
}

export interface PageNetworkMappingRule {
  source?: string;
  default?: any;
  transform?: 'toString' | 'toNumber' | 'toBoolean' | 'toUpperCase' | 'toLowerCase' | 'json';
}

export interface PageNetworkRequestDefinition {
  url: string;
  method?: string;
  successMode?: 'submissionId' | 'http2xx';
  completionKind?: 'draft' | 'submitted';
  query?: Record<string, string | PageNetworkMappingRule>;
  headers?: Record<string, string | PageNetworkMappingRule>;
  body?: any;
  bodyMode?: 'json' | 'form' | 'multipart' | string;
  responseMapping?: {
    successPath?: string;
    successValue?: string | number | boolean;
    submissionIdPath?: string;
    statusPath?: string;
    messagePath?: string;
  };
}

export interface LearnedQueryRuntimeDefinition {
  deliveryPath: 'url';
  networkStatus?: PageNetworkRequestDefinition;
  queryStatusAction?: PageActionDefinition;
  matchedRecordIds: string[];
  evidenceSource: 'observed_query_execution' | 'observed_browser_readback';
}

export const API_DELIVERY_PATH = 'api';
export const URL_DELIVERY_PATH = 'url';
export const VISION_DELIVERY_PATH = 'vision';
export const DELIVERY_PATHS = [
  API_DELIVERY_PATH,
  URL_DELIVERY_PATH,
  VISION_DELIVERY_PATH,
] as const;
export type DeliveryPath = typeof DELIVERY_PATHS[number];
export const DEFAULT_DELIVERY_PATH: DeliveryPath = API_DELIVERY_PATH;
export type DeliveryHealth = 'healthy' | 'degraded' | 'unavailable';
export type VisionStartContext =
  | 'portal_home'
  | 'attach_session'
  | 'manual_opened'
  | 'local_app';

export function isDeliveryPath(value: unknown): value is DeliveryPath {
  return typeof value === 'string'
    && (DELIVERY_PATHS as readonly string[]).includes(value);
}

export interface DeliveryCapabilityState {
  available: boolean;
  submitEnabled: boolean;
  queryEnabled: boolean;
  health: DeliveryHealth;
}

export interface DeliveryCapabilitySummary {
  api: DeliveryCapabilityState & {
    toolNames?: string[];
  };
  url: DeliveryCapabilityState & {
    entryUrl?: string;
    jumpUrlTemplate?: string;
    ticketBrokerUrl?: string;
    executorMode?: 'browser' | 'local' | 'http' | 'stub';
  };
  vision: DeliveryCapabilityState & {
    startContext?: VisionStartContext;
    templateBundleRef?: string;
    templateCount?: number;
    ocrReady?: boolean;
  };
  fallbackOrder?: DeliveryPath[];
  source?: 'delivery' | 'runtime_manifest' | 'legacy_ui_hints' | 'inferred';
}

export interface PageFlowDefinition {
  processCode: string;
  processName: string;
  accessMode?: string;
  sourceType?: string;
  category?: string;
  description?: string;
  fields?: PageFieldBinding[];
  actions?: {
    submit?: PageActionDefinition;
    queryStatus?: PageActionDefinition;
  };
  platform?: PagePlatformDefinition;
  runtime?: PageRuntimeDefinition;
  metadata?: Record<string, any>;
}

export interface ProcessRuntimeEndpointSummary {
  path: string;
  method: string;
  category: string;
}

export interface ProcessRuntimeManifest {
  version: 1;
  capabilities: {
    submit: DeliveryPath[];
    queryStatus: DeliveryPath[];
  };
  definition?: PageFlowDefinition;
  endpoints?: ProcessRuntimeEndpointSummary[];
}

export interface ProcessRuntimeManifestResolution {
  manifest: ProcessRuntimeManifest | null;
  source: 'runtime_manifest' | 'legacy_ui_hints' | 'none';
}

export interface ProcessToolSchemaField {
  key: string;
  label: string;
  type: string;
  required: boolean;
  multiple?: boolean;
}

export interface ProcessToolRuntimeBundle {
  version: 1;
  toolKind: 'process';
  processCode: string;
  processName: string;
  description?: string;
  connectorId: string;
  tenantId: string;
  templateId: string;
  templateVersion: number;
  accessMode?: string;
  falLevel?: string | null;
  runtimeManifest?: ProcessRuntimeManifest | null;
  schema: {
    fields: ProcessToolSchemaField[];
  };
  validationResult?: Record<string, any> | null;
  runtimeValidation?: {
    runtimeEvidence?: Record<string, any> | null;
    runtimeContract?: Record<string, any> | null;
    validationDecision?: Record<string, any> | null;
    criticReports?: Record<string, any>[] | null;
  } | null;
  sampleInput?: Record<string, any>;
  metadata?: Record<string, any>;
}

export function buildProcessRuntimeManifest(input: {
  submitPaths?: unknown;
  queryStatusPaths?: unknown;
  definition?: PageFlowDefinition | null;
  endpoints?: unknown;
}): ProcessRuntimeManifest {
  const manifest: ProcessRuntimeManifest = {
    version: 1,
    capabilities: {
      submit: normalizeProcessRuntimePaths(input.submitPaths),
      queryStatus: normalizeProcessRuntimePaths(input.queryStatusPaths),
    },
  };

  if (input.definition && isPageFlowDefinition(input.definition)) {
    manifest.definition = input.definition;
  }

  const endpoints = normalizeProcessRuntimeEndpoints(input.endpoints);
  if (endpoints.length > 0) {
    manifest.endpoints = endpoints;
  }

  return manifest;
}

export function resolveProcessRuntimeManifest(uiHints: unknown): ProcessRuntimeManifestResolution {
  const normalizedUiHints = asRecord(uiHints);
  const explicit = normalizeProcessRuntimeManifest(normalizedUiHints.runtimeManifest);
  if (explicit) {
    return {
      manifest: explicit,
      source: 'runtime_manifest',
    };
  }

  const legacy = buildLegacyProcessRuntimeManifest(normalizedUiHints);
  if (legacy) {
    return {
      manifest: legacy,
      source: 'legacy_ui_hints',
    };
  }

  return {
    manifest: null,
    source: 'none',
  };
}

export function getProcessRuntimeDefinition(uiHints: unknown): PageFlowDefinition | undefined {
  return resolveProcessRuntimeManifest(uiHints).manifest?.definition;
}

export function getProcessRuntimeEndpoints(uiHints: unknown): ProcessRuntimeEndpointSummary[] {
  return resolveProcessRuntimeManifest(uiHints).manifest?.endpoints || [];
}

export function getProcessRuntimePaths(
  uiHints: unknown,
  action: 'submit' | 'queryStatus',
): DeliveryPath[] {
  return resolveProcessRuntimeManifest(uiHints).manifest?.capabilities[action] || [];
}

export function buildProcessToolName(processCode: string) {
  const normalized = String(processCode || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `process_${normalized || 'flow'}`;
}

export function buildProcessToolSchema(fields: ProcessToolSchemaField[]): Record<string, any> {
  const normalizedFields = Array.isArray(fields) ? fields : [];
  const properties = Object.fromEntries(normalizedFields.map((field) => {
    const normalizedType = String(field.type || 'string').trim().toLowerCase();
    const description = String(field.label || field.key || '').trim() || field.key;
    if (normalizedType === 'file') {
      return [field.key, {
        type: field.multiple ? 'array' : 'object',
        description,
        ...(field.multiple
          ? {
              items: {
                type: 'object',
                properties: {
                  filename: { type: 'string' },
                  mimeType: { type: 'string' },
                  contentBase64: { type: 'string' },
                },
                required: ['filename', 'contentBase64'],
              },
            }
          : {
              properties: {
                filename: { type: 'string' },
                mimeType: { type: 'string' },
                contentBase64: { type: 'string' },
              },
              required: ['filename', 'contentBase64'],
            }),
      }];
    }

    const jsonType = normalizedType === 'number'
      ? 'number'
      : normalizedType === 'boolean'
        ? 'boolean'
        : normalizedType === 'array'
          ? 'array'
          : 'string';

    return [field.key, {
      type: jsonType,
      description,
    }];
  }));

  return {
    type: 'object',
    properties,
    required: normalizedFields
      .filter((field) => field.required)
      .map((field) => field.key),
  };
}

export function buildProcessToolRuntimeBundle(input: {
  tenantId: string;
  connectorId: string;
  templateId: string;
  templateVersion: number;
  processCode: string;
  processName: string;
  description?: string | null;
  accessMode?: string | null;
  falLevel?: string | null;
  schemaFields?: ProcessToolSchemaField[];
  runtimeManifest?: ProcessRuntimeManifest | null;
  validationResult?: Record<string, any> | null;
  runtimeValidation?: {
    runtimeEvidence?: Record<string, any> | null;
    runtimeContract?: Record<string, any> | null;
    validationDecision?: Record<string, any> | null;
    criticReports?: Record<string, any>[] | null;
  } | null;
  metadata?: Record<string, any> | null;
  sampleInput?: Record<string, any> | null;
}) : ProcessToolRuntimeBundle {
  return {
    version: 1,
    toolKind: 'process',
    tenantId: input.tenantId,
    connectorId: input.connectorId,
    templateId: input.templateId,
    templateVersion: Number.isFinite(Number(input.templateVersion)) ? Number(input.templateVersion) : 1,
    processCode: String(input.processCode || '').trim(),
    processName: String(input.processName || input.processCode || '').trim(),
    ...(input.description ? { description: String(input.description).trim() } : {}),
    ...(input.accessMode ? { accessMode: String(input.accessMode).trim() } : {}),
    ...(input.falLevel ? { falLevel: String(input.falLevel).trim() } : {}),
    ...(input.runtimeManifest ? { runtimeManifest: input.runtimeManifest } : {}),
    schema: {
      fields: Array.isArray(input.schemaFields) ? input.schemaFields : [],
    },
    validationResult: input.validationResult || null,
    ...(input.runtimeValidation && typeof input.runtimeValidation === 'object'
      ? { runtimeValidation: input.runtimeValidation }
      : {}),
    ...(input.sampleInput && typeof input.sampleInput === 'object'
      ? { sampleInput: input.sampleInput }
      : {}),
    ...(input.metadata && typeof input.metadata === 'object'
      ? { metadata: input.metadata }
      : {}),
  };
}

export type PublishedAccessModeKey =
  | 'backend_api'
  | 'direct_link'
  | 'text_guide'
  | 'hybrid'
  | 'unknown';

function normalizePublishedAccessMode(value: unknown): Exclude<PublishedAccessModeKey, 'hybrid' | 'unknown'> | null {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'backend_api' || normalized === 'direct_link' || normalized === 'text_guide') {
    return normalized;
  }
  return null;
}

function normalizePublishedBootstrapMode(value: unknown): 'api_only' | 'page_flow_only' | 'hybrid' | null {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'api_only' || normalized === 'page_flow_only' || normalized === 'hybrid') {
    return normalized;
  }
  return null;
}

export function resolveConfiguredAccessMode(authConfig: unknown): Exclude<PublishedAccessModeKey, 'hybrid' | 'unknown'> | null {
  const config = asRecord(authConfig);
  const explicit = normalizePublishedAccessMode(config.accessMode);
  if (explicit) {
    return explicit;
  }

  const bootstrapMode = normalizePublishedBootstrapMode(config.bootstrapMode);
  if (bootstrapMode === 'api_only') {
    return 'backend_api';
  }

  return null;
}

function hasTextGuideRuntimeHints(definition: unknown): boolean {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
    return false;
  }

  const flow = definition as Record<string, any>;
  const actions = asRecord(flow.actions);
  return Boolean(actions.submit || actions.queryStatus || actions.cancel || actions.urge);
}

export function resolvePublishedAccessMode(input: {
  uiHints?: unknown;
  authConfig?: unknown;
}): PublishedAccessModeKey {
  const uiHints = asRecord(input.uiHints);
  const authConfig = asRecord(input.authConfig);
  const rawRuntimeDefinition = asRecord(uiHints.pageFlowDefinition);
  const runtimeDefinition = getProcessRuntimeDefinition(uiHints);
  const definitionLike = runtimeDefinition || (
    Object.keys(rawRuntimeDefinition).length > 0
      ? rawRuntimeDefinition as unknown as PageFlowDefinition
      : undefined
  );
  const metadata = asRecord(definitionLike?.metadata);

  const explicitAccessMode = normalizePublishedAccessMode(
    uiHints.accessMode
    || definitionLike?.accessMode,
  );
  if (explicitAccessMode) {
    return explicitAccessMode;
  }

  const sourceType = String(
    uiHints.pageFlowSourceType
    || uiHints.sourceType
    || definitionLike?.sourceType
    || metadata.sourceType
    || '',
  ).trim().toLowerCase();
  if (sourceType === 'direct_link') {
    return 'direct_link';
  }
  if (sourceType === 'text_guide') {
    return 'text_guide';
  }

  const submitPaths = getProcessRuntimePaths(uiHints, 'submit');
  const queryStatusPaths = getProcessRuntimePaths(uiHints, 'queryStatus');
  const runtimePaths = new Set([...submitPaths, ...queryStatusPaths]);
  const hasUrlRuntime = runtimePaths.has('url');
  const hasApiRuntime = runtimePaths.has('api');
  const hasVisionRuntime = runtimePaths.has('vision');

  if (hasUrlRuntime && hasApiRuntime) {
    return resolveConfiguredAccessMode(authConfig) || 'hybrid';
  }
  if (hasUrlRuntime) {
    return 'direct_link';
  }
  if (hasApiRuntime) {
    return 'backend_api';
  }
  if (definitionLike && isDirectLinkPageFlowDefinition(definitionLike)) {
    return 'direct_link';
  }
  if (hasVisionRuntime || hasTextGuideRuntimeHints(definitionLike)) {
    return 'text_guide';
  }

  const fromAuthConfig = resolveConfiguredAccessMode(authConfig);
  if (fromAuthConfig) {
    return fromAuthConfig;
  }

  const bootstrapMode = normalizePublishedBootstrapMode(uiHints.bootstrapMode || authConfig.bootstrapMode);
  if (bootstrapMode === 'hybrid') {
    return 'hybrid';
  }
  if (bootstrapMode === 'api_only') {
    return 'backend_api';
  }

  return 'unknown';
}

export function toExecutionModesFromRuntimeManifest(
  manifest: ProcessRuntimeManifest | null | undefined,
): {
  submit: string[];
  queryStatus: string[];
} {
  return {
    submit: toLegacyExecutionModes(manifest?.capabilities.submit),
    queryStatus: toLegacyExecutionModes(manifest?.capabilities.queryStatus),
  };
}

export interface ArtifactReference {
  id: string;
  kind:
    | 'screenshot'
    | 'ocr'
    | 'page_snapshot'
    | 'template_bundle'
    | 'api_trace'
    | 'execution_log'
    | 'other';
  uri?: string;
  summary?: string;
}

export interface TaskObjective {
  intent: 'submit' | 'query_status' | 'cancel' | 'urge' | 'supplement';
  processCode: string;
  processName: string;
}

export interface TaskPacket {
  taskId: string;
  sessionId: string;
  tenantId: string;
  userId: string;
  objective: TaskObjective;
  selectedPath: DeliveryPath;
  fallbackPolicy: DeliveryPath[];
  connector: {
    connectorId: string;
    connectorName: string;
  };
  form: {
    formData: Record<string, any>;
    missingFields: Array<{ key: string; label: string }>;
  };
  capability: DeliveryCapabilitySummary;
  runtime: {
    idempotencyKey: string;
    traceId: string;
    timeoutMs: number;
  };
  artifactRefs: ArtifactReference[];
}

export interface AgentResultPacket {
  taskId: string;
  agentType: DeliveryPath;
  success: boolean;
  output?: {
    submissionId?: string;
    externalSubmissionId?: string;
    status?: string;
    message?: string;
    exists?: boolean;
    found?: boolean;
    recordExists?: boolean;
    businessRecordExists?: boolean;
    businessRecordId?: string;
    businessRecordIds?: string[];
  };
  fallbackHint?: {
    shouldFallback: boolean;
    nextPath?: DeliveryPath;
    errorType?: string;
    reason?: string;
  };
  evidence: {
    artifactRefs: ArtifactReference[];
    summary: string;
  };
  statePatch?: {
    lastExecutionPath?: DeliveryPath;
    currentOaSubmissionId?: string | null;
  };
}

export type BrowserSnapshotRegionRole =
  | 'header'
  | 'navigation'
  | 'main'
  | 'form'
  | 'table'
  | 'dialog'
  | 'sidebar'
  | 'footer'
  | 'status';

export type BrowserSnapshotElementRole =
  | 'button'
  | 'input'
  | 'select'
  | 'checkbox'
  | 'radio'
  | 'upload'
  | 'link'
  | 'textarea'
  | 'table'
  | 'dialog'
  | 'text'
  | 'status'
  | 'unknown';

export interface BrowserSnapshotElement {
  ref: string;
  role: BrowserSnapshotElementRole;
  text?: string;
  label?: string;
  fieldKey?: string;
  selector?: string;
  href?: string;
  regionId?: string;
  required?: boolean;
  disabled?: boolean;
  value?: string;
  bounds?: PageTargetRegion;
  targetHints?: PageTargetDefinition[];
}

export interface BrowserSnapshotRegion {
  id: string;
  role: BrowserSnapshotRegionRole;
  name: string;
  summary?: string;
  elementRefs: string[];
}

export interface BrowserSnapshotFormField {
  ref: string;
  label?: string;
  fieldKey?: string;
  required?: boolean;
}

export interface BrowserSnapshotForm {
  id: string;
  name: string;
  fieldRefs: string[];
  fields: BrowserSnapshotFormField[];
}

export interface BrowserSnapshotTable {
  id: string;
  name: string;
  summary?: string;
}

export interface BrowserSnapshotDialog {
  id: string;
  title: string;
  summary?: string;
}

export interface BrowserPageSnapshot {
  snapshotId: string;
  title: string;
  url: string;
  generatedAt: string;
  regions: BrowserSnapshotRegion[];
  forms: BrowserSnapshotForm[];
  tables: BrowserSnapshotTable[];
  dialogs: BrowserSnapshotDialog[];
  importantTexts: string[];
  interactiveElements: BrowserSnapshotElement[];
  structuredText: string;
}

export function parsePageFlowDefinitions(input: unknown): PageFlowDefinition[] {
  if (!input) return [];

  const normalized = typeof input === 'string'
    ? safeParseJson(input)
    : input;

  if (Array.isArray(normalized)) {
    return normalized.filter(isPageFlowDefinition);
  }

  if (
    normalized
    && typeof normalized === 'object'
    && Array.isArray((normalized as Record<string, unknown>).flows)
  ) {
    return ((normalized as Record<string, unknown>).flows as unknown[]).filter(isPageFlowDefinition);
  }

  return [];
}

export function hasPageFlowNetworkRequest(value: unknown): value is PageNetworkRequestDefinition {
  return Boolean(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && typeof (value as Record<string, any>).url === 'string'
    && (value as Record<string, any>).url.trim(),
  );
}

export function hasCurrentBootstrapPageFlowSourceType(sourceType: unknown): boolean {
  const normalized = String(sourceType || '').trim().toLowerCase();
  return normalized === 'page_source_raw' || normalized === 'page_source_structured';
}

export function hasHistoricalBootstrapPageFlowSourceType(sourceType: unknown): boolean {
  const normalized = String(sourceType || '').trim().toLowerCase();
  return normalized === 'manual_page_flow' || normalized === 'page_flow_bundle';
}

export function hasAnyBootstrapPageFlowSourceType(sourceType: unknown): boolean {
  return hasCurrentBootstrapPageFlowSourceType(sourceType)
    || hasHistoricalBootstrapPageFlowSourceType(sourceType);
}

export function isDirectLinkPageFlowDefinition(definition: unknown): definition is PageFlowDefinition {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
    return false;
  }

  const flow = definition as Record<string, any>;
  const metadata = asRecord(flow.metadata);
  const accessMode = String(flow.accessMode || metadata.accessMode || '').trim().toLowerCase();
  const sourceType = String(flow.sourceType || metadata.sourceType || '').trim().toLowerCase();
  const runtime = asRecord(flow.runtime);

  return accessMode === 'direct_link'
    || sourceType === 'direct_link'
    || hasPageFlowNetworkRequest(runtime.networkSubmit)
    || hasPageFlowNetworkRequest(runtime.networkStatus);
}

export function normalizeDirectLinkPageFlowDefinition(input: {
  definition: PageFlowDefinition;
  businessBaseUrl?: string | null;
  targetBaseUrl?: string | null;
}): PageFlowDefinition {
  const flow = JSON.parse(JSON.stringify(input.definition || {})) as PageFlowDefinition;
  if (!isDirectLinkPageFlowDefinition(flow)) {
    return flow;
  }

  const metadata = asRecord(flow.metadata);
  const platform = asRecord(flow.platform);
  const runtime = asRecord(flow.runtime);
  const existingNetworkSubmit = asRecord(runtime.networkSubmit);
  const existingNetworkStatus = asRecord(runtime.networkStatus);
  const existingPreflight = asRecord(runtime.preflight);
  const existingPreflightSteps = Array.isArray(existingPreflight.steps)
    ? (existingPreflight.steps as PageStepDefinition[]).map((step) => ({ ...step }))
    : [];
  const submitSteps = Array.isArray(flow.actions?.submit?.steps)
    ? (flow.actions?.submit?.steps as PageStepDefinition[])
    : [];
  const preflightSteps = existingPreflightSteps.length > 0
    ? existingPreflightSteps
    : buildDirectLinkPreflightSteps(flow, submitSteps);
  const inferredJumpUrlTemplate = inferDirectLinkJumpUrlTemplate({
    platform,
    submitSteps,
    preflightSteps,
  });
  const queryStatus = flow.actions?.queryStatus;
  const normalizedBusinessBaseUrl = String(
    platform.businessBaseUrl
    || input.businessBaseUrl
    || input.targetBaseUrl
    || '',
  ).trim();
  const normalizedTargetBaseUrl = String(
    platform.targetBaseUrl
    || input.targetBaseUrl
    || input.businessBaseUrl
    || '',
  ).trim();
  const completionKind = resolveDirectLinkCompletionKind(
    existingNetworkSubmit.completionKind,
    submitSteps,
    preflightSteps,
  );
  const normalizedPreflightSteps = completionKind
    ? withDirectLinkCaptureCompletionKind(preflightSteps, completionKind)
    : preflightSteps;
  const browserProvider = normalizeBrowserProvider(runtime.browserProvider) || 'playwright';
  const snapshotMode = normalizeSnapshotMode(runtime.snapshotMode) || 'structured-text';
  const successMode = normalizeSuccessMode(existingNetworkSubmit.successMode) || 'http2xx';
  const nextRuntime: PageRuntimeDefinition = {
    ...runtime,
    executorMode: 'http',
    browserProvider,
    headless: false,
    snapshotMode,
    preflight: {
      ...existingPreflight,
      steps: normalizedPreflightSteps,
    },
    networkSubmit: {
      url: String(existingNetworkSubmit.url || '').trim() || '{{preflight.submitCapture.action}}',
      method: String(existingNetworkSubmit.method || '').trim() || '{{preflight.submitCapture.method}}',
      bodyMode: String(existingNetworkSubmit.bodyMode || '').trim() || '{{preflight.submitBodyMode}}',
      successMode,
      ...(completionKind ? { completionKind } : {}),
      headers: {
        Origin: '{{preflight.submitOrigin}}',
        Referer: '{{jumpUrl}}',
        ...(asRecord(existingNetworkSubmit.headers) as Record<string, any>),
      },
      body: existingNetworkSubmit.body || {
        source: 'preflight.submitFields',
      },
      ...(existingNetworkSubmit.responseMapping ? { responseMapping: existingNetworkSubmit.responseMapping } : {}),
    },
  };
  if (Object.keys(existingNetworkStatus).length > 0) {
    const existingStatusUrl = String(existingNetworkStatus.url || '').trim();
    if (existingStatusUrl) {
      nextRuntime.networkStatus = {
        ...(existingNetworkStatus as Record<string, any>),
        url: existingStatusUrl,
        ...(completionKind ? { completionKind } : {}),
      } as PageNetworkRequestDefinition;
    }
  }

  return {
    ...flow,
    accessMode: 'direct_link',
    sourceType: 'direct_link',
    platform: {
      ...platform,
      ...(normalizedBusinessBaseUrl ? { businessBaseUrl: normalizedBusinessBaseUrl } : {}),
      ...(normalizedTargetBaseUrl ? { targetBaseUrl: normalizedTargetBaseUrl } : {}),
      ...(!String(platform.jumpUrlTemplate || '').trim() && inferredJumpUrlTemplate
        ? { jumpUrlTemplate: inferredJumpUrlTemplate }
        : {}),
    },
    ...(queryStatus
      ? {
          actions: {
            queryStatus,
          },
        }
      : {
          actions: undefined,
        }),
    runtime: nextRuntime,
    metadata: {
      ...metadata,
      accessMode: 'direct_link',
      sourceType: 'direct_link',
    },
  };
}

export function withDirectLinkRuntimeCompletionKind(input: {
  definition: PageFlowDefinition;
  completionKind: 'draft' | 'submitted';
}): PageFlowDefinition {
  const flow = JSON.parse(JSON.stringify(input.definition || {})) as PageFlowDefinition;
  if (!isDirectLinkPageFlowDefinition(flow)) {
    return flow;
  }

  const runtime = asRecord(flow.runtime);
  const existingNetworkSubmit = asRecord(runtime.networkSubmit);
  const existingPreflight = asRecord(runtime.preflight);
  const existingPreflightSteps = Array.isArray(existingPreflight.steps)
    ? (existingPreflight.steps as PageStepDefinition[]).map((step) => ({ ...step }))
    : [];
  const nextRuntime: Record<string, any> = {
    ...runtime,
    preflight: {
      ...existingPreflight,
      steps: withDirectLinkCaptureCompletionKind(
        existingPreflightSteps,
        input.completionKind,
      ),
    },
  };
  if (existingNetworkSubmit && Object.keys(existingNetworkSubmit).length > 0) {
    nextRuntime.networkSubmit = {
      ...(existingNetworkSubmit as Record<string, any>),
      completionKind: input.completionKind,
    };
  }
  const existingNetworkStatus = asRecord(runtime.networkStatus);
  if (existingNetworkStatus && Object.keys(existingNetworkStatus).length > 0) {
    const existingStatusUrl = String(existingNetworkStatus.url || '').trim();
    if (existingStatusUrl) {
      nextRuntime.networkStatus = {
        ...(existingNetworkStatus as Record<string, any>),
        url: existingStatusUrl,
        completionKind: input.completionKind,
      } as PageNetworkRequestDefinition;
    }
  }
  return {
    ...flow,
    runtime: nextRuntime as any,
  };
}

export function inferLearnedQueryRuntimeFromStatusResult(input: {
  queryStatusResult: unknown;
  submitResult?: unknown;
  fallbackCompletionKind?: 'draft' | 'submitted' | 'unknown' | null;
}): LearnedQueryRuntimeDefinition | null {
  const rawQueryRecord = asRecord(input.queryStatusResult);
  const packet = asRecord(rawQueryRecord.packet);
  const nestedStatusResult = asRecord(rawQueryRecord.statusResult);
  const queryRecord = Object.keys(nestedStatusResult).length > 0 ? nestedStatusResult : rawQueryRecord;
  const statusDetail = asRecord(queryRecord.statusDetail);
  const packetOutput = asRecord(statusDetail.packetOutput);
  const explicitFlags = [
    queryRecord.exists,
    queryRecord.found,
    queryRecord.recordExists,
    queryRecord.businessRecordExists,
    statusDetail.exists,
    statusDetail.found,
    statusDetail.recordExists,
    statusDetail.businessRecordExists,
    packetOutput.exists,
    packetOutput.found,
    packetOutput.recordExists,
    packetOutput.businessRecordExists,
  ];
  const explicitIds = [
    queryRecord.businessRecordId,
    queryRecord.submissionId,
    statusDetail.businessRecordId,
    statusDetail.submissionId,
    statusDetail.applicationId,
    statusDetail.businessId,
    statusDetail.workId,
    statusDetail.instanceId,
    statusDetail.processInstanceId,
    packetOutput.businessRecordId,
    packetOutput.submissionId,
    packetOutput.applicationId,
    packetOutput.businessId,
    packetOutput.workId,
    packetOutput.instanceId,
    packetOutput.processInstanceId,
  ]
    .map((value) => normalizeLearnedRuntimeString(value))
    .filter(Boolean);
  const explicitIdArrays = [
    ...collectStringArrayValues(queryRecord.businessRecordIds),
    ...collectStringArrayValues(statusDetail.businessRecordIds),
    ...collectStringArrayValues(packetOutput.businessRecordIds),
  ];
  const hasExplicitBusinessTruth = explicitFlags.some((value) => value === true)
    || explicitIds.length > 0
    || explicitIdArrays.length > 0;
  if (!hasExplicitBusinessTruth) {
    return null;
  }

  const packetSuccess = packet.success;
  if (packetSuccess !== undefined && packetSuccess !== null && packetSuccess !== true) {
    return null;
  }

  if (normalizeLearnedRuntimeString(queryRecord.status).toLowerCase() === 'error') {
    return null;
  }

  const request = asRecord(statusDetail.request);
  const requestUrl = normalizeLearnedRuntimeString(request.url);
  if (!requestUrl) {
    return null;
  }

  const observedMode = normalizeLearnedRuntimeString(statusDetail.mode || statusDetail.deliveryPath || '');
  if (observedMode && !['url', 'url-network'].includes(observedMode.toLowerCase())) {
    return null;
  }

  const observedMethod = normalizeLearnedRuntimeString(request.method || 'GET')?.toUpperCase() || 'GET';
  const matchedRecordIds = collectLearnedQueryRecordIds({
    queryRecord,
    statusDetail,
    submitResult: input.submitResult,
  });
  const templatedUrl = templateLearnedObservedValue(requestUrl, matchedRecordIds);
  if (typeof templatedUrl !== 'string' || !templatedUrl.trim()) {
    return null;
  }

  const templatedHeaders = filterLearnedQueryHeaders(
    templateLearnedObservedValue(request.headers, matchedRecordIds),
  );
  const templatedQuery = normalizeLearnedNetworkMappingRecord(
    templateLearnedObservedValue(request.query, matchedRecordIds),
  );
  const templatedBody = templateLearnedObservedValue(request.body, matchedRecordIds);
  const responseData = asRecord(statusDetail.response).data;
  const responseMapping = buildLearnedQueryResponseMapping({
    responseData,
    queryRecord,
    statusDetail,
    matchedRecordIds,
  });
  const inferredCompletionKind = normalizeLearnedCompletionKind(
    statusDetail.completionKind || queryRecord.completionKind || input.fallbackCompletionKind,
  );

  const networkStatus: PageNetworkRequestDefinition = {
    url: templatedUrl,
    method: observedMethod,
    successMode: 'http2xx',
    ...(templatedQuery && Object.keys(templatedQuery).length > 0 ? { query: templatedQuery } : {}),
    ...(templatedHeaders && Object.keys(templatedHeaders).length > 0 ? { headers: templatedHeaders } : {}),
    ...(!['GET', 'DELETE'].includes(observedMethod) && templatedBody !== undefined ? { body: templatedBody } : {}),
    ...(!['GET', 'DELETE'].includes(observedMethod)
      ? (() => {
          const bodyMode = inferLearnedBodyMode(templatedHeaders, templatedBody);
          return bodyMode ? { bodyMode } : {};
        })()
      : {}),
    ...(responseMapping ? { responseMapping } : {}),
    ...(inferredCompletionKind ? { completionKind: inferredCompletionKind } : {}),
  };

  return {
    deliveryPath: 'url',
    networkStatus,
    matchedRecordIds,
    evidenceSource: 'observed_query_execution',
  };
}

function collectLearnedQueryRecordIds(input: {
  queryRecord: Record<string, unknown>;
  statusDetail: Record<string, unknown>;
  submitResult?: unknown;
}) {
  const submitRecord = asRecord(input.submitResult);
  const submitMetadata = asRecord(submitRecord.metadata);
  const submitStatusDetail = asRecord(submitRecord.statusDetail);
  const queryResponse = asRecord(input.statusDetail.response);
  const queryResponseData = queryResponse.data;

  return uniqueLearnedQueryStrings([
    ...collectLearnedIdentityValues(submitRecord),
    ...collectLearnedIdentityValues(submitMetadata),
    ...collectLearnedIdentityValues(submitStatusDetail),
    ...collectLearnedIdentityValues(input.queryRecord),
    ...collectLearnedIdentityValues(input.statusDetail),
    ...collectLearnedIdentityValues(queryResponseData),
  ]);
}

function collectStringArrayValues(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((item) => normalizeLearnedRuntimeString(item))
    .filter(Boolean);
}

function collectLearnedIdentityValues(value: unknown, path = '', depth = 0, visited = new WeakSet<object>()): string[] {
  if (depth > 8 || value === null || value === undefined) {
    return [];
  }

  if (typeof value === 'string' || typeof value === 'number') {
    const normalized = normalizeLearnedIdentityCandidate(value, path);
    return normalized ? [normalized] : [];
  }

  if (typeof value !== 'object') {
    return [];
  }

  if (visited.has(value as object)) {
    return [];
  }
  visited.add(value as object);

  try {
    if (Array.isArray(value)) {
      return value.flatMap((item, index) =>
        collectLearnedIdentityValues(item, `${path}[${index}]`, depth + 1, visited),
      );
    }

    return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => {
      const nextPath = path ? `${path}.${key}` : key;
      return collectLearnedIdentityValues(child, nextPath, depth + 1, visited);
    });
  } finally {
    visited.delete(value as object);
  }
}

function normalizeLearnedIdentityCandidate(value: unknown, path: string) {
  const normalizedValue = normalizeLearnedRuntimeString(value);
  if (!normalizedValue) {
    return '';
  }

  const normalizedPath = String(path || '').replace(/\[\d+\]/g, '');
  const isIdentityPath = /(submissionId|businessRecordIds|businessRecordId|candidateCorrelationRecordIds|recordIds|businessId|recordId|requestId|requestNo|affairId|affairNo|workId|summaryId|instanceId|processInstanceId|processId|applicationId|appId|draftId|formRecordId)/i.test(normalizedPath);
  if (isIdentityPath) {
    return normalizedValue;
  }
  return '';
}

function uniqueLearnedQueryStrings(values: Array<string | undefined | null>) {
  return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
}

function normalizeLearnedRuntimeString(value: unknown) {
  return typeof value === 'string'
    ? value.trim()
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : '';
}

function templateLearnedObservedValue(value: unknown, matchedRecordIds: string[]): unknown {
  if (typeof value === 'string') {
    return templateLearnedObservedString(value, matchedRecordIds);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    const normalized = String(value);
    return matchedRecordIds.includes(normalized) ? '{{submissionId}}' : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => templateLearnedObservedValue(item, matchedRecordIds));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, item]) => [
      key,
      templateLearnedObservedValue(item, matchedRecordIds),
    ]),
  );
}

function templateLearnedObservedString(value: string, matchedRecordIds: string[]) {
  let nextValue = value;
  const sortedIds = [...matchedRecordIds].sort((left, right) => right.length - left.length);
  for (const candidateId of sortedIds) {
    if (!candidateId) {
      continue;
    }
    const encoded = encodeURIComponent(candidateId);
    nextValue = nextValue.split(candidateId).join('{{submissionId}}');
    if (encoded !== candidateId) {
      nextValue = nextValue.split(encoded).join('{{submissionId}}');
    }
  }
  return nextValue;
}

function filterLearnedQueryHeaders(value: unknown) {
  const headers = asRecord(value);
  const result: Record<string, string> = {};
  for (const [key, rawValue] of Object.entries(headers)) {
    if (/^(cookie|authorization|proxy-authorization|host|content-length)$/i.test(key)) {
      continue;
    }
    const normalized = normalizeLearnedRuntimeString(rawValue);
    if (!normalized || normalized.includes('[redacted]')) {
      continue;
    }
    result[key] = normalized;
  }
  return result;
}

function normalizeLearnedNetworkMappingRecord(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }

  const result: Record<string, string> = {};
  for (const [key, rawValue] of Object.entries(value as Record<string, unknown>)) {
    if (typeof rawValue === 'string') {
      const normalized = rawValue.trim();
      if (normalized) {
        result[key] = normalized;
      }
      continue;
    }
    if (typeof rawValue === 'number' || typeof rawValue === 'boolean') {
      result[key] = String(rawValue);
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

function inferLearnedBodyMode(
  headers: Record<string, string> | undefined,
  body: unknown,
): PageNetworkRequestDefinition['bodyMode'] | undefined {
  if (body === undefined) {
    return undefined;
  }

  const headerValues = Object.entries(headers || {}).find(([key]) => /^content-type$/i.test(key));
  const contentType = normalizeLearnedRuntimeString(headerValues?.[1]).toLowerCase();
  if (contentType.includes('application/x-www-form-urlencoded')) {
    return 'form';
  }
  if (contentType.includes('multipart/form-data')) {
    return 'multipart';
  }
  return 'json';
}

function normalizeLearnedCompletionKind(
  value: unknown,
): 'draft' | 'submitted' | undefined {
  const normalized = normalizeLearnedRuntimeString(value).toLowerCase();
  if (normalized === 'draft') {
    return 'draft';
  }
  if (normalized === 'submitted') {
    return 'submitted';
  }
  return undefined;
}

function buildLearnedQueryResponseMapping(input: {
  responseData: unknown;
  queryRecord: Record<string, unknown>;
  statusDetail: Record<string, unknown>;
  matchedRecordIds: string[];
}): PageNetworkRequestDefinition['responseMapping'] | undefined {
  const responseData = input.responseData;
  const statusValue = normalizeLearnedRuntimeString(input.queryRecord.status);
  const messageValue = normalizeLearnedRuntimeString(
    input.statusDetail.message || input.queryRecord.message,
  );
  const mapping: NonNullable<PageNetworkRequestDefinition['responseMapping']> = {};
  const statusPath = statusValue
    ? findLearnedResponsePathByValue(responseData, statusValue)
    : '';
  if (statusPath) {
    mapping.statusPath = statusPath;
  }
  const messagePath = messageValue
    ? findLearnedResponsePathByValue(responseData, messageValue)
    : '';
  if (messagePath) {
    mapping.messagePath = messagePath;
  }
  const submissionIdPath = input.matchedRecordIds.length > 0
    ? findLearnedResponseIdentityPath(responseData, input.matchedRecordIds)
    : '';
  if (submissionIdPath) {
    mapping.submissionIdPath = submissionIdPath;
  }
  const successPath = findLearnedResponseBooleanPath(responseData, [
    'exists',
    'found',
    'recordExists',
    'businessRecordExists',
    'success',
    'ok',
  ]);
  if (successPath) {
    mapping.successPath = successPath;
    mapping.successValue = true;
  }

  return Object.keys(mapping).length > 0 ? mapping : undefined;
}

function findLearnedResponseIdentityPath(
  value: unknown,
  matchedRecordIds: string[],
  path = '',
  depth = 0,
): string {
  if (depth > 8 || value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'string' || typeof value === 'number') {
    const normalized = String(value);
    return matchedRecordIds.includes(normalized) ? path : '';
  }

  if (typeof value !== 'object') {
    return '';
  }

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = findLearnedResponseIdentityPath(value[index], matchedRecordIds, `${path}[${index}]`, depth + 1);
      if (found) {
        return found;
      }
    }
    return '';
  }

  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = path ? `${path}.${key}` : key;
    const found = findLearnedResponseIdentityPath(child, matchedRecordIds, nextPath, depth + 1);
    if (found) {
      return found;
    }
  }
  return '';
}

function findLearnedResponsePathByValue(
  value: unknown,
  expectedValue: string,
  path = '',
  depth = 0,
): string {
  if (depth > 8 || value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value) === expectedValue ? path : '';
  }

  if (typeof value !== 'object') {
    return '';
  }

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = findLearnedResponsePathByValue(value[index], expectedValue, `${path}[${index}]`, depth + 1);
      if (found) {
        return found;
      }
    }
    return '';
  }

  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = path ? `${path}.${key}` : key;
    const found = findLearnedResponsePathByValue(child, expectedValue, nextPath, depth + 1);
    if (found) {
      return found;
    }
  }
  return '';
}

function findLearnedResponseBooleanPath(
  value: unknown,
  preferredKeys: string[],
  path = '',
  depth = 0,
): string {
  if (depth > 8 || value === null || value === undefined || typeof value !== 'object') {
    return '';
  }

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = findLearnedResponseBooleanPath(value[index], preferredKeys, `${path}[${index}]`, depth + 1);
      if (found) {
        return found;
      }
    }
    return '';
  }

  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = path ? `${path}.${key}` : key;
    if (preferredKeys.includes(key) && child === true) {
      return nextPath;
    }
    const found = findLearnedResponseBooleanPath(child, preferredKeys, nextPath, depth + 1);
    if (found) {
      return found;
    }
  }
  return '';
}

function withDirectLinkCaptureCompletionKind(
  steps: PageStepDefinition[],
  completionKind: 'draft' | 'submitted',
): PageStepDefinition[] {
  return steps.map((step) => {
    if (
      String(step?.type || '').trim().toLowerCase() !== 'evaluate'
      || String((step as Record<string, any>)?.builtin || '').trim() !== 'capture_form_submit'
    ) {
      return step;
    }

    const options = asRecord((step as Record<string, any>).options);
    const capture = asRecord(options.capture);
    return {
      ...step,
      options: {
        ...options,
        completionKind,
        capture: {
          ...capture,
          completionKind: String(capture.completionKind || '').trim() || completionKind,
        },
      },
    };
  });
}

function safeParseJson(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

function buildDirectLinkPreflightSteps(
  flow: PageFlowDefinition,
  submitSteps: PageStepDefinition[],
): PageStepDefinition[] {
  const triggerIndex = findDirectLinkSubmitTriggerIndex(submitSteps);
  const preparationSteps = (triggerIndex >= 0 ? submitSteps.slice(0, triggerIndex) : submitSteps)
    .map((step) => ({ ...step }));

  const canonicalJumpUrl = normalizeDirectLinkStepUrl(flow?.platform?.jumpUrlTemplate);
  if (!canonicalJumpUrl) {
    return [
      ...preparationSteps,
      buildDirectLinkCaptureStep(flow, submitSteps[triggerIndex]),
    ];
  }

  const entryUrl = normalizeDirectLinkStepUrl(flow?.platform?.entryUrl);
  const businessOrigin = tryGetUrlOrigin(
    flow?.platform?.businessBaseUrl,
    flow?.platform?.targetBaseUrl,
    canonicalJumpUrl,
  );
  const normalizedPreparationSteps: PageStepDefinition[] = [];
  let insertedCanonicalJump = false;

  const insertCanonicalJump = () => {
    if (insertedCanonicalJump) {
      return;
    }
    normalizedPreparationSteps.push({
      type: 'goto',
      value: canonicalJumpUrl,
      description: `访问 ${canonicalJumpUrl}`,
    });
    insertedCanonicalJump = true;
  };

  for (const step of preparationSteps) {
    const stepType = String(step?.type || '').trim().toLowerCase();
    if (stepType === 'goto') {
      const stepUrl = normalizeDirectLinkStepUrl(step?.value);
      if (!stepUrl) {
        normalizedPreparationSteps.push(step);
        continue;
      }

      if (stepUrl === canonicalJumpUrl) {
        insertCanonicalJump();
        continue;
      }

      const isStructuredEntryUrl = Boolean(entryUrl && stepUrl === entryUrl);
      const isBusinessNavigationStep = Boolean(
        businessOrigin
        && safeSameOrigin(stepUrl, businessOrigin)
        && !isStructuredEntryUrl,
      );

      if (isBusinessNavigationStep) {
        insertCanonicalJump();
        continue;
      }

      normalizedPreparationSteps.push(step);
      continue;
    }

    insertCanonicalJump();
    normalizedPreparationSteps.push(step);
  }

  insertCanonicalJump();
  return [
    ...normalizedPreparationSteps,
    buildDirectLinkCaptureStep(flow, submitSteps[triggerIndex]),
  ];
}

function findDirectLinkSubmitTriggerIndex(steps: PageStepDefinition[]) {
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    if (String(steps[index]?.type || '').trim().toLowerCase() === 'click') {
      return index;
    }
  }

  return -1;
}

function buildDirectLinkCaptureStep(
  flow: PageFlowDefinition,
  triggerStep?: PageStepDefinition,
): PageStepDefinition {
  const fields = Array.isArray(flow?.fields) ? flow.fields as Array<Record<string, any>> : [];
  const triggerLabel = String(
    triggerStep?.target?.label
    || triggerStep?.target?.value
    || triggerStep?.value
    || inferLastDirectLinkTriggerLabel(flow)
    || '提交',
  ).trim() || '提交';

  return {
    type: 'evaluate',
    builtin: 'capture_form_submit',
    // Keep capture bounded during bootstrap probing so blocked terminal interactions fail fast
    // and feed evidence back into runtime repair instead of consuming the full probe timeout.
    timeoutMs: 45000,
    description: `捕获“${triggerLabel}”对应的网络提交请求`,
    options: {
      fieldMappings: fields
        .filter((field) => String(field?.type || '').trim().toLowerCase() !== 'file')
        .map((field) => ({
          fieldKey: field.key,
          fieldType: field.type,
          sources: [field.key, field.label].filter(Boolean),
          ...(Array.isArray(field?.options) && field.options.length > 0
            ? {
                options: field.options.map((option) => ({
                  label: String(option?.label || option?.value || '').trim(),
                  value: String(option?.value || option?.label || '').trim(),
                })).filter((option) => option.label && option.value),
              }
            : {}),
          target: {
            label: field.label,
            ...(typeof field?.selector === 'string' && field.selector.trim()
              ? { selector: field.selector.trim() }
              : {}),
            ...(typeof field?.id === 'string' && field.id.trim()
              ? { id: field.id.trim() }
              : {}),
            ...(typeof field?.name === 'string' && field.name.trim()
              ? { name: field.name.trim() }
              : {}),
            ...(typeof field?.placeholder === 'string' && field.placeholder.trim()
              ? { placeholder: field.placeholder.trim() }
              : {}),
          },
        })),
      fileMappings: fields
        .filter((field) => String(field?.type || '').trim().toLowerCase() === 'file')
        .map((field) => ({
          fieldKey: field.key,
          target: {
            label: field.label,
            ...(typeof field?.selector === 'string' && field.selector.trim()
              ? { selector: field.selector.trim() }
              : {}),
            ...(typeof field?.id === 'string' && field.id.trim()
              ? { id: field.id.trim() }
              : {}),
            ...(typeof field?.name === 'string' && field.name.trim()
              ? { name: field.name.trim() }
              : {}),
            ...(typeof field?.requestFieldName === 'string' && field.requestFieldName.trim()
              ? { name: field.requestFieldName.trim() }
              : {}),
            ...(typeof field?.placeholder === 'string' && field.placeholder.trim()
              ? { placeholder: field.placeholder.trim() }
              : {}),
          },
        })),
      trigger: {
        text: triggerLabel,
        exact: true,
      },
      capture: {
        timeoutMs: 12000,
        settleDelayMs: 1200,
        nonTerminalGraceMs: 3000,
      },
      output: {
        captureKey: 'submitCapture',
        captureCandidatesKey: 'submitCaptureCandidates',
        captureEventsKey: 'submitCaptureEvents',
        fieldsKey: 'submitFields',
        csrfKey: 'csrfToken',
        filledFieldsKey: 'filledFields',
        captureEventCountKey: 'captureEventCount',
        bodyModeKey: 'submitBodyMode',
        originKey: 'submitOrigin',
        attachmentFieldMapKey: 'attachmentFieldMap',
        headersKey: 'submitRequestHeaders',
        rawBodyKey: 'submitRawBody',
      },
    },
  };
}

function inferLastDirectLinkTriggerLabel(flow: PageFlowDefinition) {
  const preflightSteps = Array.isArray(flow?.runtime?.preflight?.steps)
    ? flow.runtime.preflight.steps as PageStepDefinition[]
    : [];
  const captureStep = [...preflightSteps].reverse().find((step) => String(step?.builtin || '').trim() === 'capture_form_submit');
  return String(captureStep?.options?.trigger?.text || '').trim() || undefined;
}

function inferDirectLinkJumpUrlTemplate(input: {
  platform: Record<string, any>;
  submitSteps: PageStepDefinition[];
  preflightSteps: PageStepDefinition[];
}) {
  const businessOrigin = tryGetUrlOrigin(
    input.platform.businessBaseUrl,
    input.platform.targetBaseUrl,
    input.platform.targetSystem,
  );
  const entryUrl = String(input.platform.entryUrl || '').trim();
  const stepUrls = collectDirectLinkStepUrls([
    ...input.submitSteps,
    ...input.preflightSteps,
  ]);

  if (stepUrls.length === 0) {
    return undefined;
  }

  if (businessOrigin) {
    const matchedBusinessUrl = [...stepUrls]
      .reverse()
      .find((value) => safeSameOrigin(value, businessOrigin));
    if (matchedBusinessUrl) {
      return matchedBusinessUrl;
    }
  }

  const matchedBusinessPath = [...stepUrls]
    .reverse()
    .find((value) => {
      const normalized = normalizeDirectLinkStepUrl(value);
      if (!normalized) {
        return false;
      }
      if (entryUrl && normalized === entryUrl) {
        return false;
      }
      return !safeSameOrigin(normalized, entryUrl);
    });
  if (matchedBusinessPath) {
    return matchedBusinessPath;
  }

  return stepUrls[stepUrls.length - 1];
}

function collectDirectLinkStepUrls(steps: PageStepDefinition[]) {
  return steps
    .filter((step) => String(step?.type || '').trim().toLowerCase() === 'goto')
    .map((step) => normalizeDirectLinkStepUrl(step?.value))
    .filter((value): value is string => Boolean(value));
}

function normalizeDirectLinkStepUrl(value: unknown) {
  const raw = String(value || '').trim();
  if (!/^https?:\/\//i.test(raw)) {
    return undefined;
  }
  return raw;
}

function tryGetUrlOrigin(...values: unknown[]) {
  for (const value of values) {
    const raw = String(value || '').trim();
    if (!raw) {
      continue;
    }
    try {
      return new URL(raw).origin;
    } catch {
      continue;
    }
  }
  return undefined;
}

function safeSameOrigin(left: string, right: string) {
  if (!left || !right) {
    return false;
  }
  try {
    return new URL(left).origin === new URL(right).origin;
  } catch {
    return left === right;
  }
}

function resolveDirectLinkCompletionKind(
  explicitValue: unknown,
  submitSteps: PageStepDefinition[],
  preflightSteps: PageStepDefinition[],
): 'draft' | 'submitted' | undefined {
  const captureKind = inferDirectLinkCompletionKindFromCapture(preflightSteps);
  if (captureKind) {
    return captureKind;
  }

  const explicitKind = normalizeCompletionKind(explicitValue);
  if (explicitKind) {
    return explicitKind;
  }

  return inferDirectLinkCompletionKind(submitSteps, preflightSteps);
}

function inferDirectLinkCompletionKind(
  submitSteps: PageStepDefinition[],
  preflightSteps: PageStepDefinition[],
): 'draft' | 'submitted' | undefined {
  const clickLabels = [...submitSteps, ...preflightSteps]
    .filter((step) => String(step?.type || '').trim().toLowerCase() === 'click')
    .map((step) => String(step?.target?.label || step?.target?.value || step?.value || '').trim())
    .filter(Boolean);
  const triggerLabel = clickLabels[clickLabels.length - 1] || inferLastDirectLinkTriggerLabel({
    processCode: '',
    processName: '',
    runtime: { preflight: { steps: preflightSteps } },
  }) || '';
  return inferDirectLinkCompletionKindFromText(triggerLabel);
}

function inferDirectLinkCompletionKindFromCapture(
  preflightSteps: PageStepDefinition[],
): 'draft' | 'submitted' | undefined {
  const captureTriggerLabels = preflightSteps
    .filter((step) => String(step?.type || '').trim().toLowerCase() === 'evaluate')
    .filter((step) => String((step as Record<string, any>)?.builtin || '').trim() === 'capture_form_submit')
    .map((step) => String((step as Record<string, any>)?.options?.trigger?.text || '').trim())
    .filter(Boolean);
  for (let index = captureTriggerLabels.length - 1; index >= 0; index -= 1) {
    const kind = inferDirectLinkCompletionKindFromText(captureTriggerLabels[index]);
    if (kind) {
      return kind;
    }
  }
  return undefined;
}

function inferDirectLinkCompletionKindFromText(value: string): 'draft' | 'submitted' | undefined {
  const normalized = String(value || '').trim();
  if (!normalized) {
    return undefined;
  }
  if (/(保存待发|草稿|待发|暂存|保存)/u.test(normalized)) {
    return 'draft';
  }
  if (/(提交|发送|送审|发起|确认)/u.test(normalized)) {
    return 'submitted';
  }
  return undefined;
}

function normalizeBrowserProvider(value: unknown): 'playwright' | 'stub' | undefined {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'playwright' || normalized === 'stub') {
    return normalized;
  }
  return undefined;
}

function normalizeSnapshotMode(value: unknown): 'structured-text' | undefined {
  return String(value || '').trim().toLowerCase() === 'structured-text'
    ? 'structured-text'
    : undefined;
}

function normalizeSuccessMode(value: unknown): 'submissionId' | 'http2xx' | undefined {
  const normalized = String(value || '').trim();
  if (normalized === 'submissionId' || normalized === 'http2xx') {
    return normalized;
  }
  return undefined;
}

function normalizeCompletionKind(value: unknown): 'draft' | 'submitted' | undefined {
  const normalized = String(value || '').trim();
  if (normalized === 'draft' || normalized === 'submitted') {
    return normalized;
  }
  return undefined;
}

function normalizeProcessRuntimeManifest(input: unknown): ProcessRuntimeManifest | null {
  const raw = asRecord(input);
  const capabilities = asRecord(raw.capabilities);
  const definition = parsePageFlowDefinitions(raw.definition ? [raw.definition] : [])[0];
  const endpoints = normalizeProcessRuntimeEndpoints(raw.endpoints);
  const manifest = buildProcessRuntimeManifest({
    submitPaths: capabilities.submit,
    queryStatusPaths: capabilities.queryStatus,
    definition,
    endpoints,
  });

  const hasDefinition = Boolean(manifest.definition);
  const hasEndpoints = Array.isArray(manifest.endpoints) && manifest.endpoints.length > 0;
  const hasCapabilities = manifest.capabilities.submit.length > 0 || manifest.capabilities.queryStatus.length > 0;
  if (!hasDefinition && !hasEndpoints && !hasCapabilities) {
    return null;
  }

  return manifest;
}

function buildLegacyProcessRuntimeManifest(uiHints: Record<string, unknown>): ProcessRuntimeManifest | null {
  const executionModes = asRecord(uiHints.executionModes);
  const definition = parsePageFlowDefinitions(uiHints.pageFlowDefinition ? [uiHints.pageFlowDefinition] : [])[0];
  const endpoints = normalizeProcessRuntimeEndpoints(uiHints.endpoints);
  const manifest = buildProcessRuntimeManifest({
    submitPaths: normalizeLegacyRuntimePaths(executionModes.submit),
    queryStatusPaths: normalizeLegacyRuntimePaths(executionModes.queryStatus),
    definition,
    endpoints,
  });

  const hasDefinition = Boolean(manifest.definition);
  const hasEndpoints = Array.isArray(manifest.endpoints) && manifest.endpoints.length > 0;
  const hasCapabilities = manifest.capabilities.submit.length > 0 || manifest.capabilities.queryStatus.length > 0;
  if (!hasDefinition && !hasEndpoints && !hasCapabilities) {
    return null;
  }

  return manifest;
}

function normalizeProcessRuntimePaths(value: unknown): DeliveryPath[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const ordered = new Set<DeliveryPath>();
  for (const item of value) {
    if (isDeliveryPath(item)) {
      ordered.add(item);
    }
  }

  return [...ordered];
}

function normalizeLegacyRuntimePaths(value: unknown): DeliveryPath[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const ordered = new Set<DeliveryPath>();
  for (const item of value) {
    const normalized = String(item || '').trim().toLowerCase();
    if (normalized === API_DELIVERY_PATH) {
      ordered.add(API_DELIVERY_PATH);
    } else if (normalized === URL_DELIVERY_PATH) {
      ordered.add(URL_DELIVERY_PATH);
    } else if (normalized === 'rpa' || normalized === VISION_DELIVERY_PATH) {
      ordered.add(VISION_DELIVERY_PATH);
    }
  }

  return [...ordered];
}

function normalizeProcessRuntimeEndpoints(value: unknown): ProcessRuntimeEndpointSummary[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.reduce<ProcessRuntimeEndpointSummary[]>((acc, item) => {
    const raw = asRecord(item);
    const path = String(raw.path || '').trim();
    const method = String(raw.method || '').trim().toUpperCase();
    const category = String(raw.category || '').trim();
    if (!path || !method || !category) {
      return acc;
    }

    acc.push({ path, method, category });
    return acc;
  }, []);
}

function toLegacyExecutionModes(paths: DeliveryPath[] | undefined): string[] {
  if (!Array.isArray(paths)) {
    return [];
  }

  const ordered = new Set<string>();
  for (const path of paths) {
    if (path === API_DELIVERY_PATH) {
      ordered.add(API_DELIVERY_PATH);
    } else if (path === URL_DELIVERY_PATH) {
      ordered.add(URL_DELIVERY_PATH);
    } else if (path === VISION_DELIVERY_PATH) {
      ordered.add('rpa');
    }
  }

  return [...ordered];
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  return value as Record<string, unknown>;
}

function isPageFlowDefinition(value: unknown): value is PageFlowDefinition {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const flow = value as Record<string, unknown>;
  return typeof flow.processCode === 'string' && typeof flow.processName === 'string';
}
