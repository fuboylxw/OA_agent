import { BootstrapRuntimeFieldProbeExecutorService } from './bootstrap-runtime-field-probe-executor.service';
import { BootstrapRuntimeProberService } from './bootstrap-runtime-prober.service';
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
    const runtimeProber = new BootstrapRuntimeProberService(deliveryOrchestrator as any);
    const fieldProbeExecutor = new BootstrapRuntimeFieldProbeExecutorService(runtimeProber);
    return {
      prisma,
      adapterRuntimeService,
      deliveryOrchestrator,
      fieldProbeExecutor,
      service: new BootstrapRuntimeProbeValidationService(
        prisma as any,
        adapterRuntimeService as any,
        deliveryOrchestrator as any,
        runtimeProber,
        fieldProbeExecutor,
      ),
    };
  }

  it('triggers the independent field probe executor when initial page-flow field coverage is unresolved', async () => {
    const { service, prisma, adapterRuntimeService, deliveryOrchestrator, fieldProbeExecutor } = createService();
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
    deliveryOrchestrator.submit.mockResolvedValue({
      packet: { success: false },
      submitResult: {
        success: false,
        errorMessage: 'submit failed',
        metadata: {
          preflight: {
            extractedValues: {
              fieldOutcomes: {
                reason: {
                  state: 'unresolved',
                  requestFieldKey: 'reason',
                  actualFieldKey: 'reason',
                },
              },
            },
          },
        },
      },
    });
    const executorSpy = jest.spyOn(fieldProbeExecutor, 'executeQueue').mockResolvedValue({
      queue: [],
      attempts: [],
      runs: [],
      finalProbeExecution: null,
      finalUiHints: {
        pageFlowDefinition: createDirectLinkDefinition(),
      },
      finalDefinition: createDirectLinkDefinition(),
    });

    await service.validateRuntime({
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

    expect(executorSpy).toHaveBeenCalledTimes(1);
    expect(executorSpy).toHaveBeenCalledWith(expect.objectContaining({
      connectorId: 'connector-temp-1',
      processCode: 'leave_request',
      processName: '请假申请',
      formData: {
        reason: '家中有事',
      },
      fieldProbeResults: expect.arrayContaining([
        expect.objectContaining({
          fieldKey: 'reason',
          interactionProtocol: 'direct_input',
          readbackProtocol: 'structured_value',
          nextProbePlan: expect.objectContaining({
            interactionProtocol: 'direct_input',
            readbackProtocol: 'structured_value',
          }),
        }),
      ]),
    }));
  });

  it('infers protocol-first probe plans for complex picker and date fields', async () => {
    const { service } = createService();
    const result = (service as any).buildFieldProbeResults(
      [
        {
          fieldKey: 'start_date',
          label: '开始日期',
          required: true,
          role: 'applicant_input',
          controlType: 'date',
          generated: true,
          filled: true,
          evidence: ['runtime_filled_field'],
        },
        {
          fieldKey: 'owner',
          label: '经办人',
          required: true,
          role: 'picker',
          controlType: 'picker',
          generated: true,
          filled: false,
          evidence: [],
        },
      ],
      [
        {
          fieldKey: 'start_date',
          label: '开始日期',
          required: true,
          role: 'applicant_input',
          controlType: 'date',
          generated: true,
          filled: true,
          evidence: ['runtime_filled_field'],
        },
        {
          fieldKey: 'owner',
          label: '经办人',
          required: true,
          role: 'picker',
          controlType: 'picker',
          generated: true,
          filled: false,
          evidence: [],
        },
      ],
      {
        fieldOutcomes: {
          start_date: {
            state: 'filled',
            actualControlType: 'date',
            readbackVerified: true,
          },
        },
      },
      [
        {
          fieldKey: 'start_date',
          label: '开始日期',
          controlFamily: 'date',
          probeStrategy: 'date_input',
          verifyStrategy: 'dom_readback',
          evidence: ['readback_verified'],
          source: 'runtime_field_contracts',
          readbackVerified: true,
          verificationStatus: 'readback_verified',
        },
        {
          fieldKey: 'owner',
          label: '经办人',
          controlFamily: 'picker',
          probeStrategy: 'picker_select',
          verifyStrategy: 'business_query',
          evidence: ['request_binding'],
          source: 'runtime_field_contracts',
          readbackVerified: false,
          verificationStatus: 'submit_bound',
        },
      ] as any,
      { start_date: '2026-05-27', owner: '张三' },
      { success: true, metadata: {}, errorMessage: undefined } as any,
      null,
      [],
    );

    expect(result).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'start_date',
        interactionProtocol: 'date_with_format',
        readbackProtocol: 'structured_value',
      }),
      expect.objectContaining({
        fieldKey: 'owner',
        interactionProtocol: 'picker_dialog',
        readbackProtocol: 'business_query',
        nextProbePlan: expect.objectContaining({
          interactionProtocol: 'picker_dialog',
          readbackProtocol: 'business_query',
        }),
      }),
    ]));
  });

  it('attaches runtime field probe attempt diagnostics to unresolved fields', () => {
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
            businessRecordIds: ['REQ-FIELD-ATTEMPT'],
            preflight: {
              extractedValues: {
                fieldProbeAttempts: [
                  {
                    fieldKey: 'field_1',
                    label: '字段一',
                    selector: '#field_1',
                    controlFamily: 'plain_input',
                    protocol: 'direct_input',
                    phase: 'repair',
                    success: false,
                    failureKind: 'protocol_failed',
                    reason: 'field probe failed',
                    requestedValue: '测试值',
                    at: '2026-05-08T00:00:01.000Z',
                  },
                ],
              },
            },
          },
        },
      },
      queryResult: {
        packet: { success: true },
        statusResult: {
          status: 'ok',
          exists: true,
          businessRecordId: 'REQ-FIELD-ATTEMPT',
        },
      } as any,
      statusAvailable: true,
      safeCompletionKind: 'draft',
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          required: true,
          generated: true,
          filled: false,
          evidence: [],
        },
      ],
      formData: {
        field_1: '测试值',
      },
    });

    expect(result.fieldProbeResults).toEqual([
      expect.objectContaining({
        fieldKey: 'field_1',
        probeStatus: 'needs_probe',
        runtimeAttemptCount: 1,
        runtimeFailedAttemptCount: 1,
        runtimeFailureKinds: ['protocol_failed'],
        runtimeExhaustedProtocols: ['direct_input'],
        blockingReason: 'runtime_field_interaction_protocol_failed',
        nextProbePlan: expect.objectContaining({
          candidateHints: expect.objectContaining({
            exhaustedProtocols: ['direct_input'],
            lastFailureKind: 'protocol_failed',
          }),
        }),
      }),
    ]);
  });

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

  it('does not treat filledFields bookkeeping alone as runtime field coverage', () => {
    const { service } = createService();
    const merged = (service as any).mergeDeclaredFieldCoverageWithRuntimeEvidence(
      [
        {
          fieldKey: 'field_7',
          label: '申请时间',
          required: false,
          role: 'applicant_input',
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
        {
          fieldKey: 'field_8',
          label: '操作系统',
          required: false,
          role: 'applicant_input',
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
      {
        filledFields: {
          申请时间: true,
          操作系统: true,
        },
        fieldOutcomes: {
          操作系统: {
            state: 'filled',
            requestFieldLabel: '操作系统',
            actualFieldLabel: '操作系统',
            actualFieldSelector: '#os-field',
            requestedValue: 'Linux',
            readbackValue: 'Linux',
            readbackVerified: true,
          },
        },
      },
      [
        {
          fieldKey: '操作系统',
          label: '操作系统',
          selector: '#os-field',
          filled: true,
          source: 'field_outcomes',
          evidence: ['dom_binding', 'readback_verified'],
          readbackVerified: true,
        },
      ],
    );

    expect(merged).toEqual([
      expect.objectContaining({
        fieldKey: 'field_7',
        filled: false,
        evidence: expect.not.arrayContaining(['runtime_filled_label']),
      }),
      expect.objectContaining({
        fieldKey: 'field_8',
        filled: true,
        evidence: expect.arrayContaining(['dom_binding']),
      }),
    ]);
  });

  it('credits runtime field evidence when DOM labels add instructional suffixes', () => {
    const { service } = createService();
    const merged = (service as any).mergeDeclaredFieldCoverageWithRuntimeEvidence(
      [
        {
          fieldKey: 'field_choice',
          label: '材料类型',
          required: true,
          role: 'applicant_input',
          controlType: 'checkbox',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
      {
        filledFields: {
          '材料类型（请选择材料类型）': true,
        },
        fieldOutcomes: {
          '材料类型（请选择材料类型）': {
            state: 'choice_selected',
            requestedValue: '党委公章',
            readbackValue: '党委公章',
            readbackVerified: true,
          },
        },
      },
      [
        {
          fieldKey: '材料类型（请选择材料类型）',
          filled: true,
          source: 'field_outcomes',
          evidence: ['dom_binding', 'option_binding', 'readback_verified'],
          readbackVerified: true,
        },
      ],
    );

    expect(merged).toEqual([
      expect.objectContaining({
        fieldKey: 'field_choice',
        filled: true,
        evidence: expect.arrayContaining([
          'runtime_filled_label',
          'runtime_choice_selected',
          'dom_binding',
          'option_binding',
        ]),
      }),
    ]);
  });

  it('rejects misaligned runtime field outcomes that filled a different actual control', () => {
    const { service } = createService();
    const merged = (service as any).mergeDeclaredFieldCoverageWithRuntimeEvidence(
      [
        {
          fieldKey: 'field_2',
          label: '开始日期',
          required: true,
          role: 'applicant_input',
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
      {
        filledFields: {
          field_2: true,
          开始日期: true,
        },
        fieldOutcomes: {
          field_2: {
            state: 'filled',
            requestFieldKey: 'field_2',
            requestFieldLabel: '开始日期',
            actualFieldLabel: '申请时间',
            actualFieldSelector: '#field0001',
          },
        },
      },
      [
        {
          fieldKey: 'field_2',
          label: '申请时间',
          selector: '#field0001',
          filled: true,
          source: 'field_outcomes',
          evidence: ['dom_binding'],
        },
      ],
    );

    expect(merged).toEqual([
      expect.objectContaining({
        fieldKey: 'field_2',
        filled: false,
        evidence: ['generated_form_value'],
      }),
    ]);
  });

  it('does not credit runtime contracts explicitly marked unfilled', () => {
    const { service } = createService();
    const merged = (service as any).mergeDeclaredFieldCoverageWithRuntimeEvidence(
      [
        {
          fieldKey: 'field_1',
          label: '事项说明',
          required: true,
          role: 'applicant_input',
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
      {},
      [
        {
          fieldKey: '事项说明',
          filled: false,
          source: 'field_outcomes',
          evidence: ['dom_binding'],
        },
      ],
    );

    expect(merged[0]).toEqual(expect.objectContaining({
      fieldKey: 'field_1',
      filled: false,
    }));
  });

  it('does not align runtime contracts by requestFieldName alone', () => {
    const { service } = createService();
    const merged = (service as any).mergeDeclaredFieldCoverageWithRuntimeEvidence(
      [
        {
          fieldKey: 'field_1',
          label: '开始日期',
          required: true,
          role: 'applicant_input',
          controlType: 'date',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
      {
        filledFields: {
          field_1: true,
        },
      },
      [
        {
          fieldKey: 'other_field',
          requestFieldName: 'field_1',
          filled: true,
          source: 'request_capture',
          evidence: ['request_binding', 'readback_verified'],
          readbackVerified: true,
        },
      ],
    );

    expect(merged).toEqual([
      expect.objectContaining({
        fieldKey: 'field_1',
        filled: false,
        evidence: ['generated_form_value'],
      }),
    ]);
  });

  it('aligns runtime contracts through canonical semantic identities', () => {
    const { service } = createService();
    const merged = (service as any).mergeDeclaredFieldCoverageWithRuntimeEvidence(
      [
        {
          fieldKey: 'start_date',
          label: '开始日期',
          required: true,
          role: 'applicant_input',
          controlType: 'date',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
      {
        filledFields: {
          start_date: true,
        },
      },
      [
        {
          fieldKey: 'runtime_field_17',
          canonicalFieldKey: 'start_date',
          aliases: ['开始日期'],
          filled: true,
          source: 'field_outcomes',
          evidence: ['dom_binding', 'readback_verified'],
          readbackVerified: true,
        },
      ],
    );

    expect(merged).toEqual([
      expect.objectContaining({
        fieldKey: 'start_date',
        filled: true,
        evidence: expect.arrayContaining([
          'generated_form_value',
          'runtime_filled_field',
          'dom_binding',
          'readback_verified',
        ]),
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
      diagnostics: expect.objectContaining({
        stage: 'page_flow_submit_started',
      }),
    }));
    await expect(service.validateRuntime(commonInput)).resolves.toEqual(expect.objectContaining({
      failureType: 'probe_timeout',
      repairable: true,
      diagnostics: expect.objectContaining({
        stage: 'page_flow_submit_started',
      }),
    }));
  });

  it('returns structured timeout diagnostics before the worker HTTP timeout', async () => {
    const previousTimeout = process.env.BOOTSTRAP_RUNTIME_PROBE_TIMEOUT_MS;
    process.env.BOOTSTRAP_RUNTIME_PROBE_TIMEOUT_MS = '10';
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
    deliveryOrchestrator.submit.mockReturnValue(new Promise(() => undefined));

    try {
      const result = await service.validateRuntime({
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
        accessMode: 'page_flow',
      });

      expect(result).toEqual(expect.objectContaining({
        status: 'failed',
        overall: 'failed',
        checkedMode: 'system_submit_probe',
        failureType: 'probe_timeout',
        repairable: true,
        diagnostics: expect.objectContaining({
          stage: 'page_flow_submit_started',
          details: expect.objectContaining({
            reason: 'runtime_probe_timeout',
            timedOutStage: 'page_flow_submit_started',
            timeoutMs: 10,
          }),
        }),
      }));
      expect(result.endpointChecks).toEqual(expect.arrayContaining([
        expect.objectContaining({
          category: 'submit',
          status: 'failed',
          failureType: 'probe_timeout',
        }),
      ]));
    } finally {
      if (previousTimeout === undefined) {
        delete process.env.BOOTSTRAP_RUNTIME_PROBE_TIMEOUT_MS;
      } else {
        process.env.BOOTSTRAP_RUNTIME_PROBE_TIMEOUT_MS = previousTimeout;
      }
    }
  });

  it('preserves recent failed runtime stages when diagnostic trace is compacted', () => {
    const { service } = createService();
    const trace = (service as any).createProbeDiagnosticTrace('received');
    for (let index = 0; index < 28; index += 1) {
      (service as any).appendProbeDiagnosticTrace(trace, `runtime_stage_${index}`, {
        index,
      });
    }
    (service as any).appendProbeDiagnosticTrace(trace, 'browser_task_submit_step_started', {
      index: 10,
      type: 'evaluate',
    });
    (service as any).appendProbeDiagnosticTrace(trace, 'browser_task_submit_step_failed', {
      index: 10,
      type: 'evaluate',
      reason: 'Browser step timed out after 30000ms: index=10, type=evaluate',
    });

    const diagnostics = (service as any).finalizeProbeDiagnosticTrace(trace, {
      reason: 'runtime_failed',
    });
    const stages = diagnostics.stages as Array<Record<string, any>>;

    expect(stages).toHaveLength(20);
    expect(stages).toEqual(expect.arrayContaining([
      expect.objectContaining({
        stage: 'diagnostic_stages_omitted',
        details: expect.objectContaining({
          omittedStageCount: expect.any(Number),
        }),
      }),
      expect.objectContaining({
        stage: 'browser_task_submit_step_started',
        details: expect.objectContaining({
          index: 10,
          type: 'evaluate',
        }),
      }),
      expect.objectContaining({
        stage: 'browser_task_submit_step_failed',
        details: expect.objectContaining({
          index: 10,
          type: 'evaluate',
        }),
      }),
    ]));
    expect(stages[stages.length - 1]).toEqual(expect.objectContaining({
      stage: 'browser_task_submit_step_failed',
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
    expect(result.probeSummary).toBeUndefined();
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

  it('marks request-bound-only editable fields as needing field probe evidence', () => {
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
            businessRecordIds: ['REQ-FIELD-1'],
            preflight: {
              extractedValues: {
                resolvedFieldMappings: [
                  {
                    fieldKey: 'field_1',
                    target: {
                      label: '字段一',
                      selector: '#field_1',
                      requestFieldName: 'field0001',
                    },
                  },
                ],
              },
            },
          },
        },
      },
      queryResult: {
        packet: { success: true },
        statusResult: {
          status: 'ok',
          exists: true,
          businessRecordId: 'REQ-FIELD-1',
        },
      } as any,
      statusAvailable: true,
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
      status: 'blocked',
      overall: 'partial',
      failureType: 'param_error',
    }));
    expect(result.fieldProbeSummary).toEqual(expect.objectContaining({
      totalFields: 1,
      verifiedFields: 0,
      needsProbeFields: 1,
      requestBoundOnlyFields: 1,
      unverifiedHardFieldKeys: ['field_1'],
    }));
    expect(result.fieldProbeResults).toEqual([
      expect.objectContaining({
        fieldKey: 'field_1',
        probeStatus: 'needs_probe',
        requestBound: true,
        readbackVerified: false,
        blockingReason: 'request_binding_without_readback',
        nextProbePlan: expect.objectContaining({
          objective: 'verify_written_value',
          needsLlm: false,
          requiredEvidence: ['readback_verified'],
        }),
      }),
    ]);
  });

  it('passes field probe diagnostics for readback verified editable fields', () => {
    const { service } = createService();
    const trace = (service as any).createProbeDiagnosticTrace('received');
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
            businessRecordIds: ['REQ-FIELD-2'],
            preflight: {
              extractedValues: {
                fieldOutcomes: {
                  field_1: {
                    state: 'filled',
                    requestFieldKey: 'field_1',
                    requestFieldLabel: '字段一',
                    actualFieldLabel: '字段一',
                    actualFieldSelector: '#field_1',
                    requestedValue: '字段一测试值',
                    readbackValue: '字段一测试值',
                    readbackVerified: true,
                  },
                },
              },
            },
          },
        },
      },
      queryResult: {
        packet: { success: true },
        statusResult: {
          status: 'ok',
          exists: true,
          businessRecordId: 'REQ-FIELD-2',
        },
      } as any,
      statusAvailable: true,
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
      trace,
    });

    expect(result).toEqual(expect.objectContaining({
      status: 'passed',
      overall: 'passed',
    }));
    expect(result.fieldProbeResults).toEqual([
      expect.objectContaining({
        fieldKey: 'field_1',
        probeStatus: 'verified',
        readbackVerified: true,
        strategyTried: 'direct_input',
        verifyStrategy: 'dom_readback',
      }),
    ]);
    expect(result.diagnostics).toEqual(expect.objectContaining({
      details: expect.objectContaining({
        fieldProbeSummary: expect.objectContaining({
          verifiedFields: 1,
          unverifiedHardFieldKeys: [],
        }),
        fieldProbeResults: expect.arrayContaining([
          expect.objectContaining({
            fieldKey: 'field_1',
            probeStatus: 'verified',
          }),
        ]),
      }),
    }));
  });

  it('passes field probes for upload and choice controls only with readback evidence', () => {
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
            businessRecordIds: ['REQ-FIELD-3'],
            preflight: {
              extractedValues: {
                fieldOutcomes: {
                  upload_field: {
                    state: 'upload_attached',
                    requestFieldKey: 'upload_field',
                    requestFieldLabel: '附件字段',
                    actualFieldLabel: '附件字段',
                    actualFieldSelector: '#upload_field',
                    requestedValue: '材料.pdf',
                    readbackValue: '材料.pdf',
                    readbackVerified: true,
                  },
                  choice_field: {
                    state: 'choice_selected',
                    requestFieldKey: 'choice_field',
                    requestFieldLabel: '选择字段',
                    actualFieldLabel: '选择字段',
                    actualFieldSelector: '#choice_field',
                    actualControlType: 'checkbox',
                    requestedValue: '选项A',
                    readbackValue: '选项A',
                    readbackVerified: true,
                  },
                },
              },
            },
          },
        },
      },
      queryResult: {
        packet: { success: true },
        statusResult: {
          status: 'ok',
          exists: true,
          businessRecordId: 'REQ-FIELD-3',
        },
      } as any,
      statusAvailable: true,
      safeCompletionKind: 'draft',
      declaredFieldCoverage: [
        {
          fieldKey: 'upload_field',
          label: '附件字段',
          required: true,
          controlType: 'file',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
        {
          fieldKey: 'choice_field',
          label: '选择字段',
          required: true,
          controlType: 'checkbox',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result).toEqual(expect.objectContaining({
      status: 'passed',
      overall: 'passed',
    }));
    expect(result.fieldProbeSummary).toEqual(expect.objectContaining({
      totalFields: 2,
      verifiedFields: 2,
      readbackVerifiedFields: 2,
      unverifiedHardFieldKeys: [],
    }));
    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'upload_field',
        probeStatus: 'verified',
        controlFamily: 'file',
        strategyTried: 'upload_attach',
        verifyStrategy: 'uploaded_listing',
      }),
      expect.objectContaining({
        fieldKey: 'choice_field',
        probeStatus: 'verified',
        controlFamily: 'checkbox',
        strategyTried: 'choice_click',
        verifyStrategy: 'choice_state',
      }),
    ]));
  });

  it('upgrades fields to publishable network contracts only when request and business readback evidence both exist', () => {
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
            request: {
              body: {
                _json_params: JSON.stringify({
                  masterData: {
                    field0008: {
                      value: '2026-06-01',
                    },
                  },
                }),
              },
            },
            businessRecordIds: ['REQ-NET-1'],
            preflight: {
              extractedValues: {},
            },
          },
        },
      },
      queryResult: {
        packet: {
          success: true,
          output: {
            businessRecordExists: true,
            businessRecordId: 'REQ-NET-1',
            fieldReadbackEvidence: [
              {
                fieldKey: 'start_date',
                label: '开始日期',
                value: '2026-06-01',
              },
            ],
          },
        },
        statusResult: {
          status: 'draft_saved',
          exists: true,
          businessRecordId: 'REQ-NET-1',
          statusDetail: {
            businessRecordExists: true,
            businessRecordId: 'REQ-NET-1',
            fieldReadbackEvidence: [
              {
                fieldKey: 'start_date',
                label: '开始日期',
                value: '2026-06-01',
              },
            ],
          },
        },
      } as any,
      statusAvailable: true,
      safeCompletionKind: 'draft',
      formData: {
        start_date: '2026-06-01',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'start_date',
          label: '开始日期',
          required: true,
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result).toEqual(expect.objectContaining({
      status: 'passed',
      overall: 'passed',
    }));
    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'start_date',
        probeStatus: 'verified',
        requestVerified: true,
        businessVerified: true,
        requestPath: 'body._json_params.masterData.field0008.value',
      }),
    ]));
    expect(result.runtimeFieldContracts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'start_date',
        verificationStatus: 'business_verified',
        truthLevel: 'business_verified',
        requestPatches: expect.arrayContaining([
          expect.objectContaining({
            scope: 'body',
            path: '_json_params.masterData.field0008.value',
          }),
        ]),
      }),
    ]));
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
                fieldOutcomes: {
                  field_1: {
                    state: 'filled',
                    requestFieldKey: 'field_1',
                    requestFieldLabel: '字段一',
                    actualFieldLabel: '字段一',
                    actualFieldSelector: '#field_1',
                    requestedValue: '字段一测试值',
                    readbackValue: '字段一测试值',
                    readbackVerified: true,
                  },
                },
              },
            },
          },
        },
      },
      queryResult: {
        packet: { success: true },
        statusResult: {
          status: 'ok',
          exists: true,
          submissionId: 'DRAFT-1001',
        },
      } as any,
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
    expect(result.probeSummary).toBeUndefined();
    expect(result.businessRecordEvidence).toEqual(expect.objectContaining({
      hasBusinessRecord: true,
      recordIds: ['DRAFT-1001'],
      queryConfirmed: true,
    }));
  });

  it('does not turn semantic candidate fields into hard runtime coverage gaps', () => {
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
            businessRecordIds: ['REQ-CANDIDATE-1'],
            preflight: {
              extractedValues: {
                filledFields: {
                  real_field: true,
                },
                fieldOutcomes: {
                  real_field: {
                    state: 'filled',
                    requestFieldKey: 'real_field',
                    requestFieldLabel: 'Real field',
                    actualFieldLabel: 'Real field',
                    actualFieldSelector: '#real_field',
                    requestedValue: 'Real field value',
                    readbackValue: 'Real field value',
                    readbackVerified: true,
                  },
                },
              },
            },
          },
        },
      },
      queryResult: {
        packet: { success: true },
        statusResult: {
          status: 'ok',
          exists: true,
          businessRecordId: 'REQ-CANDIDATE-1',
        },
      } as any,
      statusAvailable: false,
      safeCompletionKind: 'draft',
      declaredFieldCoverage: [
        {
          fieldKey: 'real_field',
          label: 'Real field',
          required: true,
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
        {
          fieldKey: 'candidate_note',
          label: 'Candidate note',
          required: false,
          generated: true,
          filled: false,
          evidence: ['runtime_candidate_only', 'generated_form_value'],
          runtimeCandidateOnly: true,
        },
      ],
    });

    expect(result).toEqual(expect.objectContaining({
      status: 'passed',
      overall: 'passed',
      failureType: undefined,
    }));
    expect(result.probeSummary).toBeUndefined();
    expect(result.declaredFieldCoverage).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'candidate_note',
        runtimeCandidateOnly: true,
        filled: false,
      }),
    ]));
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
                fieldOutcomes: {
                  user_choice: {
                    state: 'filled',
                    requestFieldKey: 'user_choice',
                    requestFieldLabel: '用户选择',
                    actualFieldLabel: '用户选择',
                    actualFieldSelector: '#user_choice',
                    requestedValue: '用户选择测试值',
                    readbackValue: '用户选择测试值',
                    readbackVerified: true,
                  },
                },
              },
            },
          },
        },
      },
      queryResult: {
        packet: { success: true },
        statusResult: {
          status: 'ok',
          exists: true,
          businessRecordId: 'DRAFT-2002',
        },
      } as any,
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
    expect(result.probeSummary).toBeUndefined();
    expect(result.declaredFieldCoverage).toEqual([
      expect.objectContaining({
        fieldKey: 'user_choice',
        filled: true,
        generated: false,
        evidence: expect.arrayContaining(['runtime_filled_field']),
      }),
    ]);
  });

  it('keeps semantic candidate fields out of missing required auto-validation values', () => {
    const { service } = createService();
    const prepared = (service as any).resolveAutoValidationFormData({
      fields: [
        {
          key: 'runtime_text',
          label: 'Runtime text',
          type: 'text',
          required: true,
          selector: '#runtime_text',
          verification: {
            status: 'runtime_verified',
          },
        },
        {
          key: 'candidate_guidance',
          label: 'Candidate guidance',
          type: 'text',
          required: true,
          example: 'Only helps the model understand the user intent',
          verification: {
            status: 'semantic_only',
          },
        },
      ],
      runtime: {
        preflight: {
          steps: [
            {
              type: 'input',
              fieldKey: 'runtime_text',
              selector: '#runtime_text',
            },
          ],
        },
      },
    });

    expect(prepared.missingRequiredFields).toEqual(['Runtime text']);
    expect(prepared.formData).toEqual({
      candidate_guidance: 'Only helps the model understand the user intent',
    });
    expect(prepared.declaredFieldCoverage).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'candidate_guidance',
        runtimeCandidateOnly: true,
        required: false,
        generated: true,
        evidence: expect.arrayContaining(['runtime_candidate_only', 'generated_form_value']),
      }),
    ]));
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
                fieldOutcomes: {
                  field_1: {
                    state: 'filled',
                    requestFieldKey: 'field_1',
                    requestFieldLabel: '字段一',
                    actualFieldLabel: '字段一',
                    actualFieldSelector: '#field_1',
                    requestedValue: '字段一测试值',
                    readbackValue: '字段一测试值',
                    readbackVerified: true,
                  },
                },
              },
            },
          },
        },
      },
      queryResult: {
        packet: { success: true },
        statusResult: {
          status: 'ok',
          exists: true,
          submissionId: 'REQ-3003',
        },
      } as any,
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
    expect(result.probeSummary).toBeUndefined();
    expect(result.businessRecordEvidence).toEqual(expect.objectContaining({
      hasBusinessRecord: true,
      recordIds: ['REQ-3003'],
      queryConfirmed: true,
    }));
  });

  it('blocks runtime probe when terminal submit response ids are not confirmed by business query', () => {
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
            businessTruth: {
              status: 'positive',
              signals: ['response.terminalBusinessRecordId'],
            },
            businessRecordSignals: ['response.terminalBusinessRecordId'],
            businessRecordIds: ['DRAFT-9001', 'AFFAIR-9002'],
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
      status: 'blocked',
      overall: 'partial',
      failureType: 'truth_missing',
    }));
    expect(result.probeSummary).toBeUndefined();
    expect(result.businessRecordEvidence).toEqual(expect.objectContaining({
      hasBusinessRecord: false,
      recordIds: [],
      queryConfirmed: false,
      submitConfirmed: true,
    }));
  });

  it('does not treat stub submit metadata as a real business record', () => {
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
          usable: true,
        },
      ],
      execution: {
        packet: { success: true },
        submitResult: {
          success: true,
          submissionId: 'RPA-123456',
          metadata: {
            mode: 'stub',
          },
        },
      },
      queryResult: null,
      statusAvailable: false,
      safeCompletionKind: 'submitted',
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
      queryConfirmed: false,
    }));
  });

  it('trusts the capture-form terminal trigger over a stale submitted completion kind', () => {
    const { service } = createService();
    const definition = createDirectLinkDefinition({
      runtime: {
        preflight: {
          steps: [
            {
              type: 'evaluate',
              builtin: 'capture_form_submit',
              options: {
                trigger: {
                  text: '保存待发',
                },
              },
            },
          ],
        },
        networkSubmit: {
          url: '{{preflight.submitCapture.action}}',
          method: '{{preflight.submitCapture.method}}',
          completionKind: 'submitted',
        },
      },
    });

    expect((service as any).inferSafeCompletionKind(definition)).toBe('draft');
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
                      requestedValue: '字段一测试值',
                      readbackValue: '字段一测试值',
                      readbackVerified: true,
                    },
                    readbackVerified: true,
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
