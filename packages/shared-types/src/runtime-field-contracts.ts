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
  | 'ocr_visual'
  | 'business_query'
  | 'system_state'
  | 'none';

export interface RuntimeFieldOptionBinding {
  label?: string | null;
  value?: string | null;
  requestValue?: string | null;
  requestPath?: string | null;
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
  valueTransform?: NetworkPayloadValueTransform | null;
  optionValueMap?: Record<string, any>;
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
  ) {
    return null;
  }

  return {
    fieldKey: normalized.fieldKey,
    label: normalized.label || null,
    inputMode,
    requestPatches,
    valueTransform: normalized.probeStrategy === 'date_input' || normalized.controlFamily === 'date'
      ? 'toString'
      : null,
    optionValueMap: buildNetworkOptionValueMap(normalized.options),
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
    options: Array.isArray(record.options)
      ? record.options.map((option) => {
        const next = asRecord(option);
        return {
          label: String(next.label || '').trim() || null,
          value: String(next.value || '').trim() || null,
          requestValue: String(next.requestValue || '').trim() || null,
          requestPath: String(next.requestPath || '').trim() || null,
        };
      })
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
      label: String(record.label || '').trim() || undefined,
      selector: String(record.selector || '').trim() || undefined,
      id: String(record.id || '').trim() || undefined,
      name: String(record.name || '').trim() || undefined,
      placeholder: String(record.placeholder || '').trim() || undefined,
      requestFieldName: String(record.requestFieldName || '').trim() || undefined,
      requestPatches: Array.isArray(record.requestPatches) ? record.requestPatches : undefined,
      requestedValue: String(record.requestedValue || '').trim() || undefined,
      readbackValue: String(record.readbackValue || '').trim() || undefined,
      readbackPath: String(record.readbackPath || '').trim() || undefined,
      readbackVerified: typeof record.readbackVerified === 'boolean' ? record.readbackVerified : undefined,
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
      label: String(target.label || '').trim() || undefined,
      selector: String(target.selector || '').trim() || undefined,
      id: String(target.id || '').trim() || undefined,
      name: String(target.name || '').trim() || undefined,
      placeholder: String(target.placeholder || '').trim() || undefined,
      requestFieldName: String(target.requestFieldName || target.name || '').trim() || undefined,
      requestedValue: String(record.requestedValue || target.requestedValue || '').trim() || undefined,
      readbackValue: String(record.readbackValue || target.readbackValue || '').trim() || undefined,
      readbackPath: String(record.readbackPath || target.readbackPath || '').trim() || undefined,
      readbackVerified: typeof record.readbackVerified === 'boolean'
        ? record.readbackVerified
        : typeof target.readbackVerified === 'boolean' ? target.readbackVerified : undefined,
      options: Array.isArray(record.options)
        ? record.options.map((option) => {
          const next = asRecord(option);
          return {
            label: String(next.label || '').trim() || null,
            value: String(next.value || '').trim() || null,
            requestValue: String(next.requestValue || '').trim() || null,
            requestPath: String(next.requestPath || '').trim() || null,
          };
        })
        : undefined,
      source: 'resolved_field_mappings',
      interactionProtocol: normalizeRuntimeFieldInteractionProtocol(target.interactionProtocol || record.interactionProtocol),
      readbackProtocol: normalizeRuntimeFieldReadbackProtocol(target.readbackProtocol || record.readbackProtocol),
    }, evidence);
  }

  const attachmentFieldMap = asRecord(preflightValues.attachmentFieldMap);
  for (const [fieldKey, requestFieldName] of Object.entries(attachmentFieldMap)) {
    register(fieldKey, {
      requestFieldName: String(requestFieldName || '').trim() || undefined,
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
      filled: true,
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
      label: String(outcome.actualFieldLabel || outcome.label || outcome.fieldLabel || '').trim() || undefined,
      selector: String(outcome.actualFieldSelector || outcome.selector || outcome.fieldSelector || '').trim() || undefined,
      id: String(outcome.actualFieldId || outcome.fieldId || '').trim() || undefined,
      name: String(outcome.actualFieldName || outcome.fieldName || '').trim() || undefined,
      requestFieldName: requestFieldName || undefined,
      filled: state === 'filled'
        || state === 'choice_selected'
        || state === 'upload_attached'
        || state === 'system_derived'
        || state === 'readonly',
      requestedValue: String(outcome.requestedValue || '').trim() || undefined,
      readbackValue: String(outcome.readbackValue || '').trim() || undefined,
      readbackPath: String(outcome.readbackPath || '').trim() || undefined,
      readbackVerified: typeof outcome.readbackVerified === 'boolean' ? outcome.readbackVerified : undefined,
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

  return [...contractByFieldKey.values()]
    .map((contract) => normalizeRuntimeFieldContract(contract))
    .filter((contract): contract is RuntimeFieldContract => Boolean(contract));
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
    'ocr_visual',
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
