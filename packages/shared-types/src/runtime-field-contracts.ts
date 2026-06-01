export type RuntimeFieldContractEvidence =
  | 'dom_binding'
  | 'request_binding'
  | 'readback_verified'
  | 'format_verified'
  | 'option_binding'
  | 'upload_binding'
  | 'system_derived'
  | 'readonly';

export type RuntimeFieldContractSource =
  | 'runtime_field_contracts'
  | 'resolved_field_bindings'
  | 'resolved_field_mappings'
  | 'attachment_field_map'
  | 'filled_fields'
  | 'field_outcomes'
  | 'request_capture';

export type RuntimeFieldInteractionProtocol =
  | 'direct_input'
  | 'date_with_format'
  | 'picker_dialog'
  | 'choice_group'
  | 'table_cell'
  | 'file_attachment'
  | 'readonly'
  | 'system_derived'
  | 'unknown';

export type RuntimeFieldReadbackProtocol =
  | 'structured_value'
  | 'structured_choice'
  | 'structured_toggle'
  | 'hidden_value'
  | 'business_query'
  | 'system_state'
  | 'none';

export interface RuntimeFieldOptionBinding {
  label?: string | null;
  value?: string | null;
  requestValue?: string | null;
  requestScope?: 'body' | 'query' | 'headers' | null;
  requestPath?: string | null;
  selectedValue?: string | null;
  unselectedValue?: string | null;
  verified?: boolean | null;
  evidence?: RuntimeFieldContractEvidence[];
}

export interface RuntimeFieldWriteContract {
  mode?: 'dom' | 'request_patch' | 'upload' | 'system_derived' | 'readonly' | 'unknown';
  target?: {
    selector?: string | null;
    id?: string | null;
    name?: string | null;
    requestFieldName?: string | null;
  } | null;
  interactionProtocol?: RuntimeFieldInteractionProtocol;
  requestPatches?: Array<Record<string, any>>;
  interactionDiagnostics?: Record<string, any> | null;
  valueSource?: 'declared_input' | 'system_value' | 'unknown';
  verified?: boolean | null;
  verifiedBy?: 'dom_binding' | 'request_binding' | 'runtime_outcome' | 'unknown' | null;
}

export interface RuntimeFieldReadbackContract {
  mode?: 'dom_value' | 'structured_value' | 'structured_choice' | 'hidden_value' | 'uploaded_listing' | 'business_query' | 'system_state' | 'none' | 'unknown';
  target?: {
    selector?: string | null;
    id?: string | null;
    name?: string | null;
    readbackPath?: string | null;
  } | null;
  readbackProtocol?: RuntimeFieldReadbackProtocol;
  verifyStrategy?: RuntimeFieldContract['verifyStrategy'];
  interactionDiagnostics?: Record<string, any> | null;
  verified?: boolean | null;
  verifiedBy?: 'dom_readback' | 'business_query' | 'runtime_outcome' | 'system_state' | 'unknown' | null;
}

export interface RuntimeFieldContract {
  fieldKey: string;
  canonicalFieldKey?: string | null;
  aliases?: string[];
  label?: string | null;
  selector?: string | null;
  id?: string | null;
  name?: string | null;
  placeholder?: string | null;
  stage?: 'launch' | 'approval' | 'post_submit' | 'runtime_feedback' | 'unknown';
  controlFamily?: 'text' | 'textarea' | 'number' | 'date' | 'select' | 'radio' | 'checkbox' | 'file' | 'picker' | 'table_cell' | 'readonly' | 'system_derived' | 'unknown';
  probeStrategy?: 'direct_input' | 'choice_click' | 'upload_attach' | 'picker_select' | 'date_input' | 'date_pick' | 'read_only' | 'system_derived' | 'subtable_row';
  verifyStrategy?: 'dom_readback' | 'hidden_value' | 'request_binding' | 'uploaded_listing' | 'business_query' | 'choice_state' | 'system_state';
  interactionProtocol?: RuntimeFieldInteractionProtocol;
  readbackProtocol?: RuntimeFieldReadbackProtocol;
  truthLevel?: 'none' | 'located' | 'written' | 'readback_verified' | 'request_verified' | 'business_verified';
  scopeSignature?: string | null;
  requestFieldName?: string | null;
  requestPatches?: Array<Record<string, any>>;
  writeContract?: RuntimeFieldWriteContract | null;
  readbackContract?: RuntimeFieldReadbackContract | null;
  options?: RuntimeFieldOptionBinding[];
  evidence: RuntimeFieldContractEvidence[];
  source: RuntimeFieldContractSource;
  filled?: boolean | null;
  requestedValue?: string | null;
  readbackValue?: string | null;
  readbackPath?: string | null;
  readbackVerified?: boolean | null;
  verificationStatus?: 'located' | 'written' | 'request_verified' | 'readback_verified' | 'business_verified' | 'submit_bound' | 'system_resolved' | null;
}

export function normalizeRuntimeFieldIdentity(value: unknown): string | null {
  const raw = String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) {
    return null;
  }

  const normalized = raw
    .replace(/[：:]+$/g, '')
    .replace(/\s*[\(（][^()（）]{1,80}[\)）]\s*$/g, '')
    .replace(/\s*[\[【][^\[\]【】]{1,80}[\]】]\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[：:]+$/g, '')
    .trim();

  return normalized || raw;
}

export function expandRuntimeFieldIdentityAliases(value: unknown): string[] {
  const raw = String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
  const normalized = normalizeRuntimeFieldIdentity(raw);
  return Array.from(new Set([
    raw,
    normalized || '',
  ].filter(Boolean)));
}

export function runtimeFieldIdentitiesMatch(left: unknown, right: unknown): boolean {
  const leftAliases = expandRuntimeFieldIdentityAliases(left);
  const rightAliases = expandRuntimeFieldIdentityAliases(right);
  return leftAliases.some((leftAlias) =>
    rightAliases.some((rightAlias) =>
      leftAlias === rightAlias
      || fieldIdentityContainsStablePrefix(leftAlias, rightAlias)
      || fieldIdentityContainsStablePrefix(rightAlias, leftAlias)));
}

function normalizeRuntimeFieldVerificationStatus(
  value: unknown,
  evidence: RuntimeFieldContractEvidence[] = [],
): RuntimeFieldContract['verificationStatus'] {
  const normalized = String(value || '').trim();
  if (['located', 'written', 'request_verified', 'readback_verified', 'business_verified', 'submit_bound', 'system_resolved'].includes(normalized)) {
    return normalized as NonNullable<RuntimeFieldContract['verificationStatus']>;
  }
  if (evidence.includes('readback_verified')) {
    return 'readback_verified';
  }
  if (evidence.includes('request_binding')) {
    return 'submit_bound';
  }
  if (evidence.includes('system_derived') || evidence.includes('readonly')) {
    return 'system_resolved';
  }
  if (evidence.length > 0) {
    return 'located';
  }
  return undefined;
}

function fieldIdentityContainsStablePrefix(longer: string, shorter: string) {
  if (shorter.length < 2 || longer.length <= shorter.length) {
    return false;
  }
  if (!longer.startsWith(shorter)) {
    return false;
  }
  const next = longer.slice(shorter.length).trimStart().charAt(0);
  return !next || '（([{【:：-—_ '.includes(next);
}

export interface RuntimeControlVerificationSummary {
  verifiedChoiceFieldKeys: string[];
  verifiedUploadFieldKeys: string[];
  verifiedDomFieldKeys: string[];
  tableLikeFieldKeys: string[];
  tableRowOperations: Array<'add' | 'copy' | 'delete' | 'delete_all' | 'import'>;
  branchObservationFieldKeys: string[];
  pickerFieldKeys: string[];
  verifiedPickerFieldKeys: string[];
  businessRecordIds: string[];
  blockingPostActionSignals: string[];
}

export type NetworkPayloadPatchScope = 'body' | 'query' | 'headers';

export type NetworkPayloadValueTransform =
  | 'identity'
  | 'toString'
  | 'toNumber'
  | 'toBoolean'
  | 'toUpperCase'
  | 'toLowerCase'
  | 'json'
  | 'joinComma'
  | 'joinChineseComma';

export interface NetworkPayloadPatch {
  scope?: NetworkPayloadPatchScope;
  path: string;
  source?: string | null;
  transform?: NetworkPayloadValueTransform;
  valueMap?: Record<string, any>;
}

export interface NetworkFieldExecutionContract {
  fieldKey: string;
  label?: string | null;
  inputMode: 'network_patch' | 'upload_network' | 'system_derived' | 'readonly' | 'browser_fallback';
  requestPatches: NetworkPayloadPatch[];
  interactionDiagnostics?: Record<string, any> | null;
  valueTransform?: NetworkPayloadValueTransform | null;
  optionValueMap?: Record<string, any>;
  optionBindings?: RuntimeFieldOptionBinding[];
  dependencyPaths?: string[];
  readbackPath?: string | null;
  verificationStatus: 'runtime_verified' | 'needs_probe' | 'blocked';
  evidence: RuntimeFieldContractEvidence[];
  interactionProtocol?: RuntimeFieldInteractionProtocol;
  readbackProtocol?: RuntimeFieldReadbackProtocol;
  verifiedAt?: string | null;
}

export interface NetworkSubmitExecutionContract {
  completionKind: 'draft' | 'submitted' | 'unknown';
  url: string;
  method?: string;
  bodyMode?: 'json' | 'form' | 'multipart' | string;
  payloadTemplate?: {
    body?: any;
    query?: Record<string, any>;
    headers?: Record<string, any>;
  };
  successSignal?: Record<string, any>;
  recordIdPath?: string | null;
}

export interface NetworkQueryStatusExecutionContract {
  url: string;
  method?: string;
  payloadTemplate?: {
    body?: any;
    query?: Record<string, any>;
    headers?: Record<string, any>;
  };
  recordIdParamPath?: string | null;
  existsPath?: string | null;
  statusPath?: string | null;
  fieldReadbackPaths?: Record<string, string>;
}

