import { PageFlowDeliveryService } from './page-flow-delivery.service';
import { UrlNetworkExecutionError } from './url-network-submit.service';

describe('PageFlowDeliveryService', () => {
  it('uses the internal URL network runtime when networkSubmit is configured', async () => {
    const urlNetworkSubmitService = {
      execute: jest.fn().mockResolvedValue({
        submitResult: {
          success: true,
          submissionId: 'REQ-1001',
          metadata: {
            mode: 'url-network',
          },
        },
        artifactRefs: [],
        summary: 'network ok',
      }),
    };
    const service = new PageFlowDeliveryService(urlNetworkSubmitService as any);

    const result = await service.submit({
      path: 'url',
      connectorId: 'connector-1',
      processCode: 'leave_apply',
      processName: 'Leave Apply',
      taskId: 'task-1',
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {},
        ticket: {
          jumpUrl: 'https://oa.example.com/form/leave',
        },
        runtime: {
          networkSubmit: {
            url: 'https://oa.example.com/api/leave/submit',
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'leave_apply',
          processName: 'Leave Apply',
          definition: {
            processCode: 'leave_apply',
            processName: 'Leave Apply',
          },
        },
      } as any,
      formData: {
        reason: 'annual leave',
      },
      idempotencyKey: 'idem-1',
    });

    expect(urlNetworkSubmitService.execute).toHaveBeenCalledWith(expect.objectContaining({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'leave_apply',
      processName: 'Leave Apply',
      payload: expect.objectContaining({
        formData: {
          reason: 'annual leave',
        },
      }),
    }));
    expect(result.submitResult.success).toBe(true);
    expect(result.submitResult.submissionId).toBe('REQ-1001');
    expect(result.packet.success).toBe(true);
  });

  it('falls back to browser executor when no network runtime is configured', async () => {
    const urlNetworkSubmitService = {
      execute: jest.fn(),
    };
    const service = new PageFlowDeliveryService(urlNetworkSubmitService as any);
    const browserExecutor = {
      execute: jest.fn().mockResolvedValue({
        success: true,
        submissionId: 'REQ-BROWSER-1',
        message: 'browser ok',
        snapshots: [],
        finalSnapshot: {
          snapshotId: 'snapshot-browser-1',
          interactiveElements: [{
            ref: 'choice-a',
            role: 'checkbox',
            selector: '#choice-a',
            targetHints: [{
              kind: 'url',
              label: 'scope:frame',
              value: 'https://oa.example.com/frame/form',
            }],
          }],
        },
      }),
    };
    (service as any).browserExecutor = browserExecutor;

    const result = await service.submit({
      path: 'url',
      connectorId: 'connector-1',
      processCode: 'leave_apply',
      processName: 'Leave Apply',
      taskId: 'task-1',
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          sessionCookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/leave',
        },
        runtime: {
          executorMode: 'browser',
          browserProvider: 'playwright',
        },
        navigation: {},
        pageFlow: {
          processCode: 'leave_apply',
          processName: 'Leave Apply',
          definition: {
            processCode: 'leave_apply',
            processName: 'Leave Apply',
            actions: {
              submit: {
                steps: [],
              },
            },
          },
        },
      } as any,
      formData: {
        reason: 'annual leave',
      },
      idempotencyKey: 'idem-1',
    });

    expect(urlNetworkSubmitService.execute).not.toHaveBeenCalled();
    expect(browserExecutor.execute).toHaveBeenCalledTimes(1);
    expect(result.submitResult.success).toBe(true);
    expect(result.submitResult.submissionId).toBe('REQ-BROWSER-1');
    expect(result.submitResult.metadata).toEqual(expect.objectContaining({
      finalSnapshot: expect.objectContaining({
        interactiveElements: expect.arrayContaining([
          expect.objectContaining({
            targetHints: expect.arrayContaining([
              expect.objectContaining({
                kind: 'url',
                label: 'scope:frame',
                value: 'https://oa.example.com/frame/form',
              }),
            ]),
          }),
        ]),
      }),
    }));
  });

  it('keeps URL preflight diagnostics on failed internal network execution', async () => {
    const urlNetworkSubmitService = {
      execute: jest.fn().mockRejectedValue(new UrlNetworkExecutionError(
        'URL network request target is empty',
        {
          mode: 'url-network',
          action: 'submit',
          connectorId: 'connector-1',
          flowCode: 'generic_apply',
          jumpUrl: 'https://oa.example.com/form/generic',
          ticketIssued: false,
          deliveryPath: 'url',
          errorMessage: 'URL network request target is empty',
          preflight: {
            extractedValues: {
              filledFields: {
                field_1: true,
              },
              submitCaptureEvents: [
                {
                  type: 'submit',
                  action: '',
                },
              ],
              resolvedFieldMappings: [
                {
                  fieldKey: 'field_1',
                  target: {
                    selector: '#field_1',
                  },
                },
              ],
            },
          },
        },
        [
          {
            id: 'snapshot-1',
            kind: 'page_snapshot',
            summary: 'Generic Form @ https://oa.example.com/form/generic',
          },
        ],
      )),
    };
    const service = new PageFlowDeliveryService(urlNetworkSubmitService as any);

    const result = await service.submit({
      path: 'url',
      connectorId: 'connector-1',
      processCode: 'generic_apply',
      processName: 'Generic Apply',
      taskId: 'task-1',
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {},
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic',
        },
        runtime: {
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'generic_apply',
          processName: 'Generic Apply',
          definition: {
            processCode: 'generic_apply',
            processName: 'Generic Apply',
          },
        },
      } as any,
      formData: {
        field_1: '通用值',
      },
      idempotencyKey: 'idem-1',
    });

    expect(result.submitResult.success).toBe(false);
    expect(result.submitResult.metadata).toEqual(expect.objectContaining({
      mode: 'url-network',
      preflight: expect.objectContaining({
        extractedValues: expect.objectContaining({
          filledFields: {
            field_1: true,
          },
          submitCaptureEvents: expect.arrayContaining([
            expect.objectContaining({
              type: 'submit',
            }),
          ]),
          resolvedFieldMappings: expect.arrayContaining([
            expect.objectContaining({
              fieldKey: 'field_1',
            }),
          ]),
        }),
      }),
    }));
    expect(result.packet.evidence.artifactRefs).toEqual([
      {
        id: 'snapshot-1',
        kind: 'page_snapshot',
        summary: 'Generic Form @ https://oa.example.com/form/generic',
      },
    ]);
  });


  it('propagates confirmed business record evidence from browser status readback', async () => {
    const urlNetworkSubmitService = {
      execute: jest.fn(),
    };
    const service = new PageFlowDeliveryService(urlNetworkSubmitService as any);
    const browserExecutor = {
      execute: jest.fn().mockResolvedValue({
        success: true,
        status: 'draft_saved',
        message: 'business readback ok',
        exists: true,
        found: true,
        recordExists: true,
        businessRecordExists: true,
        businessRecordId: 'BUSINESS-2002',
        submissionId: 'BUSINESS-2002',
        businessRecordIds: ['BUSINESS-2002'],
        executedSteps: [],
        snapshots: [],
        extractedValues: {
          readbackEvidence: [
            {
              source: 'document.text',
              recordId: 'BUSINESS-2002',
            },
          ],
        },
      }),
    };
    (service as any).browserExecutor = browserExecutor;

    const result = await service.queryStatus({
      path: 'url',
      connectorId: 'connector-1',
      processCode: 'generic_apply',
      processName: 'Generic Apply',
      taskId: 'task-1',
      submissionId: 'BUSINESS-2002',
      context: {
        path: 'url',
        action: 'queryStatus',
        authConfig: {},
        ticket: {
          jumpUrl: 'https://oa.example.com/query',
        },
        runtime: {
          executorMode: 'browser',
          browserProvider: 'playwright',
        },
        navigation: {},
        pageFlow: {
          processCode: 'generic_apply',
          processName: 'Generic Apply',
          definition: {
            processCode: 'generic_apply',
            processName: 'Generic Apply',
            actions: {
              queryStatus: {
                steps: [],
              },
            },
          },
        },
      } as any,
    });

    expect(browserExecutor.execute).toHaveBeenCalledWith(expect.objectContaining({
      action: 'queryStatus',
      payload: expect.objectContaining({
        submissionId: 'BUSINESS-2002',
      }),
    }));
    expect(result.statusResult).toEqual(expect.objectContaining({
      status: 'draft_saved',
      exists: true,
      found: true,
      recordExists: true,
      businessRecordExists: true,
      businessRecordId: 'BUSINESS-2002',
      submissionId: 'BUSINESS-2002',
      businessRecordIds: ['BUSINESS-2002'],
    }));
    expect(result.packet.output).toEqual(expect.objectContaining({
      status: 'draft_saved',
      businessRecordExists: true,
      businessRecordId: 'BUSINESS-2002',
      submissionId: 'BUSINESS-2002',
      businessRecordIds: ['BUSINESS-2002'],
    }));
  });

  it('propagates confirmed business record evidence from internal network status queries', async () => {
    const urlNetworkSubmitService = {
      execute: jest.fn().mockResolvedValue({
        statusResult: {
          status: 'draft_saved',
          exists: true,
          found: true,
          recordExists: true,
          businessRecordExists: true,
          businessRecordId: 'BUSINESS-1001',
          submissionId: 'BUSINESS-1001',
          businessRecordIds: ['BUSINESS-1001', 'BUSINESS-ALT-1001'],
          statusDetail: {
            message: 'record found',
            businessRecordIds: ['BUSINESS-1001'],
          },
          timeline: [],
        },
        artifactRefs: [],
        summary: 'status ok',
      }),
    };
    const service = new PageFlowDeliveryService(urlNetworkSubmitService as any);

    const result = await service.queryStatus({
      path: 'url',
      connectorId: 'connector-1',
      processCode: 'generic_apply',
      processName: 'Generic Apply',
      taskId: 'task-1',
      submissionId: 'BUSINESS-1001',
      context: {
        path: 'url',
        action: 'queryStatus',
        authConfig: {},
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic',
        },
        runtime: {
          networkStatus: {
            url: 'https://oa.example.com/api/status',
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'generic_apply',
          processName: 'Generic Apply',
          definition: {
            processCode: 'generic_apply',
            processName: 'Generic Apply',
          },
        },
      } as any,
    });

    expect(urlNetworkSubmitService.execute).toHaveBeenCalledWith(expect.objectContaining({
      action: 'queryStatus',
      payload: {
        submissionId: 'BUSINESS-1001',
      },
    }));
    expect(result.packet.success).toBe(true);
    expect(result.packet.output).toEqual(expect.objectContaining({
      status: 'draft_saved',
      message: 'record found',
      exists: true,
      found: true,
      recordExists: true,
      businessRecordExists: true,
      businessRecordId: 'BUSINESS-1001',
      submissionId: 'BUSINESS-1001',
      businessRecordIds: ['BUSINESS-1001', 'BUSINESS-ALT-1001'],
    }));
  });
});
