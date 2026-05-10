import { ProcessToolRegistryService } from './process-tool-registry.service';

describe('ProcessToolRegistryService', () => {
  const createService = () => {
    const prisma = {
      processTemplate: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      toolRegistry: {
        findFirst: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
      },
      toolVersion: {
        findUnique: jest.fn(),
        update: jest.fn(),
        create: jest.fn(),
      },
      verificationLedger: {
        create: jest.fn(),
      },
      $transaction: jest.fn(async (operations: Array<Promise<unknown>>) => Promise.all(operations)),
    };

    return {
      prisma,
      service: new ProcessToolRegistryService(prisma as any),
    };
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('learns a callable projection from runtime evidence and removes non-bindable semantic fields', async () => {
    const { prisma, service } = createService();
    prisma.processTemplate.findUnique.mockResolvedValue({
      id: 'template-1',
      tenantId: 'tenant-1',
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: '请假申请',
      description: '请假申请',
      version: 1,
      falLevel: 'F2',
      schema: {
        fields: [
          { key: 'field_1', label: '工号', type: 'text', required: true },
          { key: 'field_2', label: '请假时间', type: 'date', required: true },
          { key: 'field_3', label: '请假事由', type: 'textarea', required: true },
          { key: 'field_4', label: '申请时间', type: 'date', required: true },
        ],
      },
      uiHints: {
        sampleInput: {
          field_1: 'cloudcam',
          field_2: '2026-05-02',
          field_3: '家中有事',
          field_4: '2026-05-02',
        },
      },
    });
    prisma.toolRegistry.findFirst.mockResolvedValue({
      id: 'registry-1',
      activeVersionId: 'version-1',
      activeVersion: {
        id: 'version-1',
        runtimeBundle: {
          accessMode: 'direct_link',
          metadata: {
            sourceType: 'manual',
          },
        },
        validationState: {
          status: 'passed',
        },
      },
    });
    prisma.processTemplate.update.mockResolvedValue({});
    prisma.toolRegistry.update.mockResolvedValue({});
    prisma.toolVersion.update.mockResolvedValue({});

    const result = await service.learnCallableProjectionFromExecution({
      templateId: 'template-1',
      execution: {
        submitResult: {
          metadata: {
            preflight: {
              extractedValues: {
                filledFields: {
                  field_1: true,
                  工号: true,
                  field_2: true,
                  请假时间: true,
                  field_3: true,
                  请假事由: true,
                  field_4: false,
                  申请时间: false,
                },
                resolvedFieldBindings: [
                  { fieldKey: 'field_1', label: '工号', selector: '#field_1' },
                  { fieldKey: 'field_2', label: '请假时间', selector: '#field_2' },
                  { fieldKey: 'field_3', label: '请假事由', selector: '#field_3' },
                ],
              },
            },
          },
        },
      },
    });

    expect(result).toEqual(expect.objectContaining({
      updated: true,
      fieldCount: 3,
      excludedFieldKeys: ['field_4'],
    }));

    expect(prisma.processTemplate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        uiHints: expect.objectContaining({
          processToolProjection: expect.objectContaining({
            callableFieldKeys: ['field_1', 'field_2', 'field_3'],
            excludedFieldKeys: ['field_4'],
            sampleInput: {
              field_1: 'cloudcam',
              field_2: '2026-05-02',
              field_3: '家中有事',
            },
          }),
        }),
      }),
    }));
    expect(prisma.toolRegistry.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        schema: expect.objectContaining({
          required: ['field_1', 'field_2', 'field_3'],
        }),
      }),
    }));
    expect(prisma.toolVersion.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        runtimeBundle: expect.objectContaining({
          sampleInput: {
            field_1: 'cloudcam',
            field_2: '2026-05-02',
            field_3: '家中有事',
          },
          schema: expect.objectContaining({
            fields: [
              expect.objectContaining({ key: 'field_1' }),
              expect.objectContaining({ key: 'field_2' }),
              expect.objectContaining({ key: 'field_3' }),
            ],
          }),
        }),
      }),
    }));
  });

  it('registers published templates with the stored callable projection when it exists', async () => {
    const { prisma, service } = createService();
    prisma.toolRegistry.findFirst.mockResolvedValue(null);
    prisma.toolRegistry.create.mockResolvedValue({
      id: 'registry-1',
    });
    prisma.toolVersion.create.mockResolvedValue({
      id: 'version-1',
      versionNo: 1,
    });
    prisma.toolRegistry.update.mockResolvedValue({});

    const result = await service.registerPublishedTemplate({
      id: 'template-1',
      tenantId: 'tenant-1',
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: '请假申请',
      description: '请假申请',
      version: 1,
      falLevel: 'F2',
      schema: {
        fields: [
          { key: 'field_1', label: '工号', type: 'text', required: true },
          { key: 'field_2', label: '请假时间', type: 'date', required: true },
          { key: 'field_4', label: '申请时间', type: 'date', required: true },
        ],
      },
      uiHints: {
        runtimeValidation: {
          runtimeEvidence: {
            passedFlowCodes: ['leave_request'],
          },
          runtimeContract: {
            publishableFlowCodes: ['leave_request'],
            blockedFlowCodes: [],
          },
        },
        sampleInput: {
          field_1: 'cloudcam',
          field_2: '2026-05-02',
          field_4: '2026-05-02',
        },
        processToolProjection: {
          schemaFields: [
            { key: 'field_1', label: '工号', type: 'text', required: true },
            { key: 'field_2', label: '请假时间', type: 'date', required: true },
          ],
          sampleInput: {
            field_1: 'cloudcam',
            field_2: '2026-05-02',
          },
          source: 'runtime_execution',
          derivedAt: '2026-05-02T13:00:00.000Z',
          callableFieldKeys: ['field_1', 'field_2'],
          excludedFieldKeys: ['field_4'],
        },
      },
    });

    expect(result.runtimeBundle.schema.fields).toHaveLength(2);
    expect(result.runtimeBundle.schema.fields.map((field) => field.key)).toEqual(['field_1', 'field_2']);
    expect(result.runtimeBundle.sampleInput).toEqual({
      field_1: 'cloudcam',
      field_2: '2026-05-02',
    });
    expect(result.runtimeBundle.runtimeValidation).toEqual({
      runtimeEvidence: {
        passedFlowCodes: ['leave_request'],
      },
      runtimeContract: {
        publishableFlowCodes: ['leave_request'],
        blockedFlowCodes: [],
      },
    });
    expect(prisma.toolRegistry.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        schema: expect.objectContaining({
          required: ['field_1', 'field_2'],
        }),
      }),
    }));
  });

  it('syncs runtime validation back into the active runtime bundle', async () => {
    const { prisma, service } = createService();
    prisma.toolRegistry.findFirst.mockResolvedValue({
      id: 'registry-1',
      activeVersionId: 'version-1',
    });
    prisma.toolVersion.findUnique.mockResolvedValue({
      runtimeBundle: {
        version: 1,
        toolKind: 'process',
        processCode: 'leave_request',
      },
    });
    prisma.toolVersion.update.mockResolvedValue({});
    prisma.verificationLedger.create.mockResolvedValue({});

    await service.syncTemplateValidation({
      id: 'template-1',
      tenantId: 'tenant-1',
      connectorId: 'connector-1',
      processCode: 'leave_request',
      uiHints: {
        runtimeValidation: {
          runtimeEvidence: {
            passedFlowCodes: ['leave_request'],
          },
        },
      },
    }, {
      status: 'passed',
      reason: 'ok',
      checkedMode: 'system_submit_probe',
      checkedAt: '2026-05-03T00:00:00.000Z',
    });

    expect(prisma.toolVersion.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        validationState: expect.objectContaining({
          status: 'passed',
        }),
        runtimeBundle: expect.objectContaining({
          runtimeValidation: expect.objectContaining({
            runtimeEvidence: expect.objectContaining({
              passedFlowCodes: ['leave_request'],
            }),
          }),
        }),
      }),
    }));
  });
});
