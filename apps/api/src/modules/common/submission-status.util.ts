import {
  RuntimeJudgementEngine,
  inferExternalStatusHeuristically,
  normalizeExternalSubmissionId as normalizeExternalSubmissionIdShared,
} from '@uniflow/compat-engine';

const runtimeJudgementEngine = new RuntimeJudgementEngine();

export const ACTIVE_SUBMISSION_STATUSES = [
  'pending',
  'accepted',
  'confirming',
  'submitted_unconfirmed',
  'draft_unconfirmed',
  'submitted',
] as const;

const UNSUPPORTED_STATUS_QUERY_ERROR_PATTERNS = [
  'no rpa status query flow configured',
  'no page-flow status query definition configured',
  'no page flow status query definition configured',
  'status query is not configured',
  'query status is not configured',
  'no adapter available for status query',
] as const;

export function isActiveSubmissionStatus(status: string) {
  return ACTIVE_SUBMISSION_STATUSES.includes(status as (typeof ACTIVE_SUBMISSION_STATUSES)[number]);
}

function asRecord(value: unknown): Record<string, any> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, any>;
}

function stringifySafely(value: unknown) {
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

function asStringArray(value: unknown) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((item) => (item === null || item === undefined ? '' : String(item).trim()))
    .filter(Boolean);
}

function hasExternalRecordIdentity(values: unknown[]) {
  return values.some((value) => Boolean(normalizeExternalSubmissionIdShared(value)));
}

export function resolveSubmissionQueryId(submitResult: unknown): string | undefined {
  const result = asRecord(submitResult);
  if (!result) {
    return undefined;
  }

  const metadata = asRecord(result.metadata) || {};
  const candidates = [
    result.submissionId,
    metadata.querySubmissionId,
    metadata.businessRecordId,
    metadata.draftId,
    ...asStringArray(metadata.businessRecordIds),
  ];

  for (const candidate of candidates) {
    const normalized = normalizeExternalSubmissionIdShared(candidate);
    if (normalized) {
      return normalized;
    }
  }

  return undefined;
}

export function inferSubmissionCompletionKind(
  submitResult: unknown,
): 'draft' | 'submitted' | null {
  const result = asRecord(submitResult);
  if (!result) {
    return null;
  }

  const metadata = asRecord(result.metadata);
  const request = asRecord(metadata?.request);
  const response = asRecord(metadata?.response);
  const explicitKind = String(
    request?.completionKind
      || metadata?.completionKind
      || result.completionKind
      || '',
  )
    .trim()
    .toLowerCase();

  if (explicitKind === 'draft') {
    return 'draft';
  }

  const draftSignals = [
    stringifySafely(response?.data),
    stringifySafely(request?.url),
    stringifySafely(request?.body),
  ]
    .join('\n')
    .toLowerCase();

  if (
    /endsavedraft\s*\(/i.test(draftSignals)
    || /method=savedraft/i.test(draftSignals)
    || /saveasdraft/i.test(draftSignals)
  ) {
    return 'draft';
  }

  if (explicitKind === 'submitted') {
    return 'submitted';
  }

  return null;
}

export function hasConfirmedSubmitNetworkBusinessTruth(submitResult: unknown) {
  const result = asRecord(submitResult);
  if (!result) {
    return false;
  }

  const succeeded = result.success === true || result.success === 'true' || result.success === 1;
  if (!succeeded) {
    return false;
  }

  const metadata = asRecord(result.metadata) || {};
  const businessTruth = asRecord(metadata.businessTruth) || {};
  const truthStatus = String(businessTruth.status || '').trim().toLowerCase();
  const transportSuccess = businessTruth.transportSuccess;
  const negativeSignals = asStringArray(businessTruth.negativeSignals);
  if (truthStatus !== 'positive' || transportSuccess === false || negativeSignals.length > 0) {
    return false;
  }

  return hasExplicitBusinessRecordSignalInStatusResult({
    exists: metadata.exists,
    found: metadata.found,
    recordExists: metadata.recordExists,
    businessRecordExists: metadata.businessRecordExists,
    businessRecordId: metadata.businessRecordId,
    submissionId: metadata.querySubmissionId || result.submissionId,
    statusDetail: {
      businessRecordIds: metadata.businessRecordIds,
      packetOutput: {
        businessRecordId: metadata.businessRecordId,
        businessRecordIds: metadata.businessRecordIds,
      },
    },
  });
}

export function normalizeSubmissionStatus(
  status: string | null | undefined,
  options?: {
    submitResult?: unknown;
    latestEventType?: string | null;
  },
) {
  const normalized = String(status || '').trim().toLowerCase();
  if (!normalized) {
    return '';
  }

  if (normalized === 'draft' || normalized === 'draft_saved' || normalized === 'draft_confirmed') {
    return 'draft_saved';
  }

  if (normalized === 'submitted_confirmed') {
    return 'submitted';
  }

  if (normalized !== 'pending') {
    return normalized;
  }

  const latestEventType = String(options?.latestEventType || '').trim().toLowerCase();
  if (latestEventType === 'draft_saved') {
    return 'draft_saved';
  }

  const submitResult = asRecord(options?.submitResult);
  if (submitResult?.success === true || submitResult?.success === 'true' || submitResult?.success === 1) {
    return inferSubmissionCompletionKind(options?.submitResult) === 'draft'
      ? 'draft_unconfirmed'
      : 'submitted_unconfirmed';
  }

  return normalized;
}

export function isUnsupportedStatusQueryResult(
  result:
    | {
        status?: string | null;
        statusDetail?: Record<string, any> | null;
        errorMessage?: string | null;
      }
    | null
    | undefined,
) {
  if (!result || typeof result !== 'object') {
    return false;
  }

  const normalizedStatus = typeof result.status === 'string'
    ? result.status.trim().toLowerCase()
    : '';

  if (normalizedStatus !== 'error') {
    return false;
  }

  const errorMessages = [
    result.errorMessage,
    result.statusDetail?.error,
    result.statusDetail?.message,
  ]
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim().toLowerCase());

  return errorMessages.some((message) =>
    UNSUPPORTED_STATUS_QUERY_ERROR_PATTERNS.some((pattern) => message.includes(pattern)),
  );
}