export interface FlowNetworkExecutionContract {
  processCode: string;
  processName?: string | null;
  entryUrl?: string | null;
  accessMode: 'url_network_contract';
  fields: NetworkFieldExecutionContract[];
  submit: NetworkSubmitExecutionContract;
  queryStatus?: NetworkQueryStatusExecutionContract | null;
  runtimeVerified: boolean;
  verifiedAt?: string | null;
}

export function applyNetworkFieldContractsToPayload(input: {
  payloadTemplate?: {
    body?: any;
    query?: Record<string, any>;
    headers?: Record<string, any>;
  } | null;
  fieldContracts: NetworkFieldExecutionContract[];
  values: Record<string, any>;
}) {
  const nextPayload = deepCloneRecord(input.payloadTemplate || {});
  if (!nextPayload.body || typeof nextPayload.body !== 'object') {
    nextPayload.body = nextPayload.body ?? {};
  }
  if (!nextPayload.query || typeof nextPayload.query !== 'object') {
    nextPayload.query = {};
  }
  if (!nextPayload.headers || typeof nextPayload.headers !== 'object') {
    nextPayload.headers = {};
  }

  for (const contract of input.fieldContracts) {
    if (contract.inputMode === 'system_derived' || contract.inputMode === 'readonly') {
      continue;
    }
    if (contract.verificationStatus !== 'runtime_verified') {
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(input.values, contract.fieldKey)) {
      continue;
    }
    const rawValue = input.values[contract.fieldKey];
    if (applyNetworkOptionBindings(nextPayload, contract, rawValue)) {
      continue;
    }
    const mappedValue = resolveNetworkPatchValue(rawValue, contract.optionValueMap);
    const patches = Array.isArray(contract.requestPatches) ? contract.requestPatches : [];
    for (const patch of patches) {
      applyNetworkPayloadPatch(nextPayload, {
        ...patch,
        source: patch.source || contract.fieldKey,
        transform: patch.transform || contract.valueTransform || 'identity',
      }, mappedValue);
    }
  }

  return nextPayload;
}

export function applyNetworkPayloadPatch(
  payload: {
    body?: any;
    query?: Record<string, any>;
    headers?: Record<string, any>;
  },
  patch: NetworkPayloadPatch,
  value: any,
) {
  const scope = patch.scope || 'body';
  const path = String(patch.path || '').trim();
  if (!path) {
    return payload;
  }
  const transformed = transformNetworkPayloadValue(value, patch.transform || 'identity');
  if (scope === 'query') {
    payload.query = asMutableRecord(payload.query);
    setValueByPath(payload.query, path, transformed);
    return payload;
  }
  if (scope === 'headers') {
    payload.headers = asMutableRecord(payload.headers);
    setValueByPath(payload.headers, path, transformed);
    return payload;
  }
  payload.body = payload.body && typeof payload.body === 'object'
    ? payload.body
    : {};
  setValueByPath(payload.body, path, transformed);
  return payload;
}

export function transformNetworkPayloadValue(value: any, transform: NetworkPayloadValueTransform = 'identity') {
  switch (transform) {
    case 'toString':
      return value === null || value === undefined ? '' : String(value);
    case 'toNumber': {
      const numberValue = Number(value);
      return Number.isFinite(numberValue) ? numberValue : value;
    }
    case 'toBoolean':
      if (typeof value === 'boolean') return value;
      if (typeof value === 'number') return value !== 0;
      return ['true', '1', 'yes', '是'].includes(String(value || '').trim().toLowerCase());
    case 'toUpperCase':
      return String(value ?? '').toUpperCase();
    case 'toLowerCase':
      return String(value ?? '').toLowerCase();
    case 'json':
      return typeof value === 'string' ? value : JSON.stringify(value);
    case 'joinComma':
      return Array.isArray(value) ? value.join(',') : value;
    case 'joinChineseComma':
      return Array.isArray(value) ? value.join('、') : value;
    case 'identity':
    default:
      return value;
  }
}

export function buildNetworkFieldExecutionContractsFromRuntimeContracts(
  runtimeContracts: RuntimeFieldContract[],
  input?: {
    verifiedAt?: string | null;
  },
): NetworkFieldExecutionContract[] {
  return runtimeContracts
    .map((contract) => normalizeRuntimeFieldContract(contract))
    .filter((contract): contract is RuntimeFieldContract => Boolean(contract))
    .map((contract) => buildNetworkFieldExecutionContract(contract, input))
    .filter((contract): contract is NetworkFieldExecutionContract => Boolean(contract));
}

export function buildNetworkFieldExecutionContract(
  contract: RuntimeFieldContract,
  input?: {
    verifiedAt?: string | null;
  },
): NetworkFieldExecutionContract | null {
  const normalized = normalizeRuntimeFieldContract(contract);
  if (!normalized) {
    return null;
  }
  const evidence = Array.isArray(normalized.evidence) ? normalized.evidence : [];
  const systemDerived = evidence.includes('system_derived') || normalized.controlFamily === 'system_derived';
  const readonly = evidence.includes('readonly') || normalized.controlFamily === 'readonly';
  const strongEvidence = normalized.readbackVerified === true
    || normalized.verificationStatus === 'readback_verified'
    || normalized.verificationStatus === 'business_verified'
    || normalized.truthLevel === 'readback_verified'
    || normalized.truthLevel === 'business_verified'
    || evidence.includes('readback_verified')
    || systemDerived
    || readonly;
  if (!strongEvidence) {
    return null;
  }

  const requestPatches = Array.isArray(normalized.requestPatches)
    ? normalized.requestPatches
        .map((patch) => normalizeNetworkPayloadPatch(patch))
        .filter((patch): patch is NetworkPayloadPatch => Boolean(patch))
    : [];
  const optionBindings = Array.isArray(normalized.options)
    ? normalized.options
        .map((option) => normalizeRuntimeFieldOptionBinding(option))
        .filter((option): option is RuntimeFieldOptionBinding => Boolean(option?.requestPath))
    : [];
  if (requestPatches.length === 0 && normalized.requestFieldName) {
    requestPatches.push({
      scope: 'body',
      path: normalized.requestFieldName,
      source: normalized.fieldKey,
      transform: 'identity',
    });
  }

  const inputMode: NetworkFieldExecutionContract['inputMode'] = systemDerived
    ? 'system_derived'
    : readonly
      ? 'readonly'
      : evidence.includes('upload_binding') || normalized.controlFamily === 'file'
        ? 'upload_network'
        : 'network_patch';

  if (
    inputMode !== 'system_derived'
    && inputMode !== 'readonly'
    && requestPatches.length === 0
    && optionBindings.length === 0
  ) {
    return null;
  }

  return {
    fieldKey: normalized.fieldKey,
    label: normalized.label || null,
    inputMode,
    requestPatches,
    interactionDiagnostics: normalized.writeContract?.interactionDiagnostics
      || normalized.readbackContract?.interactionDiagnostics
      || null,
    valueTransform: normalized.probeStrategy === 'date_input' || normalized.controlFamily === 'date'
      ? 'toString'
      : null,
    optionValueMap: buildNetworkOptionValueMap(normalized.options),
    optionBindings: optionBindings.length > 0 ? optionBindings : undefined,
    dependencyPaths: [],
    readbackPath: normalized.readbackPath || null,
    verificationStatus: 'runtime_verified',
    evidence,
    interactionProtocol: normalized.interactionProtocol || inferRuntimeFieldInteractionProtocol(normalized),
    readbackProtocol: normalized.readbackProtocol || inferRuntimeFieldReadbackProtocol(normalized),
    verifiedAt: input?.verifiedAt || null,
  };
}

