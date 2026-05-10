import { MCPExecutorService } from './mcp-executor.service';

describe('MCPExecutorService', () => {
  const mcpService = {
    getTool: jest.fn(),
  };
  const adapterRuntimeService = {
    resolveAuthConfigForExecution: jest.fn(),
  };
  const deliveryOrchestrator = {
    submit: jest.fn(),
    queryStatus: jest.fn(),
  };
  const processToolRegistryService = {
    recordInvocation: jest.fn(),
    learnCallableProjectionFromExecution: jest.fn(),
  };

  let service: MCPExecutorService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new MCPExecutorService(
      mcpService as any,
      adapterRuntimeService as any,
      deliveryOrchestrator as any,
      processToolRegistryService as any,
    );
  });

  it('executes process tools through delivery orchestrator with template pinning', async () => {
    mcpService.getTool.mockResolvedValue({
      toolKind: 'process',
      enabled: true,
      toolName: 'process_leave_request',
      flowCode: 'leave_request',
      runtimeBundle: {
        templateId: 'template-1',
        templateVersion: 3,
        processCode: 'leave_request',
        processName: '请假申请',
        schema: {
          fields: [
            { key: 'reason', label: '请假原因', type: 'string', required: true },
            { key: 'attachment', label: '证明材料', type: 'file', required: true, multiple: false },
          ],
        },
      },
    });
    deliveryOrchestrator.submit.mockResolvedValue({
      submitResult: {
        success: true,
        submissionId: 'OA-1001',
        metadata: {
          deliveryPath: 'url',
        },
      },
      packet: {
        taskId: 'task-1',
        agentType: 'url',
        success: true,
        evidence: {
          artifactRefs: [],
          summary: 'ok',
        },
        statePatch: {
          lastExecutionPath: 'url',
          currentOaSubmissionId: 'OA-1001',
        },
      },
    });
    processToolRegistryService.recordInvocation.mockResolvedValue(null);
    processToolRegistryService.learnCallableProjectionFromExecution.mockResolvedValue({
      updated: true,
    });

    const result = await service.executeTool(
      'process_leave_request',
      {
        reason: '事假一天',
        systemManagedDate: '2026-05-02',
        attachment: {
          filename: 'proof.pdf',
          contentBase64: Buffer.from('hello').toString('base64'),
          mimeType: 'application/pdf',
        },
      },
      'connector-1',
      'tenant-1',
      {
        userId: 'user-1',
        traceId: 'trace-1',
      },
    );

    expect(deliveryOrchestrator.submit).toHaveBeenCalledWith(expect.objectContaining({
      templateId: 'template-1',
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: '请假申请',
      tenantId: 'tenant-1',
      userId: 'user-1',
      formData: {
        reason: '事假一天',
      },
      attachments: [
        expect.objectContaining({
          filename: 'proof.pdf',
          mimeType: 'application/pdf',
          fieldKey: 'attachment',
        }),
      ],
      traceId: 'trace-1',
    }));
    expect(processToolRegistryService.learnCallableProjectionFromExecution).toHaveBeenCalledWith({
      templateId: 'template-1',
      execution: expect.objectContaining({
        submitResult: expect.objectContaining({
          success: true,
          submissionId: 'OA-1001',
        }),
      }),
    });
    expect(processToolRegistryService.recordInvocation).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-1',
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processTemplateId: 'template-1',
      invocationSource: 'mcp_execute_submit',
      status: 'success',
      traceId: 'trace-1',
    }));
    expect(result).toEqual(expect.objectContaining({
      toolKind: 'process',
      processCode: 'leave_request',
      templateId: 'template-1',
      templateVersion: 3,
      submitResult: expect.objectContaining({
        success: true,
        submissionId: 'OA-1001',
      }),
    }));
  });
});
