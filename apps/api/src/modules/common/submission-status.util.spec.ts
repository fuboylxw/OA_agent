import {
  getSubmissionStatusText,
  hasConfirmedStatusQueryBusinessTruth,
  hasExplicitBusinessRecordSignalInStatusResult,
  inferSubmissionCompletionKind,
  normalizeSubmissionStatus,
  resolveSubmissionQueryId,
} from './submission-status.util';

describe('submission-status util', () => {
  it('detects draft completion from explicit metadata', () => {
    expect(inferSubmissionCompletionKind({
      metadata: {
        request: {
          completionKind: 'draft',
        },
      },
    })).toBe('draft');
  });

  it('detects draft completion from legacy endSaveDraft response bodies', () => {
    expect(inferSubmissionCompletionKind({
      metadata: {
        response: {
          data: '<script>parent.endSaveDraft(\"1\",\"2\",\"3\")</script>',
        },
      },
    })).toBe('draft');
  });

  it('normalizes accepted pending draft-save records to draft_unconfirmed', () => {
    const status = normalizeSubmissionStatus('pending', {
      submitResult: {
        success: true,
        metadata: {
          request: {
            completionKind: 'draft',
          },
        },
      },
    });

    expect(status).toBe('draft_unconfirmed');
    expect(getSubmissionStatusText(status)).toBe('已受理，待业务确认');
  });

  it('treats businessRecordIds arrays as explicit query truth signals', () => {
    expect(hasExplicitBusinessRecordSignalInStatusResult({
      status: 'submitted',
      statusDetail: {
        businessRecordIds: ['REQ-1001'],
      },
    })).toBe(true);
  });

  it('requires explicit business truth instead of non-error status alone', () => {
    expect(hasConfirmedStatusQueryBusinessTruth({
      packet: { success: true },
      statusResult: {
        status: 'submitted',
        statusDetail: {},
      },
    })).toBe(false);

    expect(hasConfirmedStatusQueryBusinessTruth({
      packet: { success: true },
      statusResult: {
        status: 'submitted',
        statusDetail: {
          businessRecordIds: ['REQ-1002'],
        },
      },
    })).toBe(true);
  });

  it('resolves a usable query id from business record ids when submitResult lacks an explicit external id', () => {
    expect(resolveSubmissionQueryId({
      submissionId: 'RPA-123456',
      metadata: {
        businessRecordIds: ['DRAFT-1001', 'AFFAIR-2002'],
      },
    })).toBe('DRAFT-1001');
  });
});
