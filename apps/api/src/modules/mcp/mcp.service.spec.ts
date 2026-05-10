import { MCPService } from './mcp.service';

describe('MCPService', () => {
  it('exposes runtime validation on process tools', async () => {
    const prisma = {
      mCPTool: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
      toolRegistry: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
      },
    };

    prisma.toolRegistry.findFirst.mockResolvedValue({
      id: 'registry-1',
      toolKind: 'process',
      toolName: 'process_leave_request',
      description: '请假申请',
      processCode: 'leave_request',
      status: 'active',
      createdAt: new Date('2026-05-03T00:00:00.000Z'),
      updatedAt: new Date('2026-05-03T00:00:00.000Z'),
      schema: { fields: [] },
      processTemplateId: 'template-1',
      activeVersionId: 'version-1',
      latestVersionNo: 1,
      activeVersion: {
        runtimeBundle: {
          sampleInput: { field_1: 'cloudcam' },
          validationResult: { status: 'passed' },
          runtimeValidation: {
            runtimeEvidence: { passedFlowCodes: ['leave_request'] },
          },
        },
      },
    });

    const service = new MCPService(prisma as any);
    const tool = await service.getTool('tenant-1', 'connector-1', 'process_leave_request');

    expect(tool.runtimeValidation).toEqual({
      runtimeEvidence: { passedFlowCodes: ['leave_request'] },
    });
    expect(tool.validationState).toEqual({ status: 'passed' });
  });
});
