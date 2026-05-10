export type RuntimeFieldContractEvidence =
  | 'dom_binding'
  | 'request_binding'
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

export interface RuntimeFieldOptionBinding {
  label?: string | null;
  value?: string | null;
  requestValue?: string | null;
  requestPath?: string | null;
}

export interface RuntimeFieldContract {
  fieldKey: string;
  label?: string | null;
  selector?: string | null;
  id?: string | null;
  name?: string | null;
  placeholder?: string | null;
  requestFieldName?: string | null;
  requestPatches?: Array<Record<string, any>>;
  options?: RuntimeFieldOptionBinding[];
  evidence: RuntimeFieldContractEvidence[];
  source: RuntimeFieldContractSource;
  filled?: boolean | null;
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
      || item === 'format_verified'
      || item === 'option_binding'
      || item === 'upload_binding'
      || item === 'system_derived'
      || item === 'readonly')
    : [];

  return {
    fieldKey,
    label: String(record.label || '').trim() || undefined,
    selector: String(record.selector || '').trim() || undefined,
    id: String(record.id || '').trim() || undefined,
    name: String(record.name || '').trim() || undefined,
    placeholder: String(record.placeholder || '').trim() || undefined,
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
    contractByFieldKey.set(normalizedFieldKey, {
      ...current,
      ...patch,
      fieldKey: normalizedFieldKey,
      evidence: dedupeEvidence([
        ...(current.evidence || []),
        ...evidence,
      ]),
    });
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
    register(fieldKey, {
      label: String(record.label || '').trim() || undefined,
      selector: String(record.selector || '').trim() || undefined,
      id: String(record.id || '').trim() || undefined,
      name: String(record.name || '').trim() || undefined,
      placeholder: String(record.placeholder || '').trim() || undefined,
      requestFieldName: String(record.requestFieldName || '').trim() || undefined,
      requestPatches: Array.isArray(record.requestPatches) ? record.requestPatches : undefined,
      source: 'resolved_field_bindings',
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
    if (Array.isArray(record.options) && record.options.length > 0) {
      evidence.push('option_binding');
    }
    register(fieldKey, {
      label: String(target.label || '').trim() || undefined,
      selector: String(target.selector || '').trim() || undefined,
      id: String(target.id || '').trim() || undefined,
      name: String(target.name || '').trim() || undefined,
      placeholder: String(target.placeholder || '').trim() || undefined,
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
    }, evidence);
  }

  const attachmentFieldMap = asRecord(preflightValues.attachmentFieldMap);
  for (const [fieldKey, requestFieldName] of Object.entries(attachmentFieldMap)) {
    register(fieldKey, {
      requestFieldName: String(requestFieldName || '').trim() || undefined,
      source: 'attachment_field_map',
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
    }, ['dom_binding']);
  }

  const fieldOutcomes = asRecord(preflightValues.fieldOutcomes);
  for (const [fieldKey, rawOutcome] of Object.entries(fieldOutcomes)) {
    const outcome = asRecord(rawOutcome);
    const state = String(outcome.state || '').trim();
    if (!state) {
      continue;
    }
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
    register(fieldKey, {
      label: String(outcome.label || '').trim() || undefined,
      filled: state === 'filled'
        || state === 'choice_selected'
        || state === 'upload_attached'
        || state === 'system_derived'
        || state === 'readonly',
      source: 'field_outcomes',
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
  const verifiedChoiceFieldKeys = runtimeFieldContracts
    .filter((contract) => contract.evidence.includes('option_binding'))
    .map((contract) => contract.fieldKey);
  const verifiedUploadFieldKeys = runtimeFieldContracts
    .filter((contract) => contract.evidence.includes('upload_binding'))
    .map((contract) => contract.fieldKey);
  const verifiedDomFieldKeys = runtimeFieldContracts
    .filter((contract) => contract.evidence.includes('dom_binding'))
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
