import { AdapterRuntimeService } from './adapter-runtime.service';

describe('AdapterRuntimeService', () => {
  const prisma = {
    bootstrapJob: {
      findFirst: jest.fn(),
    },
    connector: {
      findUnique: jest.fn(),
    },
    processTemplate: {
      findMany: jest.fn(),
    },
    mCPTool: {
      count: jest.fn(),
    },
  };
  const delegatedCredentialService = {
    resolveExecutionAuthConfig: jest.fn(),
  };
  const authBindingService = {
    resolveExecutionAuthConfig: jest.fn(),
  };
  const oaBackendLoginService = {
    resolveExecutionAuthConfig: jest.fn(),
  };

  let service: AdapterRuntimeService;

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.TEST_RUNTIME_SECRET;
    authBindingService.resolveExecutionAuthConfig.mockResolvedValue(null);
    delegatedCredentialService.resolveExecutionAuthConfig.mockResolvedValue(null);
    oaBackendLoginService.resolveExecutionAuthConfig.mockResolvedValue(null);
    prisma.connector.findUnique.mockResolvedValue({
      id: 'connector-1',
      baseUrl: 'https://oa.example.com',
      authType: 'apikey',
      authConfig: {
        token: 'connector-token',
      },
      oaType: 'openapi',
      oaVendor: 'generic',
      oaVersion: 'v1',
      healthCheckUrl: null,
      capability: null,
      secretRef: null,
    });
    prisma.processTemplate.findMany.mockResolvedValue([]);
    prisma.mCPTool.count.mockResolvedValue(0);
    service = new AdapterRuntimeService(
      prisma as any,
      delegatedCredentialService as any,
      authBindingService as any,
      oaBackendLoginService as any,
    );
  });

  it('merges nested platform secrets from env into runtime auth config', async () => {
    process.env.TEST_RUNTIME_SECRET = JSON.stringify({
      accessToken: 'top-level-token',
      platformConfig: {
        serviceToken: 'platform-service-token',
      },
    });

    const result = await service.resolveAuthConfig({
      id: 'connector-1',
      authType: 'oauth2',
      authConfig: {
        authType: 'oauth2',
        platformConfig: {
          entryUrl: 'https://portal.example.com',
          targetSystem: 'expense-oa',
        },
      },
      secretRef: {
        secretProvider: 'env',
        secretPath: 'TEST_RUNTIME_SECRET',
      },
    });

    expect(result).toEqual({
      authType: 'oauth2',
      accessToken: 'top-level-token',
      platformConfig: {
        entryUrl: 'https://portal.example.com',
        targetSystem: 'expense-oa',
        serviceToken: 'platform-service-token',
      },
    });
  });

  it('falls back to bootstrap auth and restores nested platform secrets', async () => {
    prisma.bootstrapJob.findFirst.mockResolvedValue({
      authConfig: {
        accessToken: 'fallback-token',
        platformConfig: {
          entryUrl: 'https://portal.example.com',
          targetSystem: 'expense-oa',
          serviceToken: 'fallback-service-token',
          ticketHeaderValue: 'fallback-header-value',
        },
      },
    });

    const result = await service.resolveAuthConfig({
      id: 'connector-1',
      authType: 'oauth2',
      authConfig: {
        platformConfig: {
          entryUrl: 'https://portal.example.com',
          targetSystem: 'expense-oa',
        },
      },
      secretRef: {
        secretProvider: 'env',
        secretPath: 'MISSING_SECRET',
      },
    });

    expect(result).toEqual({
      accessToken: 'fallback-token',
      platformConfig: {
        entryUrl: 'https://portal.example.com',
        targetSystem: 'expense-oa',
        serviceToken: 'fallback-service-token',
        ticketHeaderValue: 'fallback-header-value',
      },
    });
  });

  it('overrides runtime auth with resolved delegated credential during execution', async () => {
    delegatedCredentialService.resolveExecutionAuthConfig.mockResolvedValue({
      providerType: 'mock',
      authConfig: {
        accessToken: 'delegated-token',
        platformConfig: {
          serviceToken: 'delegated-service-token',
        },
      },
    });

    const result = await service.resolveAuthConfigForExecution({
      id: 'connector-1',
      authType: 'oauth2',
      authConfig: {
        username: 'alice',
        platformConfig: {
          entryUrl: 'https://portal.example.com',
        },
      },
    }, {
      tenantId: 'tenant-1',
      userId: 'user-1',
    });

    expect(delegatedCredentialService.resolveExecutionAuthConfig).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      connectorId: 'connector-1',
      userId: 'user-1',
      authType: 'oauth2',
      baseAuthConfig: {
        username: 'alice',
        platformConfig: {
          entryUrl: 'https://portal.example.com',
        },
      },
    });
    expect(result).toEqual({
      username: 'alice',
      accessToken: 'delegated-token',
      platformConfig: {
        entryUrl: 'https://portal.example.com',
        serviceToken: 'delegated-service-token',
      },
    });
  });

  it('falls back to OA backend login when no binding or delegated credential is available', async () => {
    delegatedCredentialService.resolveExecutionAuthConfig.mockResolvedValue(null);
    oaBackendLoginService.resolveExecutionAuthConfig.mockResolvedValue({
      authConfig: {
        cookie: 'XPU-SESSION=backend-login',
        platformConfig: {
          storageState: {
            cookies: [{
              name: 'XPU-SESSION',
              value: 'backend-login',
              url: 'https://sz.xpu.edu.cn',
            }],
            origins: [],
          },
        },
      },
    });

    const result = await service.resolveAuthConfigForExecution({
      id: 'connector-1',
      authType: 'cookie',
      authConfig: {
        platformConfig: {
          entryUrl: 'https://sz.xpu.edu.cn/',
          oaBackendLogin: {
            enabled: true,
          },
        },
      },
    }, {
      tenantId: 'tenant-1',
      userId: 'user-1',
    });

    expect(oaBackendLoginService.resolveExecutionAuthConfig).toHaveBeenCalledWith({
      connectorId: 'connector-1',
      authType: 'cookie',
      authConfig: {
        platformConfig: {
          entryUrl: 'https://sz.xpu.edu.cn/',
          oaBackendLogin: {
            enabled: true,
          },
        },
      },
      authScope: {
        tenantId: 'tenant-1',
        userId: 'user-1',
      },
    });
    expect(result).toEqual({
      cookie: 'XPU-SESSION=backend-login',
      platformConfig: {
        entryUrl: 'https://sz.xpu.edu.cn/',
        oaBackendLogin: {
          enabled: true,
        },
        storageState: {
          cookies: [{
            name: 'XPU-SESSION',
            value: 'backend-login',
            url: 'https://sz.xpu.edu.cn',
          }],
          origins: [],
        },
      },
    });
  });

  it('prefers template-backed api endpoints before legacy MCP tools', async () => {
    prisma.processTemplate.findMany.mockResolvedValue([
      {
        processCode: 'leave_request',
        processName: '请假申请',
        uiHints: {
          runtimeManifest: {
            version: 1,
            capabilities: {
              submit: ['api'],
              queryStatus: ['api'],
            },
            definition: {
              processCode: 'leave_request',
              processName: '请假申请',
              metadata: {
                manualApi: {
                  tools: [
                    {
                      toolName: 'leave_submit',
                      category: 'submit',
                      apiEndpoint: '/api/leave/submit',
                      httpMethod: 'POST',
                    },
                    {
                      toolName: 'leave_query',
                      category: 'query',
                      apiEndpoint: '/api/leave/status',
                      httpMethod: 'GET',
                    },
                  ],
                },
              },
            },
          },
        },
      },
    ]);

    const adapter = await service.createApiAdapterForConnector(
      'connector-1',
      [{ flowCode: 'leave_request', flowName: '请假申请' }],
      { tenantId: 'tenant-1', userId: 'user-1' },
      'template-1',
    );

    expect(prisma.processTemplate.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: 'template-1',
        connectorId: 'connector-1',
        status: 'published',
      }),
    }));
    expect(prisma.mCPTool.count).not.toHaveBeenCalled();
    expect(adapter).not.toBeNull();
    const discover = await adapter!.discover();
    expect(discover).toEqual(expect.objectContaining({
      discoveredFlows: expect.arrayContaining([
        expect.objectContaining({
          flowCode: 'leave_request',
          submitUrl: '/api/leave/submit',
          queryUrl: '/api/leave/status',
        }),
      ]),
    }));
  });

  it('supports inline api endpoints before a template has been published', async () => {
    const adapter = await service.createApiAdapterForConnector(
      'connector-1',
      [{ flowCode: 'contract_apply', flowName: '合同审批' }],
      { tenantId: 'tenant-1', userId: 'user-1' },
      undefined,
      {
        runtimeManifest: {
          version: 1,
          capabilities: {
            submit: ['api'],
            queryStatus: ['api'],
          },
          definition: {
            processCode: 'contract_apply',
            processName: '合同审批',
            metadata: {
              manualApi: {
                tools: [
                  {
                    toolName: 'contract_submit',
                    category: 'submit',
                    apiEndpoint: '/api/contract/submit',
                    httpMethod: 'POST',
                    responseMapping: {
                      success: 'success',
                      data: 'data',
                      id: 'data.id',
                    },
                  },
                  {
                    toolName: 'contract_query',
                    category: 'query',
                    apiEndpoint: '/api/contract/status',
                    httpMethod: 'GET',
                    responseMapping: {
                      status: 'data.status',
                    },
                  },
                ],
              },
            },
          },
        },
      },
    );

    expect(prisma.processTemplate.findMany).not.toHaveBeenCalled();
    expect(prisma.mCPTool.count).not.toHaveBeenCalled();
    expect(adapter).not.toBeNull();
    const discover = await adapter!.discover();
    expect(discover).toEqual(expect.objectContaining({
      discoveredFlows: expect.arrayContaining([
        expect.objectContaining({
          flowCode: 'contract_apply',
          submitUrl: '/api/contract/submit',
          queryUrl: '/api/contract/status',
        }),
      ]),
    }));
  });
});