export function normalizeRuntimeFieldContract(value: unknown): RuntimeFieldContract | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, any>;
  const fieldKey = String(record.fieldKey || '').trim();
  if (!fieldKey) {
    return null;
  }

  const evidence = Array.isArray(record.evidence)
    ? record.evidence.filter((item) =>
      item === 'dom_binding'
      || item === 'request_binding'
      || item === 'readback_verified'
      || item === 'format_verified'
      || item === 'option_binding'
      || item === 'upload_binding'
      || item === 'system_derived'
      || item === 'readonly')
    : [];

  return {
    fieldKey,
    canonicalFieldKey: String(record.canonicalFieldKey || record.fieldKey || '').trim() || undefined,
    aliases: Array.isArray(record.aliases)
      ? Array.from(new Set(record.aliases.map((item) => String(item || '').trim()).filter(Boolean)))
      : undefined,
    label: String(record.label || '').trim() || undefined,
    selector: String(record.selector || '').trim() || undefined,
    id: String(record.id || '').trim() || undefined,
    name: String(record.name || '').trim() || undefined,
    placeholder: String(record.placeholder || '').trim() || undefined,
    stage: ['launch', 'approval', 'post_submit', 'runtime_feedback', 'unknown'].includes(String(record.stage || '').trim())
      ? String(record.stage).trim() as RuntimeFieldContract['stage']
      : undefined,
    controlFamily: [
      'text',
      'textarea',
      'number',
      'date',
      'select',
      'radio',
      'checkbox',
      'file',
      'picker',
      'table_cell',
      'readonly',
      'system_derived',
      'unknown',
    ].includes(String(record.controlFamily || '').trim())
      ? String(record.controlFamily).trim() as RuntimeFieldContract['controlFamily']
      : undefined,
    probeStrategy: [
      'direct_input',
      'choice_click',
      'upload_attach',
      'picker_select',
      'date_input',
      'date_pick',
      'read_only',
      'system_derived',
      'subtable_row',
    ].includes(String(record.probeStrategy || '').trim())
      ? String(record.probeStrategy).trim() as RuntimeFieldContract['probeStrategy']
      : undefined,
    verifyStrategy: [
      'dom_readback',
      'hidden_value',
      'request_binding',
      'uploaded_listing',
      'business_query',
      'choice_state',
      'system_state',
    ].includes(String(record.verifyStrategy || '').trim())
      ? String(record.verifyStrategy).trim() as RuntimeFieldContract['verifyStrategy']
      : undefined,
    interactionProtocol: normalizeRuntimeFieldInteractionProtocol(record.interactionProtocol)
      || inferRuntimeFieldInteractionProtocol({
        ...record,
        evidence,
      } as RuntimeFieldContract),
    readbackProtocol: normalizeRuntimeFieldReadbackProtocol(record.readbackProtocol)
      || inferRuntimeFieldReadbackProtocol({
        ...record,
        evidence,
      } as RuntimeFieldContract),
    truthLevel: [
      'none',
      'located',
      'written',
      'readback_verified',
      'request_verified',
      'business_verified',
    ].includes(String(record.truthLevel || '').trim())
      ? String(record.truthLevel).trim() as RuntimeFieldContract['truthLevel']
      : undefined,
    scopeSignature: String(record.scopeSignature || '').trim() || undefined,
    requestFieldName: String(record.requestFieldName || '').trim() || undefined,
    requestPatches: Array.isArray(record.requestPatches) ? record.requestPatches : undefined,
    writeContract: normalizeRuntimeFieldWriteContract(record.writeContract, record),
    readbackContract: normalizeRuntimeFieldReadbackContract(record.readbackContract, record, evidence),
    options: Array.isArray(record.options)
      ? record.options
          .map((option) => normalizeRuntimeFieldOptionBinding(option))
          .filter((option): option is RuntimeFieldOptionBinding => Boolean(option))
      : undefined,
    evidence: dedupeEvidence(evidence),
    source: record.source === 'resolved_field_bindings'
      || record.source === 'resolved_field_mappings'
      || record.source === 'attachment_field_map'
      || record.source === 'filled_fields'
      || record.source === 'field_outcomes'
      || record.source === 'request_capture'
      ? record.source
      : 'runtime_field_contracts',
    filled: typeof record.filled === 'boolean' ? record.filled : undefined,
    requestedValue: String(record.requestedValue || '').trim() || undefined,
    readbackValue: String(record.readbackValue || '').trim() || undefined,
    readbackPath: String(record.readbackPath || '').trim() || undefined,
    readbackVerified: typeof record.readbackVerified === 'boolean' ? record.readbackVerified : undefined,
    verificationStatus: normalizeRuntimeFieldVerificationStatus(record.verificationStatus, evidence),
  } satisfies RuntimeFieldContract;
}

function normalizeRuntimeFieldOptionBinding(value: unknown): RuntimeFieldOptionBinding | null {
  const record = asRecord(value);
  if (Object.keys(record).length === 0) {
    return null;
  }
  const requestPath = String(record.requestPath || '').trim();
  const explicitRequestScope = ['body', 'query', 'headers'].includes(String(record.requestScope || '').trim())
    ? String(record.requestScope).trim() as 'body' | 'query' | 'headers'
    : null;
  const evidence = Array.isArray(record.evidence)
    ? record.evidence.filter((item) =>
      item === 'dom_binding'
      || item === 'request_binding'
      || item === 'readback_verified'
      || item === 'format_verified'
      || item === 'option_binding'
      || item === 'upload_binding'
      || item === 'system_derived'
      || item === 'readonly')
    : [];
  const normalized: RuntimeFieldOptionBinding = {
    label: String(record.label || '').trim() || null,
    value: String(record.value || '').trim() || null,
    requestValue: String(record.requestValue || record.selectedValue || '').trim() || null,
    requestScope: explicitRequestScope || (requestPath ? 'body' : null),
    requestPath: requestPath || null,
    selectedValue: String(record.selectedValue || record.requestValue || '').trim() || null,
    unselectedValue: record.unselectedValue === undefined || record.unselectedValue === null
      ? null
      : String(record.unselectedValue).trim(),
    verified: typeof record.verified === 'boolean' ? record.verified : undefined,
    evidence: dedupeEvidence(evidence),
  };
  return normalized.label
    || normalized.value
    || normalized.requestValue
    || normalized.requestPath
    ? normalized
    : null;
}

export function canonicalizeRuntimeFieldContracts(
  runtimeContracts: RuntimeFieldContract[],
) {
  const grouped = new Map<string, RuntimeFieldContract[]>();

  for (const value of runtimeContracts) {
    const contract = normalizeRuntimeFieldContract(value);
    if (!contract) {
      continue;
    }
    const canonicalFieldKey = resolveCanonicalRuntimeFieldContractKey(contract);
    const existing = grouped.get(canonicalFieldKey) || [];
    existing.push(contract);
    grouped.set(canonicalFieldKey, existing);
  }

  return [...grouped.entries()]
    .map(([canonicalFieldKey, contracts]) =>
      mergeCanonicalRuntimeFieldContracts(canonicalFieldKey, contracts))
    .filter((contract): contract is RuntimeFieldContract => Boolean(contract));
}

export function buildCanonicalRuntimeFieldContractIdentityIndex(
  runtimeContracts: RuntimeFieldContract[],
) {
  const index = new Map<string, RuntimeFieldContract[]>();
  for (const contract of canonicalizeRuntimeFieldContracts(runtimeContracts)) {
    for (const identity of getRuntimeFieldContractSemanticIdentities(contract)) {
      const existing = index.get(identity) || [];
      existing.push(contract);
      index.set(identity, existing);
    }
  }
  return index;
}

export function getRuntimeFieldContractSemanticIdentities(
  contract: RuntimeFieldContract | null | undefined,
) {
  if (!contract) {
    return [];
  }
  return dedupeStrings([
    contract.canonicalFieldKey,
    contract.fieldKey,
    ...(Array.isArray(contract.aliases)
      ? contract.aliases.filter((value) => isSemanticRuntimeFieldIdentityCandidate(value))
      : []),
    contract.label,
  ].flatMap((value) => expandRuntimeFieldIdentityAliases(value)));
}

function isSemanticRuntimeFieldIdentityCandidate(value: unknown) {
  const normalized = String(value || '').trim();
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
  if (/^field[_-]?\d+([_-](inner|txt|id|name))?$/i.test(normalized)) {
    return false;
  }
  return true;
}

function resolveCanonicalRuntimeFieldContractKey(
  contract: RuntimeFieldContract,
) {
  const preferred = [
    contract.canonicalFieldKey,
    contract.fieldKey,
    contract.label,
    ...(Array.isArray(contract.aliases) ? contract.aliases : []),
  ]
    .flatMap((value) => expandRuntimeFieldIdentityAliases(value))
    .find(Boolean);
  return preferred || String(contract.fieldKey || '').trim();
}

function mergeCanonicalRuntimeFieldContracts(
  canonicalFieldKey: string,
  contracts: RuntimeFieldContract[],
) {
  const normalizedContracts = contracts
    .map((contract) => normalizeRuntimeFieldContract(contract))
    .filter((contract): contract is RuntimeFieldContract => Boolean(contract));
  if (normalizedContracts.length === 0) {
    return null;
  }

  const primary = selectPreferredRuntimeFieldContract(normalizedContracts);
  const merged: RuntimeFieldContract = {
    ...primary,
    fieldKey: canonicalFieldKey,
    canonicalFieldKey,
    aliases: mergeRuntimeFieldContractAliases(
      ...normalizedContracts.flatMap((contract) => [
        contract.aliases,
        [contract.fieldKey, contract.label, contract.selector, contract.id, contract.name, contract.requestFieldName, contract.placeholder],
      ]),
    ),
    evidence: dedupeEvidence(normalizedContracts.flatMap((contract) => contract.evidence || [])),
    requestPatches: mergeRuntimeFieldRequestPatches(normalizedContracts),
    writeContract: mergeRuntimeFieldWriteContracts(normalizedContracts),
    readbackContract: mergeRuntimeFieldReadbackContracts(normalizedContracts),
    options: mergeRuntimeFieldOptions(normalizedContracts),
    filled: normalizedContracts.some((contract) => contract.filled === true)
      ? true
      : normalizedContracts.some((contract) => contract.filled === false)
        ? false
        : undefined,
    readbackVerified: normalizedContracts.some((contract) => contract.readbackVerified === true)
      ? true
      : normalizedContracts.some((contract) => contract.readbackVerified === false)
        ? false
        : undefined,
    requestedValue: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.requestedValue)),
    readbackValue: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.readbackValue)),
    readbackPath: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.readbackPath)),
    verificationStatus: mergeRuntimeFieldVerificationStatus(normalizedContracts),
    truthLevel: mergeRuntimeFieldTruthLevel(normalizedContracts),
    source: primary.source,
    label: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.label)),
    selector: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.selector)),
    id: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.id)),
    name: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.name)),
    placeholder: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.placeholder)),
    stage: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.stage)) as RuntimeFieldContract['stage'] | undefined,
    controlFamily: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.controlFamily)) as RuntimeFieldContract['controlFamily'] | undefined,
    probeStrategy: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.probeStrategy)) as RuntimeFieldContract['probeStrategy'] | undefined,
    verifyStrategy: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.verifyStrategy)) as RuntimeFieldContract['verifyStrategy'] | undefined,
    interactionProtocol: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.interactionProtocol)) as RuntimeFieldInteractionProtocol | undefined,
    readbackProtocol: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.readbackProtocol)) as RuntimeFieldReadbackProtocol | undefined,
    scopeSignature: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.scopeSignature)),
    requestFieldName: firstNonEmptyRuntimeFieldValue(normalizedContracts.map((contract) => contract.requestFieldName)),
  };

  return normalizeRuntimeFieldContract(merged);
}