export function hasExplicitBusinessRecordSignalInStatusResult(
  result:
    | {
        status?: string | null;
        exists?: boolean | null;
        found?: boolean | null;
        recordExists?: boolean | null;
        businessRecordExists?: boolean | null;
        businessRecordId?: string | null;
        submissionId?: string | null;
        statusDetail?: Record<string, any> | null;
      }
    | null
    | undefined,
) {
  if (!result || typeof result !== 'object') {
    return false;
  }

  const statusDetail = asRecord(result.statusDetail) || {};
  const packetOutput = asRecord((statusDetail as Record<string, any>).packetOutput) || {};
  const explicitFlags = [
    result.exists,
    result.found,
    result.recordExists,
    result.businessRecordExists,
    statusDetail.exists,
    statusDetail.found,
    statusDetail.recordExists,
    statusDetail.businessRecordExists,
    packetOutput.exists,
    packetOutput.found,
    packetOutput.recordExists,
    packetOutput.businessRecordExists,
  ];
  if (explicitFlags.some((value) => value === true)) {
    return true;
  }

  if (
    asStringArray((result as Record<string, any>).businessRecordIds).length > 0
    || asStringArray(statusDetail.businessRecordIds).length > 0
    || asStringArray(packetOutput.businessRecordIds).length > 0
  ) {
    return true;
  }

  const explicitValues = [
    result.businessRecordId,
    result.submissionId,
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
    .map((value) => (value === null || value === undefined ? '' : String(value).trim()))
    .filter(Boolean);
  if (hasExternalRecordIdentity(explicitValues)) {
    return true;
  }

  const rawResponse = statusDetail.rawResponse;
  if (rawResponse !== null && rawResponse !== undefined) {
    const serialized = stringifySafely(rawResponse).trim();
    if (serialized.length > 0) {
      return true;
    }
  }

  return false;
}

export function hasConfirmedStatusQueryBusinessTruth(
  execution:
    | {
        packet?: { success?: boolean | null; output?: Record<string, any> | null } | null;
        statusResult?: {
          status?: string | null;
          exists?: boolean | null;
          found?: boolean | null;
          recordExists?: boolean | null;
          businessRecordExists?: boolean | null;
          businessRecordId?: string | null;
          submissionId?: string | null;
          statusDetail?: Record<string, any> | null;
        } | null;
      }
    | null
    | undefined,
) {
  const explicitRecordIds = [
    execution?.statusResult?.businessRecordId,
    execution?.statusResult?.submissionId,
    ...(asStringArray((execution?.statusResult as any)?.businessRecordIds)),
    execution?.statusResult?.statusDetail?.businessRecordId,
    execution?.statusResult?.statusDetail?.submissionId,
    ...(asStringArray(execution?.statusResult?.statusDetail?.businessRecordIds)),
    execution?.packet?.output?.businessRecordId,
    execution?.packet?.output?.submissionId,
    ...(asStringArray(execution?.packet?.output?.businessRecordIds)),
  ];
  return Boolean(
    execution?.packet?.success
    && execution.statusResult
    && execution.statusResult.status !== 'error'
    && hasExternalRecordIdentity(explicitRecordIds)
    && hasExplicitBusinessRecordSignalInStatusResult({
      ...execution.statusResult,
      statusDetail: {
        ...((execution.statusResult.statusDetail || {}) as Record<string, any>),
        packetOutput: execution.packet?.output || null,
      },
    }),
  );
}

export function mapExternalStatusToSubmissionStatus(
  externalStatus: string | null | undefined,
  fallbackStatus: string,
) {
  return inferExternalStatusHeuristically({
    externalStatus,
    fallbackStatus,
    source: 'unknown',
  }).mappedStatus;
}

export async function interpretExternalStatusToSubmissionStatus(
  input: {
    externalStatus: string | null | undefined;
    fallbackStatus: string;
    eventType?: string | null;
    payload?: Record<string, any> | null;
    statusDetail?: Record<string, any> | null;
    source?: 'status_poll' | 'webhook' | 'unknown';
    trace?: {
      scope?: string;
      traceId?: string;
      tenantId?: string;
      userId?: string;
      tags?: string[];
      metadata?: Record<string, any>;
    };
  },
  engine = runtimeJudgementEngine,
) {
  return engine.interpretExternalStatus(input);
}

export function getSubmissionStatusText(status: string) {
  const map: Record<string, string> = {
    draft: '已保存待发',
    draft_saved: '已保存待发',
    draft_confirmed: '已保存待发',
    draft_unconfirmed: '已受理，待业务确认',
    pending: '提交排队中',
    accepted: '已受理，待业务确认',
    confirming: '业务确认中',
    submitted: '审批中',
    submitted_confirmed: '审批中',
    submitted_unconfirmed: '已受理，待业务确认',
    approved: '已通过',
    rejected: '已驳回',
    failed: '失败',
    cancelled: '已撤回',
  };

  return map[status] || status;
}
