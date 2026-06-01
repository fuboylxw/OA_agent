import { BootstrapRuntimeFieldProbeExecutorService } from './bootstrap-runtime-field-probe-executor.service';

describe('BootstrapRuntimeFieldProbeExecutorService', () => {
  function createDefinition() {
    return {
      processCode: 'leave_request',
      processName: '请假申请',
      fields: [
        {
          key: 'reason',
          label: '请假事由',
          type: 'text',
          required: true,
          description: '填写请假事由',
        },
        {
          key: 'category',
          label: '请假类别',
          type: 'select',
          required: true,
          description: '选择请假类别',
        },
      ],
      runtime: {
        preflight: {
          steps: [
            { type: 'goto', value: 'https://oa.example.com/form/leave' },
            {
              type: 'evaluate',
              builtin: 'capture_form_submit',
            },
          ],
        },
      },
    };
  }

  function createExecution(fieldKey?: string, state?: string) {
    return {
      execution: {
        packet: { success: true },
        submitResult: {
          success: true,
          metadata: {
            finalSnapshot: {
              snapshotId: 'snapshot-1',
              title: '请假申请',
              url: 'https://oa.example.com/form/leave',
              generatedAt: '2026-05-26T00:00:00.000Z',
              forms: [{ id: 'form-main', name: '请假申请表单', fieldRefs: ['e1', 'e2'], fields: [] }],
              regions: [{ id: 'main', role: 'main', name: '主操作区', summary: '用于填写请假申请', elementRefs: ['e1', 'e2'] }],
              tables: [],
              dialogs: [],
              importantTexts: ['请假申请'],
              structuredText: 'snapshot',
              interactiveElements: [
                {
                  ref: 'e1',
                  role: 'input',
                  label: '请假事由',
                  fieldKey: 'field0005',
                  selector: '#field0005',
                  regionId: 'main',
                },
                {
                  ref: 'e2',
                  role: 'select',
                  label: '请假类别',
                  fieldKey: 'field0006',
                  selector: '#field0006',
                  regionId: 'main',
                },
              ],
            },
            preflight: {
              extractedValues: fieldKey
                ? {
                    fieldOutcomes: {
                      [fieldKey]: {
                        state: state || 'filled',
                        requestFieldKey: fieldKey,
                        actualFieldKey: fieldKey,
                        readbackVerified: true,
                      },
                    },
                    filledFields: {
                      [fieldKey]: true,
                    },
                  }
                : {},
            },
          },
        },
      },
      queryResult: null,
      statusAvailable: false,
      probeAttempts: [],
      llmAssistUsed: false,
    };
  }

  function createExecutionWithCapturedRequest(fieldKey: string, requestedValue: string, capturedValue: string) {
    const execution = createExecution(fieldKey, 'filled') as any;
    execution.execution.submitResult.metadata.preflight.extractedValues.fieldOutcomes[fieldKey] = {
      ...execution.execution.submitResult.metadata.preflight.extractedValues.fieldOutcomes[fieldKey],
      requestedValue,
      readbackValue: requestedValue,
      readbackVerified: true,
    };
    execution.execution.submitResult.metadata.preflight.extractedValues.submitCaptureEvents = [
      {
        type: 'xhr',
        action: 'https://oa.example.com/form/saveOrUpdate',
        method: 'post',
        fields: {
          formmain_0001: {
            field0005: capturedValue,
          },
        },
      },
    ];
    return execution;
  }

  function createExecutionWithStatusReadback(fieldKey: string, requestedValue: string, statusValue: string) {
    const execution = createExecutionWithCapturedRequest(fieldKey, requestedValue, requestedValue) as any;
    execution.queryResult = {
      packet: { success: true, output: { record: { [fieldKey]: statusValue } } },
      statusResult: {
        success: true,
        status: 'draft_saved',
        statusDetail: {
          fields: {
            [fieldKey]: statusValue,
          },
        },
      },
    };
    return execution;
  }

  it('isolates each field probe run and synthesizes a final definition from confirmed probe steps', async () => {
    const runtimeProber = {
      probeExecution: jest.fn()
        .mockImplementationOnce(async (input: any) =>
          createExecutionWithStatusReadback('reason', input.formData.reason, input.formData.reason))
        .mockResolvedValueOnce(createExecution())
        .mockResolvedValueOnce(createExecution())
        .mockImplementationOnce(async (input: any) =>
          createExecutionWithStatusReadback('reason', input.formData.reason, input.formData.reason)),
    };
    const service = new BootstrapRuntimeFieldProbeExecutorService(runtimeProber as any);
    const definition = createDefinition();

    const result = await service.executeQueue({
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: '请假申请',
      uiHints: {
        pageFlowDefinition: definition,
      },
      definition,
      tenantId: 'tenant-1',
      formData: {
        reason: '家中有事',
        category: '事假',
      },
      attachments: [],
      queryPaths: ['url'],
      statusAvailable: false,
      baselineSnapshot: createExecution('reason').execution.submitResult.metadata.finalSnapshot,
      baselineExtractedValues: {
        fieldOutcomes: {
          reason: {
            actualFieldSelector: '#field0005',
            actualFieldKey: 'field0005',
          },
        },
      },
      fieldProbeResults: [
        {
          fieldKey: 'reason',
          label: '请假事由',
          required: true,
          probeStatus: 'needs_probe',
          readbackVerified: false,
          requestBound: false,
          systemResolved: false,
          readonlyResolved: false,
          evidence: [],
          nextProbePlan: {
            objective: 'locate_and_write_field',
            needsLlm: false,
            requiredEvidence: ['dom_binding', 'readback_verified'],
            interactionProtocol: 'direct_input',
            readbackProtocol: 'structured_value',
            candidateHints: {
              controlFamily: 'text',
              requestFieldName: 'field0005',
            },
          },
        },
        {
          fieldKey: 'category',
          label: '请假类别',
          required: true,
          probeStatus: 'needs_probe',
          readbackVerified: false,
          requestBound: false,
          systemResolved: false,
          readonlyResolved: false,
          evidence: [],
          nextProbePlan: {
            objective: 'locate_and_write_field',
            needsLlm: false,
            requiredEvidence: ['option_binding', 'readback_verified'],
            candidateHints: {
              controlFamily: 'select',
            },
          },
        },
      ] as any,
    });

    expect(runtimeProber.probeExecution).toHaveBeenCalledTimes(4);
    const firstDefinition = runtimeProber.probeExecution.mock.calls[0][0].uiHints.pageFlowDefinition;
    expect(firstDefinition.runtime.preflight.steps.map((step: any) => step.fieldKey || step.builtin)).toEqual([
      undefined,
      'reason',
    ]);
    expect(firstDefinition.runtime.preflight.steps.find((step: any) => step.builtin === 'capture_form_submit')).toBeUndefined();
    expect(firstDefinition.runtime.networkSubmit).toBeUndefined();
    expect(firstDefinition.runtime.preflight.steps[1]).toEqual(expect.objectContaining({
      selector: '#field0005',
      options: {
        __runtime: expect.objectContaining({
          interactionProtocol: 'direct_input',
          readbackProtocol: 'structured_value',
          locatorHintTexts: expect.arrayContaining([
            '请假事由',
            '填写请假事由',
            'reason',
            'field0005',
            '请假申请表单',
            '主操作区',
            '用于填写请假申请',
          ]),
          repairedElementRole: 'input',
          preferredRegionId: 'main',
        }),
      },
    }));

    const secondDefinition = runtimeProber.probeExecution.mock.calls[1][0].uiHints.pageFlowDefinition;
    expect(secondDefinition.runtime.preflight.steps.map((step: any) => step.fieldKey || step.builtin)).toEqual([
      undefined,
      'category',
    ]);
    expect(secondDefinition.runtime.preflight.steps.find((step: any) => step.builtin === 'capture_form_submit')).toBeUndefined();
    expect(secondDefinition.runtime.networkSubmit).toBeUndefined();

    const finalDefinition = result.finalDefinition;
    expect(finalDefinition.runtime.preflight.steps.map((step: any) => step.fieldKey || step.builtin)).toEqual([
      undefined,
      'reason',
      'capture_form_submit',
    ]);
    expect(result.finalProbeDefinition.runtime.preflight.steps.map((step: any) => step.fieldKey || step.builtin)).toEqual([
      undefined,
      'reason',
    ]);
    expect(result.finalProbeDefinition.runtime.preflight.steps.find((step: any) => step.builtin === 'capture_form_submit')).toBeUndefined();
    expect(result.finalProbeDefinition.runtime.networkSubmit).toBeUndefined();

    expect(result.runs).toHaveLength(4);
    expect(result.runs[0].evidence).toEqual(expect.objectContaining({
      observed: true,
      outcomeState: 'filled',
      uiReadbackVerified: true,
      readbackVerified: true,
    }));
    expect(result.runs[1].evidence.observed).toBe(false);
    expect(result.runs[1].candidate.protocol).toBe('choice_group');
    expect(result.runs[2].candidate.protocol).toBe('picker_dialog');
    expect(result.runs[2].evidence.observed).toBe(false);
    expect(result.runs[3].candidate.protocol).toBe('direct_input');
    expect(result.runs[3].evidence.observed).toBe(false);
    expect(result.queue[0]?.resolvedCandidates[0]).toEqual(expect.objectContaining({
      selector: '#field0005',
      role: 'input',
      formId: 'form-main',
    }));
  });

  it('does not confirm a DOM-only field probe when the final business request omits the probed value', async () => {
    const runtimeProber = {
      probeExecution: jest.fn()
        .mockResolvedValueOnce(createExecutionWithCapturedRequest('reason', '家中有事', '其他内容')),
    };
    const service = new BootstrapRuntimeFieldProbeExecutorService(runtimeProber as any);
    const definition = createDefinition();

    const result = await service.executeQueue({
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: '请假申请',
      uiHints: {
        pageFlowDefinition: definition,
      },
      definition,
      tenantId: 'tenant-1',
      formData: {
        reason: '家中有事',
      },
      attachments: [],
      queryPaths: ['url'],
      statusAvailable: false,
      baselineSnapshot: createExecution('reason').execution.submitResult.metadata.finalSnapshot,
      baselineExtractedValues: {
        fieldOutcomes: {
          reason: {
            actualFieldSelector: '#field0005',
            actualFieldKey: 'field0005',
          },
        },
      },
      fieldProbeResults: [
        {
          fieldKey: 'reason',
          label: '请假事由',
          required: true,
          probeStatus: 'needs_probe',
          readbackVerified: false,
          requestBound: false,
          systemResolved: false,
          readonlyResolved: false,
          evidence: [],
          nextProbePlan: {
            objective: 'locate_and_write_field',
            needsLlm: false,
            requiredEvidence: ['dom_binding', 'readback_verified'],
            interactionProtocol: 'direct_input',
            readbackProtocol: 'structured_value',
            candidateHints: {
              controlFamily: 'text',
              requestFieldName: 'field0005',
            },
          },
        },
      ] as any,
    });

    expect(runtimeProber.probeExecution).toHaveBeenCalledTimes(1);
    expect(result.finalProbeExecution).toBeNull();
    expect(result.runs[0]?.evidence).toEqual(expect.objectContaining({
      observed: true,
      uiReadbackVerified: true,
      readbackVerified: false,
      requestVerified: false,
      submitRequestObserved: true,
      confirmed: false,
    }));
    expect(result.attempts[0]).toEqual(expect.objectContaining({
      success: true,
      confirmed: false,
      details: expect.objectContaining({
        uiReadbackVerified: true,
        requestVerified: false,
        businessVerified: false,
        submitRequestObserved: true,
      }),
    }));
  });

  it('injects a differential probe value for text fields so request-path attribution can be isolated', async () => {
    const runtimeProber = {
      probeExecution: jest.fn()
        .mockImplementation(async (input: any) => createExecutionWithStatusReadback('reason', input.formData.reason, input.formData.reason)),
    };
    const service = new BootstrapRuntimeFieldProbeExecutorService(runtimeProber as any);
    const definition = createDefinition();

    const result = await service.executeQueue({
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: '请假申请',
      uiHints: {
        pageFlowDefinition: definition,
      },
      definition,
      tenantId: 'tenant-1',
      formData: {
        reason: '家中有事',
      },
      attachments: [],
      queryPaths: ['url'],
      statusAvailable: true,
      baselineSnapshot: createExecution('reason').execution.submitResult.metadata.finalSnapshot,
      baselineExtractedValues: {
        fieldOutcomes: {
          reason: {
            actualFieldSelector: '#field0005',
            actualFieldKey: 'field0005',
          },
        },
      },
      fieldProbeResults: [
        {
          fieldKey: 'reason',
          label: '请假事由',
          required: true,
          probeStatus: 'needs_probe',
          readbackVerified: false,
          requestBound: false,
          systemResolved: false,
          readonlyResolved: false,
          evidence: [],
          nextProbePlan: {
            objective: 'locate_and_write_field',
            needsLlm: false,
            requiredEvidence: ['dom_binding', 'readback_verified'],
            interactionProtocol: 'direct_input',
            readbackProtocol: 'structured_value',
            candidateHints: {
              controlFamily: 'text',
              requestFieldName: 'field0005',
            },
          },
        },
      ] as any,
    });

    const probeInput = runtimeProber.probeExecution.mock.calls[0][0];
    expect(probeInput.formData.reason).toContain('__probe__reason__');
    expect(result.runs[0]?.probeFormData.reason).toContain('__probe__reason__');
    expect(result.runs[0]?.evidence).toEqual(expect.objectContaining({
      uiReadbackVerified: true,
      businessVerified: true,
      usedDifferentialProbe: true,
    }));
  });

  it('does not retry an exhausted deterministic field protocol', async () => {
    const runtimeProber = {
      probeExecution: jest.fn(),
    };
    const service = new BootstrapRuntimeFieldProbeExecutorService(runtimeProber as any);
    const definition = createDefinition();

    const result = await service.executeQueue({
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: '请假申请',
      uiHints: {
        pageFlowDefinition: definition,
      },
      definition,
      tenantId: 'tenant-1',
      formData: {
        reason: '家中有事',
      },
      attachments: [],
      queryPaths: ['url'],
      statusAvailable: false,
      baselineSnapshot: createExecution('reason').execution.submitResult.metadata.finalSnapshot,
      baselineExtractedValues: {},
      fieldProbeResults: [
        {
          fieldKey: 'reason',
          label: '请假事由',
          required: true,
          probeStatus: 'needs_probe',
          readbackVerified: false,
          requestBound: false,
          systemResolved: false,
          readonlyResolved: false,
          evidence: [],
          nextProbePlan: {
            objective: 'locate_and_write_field',
            needsLlm: true,
            requiredEvidence: ['dom_binding', 'readback_verified'],
            interactionProtocol: 'direct_input',
            readbackProtocol: 'structured_value',
            candidateHints: {
              controlFamily: 'text',
              exhaustedProtocols: ['direct_input'],
              exhaustedTargets: [
                {
                  protocol: 'direct_input',
                  selector: '#field0005',
                  elementRef: 'e1',
                },
              ],
              lastFailureKind: 'protocol_failed',
            },
          },
        },
      ] as any,
    });

    expect(runtimeProber.probeExecution).not.toHaveBeenCalled();
    expect(result.attempts).toEqual([
      expect.objectContaining({
        success: false,
        confirmed: false,
        error: 'deterministic_field_probe_protocol_exhausted',
        details: expect.objectContaining({
          fieldKey: 'reason',
          exhaustedProtocols: ['direct_input'],
          exhaustedTargets: [
            {
              protocol: 'direct_input',
              selector: '#field0005',
              elementRef: 'e1',
            },
          ],
          lastFailureKind: 'protocol_failed',
          nextAction: 'react_fallback_needed',
        }),
      }),
    ]);
  });

  it('replaces only the currently probed field step while keeping other declared field steps intact', async () => {
    const runtimeProber = {
      probeExecution: jest.fn()
        .mockImplementation(async (input: any) =>
          createExecutionWithStatusReadback('reason', input.formData.reason, input.formData.reason)),
    };
    const service = new BootstrapRuntimeFieldProbeExecutorService(runtimeProber as any);
    const definition = {
      processCode: 'leave_request',
      processName: '请假申请',
      fields: [
        {
          key: 'reason',
          label: '请假事由',
          type: 'text',
          required: true,
          description: '填写请假事由',
        },
        {
          key: 'category',
          label: '请假类别',
          type: 'select',
          required: true,
          description: '选择请假类别',
        },
      ],
      runtime: {
        preflight: {
          steps: [
            { type: 'goto', value: 'https://oa.example.com/form/leave' },
            {
              type: 'input',
              fieldKey: 'reason',
              target: { kind: 'text', value: '请假事由', label: '请假事由' },
              description: '输入 请假事由',
            },
            {
              type: 'select',
              fieldKey: 'category',
              target: { kind: 'text', value: '请假类别', label: '请假类别' },
              description: '选择 请假类别',
            },
            {
              type: 'evaluate',
              builtin: 'capture_form_submit',
            },
          ],
        },
      },
    };

    await service.executeQueue({
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: '请假申请',
      uiHints: {
        pageFlowDefinition: definition,
      },
      definition,
      tenantId: 'tenant-1',
      formData: {
        reason: '家中有事',
        category: '事假',
      },
      attachments: [],
      queryPaths: ['url'],
      statusAvailable: true,
      baselineSnapshot: createExecution('reason').execution.submitResult.metadata.finalSnapshot,
      baselineExtractedValues: {
        fieldOutcomes: {
          reason: {
            actualFieldSelector: '#field0005',
            actualFieldKey: 'field0005',
          },
        },
      },
      fieldProbeResults: [
        {
          fieldKey: 'reason',
          label: '请假事由',
          required: true,
          probeStatus: 'needs_probe',
          readbackVerified: false,
          requestBound: false,
          systemResolved: false,
          readonlyResolved: false,
          evidence: [],
          nextProbePlan: {
            objective: 'locate_and_write_field',
            needsLlm: false,
            requiredEvidence: ['dom_binding', 'readback_verified'],
            interactionProtocol: 'direct_input',
            readbackProtocol: 'structured_value',
            candidateHints: {
              controlFamily: 'text',
              requestFieldName: 'field0005',
            },
          },
        },
      ] as any,
    });

    const firstDefinition = runtimeProber.probeExecution.mock.calls[0][0].uiHints.pageFlowDefinition;
    expect(firstDefinition.runtime.preflight.steps.map((step: any) => step.fieldKey || step.builtin)).toEqual([
      undefined,
      'reason',
    ]);
    expect(firstDefinition.runtime.preflight.steps.find((step: any) => step.builtin === 'capture_form_submit')).toBeUndefined();
    expect(firstDefinition.runtime.networkSubmit).toBeUndefined();
    expect(firstDefinition.runtime.preflight.steps[1]).toEqual(expect.objectContaining({
      stabilityKey: 'field_probe:reason',
    }));
    expect(definition.runtime.preflight.steps[2]).toEqual(expect.objectContaining({
      fieldKey: 'category',
      description: '选择 请假类别',
    }));
  });

  it('retains the latest probe execution even when no final consolidation run is produced', async () => {
    const probeExecution = createExecution();
    const runtimeProber = {
      probeExecution: jest.fn().mockResolvedValue(probeExecution),
    };
    const service = new BootstrapRuntimeFieldProbeExecutorService(runtimeProber as any);
    const definition = createDefinition();

    const result = await service.executeQueue({
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: '请假申请',
      uiHints: {
        pageFlowDefinition: definition,
      },
      definition,
      tenantId: 'tenant-1',
      formData: {
        reason: '家中有事',
        category: '事假',
      },
      attachments: [],
      queryPaths: ['url'],
      statusAvailable: false,
      baselineSnapshot: createExecution('reason').execution.submitResult.metadata.finalSnapshot,
      baselineExtractedValues: {},
      fieldProbeResults: [
        {
          fieldKey: 'category',
          label: '请假类别',
          required: true,
          probeStatus: 'needs_probe',
          readbackVerified: false,
          requestBound: false,
          systemResolved: false,
          readonlyResolved: false,
          evidence: [],
          nextProbePlan: {
            objective: 'locate_and_write_field',
            needsLlm: false,
            requiredEvidence: ['option_binding', 'readback_verified'],
            candidateHints: {
              controlFamily: 'select',
            },
          },
        },
      ] as any,
    });

    expect(result.finalProbeExecution ?? null).toBeNull();
    expect(result.latestProbeExecution).not.toBeNull();
    expect(result.latestProbeExecution).toBe(probeExecution);
    expect(result.latestProbeExecution?.execution.submitResult.success).toBe(true);
    expect(result.finalProbeDefinition.runtime.preflight.steps.find((step: any) => step.builtin === 'capture_form_submit')).toBeUndefined();
  });

  it('keeps the latest confirmed probe execution even when no final consolidation run exists', async () => {
    const probeExecution = createExecutionWithStatusReadback('reason', '家中有事', '家中有事');
    const runtimeProber = {
      probeExecution: jest.fn().mockResolvedValue(probeExecution),
    };
    const service = new BootstrapRuntimeFieldProbeExecutorService(runtimeProber as any);
    const definition = createDefinition();
    const result = await service.executeQueue({
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: '请假申请',
      uiHints: {
        pageFlowDefinition: definition,
      },
      definition,
      tenantId: 'tenant-1',
      formData: {
        reason: '家中有事',
      },
      attachments: [],
      queryPaths: ['url'],
      statusAvailable: true,
      baselineSnapshot: createExecution('reason').execution.submitResult.metadata.finalSnapshot,
      baselineExtractedValues: {
        fieldOutcomes: {
          reason: {
            actualFieldSelector: '#field0005',
            actualFieldKey: 'field0005',
          },
        },
      },
      fieldProbeResults: [
        {
          fieldKey: 'reason',
          label: '请假事由',
          required: true,
          probeStatus: 'needs_probe',
          readbackVerified: false,
          requestBound: false,
          systemResolved: false,
          readonlyResolved: false,
          evidence: [],
          nextProbePlan: {
            objective: 'locate_and_write_field',
            needsLlm: false,
            requiredEvidence: ['dom_binding', 'readback_verified'],
            interactionProtocol: 'direct_input',
            readbackProtocol: 'structured_value',
            candidateHints: {
              controlFamily: 'text',
              requestFieldName: 'field0005',
            },
          },
        },
      ] as any,
      runtimeObserver: {
        deadlineAtMs: Date.now() + 9_000,
        stage: jest.fn(),
      },
    });

    expect(runtimeProber.probeExecution).toHaveBeenCalledTimes(1);
    expect(result.finalProbeExecution).toBeNull();
    expect(result.latestProbeExecution).toBe(probeExecution);
    expect(result.attempts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        success: true,
        confirmed: true,
      }),
    ]));
  });

  it('does not start a new field probe execution when remaining runtime budget is already exhausted', async () => {
    const runtimeProber = {
      probeExecution: jest.fn(),
    };
    const service = new BootstrapRuntimeFieldProbeExecutorService(runtimeProber as any);
    const definition = createDefinition();
    const stage = jest.fn();

    const result = await service.executeQueue({
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: '请假申请',
      uiHints: {
        pageFlowDefinition: definition,
      },
      definition,
      tenantId: 'tenant-1',
      formData: {
        reason: '家中有事',
      },
      attachments: [],
      queryPaths: ['url'],
      statusAvailable: false,
      baselineSnapshot: createExecution('reason').execution.submitResult.metadata.finalSnapshot,
      baselineExtractedValues: {
        fieldOutcomes: {
          reason: {
            actualFieldSelector: '#field0005',
            actualFieldKey: 'field0005',
          },
        },
      },
      fieldProbeResults: [
        {
          fieldKey: 'reason',
          label: '请假事由',
          required: true,
          probeStatus: 'needs_probe',
          readbackVerified: false,
          requestBound: false,
          systemResolved: false,
          readonlyResolved: false,
          evidence: [],
          nextProbePlan: {
            objective: 'locate_and_write_field',
            needsLlm: false,
            requiredEvidence: ['dom_binding', 'readback_verified'],
            interactionProtocol: 'direct_input',
            readbackProtocol: 'structured_value',
            candidateHints: {
              controlFamily: 'text',
              requestFieldName: 'field0005',
            },
          },
        },
      ] as any,
      runtimeObserver: {
        deadlineAtMs: Date.now() + 1_000,
        stage,
      },
    });

    expect(runtimeProber.probeExecution).not.toHaveBeenCalled();
    expect(stage).toHaveBeenCalledWith(
      'field_probe_execution_budget_exhausted',
      expect.objectContaining({
        minimumBudgetMs: 8000,
      }),
    );
    expect(result.attempts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        error: 'runtime_budget_exhausted_before_field_probe',
        details: expect.objectContaining({
          fieldKey: 'reason',
          stage: 'field_probe_execution_budget_exhausted',
        }),
      }),
    ]));
  });

  it('allows react fallback when no deterministic candidate remains even if needsLlm was false', async () => {
    const runtimeProber = {
      probeExecution: jest.fn(),
    };
    const service = new BootstrapRuntimeFieldProbeExecutorService(runtimeProber as any);
    const repairSpy = jest.spyOn((service as any).stepRepairEngine, 'repair').mockResolvedValue({
      canRepair: true,
      repairedStep: {
        type: 'input',
        fieldKey: 'reason',
        target: {
          kind: 'element_ref',
          value: 'e1',
          label: '请假事由',
        },
        selector: '#field0005',
        options: {
          __runtime: {
            repairedElementRole: 'input',
          },
        },
      },
      matchedElementRef: 'e1',
      matchedSelector: '#field0005',
      confidence: 0.8,
      source: 'llm',
      llmSucceeded: true,
      reasoning: ['fallback'],
    });
    const definition = createDefinition();

    const result = await service.executeQueue({
      connectorId: 'connector-1',
      processCode: 'leave_request',
      processName: '请假申请',
      uiHints: {
        pageFlowDefinition: definition,
      },
      definition,
      tenantId: 'tenant-1',
      formData: {
        reason: '家中有事',
      },
      attachments: [],
      queryPaths: ['url'],
      statusAvailable: false,
      baselineSnapshot: {
        snapshotId: 'snapshot-react',
        title: '请假申请',
        url: 'https://oa.example.com/form/leave',
        generatedAt: '2026-05-26T00:00:00.000Z',
        forms: [{ id: 'form-main', name: '请假申请表单', fieldRefs: ['x1'], fields: [] }],
        regions: [{ id: 'main', role: 'main', name: '主操作区', summary: '用于填写请假申请', elementRefs: ['x1'] }],
        tables: [],
        dialogs: [],
        importantTexts: ['请假申请'],
        structuredText: 'snapshot',
        interactiveElements: [
          {
            ref: 'x1',
            role: 'input',
            label: '其他字段',
            fieldKey: 'other_field',
            selector: '#other_field',
            regionId: 'main',
          },
        ],
      },
      baselineExtractedValues: {},
      fieldProbeResults: [
        {
          fieldKey: 'reason',
          label: '请假事由',
          required: true,
          probeStatus: 'needs_probe',
          readbackVerified: false,
          requestBound: false,
          systemResolved: false,
          readonlyResolved: false,
          evidence: [],
          nextProbePlan: {
            objective: 'locate_and_write_field',
            needsLlm: false,
            requiredEvidence: ['dom_binding', 'readback_verified'],
            interactionProtocol: 'direct_input',
            readbackProtocol: 'structured_value',
            candidateHints: {
              controlFamily: 'text',
              selector: null,
              exhaustedProtocols: [],
              exhaustedTargets: [],
              lastFailureKind: null,
            },
          },
        },
      ] as any,
    });

    expect(repairSpy).toHaveBeenCalledTimes(1);
    expect(result.queue[0]?.resolvedCandidates).toEqual([]);
  });
});