function normalizeRuntimeFieldWriteContract(
  value: unknown,
  record: Record<string, any>,
): RuntimeFieldWriteContract | undefined {
  const explicit = asRecord(value);
  const requestPatches = Array.isArray(explicit.requestPatches)
    ? explicit.requestPatches
    : Array.isArray(record.requestPatches) ? record.requestPatches : undefined;
  const requestFieldName = String(
    explicit.target && typeof explicit.target === 'object'
      ? asRecord(explicit.target).requestFieldName || ''
      : '',
  ).trim() || String(record.requestFieldName || '').trim() || undefined;
  const selector = String(
    explicit.target && typeof explicit.target === 'object'
      ? asRecord(explicit.target).selector || ''
      : '',
  ).trim() || String(record.selector || '').trim() || undefined;
  const id = String(
    explicit.target && typeof explicit.target === 'object'
      ? asRecord(explicit.target).id || ''
      : '',
  ).trim() || String(record.id || '').trim() || undefined;
  const name = String(
    explicit.target && typeof explicit.target === 'object'
      ? asRecord(explicit.target).name || ''
      : '',
  ).trim() || String(record.name || '').trim() || undefined;
  const interactionProtocol = normalizeRuntimeFieldInteractionProtocol(explicit.interactionProtocol)
    || normalizeRuntimeFieldInteractionProtocol(record.interactionProtocol)
    || inferRuntimeFieldInteractionProtocol(record as RuntimeFieldContract);
  const mode = String(explicit.mode || '').trim()
    || inferRuntimeFieldWriteMode({
      requestPatches,
      requestFieldName,
      interactionProtocol,
      controlFamily: String(record.controlFamily || '').trim(),
      evidence: Array.isArray(record.evidence) ? record.evidence : [],
    });
  const verified = typeof explicit.verified === 'boolean'
    ? explicit.verified
    : inferRuntimeFieldWriteVerified(record);

  if (
    !mode
    && !selector
    && !id
    && !name
    && !requestFieldName
    && !Array.isArray(requestPatches)
  ) {
    return undefined;
  }

  return {
    mode: normalizeRuntimeFieldWriteMode(mode),
    target: {
      selector: selector || null,
      id: id || null,
      name: name || null,
      requestFieldName: requestFieldName || null,
    },
    interactionProtocol,
    requestPatches: Array.isArray(requestPatches) ? requestPatches : undefined,
    interactionDiagnostics: explicit.interactionDiagnostics && typeof explicit.interactionDiagnostics === 'object'
      ? explicit.interactionDiagnostics as Record<string, any>
      : undefined,
    valueSource: normalizeRuntimeFieldWriteValueSource(String(explicit.valueSource || '').trim() || 'declared_input'),
    verified,
    verifiedBy: normalizeRuntimeFieldWriteVerifiedBy(String(explicit.verifiedBy || '').trim())
      || inferRuntimeFieldWriteVerifiedBy(record, verified),
  };
}

function normalizeRuntimeFieldReadbackContract(
  value: unknown,
  record: Record<string, any>,
  evidence: RuntimeFieldContractEvidence[],
): RuntimeFieldReadbackContract | undefined {
  const explicit = asRecord(value);
  const selector = String(
    explicit.target && typeof explicit.target === 'object'
      ? asRecord(explicit.target).selector || ''
      : '',
  ).trim() || String(record.selector || '').trim() || undefined;
  const id = String(
    explicit.target && typeof explicit.target === 'object'
      ? asRecord(explicit.target).id || ''
      : '',
  ).trim() || String(record.id || '').trim() || undefined;
  const name = String(
    explicit.target && typeof explicit.target === 'object'
      ? asRecord(explicit.target).name || ''
      : '',
  ).trim() || String(record.name || '').trim() || undefined;
  const readbackPath = String(
    explicit.target && typeof explicit.target === 'object'
      ? asRecord(explicit.target).readbackPath || ''
      : '',
  ).trim() || String(record.readbackPath || '').trim() || undefined;
  const readbackProtocol = normalizeRuntimeFieldReadbackProtocol(explicit.readbackProtocol)
    || normalizeRuntimeFieldReadbackProtocol(record.readbackProtocol)
    || inferRuntimeFieldReadbackProtocol({
      ...record,
      evidence,
    } as RuntimeFieldContract);
  const verifyStrategy = [
    'dom_readback',
    'hidden_value',
    'request_binding',
    'uploaded_listing',
    'business_query',
    'choice_state',
    'system_state',
  ].includes(String(explicit.verifyStrategy || '').trim())
    ? String(explicit.verifyStrategy).trim() as RuntimeFieldContract['verifyStrategy']
    : [
      'dom_readback',
      'hidden_value',
      'request_binding',
      'uploaded_listing',
      'business_query',
      'choice_state',
      'system_state',
    ].includes(String(record.verifyStrategy || '').trim())
      ? String(record.verifyStrategy).trim() as RuntimeFieldContract['verifyStrategy']
      : undefined;
  const mode = String(explicit.mode || '').trim()
    || inferRuntimeFieldReadbackMode({
      readbackProtocol,
      verifyStrategy,
      readbackPath,
      evidence,
    });
  const verified = typeof explicit.verified === 'boolean'
    ? explicit.verified
    : typeof record.readbackVerified === 'boolean'
      ? record.readbackVerified
      : undefined;

  if (!mode && !selector && !id && !name && !readbackPath && !readbackProtocol) {
    return undefined;
  }

  return {
    mode: normalizeRuntimeFieldReadbackMode(mode),
    target: {
      selector: selector || null,
      id: id || null,
      name: name || null,
      readbackPath: readbackPath || null,
    },
    readbackProtocol,
    verifyStrategy,
    interactionDiagnostics: explicit.interactionDiagnostics && typeof explicit.interactionDiagnostics === 'object'
      ? explicit.interactionDiagnostics as Record<string, any>
      : undefined,
    verified,
    verifiedBy: normalizeRuntimeFieldReadbackVerifiedBy(String(explicit.verifiedBy || '').trim())
      || inferRuntimeFieldReadbackVerifiedBy(record, verified, verifyStrategy),
  };
}

function selectPreferredRuntimeFieldContract(
  contracts: RuntimeFieldContract[],
) {
  return [...contracts].sort((left, right) =>
    scoreRuntimeFieldContract(right) - scoreRuntimeFieldContract(left))[0];
}

function scoreRuntimeFieldContract(contract: RuntimeFieldContract) {
  let score = 0;
  if (contract.readbackVerified === true) score += 100;
  if (contract.verificationStatus === 'business_verified') score += 90;
  else if (contract.verificationStatus === 'readback_verified') score += 80;
  else if (contract.verificationStatus === 'request_verified') score += 60;
  else if (contract.verificationStatus === 'located') score += 30;
  if (contract.truthLevel === 'business_verified') score += 70;
  else if (contract.truthLevel === 'readback_verified') score += 60;
  else if (contract.truthLevel === 'written') score += 30;
  if (Array.isArray(contract.requestPatches) && contract.requestPatches.length > 0) score += 15;
  if (Array.isArray(contract.options) && contract.options.length > 0) score += 10;
  if (contract.selector) score += 8;
  if (contract.requestFieldName) score += 8;
  if (contract.label) score += 4;
  if (contract.fieldKey === contract.canonicalFieldKey) score += 2;
  return score;
}

function mergeRuntimeFieldContractAliases(...sources: Array<unknown>) {
  return dedupeStrings(
    sources.flatMap((source) =>
      Array.isArray(source)
        ? source.flatMap((value) => expandRuntimeFieldIdentityAliases(value))
        : expandRuntimeFieldIdentityAliases(source)),
  );
}

