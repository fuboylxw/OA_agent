import { BootstrapRepairAgent } from './bootstrap-repair.agent';

describe('BootstrapRepairAgent input schema', () => {
  it('rejects unstructured validationResult payloads', async () => {
    const agent = new BootstrapRepairAgent();

    const result = await (agent as any).execute({
      docContent: null,
      baseUrl: 'https://oa.example.com',
      failureType: 'param_error',
      process: {
        processCode: 'contract_apply',
        processName: '合同审批',
        category: 'general',
        description: '合同审批流程',
        endpoints: [],
      },
      validationResult: {
        foo: 'bar',
      },
    }, {
      tenantId: 'tenant-1',
      traceId: 'trace-1',
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      error: expect.stringContaining('validationResult'),
    }));
  });
});
