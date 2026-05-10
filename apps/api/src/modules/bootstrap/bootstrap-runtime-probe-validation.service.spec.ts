import { BootstrapRuntimeProbeValidationService } from './bootstrap-runtime-probe-validation.service';

describe('BootstrapRuntimeProbeValidationService', () => {
  function createDirectLinkDefinition(overrides: Record<string, any> = {}) {
    return {
      processCode: 'leave_request',
      processName: '请假申请',
      accessMode: 'direct_link',
      sourceType: 'direct_link',
      fields: [
        {
          key: 'reason',
          label: '请假事由',
          type: 'text',
          required: true,
          example: '家中有事',
          verification: {
            status: 'runtime_verified',
          },
        },
      ],
      metadata: {
        textTemplate: {
          sampleData: {
            reason: '家中有事',
          },
        },
      },
      runtime: {
        preflight: {
          steps: [
            { type: 'goto', value: 'https://oa.example.com/form/leave' },
          ],
        },
        networkSubmit: {
          url: 'https://oa.example.com/api/leave/saveDraft',
          method: 'POST',
          completionKind: 'draft',
          body: {
            source: 'preflight.submitFields',
          },
        },
      },
      ...overrides,
    };
  }

  function createService() {
    const prisma = {
      connector: {
        create: jest.fn(),
        delete: jest.fn(),
        findUnique: jest.fn(),
      },
    };
    const adapterRuntimeService = {
      resolveAuthConfigForExecution: jest.fn(),
      createApiAdapterForConnector: jest.fn(),
      destroyAdapter: jest.fn(),
    };
    const deliveryOrchestrator = {
      submit: jest.fn(),
      queryStatus: jest.fn(),
    };
    return {
      prisma,
      adapterRuntimeService,
      deliveryOrchestrator,
      service: new BootstrapRuntimeProbeValidationService(
        prisma as any,
        adapterRuntimeService as any,
        deliveryOrchestrator as any,
      ),
    };
  }

  it('converts unexpected page-flow probe exceptions into structured failed results', async () => {
    const { service, prisma, adapterRuntimeService, deliveryOrchestrator } = createService();
    prisma.connector.create.mockResolvedValue({
      id: 'connector-temp-1',
      authType: 'cookie',
      authConfig: {
        cookie: 'SESSION=abc123',
      },
    });
    prisma.connector.delete.mockResolvedValue({});
    adapterRuntimeService.resolveAuthConfigForExecution.mockResolvedValue({
      authType: 'cookie',
      cookie: 'SESSION=abc123',
    });
    deliveryOrchestrator.submit.mockRejectedValue(new Error('Synthetic runtime failure'));

    const result = await service.validateRuntime({
      tenantId: 'tenant-1',
      connectorSeed: {
        baseUrl: 'https://oa.example.com',
        authType: 'cookie',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
      },
      processCode: 'leave_request',
      processName: '请假申请',
      uiHints: {
        pageFlowDefinition: createDirectLinkDefinition(),
      },
      accessMode: 'page_flow',
    });

    expect(result).toEqual(expect.objectContaining({
      status: 'failed',
      overall: 'failed',
      checkedMode: 'system_submit_probe',
      failureType: 'unknown',
      reason: '系统自动试跑失败：Synthetic runtime failure',
    }));
    expect(result.endpointChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        category: 'submit',
        status: 'failed',
        reason: 'Synthetic runtime failure',
      }),
    ]));
  });

  it('returns a distinct auth_failed result when auth config resolution throws', async () => {
    const { service, prisma, adapterRuntimeService } = createService();
    prisma.connector.create.mockResolvedValue({
      id: 'connector-temp-1',
      authType: 'cookie',
      authConfig: {
        cookie: 'SESSION=abc123',
      },
    });
    prisma.connector.delete.mockResolvedValue({});
    adapterRuntimeService.resolveAuthConfigForExecution.mockRejectedValue(new Error('decrypt secret failed'));

    const result = await service.validateRuntime({
      tenantId: 'tenant-1',
      connectorSeed: {
        baseUrl: 'https://oa.example.com',
        authType: 'cookie',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
      },
      processCode: 'leave_request',
      processName: '请假申请',
      uiHints: {
        pageFlowDefinition: createDirectLinkDefinition(),
      },
      accessMode: 'page_flow',
    });

    expect(result).toEqual(expect.objectContaining({
      status: 'failed',
      overall: 'failed',
      checkedMode: 'system_preflight',
      failureType: 'auth_failed',
    }));
    expect(result.reason).toContain('运行时认证解析未通过');
    expect(result.reason).toContain('decrypt secret failed');
  });

  it('autofills all applicant fields in definition order during initialization runtime probe', () => {
    const { service } = createService();
    const prepared = (service as any).resolveAutoValidationFormData(createDirectLinkDefinition({
      fields: [
        {
          key: 'reason',
          label: '请假事由',
          type: 'text',
          required: true,
          example: '家中有事',
          verification: {
            status: 'runtime_verified',
          },
        },
        {
          key: 'visibleScope',
          label: '可见范围',
          type: 'text',
          required: false,
          example: '可见范围示例',
          verification: {
            status: 'semantic_only',
          },
        },
        {
          key: 'supportingFile',
          label: '补充材料',
          type: 'file',
          required: false,
          example: '材料.pdf',
          verification: {
            status: 'semantic_only',
          },
        },
      ],
      metadata: {
        textTemplate: {
          sampleData: {
            reason: '家中有事',
            visibleScope: '可见范围示例',
            supportingFile: '材料.pdf',
          },
        },
      },
    }));

    expect(prepared.formData).toEqual({
      reason: '家中有事',
      visibleScope: '可见范围示例',
    });
    expect(Object.keys(prepared.formData)).toEqual(['reason', 'visibleScope']);
    expect(prepared.attachments).toHaveLength(1);
    expect(prepared.attachments[0]).toEqual(expect.objectContaining({
      fieldKey: 'supportingFile',
      filename: '材料.pdf',
    }));
    expect(prepared.missingRequiredFields).toEqual([]);
  });

  it('treats runtime system-derived and readonly field outcomes as resolved declared fields', () => {
    const { service } = createService();
    const merged = (service as any).mergeDeclaredFieldCoverageWithRuntimeEvidence(
      [
        {
          fieldKey: 'generated_owner',
          label: '发起人',
          required: true,
          role: 'applicant_input',
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
        {
          fieldKey: 'generated_department',
          label: '所属部门',
          required: true,
          role: 'applicant_input',
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
      {
        fieldOutcomes: {
          generated_owner: {
            state: 'system_derived',
            reason: 'business system controls this value',
            controlType: 'selectPeople',
          },
          所属部门: {
            state: 'readonly',
            reason: 'resolved control is readonly',
            controlType: 'input',
          },
        },
      },
      [],
    );

    expect(merged).toEqual([
      expect.objectContaining({
        fieldKey: 'generated_owner',
        filled: true,
        evidence: expect.arrayContaining(['runtime_system_derived']),
      }),
      expect.objectContaining({
        fieldKey: 'generated_department',
        filled: true,
        evidence: expect.arrayContaining(['runtime_readonly']),
      }),
    ]);
  });

  it('classifies locator and probe timeout failures distinctly for repair routing', async () => {
    const { service, prisma, adapterRuntimeService, deliveryOrchestrator } = createService();
    prisma.connector.create.mockResolvedValue({
      id: 'connector-temp-1',
      authType: 'cookie',
      authConfig: {
        cookie: 'SESSION=abc123',
      },
    });
    prisma.connector.delete.mockResolvedValue({});
    adapterRuntimeService.resolveAuthConfigForExecution.mockResolvedValue({
      authType: 'cookie',
      cookie: 'SESSION=abc123',
    });
    deliveryOrchestrator.submit.mockResolvedValueOnce({
      packet: {
        taskId: 'task-1',
        agentType: 'url',
        success: false,
        fallbackHint: {
          shouldFallback: false,
          errorType: 'page_flow_submit_failed',
          reason: 'Unable to build locator for browser element adhoc-field_1',
        },
        evidence: {
          artifactRefs: [],
          summary: 'Unable to build locator for browser element adhoc-field_1',
        },
      },
      submitResult: {
        success: false,
        errorMessage: 'Unable to build locator for browser element adhoc-field_1',
      },
    });
    deliveryOrchestrator.submit.mockResolvedValueOnce({
      packet: {
        taskId: 'task-2',
        agentType: 'url',
        success: false,
        fallbackHint: {
          shouldFallback: false,
          errorType: 'page_flow_submit_failed',
          reason: 'timeout of 300000ms exceeded',
        },
        evidence: {
          artifactRefs: [],
          summary: 'timeout of 300000ms exceeded',
        },
      },
      submitResult: {
        success: false,
        errorMessage: 'timeout of 300000ms exceeded',
      },
    });

    const commonInput = {
      tenantId: 'tenant-1',
      connectorSeed: {
        baseUrl: 'https://oa.example.com',
        authType: 'cookie',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
      },
      processCode: 'generic_request',
      processName: 'Generic Request',
      uiHints: {
        pageFlowDefinition: createDirectLinkDefinition({
          processCode: 'generic_request',
          processName: 'Generic Request',
        }),
      },
      accessMode: 'page_flow' as const,
    };

    await expect(service.validateRuntime(commonInput)).resolves.toEqual(expect.objectContaining({
      failureType: 'locator_missing',
      repairable: true,
    }));
    await expect(service.validateRuntime(commonInput)).resolves.toEqual(expect.objectContaining({
      failureType: 'probe_timeout',
      repairable: true,
    }));
  });

  it('does not pass runtime probe when submit succeeds without business record evidence', () => {
    const { service } = createService();
    const result = (service as any).buildExecutionResult({
      checkedAt: '2026-05-08T00:00:00.000Z',
      endpointChecks: [
        {
          endpointName: 'Generic submit',
          category: 'submit',
          method: 'URL',
          path: 'inline://generic/submit',
          status: 'skipped',
          checkedWith: 'system_preflight',
          reachable: true,
          usable: false,
        },
      ],
      execution: {
        packet: { success: true },
        submitResult: { success: true },
      },
      queryResult: null,
      statusAvailable: false,
      safeCompletionKind: 'draft',
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          required: true,
          generated: true,
          filled: true,
          evidence: ['generated_form_value', 'runtime_filled_field'],
        },
      ],
    });

    expect(result).toEqual(expect.objectContaining({
      status: 'blocked',
      overall: 'partial',
      failureType: 'truth_missing',
    }));
    expect(result.businessRecordEvidence).toEqual(expect.objectContaining({
      hasBusinessRecord: false,
      recordIds: [],
    }));
    expect(result.endpointChecks[0]).toEqual(expect.objectContaining({
      status: 'failed',
      usable: false,
      failureType: 'truth_missing',
    }));
  });

  it('passes runtime probe when submit returns a business record id and declared fields are filled', () => {
    const { service } = createService();
    const result = (service as any).buildExecutionResult({
      checkedAt: '2026-05-08T00:00:00.000Z',
      endpointChecks: [
        {
          endpointName: 'Generic submit',
          category: 'submit',
          method: 'URL',
          path: 'inline://generic/submit',
          status: 'skipped',
          checkedWith: 'system_preflight',
          reachable: true,
          usable: false,
        },
      ],
      execution: {
        packet: { success: true },
        submitResult: {
          success: true,
          submissionId: 'DRAFT-1001',
          metadata: {
            preflight: {
              extractedValues: {
                filledFields: {
                  field_1: true,
                },
              },
            },
          },
        },
      },
      queryResult: null,
      statusAvailable: false,
      safeCompletionKind: 'draft',
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          required: true,
          generated: true,
          filled: true,
          evidence: ['generated_form_value', 'runtime_filled_field'],
        },
      ],
    });

    expect(result).toEqual(expect.objectContaining({
      status: 'passed',
      overall: 'passed',
      failureType: undefined,
    }));
    expect(result.businessRecordEvidence).toEqual(expect.objectContaining({
      hasBusinessRecord: true,
      recordIds: ['DRAFT-1001'],
    }));
  });

  it('passes runtime probe when user-provided fields are runtime-covered and business evidence exists', () => {
    const { service } = createService();
    const result = (service as any).buildExecutionResult({
      checkedAt: '2026-05-08T00:00:00.000Z',
      endpointChecks: [
        {
          endpointName: 'Generic submit',
          category: 'submit',
          method: 'URL',
          path: 'inline://generic/submit',
          status: 'skipped',
          checkedWith: 'system_preflight',
          reachable: true,
          usable: false,
        },
      ],
      execution: {
        packet: { success: true },
        submitResult: {
          success: true,
          metadata: {
            businessRecordIds: ['DRAFT-2002'],
            preflight: {
              extractedValues: {
                filledFields: {
                  user_choice: true,
                },
              },
            },
          },
        },
      },
      queryResult: null,
      statusAvailable: false,
      safeCompletionKind: 'draft',
      declaredFieldCoverage: [
        {
          fieldKey: 'user_choice',
          label: '用户选择',
          required: true,
          generated: false,
          filled: false,
          evidence: [],
        },
      ],
    });

    expect(result).toEqual(expect.objectContaining({
      status: 'passed',
      overall: 'passed',
      failureType: undefined,
    }));
    expect(result.declaredFieldCoverage).toEqual([
      expect.objectContaining({
        fieldKey: 'user_choice',
        filled: true,
        generated: false,
        evidence: expect.arrayContaining(['runtime_filled_field']),
      }),
    ]);
  });

  it('passes runtime probe when url runtime metadata carries generic business record ids', () => {
    const { service } = createService();
    const result = (service as any).buildExecutionResult({
      checkedAt: '2026-05-08T00:00:00.000Z',
      endpointChecks: [
        {
          endpointName: 'Generic submit',
          category: 'submit',
          method: 'URL',
          path: 'inline://generic/submit',
          status: 'skipped',
          checkedWith: 'system_preflight',
          reachable: true,
          usable: false,
        },
      ],
      execution: {
        packet: { success: true },
        submitResult: {
          success: true,
          metadata: {
            businessRecordIds: ['REQ-3003'],
            preflight: {
              extractedValues: {
                filledFields: {
                  field_1: true,
                },
              },
            },
          },
        },
      },
      queryResult: null,
      statusAvailable: false,
      safeCompletionKind: 'draft',
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          required: true,
          generated: true,
          filled: true,
          evidence: ['generated_form_value', 'runtime_filled_field'],
        },
      ],
    });

    expect(result).toEqual(expect.objectContaining({
      status: 'passed',
      overall: 'passed',
    }));
    expect(result.businessRecordEvidence).toEqual(expect.objectContaining({
      hasBusinessRecord: true,
      recordIds: ['REQ-3003'],
    }));
  });

  it('merges preflight field coverage evidence even when URL network submit fails later', () => {
    const { service } = createService();
    const result = (service as any).buildExecutionResult({
      checkedAt: '2026-05-08T00:00:00.000Z',
      endpointChecks: [
        {
          endpointName: 'Generic submit',
          category: 'submit',
          method: 'URL',
          path: 'inline://generic/submit',
          status: 'skipped',
          checkedWith: 'system_preflight',
          reachable: true,
          usable: false,
        },
      ],
      execution: {
        packet: { success: false },
        submitResult: {
          success: false,
          errorMessage: 'URL network request target is empty',
          metadata: {
            mode: 'url-network',
            preflight: {
              extractedValues: {
                filledFields: {
                  field_1: true,
                },
                resolvedFieldMappings: [
                  {
                    fieldKey: 'field_1',
                    target: {
                      selector: '#field_1',
                      label: '字段一',
                    },
                  },
                ],
                submitCaptureEvents: [
                  {
                    type: 'submit',
                    action: '',
                  },
                ],
              },
            },
          },
        },
      },
      queryResult: null,
      statusAvailable: false,
      safeCompletionKind: 'draft',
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
    });

    expect(result).toEqual(expect.objectContaining({
      status: 'failed',
      overall: 'failed',
      failureType: 'unknown',
    }));
    expect(result.runtimeFieldContracts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        evidence: expect.arrayContaining(['dom_binding']),
      }),
    ]));
    expect(result.declaredFieldCoverage).toEqual([
      expect.objectContaining({
        fieldKey: 'field_1',
        filled: true,
        evidence: expect.arrayContaining(['runtime_filled_field', 'dom_binding']),
      }),
    ]);
  });
});