function mergeRuntimeFieldRequestPatches(contracts: RuntimeFieldContract[]) {
  const merged = contracts.flatMap((contract) =>
    Array.isArray(contract.requestPatches) ? contract.requestPatches : []);
  const seen = new Set<string>();
  return merged.filter((patch) => {
    const normalized = normalizeNetworkPayloadPatch(patch);
    if (!normalized) {
      return false;
    }
    const key = [
      normalized.scope || 'body',
      normalized.path,
      normalized.source || '',
      normalized.transform || 'identity',
    ].join('::');
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function mergeRuntimeFieldOptions(contracts: RuntimeFieldContract[]) {
  const merged = contracts.flatMap((contract) =>
    Array.isArray(contract.options) ? contract.options : []);
  const seen = new Set<string>();
  const next: RuntimeFieldOptionBinding[] = [];
  for (const option of merged) {
    const key = [
      String(option?.label || '').trim(),
      String(option?.value || '').trim(),
      String(option?.requestValue || '').trim(),
      String(option?.requestPath || '').trim(),
    ].join('::');
    if (!key.replace(/:/g, '')) {
      continue;
    }
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    next.push({
      label: String(option?.label || '').trim() || null,
      value: String(option?.value || '').trim() || null,
      requestValue: String(option?.requestValue || '').trim() || null,
      requestPath: String(option?.requestPath || '').trim() || null,
      selectedValue: String(option?.selectedValue || option?.requestValue || '').trim() || null,
      unselectedValue: option?.unselectedValue === undefined || option?.unselectedValue === null
        ? null
        : String(option.unselectedValue).trim(),
      verified: typeof option?.verified === 'boolean' ? option.verified : undefined,
      evidence: Array.isArray(option?.evidence) ? dedupeEvidence(option.evidence) : undefined,
    });
  }
  return next.length > 0 ? next : undefined;
}

function mergeRuntimeFieldWriteContracts(contracts: RuntimeFieldContract[]) {
  const writeContracts = contracts
    .map((contract) => contract.writeContract)
    .filter((contract): contract is RuntimeFieldWriteContract => Boolean(contract));
  if (writeContracts.length === 0) {
    return undefined;
  }
  return {
    mode: firstNonEmptyRuntimeFieldValue(writeContracts.map((contract) => contract.mode)) as RuntimeFieldWriteContract['mode'] | undefined,
    target: {
      selector: firstNonEmptyRuntimeFieldValue(writeContracts.map((contract) => contract.target?.selector)) || null,
      id: firstNonEmptyRuntimeFieldValue(writeContracts.map((contract) => contract.target?.id)) || null,
      name: firstNonEmptyRuntimeFieldValue(writeContracts.map((contract) => contract.target?.name)) || null,
      requestFieldName: firstNonEmptyRuntimeFieldValue(writeContracts.map((contract) => contract.target?.requestFieldName)) || null,
    },
    interactionProtocol: firstNonEmptyRuntimeFieldValue(writeContracts.map((contract) => contract.interactionProtocol)) as RuntimeFieldInteractionProtocol | undefined,
    requestPatches: mergeRuntimeFieldRequestPatches(contracts),
    interactionDiagnostics: writeContracts.find((contract) =>
      Boolean(contract.interactionDiagnostics && Object.keys(contract.interactionDiagnostics).length > 0)
    )?.interactionDiagnostics,
    valueSource: firstNonEmptyRuntimeFieldValue(writeContracts.map((contract) => contract.valueSource)) as RuntimeFieldWriteContract['valueSource'] | undefined,
    verified: writeContracts.some((contract) => contract.verified === true)
      ? true
      : writeContracts.some((contract) => contract.verified === false)
        ? false
        : undefined,
    verifiedBy: firstNonEmptyRuntimeFieldValue(writeContracts.map((contract) => contract.verifiedBy)) as RuntimeFieldWriteContract['verifiedBy'] | undefined,
  } satisfies RuntimeFieldWriteContract;
}

function mergeRuntimeFieldReadbackContracts(contracts: RuntimeFieldContract[]) {
  const readbackContracts = contracts
    .map((contract) => contract.readbackContract)
    .filter((contract): contract is RuntimeFieldReadbackContract => Boolean(contract));
  if (readbackContracts.length === 0) {
    return undefined;
  }
  return {
    mode: firstNonEmptyRuntimeFieldValue(readbackContracts.map((contract) => contract.mode)) as RuntimeFieldReadbackContract['mode'] | undefined,
    target: {
      selector: firstNonEmptyRuntimeFieldValue(readbackContracts.map((contract) => contract.target?.selector)) || null,
      id: firstNonEmptyRuntimeFieldValue(readbackContracts.map((contract) => contract.target?.id)) || null,
      name: firstNonEmptyRuntimeFieldValue(readbackContracts.map((contract) => contract.target?.name)) || null,
      readbackPath: firstNonEmptyRuntimeFieldValue(readbackContracts.map((contract) => contract.target?.readbackPath)) || null,
    },
    readbackProtocol: firstNonEmptyRuntimeFieldValue(readbackContracts.map((contract) => contract.readbackProtocol)) as RuntimeFieldReadbackProtocol | undefined,
    verifyStrategy: firstNonEmptyRuntimeFieldValue(readbackContracts.map((contract) => contract.verifyStrategy)) as RuntimeFieldContract['verifyStrategy'] | undefined,
    interactionDiagnostics: readbackContracts.find((contract) =>
      Boolean(contract.interactionDiagnostics && Object.keys(contract.interactionDiagnostics).length > 0)
    )?.interactionDiagnostics,
    verified: readbackContracts.some((contract) => contract.verified === true)
      ? true
      : readbackContracts.some((contract) => contract.verified === false)
        ? false
        : undefined,
    verifiedBy: firstNonEmptyRuntimeFieldValue(readbackContracts.map((contract) => contract.verifiedBy)) as RuntimeFieldReadbackContract['verifiedBy'] | undefined,
  } satisfies RuntimeFieldReadbackContract;
}

function mergeRuntimeFieldVerificationStatus(
  contracts: RuntimeFieldContract[],
) {
  const ordered: Array<NonNullable<RuntimeFieldContract['verificationStatus']>> = [
    'business_verified',
    'readback_verified',
    'request_verified',
    'written',
    'submit_bound',
    'system_resolved',
    'located',
  ];
  return ordered.find((status) =>
    contracts.some((contract) => contract.verificationStatus === status));
}

function mergeRuntimeFieldTruthLevel(
  contracts: RuntimeFieldContract[],
) {
  const ordered: Array<NonNullable<RuntimeFieldContract['truthLevel']>> = [
    'business_verified',
    'readback_verified',
    'request_verified',
    'written',
    'located',
    'none',
  ];
  return ordered.find((status) =>
    contracts.some((contract) => contract.truthLevel === status));
}

function firstNonEmptyRuntimeFieldValue<T>(
  values: Array<T | null | undefined>,
) {
  return values.find((value) => {
    if (value === null || value === undefined) {
      return false;
    }
    if (typeof value === 'string') {
      return value.trim().length > 0;
    }
    return true;
  });
}

function normalizeRuntimeFieldWriteMode(value: string) {
  return ['dom', 'request_patch', 'upload', 'system_derived', 'readonly', 'unknown'].includes(value)
    ? value as RuntimeFieldWriteContract['mode']
    : undefined;
}

function normalizeRuntimeFieldReadbackMode(value: string) {
  return ['dom_value', 'structured_value', 'structured_choice', 'hidden_value', 'uploaded_listing', 'business_query', 'system_state', 'none', 'unknown'].includes(value)
    ? value as RuntimeFieldReadbackContract['mode']
    : undefined;
}

function normalizeRuntimeFieldWriteValueSource(value: string) {
  return ['declared_input', 'system_value', 'unknown'].includes(value)
    ? value as RuntimeFieldWriteContract['valueSource']
    : undefined;
}

function normalizeRuntimeFieldWriteVerifiedBy(value: string) {
  return ['dom_binding', 'request_binding', 'runtime_outcome', 'unknown'].includes(value)
    ? value as RuntimeFieldWriteContract['verifiedBy']
    : undefined;
}

function normalizeRuntimeFieldReadbackVerifiedBy(value: string) {
  return ['dom_readback', 'business_query', 'runtime_outcome', 'system_state', 'unknown'].includes(value)
    ? value as RuntimeFieldReadbackContract['verifiedBy']
    : undefined;
}

function inferRuntimeFieldWriteMode(input: {
  requestPatches?: Array<Record<string, any>>;
  requestFieldName?: string;
  interactionProtocol?: RuntimeFieldInteractionProtocol;
  controlFamily?: string;
  evidence: RuntimeFieldContractEvidence[];
}) {
  if (input.evidence.includes('system_derived')) return 'system_derived';
  if (input.evidence.includes('readonly')) return 'readonly';
  if (input.evidence.includes('upload_binding') || input.interactionProtocol === 'file_attachment') return 'upload';
  if ((Array.isArray(input.requestPatches) && input.requestPatches.length > 0) || input.requestFieldName) return 'request_patch';
  if (input.interactionProtocol || input.controlFamily) return 'dom';
  return 'unknown';
}

function inferRuntimeFieldReadbackMode(input: {
  readbackProtocol?: RuntimeFieldReadbackProtocol;
  verifyStrategy?: RuntimeFieldContract['verifyStrategy'];
  readbackPath?: string;
  evidence: RuntimeFieldContractEvidence[];
}) {
  if (input.verifyStrategy === 'system_state' || input.evidence.includes('system_derived') || input.evidence.includes('readonly')) return 'system_state';
  if (input.verifyStrategy === 'business_query') return 'business_query';
  if (input.verifyStrategy === 'uploaded_listing') return 'uploaded_listing';
  if (input.verifyStrategy === 'hidden_value' || input.readbackProtocol === 'hidden_value') return 'hidden_value';
  if (input.readbackProtocol === 'structured_choice') return 'structured_choice';
  if (input.readbackProtocol === 'structured_value') return 'structured_value';
  if (input.readbackPath) return 'dom_value';
  return 'unknown';
}

function inferRuntimeFieldWriteVerified(record: Record<string, any>) {
  const evidence = Array.isArray(record.evidence) ? record.evidence : [];
  return Boolean(
    record.filled === true
    || evidence.includes('request_binding')
    || evidence.includes('upload_binding')
    || evidence.includes('system_derived')
    || evidence.includes('readonly'),
  );
}

function inferRuntimeFieldWriteVerifiedBy(
  record: Record<string, any>,
  verified: boolean | null | undefined,
) {
  if (verified !== true) {
    return 'unknown';
  }
  const evidence = Array.isArray(record.evidence) ? record.evidence : [];
  if (evidence.includes('request_binding')) return 'request_binding';
  if (record.filled === true) return 'runtime_outcome';
  if (evidence.includes('dom_binding')) return 'dom_binding';
  return 'unknown';
}

function inferRuntimeFieldReadbackVerifiedBy(
  record: Record<string, any>,
  verified: boolean | null | undefined,
  verifyStrategy: RuntimeFieldContract['verifyStrategy'] | undefined,
) {
  if (verified !== true) {
    return 'unknown';
  }
  if (verifyStrategy === 'business_query') return 'business_query';
  if (verifyStrategy === 'system_state') return 'system_state';
  if (typeof record.readbackVerified === 'boolean') return 'runtime_outcome';
  return 'dom_readback';
}

export function buildRuntimeFieldContractsFromPreflight(preflightValues: Record<string, any>): RuntimeFieldContract[] {
  const contractByFieldKey = new Map<string, RuntimeFieldContract>();

  const register = (
    fieldKey: string,
    patch: Partial<RuntimeFieldContract>,
    evidence: RuntimeFieldContractEvidence[],
  ) => {
    const normalizedFieldKey = String(fieldKey || '').trim();
    if (!normalizedFieldKey) {
      return;
    }
    const current = contractByFieldKey.get(normalizedFieldKey) || {
      fieldKey: normalizedFieldKey,
      evidence: [],
      source: 'runtime_field_contracts' as const,
    };
    const next: RuntimeFieldContract = {
      ...current,
      fieldKey: normalizedFieldKey,
      evidence: dedupeEvidence([
        ...(current.evidence || []),
        ...evidence,
      ]),
    };
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) {
        (next as Record<string, any>)[key] = value;
      }
    }
    next.fieldKey = normalizedFieldKey;
    next.canonicalFieldKey = String(next.canonicalFieldKey || normalizedFieldKey).trim() || normalizedFieldKey;
    next.aliases = mergeRuntimeFieldContractAliases(
      current.aliases,
      next.aliases,
      normalizedFieldKey,
      next.label,
      next.selector,
      next.id,
      next.name,
      next.requestFieldName,
      next.placeholder,
    );
    next.evidence = dedupeEvidence(next.evidence || []);
    contractByFieldKey.set(normalizedFieldKey, next);
  };

  const resolvedBindings = Array.isArray(preflightValues.resolvedFieldBindings)
    ? preflightValues.resolvedFieldBindings
    : [];
  for (const binding of resolvedBindings) {
    const record = asRecord(binding);
    const fieldKey = String(record.fieldKey || record.key || '').trim();
    const evidence: RuntimeFieldContractEvidence[] = [];
    if (record.selector || record.id || record.name || record.placeholder) {
      evidence.push('dom_binding');
    }
    if (record.requestFieldName || (Array.isArray(record.requestPatches) && record.requestPatches.length > 0)) {
      evidence.push('request_binding');
    }
    if (record.type === 'file') {
      evidence.push('upload_binding');
    }
    if (Array.isArray(record.options) && record.options.length > 0) {
      evidence.push('option_binding');
    }
    if (record.formatVerified === true) {
      evidence.push('format_verified');
    }
    if (record.readbackVerified === true) {
      evidence.push('readback_verified');
    }
    register(fieldKey, {
      canonicalFieldKey: fieldKey || undefined,
      label: String(record.label || '').trim() || undefined,
      selector: String(record.selector || '').trim() || undefined,
      id: String(record.id || '').trim() || undefined,
      name: String(record.name || '').trim() || undefined,
      placeholder: String(record.placeholder || '').trim() || undefined,
      requestFieldName: String(record.requestFieldName || '').trim() || undefined,
      requestPatches: Array.isArray(record.requestPatches) ? record.requestPatches : undefined,
      writeContract: Object.keys(asRecord(record.writeContract)).length > 0
        ? asRecord(record.writeContract) as RuntimeFieldWriteContract
        : undefined,
      readbackContract: Object.keys(asRecord(record.readbackContract)).length > 0
        ? asRecord(record.readbackContract) as RuntimeFieldReadbackContract
        : undefined,
      requestedValue: String(record.requestedValue || '').trim() || undefined,
      readbackValue: String(record.readbackValue || '').trim() || undefined,
      readbackPath: String(record.readbackPath || '').trim() || undefined,
      readbackVerified: typeof record.readbackVerified === 'boolean' ? record.readbackVerified : undefined,
      aliases: [
        String(record.key || '').trim(),
        String(record.fieldKey || '').trim(),
        String(record.label || '').trim(),
        String(record.selector || '').trim(),
        String(record.id || '').trim(),
        String(record.name || '').trim(),
        String(record.requestFieldName || '').trim(),
      ].filter(Boolean),
      source: 'resolved_field_bindings',
      interactionProtocol: normalizeRuntimeFieldInteractionProtocol(record.interactionProtocol),
      readbackProtocol: normalizeRuntimeFieldReadbackProtocol(record.readbackProtocol),
    }, evidence);
  }

  const resolvedMappings = Array.isArray(preflightValues.resolvedFieldMappings)
    ? preflightValues.resolvedFieldMappings
    : [];
  for (const mapping of resolvedMappings) {
    const record = asRecord(mapping);
    const target = asRecord(record.target);
    const fieldKey = String(record.fieldKey || '').trim();
    const evidence: RuntimeFieldContractEvidence[] = [];
    if (target.selector || target.id || target.name || target.placeholder || target.label) {
      evidence.push('dom_binding');
    }
    if (target.requestFieldName || target.name) {
      evidence.push('request_binding');
    }
    if (Array.isArray(record.options) && record.options.length > 0) {
      evidence.push('option_binding');
    }
    if (record.readbackVerified === true || target.readbackVerified === true) {
      evidence.push('readback_verified');
    }
    register(fieldKey, {
      canonicalFieldKey: fieldKey || undefined,
      label: String(target.label || '').trim() || undefined,
      selector: String(target.selector || '').trim() || undefined,
      id: String(target.id || '').trim() || undefined,
      name: String(target.name || '').trim() || undefined,
      placeholder: String(target.placeholder || '').trim() || undefined,
      requestFieldName: String(target.requestFieldName || target.name || '').trim() || undefined,
      writeContract: Object.keys(asRecord(record.writeContract || target.writeContract)).length > 0
        ? asRecord(record.writeContract || target.writeContract) as RuntimeFieldWriteContract
        : undefined,
      readbackContract: Object.keys(asRecord(record.readbackContract || target.readbackContract)).length > 0
        ? asRecord(record.readbackContract || target.readbackContract) as RuntimeFieldReadbackContract
        : undefined,
      requestedValue: String(record.requestedValue || target.requestedValue || '').trim() || undefined,
      readbackValue: String(record.readbackValue || target.readbackValue || '').trim() || undefined,
      readbackPath: String(record.readbackPath || target.readbackPath || '').trim() || undefined,
      readbackVerified: typeof record.readbackVerified === 'boolean'
        ? record.readbackVerified
        : typeof target.readbackVerified === 'boolean' ? target.readbackVerified : undefined,
      options: Array.isArray(record.options)
        ? record.options
            .map((option) => normalizeRuntimeFieldOptionBinding(option))
            .filter((option): option is RuntimeFieldOptionBinding => Boolean(option))
        : undefined,
      aliases: [
        fieldKey,
        String(target.label || '').trim(),
        String(target.selector || '').trim(),
        String(target.id || '').trim(),
        String(target.name || '').trim(),
        String(target.requestFieldName || target.name || '').trim(),
      ].filter(Boolean),
      source: 'resolved_field_mappings',
      interactionProtocol: normalizeRuntimeFieldInteractionProtocol(target.interactionProtocol || record.interactionProtocol),
      readbackProtocol: normalizeRuntimeFieldReadbackProtocol(target.readbackProtocol || record.readbackProtocol),
    }, evidence);
  }

  const attachmentFieldMap = asRecord(preflightValues.attachmentFieldMap);
  for (const [fieldKey, requestFieldName] of Object.entries(attachmentFieldMap)) {
    register(fieldKey, {
      canonicalFieldKey: fieldKey,
      requestFieldName: String(requestFieldName || '').trim() || undefined,
      aliases: [
        fieldKey,
        String(requestFieldName || '').trim(),
      ].filter(Boolean),
      source: 'attachment_field_map',
      interactionProtocol: 'file_attachment',
      readbackProtocol: 'structured_value',
    }, ['request_binding', 'upload_binding']);
  }

  const filledFields = asRecord(preflightValues.filledFields);
  for (const [fieldKey, filled] of Object.entries(filledFields)) {
    if (filled !== true) {
      continue;
    }
    register(fieldKey, {
      canonicalFieldKey: fieldKey,
      filled: true,
      aliases: [fieldKey],
      source: 'filled_fields',
      interactionProtocol: 'direct_input',
      readbackProtocol: 'structured_value',
    }, ['dom_binding']);
  }

  const fieldOutcomes = asRecord(preflightValues.fieldOutcomes);
  for (const [fieldKey, rawOutcome] of Object.entries(fieldOutcomes)) {
    const outcome = asRecord(rawOutcome);
    const state = String(outcome.state || '').trim();
    if (!state) {
      continue;
    }
    const canonicalFieldKey = String(
      outcome.requestFieldKey
      || outcome.requestFieldLabel
      || fieldKey
      || '',
    ).trim();
    const requestFieldName = String(
      outcome.requestFieldName
      || outcome.actualFieldName
      || outcome.fieldName
      || '',
    ).trim();
    const evidence: RuntimeFieldContractEvidence[] = [];
    if (state === 'filled') {
      evidence.push('dom_binding');
    } else if (state === 'choice_selected') {
      evidence.push('dom_binding', 'option_binding');
    } else if (state === 'upload_attached') {
      evidence.push('dom_binding', 'upload_binding');
    } else if (state === 'system_derived') {
      evidence.push('system_derived');
    } else if (state === 'readonly') {
      evidence.push('readonly');
    }
    if (requestFieldName) {
      evidence.push('request_binding');
    }
    if (outcome.readbackVerified === true) {
      evidence.push('readback_verified');
    }
    register(fieldKey, {
      canonicalFieldKey: canonicalFieldKey || undefined,
      label: String(outcome.actualFieldLabel || outcome.label || outcome.fieldLabel || '').trim() || undefined,
      selector: String(outcome.actualFieldSelector || outcome.selector || outcome.fieldSelector || '').trim() || undefined,
      id: String(outcome.actualFieldId || outcome.fieldId || '').trim() || undefined,
      name: String(outcome.actualFieldName || outcome.fieldName || '').trim() || undefined,
      requestFieldName: requestFieldName || undefined,
      writeContract: outcome.writeContract,
      readbackContract: outcome.readbackContract,
      filled: state === 'filled'
        || state === 'choice_selected'
        || state === 'upload_attached'
        || state === 'system_derived'
        || state === 'readonly',
      requestedValue: String(outcome.requestedValue || '').trim() || undefined,
      readbackValue: String(outcome.readbackValue || '').trim() || undefined,
      readbackPath: String(outcome.readbackPath || '').trim() || undefined,
      readbackVerified: typeof outcome.readbackVerified === 'boolean' ? outcome.readbackVerified : undefined,
      aliases: [
        fieldKey,
        String(outcome.requestFieldKey || '').trim(),
        String(outcome.requestFieldLabel || '').trim(),
        String(outcome.requestFieldSelector || '').trim(),
        String(outcome.actualFieldKey || '').trim(),
        String(outcome.actualFieldLabel || '').trim(),
        String(outcome.actualFieldSelector || '').trim(),
        String(outcome.actualFieldId || '').trim(),
        String(outcome.actualFieldName || '').trim(),
        String(outcome.fieldKey || '').trim(),
        String(outcome.fieldLabel || outcome.label || '').trim(),
        String(outcome.fieldName || '').trim(),
        String(outcome.fieldId || '').trim(),
        String(outcome.fieldSelector || outcome.selector || '').trim(),
      ].filter(Boolean),
      source: 'field_outcomes',
      interactionProtocol: normalizeRuntimeFieldInteractionProtocol(outcome.interactionProtocol)
        || inferRuntimeFieldInteractionProtocol({
          fieldKey,
          controlFamily: outcome.controlFamily,
          probeStrategy: outcome.strategyTried,
          verifyStrategy: outcome.verifyStrategy,
          evidence,
          source: 'field_outcomes',
        } as RuntimeFieldContract),
      readbackProtocol: normalizeRuntimeFieldReadbackProtocol(outcome.readbackProtocol)
        || inferRuntimeFieldReadbackProtocol({
          fieldKey,
          controlFamily: outcome.controlFamily,
          verifyStrategy: outcome.verifyStrategy,
          readbackVerified: outcome.readbackVerified,
          evidence,
          source: 'field_outcomes',
        } as RuntimeFieldContract),
    }, evidence);
  }

  return canonicalizeRuntimeFieldContracts(
    [...contractByFieldKey.values()]
      .map((contract) => normalizeRuntimeFieldContract(contract))
      .filter((contract): contract is RuntimeFieldContract => Boolean(contract)),
  );
}

export function extractPreflightValuesFromExecutionPayload(payload: unknown) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }

  const metadata = asRecord((payload as Record<string, any>).metadata);
  const preflight = asRecord(metadata.preflight);
  const extractedValues = asRecord(preflight.extractedValues);
  if (Object.keys(extractedValues).length > 0) {
    return extractedValues;
  }

  const directExtractedValues = asRecord(metadata.extractedValues);
  return Object.keys(directExtractedValues).length > 0 ? directExtractedValues : null;
}

