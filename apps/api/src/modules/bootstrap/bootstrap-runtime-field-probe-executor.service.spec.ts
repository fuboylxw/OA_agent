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

  it('accumulates only successfully observed probe steps and replays a final consolidated probe', async () => {
    const runtimeProber = {
      probeExecution: jest.fn()
        .mockResolvedValueOnce(createExecution('reason', 'filled'))
        .mockResolvedValueOnce(createExecution())
        .mockResolvedValueOnce(createExecution('reason', 'filled')),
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

    expect(runtimeProber.probeExecution).toHaveBeenCalledTimes(5);
    const firstDefinition = runtimeProber.probeExecution.mock.calls[0][0].uiHints.pageFlowDefinition;
    expect(firstDefinition.runtime.preflight.steps.map((step: any) => step.fieldKey || step.builtin)).toEqual([
      undefined,
      'reason',
      'capture_form_submit',
    ]);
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
      'reason',
      'category',
      'capture_form_submit',
    ]);

    const finalDefinition = runtimeProber.probeExecution.mock.calls[4][0].uiHints.pageFlowDefinition;
    expect(finalDefinition.runtime.preflight.steps.map((step: any) => step.fieldKey || step.builtin)).toEqual([
      undefined,
      'reason',
      'capture_form_submit',
    ]);

    expect(result.runs).toHaveLength(3);
    expect(result.runs[0].evidence).toEqual(expect.objectContaining({
      observed: true,
      outcomeState: 'filled',
      readbackVerified: true,
    }));
    expect(result.runs[1].evidence.observed).toBe(false);
    expect(result.runs[1].candidate.protocol).toBe('choice_group');
    expect(result.runs[2].candidate.protocol).toBe('picker_dialog');
    expect(result.runs[2].evidence.observed).toBe(false);
    expect(result.queue[0]?.resolvedCandidates[0]).toEqual(expect.objectContaining({
      selector: '#field0005',
      role: 'input',
      formId: 'form-main',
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
});
