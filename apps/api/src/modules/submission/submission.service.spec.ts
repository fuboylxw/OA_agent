import { SubmissionService } from './submission.service';

describe('SubmissionService', () => {
  const flushBackgroundRefresh = async () => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
  };

  const createService = () => {
    const prisma = {
      submission: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
      },
      processDraft: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
      processTemplate: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
      submissionEvent: {
        create: jest.fn(),
      },
      submissionStatus: {
        create: jest.fn(),
      },
    };
    const auditService = {
      createLog: jest.fn(),
    };
    const ruleService = {
      checkRules: jest.fn(),
    };
    const permissionService = {
      check: jest.fn(),
    };
    const processLibraryService = {};
    const processToolRegistryService = {
      learnCallableProjectionFromExecution: jest.fn(),
    };
    const adapterRuntimeService = {
      createAdapterForConnector: jest.fn(),
    };
    const deliveryOrchestrator = {
      submit: jest.fn(),
      queryStatus: jest.fn(),
    };
    const chatSessionProcessService = {
      syncSubmissionStatusToSession: jest.fn(),
    };
    const attachmentService = {
      prepareSubmissionPayload: jest.fn(),
    };
    const attachmentBindingService = {
      syncSubmissionBindings: jest.fn(),
    };
    const submitQueue = {
      add: jest.fn(),
    };

    return {
      service: new SubmissionService(
        prisma as any,
        auditService as any,
        ruleService as any,
        permissionService as any,
        processLibraryService as any,
        processToolRegistryService as any,
        adapterRuntimeService as any,
        deliveryOrchestrator as any,
        chatSessionProcessService as any,
        attachmentService as any,
        attachmentBindingService as any,
        submitQueue as any,
      ),
      prisma,
      adapterRuntimeService,
      deliveryOrchestrator,
      chatSessionProcessService,
    };
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('keeps submitted workbench items unchanged when status query is not configured', async () => {
    const { service, prisma, adapterRuntimeService, deliveryOrchestrator, chatSessionProcessService } = createService();

    prisma.submission.findMany.mockResolvedValue([
      {
        id: 'submission-1',
        tenantId: 'tenant-1',
        userId: 'user-1',
        templateId: 'template-1',
        oaSubmissionId: 'oa-123',
        status: 'submitted',
        formData: { reason: 'annual leave' },
        submittedAt: new Date('2026-03-09T09:01:00.000Z'),
        createdAt: new Date('2026-03-09T09:00:00.000Z'),
        user: {
          id: 'user-1',
          username: 'testuser',
          displayName: 'Test User',
        },
      },
    ]);
    prisma.processTemplate.findMany.mockResolvedValue([
      {
        id: 'template-1',
        connectorId: 'connector-1',
        processCode: 'leave_request',
        processName: 'Leave Request',
        processCategory: 'HR',
        schema: { fields: [] },
      },
    ]);
    deliveryOrchestrator.queryStatus.mockResolvedValue({
      statusResult: {
        status: 'error',
        statusDetail: {
          error: 'No page-flow status query definition configured',
        },
      },
      packet: {
        success: false,
      },
    });
    prisma.processDraft.findMany.mockResolvedValue([]);

    const result = await service.listSubmissions('tenant-1', 'user-1');
    await flushBackgroundRefresh();

    expect(deliveryOrchestrator.queryStatus).toHaveBeenCalledWith(expect.objectContaining({
      templateId: 'template-1',
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: 'Leave Request',
      submissionId: 'oa-123',
    }));
    expect(result).toEqual([
      expect.objectContaining({
        id: 'submission-1',
        sourceType: 'submission',
        status: 'submitted',
        statusText: expect.any(String),
      }),
    ]);
    expect(prisma.submissionEvent.create).not.toHaveBeenCalled();
    expect(prisma.submissionStatus.create).not.toHaveBeenCalled();
    expect(prisma.submission.update).not.toHaveBeenCalled();
    expect(chatSessionProcessService.syncSubmissionStatusToSession).not.toHaveBeenCalled();
    expect(adapterRuntimeService.createAdapterForConnector).not.toHaveBeenCalled();
  });

  it('marks a submission as unconfirmed when post-submit business truth is unavailable', async () => {
    const { service, prisma, adapterRuntimeService, deliveryOrchestrator, chatSessionProcessService } = createService();

    prisma.submission.findUnique
      .mockResolvedValueOnce({
        id: 'submission-1',
        status: 'pending',
        tenantId: 'tenant-1',
        userId: 'user-1',
        templateId: 'template-1',
        formData: { reason: 'annual leave' },
        template: {
          schema: { fields: [] },
        },
      })
      .mockResolvedValueOnce({
        id: 'submission-1',
        tenantId: 'tenant-1',
        oaSubmissionId: 'oa-123',
        submitResult: { success: true },
        status: 'pending',
      });

    prisma.processTemplate.findUnique.mockResolvedValue({
      id: 'template-1',
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: 'Leave Request',
      processCategory: 'HR',
      schema: { fields: [] },
    });
    (service as any).attachmentService.prepareSubmissionPayload.mockResolvedValue({
      sanitizedFormData: {},
      adapterAttachments: [],
    });

    adapterRuntimeService.createAdapterForConnector.mockResolvedValue({
      queryStatus: jest.fn().mockResolvedValue({
        status: 'error',
        statusDetail: {
          error: 'No page-flow status query definition configured',
        },
      }),
    });

    deliveryOrchestrator.submit.mockResolvedValue({
      submitResult: {
        success: true,
        submissionId: 'oa-123',
        metadata: {
          deliveryPath: 'url',
        },
      },
      packet: {
        success: true,
      },
    });
    deliveryOrchestrator.queryStatus.mockResolvedValue({
      statusResult: {
        status: 'error',
        statusDetail: {
          error: 'No page-flow status query definition configured',
        },
      },
      packet: {
        success: false,
      },
    });

    await service.executeSubmission({
      submissionId: 'submission-1',
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: 'Leave Request',
      formData: {},
      idempotencyKey: 'idem-1',
      selectedPath: 'url',
      fallbackPolicy: ['url'],
    });

    expect(prisma.submission.update).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { id: 'submission-1' },
      data: expect.objectContaining({
        status: 'confirming',
      }),
    }));
    expect(prisma.submission.update).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { id: 'submission-1' },
      data: expect.objectContaining({
        status: 'submitted_unconfirmed',
      }),
    }));
    expect(chatSessionProcessService.syncSubmissionStatusToSession).toHaveBeenCalledWith(expect.objectContaining({
      externalStatus: 'submitted_unconfirmed',
    }));
  });

  it('accepts network-level draft business truth when status query is unavailable', async () => {
    const { service, prisma, adapterRuntimeService, deliveryOrchestrator, chatSessionProcessService } = createService();

    prisma.submission.findUnique
      .mockResolvedValueOnce({
        id: 'submission-draft-ok',
        status: 'pending',
        tenantId: 'tenant-1',
        userId: 'user-1',
        templateId: 'template-1',
        formData: { reason: 'seal' },
        template: {
          schema: { fields: [] },
        },
      })
      .mockResolvedValueOnce({
        id: 'submission-draft-ok',
        tenantId: 'tenant-1',
        oaSubmissionId: 'DRAFT-1001',
        submitResult: { success: true },
        status: 'pending',
      });

    prisma.processTemplate.findUnique.mockResolvedValue({
      id: 'template-1',
      connectorId: 'connector-1',
      processCode: 'seal_apply',
      processName: '用印申请',
      processCategory: '行政',
      schema: { fields: [] },
    });
    (service as any).attachmentService.prepareSubmissionPayload.mockResolvedValue({
      sanitizedFormData: {},
      adapterAttachments: [],
    });

    adapterRuntimeService.createAdapterForConnector.mockResolvedValue({
      queryStatus: jest.fn(),
    });

    deliveryOrchestrator.submit.mockResolvedValue({
      submitResult: {
        success: true,
        metadata: {
          deliveryPath: 'url',
          request: {
            completionKind: 'submitted',
            url: 'https://oa.example.test/collaboration.do?method=saveDraft',
          },
          response: {
            status: 200,
            data: '<script>parent.endSaveDraft("DRAFT-1001","CONTENT-1002","CASE-1003")</script>',
          },
          businessTruth: {
            status: 'positive',
            transportSuccess: true,
            signals: ['response.terminalBusinessRecordId'],
            negativeSignals: [],
          },
          businessRecordIds: ['DRAFT-1001', 'CONTENT-1002', 'CASE-1003'],
          businessRecordId: 'DRAFT-1001',
          businessRecordExists: true,
          querySubmissionId: 'DRAFT-1001',
        },
      },
      packet: {
        success: true,
      },
    });
    deliveryOrchestrator.queryStatus.mockResolvedValue({
      statusResult: {
        status: 'error',
        statusDetail: {
          error: 'No delivery agent succeeded for seal_apply',
          attemptedPaths: [],
        },
      },
      packet: {
        success: false,
      },
    });

    await service.executeSubmission({
      submissionId: 'submission-draft-ok',
      connectorId: 'connector-1',
      processCode: 'seal_apply',
      processName: '用印申请',
      formData: {},
      idempotencyKey: 'idem-draft-ok',
      selectedPath: 'url',
      fallbackPolicy: ['url'],
    });

    expect(prisma.submission.update).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { id: 'submission-draft-ok' },
      data: expect.objectContaining({
        status: 'draft_saved',
        submitResult: expect.objectContaining({
          metadata: expect.objectContaining({
            confirmation: expect.objectContaining({
              status: 'confirmed',
              submissionStatus: 'draft_saved',
              querySucceeded: false,
            }),
          }),
        }),
      }),
    }));
    expect(chatSessionProcessService.syncSubmissionStatusToSession).toHaveBeenCalledWith(expect.objectContaining({
      externalStatus: 'draft_saved',
    }));
  });

  it('keeps a submission unconfirmed when queryStatus only returns a generic non-error status', async () => {
    const { service, prisma, adapterRuntimeService, deliveryOrchestrator, chatSessionProcessService } = createService();

    prisma.submission.findUnique
      .mockResolvedValueOnce({
        id: 'submission-2',
        status: 'pending',
        tenantId: 'tenant-1',
        userId: 'user-1',
        templateId: 'template-1',
        formData: { reason: 'family' },
        template: {
          schema: { fields: [] },
        },
      })
      .mockResolvedValueOnce({
        id: 'submission-2',
        tenantId: 'tenant-1',
        oaSubmissionId: 'oa-456',
        submitResult: { success: true },
        status: 'pending',
      });

    prisma.processTemplate.findUnique.mockResolvedValue({
      id: 'template-1',
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: 'Leave Request',
      processCategory: 'HR',
      schema: { fields: [] },
    });
    (service as any).attachmentService.prepareSubmissionPayload.mockResolvedValue({
      sanitizedFormData: {},
      adapterAttachments: [],
    });

    adapterRuntimeService.createAdapterForConnector.mockResolvedValue({
      queryStatus: jest.fn(),
    });

    deliveryOrchestrator.submit.mockResolvedValue({
      submitResult: {
        success: true,
        submissionId: 'oa-456',
        metadata: {
          deliveryPath: 'url',
        },
      },
      packet: {
        success: true,
      },
    });
    deliveryOrchestrator.queryStatus.mockResolvedValue({
      statusResult: {
        status: 'submitted',
        statusDetail: {
          message: 'query ok',
        },
      },
      packet: {
        success: true,
        output: {
          status: 'submitted',
        },
      },
    });

    await service.executeSubmission({
      submissionId: 'submission-2',
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: 'Leave Request',
      formData: {},
      idempotencyKey: 'idem-2',
      selectedPath: 'url',
      fallbackPolicy: ['url'],
    });

    expect(prisma.submission.update).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { id: 'submission-2' },
      data: expect.objectContaining({
        status: 'submitted_unconfirmed',
      }),
    }));
    expect(chatSessionProcessService.syncSubmissionStatusToSession).toHaveBeenCalledWith(expect.objectContaining({
      externalStatus: 'submitted_unconfirmed',
    }));
  });

  it('filters internal synthetic submission ids when normalizing OA submission ids', async () => {
    const { service } = createService();

    expect((service as any).normalizeOaSubmissionId('VISION-LEAVE_REQUEST-123')).toBeUndefined();
    expect((service as any).normalizeOaSubmissionId('RPA-LEAVE_REQUEST-123')).toBeUndefined();
    expect((service as any).normalizeOaSubmissionId('OA-REAL-123')).toBe('OA-REAL-123');
    expect((service as any).normalizeOaSubmissionId(10086)).toBe('10086');
  });

  it('normalizes historical pending draft-save submissions to unconfirmed draft state when accepted', async () => {
    const { service, prisma, adapterRuntimeService } = createService();

    prisma.submission.findMany.mockResolvedValue([
      {
        id: 'submission-draft-1',
        tenantId: 'tenant-1',
        userId: 'user-1',
        templateId: 'template-1',
        oaSubmissionId: null,
        status: 'pending',
        submitResult: {
          success: true,
          metadata: {
            request: {
              completionKind: 'draft',
            },
          },
        },
        formData: { reason: 'seal' },
        submittedAt: null,
        createdAt: new Date('2026-04-17T16:42:43.957Z'),
        user: {
          id: 'user-1',
          username: 'testuser',
          displayName: 'Test User',
        },
      },
    ]);
    prisma.processTemplate.findMany.mockResolvedValue([
      {
        id: 'template-1',
        connectorId: 'connector-1',
        processCode: 'seal_apply',
        processName: '用印申请',
        processCategory: '行政',
        schema: { fields: [] },
      },
    ]);
    prisma.processDraft.findMany.mockResolvedValue([]);

    const result = await service.listSubmissions('tenant-1', 'user-1');
    await flushBackgroundRefresh();

    expect(result).toEqual([
      expect.objectContaining({
        id: 'submission-draft-1',
        sourceType: 'submission',
        status: 'draft_unconfirmed',
        statusText: '已受理，待业务确认',
      }),
    ]);
    expect(adapterRuntimeService.createAdapterForConnector).not.toHaveBeenCalled();
  });

  it('includes standalone drafts in the workbench list', async () => {
    const { service, prisma, adapterRuntimeService } = createService();

    prisma.submission.findMany.mockResolvedValue([]);
    prisma.processTemplate.findMany.mockResolvedValue([]);
    prisma.processDraft.findMany.mockResolvedValue([
      {
        id: 'draft-ready-1',
        tenantId: 'tenant-1',
        userId: 'user-1',
        templateId: 'template-1',
        sessionId: 'session-2',
        formData: { reason: '待确认' },
        status: 'ready',
        createdAt: new Date('2026-04-18T11:00:00.000Z'),
        updatedAt: new Date('2026-04-18T11:10:00.000Z'),
        template: {
          id: 'template-1',
          processCode: 'seal_apply',
          processName: '用印申请',
          processCategory: '行政',
          schema: { fields: [] },
        },
      },
      {
        id: 'draft-editing-1',
        tenantId: 'tenant-1',
        userId: 'user-1',
        templateId: 'template-1',
        sessionId: 'session-1',
        formData: { reason: '补材料' },
        status: 'editing',
        createdAt: new Date('2026-04-18T10:00:00.000Z'),
        updatedAt: new Date('2026-04-18T10:10:00.000Z'),
        template: {
          id: 'template-1',
          processCode: 'seal_apply',
          processName: '用印申请',
          processCategory: '行政',
          schema: { fields: [] },
        },
      },
    ]);

    const result = await service.listSubmissions('tenant-1', 'user-1');
    await flushBackgroundRefresh();

    expect(result).toEqual([
      expect.objectContaining({
        id: 'draft-ready-1',
        sourceType: 'draft',
        draftId: 'draft-ready-1',
        status: 'draft_saved',
        statusText: '待确认提交',
        canRestoreConversation: true,
      }),
      expect.objectContaining({
        id: 'draft-editing-1',
        sourceType: 'draft',
        draftId: 'draft-editing-1',
        status: 'editing',
        statusText: '待补充信息',
        canRestoreConversation: true,
      }),
    ]);
    expect(adapterRuntimeService.createAdapterForConnector).not.toHaveBeenCalled();
  });
});