export function buildRuntimeControlVerificationSummary(preflightValues: Record<string, any>): RuntimeControlVerificationSummary {
  const runtimeFieldContracts = buildRuntimeFieldContractsFromPreflight(preflightValues);
  const hasStrongRuntimeEvidence = (contract: RuntimeFieldContract) =>
    contract.readbackVerified === true
    || contract.evidence.includes('readback_verified')
    || contract.truthLevel === 'readback_verified'
    || contract.truthLevel === 'business_verified'
    || contract.evidence.includes('system_derived')
    || contract.evidence.includes('readonly');
  const verifiedChoiceFieldKeys = runtimeFieldContracts
    .filter((contract) => contract.evidence.includes('option_binding') && hasStrongRuntimeEvidence(contract))
    .map((contract) => contract.fieldKey);
  const verifiedUploadFieldKeys = runtimeFieldContracts
    .filter((contract) => contract.evidence.includes('upload_binding') && hasStrongRuntimeEvidence(contract))
    .map((contract) => contract.fieldKey);
  const verifiedDomFieldKeys = runtimeFieldContracts
    .filter((contract) => contract.evidence.includes('dom_binding') && hasStrongRuntimeEvidence(contract))
    .map((contract) => contract.fieldKey);

  const resolvedMappings = Array.isArray(preflightValues.resolvedFieldMappings)
    ? preflightValues.resolvedFieldMappings
    : [];
  const pickerFieldKeys = resolvedMappings
    .map((mapping) => {
      const record = asRecord(mapping);
      const target = asRecord(record.target);
      const fieldKey = String(record.fieldKey || '').trim();
      const hintText = [
        String(target.selector || '').trim(),
        String(target.label || '').trim(),
        String(target.role || '').trim(),
        String(target.componentType || '').trim(),
        String(target.pickerType || '').trim(),
      ].join(' ');
      if (!fieldKey) {
        return null;
      }
      return /(picker|dialog|member|association|tree|search|choose|select-person|select-dept)/i.test(hintText)
        ? fieldKey
        : null;
    })
    .filter((fieldKey): fieldKey is string => Boolean(fieldKey));
  const pickerInteractions = Array.isArray(preflightValues.pickerInteractions)
    ? preflightValues.pickerInteractions
    : [];
  const verifiedPickerFieldKeys = pickerInteractions
    .map((item) => {
      const record = asRecord(item);
      return record.selected === true && record.applied === true
        ? String(record.fieldKey || '').trim()
        : '';
    })
    .filter((fieldKey): fieldKey is string => Boolean(fieldKey));
  const tableLikeFieldKeys = resolvedMappings
    .map((mapping) => {
      const record = asRecord(mapping);
      const target = asRecord(record.target);
      const fieldKey = String(record.fieldKey || '').trim();
      const selector = String(target.selector || '').trim();
      const label = String(target.label || '').trim();
      const requestPath = Array.isArray(record.options)
        ? record.options
          .map((option) => String(asRecord(option).requestPath || '').trim())
          .filter(Boolean)
          .join(' ')
        : '';
      const hintText = `${selector} ${label} ${requestPath}`;
      if (!fieldKey) {
        return null;
      }
      return /(^|[\.\[_])(row|rows|table|tbody|tr|td|detail|details|mxz|subtable)([\.\]_\d]|$)/i.test(hintText)
        ? fieldKey
        : null;
    })
    .filter((fieldKey): fieldKey is string => Boolean(fieldKey));

  const rawBody = String(preflightValues.submitRawBody || preflightValues.rawBody || '').trim();
  const branchObservations = Array.isArray(preflightValues.branchObservations)
    ? preflightValues.branchObservations
    : [];
  const branchObservationFieldKeys = branchObservations
    .map((item) => {
      const record = asRecord(item);
      const changed = record.beforeVisible !== record.afterVisible
        || record.beforeDisabled !== record.afterDisabled
        || record.beforeReadonly !== record.afterReadonly;
      if (!changed) {
        return null;
      }
      return String(record.fieldKey || record.targetLabel || record.targetSelector || '').trim() || null;
    })
    .filter((value): value is string => Boolean(value));
  const tableRowOperations: RuntimeControlVerificationSummary['tableRowOperations'] = [];
  const registerOperation = (value: RuntimeControlVerificationSummary['tableRowOperations'][number]) => {
    if (!tableRowOperations.includes(value)) {
      tableRowOperations.push(value);
    }
  };
  if (/(addRow|newRow|insertRow)/i.test(rawBody)) registerOperation('add');
  if (/(copyRow|duplicateRow)/i.test(rawBody)) registerOperation('copy');
  if (/(deleteAll|removeAll|clearAll)/i.test(rawBody)) registerOperation('delete_all');
  if (/(deleteRow|removeRow)/i.test(rawBody)) registerOperation('delete');
  if (/(importRow|importData|batchImport)/i.test(rawBody)) registerOperation('import');
  const businessRecordIds = dedupeStrings([
    String(preflightValues.submissionId || '').trim(),
    String(preflightValues.businessSubmissionId || '').trim(),
    String(preflightValues.draftId || '').trim(),
    String(preflightValues.businessRecordId || '').trim(),
  ]);
  const blockingPostActionSignals = dedupeStrings([
    ...collectBlockingPostActionSignals(preflightValues.postActionSignals),
    ...collectBlockingPostActionSignals(preflightValues.postSubmitSignals),
  ]);

  return {
    verifiedChoiceFieldKeys: dedupeStrings(verifiedChoiceFieldKeys),
    verifiedUploadFieldKeys: dedupeStrings(verifiedUploadFieldKeys),
    verifiedDomFieldKeys: dedupeStrings(verifiedDomFieldKeys),
    tableLikeFieldKeys: dedupeStrings(tableLikeFieldKeys),
    tableRowOperations,
    branchObservationFieldKeys: dedupeStrings(branchObservationFieldKeys),
    pickerFieldKeys: dedupeStrings(pickerFieldKeys),
    verifiedPickerFieldKeys: dedupeStrings(verifiedPickerFieldKeys),
    businessRecordIds,
    blockingPostActionSignals,
  };
}

