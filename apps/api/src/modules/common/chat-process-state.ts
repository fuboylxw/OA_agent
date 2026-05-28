export enum ChatProcessStatus {
  INITIALIZED = 'initialized',
  AUTH_REQUIRED = 'auth_required',
  PARAMETER_COLLECTION = 'parameter_collection',
  PENDING_CONFIRMATION = 'pending_confirmation',
  EXECUTING = 'executing',
  ACCEPTED = 'accepted',
  CONFIRMING = 'confirming',
  DRAFT_UNCONFIRMED = 'draft_unconfirmed',
  DRAFT_SAVED = 'draft_saved',
  SUBMITTED_UNCONFIRMED = 'submitted_unconfirmed',
  SUBMITTED = 'submitted',
  REWORK_REQUIRED = 'rework_required',
  COMPLETED = 'completed',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
}

export type ReworkHint = 'supplement' | 'modify' | 'unknown';

export function requiresUserAction(status?: ChatProcessStatus | null) {
  return [
    ChatProcessStatus.AUTH_REQUIRED,
    ChatProcessStatus.PARAMETER_COLLECTION,
    ChatProcessStatus.PENDING_CONFIRMATION,
    ChatProcessStatus.REWORK_REQUIRED,
  ].includes((status || null) as ChatProcessStatus);
}

export function isTerminalChatProcessStatus(status?: ChatProcessStatus | null) {
  return [
    ChatProcessStatus.DRAFT_SAVED,
    ChatProcessStatus.COMPLETED,
    ChatProcessStatus.FAILED,
    ChatProcessStatus.CANCELLED,
  ].includes((status || null) as ChatProcessStatus);
}

export function mapSubmissionStatusToChatProcessStatus(submissionStatus?: string | null) {
  switch ((submissionStatus || '').toLowerCase()) {
    case 'draft':
    case 'draft_confirmed':
    case 'draft_saved':
      return ChatProcessStatus.DRAFT_SAVED;
    case 'draft_unconfirmed':
      return ChatProcessStatus.DRAFT_UNCONFIRMED;
    case 'pending':
      return ChatProcessStatus.EXECUTING;
    case 'accepted':
      return ChatProcessStatus.ACCEPTED;
    case 'confirming':
      return ChatProcessStatus.CONFIRMING;
    case 'submitted_unconfirmed':
      return ChatProcessStatus.SUBMITTED_UNCONFIRMED;
    case 'submitted_confirmed':
    case 'submitted':
    case 'in_progress':
      return ChatProcessStatus.SUBMITTED;
    case 'approved':
    case 'completed':
      return ChatProcessStatus.COMPLETED;
    case 'rejected':
      return ChatProcessStatus.REWORK_REQUIRED;
    case 'cancelled':
      return ChatProcessStatus.CANCELLED;
    case 'failed':
      return ChatProcessStatus.FAILED;
    default:
      return ChatProcessStatus.SUBMITTED;
  }
}
