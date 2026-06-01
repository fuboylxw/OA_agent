jest.mock('../agents/api-analyzer.agent', () => ({
  ApiAnalyzerAgent: class MockApiAnalyzerAgent {},
}));

jest.mock('../agents/bootstrap-repair.agent', () => ({
  BootstrapRepairAgent: class MockBootstrapRepairAgent {},
}));

jest.mock('@uniflow/agent-kernel', () => ({
  recordRuntimeDiagnostic: jest.fn(),
}));

jest.mock('axios', () => ({
  post: jest.fn(),
  get: jest.fn(),
}));

import axios from 'axios';
import {
  BOOTSTRAP_PUBLISH_TRANSACTION_MAX_WAIT_MS,
  BOOTSTRAP_PUBLISH_TRANSACTION_TIMEOUT_MS,
} from '@uniflow/shared-types';
import { BootstrapProcessor } from './bootstrap.processor';

describe('BootstrapProcessor RPA publishing', () => {
  function createTxMocks() {
    const connectorUpsert = jest.fn().mockResolvedValue({
      id: 'connector-1',
      name: 'Expense Connector',
      oaType: 'form-page',
      authType: 'cookie',
      authConfig: {},
      oclLevel: 'OCL2',
      healthCheckUrl: null,
      oaVendor: null,
      oaVersion: null,
      falLevel: null,
      baseUrl: 'https://portal.example.com',
    });

    const processTemplateCreate = jest.fn().mockResolvedValue({ id: 'template-1', version: 1 });

    const tx = {
      connector: {
        upsert: connectorUpsert,
        update: jest.fn().mockResolvedValue({}),
      },
      connectorCapability: {
        upsert: jest.fn().mockResolvedValue({}),
      },
      connectorSecretRef: {
        upsert: jest.fn().mockResolvedValue({}),
      },
      mCPTool: {
        upsert: jest.fn().mockResolvedValue({}),
      },
      remoteProcess: {
        upsert: jest.fn().mockResolvedValue({ id: 'remote-1' }),
        update: jest.fn().mockResolvedValue({}),
      },
      processTemplate: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: processTemplateCreate,
        update: jest.fn().mockResolvedValue({ id: 'template-1', version: 1 }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      bootstrapJob: {
        update: jest.fn().mockResolvedValue({}),
      },
      adapterBuild: {
        create: jest.fn().mockResolvedValue({}),
      },
    };

    const prisma = {
      $transaction: jest.fn(async (callback: any) => callback(tx)),
    };

    return { prisma, tx, connectorUpsert, processTemplateCreate };
  }

  function createRpaDefinition() {
    return {
      processCode: 'expense_submit',
      processName: 'Expense Submit',
      platform: {
        entryUrl: 'https://portal.example.com/sso',
      },
      actions: {
        submit: {
          steps: [{ type: 'goto', selector: 'body' }],
        },
        queryStatus: {
          steps: [{ type: 'extract', selector: '#status' }],
        },
      },
    };
  }

  function createDirectLinkDefinition() {
    return {
      processCode: 'leave_request',
      processName: '请假申请',
      accessMode: 'direct_link',
      sourceType: 'direct_link',
      metadata: {
        accessMode: 'direct_link',
        sourceType: 'direct_link',
      },
      platform: {
        entryUrl: 'https://sz.xpu.edu.cn/',
        businessBaseUrl: 'https://oa2023.xpu.edu.cn',
        jumpUrlTemplate: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=newColl',
      },
      fields: [
        {
          key: 'reason',
          label: '请假事由',
          type: 'textarea',
          required: true,
        },
      ],
      runtime: {
        executorMode: 'http',
        preflight: {
          steps: [
            { type: 'goto', value: 'https://sz.xpu.edu.cn/' },
            { type: 'evaluate', builtin: 'capture_form_submit' },
          ],
        },
        networkSubmit: {
          url: '{{preflight.submitCapture.action}}',
          method: '{{preflight.submitCapture.method}}',
          bodyMode: '{{preflight.submitBodyMode}}',
          body: {
            source: 'preflight.submitFields',
          },
        },
      },
    };
  }

  function createDirectLinkChoiceDefinition() {
    return {
      processCode: 'seal_apply',
      processName: '用印申请',
      accessMode: 'direct_link',
      sourceType: 'direct_link',
      metadata: {
        accessMode: 'direct_link',
        sourceType: 'direct_link',
      },
      platform: {
        entryUrl: 'https://auth.example.com/',
        businessBaseUrl: 'https://oa.example.com',
        jumpUrlTemplate: 'https://oa.example.com/workflow/new?templateId=seal_apply',
      },
      fields: [
        {
          key: 'fileSummary',
          label: '文件类型、名称及份数',
          type: 'textarea',
          required: true,
        },
        {
          key: 'sealType',
          label: '用印类型',
          type: 'checkbox',
          required: true,
          multiple: true,
          options: [
            { label: '党委公章', value: '党委公章' },
            { label: '学校公章', value: '学校公章' },
          ],
        },
      ],
      runtime: {
        executorMode: 'http',
        preflight: {
          steps: [
            { type: 'goto', value: 'https://auth.example.com/' },
            {
              type: 'evaluate',
              builtin: 'capture_form_submit',
              options: {
                fieldMappings: [
                  {
                    fieldKey: 'fileSummary',
                    fieldType: 'textarea',
                    target: { label: '文件类型、名称及份数' },
                  },
                  {
                    fieldKey: 'sealType',
                    fieldType: 'checkbox',
                    options: [
                      { label: '党委公章', value: '党委公章' },
                      { label: '学校公章', value: '学校公章' },
                    ],
                    target: { label: '用印类型' },
                  },
                ],
              },
            },
          ],
        },
        networkSubmit: {
          url: '{{preflight.submitCapture.action}}',
          method: '{{preflight.submitCapture.method}}',
          bodyMode: '{{preflight.submitBodyMode}}',
          body: {
            source: 'preflight.submitFields',
          },
        },
      },
    };
  }

  function createApiProcess() {
    return {
      processCode: 'contract_apply',
      processName: '合同审批',
      category: 'general',
      description: '合同审批流程',
      endpoints: [
        {
          name: '提交合同审批',
          method: 'POST',
          path: '/api/contract/submit',
          description: '提交合同审批',
          category: 'submit',
          parameters: [
            {
              name: 'title',
              type: 'string',
              required: true,
              description: '合同标题',
              in: 'body',
            },
          ],
          responseMapping: {
            success: 'success',
            data: 'data',
            id: 'data.id',
            message: 'message',
          },
          bodyTemplate: {
            title: '{{title}}',
          },
        },
        {
          name: '查询合同审批状态',
          method: 'GET',
          path: '/api/contract/status/{submissionId}',
          description: '查询状态',
          category: 'query',
          parameters: [
            {
              name: 'submissionId',
              type: 'string',
              required: true,
              description: '流程实例 ID',
              in: 'path',
            },
          ],
          responseMapping: {
            status: 'data.status',
            data: 'data',
            message: 'message',
          },
        },
      ],
    };
  }

  it('passes the bootstrap initiator userId into inline runtime validation payloads', async () => {
    const processor = new BootstrapProcessor({} as any);
    (axios.post as any).mockResolvedValue({
      data: { status: 'passed' },
    });

    await (processor as any).runInlineRuntimeProbeValidation(
      {
        id: 'job-1',
        tenantId: 'tenant-1',
        createdByUserId: 'user-1',
        name: 'OA',
        identityScope: 'both',
        oaUrl: 'https://oa.example.com',
        authConfig: {},
      },
      {
        processCode: 'leave_request',
        processName: '请假申请',
      },
      createDirectLinkDefinition(),
    );

    expect(axios.post).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/bootstrap/internal/runtime-validate'),
      expect.objectContaining({
        tenantId: 'tenant-1',
        userId: 'user-1',
      }),
      expect.any(Object),
    );
  });

  it('derives inline runtime validation auth config from the runtime-ready bootstrap connector config instead of the raw bootstrap authConfig', async () => {
    const processor = new BootstrapProcessor({} as any);
    (axios.post as any).mockResolvedValue({
      data: { status: 'passed' },
    });
    (processor as any).getPageFlowDefinitions = jest.fn().mockReturnValue([
      createDirectLinkDefinition(),
    ]);
    (processor as any).resolveBaseUrl = jest.fn().mockReturnValue('https://oa2023.xpu.edu.cn/');

    await (processor as any).runInlineRuntimeProbeValidation(
      {
        id: 'job-1',
        tenantId: 'tenant-1',
        createdByUserId: 'user-1',
        name: 'OA',
        identityScope: 'both',
        oaUrl: 'https://oa.example.com',
        authConfig: {
          accessMode: 'direct_link',
          bootstrapMode: 'page_flow_only',
          validationEnabled: true,
        },
      },
      {
        processCode: 'leave_request',
        processName: '请假申请',
      },
      createDirectLinkDefinition(),
    );

    expect(axios.post).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/bootstrap/internal/runtime-validate'),
      expect.objectContaining({
        connectorSeed: expect.objectContaining({
            authConfig: expect.objectContaining({
              accessMode: 'direct_link',
              bootstrapMode: 'page_flow_only',
              validationEnabled: true,
              platformConfig: expect.objectContaining({
              entryUrl: 'https://sz.xpu.edu.cn/',
              businessBaseUrl: 'https://oa2023.xpu.edu.cn',
              targetBaseUrl: 'https://oa2023.xpu.edu.cn',
              authDiscovery: expect.objectContaining({
                mode: 'portal_token_bridge',
                portalUrl: 'https://sz.xpu.edu.cn/',
                businessBaseUrl: 'https://oa2023.xpu.edu.cn',
                targetBaseUrl: 'https://oa2023.xpu.edu.cn',
              }),
              oaBackendLogin: expect.objectContaining({
                enabled: true,
                loginUrl: 'https://sz.xpu.edu.cn/auth2/api/v1/login',
              }),
            }),
          }),
        }),
      }),
      expect.any(Object),
    );
  });

  it('keeps structured runtime probe failure reasons when the internal validation endpoint responds with http error', async () => {
    const processor = new BootstrapProcessor({} as any);
    (axios.post as any).mockRejectedValue({
      message: 'Request failed with status code 500',
      response: {
        status: 500,
        data: {
          status: 'failed',
          overall: 'failed',
          reason: '系统自动试跑失败：Synthetic runtime failure',
          failureType: 'server_error',
          endpointChecks: [
            {
              endpointName: '请假申请 submit',
              category: 'submit',
              method: 'RPA',
              path: 'inline://leave_request/submit',
              status: 'failed',
              checkedWith: 'system_submit_probe',
              reachable: false,
              usable: false,
              reason: 'Synthetic runtime failure',
            },
          ],
        },
      },
    });

    const result = await (processor as any).runInlineRuntimeProbeValidation(
      {
        id: 'job-1',
        tenantId: 'tenant-1',
        createdByUserId: 'user-1',
        name: 'OA',
        identityScope: 'both',
        oaUrl: 'https://oa.example.com',
        authConfig: {},
      },
      {
        processCode: 'leave_request',
        processName: '请假申请',
      },
      createDirectLinkDefinition(),
    );

    expect(result).toEqual(expect.objectContaining({
      status: 'failed',
      overall: 'failed',
      reason: '系统自动试跑失败：Synthetic runtime failure',
      failureType: 'server_error',
    }));
  });

  it('classifies inline runtime probe timeout and locator failures without collapsing to unknown', async () => {
    const processor = new BootstrapProcessor({} as any);
    (axios.post as any).mockRejectedValueOnce(new Error('timeout of 300000ms exceeded'));
    (axios.post as any).mockRejectedValueOnce(new Error('Unable to build locator for browser element adhoc-field_1'));

    const timeoutResult = await (processor as any).runInlineRuntimeProbeValidation(
      {
        id: 'job-1',
        tenantId: 'tenant-1',
        createdByUserId: 'user-1',
        name: 'OA',
        identityScope: 'both',
        oaUrl: 'https://oa.example.com',
        authConfig: {},
      },
      {
        processCode: 'generic_request',
        processName: 'Generic Request',
      },
      createDirectLinkDefinition(),
    );

    const locatorResult = await (processor as any).runInlineRuntimeProbeValidation(
      {
        id: 'job-1',
        tenantId: 'tenant-1',
        createdByUserId: 'user-1',
        name: 'OA',
        identityScope: 'both',
        oaUrl: 'https://oa.example.com',
        authConfig: {},
      },
      {
        processCode: 'generic_request',
        processName: 'Generic Request',
      },
      createDirectLinkDefinition(),
    );

    expect(timeoutResult).toEqual(expect.objectContaining({
      overall: 'failed',
      failureType: 'probe_timeout',
      repairable: true,
    }));
    expect(timeoutResult.endpointChecks[0]).toEqual(expect.objectContaining({
      method: 'URL',
      failureType: 'probe_timeout',
    }));
    expect(locatorResult).toEqual(expect.objectContaining({
      overall: 'failed',
      failureType: 'locator_missing',
      repairable: true,
    }));
    expect(locatorResult.endpointChecks[0]).toEqual(expect.objectContaining({
      method: 'URL',
      failureType: 'locator_missing',
    }));
  });

  it('reclassifies explicit unknown runtime failures from their reason text', () => {
    const processor = new BootstrapProcessor({} as any);

    expect((processor as any).mapRuntimeProbeFailureType({
      status: 'failed',
      failureType: 'unknown',
      reason: 'Unable to build locator for browser element adhoc-field_1',
    })).toBe('locator_missing');

    expect((processor as any).mapRuntimeProbeFailureType({
      status: 'failed',
      failureType: 'unknown',
      reason: 'timeout of 300000ms exceeded',
    })).toBe('probe_timeout');
  });

  it('provisions an inactive connector when every runtime validation result is blocked by auth readiness', async () => {
    const tx = {
      connector: {
        upsert: jest.fn().mockResolvedValue({ id: 'connector-auth-pending' }),
      },
      connectorSecretRef: {
        upsert: jest.fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: any) => callback(tx)),
    };
    const processor = new BootstrapProcessor(prisma as any);

    const connectorId = await (processor as any).provisionAuthPendingConnectorIfNeeded({
      bootstrapJob: {
        id: 'job-auth-pending',
        tenantId: 'tenant-1',
        name: '西安工程大学 OA',
        identityScope: 'both',
        oaUrl: 'https://oa2023.xpu.edu.cn/',
        authConfig: {
          authType: 'cookie',
        },
        sources: [{
          sourceType: 'page_source_raw',
          sourceContent: JSON.stringify({
            flows: [createDirectLinkDefinition()],
          }),
        }],
      },
      processes: [{
        processCode: 'leave_request',
        processName: '请假申请',
        category: 'rpa',
        description: '请假申请',
        endpoints: [{
          name: 'submit',
          method: 'RPA',
          path: 'url://leave_request/submit',
          description: 'submit',
          category: 'submit',
          parameters: [],
          responseMapping: {},
        }],
      }],
      validationSummary: {
        validationResults: [{
          processCode: 'leave_request',
          overall: 'partial',
          failureType: 'auth_failed',
          reason: '缺少登录态',
        }],
        passedProcesses: [],
        passedCount: 0,
        partialCount: 1,
        failedCount: 0,
      },
    });

    expect(connectorId).toBe('connector-auth-pending');
    expect(tx.connector.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        status: 'inactive',
        oclLevel: 'OCL0',
      }),
      update: expect.objectContaining({
        status: 'inactive',
        oclLevel: 'OCL0',
      }),
    }));
  });

  it('extracts and merges RPA definitions from bootstrap sources', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const definitions = (processor as any).getPageFlowDefinitions({
      sources: [
        {
          sourceType: 'manual_page_flow',
          sourceContent: JSON.stringify({
            flows: [createRpaDefinition()],
          }),
          metadata: {
            platformConfig: {
              targetSystem: 'expense-oa',
              jumpUrlTemplate: 'https://portal.example.com/jump/{processCode}',
            },
          },
        },
      ],
    });

    expect(definitions).toHaveLength(1);
    expect(definitions[0].platform).toMatchObject({
      entryUrl: 'https://portal.example.com/sso',
      targetSystem: 'expense-oa',
      jumpUrlTemplate: 'https://portal.example.com/jump/{processCode}',
    });
  });

  it('prefers runtime probe results for api validation before legacy endpoint guessing', async () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);
    const process = createApiProcess();

    (processor as any).runInlineApiRuntimeProbeValidation = jest.fn().mockResolvedValue({
      status: 'passed',
      overall: 'passed',
      reason: '系统已自动实测通过，并成功到达保存待发/草稿态（业务编号：API-DRAFT-1）。',
      execution: {
        submitResult: {
          success: true,
          submissionId: 'API-DRAFT-1',
        },
        packet: {
          success: true,
        },
      },
      queryResult: {
        statusResult: {
          status: 'draft_saved',
        },
        packet: {
          success: true,
        },
      },
      endpointChecks: [
        {
          endpointName: '合同审批 submit',
          category: 'submit',
          method: 'POST',
          path: '/api/contract/submit',
          status: 'passed',
          checkedWith: 'system_submit_probe',
          reachable: true,
          usable: true,
        },
      ],
    });
    (processor as any).runDiagnosticValidation = jest.fn();

    const result = await (processor as any).validateApiProcessRuntimeFirst(
      { tenantId: 'tenant-1' },
      'https://oa.example.com',
      process,
      { authType: 'bearer', token: 't' },
      undefined,
    );

    expect((processor as any).runInlineApiRuntimeProbeValidation).toHaveBeenCalledWith(
      { tenantId: 'tenant-1' },
      process,
      'https://oa.example.com',
    );
    expect((processor as any).runDiagnosticValidation).not.toHaveBeenCalled();
    expect(result).toEqual(expect.objectContaining({
      processCode: 'contract_apply',
      overall: 'passed',
      reason: expect.stringContaining('自动实测通过'),
      submit: expect.objectContaining({
        success: true,
        submissionId: 'API-DRAFT-1',
      }),
      query: expect.objectContaining({
        status: 'draft_saved',
      }),
    }));
  });

  it('keeps runtime failure authoritative while reusing diagnostic validation only for api diagnostics', async () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);
    const process = createApiProcess();

    (processor as any).runInlineApiRuntimeProbeValidation = jest.fn().mockResolvedValue({
      status: 'failed',
      overall: 'failed',
      failureType: 'param_error',
      repairable: true,
      reason: '系统自动试跑失败：接口返回 500',
      endpointChecks: [
        {
          endpointName: '合同审批 submit',
          category: 'submit',
          method: 'POST',
          path: '/api/contract/submit',
          status: 'failed',
          checkedWith: 'system_submit_probe',
          reachable: true,
          usable: false,
          reason: 'HTTP 500',
        },
      ],
    });
    (processor as any).runDiagnosticValidation = jest.fn().mockResolvedValue({
      processCode: 'contract_apply',
      overall: 'partial',
      failureType: 'param_error',
      repairable: true,
      reason: 'Parameter structure mismatch',
      endpointChecks: [],
    });

    const result = await (processor as any).validateApiProcessRuntimeFirst(
      { tenantId: 'tenant-1' },
      'https://oa.example.com',
      process,
      { authType: 'bearer', token: 't' },
      undefined,
    );

    expect((processor as any).runDiagnosticValidation).toHaveBeenCalled();
    expect(result).toEqual(expect.objectContaining({
      processCode: 'contract_apply',
      overall: 'failed',
      failureType: 'param_error',
      repairable: true,
      reason: expect.stringContaining('系统自动试跑失败'),
    }));
  });

  it('keeps runtime probe infrastructure failures authoritative even when diagnostic validation would pass', async () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);
    const process = createApiProcess();

    (processor as any).runInlineApiRuntimeProbeValidation = jest
      .fn()
      .mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:3001'));
    (processor as any).runDiagnosticValidation = jest.fn().mockResolvedValue({
      processCode: 'contract_apply',
      overall: 'passed',
      repairable: false,
      endpointChecks: [],
      reason: 'Diagnostic validation passed',
    });

    const result = await (processor as any).validateApiProcessRuntimeFirst(
      { tenantId: 'tenant-1' },
      'https://oa.example.com',
      process,
      { authType: 'bearer', token: 't' },
      undefined,
    );

    expect((processor as any).runDiagnosticValidation).toHaveBeenCalled();
    expect(result).toEqual(expect.objectContaining({
      processCode: 'contract_apply',
      overall: 'failed',
      failureType: 'network_unreachable',
      repairable: false,
      reason: expect.stringContaining('Runtime probe unavailable'),
    }));
  });

  it('does not inherit legacy repairability when the runtime probe itself is unavailable', async () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);
    const process = createApiProcess();

    (processor as any).runInlineApiRuntimeProbeValidation = jest
      .fn()
      .mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:3001'));
    (processor as any).runDiagnosticValidation = jest.fn().mockResolvedValue({
      processCode: 'contract_apply',
      overall: 'partial',
      failureType: 'param_error',
      repairable: true,
      endpointChecks: [],
      reason: 'Diagnostic validation thinks parameters are repairable',
    });

    const result = await (processor as any).validateApiProcessRuntimeFirst(
      { tenantId: 'tenant-1' },
      'https://oa.example.com',
      process,
      { authType: 'bearer', token: 't' },
      undefined,
    );

    expect(result).toEqual(expect.objectContaining({
      processCode: 'contract_apply',
      overall: 'failed',
      failureType: 'network_unreachable',
      repairable: false,
      reason: expect.stringContaining('Runtime probe unavailable'),
    }));
  });

  it('prefers explicit runtime probe failure types over reason-text guessing', async () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);
    const process = createApiProcess();

    (processor as any).runInlineApiRuntimeProbeValidation = jest.fn().mockResolvedValue({
      status: 'blocked',
      overall: 'partial',
      failureType: 'param_error',
      repairable: true,
      reason: 'preflight blocked',
      endpointChecks: [],
    });
    (processor as any).runDiagnosticValidation = jest.fn();

    const result = await (processor as any).validateApiProcessRuntimeFirst(
      { tenantId: 'tenant-1' },
      'https://oa.example.com',
      process,
      { authType: 'bearer', token: 't' },
      undefined,
    );

    expect((processor as any).runDiagnosticValidation).not.toHaveBeenCalled();
    expect(result).toEqual(expect.objectContaining({
      processCode: 'contract_apply',
      overall: 'partial',
      failureType: 'param_error',
      repairable: true,
      reason: 'preflight blocked',
    }));
  });

  it('only attempts auto repair when validation explicitly marks the result as repairable', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    expect((processor as any).shouldAttemptAutoRepair({
      processCode: 'contract_apply',
      overall: 'failed',
      failureType: 'param_error',
      repairable: false,
    })).toBe(false);

    expect((processor as any).shouldAttemptAutoRepair({
      processCode: 'contract_apply',
      overall: 'partial',
      failureType: 'param_error',
      repairable: true,
    })).toBe(true);
  });

  it('only adopts repairs that improve the validation overall tier', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    expect((processor as any).shouldAdoptRepair(
      {
        processCode: 'contract_apply',
        overall: 'failed',
      },
      {
        processCode: 'contract_apply',
        overall: 'partial',
        submit: { responseStructureValid: false },
        paramStructure: { confidence: 0.1 },
      },
    )).toBe(true);

    expect((processor as any).shouldAdoptRepair(
      {
        processCode: 'contract_apply',
        overall: 'partial',
      },
      {
        processCode: 'contract_apply',
        overall: 'partial',
        submit: { responseStructureValid: true },
        paramStructure: { confidence: 1 },
      },
    )).toBe(false);
  });

  it('maps platform executor mode into runtime when the uploaded flow omits it', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const definitions = (processor as any).getPageFlowDefinitions({
      authConfig: { accessMode: 'direct_link' },
      sources: [
        {
          sourceType: 'manual_page_flow',
          sourceContent: JSON.stringify({
            flows: [createRpaDefinition()],
          }),
          metadata: {
            platformConfig: {
              entryUrl: 'https://portal.example.com/sso',
              executorMode: 'browser',
            },
          },
        },
      ],
    });

    expect(definitions[0].platform).not.toHaveProperty('executorMode');
    expect(definitions[0].runtime).toMatchObject({
      executorMode: 'http',
    });
  });

  it('prefers structured raw page sources over compiled bundle sources when both exist', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const definitions = (processor as any).getPageFlowDefinitions({
      authConfig: { accessMode: 'direct_link' },
      sources: [
        {
          sourceType: 'page_source_raw',
          sourceContent: JSON.stringify({
            flows: [{
              ...createDirectLinkDefinition(),
              processCode: 'raw_leave_request',
              processName: 'Raw Leave Request',
            }],
          }),
          metadata: {
            platformConfig: {
              executorMode: 'http',
            },
          },
        },
        {
          sourceType: 'manual_page_flow',
          sourceContent: JSON.stringify({
            flows: [{
              ...createDirectLinkDefinition(),
              processCode: 'compiled_leave_request',
              processName: 'Compiled Leave Request',
            }],
          }),
          metadata: {
            platformConfig: {
              executorMode: 'browser',
            },
          },
        },
      ],
    });

    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toEqual(expect.objectContaining({
      processCode: 'raw_leave_request',
      processName: 'Raw Leave Request',
    }));
    expect(definitions[0].runtime).toEqual(expect.objectContaining({
      executorMode: 'http',
    }));
  });

  it('normalizes raw direct-link json definitions from source context without relying on compat bundles', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const definitions = (processor as any).getPageFlowDefinitions({
      authConfig: { accessMode: 'direct_link' },
      oaUrl: 'https://oa.example.com',
      sources: [
        {
          sourceType: 'page_source_raw',
          sourceContent: JSON.stringify({
            flows: [{
              processCode: 'expense_submit',
              processName: 'Expense Submit',
              actions: {
                submit: {
                  steps: [
                    { type: 'goto', value: 'https://oa.example.com/workflow/new?templateId=expense_submit' },
                    { type: 'click', target: { kind: 'text', value: '保存待发' } },
                  ],
                },
              },
              fields: [
                {
                  key: 'reason',
                  label: '事由',
                  type: 'textarea',
                  required: true,
                },
              ],
            }],
          }),
          metadata: {
            accessMode: 'direct_link',
            platformConfig: {
              businessBaseUrl: 'https://oa.example.com',
              executorMode: 'http',
            },
          },
        },
      ],
    });

    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toEqual(expect.objectContaining({
      accessMode: 'direct_link',
      sourceType: 'direct_link',
      actions: undefined,
      platform: expect.objectContaining({
        businessBaseUrl: 'https://oa.example.com',
        targetBaseUrl: 'https://oa.example.com',
        jumpUrlTemplate: 'https://oa.example.com/workflow/new?templateId=expense_submit',
      }),
      runtime: expect.objectContaining({
        executorMode: 'http',
        preflight: expect.objectContaining({
          steps: expect.arrayContaining([
            expect.objectContaining({ type: 'goto', value: 'https://oa.example.com/workflow/new?templateId=expense_submit' }),
            expect.objectContaining({ builtin: 'capture_form_submit' }),
          ]),
        }),
        networkSubmit: expect.objectContaining({
          url: '{{preflight.submitCapture.action}}',
          completionKind: 'draft',
        }),
      }),
    }));
  });

  it('parses structured text guides directly from raw page sources when no compiled bundle exists', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const definitions = (processor as any).getPageFlowDefinitions({
      authConfig: { accessMode: 'direct_link' },
      oaUrl: 'https://oa.example.com',
      sources: [
        {
          sourceType: 'page_source_raw',
          sourceContent: [
            '# 系统基本信息',
            '系统网址: https://oa.example.com',
            '入口链接: https://portal.example.com/workbench',
            '## 流程: 请假申请',
            '描述: 请假流程',
            '用户办理时需要补充的信息:',
            '- 请假原因 | 必填 | 说明: 请填写请假原因 | 示例: 家中有事',
            '办理步骤:',
            '- 访问 https://oa.example.com/leave/new',
            '- 输入 请假原因',
            '- 点击 保存待发',
          ].join('\n'),
          metadata: {
            platformConfig: {
              executorMode: 'http',
            },
          },
        },
      ],
    });

    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toEqual(expect.objectContaining({
      processName: '请假申请',
      fields: expect.arrayContaining([
        expect.objectContaining({
          label: '请假原因',
          type: 'text',
        }),
      ]),
      runtime: expect.objectContaining({
        executorMode: 'http',
      }),
    }));
    expect(definitions[0].processCode).toMatch(/^leave_request|^flow_/);
  });

  it('prefers structured guide sources over raw and compiled bundle sources', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const definitions = (processor as any).getPageFlowDefinitions({
      authConfig: { accessMode: 'direct_link' },
      sources: [
        {
          sourceType: 'page_source_structured',
          sourceContent: JSON.stringify({
            platformConfig: {
              entryUrl: 'https://portal.example.com/workbench',
            },
            flows: [{
              processCode: 'structured_leave_request',
              processName: 'Structured Leave Request',
              description: 'Structured guide flow',
              fields: [
                {
                  label: '请假事由',
                  type: 'textarea',
                  required: true,
                  example: '因病请假',
                },
              ],
              steps: [
                '访问 https://portal.example.com/workbench',
                '访问 https://portal.example.com/leave/new',
                '输入 请假事由',
                '点击 保存待发',
              ],
            }],
          }),
          metadata: {
            platformConfig: {
              executorMode: 'http',
            },
          },
        },
        {
          sourceType: 'page_source_raw',
          sourceContent: JSON.stringify({
            flows: [{
              ...createDirectLinkDefinition(),
              processCode: 'raw_leave_request',
              processName: 'Raw Leave Request',
            }],
          }),
          metadata: {
            platformConfig: {
              executorMode: 'browser',
            },
          },
        },
        {
          sourceType: 'manual_page_flow',
          sourceContent: JSON.stringify({
            flows: [{
              ...createDirectLinkDefinition(),
              processCode: 'compiled_leave_request',
              processName: 'Compiled Leave Request',
            }],
          }),
        },
      ],
    });

    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toEqual(expect.objectContaining({
      processCode: 'structured_leave_request',
      processName: 'Structured Leave Request',
    }));
  });

  it('prefers the source with stronger submit capability over raw-source priority alone', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const definitions = (processor as any).getPageFlowDefinitions({
      authConfig: { accessMode: 'direct_link' },
      oaUrl: 'https://oa.example.com',
      sources: [
        {
          sourceType: 'page_source_raw',
          sourceContent: [
            '# 系统基本信息',
            '系统网址: https://oa.example.com',
            '## 流程: 请假申请',
            '办理步骤:',
            '- 访问 https://oa.example.com/leave/new',
            '- 输入 请假原因',
            '- 点击 保存待发',
          ].join('\n'),
          metadata: {
            platformConfig: {
              executorMode: 'http',
            },
          },
        },
        {
          sourceType: 'manual_page_flow',
          sourceContent: JSON.stringify({
            flows: [{
              ...createDirectLinkDefinition(),
              processCode: 'compiled_leave_request',
              processName: 'Compiled Leave Request',
              runtime: {
                executorMode: 'http',
                preflight: {
                  steps: [
                    { type: 'goto', value: 'https://oa.example.com/leave/new' },
                    { type: 'evaluate', builtin: 'capture_form_submit' },
                  ],
                },
                networkSubmit: {
                  url: 'https://oa.example.com/api/leave/submit',
                  method: 'POST',
                  bodyMode: 'form',
                  body: {
                    reason: '{{reason}}',
                  },
                },
                networkStatus: {
                  url: 'https://oa.example.com/api/leave/status',
                  method: 'GET',
                },
              },
            }],
          }),
          metadata: {},
        },
      ],
    });

    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toEqual(expect.objectContaining({
      processCode: 'compiled_leave_request',
      processName: 'Compiled Leave Request',
    }));
  });

  it('prefers runtime flow definition artifacts over source parsing results', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const definitions = (processor as any).getPageFlowDefinitions({
      authConfig: { accessMode: 'direct_link' },
      artifacts: [
        {
          id: 'artifact-1',
          bootstrapJobId: 'job-1',
          roundNo: 0,
          artifactType: 'flow_definition',
          artifactKey: 'flow_definition:artifact_leave_request',
          producerAgent: 'modeling_agent',
          status: 'active',
          createdAt: new Date('2026-04-26T01:00:00.000Z'),
          updatedAt: new Date('2026-04-26T01:00:00.000Z'),
          content: {
            processCode: 'artifact_leave_request',
            processName: 'Artifact Leave Request',
            sourceType: 'page_source_structured',
            definition: {
              ...createDirectLinkDefinition(),
              processCode: 'artifact_leave_request',
              processName: 'Artifact Leave Request',
            },
          },
        },
      ],
      sources: [
        {
          sourceType: 'page_source_raw',
          sourceContent: JSON.stringify({
            flows: [{
              ...createDirectLinkDefinition(),
              processCode: 'raw_leave_request',
              processName: 'Raw Leave Request',
            }],
          }),
          metadata: {
            platformConfig: {
              executorMode: 'http',
            },
          },
        },
      ],
    });

    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toEqual(expect.objectContaining({
      processCode: 'artifact_leave_request',
      processName: 'Artifact Leave Request',
    }));
  });

  it('treats runtime-compilable raw page sources as page_flow_only even when no compat bundle exists', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const mode = (processor as any).getBootstrapMode({
      sources: [
        {
          sourceType: 'page_source_raw',
          sourceContent: [
            '# 全局',
            '系统网址: https://oa.example.com',
            '## 流程: 请假申请',
            '流程编码: leave_request',
            '办理步骤:',
            '- 访问 https://oa.example.com/leave/new',
            '- 输入 请假原因',
            '- 点击 保存待发',
          ].join('\n'),
        },
      ],
    });

    expect(mode).toBe('page_flow_only');
  });

  it('builds synthetic RPA submit and status endpoints from definitions', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const processes = (processor as any).buildProcessesFromPageFlowDefinitions([createRpaDefinition()]);

    expect(processes).toHaveLength(1);
    expect(processes[0].endpoints).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'RPA', category: 'submit', path: 'rpa://expense_submit/submit' }),
        expect.objectContaining({ method: 'RPA', category: 'status_query', path: 'rpa://expense_submit/status' }),
      ]),
    );
  });

  it('builds synthetic URL endpoints from direct-link network runtime definitions', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const processes = (processor as any).buildProcessesFromPageFlowDefinitions([createDirectLinkDefinition()]);

    expect(processes).toHaveLength(1);
    expect(processes[0].endpoints).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'URL', category: 'submit', path: 'url://leave_request/submit' }),
      ]),
    );
  });

  it('synthesizes direct-link network submit from capture_form_submit when runtime omits explicit networkSubmit', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const definitions = (processor as any).getPageFlowDefinitions({
      authConfig: { accessMode: 'direct_link' },
      sources: [
        {
          sourceType: 'manual_page_flow',
          sourceContent: JSON.stringify({
            flows: [{
              processCode: 'leave_request_capture_only',
              processName: '请假申请',
              accessMode: 'direct_link',
              sourceType: 'direct_link',
              metadata: {
                accessMode: 'direct_link',
                sourceType: 'direct_link',
              },
              fields: [{
                key: 'reason',
                label: '请假事由',
                type: 'textarea',
                required: true,
              }],
              runtime: {
                preflight: {
                  steps: [
                    {
                      type: 'evaluate',
                      builtin: 'capture_form_submit',
                      options: {
                        output: {
                          captureKey: 'submitCapture',
                          fieldsKey: 'submitFields',
                          bodyModeKey: 'submitBodyMode',
                          originKey: 'submitOrigin',
                        },
                      },
                    },
                  ],
                },
              },
            }],
          }),
          metadata: {},
        },
      ],
    });

    expect(definitions[0].runtime).toMatchObject({
      networkSubmit: {
        url: '{{preflight.submitCapture.action}}',
        method: '{{preflight.submitCapture.method}}',
        bodyMode: '{{preflight.submitBodyMode}}',
        body: {
          source: 'preflight.submitFields',
        },
      },
    });

    const processes = (processor as any).buildProcessesFromPageFlowDefinitions(definitions);
    expect(processes).toHaveLength(1);
    expect(processes[0].endpoints).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ method: 'URL', category: 'submit', path: 'url://leave_request_capture_only/submit' }),
      ]),
    );
  });

  it('does not treat direct-link browser submit steps as rpa endpoints without network submit runtime', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const processes = (processor as any).buildProcessesFromPageFlowDefinitions([{
      processCode: 'leave_request_browser_only',
      processName: '请假申请',
      accessMode: 'direct_link',
      sourceType: 'direct_link',
      metadata: {
        accessMode: 'direct_link',
        sourceType: 'direct_link',
      },
      actions: {
        submit: {
          steps: [{ type: 'click', target: { kind: 'text', value: '提交' } }],
        },
      },
    }]);

    expect(processes).toHaveLength(1);
    expect(processes[0].endpoints).toEqual([]);
  });

  it('prefers the final business jump URL over the portal entry URL when resolving connector baseUrl', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const baseUrl = (processor as any).resolveBaseUrl({
      oaUrl: 'https://sz.xpu.edu.cn',
      openApiUrl: null,
      authConfig: {
        platformConfig: {
          entryUrl: 'https://sz.xpu.edu.cn/#/home?component=thirdScreen',
        },
      },
      sources: [
        {
          sourceType: 'manual_page_flow',
          sourceContent: JSON.stringify({
            flows: [{
              ...createRpaDefinition(),
              platform: {
                entryUrl: 'https://sz.xpu.edu.cn/#/home?component=thirdScreen',
                jumpUrlTemplate: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=newColl',
              },
            }],
          }),
          metadata: {},
        },
      ],
    });

    expect(baseUrl).toBe('https://oa2023.xpu.edu.cn');
  });

  it('uses explicit businessBaseUrl before any portal or jump URL hints', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    const baseUrl = (processor as any).resolveBaseUrl({
      oaUrl: 'https://sz.xpu.edu.cn',
      openApiUrl: null,
      authConfig: {
        platformConfig: {
          entryUrl: 'https://sz.xpu.edu.cn/#/home?component=thirdScreen',
          businessBaseUrl: 'https://oa2023.xpu.edu.cn',
        },
      },
      sources: [
        {
          sourceType: 'manual_page_flow',
          sourceContent: JSON.stringify({
            flows: [{
              ...createRpaDefinition(),
              platform: {
                entryUrl: 'https://sz.xpu.edu.cn/#/home?component=thirdScreen',
                jumpUrlTemplate: 'https://other.example.com/workflow/new',
              },
            }],
          }),
          metadata: {},
        },
      ],
    });

    expect(baseUrl).toBe('https://oa2023.xpu.edu.cn');
  });


  it('uses shared system inference to rank auth probing before fallback guesses', async () => {
    const prisma = {
      bootstrapJob: {
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const processor = new BootstrapProcessor(prisma as any);

    (processor as any).systemInferenceEngine = {
      infer: jest.fn().mockResolvedValue({
        preferredAuthType: 'apikey',
        oaType: 'openapi',
        authCandidates: [
          {
            type: 'apikey',
            confidence: 0.91,
            reason: 'security scheme suggests Authorization header token',
            headerName: 'Authorization',
            headerPrefix: 'Bearer ',
          },
        ],
        authHint: {
          type: 'apikey',
          headerName: 'Authorization',
          headerPrefix: 'Bearer ',
        },
        loginEndpoints: [
          {
            method: 'POST',
            path: '/gateway/session/create',
            confidence: 0.84,
            reason: 'observed in api doc',
          },
        ],
        noAuthProbeTargets: ['https://oa.example.edu.cn/api/process/list'],
        systemShape: {
          oaType: 'openapi',
          interactionModel: 'api',
          portalBridgeSuspected: false,
          confidence: 0.8,
          reason: 'structured api evidence present',
        },
        signals: ['structured API evidence'],
        source: 'mixed',
        llmSucceeded: true,
      }),
    };

    const probeNoAuth = jest.spyOn(processor as any, 'probeNoAuth').mockResolvedValue(null);
    const buildNoAuthProbeTargets = jest.spyOn(processor as any, 'buildNoAuthProbeTargets');
    const probeTokenHeaders = jest.spyOn(processor as any, 'probeTokenHeaders').mockResolvedValue({
      authType: 'apikey',
      headerName: 'Authorization',
      headerPrefix: 'Bearer ',
    });
    const probeLogin = jest.spyOn(processor as any, 'probeLogin').mockResolvedValue(null);
    const updateAuthConfig = jest.spyOn(processor as any, 'updateAuthConfig').mockResolvedValue(undefined);

    await (processor as any).runAuthProbing(
      {
        id: 'job-auth-1',
        tenantId: 'tenant-1',
        oaUrl: 'https://oa.example.edu.cn',
        openApiUrl: 'https://oa.example.edu.cn/openapi.json',
        authConfig: {
          token: 'masked-token',
        },
      },
      [],
      JSON.stringify({
        openapi: '3.0.0',
        paths: {
          '/gateway/session/create': { post: { summary: 'Create session' } },
        },
      }),
    );

    expect((processor as any).systemInferenceEngine.infer).toHaveBeenCalled();
    expect(probeNoAuth).toHaveBeenCalledWith(['https://oa.example.edu.cn/api/process/list']);
    expect(buildNoAuthProbeTargets).not.toHaveBeenCalled();
    expect(probeTokenHeaders).toHaveBeenCalledWith(
      'https://oa.example.edu.cn',
      'masked-token',
      expect.arrayContaining([
        expect.objectContaining({
          type: 'apikey',
          headerName: 'Authorization',
          headerPrefix: 'Bearer ',
        }),
      ]),
    );
    expect(probeLogin).not.toHaveBeenCalled();
    expect(updateAuthConfig).toHaveBeenCalledWith(
      'job-auth-1',
      expect.objectContaining({
        authType: 'apikey',
        headerName: 'Authorization',
      }),
      expect.any(Array),
    );
  });

  it('publishes form-page connectors and rpa execution modes for RPA-only jobs', async () => {
    const { prisma, connectorUpsert, processTemplateCreate, tx } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    await (processor as any).runCompiling(
      {
        id: 'job-1',
        tenantId: 'tenant-1',
        name: 'Expense Connector',
        oaUrl: 'https://portal.example.com',
        openApiUrl: null,
        authConfig: { bootstrapMode: 'page_flow_only' },
        sources: [
          {
            sourceType: 'manual_page_flow',
            sourceContent: JSON.stringify({ flows: [createRpaDefinition()] }),
            metadata: {},
          },
        ],
      },
      [
        {
          processCode: 'expense_submit',
          processName: 'Expense Submit',
          category: 'rpa',
          description: 'Expense submit flow',
          endpoints: [
            {
              name: 'Expense Submit submit',
              method: 'RPA',
              path: 'rpa://expense_submit/submit',
              description: 'Submit',
              category: 'submit',
              parameters: [{ name: 'amount', type: 'string', required: true, description: 'Amount', in: 'body' }],
              responseMapping: { success: 'success', data: 'data' },
              bodyTemplate: { kind: 'rpa_submit' },
            },
            {
              name: 'Expense Submit status',
              method: 'RPA',
              path: 'rpa://expense_submit/status',
              description: 'Query status',
              category: 'status_query',
              parameters: [{ name: 'submissionId', type: 'string', required: true, description: 'Submission ID', in: 'body' }],
              responseMapping: { success: 'success', data: 'data' },
              bodyTemplate: { kind: 'rpa_status_query' },
            },
          ],
        },
      ],
      [
        {
          processCode: 'expense_submit',
          overall: 'passed',
          reason: 'Validation passed',
          endpointChecks: [],
        },
      ],
      'PUBLISHED',
      [],
    );

    expect(connectorUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ oaType: 'form-page' }),
      update: expect.objectContaining({ oaType: 'form-page' }),
    }));
    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        maxWait: BOOTSTRAP_PUBLISH_TRANSACTION_MAX_WAIT_MS,
        timeout: BOOTSTRAP_PUBLISH_TRANSACTION_TIMEOUT_MS,
      }),
    );

    expect(tx.mCPTool.upsert).not.toHaveBeenCalled();
    expect(processTemplateCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        uiHints: expect.objectContaining({
          runtimeManifest: expect.objectContaining({
            version: 1,
            capabilities: {
              submit: ['vision'],
              queryStatus: ['vision'],
            },
            definition: expect.objectContaining({ processCode: 'expense_submit' }),
          }),
          executionModes: {
            submit: ['rpa'],
            queryStatus: ['rpa'],
          },
          pageFlowDefinition: expect.objectContaining({ processCode: 'expense_submit' }),
          validationResult: expect.objectContaining({
            status: 'passed',
            checkedMode: 'bootstrap_validation',
          }),
        }),
      }),
    }));
  });

  it('publishes runtime-verified selectors into page-flow execution steps', async () => {
    const { processTemplateCreate, tx } = createTxMocks();
    const processor = new BootstrapProcessor({ $transaction: jest.fn(async (callback: any) => callback(tx)) } as any);
    const createdAt = new Date();
    const definition = {
      processCode: 'generic_form',
      processName: 'Generic Form',
      accessMode: 'direct_link',
      sourceType: 'direct_link',
      fields: [
        {
          key: 'description',
          label: '事项说明',
          type: 'text',
          required: true,
        },
      ],
      runtime: {
        preflight: {
          steps: [
            {
              type: 'input',
              fieldKey: 'description',
              target: { kind: 'text', value: '事项说明', label: '事项说明' },
            },
            {
              type: 'evaluate',
              builtin: 'capture_form_submit',
              options: {
                fieldMappings: [
                  {
                    fieldKey: 'description',
                    fieldType: 'text',
                    target: { label: '事项说明' },
                  },
                ],
              },
            },
          ],
        },
        networkSubmit: {
          url: '{{preflight.submitCapture.action}}',
          method: '{{preflight.submitCapture.method}}',
        },
      },
    };

    await (processor as any).runCompiling(
      {
        id: 'job-runtime-contract',
        tenantId: 'tenant-1',
        name: 'Runtime Contract Connector',
        oaUrl: 'https://portal.example.com',
        authConfig: { bootstrapMode: 'page_flow_only' },
        sources: [
          {
            sourceType: 'manual_page_flow',
            sourceContent: JSON.stringify({ flows: [definition] }),
            metadata: {},
          },
        ],
        artifacts: [
          {
            id: 'flow-definition-artifact',
            bootstrapJobId: 'job-runtime-contract',
            roundNo: 0,
            artifactType: 'flow_definition',
            artifactKey: 'flow_definition:generic_form',
            status: 'active',
            producerAgent: 'modeling_agent',
            content: {
              processCode: 'generic_form',
              definition,
            },
            createdAt,
            updatedAt: createdAt,
          },
          {
            id: 'flow-model-artifact',
            bootstrapJobId: 'job-runtime-contract',
            roundNo: 0,
            artifactType: 'flow_model_ir',
            artifactKey: 'flow_model_ir:generic_form',
            status: 'active',
            producerAgent: 'runtime_agent',
            content: {
              processCode: 'generic_form',
              processName: 'Generic Form',
              fieldSemantics: [
                {
                  fieldKey: 'description',
                  label: '事项说明',
                  role: 'applicant_input',
                  controlType: 'text',
                  required: true,
                  editable: true,
                  contractStatus: 'runtime_verified',
                  contractEvidence: ['dom_binding'],
                  runtimeBinding: {
                    fieldKey: 'description',
                    selector: '#field-description',
                    evidence: ['dom_binding'],
                    source: 'field_outcomes',
                    filled: true,
                  },
                  confidence: 0.9,
                  sourceEvidenceRefs: ['description'],
                },
              ],
              runtimeModel: {
                statusStrategy: 'network_status',
                learnedQueryRuntime: {
                  deliveryPath: 'url',
                  matchedRecordIds: ['REQ-9001'],
                  evidenceSource: 'observed_query_execution',
                  networkStatus: {
                    url: 'https://portal.example.com/api/forms/status?requestNo={{submissionId}}',
                    method: 'POST',
                    bodyMode: 'form',
                    query: {
                      requestNo: '{{submissionId}}',
                    },
                    responseMapping: {
                      successPath: 'exists',
                      successValue: true,
                      submissionIdPath: 'record.requestNo',
                      statusPath: 'record.status',
                    },
                    completionKind: 'submitted',
                  },
                },
              },
              verificationState: {
                completenessScore: 0.95,
                unresolvedItems: [],
              },
            },
            createdAt,
            updatedAt: createdAt,
          },
        ],
      },
      [
        {
          processCode: 'generic_form',
          processName: 'Generic Form',
          category: 'generic',
          description: 'Generic form',
          endpoints: [
            {
              name: 'Generic submit',
              method: 'RPA',
              path: 'rpa://generic_form/submit',
              description: 'Submit',
              category: 'submit',
              parameters: [{ name: 'description', type: 'string', required: true, description: '事项说明', in: 'body' }],
              responseMapping: { success: 'success' },
              bodyTemplate: { kind: 'page_flow_submit' },
            },
          ],
        },
      ],
      [
        {
          processCode: 'generic_form',
          overall: 'passed',
          reason: 'Validation passed',
          endpointChecks: [],
        },
      ],
      'PUBLISHED',
      [],
    );

    const publishedDefinition = processTemplateCreate.mock.calls[0][0].data.uiHints.pageFlowDefinition;
    expect(publishedDefinition.fields[0]).toEqual(expect.objectContaining({
      selector: '#field-description',
      verification: expect.objectContaining({
        runtimeContract: expect.objectContaining({
          selector: '#field-description',
        }),
      }),
    }));
    expect(publishedDefinition.runtime.preflight.steps[0]).toEqual(expect.objectContaining({
      selector: '#field-description',
      target: {
        kind: 'selector',
        value: '#field-description',
        label: '事项说明',
      },
    }));
    expect(publishedDefinition.runtime.preflight.steps[1].options.fieldMappings[0].target).toEqual(expect.objectContaining({
      label: '事项说明',
      selector: '#field-description',
    }));
    expect(publishedDefinition.runtime.networkStatus).toEqual(expect.objectContaining({
      url: 'https://portal.example.com/api/forms/status?requestNo={{submissionId}}',
      method: 'POST',
      bodyMode: 'form',
      completionKind: 'submitted',
      query: {
        requestNo: '{{submissionId}}',
      },
      responseMapping: expect.objectContaining({
        successPath: 'exists',
        submissionIdPath: 'record.requestNo',
        statusPath: 'record.status',
      }),
    }));
  });

  it('publishes hybrid connectors and mixed execution modes when both API and RPA exist', async () => {
    const { prisma, connectorUpsert, processTemplateCreate, tx } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    await (processor as any).runCompiling(
      {
        id: 'job-2',
        tenantId: 'tenant-1',
        name: 'Expense Hybrid Connector',
        oaUrl: 'https://portal.example.com',
        openApiUrl: 'https://portal.example.com/openapi.json',
        authConfig: { bootstrapMode: 'hybrid' },
        sources: [
          {
            sourceType: 'manual_page_flow',
            sourceContent: JSON.stringify({ flows: [createRpaDefinition()] }),
            metadata: {},
          },
          {
            sourceType: 'openapi',
            sourceContent: '{"openapi":"3.0.0","paths":{}}',
            metadata: {},
          },
        ],
      },
      [
        {
          processCode: 'expense_submit',
          processName: 'Expense Submit',
          category: 'expense',
          description: 'Expense submit flow',
          endpoints: [
            {
              name: 'Submit expense',
              method: 'POST',
              path: '/api/expenses',
              description: 'Submit',
              category: 'submit',
              parameters: [{ name: 'amount', type: 'string', required: true, description: 'Amount', in: 'body' }],
              responseMapping: { success: 'success', data: 'data', id: 'data.id' },
              bodyTemplate: { amount: '{{amount}}' },
            },
            {
              name: 'Get expense status',
              method: 'GET',
              path: '/api/expenses/{id}',
              description: 'Status',
              category: 'status_query',
              parameters: [{ name: 'id', type: 'string', required: true, description: 'ID', in: 'path' }],
              responseMapping: { success: 'success', data: 'data', status: 'data.status' },
            },
          ],
        },
      ],
      [
        {
          processCode: 'expense_submit',
          overall: 'passed',
          reason: 'Validation passed',
          endpointChecks: [],
        },
      ],
      'PUBLISHED',
      [],
    );

    expect(connectorUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ oaType: 'hybrid' }),
      update: expect.objectContaining({ oaType: 'hybrid' }),
    }));

    expect(tx.mCPTool.upsert).toHaveBeenCalled();
    expect(processTemplateCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        uiHints: expect.objectContaining({
          runtimeManifest: expect.objectContaining({
            capabilities: {
              submit: ['api', 'vision'],
              queryStatus: ['api', 'vision'],
            },
          }),
          executionModes: {
            submit: ['api', 'rpa'],
            queryStatus: ['api', 'rpa'],
          },
        }),
      }),
    }));
  });

  it('publishes direct-link bootstrap flows with url execution modes without forcing a completion kind', async () => {
    const { prisma, processTemplateCreate } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    await (processor as any).runCompiling(
      {
        id: 'job-4',
        tenantId: 'tenant-1',
        name: 'XPU OA',
        oaUrl: 'https://oa2023.xpu.edu.cn',
        openApiUrl: null,
        authConfig: { accessMode: 'direct_link', bootstrapMode: 'page_flow_only' },
        sources: [
          {
            sourceType: 'manual_page_flow',
            sourceContent: JSON.stringify({ flows: [createDirectLinkDefinition()] }),
            metadata: {},
          },
        ],
      },
      [
        {
          processCode: 'leave_request',
          processName: '请假申请',
          category: 'rpa',
          description: 'XPU leave request',
          endpoints: [
            {
              name: '请假申请 submit',
              method: 'RPA',
              path: 'url://leave_request/submit',
              description: 'Submit through URL runtime',
              category: 'submit',
              parameters: [
                {
                  name: 'reason',
                  type: 'string',
                  required: true,
                  description: '请假事由',
                  in: 'body',
                },
              ],
              responseMapping: { success: 'success', data: 'data' },
              bodyTemplate: { kind: 'url_submit' },
            },
          ],
        },
      ],
      [
        {
          processCode: 'leave_request',
          overall: 'passed',
          reason: 'Direct-link flow validated with submit-only capability',
          endpointChecks: [],
        },
      ],
      'PUBLISHED',
      [],
    );

    expect(processTemplateCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        uiHints: expect.objectContaining({
          runtimeManifest: expect.objectContaining({
            capabilities: {
              submit: ['url'],
              queryStatus: [],
            },
          }),
          executionModes: {
            submit: ['url'],
            queryStatus: [],
          },
          validationResult: expect.objectContaining({
            status: 'passed',
            checkedMode: 'bootstrap_validation',
          }),
          pageFlowDefinition: expect.objectContaining({ processCode: 'leave_request' }),
        }),
      }),
    }));

    const uiHints = processTemplateCreate.mock.calls[0][0].data.uiHints;
    expect(uiHints.runtimeManifest.definition.runtime.networkSubmit.completionKind).toBeUndefined();
    expect(uiHints.pageFlowDefinition.runtime.networkSubmit.completionKind).toBeUndefined();
    const captureStep = uiHints.pageFlowDefinition.runtime.preflight.steps.find(
      (step: any) => step.builtin === 'capture_form_submit',
    );
    expect(captureStep?.options?.completionKind).toBeUndefined();
  });

  it('preserves direct-link source field type and options when publishing schema fields', async () => {
    const { prisma, processTemplateCreate } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);

    await (processor as any).runCompiling(
      {
        id: 'job-4b',
        tenantId: 'tenant-1',
        name: 'Seal OA',
        oaUrl: 'https://oa.example.com',
        openApiUrl: null,
        authConfig: { accessMode: 'direct_link', bootstrapMode: 'page_flow_only' },
        sources: [
          {
            sourceType: 'manual_page_flow',
            sourceContent: JSON.stringify({ flows: [createDirectLinkChoiceDefinition()] }),
            metadata: {},
          },
        ],
      },
      [
        {
          processCode: 'seal_apply',
          processName: '用印申请',
          category: 'rpa',
          description: 'Seal submit',
          endpoints: [
            {
              name: '用印申请 submit',
              method: 'RPA',
              path: 'url://seal_apply/submit',
              description: 'Submit through URL runtime',
              category: 'submit',
              parameters: [
                {
                  name: 'fileSummary',
                  type: 'string',
                  required: true,
                  description: '文件类型、名称及份数',
                  in: 'body',
                },
                {
                  name: 'sealType',
                  type: 'checkbox',
                  required: true,
                  description: '用印类型 | 说明: 选择本次需要办理的印章类型',
                  in: 'body',
                },
              ],
              responseMapping: { success: 'success', data: 'data' },
              bodyTemplate: { kind: 'url_submit' },
            },
          ],
        },
      ],
      [
        {
          processCode: 'seal_apply',
          overall: 'passed',
          reason: 'Direct-link flow validated with submit-only capability',
          endpointChecks: [],
        },
      ],
      'PUBLISHED',
      [],
    );

    expect(processTemplateCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        schema: {
          fields: expect.arrayContaining([
            expect.objectContaining({
              key: 'sealType',
              label: '用印类型',
              type: 'checkbox',
              required: true,
              multiple: true,
              options: [
                { label: '党委公章', value: '党委公章' },
                { label: '学校公章', value: '学校公章' },
              ],
            }),
          ]),
        },
      }),
    }));
  });

  it('infers shared oauth backend login and portal discovery metadata for cross-origin direct-link connectors', async () => {
    const { prisma, connectorUpsert, tx } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);
    const originalClientId = process.env.AUTH_OAUTH2_CLIENT_ID;
    const originalPrivateKey = process.env.AUTH_OAUTH2_PRIVATE_KEY;
    const originalBaseUrl = process.env.AUTH_OAUTH2_BASE_URL;
    const originalLoginUrl = process.env.AUTH_OAUTH2_LOGIN_URL;
    const originalAccountField = process.env.AUTH_OAUTH2_ACCOUNT_FIELD;

    process.env.AUTH_OAUTH2_CLIENT_ID = 'shared-client-id';
    process.env.AUTH_OAUTH2_PRIVATE_KEY = 'shared-private-key';
    process.env.AUTH_OAUTH2_BASE_URL = 'https://sz.xpu.edu.cn';
    delete process.env.AUTH_OAUTH2_LOGIN_URL;
    delete process.env.AUTH_OAUTH2_ACCOUNT_FIELD;

    try {
      await (processor as any).runCompiling(
        {
          id: 'job-5',
          tenantId: 'tenant-1',
          name: 'XPU OA',
          oaUrl: 'https://oa2023.xpu.edu.cn',
          openApiUrl: null,
          authConfig: { accessMode: 'direct_link', bootstrapMode: 'page_flow_only' },
          sources: [
            {
              sourceType: 'manual_page_flow',
              sourceContent: JSON.stringify({ flows: [createDirectLinkDefinition()] }),
              metadata: {},
            },
          ],
        },
        [
          {
            processCode: 'leave_request',
            processName: '请假申请',
            category: 'rpa',
            description: 'XPU leave request',
            endpoints: [
              {
                name: '请假申请 submit',
                method: 'RPA',
                path: 'url://leave_request/submit',
                description: 'Submit through URL runtime',
                category: 'submit',
                parameters: [
                  {
                    name: 'reason',
                    type: 'string',
                    required: true,
                    description: '请假事由',
                    in: 'body',
                  },
                ],
                responseMapping: { success: 'success', data: 'data' },
                bodyTemplate: { kind: 'url_submit' },
              },
            ],
          },
        ],
        [
          {
            processCode: 'leave_request',
            overall: 'passed',
            reason: 'Validation passed',
            endpointChecks: [],
          },
        ],
        'PUBLISHED',
        [],
      );
    } finally {
      if (originalClientId === undefined) delete process.env.AUTH_OAUTH2_CLIENT_ID;
      else process.env.AUTH_OAUTH2_CLIENT_ID = originalClientId;
      if (originalPrivateKey === undefined) delete process.env.AUTH_OAUTH2_PRIVATE_KEY;
      else process.env.AUTH_OAUTH2_PRIVATE_KEY = originalPrivateKey;
      if (originalBaseUrl === undefined) delete process.env.AUTH_OAUTH2_BASE_URL;
      else process.env.AUTH_OAUTH2_BASE_URL = originalBaseUrl;
      if (originalLoginUrl === undefined) delete process.env.AUTH_OAUTH2_LOGIN_URL;
      else process.env.AUTH_OAUTH2_LOGIN_URL = originalLoginUrl;
      if (originalAccountField === undefined) delete process.env.AUTH_OAUTH2_ACCOUNT_FIELD;
      else process.env.AUTH_OAUTH2_ACCOUNT_FIELD = originalAccountField;
    }

    expect(connectorUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        authConfig: expect.objectContaining({
          accessMode: 'direct_link',
          bootstrapMode: 'page_flow_only',
          authType: 'cookie',
          platformConfig: expect.objectContaining({
            entryUrl: 'https://sz.xpu.edu.cn/',
            businessBaseUrl: 'https://oa2023.xpu.edu.cn',
            targetBaseUrl: 'https://oa2023.xpu.edu.cn',
            oaBackendLogin: expect.objectContaining({
              enabled: true,
              loginUrl: 'https://sz.xpu.edu.cn/auth2/api/v1/login',
              clientIdEnv: 'AUTH_OAUTH2_CLIENT_ID',
              privateKeyEnv: 'AUTH_OAUTH2_PRIVATE_KEY',
              accountField: 'username',
            }),
            authDiscovery: expect.objectContaining({
              mode: 'portal_token_bridge',
              portalUrl: 'https://sz.xpu.edu.cn/',
              businessBaseUrl: 'https://oa2023.xpu.edu.cn',
            }),
          }),
        }),
      }),
    }));
    expect(tx.bootstrapJob.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        authConfig: expect.objectContaining({
          platformConfig: expect.objectContaining({
            oaBackendLogin: expect.objectContaining({
              loginUrl: 'https://sz.xpu.edu.cn/auth2/api/v1/login',
            }),
          }),
        }),
      }),
    }));
  });

  it('keeps explicit backend login settings when direct-link connector auth has already been configured', async () => {
    const { prisma, connectorUpsert } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);
    const originalClientId = process.env.AUTH_OAUTH2_CLIENT_ID;
    const originalPrivateKey = process.env.AUTH_OAUTH2_PRIVATE_KEY;
    const originalBaseUrl = process.env.AUTH_OAUTH2_BASE_URL;

    process.env.AUTH_OAUTH2_CLIENT_ID = 'shared-client-id';
    process.env.AUTH_OAUTH2_PRIVATE_KEY = 'shared-private-key';
    process.env.AUTH_OAUTH2_BASE_URL = 'https://sz.xpu.edu.cn';

    try {
      await (processor as any).runCompiling(
        {
          id: 'job-6',
          tenantId: 'tenant-1',
          name: 'XPU OA',
          oaUrl: 'https://oa2023.xpu.edu.cn',
          openApiUrl: null,
          authConfig: {
            accessMode: 'direct_link',
            bootstrapMode: 'page_flow_only',
            platformConfig: {
              oaBackendLogin: {
                enabled: true,
                loginUrl: 'https://custom.example.com/whitelist/login',
                accountField: 'email',
              },
            },
          },
          sources: [
            {
              sourceType: 'manual_page_flow',
              sourceContent: JSON.stringify({ flows: [createDirectLinkDefinition()] }),
              metadata: {},
            },
          ],
        },
        [
          {
            processCode: 'leave_request',
            processName: '请假申请',
            category: 'rpa',
            description: 'XPU leave request',
            endpoints: [
              {
                name: '请假申请 submit',
                method: 'RPA',
                path: 'url://leave_request/submit',
                description: 'Submit through URL runtime',
                category: 'submit',
                parameters: [],
                responseMapping: { success: 'success', data: 'data' },
                bodyTemplate: { kind: 'url_submit' },
              },
            ],
          },
        ],
        [
          {
            processCode: 'leave_request',
            overall: 'passed',
            reason: 'Validation passed',
            endpointChecks: [],
          },
        ],
        'PUBLISHED',
        [],
      );
    } finally {
      if (originalClientId === undefined) delete process.env.AUTH_OAUTH2_CLIENT_ID;
      else process.env.AUTH_OAUTH2_CLIENT_ID = originalClientId;
      if (originalPrivateKey === undefined) delete process.env.AUTH_OAUTH2_PRIVATE_KEY;
      else process.env.AUTH_OAUTH2_PRIVATE_KEY = originalPrivateKey;
      if (originalBaseUrl === undefined) delete process.env.AUTH_OAUTH2_BASE_URL;
      else process.env.AUTH_OAUTH2_BASE_URL = originalBaseUrl;
    }

    expect(connectorUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        authConfig: expect.objectContaining({
          platformConfig: expect.objectContaining({
            oaBackendLogin: expect.objectContaining({
              loginUrl: 'https://custom.example.com/whitelist/login',
              accountField: 'email',
            }),
          }),
        }),
      }),
    }));
  });

  it('keeps delegated auth settings on the connector while moving runtime secrets into secret storage', async () => {
    const { prisma, connectorUpsert, tx } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);
    const envKey = 'BOOTSTRAP_SECRET_CONNECTOR_1';

    delete process.env[envKey];

    await (processor as any).runCompiling(
      {
        id: 'job-3',
        tenantId: 'tenant-1',
        name: 'Delegated Connector',
        oaUrl: 'https://portal.example.com',
        openApiUrl: null,
        authConfig: {
          authType: 'oauth2',
          bootstrapMode: 'page_flow_only',
          accessToken: 'bootstrap-access-token',
          delegatedAuth: {
            enabled: true,
            mode: 'mock',
            headerName: 'x-delegated-token',
            scope: 'expense:submit',
          },
          platformConfig: {
            entryUrl: 'https://portal.example.com/sso',
            targetSystem: 'expense-oa',
            serviceToken: 'platform-service-token',
          },
        },
        sources: [
          {
            sourceType: 'manual_page_flow',
            sourceContent: JSON.stringify({ flows: [createRpaDefinition()] }),
            metadata: {},
          },
        ],
      },
      [
        {
          processCode: 'expense_submit',
          processName: 'Expense Submit',
          category: 'rpa',
          description: 'Expense submit flow',
          endpoints: [
            {
              name: 'Expense Submit submit',
              method: 'RPA',
              path: 'rpa://expense_submit/submit',
              description: 'Submit',
              category: 'submit',
              parameters: [{ name: 'amount', type: 'string', required: true, description: 'Amount', in: 'body' }],
              responseMapping: { success: 'success', data: 'data' },
              bodyTemplate: { kind: 'rpa_submit' },
            },
          ],
        },
      ],
      [
        {
          processCode: 'expense_submit',
          overall: 'passed',
          reason: 'Validation passed',
          endpointChecks: [],
        },
      ],
      'PUBLISHED',
      [],
    );

    expect(connectorUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        authConfig: {
          authType: 'oauth2',
          bootstrapMode: 'page_flow_only',
          delegatedAuth: {
            enabled: true,
            mode: 'mock',
            headerName: 'x-delegated-token',
            scope: 'expense:submit',
          },
          platformConfig: {
            entryUrl: 'https://portal.example.com/sso',
            targetSystem: 'expense-oa',
          },
        },
      }),
      update: expect.objectContaining({
        authConfig: {
          authType: 'oauth2',
          bootstrapMode: 'page_flow_only',
          delegatedAuth: {
            enabled: true,
            mode: 'mock',
            headerName: 'x-delegated-token',
            scope: 'expense:submit',
          },
          platformConfig: {
            entryUrl: 'https://portal.example.com/sso',
            targetSystem: 'expense-oa',
          },
        },
      }),
    }));
    expect(tx.connectorSecretRef.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { connectorId: 'connector-1' },
    }));
    expect(JSON.parse(process.env[envKey] || '{}')).toEqual({
      accessToken: 'bootstrap-access-token',
      platformConfig: {
        serviceToken: 'platform-service-token',
      },
    });

    delete process.env[envKey];
  });

  it('persists a user-facing failure reason when no business process is identified', async () => {
    const userFacingReason = '未从你提供的初始化材料中识别出可办理的业务流程。请检查文档或模板是否包含流程名称、办理步骤、提交接口/提交动作，以及必要的字段说明。';
    const bootstrapJobUpdate = jest.fn().mockResolvedValue({});
    const prisma = {
      bootstrapJob: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'job-empty',
          tenantId: 'tenant-1',
          status: 'CREATED',
          queueJobId: null,
          oaUrl: 'http://127.0.0.1:8000/',
          openApiUrl: null,
          authConfig: {},
          sources: [{
            sourceType: 'openapi',
            sourceContent: JSON.stringify({
              openapi: '3.0.0',
              paths: {
                '/api/health': {
                  get: {
                    summary: 'Health',
                  },
                },
              },
            }),
          }],
        }),
        update: bootstrapJobUpdate,
      },
      bootstrapReport: {
        create: jest.fn().mockResolvedValue({ id: 'report-1' }),
        findUnique: jest.fn().mockResolvedValue({ evidence: [] }),
        update: jest.fn().mockResolvedValue({}),
      },
      adapterBuild: {
        create: jest.fn().mockResolvedValue({}),
      },
    };

    const processor = new BootstrapProcessor(prisma as any);
    (processor as any).apiAnalyzer.execute = jest.fn().mockResolvedValue({
      success: true,
      data: {
        processes: [],
        totalEndpoints: 0,
      },
    });

    const result = await processor.handleBootstrap({
      data: {
        jobId: 'job-empty',
      },
    } as any);

    expect(result).toEqual({
      success: false,
      reason: 'no_business_processes',
    });
    expect(bootstrapJobUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'job-empty' },
      data: expect.objectContaining({
        status: 'FAILED',
        lastError: userFacingReason,
        stalledReason: userFacingReason,
      }),
    }));
  });

  it('fails bootstrap when the pre-publish runtime gate is unavailable instead of falling back to legacy publishing', async () => {
    const bootstrapOrchestrator = {
      initializeContext: jest.fn().mockResolvedValue(undefined),
      runRuntimeValidationRound: jest.fn().mockRejectedValue(new Error('critic unavailable')),
      recordRuntimeOutcome: jest.fn().mockResolvedValue(undefined),
    };
    const prisma = {
      bootstrapJob: {
        update: jest.fn().mockResolvedValue({}),
      },
      bootstrapReport: {
        create: jest.fn().mockResolvedValue({ id: 'report-1' }),
      },
    };
    const processor = new BootstrapProcessor(prisma as any, bootstrapOrchestrator as any);
    const jobRecord = {
      id: 'job-runtime-gate',
      tenantId: 'tenant-1',
      status: 'CREATED',
      queueJobId: null,
      sources: [],
      authConfig: {},
    };
    const parsedProcesses = [createApiProcess()];

    (processor as any).loadBootstrapJob = jest.fn().mockResolvedValue(jobRecord);
    (processor as any).shouldSkipQueuedExecution = jest.fn().mockReturnValue({ skip: false });
    (processor as any).startJobHeartbeat = jest.fn().mockReturnValue(() => undefined);
    (processor as any).touchJobHeartbeat = jest.fn().mockResolvedValue(undefined);
    (processor as any).transitionState = jest.fn().mockResolvedValue(undefined);
    (processor as any).runDiscovery = jest.fn().mockResolvedValue(null);
    (processor as any).runParsing = jest.fn().mockResolvedValue(parsedProcesses);
    (processor as any).isPageFlowOnlyBootstrap = jest.fn().mockReturnValue(true);
    (processor as any).buildPageFlowValidationSummary = jest.fn().mockResolvedValue({
      validationResults: [{
        processCode: 'contract_apply',
        overall: 'passed',
        repairable: false,
      }],
      passedProcesses: parsedProcesses,
      passedCount: 1,
      partialCount: 0,
      failedCount: 0,
    });
    (processor as any).runNormalization = jest.fn().mockResolvedValue(undefined);
    (processor as any).runCompiling = jest.fn().mockResolvedValue(undefined);
    (processor as any).appendReportEvidence = jest.fn().mockResolvedValue(undefined);
    (processor as any).buildBootstrapFlowModels = jest.fn().mockReturnValue([]);
    (processor as any).shouldSkipBootstrapValidation = jest.fn().mockReturnValue(false);

    await expect(processor.handleBootstrap({
      data: {
        jobId: 'job-runtime-gate',
      },
    } as any)).rejects.toThrow('Bootstrap runtime gate failed for job-runtime-gate: critic unavailable');

    expect(bootstrapOrchestrator.runRuntimeValidationRound).toHaveBeenCalled();
    expect((processor as any).runCompiling).not.toHaveBeenCalled();
    expect(bootstrapOrchestrator.recordRuntimeOutcome).toHaveBeenCalledWith(expect.objectContaining({
      bootstrapJobId: 'job-runtime-gate',
      finalStatus: 'FAILED',
      reason: 'Bootstrap runtime gate failed for job-runtime-gate: critic unavailable',
    }));
  });

  it('does not treat explicitly skipped runtime validation as a successful publish result', async () => {
    const bootstrapOrchestrator = {
      initializeContext: jest.fn().mockResolvedValue(undefined),
      runRuntimeValidationRound: jest.fn(),
      recordRuntimeOutcome: jest.fn().mockResolvedValue(undefined),
    };
    const bootstrapJobUpdate = jest.fn().mockResolvedValue({});
    const prisma = {
      bootstrapJob: {
        update: bootstrapJobUpdate,
      },
      bootstrapReport: {
        create: jest.fn().mockResolvedValue({ id: 'report-1' }),
        findUnique: jest.fn().mockResolvedValue({ evidence: [] }),
        update: jest.fn().mockResolvedValue({}),
      },
      adapterBuild: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    const processor = new BootstrapProcessor(prisma as any, bootstrapOrchestrator as any);
    const jobRecord = {
      id: 'job-skip-validation',
      tenantId: 'tenant-1',
      status: 'CREATED',
      queueJobId: null,
      sources: [],
      authConfig: {},
    };
    const parsedProcesses = [createApiProcess()];

    (processor as any).loadBootstrapJob = jest.fn().mockResolvedValue(jobRecord);
    (processor as any).shouldSkipQueuedExecution = jest.fn().mockReturnValue({ skip: false });
    (processor as any).startJobHeartbeat = jest.fn().mockReturnValue(() => undefined);
    (processor as any).touchJobHeartbeat = jest.fn().mockResolvedValue(undefined);
    const transitionState = jest.fn().mockResolvedValue(undefined);
    (processor as any).transitionState = transitionState;
    (processor as any).runDiscovery = jest.fn().mockResolvedValue(null);
    (processor as any).runParsing = jest.fn().mockResolvedValue(parsedProcesses);
    (processor as any).isPageFlowOnlyBootstrap = jest.fn().mockReturnValue(true);
    (processor as any).buildPageFlowValidationSummary = jest.fn();
    (processor as any).runValidation = jest.fn();
    (processor as any).runSelfHealing = jest.fn();
    (processor as any).runNormalization = jest.fn().mockResolvedValue(undefined);
    (processor as any).runCompiling = jest.fn().mockResolvedValue(undefined);
    (processor as any).disableArtifactsForFailedProcesses = jest.fn().mockResolvedValue(undefined);
    (processor as any).appendReportEvidence = jest.fn().mockResolvedValue(undefined);
    (processor as any).buildBootstrapFlowModels = jest.fn().mockReturnValue([]);
    (processor as any).shouldSkipBootstrapValidation = jest.fn().mockReturnValue(true);
    (processor as any).buildSkippedBootstrapValidationSummary = jest.fn().mockResolvedValue({
      validationResults: [{
        processCode: 'contract_apply',
        overall: 'partial',
        validationSkipped: true,
        checkedMode: 'bootstrap_validation_reserved',
        repairable: false,
        reason: '初始化校验未执行：当前配置关闭了真实 runtime 校验，流程不能视为验证通过。',
        endpointChecks: [],
      }],
      passedProcesses: [],
      passedCount: 0,
      partialCount: 1,
      failedCount: 0,
    });

    await expect(processor.handleBootstrap({
      data: {
        jobId: 'job-skip-validation',
      },
    } as any)).resolves.toEqual({
      success: false,
      reason: 'validation_failed',
    });

    expect((processor as any).buildPageFlowValidationSummary).not.toHaveBeenCalled();
    expect((processor as any).runValidation).not.toHaveBeenCalled();
    expect((processor as any).runSelfHealing).not.toHaveBeenCalled();
    expect(bootstrapOrchestrator.runRuntimeValidationRound).not.toHaveBeenCalled();
    expect((processor as any).buildSkippedBootstrapValidationSummary).toHaveBeenCalledWith(
      jobRecord,
      parsedProcesses,
      'report-1',
    );
    expect((processor as any).runCompiling).not.toHaveBeenCalled();
    expect(transitionState).toHaveBeenCalledWith('job-skip-validation', 'VALIDATION_FAILED', expect.any(Object));
  });

  it('fails bootstrap early when runtime initialization context cannot be created', async () => {
    const bootstrapOrchestrator = {
      initializeContext: jest.fn().mockRejectedValue(new Error('artifact storage unavailable')),
      runRuntimeValidationRound: jest.fn(),
      recordRuntimeOutcome: jest.fn().mockResolvedValue(undefined),
    };
    const prisma = {
      bootstrapJob: {
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const processor = new BootstrapProcessor(prisma as any, bootstrapOrchestrator as any);
    const jobRecord = {
      id: 'job-runtime-init',
      tenantId: 'tenant-1',
      status: 'CREATED',
      queueJobId: null,
      sources: [],
      authConfig: {},
    };

    (processor as any).loadBootstrapJob = jest.fn().mockResolvedValue(jobRecord);
    (processor as any).shouldSkipQueuedExecution = jest.fn().mockReturnValue({ skip: false });
    (processor as any).startJobHeartbeat = jest.fn().mockReturnValue(() => undefined);
    (processor as any).touchJobHeartbeat = jest.fn().mockResolvedValue(undefined);
    (processor as any).transitionState = jest.fn().mockResolvedValue(undefined);
    (processor as any).runDiscovery = jest.fn().mockResolvedValue(null);

    await expect(processor.handleBootstrap({
      data: {
        jobId: 'job-runtime-init',
      },
    } as any)).rejects.toThrow('Bootstrap runtime initialization failed for job-runtime-init: artifact storage unavailable');

    expect((processor as any).runDiscovery).not.toHaveBeenCalled();
    expect(bootstrapOrchestrator.runRuntimeValidationRound).not.toHaveBeenCalled();
    expect(bootstrapOrchestrator.recordRuntimeOutcome).toHaveBeenCalledWith(expect.objectContaining({
      bootstrapJobId: 'job-runtime-init',
      finalStatus: 'FAILED',
      reason: 'Bootstrap runtime initialization failed for job-runtime-init: artifact storage unavailable',
    }));
  });

  it('records only actually blocked flows in runtime outcome when batch publishing is globally blocked', async () => {
    const bootstrapOrchestrator = {
      initializeContext: jest.fn().mockResolvedValue(undefined),
      runRuntimeValidationRound: jest.fn().mockResolvedValue({
        runtimeEvidence: {
          processFindings: [],
        },
        decision: {
          decision: 'retry',
          publishable: false,
          reason: 'mixed batch blocked',
          missingEvidence: [],
          nextAction: 'continue_runtime_validation',
          publishableFlowCodes: [],
          runtimeReachableFlowCodes: ['flow_passed'],
          contractIncompleteFlowCodes: [],
          blockedFlowCodes: ['flow_blocked'],
          criticReports: [
            {
              processCode: 'flow_passed',
              processName: '已通过流程',
              publishable: true,
              publishRisk: 'medium',
              blockedReasons: [],
              missingEvidence: [],
              unresolvedItems: [],
              completenessScore: 0.95,
              recommendedNextAction: 'publish',
            },
            {
              processCode: 'flow_blocked',
              processName: '阻断流程',
              publishable: false,
              publishRisk: 'high',
              blockedReasons: ['still blocked'],
              missingEvidence: [],
              unresolvedItems: [],
              completenessScore: 0.4,
              recommendedNextAction: 'continue_runtime_validation',
            },
          ],
        },
        runtimeContract: {
          contractVersion: 'runtime_execution_contract.v1',
          contractSource: 'runtime_compile_contract',
          publishableFlowCodes: [],
          runtimeReachableFlowCodes: ['flow_passed'],
          contractIncompleteFlowCodes: [],
          blockedFlowCodes: ['flow_blocked'],
          flowContracts: [],
          flowExecutionContracts: [],
        },
        publishableFlowCodes: [],
        runtimeReachableFlowCodes: ['flow_passed'],
        contractIncompleteFlowCodes: [],
        blockedFlowCodes: ['flow_blocked'],
      }),
      recordRuntimeOutcome: jest.fn().mockResolvedValue(undefined),
    };
    const prisma = {
      bootstrapJob: {
        update: jest.fn().mockResolvedValue({}),
      },
      bootstrapReport: {
        create: jest.fn().mockResolvedValue({ id: 'report-mixed-batch' }),
        findUnique: jest.fn().mockResolvedValue({ evidence: [] }),
        update: jest.fn().mockResolvedValue({}),
      },
      adapterBuild: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    const processor = new BootstrapProcessor(prisma as any, bootstrapOrchestrator as any);
    const parsedProcesses = [
      {
        ...createApiProcess(),
        processCode: 'flow_passed',
        processName: '已通过流程',
      },
      {
        ...createApiProcess(),
        processCode: 'flow_blocked',
        processName: '阻断流程',
      },
    ];
    const jobRecord = {
      id: 'job-mixed-batch',
      tenantId: 'tenant-1',
      status: 'CREATED',
      queueJobId: null,
      sources: [],
      authConfig: {
        accessMode: 'direct_link',
        bootstrapMode: 'page_flow_only',
      },
    };

    (processor as any).loadBootstrapJob = jest.fn().mockResolvedValue(jobRecord);
    (processor as any).shouldSkipQueuedExecution = jest.fn().mockReturnValue({ skip: false });
    (processor as any).startJobHeartbeat = jest.fn().mockReturnValue(() => undefined);
    (processor as any).touchJobHeartbeat = jest.fn().mockResolvedValue(undefined);
    (processor as any).transitionState = jest.fn().mockResolvedValue(undefined);
    (processor as any).runDiscovery = jest.fn().mockResolvedValue(null);
    (processor as any).runParsing = jest.fn().mockResolvedValue(parsedProcesses);
    (processor as any).isPageFlowOnlyBootstrap = jest.fn().mockReturnValue(true);
    (processor as any).buildPageFlowValidationSummary = jest.fn().mockResolvedValue({
      validationResults: [
        {
          processCode: 'flow_passed',
          overall: 'passed',
          repairable: false,
          reason: 'ok',
        },
        {
          processCode: 'flow_blocked',
          overall: 'partial',
          repairable: false,
          reason: 'still blocked',
        },
      ],
      passedProcesses: [parsedProcesses[0]],
      passedCount: 1,
      partialCount: 1,
      failedCount: 0,
    });
    (processor as any).runNormalization = jest.fn().mockResolvedValue(undefined);
    (processor as any).runCompiling = jest.fn().mockResolvedValue(undefined);
    (processor as any).appendReportEvidence = jest.fn().mockResolvedValue(undefined);
    (processor as any).appendRuntimeGateReportEvidence = jest.fn().mockResolvedValue(undefined);
    (processor as any).buildBootstrapFlowModels = jest.fn().mockReturnValue([]);
    (processor as any).shouldSkipBootstrapValidation = jest.fn().mockReturnValue(false);
    (processor as any).disableArtifactsForFailedProcesses = jest.fn().mockResolvedValue(undefined);

    await expect(processor.handleBootstrap({
      data: {
        jobId: 'job-mixed-batch',
      },
    } as any)).resolves.toEqual({
      success: false,
      reason: 'validation_failed',
    });

    expect(bootstrapOrchestrator.recordRuntimeOutcome).toHaveBeenCalledWith(expect.objectContaining({
      bootstrapJobId: 'job-mixed-batch',
      finalStatus: 'VALIDATION_FAILED',
      failedProcessCodes: ['flow_blocked'],
      publishedCount: 0,
      publishableFlowCodes: [],
      runtimeReachableFlowCodes: ['flow_passed'],
      contractIncompleteFlowCodes: [],
      blockedFlowCodes: ['flow_blocked'],
    }));
  });

  it('persists incremental page-flow validation progress while validating flows', async () => {
    const prisma = {
      bootstrapJob: {
        update: jest.fn().mockResolvedValue({}),
      },
      bootstrapReport: {
        findUnique: jest.fn().mockResolvedValue({ evidence: [] }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const artifactService = {
      createArtifact: jest.fn().mockResolvedValue({}),
    };
    const processor = new BootstrapProcessor(prisma as any, undefined, artifactService as any);
    const processes = [
      {
        processCode: 'field_submit',
        processName: '字段提交',
        endpoints: [],
      },
    ];
    const bootstrapJob = {
      id: 'job-progress-1',
      artifacts: [],
    };
    const definition = {
      processCode: 'field_submit',
      processName: '字段提交',
      fields: [
        { key: 'mainText', label: '主文本', type: 'text', required: true },
      ],
      runtime: {
        preflight: { steps: [{ type: 'goto', value: 'https://oa.example.com/form' }] },
        networkSubmit: { url: 'https://oa.example.com/api/saveDraft', method: 'POST' },
      },
    };
    const flowModel = {
      processCode: 'field_submit',
      processName: '字段提交',
      fieldSemantics: [
        {
          fieldKey: 'mainText',
          label: '主文本',
          role: 'applicant_input',
          controlType: 'text',
          required: true,
          multiple: false,
          stage: 'launch',
          contractStatus: 'semantic_only',
          sourceEvidenceRefs: ['主文本'],
        },
      ],
      verificationState: {
        completenessScore: 0.5,
      },
    };

    (processor as any).buildBootstrapFlowModels = jest.fn().mockReturnValue([flowModel]);
    (processor as any).getPageFlowDefinitions = jest.fn().mockReturnValue([definition]);
    (processor as any).inferPageFlowKind = jest.fn().mockReturnValue('url');
    (processor as any).runInlineRuntimeProbeValidation = jest.fn().mockResolvedValue({
      overall: 'passed',
      reason: '系统已自动实测通过',
      runtimeFieldContracts: [
        {
          fieldKey: 'mainText',
          label: '主文本',
          selector: '#mainText',
          evidence: ['dom_binding'],
          source: 'request_capture',
        },
      ],
      fieldContracts: [
        {
          fieldKey: 'mainText',
          label: '主文本',
          verificationStatus: 'verified',
        },
      ],
      flowBlueprint: {
        processCode: 'field_submit',
        processName: '字段提交',
        accessMode: 'page_flow',
        orderedFieldKeys: ['mainText'],
        verifiedFieldKeys: ['mainText'],
        unresolvedFieldKeys: [],
        definition: {
          processCode: 'field_submit',
          processName: '字段提交',
        },
        uiHints: {},
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'mainText',
          label: '主文本',
          required: true,
          generated: true,
          filled: true,
          evidence: ['generated_form_value', 'runtime_filled_field'],
        },
      ],
      fieldProbeSummary: {
        totalFields: 1,
        hardFields: 1,
        verifiedFields: 1,
        needsProbeFields: 0,
        blockedFields: 0,
        skippedFields: 0,
        readbackVerifiedFields: 1,
        requestBoundOnlyFields: 0,
        unverifiedHardFieldKeys: [],
      },
      fieldProbeResults: [
        {
          fieldKey: 'mainText',
          label: '主文本',
          required: true,
          probeStatus: 'verified',
          readbackVerified: true,
          requestBound: false,
          systemResolved: false,
          readonlyResolved: false,
          evidence: ['dom_binding', 'readback_verified'],
        },
      ],
      probeSummary: {
        totalAttempts: 2,
        submitAttempts: 1,
        fieldProbeAttempts: 0,
        statusQueryAttempts: 1,
        llmAssistUsed: false,
        confirmedBy: 'declared_query_status',
      },
      probeAttempts: [
        {
          phase: 'submit',
          strategy: 'delivery_submit',
          success: true,
        },
        {
          phase: 'status_query',
          strategy: 'declared_query_status',
          success: true,
          confirmed: true,
        },
      ],
      endpointChecks: [],
    });

    await (processor as any).buildPageFlowValidationSummary(bootstrapJob, processes, 'report-1');

    expect(prisma.bootstrapJob.update).toHaveBeenCalled();
    expect(prisma.bootstrapReport.update).toHaveBeenCalled();
    expect(artifactService.createArtifact).toHaveBeenCalledWith(expect.objectContaining({
      bootstrapJobId: 'job-progress-1',
      artifactType: 'verification_report',
      artifactKey: 'verification_report:page_flow_progress:field_submit',
    }));
    expect(artifactService.createArtifact).toHaveBeenCalledWith(expect.objectContaining({
      bootstrapJobId: 'job-progress-1',
      artifactType: 'flow_probe_task',
      artifactKey: 'flow_probe_task:field_submit',
    }));
    expect(artifactService.createArtifact).toHaveBeenCalledWith(expect.objectContaining({
      bootstrapJobId: 'job-progress-1',
      artifactType: 'field_probe',
      artifactKey: 'field_probe:field_submit:mainText',
    }));
    expect(artifactService.createArtifact).toHaveBeenCalledWith(expect.objectContaining({
      bootstrapJobId: 'job-progress-1',
      artifactType: 'field_probe',
      artifactKey: 'field_probe:field_submit:mainText:runtime_result',
      status: 'verified',
      content: expect.objectContaining({
        fieldProbe: expect.objectContaining({
          probeStatus: 'verified',
          readbackVerified: true,
        }),
        fieldContracts: expect.arrayContaining([
          expect.objectContaining({
            fieldKey: 'mainText',
          }),
        ]),
        flowBlueprint: expect.objectContaining({
          processCode: 'field_submit',
        }),
        fieldProbeSummary: expect.objectContaining({
          verifiedFields: 1,
        }),
        probeSummary: expect.objectContaining({
          totalAttempts: 2,
          fieldProbeAttempts: 0,
          confirmedBy: 'declared_query_status',
        }),
        probeAttempts: expect.arrayContaining([
          expect.objectContaining({
            phase: 'submit',
            strategy: 'delivery_submit',
          }),
          expect.objectContaining({
            phase: 'status_query',
            strategy: 'declared_query_status',
            confirmed: true,
          }),
        ]),
      }),
    }));
  });

  it('persists field probe status from runtime prober instead of trusting weak contracts', async () => {
    const prisma = {
      bootstrapJob: {
        update: jest.fn().mockResolvedValue({}),
      },
      bootstrapReport: {
        findUnique: jest.fn().mockResolvedValue({ evidence: [] }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const artifactService = {
      createArtifact: jest.fn().mockResolvedValue({}),
    };
    const processor = new BootstrapProcessor(prisma as any, undefined, artifactService as any);
    const processes = [
      {
        processCode: 'generic_flow',
        processName: 'Generic Flow',
        endpoints: [],
      },
    ];
    const bootstrapJob = {
      id: 'job-field-probe-status',
      artifacts: [],
    };
    const definition = {
      processCode: 'generic_flow',
      processName: 'Generic Flow',
      fields: [
        { key: 'field_1', label: '字段一', type: 'text', required: true },
      ],
      runtime: {
        preflight: { steps: [{ type: 'goto', value: 'https://oa.example.com/form' }] },
        networkSubmit: { url: 'https://oa.example.com/api/saveDraft', method: 'POST' },
      },
    };
    const flowModel = {
      processCode: 'generic_flow',
      processName: 'Generic Flow',
      fieldSemantics: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          role: 'applicant_input',
          controlType: 'text',
          required: true,
          multiple: false,
          stage: 'launch',
          contractStatus: 'semantic_only',
          sourceEvidenceRefs: ['字段一'],
        },
      ],
      verificationState: {
        completenessScore: 0.5,
      },
    };

    (processor as any).buildBootstrapFlowModels = jest.fn().mockReturnValue([flowModel]);
    (processor as any).getPageFlowDefinitions = jest.fn().mockReturnValue([definition]);
    (processor as any).inferPageFlowKind = jest.fn().mockReturnValue('url');
    (processor as any).runInlineRuntimeProbeValidation = jest.fn().mockResolvedValue({
      overall: 'partial',
      failureType: 'param_error',
      reason: 'field needs probe',
      runtimeFieldContracts: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          selector: '#field_1',
          requestFieldName: 'field0001',
          evidence: ['dom_binding', 'request_binding'],
          source: 'resolved_field_mappings',
        },
      ],
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          required: true,
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
      fieldProbeSummary: {
        totalFields: 1,
        hardFields: 1,
        verifiedFields: 0,
        needsProbeFields: 1,
        blockedFields: 0,
        skippedFields: 0,
        readbackVerifiedFields: 0,
        requestBoundOnlyFields: 1,
        unverifiedHardFieldKeys: ['field_1'],
      },
      fieldProbeResults: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          required: true,
          probeStatus: 'needs_probe',
          readbackVerified: false,
          requestBound: true,
          systemResolved: false,
          readonlyResolved: false,
          evidence: ['dom_binding', 'request_binding'],
          blockingReason: 'request_binding_without_readback',
          nextProbePlan: {
            objective: 'verify_written_value',
            needsLlm: false,
            requiredEvidence: ['readback_verified'],
          },
        },
      ],
      endpointChecks: [],
    });

    await (processor as any).buildPageFlowValidationSummary(bootstrapJob, processes, 'report-field-probe-status');

    expect(artifactService.createArtifact).toHaveBeenCalledWith(expect.objectContaining({
      bootstrapJobId: 'job-field-probe-status',
      artifactType: 'field_probe',
      artifactKey: 'field_probe:generic_flow:field_1:runtime_result',
      status: 'active',
      confidence: 0.52,
      content: expect.objectContaining({
        fieldProbe: expect.objectContaining({
          probeStatus: 'needs_probe',
          blockingReason: 'request_binding_without_readback',
        }),
        fieldProbeSummary: expect.objectContaining({
          needsProbeFields: 1,
          requestBoundOnlyFields: 1,
        }),
        contract: expect.objectContaining({
          evidence: ['dom_binding', 'request_binding'],
        }),
      }),
    }));
  });

  it('persists only field-scoped field_probe attempts in field runtime artifacts', async () => {
    const prisma = {
      bootstrapJob: {
        update: jest.fn().mockResolvedValue({}),
      },
      bootstrapReport: {
        findUnique: jest.fn().mockResolvedValue({ evidence: [] }),
        update: jest.fn().mockResolvedValue({}),
      },
    } as any;
    const artifactService = {
      createArtifact: jest.fn().mockResolvedValue({}),
    } as any;
    const processor = new BootstrapProcessor(prisma as any);
    (processor as any).bootstrapArtifactService = artifactService;

    await (processor as any).persistRuntimeFieldProbeResults({
      bootstrapJobId: 'job-field-scope',
      reportId: 'report-field-scope',
      process: {
        processCode: 'generic_flow',
        processName: '通用流程',
      },
      runtimeFieldContracts: [],
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          filled: false,
        },
      ],
      probe: {
        overall: 'partial',
        failureType: 'field_verification_incomplete',
        reason: 'still probing',
        fieldProbeSummary: {
          totalFields: 1,
          hardFields: 1,
          verifiedFields: 0,
          needsProbeFields: 1,
          blockedFields: 0,
          skippedFields: 0,
        },
        fieldProbeResults: [
          {
            fieldKey: 'field_1',
            label: '字段一',
            probeStatus: 'needs_probe',
          },
        ],
        probeAttempts: [
          {
            phase: 'submit',
            strategy: 'delivery_submit',
            success: true,
          },
          {
            phase: 'field_probe',
            strategy: 'field_evidence_evaluation',
            success: false,
            details: {
              fieldKey: 'field_1',
              label: '字段一',
            },
          },
          {
            phase: 'field_probe',
            strategy: 'field_evidence_evaluation',
            success: false,
            details: {
              fieldKey: 'field_2',
              label: '字段二',
            },
          },
        ],
      },
    });

    expect(artifactService.createArtifact).toHaveBeenCalledWith(expect.objectContaining({
      artifactKey: 'field_probe:generic_flow:field_1:runtime_result',
      content: expect.objectContaining({
        probeAttempts: [
          expect.objectContaining({
            phase: 'submit',
            strategy: 'delivery_submit',
          }),
          expect.objectContaining({
            phase: 'field_probe',
            details: expect.objectContaining({
              fieldKey: 'field_1',
            }),
          }),
        ],
      }),
    }));
    const runtimeArtifactCall = artifactService.createArtifact.mock.calls.find(
      ([arg]: any[]) => arg?.artifactKey === 'field_probe:generic_flow:field_1:runtime_result',
    );
    expect(runtimeArtifactCall?.[0]?.content?.probeAttempts).toHaveLength(2);
  });

  it('prefers final field contract truth when persisting field runtime artifacts', async () => {
    const prisma = {
      bootstrapJob: {
        update: jest.fn().mockResolvedValue({}),
      },
      bootstrapReport: {
        findUnique: jest.fn().mockResolvedValue({ evidence: [] }),
        update: jest.fn().mockResolvedValue({}),
      },
    } as any;
    const artifactService = {
      createArtifact: jest.fn().mockResolvedValue({}),
    } as any;
    const processor = new BootstrapProcessor(prisma as any);
    (processor as any).bootstrapArtifactService = artifactService;

    await (processor as any).persistRuntimeFieldProbeResults({
      bootstrapJobId: 'job-field-final-truth',
      reportId: 'report-field-final-truth',
      process: {
        processCode: 'generic_flow',
        processName: '通用流程',
      },
      runtimeFieldContracts: [],
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          filled: false,
        },
      ],
      probe: {
        fieldProbeResults: [
          {
            fieldKey: 'field_1',
            label: '字段一',
            probeStatus: 'needs_probe',
            businessVerified: false,
            readbackVerified: false,
            blockingReason: 'runtime_field_not_observed',
            runtimeAttemptCount: 0,
          },
        ],
        fieldContracts: [
          {
            fieldKey: 'field_1',
            label: '字段一',
            verificationStatus: 'verified',
            businessVerified: true,
            readbackVerified: true,
            readbackPath: 'statusResult.statusDetail.fieldReadbackEvidence.0.value',
          },
        ],
        probeAttempts: [
          {
            phase: 'field_probe',
            success: true,
            confirmed: true,
            details: {
              fieldKey: 'field_1',
              label: '字段一',
              readbackVerified: true,
              blockingReason: null,
            },
          },
        ],
      },
    });

    expect(artifactService.createArtifact).toHaveBeenCalledWith(expect.objectContaining({
      artifactKey: 'field_probe:generic_flow:field_1:runtime_result',
      content: expect.objectContaining({
        fieldProbe: expect.objectContaining({
          probeStatus: 'verified',
          businessVerified: true,
          readbackVerified: true,
          readbackPath: 'statusResult.statusDetail.fieldReadbackEvidence.0.value',
          runtimeAttemptCount: 1,
        }),
      }),
    }));
  });

  it('prefers runtime field contract truth over stale probe field contracts when persisting artifacts', async () => {
    const prisma = {
      bootstrapJob: {
        update: jest.fn().mockResolvedValue({}),
      },
      bootstrapReport: {
        findUnique: jest.fn().mockResolvedValue({ evidence: [] }),
        update: jest.fn().mockResolvedValue({}),
      },
    } as any;
    const artifactService = {
      createArtifact: jest.fn().mockResolvedValue({}),
    } as any;
    const processor = new BootstrapProcessor(prisma as any);
    (processor as any).bootstrapArtifactService = artifactService;

    await (processor as any).persistRuntimeFieldProbeResults({
      bootstrapJobId: 'job-runtime-contract-truth',
      reportId: 'report-runtime-contract-truth',
      process: {
        processCode: 'generic_flow',
        processName: '通用流程',
      },
      runtimeFieldContracts: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          verificationStatus: 'readback_verified',
          readbackVerified: true,
          readbackPath: 'statusResult.detail.fieldReadbackEvidence.0.value',
          evidence: ['dom_binding', 'readback_verified'],
          writeContract: {
            target: {
              requestFieldName: 'field0001',
            },
          },
        },
      ],
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          filled: true,
        },
      ],
      probe: {
        fieldProbeResults: [
          {
            fieldKey: 'field_1',
            label: '字段一',
            probeStatus: 'needs_probe',
            readbackVerified: false,
            businessVerified: false,
            requestVerified: false,
            requestBound: false,
            blockingReason: 'runtime_field_lacks_strong_verification',
          },
        ],
        fieldContracts: [
          {
            fieldKey: 'field_1',
            label: '字段一',
            verificationStatus: 'needs_probe',
            readbackVerified: false,
            businessVerified: false,
            requestBound: false,
          },
        ],
        probeAttempts: [
          {
            phase: 'field_probe',
            success: true,
            confirmed: true,
            details: {
              fieldKey: 'field_1',
              label: '字段一',
            },
          },
        ],
      },
    });

    expect(artifactService.createArtifact).toHaveBeenCalledWith(expect.objectContaining({
      artifactKey: 'field_probe:generic_flow:field_1:runtime_result',
      status: 'verified',
      content: expect.objectContaining({
        fieldProbe: expect.objectContaining({
          probeStatus: 'verified',
          readbackVerified: true,
          requestBound: true,
          blockingReason: null,
          readbackPath: 'statusResult.detail.fieldReadbackEvidence.0.value',
        }),
      }),
    }));
  });

  it('keeps inline page-flow runtime diagnostics and repairability in progress reports', async () => {
    const prisma = {
      bootstrapJob: {
        update: jest.fn().mockResolvedValue({}),
      },
      bootstrapReport: {
        findUnique: jest.fn().mockResolvedValue({ evidence: [] }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const artifactService = {
      createArtifact: jest.fn().mockResolvedValue({}),
    };
    const processor = new BootstrapProcessor(prisma as any, undefined, artifactService as any);
    const processes = [
      {
        processCode: 'generic_flow',
        processName: 'Generic Flow',
        endpoints: [],
      },
    ];
    const bootstrapJob = {
      id: 'job-progress-diagnostics',
      artifacts: [],
    };
    const definition = {
      processCode: 'generic_flow',
      processName: 'Generic Flow',
      accessMode: 'direct_link',
      fields: [
        { key: 'mainText', label: 'Main Text', type: 'text', required: true },
      ],
      runtime: {
        preflight: { steps: [{ type: 'goto', value: 'https://oa.example.com/form' }] },
        networkSubmit: { url: 'https://oa.example.com/api/saveDraft', method: 'POST' },
      },
    };

    (processor as any).buildBootstrapFlowModels = jest.fn().mockReturnValue([]);
    (processor as any).getPageFlowDefinitions = jest.fn().mockReturnValue([definition]);
    (processor as any).inferPageFlowKind = jest.fn().mockReturnValue('url');
    (processor as any).runInlineRuntimeProbeValidation = jest.fn().mockResolvedValue({
      overall: 'failed',
      reason: '系统自动试跑超时：超过 120 秒仍未完成，当前停留在 page_flow_submit_started',
      failureType: 'probe_timeout',
      repairable: true,
      diagnostics: {
        stage: 'page_flow_submit_started',
        stages: [
          { stage: 'received', at: '2026-05-11T00:00:00.000Z' },
          { stage: 'page_flow_submit_started', at: '2026-05-11T00:00:01.000Z' },
        ],
        details: {
          reason: 'runtime_probe_timeout',
          timedOutStage: 'page_flow_submit_started',
        },
      },
      endpointChecks: [
        {
          endpointName: 'Generic Flow submit',
          category: 'submit',
          method: 'URL',
          path: 'inline://generic_flow/submit',
          status: 'failed',
          checkedWith: 'system_submit_probe',
          reachable: true,
          usable: false,
          failureType: 'probe_timeout',
          reason: '系统自动试跑超时：超过 120 秒仍未完成，当前停留在 page_flow_submit_started',
        },
      ],
    });

    await (processor as any).buildPageFlowValidationSummary(bootstrapJob, processes, 'report-diagnostics');

    const completedProgressCall = artifactService.createArtifact.mock.calls.find((call: any[]) => {
      const payload = call[0];
      return payload?.artifactType === 'verification_report'
        && payload?.artifactKey === 'verification_report:page_flow_progress:generic_flow'
        && payload?.content?.stage === 'completed';
    });
    expect(completedProgressCall).toBeTruthy();
    expect(completedProgressCall[0].content.validationResults[0]).toEqual(expect.objectContaining({
      processCode: 'generic_flow',
      failureType: 'probe_timeout',
      repairable: true,
      diagnostics: expect.objectContaining({
        stage: 'page_flow_submit_started',
        details: expect.objectContaining({
          reason: 'runtime_probe_timeout',
        }),
      }),
    }));
  });

  it('uses semantic audit noise keys to downgrade non-executable fields before runtime probing', async () => {
    const prisma = {
      bootstrapJob: {
        update: jest.fn().mockResolvedValue({}),
      },
      bootstrapReport: {
        findUnique: jest.fn().mockResolvedValue({ evidence: [] }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const artifactService = {
      createArtifact: jest.fn().mockResolvedValue({}),
    };
    const processor = new BootstrapProcessor(prisma as any, undefined, artifactService as any);
    const createdAt = new Date('2026-05-10T00:00:00.000Z');
    const bootstrapJob = {
      id: 'job-semantic-audit-1',
      artifacts: [
        {
          id: 'artifact-definition',
          bootstrapJobId: 'job-semantic-audit-1',
          roundNo: 0,
          artifactType: 'flow_definition',
          artifactKey: 'flow_definition:generic_flow',
          status: 'active',
          producerAgent: 'modeling_agent',
          content: {
            processCode: 'generic_flow',
            definition: {
              processCode: 'generic_flow',
              processName: 'Generic Flow',
              fields: [
                { key: 'real_value', label: 'Real Value', type: 'text', required: true, role: 'applicant_input' },
                { key: 'guidance_value', label: 'Guidance Value', type: 'text', required: true, role: 'applicant_input' },
              ],
              runtime: {
                preflight: {
                  steps: [
                    { type: 'goto', value: 'https://oa.example.com/generic' },
                    {
                      type: 'input',
                      fieldKey: 'real_value',
                      value: '真实字段',
                    },
                    { type: 'input', fieldKey: 'guidance_value', value: '说明字段' },
                    {
                      type: 'evaluate',
                      builtin: 'capture_form_submit',
                      options: {
                        fieldMappings: [
                          {
                            fieldKey: 'real_value',
                            fieldType: 'text',
                            target: { label: 'Real Value' },
                          },
                          {
                            fieldKey: 'guidance_value',
                            fieldType: 'text',
                            target: { label: 'Guidance Value' },
                          },
                        ],
                      },
                    },
                  ],
                },
                networkSubmit: { url: 'https://oa.example.com/generic/save', method: 'POST' },
              },
            },
          },
          createdAt,
          updatedAt: createdAt,
        },
        {
          id: 'artifact-model',
          bootstrapJobId: 'job-semantic-audit-1',
          roundNo: 0,
          artifactType: 'flow_model_ir',
          artifactKey: 'flow_model_ir:generic_flow',
          status: 'active',
          producerAgent: 'modeling_agent',
          content: {
            processCode: 'generic_flow',
            processName: 'Generic Flow',
            fieldSemantics: [
              {
                fieldKey: 'real_value',
                label: 'Real Value',
                role: 'applicant_input',
                controlType: 'text',
                required: true,
                multiple: false,
                editable: true,
                stage: 'launch',
                contractStatus: 'semantic_only',
                confidence: 0.8,
                sourceEvidenceRefs: ['real_value'],
              },
              {
                fieldKey: 'guidance_value',
                label: 'Guidance Value',
                role: 'instruction',
                controlType: 'text',
                required: false,
                multiple: false,
                editable: false,
                stage: 'launch',
                contractStatus: 'semantic_only',
                confidence: 0.8,
                sourceEvidenceRefs: ['guidance_value'],
              },
            ],
            tableSchemas: [],
            branchRules: [],
            verificationState: {
              completenessScore: 0.6,
              unresolvedItems: [],
            },
          },
          createdAt,
          updatedAt: createdAt,
        },
        {
          id: 'artifact-audit',
          bootstrapJobId: 'job-semantic-audit-1',
          roundNo: 0,
          artifactType: 'semantic_audit',
          artifactKey: 'semantic_audit:generic_flow',
          status: 'active',
          producerAgent: 'modeling_agent',
          content: {
            processCode: 'generic_flow',
            processName: 'Generic Flow',
            confirmedFieldKeys: ['real_value'],
            suspectedFieldKeys: [],
            suspectedTableIds: [],
            suspectedBranchIds: [],
            noiseFieldKeys: ['guidance_value'],
            unresolvedItems: [
              {
                issueId: 'field:noisy:guidance_value',
                category: 'field',
                severity: 'medium',
                fieldKey: 'guidance_value',
                message: 'Guidance Value is explanatory text, not applicant input.',
              },
            ],
            notes: [],
          },
          createdAt,
          updatedAt: createdAt,
        },
      ],
    };
    const processes = [
      {
        processCode: 'generic_flow',
        processName: 'Generic Flow',
        endpoints: [],
      },
    ];

    const definitions = (processor as any).getPageFlowDefinitions(bootstrapJob);
    const mergedField = definitions[0].fields.find((field: any) => field.key === 'guidance_value');
    expect(mergedField).toEqual(expect.objectContaining({
      role: 'instruction',
      required: false,
      verification: expect.objectContaining({ status: 'excluded' }),
    }));
    const [flowModel] = (processor as any).buildBootstrapFlowModels(bootstrapJob);
    expect(flowModel.fieldSemantics.find((field: any) => field.fieldKey === 'guidance_value')).toEqual(expect.objectContaining({
      role: 'instruction',
      required: false,
      editable: false,
    }));
    expect(flowModel.launchContext.launchFieldKeys).not.toContain('guidance_value');
    expect(flowModel.verificationState.semanticOnlyFieldCount).toBe(1);
    expect(flowModel.verificationState.unresolvedItems).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ fieldKey: 'guidance_value' }),
    ]));
    expect(definitions[0].runtime?.preflight?.steps || []).toEqual(
      expect.not.arrayContaining([
        expect.objectContaining({ fieldKey: 'guidance_value' }),
      ]),
    );
    const captureStep = (definitions[0].runtime?.preflight?.steps || [])
      .find((step: any) => step.builtin === 'capture_form_submit');
    expect(captureStep?.options?.fieldMappings).toEqual([
      expect.objectContaining({ fieldKey: 'real_value' }),
    ]);

    (processor as any).inferPageFlowKind = jest.fn().mockReturnValue('url');
    (processor as any).runInlineRuntimeProbeValidation = jest.fn().mockResolvedValue({
      overall: 'passed',
      reason: 'runtime passed',
      runtimeFieldContracts: [],
      declaredFieldCoverage: [],
      endpointChecks: [],
    });

    await (processor as any).buildPageFlowValidationSummary(bootstrapJob, processes, 'report-semantic-audit');

    const flowProbeTaskCall = artifactService.createArtifact.mock.calls.find((call: any[]) =>
      call[0]?.artifactType === 'flow_probe_task' && call[0]?.artifactKey === 'flow_probe_task:generic_flow',
    );
    expect(flowProbeTaskCall).toBeTruthy();
    expect(flowProbeTaskCall?.[0]?.content?.fieldQueue).toEqual([
      expect.objectContaining({ fieldKey: 'real_value' }),
    ]);

    expect(artifactService.createArtifact).toHaveBeenCalledWith(expect.objectContaining({
      bootstrapJobId: 'job-semantic-audit-1',
      artifactType: 'field_probe',
      artifactKey: 'field_probe:generic_flow:real_value',
    }));
    expect(artifactService.createArtifact).not.toHaveBeenCalledWith(expect.objectContaining({
      bootstrapJobId: 'job-semantic-audit-1',
      artifactType: 'field_probe',
      artifactKey: 'field_probe:generic_flow:guidance_value',
    }));
  });

  it('applies runtime contract overrides to artifact definitions during publishing', () => {
    const processor = new BootstrapProcessor({} as any);
    const bootstrapJob = {
      authConfig: {
        accessMode: 'direct_link',
        bootstrapMode: 'page_flow_only',
      },
      artifacts: [
        {
          artifactType: 'flow_definition',
          artifactKey: 'flow_definition:leave_apply',
          status: 'active',
          roundNo: 0,
          createdAt: new Date('2026-05-25T10:00:00.000Z'),
          content: {
            processCode: 'leave_apply',
            definition: {
              processCode: 'leave_apply',
              processName: '请假申请',
              accessMode: 'direct_link',
              sourceType: 'direct_link',
              fields: [
                {
                  key: 'start_date',
                  label: '开始日期',
                  type: 'date',
                  required: true,
                },
              ],
              runtime: {
                preflight: {
                  steps: [],
                },
              },
            },
          },
        },
      ],
    };

    const runtimeContractOverride = {
      contractVersion: 'runtime_execution_contract.v1',
      contractSource: 'runtime_compile_contract',
      publishableFlowCodes: ['leave_apply'],
      blockedFlowCodes: [],
      flowContracts: [],
      flowExecutionContracts: [
        {
          processCode: 'leave_apply',
          processName: '请假申请',
          accessMode: 'url',
          publishable: true,
          overall: 'passed',
          runtimeVerified: true,
          reason: null,
          failureType: null,
          runtimeFieldContracts: [
            {
              fieldKey: 'start_date',
              label: '开始日期',
              selector: '#field0001',
              controlFamily: 'date',
              probeStrategy: 'date_input',
              verifyStrategy: 'dom_readback',
              truthLevel: 'readback_verified',
              requestFieldName: 'field0001',
              requestPatches: [{ path: 'body.field0001', source: 'start_date' }],
              writeContract: {
                interactionDiagnostics: {
                  kind: 'date_with_format',
                  strategy: 'dom_value',
                  requestFieldName: 'field0001',
                },
              },
              evidence: ['dom_binding', 'request_binding', 'readback_verified'],
              source: 'runtime_field_contracts',
              readbackVerified: true,
              verificationStatus: 'readback_verified',
            },
          ],
          networkFieldContracts: [],
          learnedQueryRuntime: {
            deliveryPath: 'url',
            matchedRecordIds: ['REQ-1001'],
            networkStatus: {
              url: 'https://oa.example.com/query',
              method: 'POST',
              bodyMode: 'json',
            },
          },
          fieldProbeSummary: null,
          fieldProbeResults: [],
          businessRecordEvidence: {
            exists: true,
            recordIds: ['REQ-1001'],
          },
          evidenceLedger: [],
        },
      ],
      notes: [],
    };

    const definitions = (processor as any).getPageFlowDefinitions(
      bootstrapJob,
      runtimeContractOverride,
    );

    expect(definitions).toHaveLength(1);
    expect(definitions[0].runtime?.networkStatus).toEqual(expect.objectContaining({
      url: 'https://oa.example.com/query',
      method: 'POST',
    }));
    expect(definitions[0].fields[0]).toEqual(expect.objectContaining({
      key: 'start_date',
      verification: expect.objectContaining({
        status: 'runtime_verified',
        runtimeContract: expect.objectContaining({
          writeContract: expect.objectContaining({
            interactionDiagnostics: expect.objectContaining({
              kind: 'date_with_format',
              requestFieldName: 'field0001',
            }),
          }),
        }),
      }),
    }));
  });

  it('does not classify field verification incomplete as user input material error', () => {
    const { prisma } = createTxMocks();
    const processor = new BootstrapProcessor(prisma as any);
    const processes = [
      {
        processCode: 'seal_apply',
        processName: '用印申请',
      },
    ] as any;
    const summary = {
      validationResults: [
        {
          processCode: 'seal_apply',
          overall: 'partial',
          failureType: 'field_verification_incomplete',
          reason: '系统已自动试跑，但仍有声明字段未被真实覆盖。',
        },
      ],
    } as any;

    expect((processor as any).isUserInputValidationFailure(summary.validationResults[0])).toBe(false);
    expect((processor as any).toUserFacingValidationReason(summary.validationResults[0].reason))
      .toBe('系统已完成试跑，但仍有字段未完成真实写入验证');
    expect((processor as any).buildUserFacingBootstrapFailureReason(
      processes,
      summary,
      '初始化运行时校验未通过，请查看详情报告。',
    )).toBe('初始化运行时校验未通过，请查看详情报告。');
  });
});