function dedupeEvidence(evidence: RuntimeFieldContractEvidence[]) {
  return [...new Set(evidence)];
}

function normalizeRuntimeFieldInteractionProtocol(
  value: unknown,
): RuntimeFieldInteractionProtocol | undefined {
  const normalized = String(value || '').trim();
  if ([
    'direct_input',
    'date_with_format',
    'picker_dialog',
    'choice_group',
    'table_cell',
    'file_attachment',
    'readonly',
    'system_derived',
    'unknown',
  ].includes(normalized)) {
    return normalized as RuntimeFieldInteractionProtocol;
  }
  return undefined;
}

function normalizeRuntimeFieldReadbackProtocol(
  value: unknown,
): RuntimeFieldReadbackProtocol | undefined {
  const normalized = String(value || '').trim();
  if ([
    'structured_value',
    'structured_choice',
    'structured_toggle',
    'hidden_value',
    'business_query',
    'system_state',
    'none',
  ].includes(normalized)) {
    return normalized as RuntimeFieldReadbackProtocol;
  }
  return undefined;
}

function inferRuntimeFieldInteractionProtocol(
  contract: Partial<RuntimeFieldContract> | null | undefined,
): RuntimeFieldInteractionProtocol {
  const evidence = Array.isArray(contract?.evidence)
    ? contract.evidence
    : [];
  const controlFamily = String(contract?.controlFamily || '').trim();
  const probeStrategy = String(contract?.probeStrategy || '').trim();
  if (evidence.includes('system_derived') || controlFamily === 'system_derived') {
    return 'system_derived';
  }
  if (evidence.includes('readonly') || controlFamily === 'readonly') {
    return 'readonly';
  }
  if (evidence.includes('upload_binding') || controlFamily === 'file' || probeStrategy === 'upload_attach') {
    return 'file_attachment';
  }
  if (controlFamily === 'picker' || probeStrategy === 'picker_select') {
    return 'picker_dialog';
  }
  if (controlFamily === 'date' || probeStrategy === 'date_input' || probeStrategy === 'date_pick') {
    return 'date_with_format';
  }
  if (controlFamily === 'select' || controlFamily === 'radio' || controlFamily === 'checkbox' || probeStrategy === 'choice_click') {
    return 'choice_group';
  }
  if (controlFamily === 'table_cell' || probeStrategy === 'subtable_row') {
    return 'table_cell';
  }
  return 'direct_input';
}

