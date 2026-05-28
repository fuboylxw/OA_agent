import { BootstrapRuntimeProberService } from './bootstrap-runtime-prober.service';

describe('BootstrapRuntimeProberService', () => {
  function createService() {
    const deliveryOrchestrator = {
      submit: jest.fn(),
      queryStatus: jest.fn(),
    };
    return {
      deliveryOrchestrator,
      service: new BootstrapRuntimeProberService(deliveryOrchestrator as any),
    };
  }

  it('records deterministic submit and declared query attempts', async () => {
    const { service, deliveryOrchestrator } = createService();
    deliveryOrchestrator.submit.mockResolvedValue({
      packet: { success: true },
      submitResult: {
        success: true,
        submissionId: 'REQ-1001',
      },
    });
    deliveryOrchestrator.queryStatus.mockResolvedValue({
      packet: { success: true },
      statusResult: {
        status: 'ok',
        exists: true,
        submissionId: 'REQ-1001',
      },
    });

    const result = await service.probeExecution({
      accessMode: 'api',
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: '请假申请',
      uiHints: {},
      tenantId: 'tenant-1',
      formData: {
        reason: '家中有事',
      },
      attachments: [],
      queryPaths: ['api'],
      statusAvailable: true,
    });

    expect(result.queryResult).toEqual(expect.objectContaining({
      statusResult: expect.objectContaining({
        submissionId: 'REQ-1001',
      }),
    }));
    expect(result.probeAttempts).toEqual([
      expect.objectContaining({
        phase: 'submit',
        strategy: 'delivery_submit',
        accessPath: 'api',
        mode: 'deterministic',
        success: true,
      }),
      expect.objectContaining({
        phase: 'status_query',
        strategy: 'declared_query_status',
        accessPath: 'api',
        mode: 'deterministic',
        success: true,
        confirmed: true,
      }),
    ]);
    expect(result.llmAssistUsed).toBe(false);
  });

  it('appends llm-assisted dynamic status discovery attempts after declared query misses truth', async () => {
    const { service, deliveryOrchestrator } = createService();
    deliveryOrchestrator.submit.mockResolvedValue({
      packet: { success: true },
      submitResult: {
        success: true,
        submissionId: 'REQ-2002',
      },
    });
    deliveryOrchestrator.queryStatus.mockResolvedValue({
      packet: { success: true },
      statusResult: {
        status: 'pending',
      },
    });

    const result = await service.probeExecution({
      accessMode: 'page_flow',
      connectorId: 'connector-1',
      processCode: 'seal_request',
      processName: '用印申请',
      uiHints: {},
      tenantId: 'tenant-1',
      formData: {
        name: '测试',
      },
      attachments: [],
      queryPaths: ['url'],
      statusAvailable: true,
      attemptDynamicStatusDiscovery: async () => ({
        queryResult: {
          packet: { success: true },
          statusResult: {
            status: 'ok',
            exists: true,
            businessRecordId: 'REQ-2002',
          },
        } as any,
        attempts: [
          {
            phase: 'status_query',
            strategy: 'dynamic_query_status',
            accessPath: 'browser',
            mode: 'llm_assisted',
            startedAt: '2026-05-23T00:00:00.000Z',
            finishedAt: '2026-05-23T00:00:01.000Z',
            success: true,
            confirmed: true,
            candidateIndex: 0,
            candidateDescriptor: {
              mode: 'browser',
              url: 'https://oa.example.com/list',
            },
          },
        ],
        usedLlm: true,
        candidateCount: 1,
      }),
    });

    expect(result.queryResult).toEqual(expect.objectContaining({
      statusResult: expect.objectContaining({
        businessRecordId: 'REQ-2002',
      }),
    }));
    expect(result.probeAttempts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        phase: 'submit',
        strategy: 'delivery_submit',
      }),
      expect.objectContaining({
        phase: 'status_query',
        strategy: 'declared_query_status',
        confirmed: false,
      }),
      expect.objectContaining({
        phase: 'status_query',
        strategy: 'dynamic_query_status',
        mode: 'llm_assisted',
        confirmed: true,
      }),
    ]));
    expect(result.llmAssistUsed).toBe(true);
  });
});