function inferRuntimeFieldReadbackProtocol(
  contract: Partial<RuntimeFieldContract> | null | undefined,
): RuntimeFieldReadbackProtocol {
  const evidence = Array.isArray(contract?.evidence)
    ? contract.evidence
    : [];
  const verifyStrategy = String(contract?.verifyStrategy || '').trim();
  const controlFamily = String(contract?.controlFamily || '').trim();
  if (evidence.includes('system_derived') || controlFamily === 'system_derived' || verifyStrategy === 'system_state') {
    return 'system_state';
  }
  if (evidence.includes('readonly') || controlFamily === 'readonly') {
    return 'none';
  }
  if (evidence.includes('upload_binding') || controlFamily === 'file' || verifyStrategy === 'uploaded_listing') {
    return 'structured_value';
  }
  if (controlFamily === 'select' || controlFamily === 'radio' || controlFamily === 'checkbox' || verifyStrategy === 'choice_state') {
    return 'structured_choice';
  }
  if (controlFamily === 'date') {
    return 'structured_value';
  }
  if (verifyStrategy === 'hidden_value') {
    return 'hidden_value';
  }
  if (verifyStrategy === 'business_query') {
    return 'business_query';
  }
  return 'structured_value';
}

function resolveNetworkPatchValue(value: any, valueMap?: Record<string, any>) {
  if (!valueMap || typeof valueMap !== 'object' || Array.isArray(valueMap)) {
    return value;
  }
  const directKey = String(value ?? '');
  if (Object.prototype.hasOwnProperty.call(valueMap, directKey)) {
    return valueMap[directKey];
  }
  return value;
}

function applyNetworkOptionBindings(
  payload: {
    body?: any;
    query?: Record<string, any>;
    headers?: Record<string, any>;
  },
  contract: NetworkFieldExecutionContract,
  rawValue: any,
) {
  const bindings = Array.isArray(contract.optionBindings)
    ? contract.optionBindings.filter((binding) => String(binding?.requestPath || '').trim())
    : [];
  if (bindings.length === 0) {
    return false;
  }

  const requestedValues = normalizeNetworkRequestedOptionValues(rawValue);
  const selectedBindings = bindings.filter((binding) =>
    optionBindingMatchesRequestedValue(binding, requestedValues));
  const selectedPathKeys = new Set(selectedBindings.map((binding) => [
    normalizeRuntimeOptionRequestScope(binding.requestScope),
    String(binding.requestPath || '').trim(),
  ].join(':')));
  let applied = false;

  for (const binding of bindings) {
    const requestPath = String(binding.requestPath || '').trim();
    if (!requestPath) {
      continue;
    }
    const selected = selectedBindings.includes(binding);
    const requestScope = normalizeRuntimeOptionRequestScope(binding.requestScope);
    const pathKey = [requestScope, requestPath].join(':');
    if (!selected && selectedPathKeys.has(pathKey)) {
      continue;
    }
    const hasUnselectedValue = binding.unselectedValue !== undefined
      && binding.unselectedValue !== null;
    if (!selected && !hasUnselectedValue) {
      continue;
    }
    const value = selected
      ? (binding.selectedValue ?? binding.requestValue ?? binding.value ?? binding.label ?? '')
      : binding.unselectedValue;
    applyNetworkPayloadPatch(payload, {
      scope: requestScope,
      path: requestPath,
      source: contract.fieldKey,
      transform: 'identity',
    }, value);
    applied = true;
  }

  return applied;
}

function normalizeRuntimeOptionRequestScope(value: unknown): NetworkPayloadPatchScope {
  const normalized = String(value || '').trim();
  return normalized === 'query' || normalized === 'headers'
    ? normalized
    : 'body';
}

function normalizeNetworkRequestedOptionValues(value: any): string[] {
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
      const record = entry as Record<string, any>;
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
  return Array.from(new Set(values));
}

function optionBindingMatchesRequestedValue(
  binding: RuntimeFieldOptionBinding,
  requestedValues: string[],
) {
  if (requestedValues.length === 0) {
    return false;
  }
  const aliases = [
    binding.label,
    binding.value,
  ]
    .map((value) => normalizeRuntimeOptionComparable(value))
    .filter(Boolean);
  return requestedValues
    .map((value) => normalizeRuntimeOptionComparable(value))
    .filter(Boolean)
    .some((requested) =>
      aliases.some((alias) =>
        alias === requested
        || alias.includes(requested)
        || requested.includes(alias)));
}

function normalizeRuntimeOptionComparable(value: unknown) {
  return String(value ?? '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();
}

function normalizeNetworkPayloadPatch(value: unknown): NetworkPayloadPatch | null {
  const record = asRecord(value);
  const path = String(record.path || '').trim();
  if (!path) {
    return null;
  }
  const rawScope = String(record.scope || 'body').trim();
  const scope: NetworkPayloadPatchScope = rawScope === 'query' || rawScope === 'headers'
    ? rawScope
    : 'body';
  const rawTransform = String(record.transform || 'identity').trim();
  const transform: NetworkPayloadValueTransform = [
    'identity',
    'toString',
    'toNumber',
    'toBoolean',
    'toUpperCase',
    'toLowerCase',
    'json',
    'joinComma',
    'joinChineseComma',
  ].includes(rawTransform)
    ? rawTransform as NetworkPayloadValueTransform
    : 'identity';
  return {
    scope,
    path,
    source: String(record.source || '').trim() || null,
    transform,
    valueMap: record.valueMap && typeof record.valueMap === 'object' && !Array.isArray(record.valueMap)
      ? record.valueMap
      : undefined,
  };
}

function buildNetworkOptionValueMap(options: RuntimeFieldOptionBinding[] | undefined) {
  if (!Array.isArray(options) || options.length === 0) {
    return undefined;
  }
  const valueMap: Record<string, any> = {};
  for (const option of options) {
    const label = String(option?.label || '').trim();
    const value = String(option?.value || '').trim();
    const requestValue = option?.requestValue ?? option?.value ?? option?.label;
    if (label) {
      valueMap[label] = requestValue;
    }
    if (value) {
      valueMap[value] = requestValue;
    }
  }
  return Object.keys(valueMap).length > 0 ? valueMap : undefined;
}

function setValueByPath(target: Record<string, any>, path: string, value: any) {
  const segments = parsePatchPath(path);
  if (segments.length === 0) {
    return;
  }
  assignValueAtPatchSegments(target, segments, value);
}

function assignValueAtPatchSegments(target: any, segments: Array<string | number>, value: any) {
  if (segments.length === 0) {
    return;
  }
  if (!target || typeof target !== 'object') {
    return;
  }

  const [head, ...rest] = segments;
  if (rest.length === 0) {
    if (typeof head === 'number') {
      if (Array.isArray(target)) {
        target[head] = value;
      }
      return;
    }
    target[head] = value;
    return;
  }

  const current = typeof head === 'number'
    ? Array.isArray(target) ? target[head] : undefined
    : target[head];
  const parsedJsonString = typeof current === 'string' && looksLikeJsonObjectString(current)
    ? safeParseJsonObjectString(current)
    : null;
  let nextContainer = parsedJsonString
    || (current && typeof current === 'object' ? current : undefined);

  if (!nextContainer) {
    nextContainer = typeof rest[0] === 'number' ? [] : {};
  }

  if (typeof head === 'number') {
    if (!Array.isArray(target)) {
      return;
    }
    target[head] = nextContainer;
  } else {
    target[head] = nextContainer;
  }

  assignValueAtPatchSegments(nextContainer, rest, value);

  if (parsedJsonString) {
    if (typeof head === 'number') {
      if (Array.isArray(target)) {
        target[head] = JSON.stringify(nextContainer);
      }
    } else {
      target[head] = JSON.stringify(nextContainer);
    }
  }
}

function parsePatchPath(path: string): Array<string | number> {
  const normalized = String(path || '').trim();
  if (!normalized) {
    return [];
  }
  const segments: Array<string | number> = [];
  const matcher = /([^[.\]]+)|\[(\d+|"[^"]*"|'[^']*')\]/g;
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(normalized))) {
    if (match[1]) {
      segments.push(match[1]);
      continue;
    }
    const bracket = String(match[2] || '').trim();
    if (/^\d+$/.test(bracket)) {
      segments.push(Number(bracket));
    } else {
      segments.push(bracket.replace(/^['"]|['"]$/g, ''));
    }
  }
  return segments;
}

function deepCloneRecord(value: any) {
  if (!value || typeof value !== 'object') {
    return {};
  }
  return JSON.parse(JSON.stringify(value));
}

function looksLikeJsonObjectString(value: string) {
  const normalized = String(value || '').trim();
  return (normalized.startsWith('{') && normalized.endsWith('}'))
    || (normalized.startsWith('[') && normalized.endsWith(']'));
}

function safeParseJsonObjectString(value: string) {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function asMutableRecord(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, any>;
}

function dedupeStrings(values: string[]) {
  return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
}

function collectBlockingPostActionSignals(input: unknown) {
  if (!Array.isArray(input)) {
    return [];
  }
  return input
    .map((item) => {
      const record = asRecord(item);
      const blocking = record.blocking === true || record.pending === true || record.required === true;
      const text = String(
        record.actionType
        || record.signal
        || record.label
        || record.message
        || '',
      ).trim();
      return blocking && text ? text : '';
    })
    .filter((value): value is string => Boolean(value));
}

function asRecord(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, any>;
}
