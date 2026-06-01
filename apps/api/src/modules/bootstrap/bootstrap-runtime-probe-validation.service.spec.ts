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
      latestProbeExecution: null,
      finalUiHints: {
        pageFlowDefinition: createDirectLinkDefinition(),
      },
      finalDefinition: createDirectLinkDefinition(),
      finalProbeUiHints: {
        pageFlowDefinition: createDirectLinkDefinition(),
      },
      finalProbeDefinition: createDirectLinkDefinition(),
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

  it('reuses the latest field-probe execution when no final consolidation probe exists', async () => {
    const { service, fieldProbeExecutor } = createService();
    const initialExecution = {
      packet: { success: true },
      submitResult: {
        success: true,
        submissionId: 'REQ-1',
        metadata: {
          businessTruth: {
            status: 'positive',
            signals: ['response.businessRecordId'],
          },
          businessRecordIds: ['REQ-1'],
          preflight: {
            extractedValues: {
              fieldOutcomes: {
                reason: {
                  state: 'filled',
                  requestFieldKey: 'reason',
                  actualFieldKey: 'reason',
                  requestedValue: '家中有事',
                  readbackValue: '家中有事',
                  readbackVerified: false,
                },
              },
              filledFields: {
                reason: true,
              },
            },
          },
        },
      },
    };
    const latestExecution = {
      packet: { success: true },
      submitResult: {
        success: true,
        submissionId: 'REQ-1',
        metadata: {
          businessTruth: {
            status: 'positive',
            signals: ['response.businessRecordId'],
          },
          businessRecordIds: ['REQ-1'],
          preflight: {
            extractedValues: {
              fieldOutcomes: {
                reason: {
                  state: 'filled',
                  requestFieldKey: 'reason',
                  actualFieldKey: 'reason',
                  requestedValue: '家中有事',
                  readbackValue: '家中有事',
                  readbackVerified: true,
                },
              },
              filledFields: {
                reason: true,
              },
            },
          },
        },
      },
    };
    const executorSpy = jest.spyOn(fieldProbeExecutor, 'executeQueue').mockResolvedValue({
      queue: [],
      attempts: [],
      runs: [],
      finalProbeExecution: null,
      latestProbeExecution: {
        execution: latestExecution as any,
        queryResult: null,
        statusAvailable: false,
        probeAttempts: [],
        llmAssistUsed: false,
      },
      finalUiHints: {
        pageFlowDefinition: createDirectLinkDefinition(),
      },
      finalDefinition: createDirectLinkDefinition(),
      finalProbeUiHints: {
        pageFlowDefinition: createDirectLinkDefinition(),
      },
      finalProbeDefinition: createDirectLinkDefinition(),
    } as any);

    const result = await (service as any).retryFieldProbeQueueIfNeeded({
      input: {
        tenantId: 'tenant-1',
        connectorId: 'connector-temp-1',
        processCode: 'leave_request',
        processName: '请假申请',
        uiHints: {
          pageFlowDefinition: createDirectLinkDefinition(),
        },
      },
      formData: {
        reason: '家中有事',
      },
      attachments: [],
      initialResult: {
        fieldProbeResults: [
          {
            fieldKey: 'reason',
            label: '请假事由',
            probeStatus: 'needs_probe',
          },
        ],
      },
      initialExecution: {
        execution: initialExecution as any,
        queryResult: null,
        statusAvailable: false,
        probeAttempts: [],
        llmAssistUsed: false,
      },
    });

    expect(executorSpy).toHaveBeenCalledTimes(1);
    expect(result).toEqual(expect.objectContaining({
      execution: latestExecution,
      queryResult: null,
      statusAvailable: false,
      llmAssistUsed: false,
    }));
  });

  it('keeps field-probe queue attempts when no probe execution is produced', async () => {
    const { service, fieldProbeExecutor } = createService();
    const initialExecution = {
      packet: { success: true },
      submitResult: {
        success: true,
        submissionId: 'REQ-QUEUE-1',
        metadata: {
          preflight: {
            extractedValues: {
              fieldOutcomes: {},
            },
          },
        },
      },
    };
    const queueAttempt = {
      phase: 'field_probe',
      strategy: 'field_evidence_evaluation',
      accessPath: 'browser',
      mode: 'deterministic',
      startedAt: '2026-05-08T00:00:00.000Z',
      finishedAt: '2026-05-08T00:00:01.000Z',
      success: false,
      confirmed: false,
      error: 'unsupported_field_probe_control_family',
      details: {
        fieldKey: 'reason',
      },
    };
    jest.spyOn(fieldProbeExecutor, 'executeQueue').mockResolvedValue({
      queue: [],
      attempts: [queueAttempt],
      runs: [],
      finalProbeExecution: null,
      latestProbeExecution: null,
      finalUiHints: {
        pageFlowDefinition: createDirectLinkDefinition(),
      },
      finalDefinition: createDirectLinkDefinition(),
      finalProbeUiHints: {
        pageFlowDefinition: createDirectLinkDefinition(),
      },
      finalProbeDefinition: createDirectLinkDefinition(),
    } as any);

    const result = await (service as any).retryFieldProbeQueueIfNeeded({
      input: {
        tenantId: 'tenant-1',
        connectorId: 'connector-temp-1',
        processCode: 'leave_request',
        processName: '请假申请',
        uiHints: {
          pageFlowDefinition: createDirectLinkDefinition(),
        },
      },
      formData: {
        reason: '家中有事',
      },
      attachments: [],
      initialResult: {
        fieldProbeResults: [
          {
            fieldKey: 'reason',
            label: '请假事由',
            probeStatus: 'needs_probe',
          },
        ],
      },
      initialExecution: {
        execution: initialExecution as any,
        queryResult: null,
        statusAvailable: false,
        probeAttempts: [],
        llmAssistUsed: false,
      },
    });

    expect(result).toEqual(expect.objectContaining({
      execution: initialExecution,
      probeAttempts: [queueAttempt],
    }));
  });

  it('does not trigger a final whole-flow verification after field probe queue execution', async () => {
    const { service, fieldProbeExecutor, deliveryOrchestrator } = createService();
    const initialExecution = {
      packet: { success: true },
      submitResult: {
        success: true,
        submissionId: 'REQ-NO-FINAL-1',
        metadata: {
          preflight: {
            extractedValues: {
              fieldOutcomes: {},
            },
          },
        },
      },
    };
    jest.spyOn(fieldProbeExecutor, 'executeQueue').mockResolvedValue({
      queue: [],
      attempts: [],
      runs: [
        {
          evidence: {
            confirmed: true,
          },
          probeExecution: {
            execution: initialExecution,
            queryResult: null,
            statusAvailable: false,
            probeAttempts: [],
            llmAssistUsed: false,
          },
        },
      ],
      finalProbeExecution: null,
      latestProbeExecution: {
        execution: initialExecution as any,
        queryResult: null,
        statusAvailable: false,
        probeAttempts: [],
        llmAssistUsed: false,
      },
      finalUiHints: {
        pageFlowDefinition: createDirectLinkDefinition(),
      },
      finalDefinition: createDirectLinkDefinition({
        runtime: {
          preflight: {
            steps: [
              { type: 'goto', value: 'https://oa.example.com/form/leave' },
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
        },
      }),
      finalProbeUiHints: {
        pageFlowDefinition: createDirectLinkDefinition(),
      },
      finalProbeDefinition: createDirectLinkDefinition({
        runtime: {
          preflight: {
            steps: [
              { type: 'goto', value: 'https://oa.example.com/form/leave' },
            ],
          },
        },
      }),
    } as any);

    const result = await (service as any).retryFieldProbeQueueIfNeeded({
      input: {
        tenantId: 'tenant-1',
        connectorId: 'connector-temp-1',
        processCode: 'leave_request',
        processName: '请假申请',
        uiHints: {
          pageFlowDefinition: createDirectLinkDefinition(),
        },
      },
      formData: {
        reason: '家中有事',
      },
      attachments: [],
      initialResult: {
        fieldProbeResults: [
          {
            fieldKey: 'reason',
            label: '请假事由',
            probeStatus: 'needs_probe',
          },
        ],
      },
      initialExecution: {
        execution: initialExecution as any,
        queryResult: null,
        statusAvailable: false,
        probeAttempts: [],
        llmAssistUsed: false,
      },
    });

    expect(deliveryOrchestrator.submit).not.toHaveBeenCalled();
    expect(result).toEqual(expect.objectContaining({
      execution: initialExecution,
      statusAvailable: false,
    }));
  });

  it('preserves successful initial submit truth when confirmed field probe later times out', async () => {
    const { service } = createService();
    const initialExecution = {
      packet: { success: true },
      submitResult: {
        success: true,
        submissionId: 'REQ-INIT-1',
        metadata: {
          pageFlowDefinition: {
            processCode: 'leave_request',
            processName: '请假申请',
          },
          preflight: {
            extractedValues: {
              fieldOutcomes: {
                reason: {
                  state: 'filled',
                  requestFieldKey: 'reason',
                  actualFieldKey: 'reason',
                  requestedValue: '家中有事',
                  readbackValue: '家中有事',
                  readbackVerified: true,
                },
              },
              filledFields: {
                reason: true,
              },
              submitCaptureEvents: [
                {
                  fields: {
                    reason: '家中有事',
                  },
                },
              ],
            },
          },
        },
      },
    };
    const refinedExecution = {
      packet: { success: false },
      submitResult: {
        success: false,
        errorMessage: 'Browser step timed out after 2007ms: index=-1, type=submit:initialize',
        metadata: {
          pageFlowDefinition: {
            processCode: 'leave_request',
            processName: '请假申请',
            fields: [{ key: 'reason', label: '请假事由' }],
          },
          preflight: {
            extractedValues: {
              fieldOutcomes: {
                reason: {
                  state: 'filled',
                  requestFieldKey: 'reason',
                  actualFieldKey: 'reason',
                  requestedValue: '家中有事 __probe__reason__e1',
                  readbackValue: '家中有事 __probe__reason__e1',
                  readbackVerified: true,
                },
              },
              filledFields: {
                reason: true,
              },
              fieldProbeAttempts: [
                {
                  fieldKey: 'reason',
                  requestedValue: '家中有事 __probe__reason__e1',
                  readbackValue: '家中有事 __probe__reason__e1',
                },
              ],
            },
          },
        },
      },
    };

    const merged = (service as any).mergeFieldProbeRefinedExecution({
      initialExecution: {
        execution: initialExecution,
        queryResult: {
          packet: { success: true },
          statusResult: {
            found: true,
            exists: true,
            recordExists: true,
          },
        },
        statusAvailable: true,
        probeAttempts: [
          {
            phase: 'submit',
            strategy: 'delivery_submit',
            accessPath: 'url',
            mode: 'deterministic',
            startedAt: '2026-05-30T00:00:00.000Z',
            finishedAt: '2026-05-30T00:00:01.000Z',
            success: true,
            confirmed: true,
          },
        ],
        llmAssistUsed: false,
      },
      refinedExecution: {
        execution: refinedExecution,
        queryResult: null,
        statusAvailable: false,
        probeAttempts: [
          {
            phase: 'submit',
            strategy: 'delivery_submit',
            accessPath: 'url',
            mode: 'deterministic',
            startedAt: '2026-05-30T00:00:00.000Z',
            finishedAt: '2026-05-30T00:00:01.000Z',
            success: true,
            confirmed: true,
          },
          {
            phase: 'field_probe',
            strategy: 'field_evidence_evaluation',
            accessPath: 'browser',
            mode: 'deterministic',
            startedAt: '2026-05-30T00:00:02.000Z',
            finishedAt: '2026-05-30T00:00:03.000Z',
            success: true,
            confirmed: true,
            details: {
              fieldKey: 'reason',
            },
          },
          {
            phase: 'submit',
            strategy: 'delivery_submit',
            accessPath: 'url',
            mode: 'deterministic',
            startedAt: '2026-05-30T00:00:04.000Z',
            finishedAt: '2026-05-30T00:00:05.000Z',
            success: false,
            confirmed: false,
            error: 'Browser step timed out after 2007ms: index=-1, type=submit:initialize',
          },
        ],
        llmAssistUsed: false,
      },
    });

    expect(merged.execution.submitResult.success).toBe(true);
    expect(merged.queryResult).toEqual(expect.objectContaining({
      packet: { success: true },
    }));
    expect(merged.execution.submitResult.metadata.preflight.extractedValues.fieldProbeAttempts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fieldKey: 'reason',
        }),
      ]),
    );
    expect(merged.execution.submitResult.metadata.pageFlowDefinition).toEqual(
      expect.objectContaining({
        fields: [{ key: 'reason', label: '请假事由' }],
      }),
    );
  });

  it('preserves initially confirmed business truth when refined field probing returns an unconfirmed query result', () => {
    const { service } = createService();
    const initialQueryResult = {
      packet: {
        success: true,
        output: {
          recordExists: true,
          businessRecordId: 'biz-123',
        },
      },
      statusResult: {
        status: 'draft_saved',
        found: true,
        exists: true,
        recordExists: true,
        businessRecordId: 'biz-123',
      },
    };
    const refinedQueryResult = {
      packet: {
        success: false,
      },
      statusResult: {
        status: 'draft_saved',
      },
    };

    const merged = (service as any).mergeFieldProbeRefinedExecution({
      initialExecution: {
        execution: {
          submitResult: {
            success: true,
            metadata: {},
          },
        },
        queryResult: initialQueryResult,
        statusAvailable: true,
        probeAttempts: [],
        llmAssistUsed: true,
      },
      refinedExecution: {
        execution: {
          submitResult: {
            success: true,
            metadata: {},
          },
        },
        queryResult: refinedQueryResult,
        statusAvailable: true,
        probeAttempts: [
          {
            phase: 'field_probe',
            strategy: 'field_evidence_evaluation',
            accessPath: 'browser',
            mode: 'deterministic',
            startedAt: '2026-05-30T00:00:02.000Z',
            finishedAt: '2026-05-30T00:00:03.000Z',
            success: false,
            confirmed: false,
            details: {
              fieldKey: 'field_1',
            },
          },
        ],
        llmAssistUsed: false,
      },
    });

    expect(merged.queryResult).toEqual(initialQueryResult);
    expect(merged.statusAvailable).toBe(true);
    expect(merged.llmAssistUsed).toBe(true);
  });

  it('keeps declared field labels when merging dynamic readback expected fields', () => {
    const { service } = createService();
    const merged = (service as any).mergeDynamicReadbackExpectedFields(
      [
        {
          fieldKey: 'field_9',
          label: '信访方式',
          value: '来电信访',
        },
        {
          fieldKey: 'field_10',
          label: '身份',
          value: '学生',
        },
      ],
      {
        definition: {
          fields: [
            { key: 'field_9', label: '访件来源', type: 'radio' },
            { key: 'field_10', label: '信访人员类别', type: 'radio' },
          ],
        },
        formData: {
          field_9: '来电信访',
          field_10: '学生',
        },
      },
    );

    expect(merged).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_9',
        label: '访件来源',
        value: '来电信访',
      }),
      expect.objectContaining({
        fieldKey: 'field_10',
        label: '信访人员类别',
        value: '学生',
      }),
    ]));
  });

  it('merges refined field probe evidence into the initial execution even when refined submit succeeds', () => {
    const { service } = createService();
    const initialExecution = {
      packet: { success: true },
      submitResult: {
        success: true,
        submissionId: 'REQ-INIT-MERGE-1',
        metadata: {
          pageFlowDefinition: {
            processCode: 'petition',
            processName: '信访登记',
            fields: [{ key: 'field_4', label: '信访标题' }],
          },
          preflight: {
            extractedValues: {
              fieldOutcomes: {
                field_9: {
                  state: 'choice_selected',
                  requestFieldKey: 'field_9',
                  actualFieldKey: 'field_9',
                  requestedValue: '来电信访',
                  readbackValue: '来电信访',
                  readbackVerified: true,
                },
              },
              filledFields: {
                field_9: true,
              },
              submitCaptureEvents: [
                {
                  fields: {
                    field_9: '来电信访',
                  },
                },
              ],
            },
          },
        },
      },
    };
    const refinedExecution = {
      packet: { success: true },
      submitResult: {
        success: true,
        submissionId: 'REQ-INIT-MERGE-1',
        metadata: {
          pageFlowDefinition: {
            processCode: 'petition',
            processName: '信访登记',
            fields: [{ key: 'field_4', label: '信访标题' }],
          },
          preflight: {
            extractedValues: {
              fieldOutcomes: {
                field_4: {
                  state: 'filled',
                  requestFieldKey: 'field_4',
                  actualFieldKey: 'field_4',
                  requestedValue: '信访标题示例',
                  readbackValue: '信访标题示例',
                  readbackVerified: false,
                },
              },
              filledFields: {
                field_4: true,
              },
              fieldProbeAttempts: [
                {
                  fieldKey: 'field_4',
                  label: '信访标题',
                  requestedValue: '信访标题示例',
                },
              ],
            },
          },
        },
      },
    };

    const merged = (service as any).mergeFieldProbeRefinedExecution({
      initialExecution: {
        execution: initialExecution,
        queryResult: {
          packet: { success: true },
          statusResult: {
            found: true,
            exists: true,
            recordExists: true,
          },
        },
        statusAvailable: true,
        probeAttempts: [
          {
            phase: 'submit',
            strategy: 'delivery_submit',
            accessPath: 'url',
            mode: 'deterministic',
            startedAt: '2026-05-31T00:00:00.000Z',
            finishedAt: '2026-05-31T00:00:01.000Z',
            success: true,
            confirmed: true,
          },
        ],
        llmAssistUsed: true,
      },
      refinedExecution: {
        execution: refinedExecution,
        queryResult: null,
        statusAvailable: false,
        probeAttempts: [
          {
            phase: 'field_probe',
            strategy: 'field_evidence_evaluation',
            accessPath: 'browser',
            mode: 'deterministic',
            startedAt: '2026-05-31T00:00:02.000Z',
            finishedAt: '2026-05-31T00:00:03.000Z',
            success: false,
            confirmed: false,
            details: {
              fieldKey: 'field_4',
            },
          },
        ],
        llmAssistUsed: false,
      },
    });

    expect(merged.execution.submitResult.success).toBe(true);
    expect(merged.execution.submitResult.metadata.preflight.extractedValues.fieldOutcomes).toEqual(
      expect.objectContaining({
        field_9: expect.objectContaining({
          requestedValue: '来电信访',
        }),
        field_4: expect.objectContaining({
          requestedValue: '信访标题示例',
        }),
      }),
    );
    expect(merged.execution.submitResult.metadata.preflight.extractedValues.submitCaptureEvents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fields: expect.objectContaining({
            field_9: '来电信访',
          }),
        }),
      ]),
    );
    expect(merged.queryResult).toEqual(expect.objectContaining({
      packet: { success: true },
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

  it('marks a field as verified from strong readback evidence even when declared coverage is still unfilled', () => {
    const { service } = createService();
    const result = (service as any).buildFieldProbeResults(
      [
        {
          fieldKey: 'field_4',
          label: '信访标题',
          required: true,
          role: 'applicant_input',
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
      [
        {
          fieldKey: 'field_4',
          label: '信访标题',
          required: true,
          role: 'applicant_input',
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value', 'runtime_filled_field', 'dom_binding', 'readback_verified'],
        },
      ],
      {
        fieldOutcomes: {
          field_4: {
            state: 'filled',
            requestFieldKey: 'field_4',
            actualFieldKey: 'field_4',
            requestedValue: '信访标题示例',
            readbackValue: '信访标题示例',
            readbackVerified: true,
          },
        },
      },
      [
        {
          fieldKey: 'field_4',
          label: '信访标题',
          selector: '#field0004',
          controlFamily: 'text',
          evidence: ['dom_binding', 'readback_verified'],
          source: 'field_outcomes',
          readbackVerified: true,
          verificationStatus: 'readback_verified',
          truthLevel: 'readback_verified',
        },
      ] as any,
      { field_4: '信访标题示例' },
      { success: true, metadata: {}, errorMessage: undefined } as any,
      null,
      [],
    );

    expect(result).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_4',
        probeStatus: 'verified',
        readbackVerified: true,
      }),
    ]));
  });

  it('ignores internal derived record ids when collecting business record evidence', () => {
    const { service } = createService();
    const result = (service as any).collectBusinessRecordEvidence(
      {
        success: true,
        submissionId: 'RPA-FLOW_E7744A57-f52d713a41',
        metadata: {
          businessTruth: {
            status: 'positive',
            transportSuccess: true,
            signals: ['response.terminalBusinessRecordId'],
          },
          businessRecordIds: ['RPA-FLOW_E7744A57-f52d713a41'],
          response: {
            data: {
              businessRecordId: 'RPA-FLOW_E7744A57-f52d713a41',
            },
          },
        },
      },
      {
        packet: {
          success: true,
          output: {
            submissionId: 'RPA-FLOW_E7744A57-f52d713a41',
            businessRecordId: 'RPA-FLOW_E7744A57-f52d713a41',
            businessRecordIds: ['RPA-FLOW_E7744A57-f52d713a41'],
          },
        },
        statusResult: {
          status: 'draft_saved',
          submissionId: 'RPA-FLOW_E7744A57-f52d713a41',
          businessRecordId: 'RPA-FLOW_E7744A57-f52d713a41',
          statusDetail: {
            businessRecordIds: ['RPA-FLOW_E7744A57-f52d713a41'],
          },
        },
      } as any,
      {},
      'draft',
    );

    expect(result).toEqual({
      hasBusinessRecord: false,
      recordIds: [],
      queryConfirmed: false,
      submitConfirmed: false,
      completionKind: 'draft',
    });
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
        evidence: expect.arrayContaining(['generated_form_value']),
      }),
    ]);
    expect(merged[0].evidence).not.toEqual(expect.arrayContaining([
      'dom_binding',
      'readback_verified',
      'runtime_filled_field',
    ]));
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

  it('canonicalizes duplicate runtime contracts into a single semantic contract', () => {
    const { service } = createService();
    const index = (service as any).buildRuntimeFieldContractIdentityIndex([
      {
        fieldKey: 'field0005',
        canonicalFieldKey: 'start_date',
        label: '请假开始时间',
        aliases: ['开始日期'],
        selector: '#field0005',
        source: 'field_outcomes',
        filled: true,
        evidence: ['dom_binding', 'readback_verified'],
        readbackVerified: true,
      },
      {
        fieldKey: 'start_date',
        canonicalFieldKey: 'start_date',
        label: '开始日期',
        requestFieldName: 'field0005',
        source: 'resolved_field_bindings',
        filled: true,
        evidence: ['request_binding'],
      },
      {
        fieldKey: '开始日期',
        canonicalFieldKey: 'start_date',
        label: '开始日期',
        selector: '#field0005',
        source: 'filled_fields',
        filled: true,
        evidence: ['dom_binding'],
      },
    ]);

    const contract = (service as any).findRuntimeFieldContractByDeclaredField(
      index,
      { fieldKey: 'start_date', label: '开始日期' },
      null,
    );

    expect(contract).toEqual(expect.objectContaining({
      fieldKey: 'start_date',
      canonicalFieldKey: 'start_date',
      selector: '#field0005',
      requestFieldName: 'field0005',
      readbackVerified: true,
    }));
    expect(contract.aliases).toEqual(expect.arrayContaining([
      'start_date',
      '开始日期',
      'field0005',
      '请假开始时间',
    ]));
  });

  it('treats runtime outcomes as aligned when declared field identity matches even if actual label differs', () => {
    const { service } = createService();
    const result = (service as any).buildExecutionResult({
      checkedAt: '2026-05-28T00:00:00.000Z',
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
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-LEAVE-1'],
            preflight: {
              extractedValues: {
                filledFields: {
                  field_2: true,
                },
                fieldOutcomes: {
                  field_2: {
                    state: 'filled',
                    requestFieldKey: 'field_2',
                    requestFieldLabel: '开始日期',
                    actualFieldKey: 'field0005',
                    actualFieldLabel: '请假开始时间',
                    requestedValue: '2026-04-20',
                    readbackValue: '2026-04-20',
                    readbackVerified: true,
                    interactionProtocol: 'direct_input',
                    readbackProtocol: 'structured_value',
                  },
                },
              },
            },
          },
        },
      },
      queryResult: null,
      statusAvailable: false,
      safeCompletionKind: 'draft',
      formData: {
        field_2: '2026-04-20',
      },
      declaredFieldCoverage: [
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
    });

    expect(result.fieldProbeResults).toEqual([
      expect.objectContaining({
        fieldKey: 'field_2',
        probeStatus: 'verified',
        matchedRuntimeFieldKey: 'field_2',
        readbackVerified: true,
        blockingReason: null,
        evidence: expect.arrayContaining([
          'generated_form_value',
          'outcome_filled',
          'dom_binding',
          'readback_verified',
          'field_probe_readback_verified',
        ]),
      }),
    ]);
    expect(result.fieldProbeSummary).toEqual(expect.objectContaining({
      verifiedFields: 1,
      blockedFields: 0,
      unverifiedHardFieldKeys: [],
    }));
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
      failureType: 'field_verification_incomplete',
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
        writeContract: expect.objectContaining({
          target: expect.objectContaining({
            requestFieldName: 'value',
          }),
        }),
        readbackContract: expect.objectContaining({
          target: expect.objectContaining({
            readbackPath: 'statusResult.statusDetail.fieldReadbackEvidence.0.value',
          }),
        }),
        requestPatches: expect.arrayContaining([
          expect.objectContaining({
            scope: 'body',
            path: '_json_params.masterData.field0008.value',
          }),
        ]),
      }),
    ]));
  });

  it('does not treat learned query runtime expectedFields as real status readback evidence', () => {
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
          submissionId: 'REQ-SELF-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-SELF-1'],
            preflight: {
              extractedValues: {
                filledFields: {
                  field_1: true,
                },
                fieldOutcomes: {
                  field_1: {
                    state: 'filled',
                    requestFieldKey: 'field_1',
                    requestFieldLabel: '登记人',
                    requestedValue: '刘兴伟',
                    actualFieldKey: 'field_1',
                    actualFieldLabel: '登记人',
                    actualFieldSelector: '#field0003_format',
                    readbackValue: '登记人',
                    readbackVerified: false,
                  },
                },
              },
            },
          },
        },
      },
      queryResult: {
        packet: {
          success: true,
          output: {
            businessRecordExists: true,
            businessRecordId: 'REQ-SELF-1',
          },
        },
        statusResult: {
          status: 'draft_saved',
          exists: true,
          businessRecordId: 'REQ-SELF-1',
          statusDetail: {
            businessRecordExists: true,
            businessRecordId: 'REQ-SELF-1',
            learnedQueryRuntime: {
              queryStatusAction: {
                steps: [
                  { type: 'goto' },
                  { type: 'wait' },
                  {
                    type: 'evaluate',
                    builtin: 'verify_business_record_readback',
                    options: {
                      expectedFields: [
                        {
                          fieldKey: 'field_1',
                          label: '登记人',
                          value: '刘兴伟',
                        },
                      ],
                    },
                  },
                ],
              },
            },
          },
        },
      } as any,
      statusAvailable: true,
      safeCompletionKind: 'draft',
      formData: {
        field_1: '刘兴伟',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '登记人',
          required: false,
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        probeStatus: 'needs_probe',
        businessVerified: false,
        readbackVerified: false,
      }),
    ]));
    expect(result.runtimeFieldContracts || []).not.toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        verificationStatus: 'business_verified',
      }),
    ]));
  });

  it('promotes probe-verified fields into runtime contracts even without request patch evidence', () => {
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
          submissionId: 'REQ-PROBE-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-PROBE-1'],
            preflight: {
              extractedValues: {
                filledFields: {
                  field_1: true,
                },
                fieldOutcomes: {
                  field_1: {
                    state: 'filled',
                    requestFieldKey: 'field_1',
                    requestFieldLabel: '登记人',
                    requestedValue: '刘兴伟',
                    actualFieldKey: 'field_1',
                    actualFieldLabel: '登记人',
                    actualFieldSelector: '#field0003',
                    readbackValue: '刘兴伟',
                    readbackVerified: true,
                  },
                },
              },
            },
          },
        },
      },
      queryResult: {
        packet: {
          success: true,
          output: {
            fieldReadbackEvidence: [
              {
                fieldKey: 'field_1',
                label: '登记人',
                value: '刘兴伟',
                source: 'document.text',
              },
            ],
          },
        },
        statusResult: {
          status: 'draft_saved',
          statusDetail: {
            fieldReadbackEvidence: [
              {
                fieldKey: 'field_1',
                label: '登记人',
                value: '刘兴伟',
                source: 'document.text',
              },
            ],
          },
        },
      } as any,
      statusAvailable: true,
      safeCompletionKind: 'draft',
      formData: {
        field_1: '刘兴伟',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '登记人',
          required: false,
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        probeStatus: 'verified',
        readbackVerified: true,
      }),
    ]));
    expect(result.runtimeFieldContracts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        verificationStatus: 'business_verified',
        truthLevel: 'business_verified',
        readbackVerified: true,
        requestPatches: [],
      }),
    ]));
  });

  it('passes runtime probe when submit network truth is confirmed even without query readback', () => {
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
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordSignals: ['response.businessRecordId'],
            businessRecordIds: ['DRAFT-1001'],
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
    expect(result.probeSummary).toBeUndefined();
    expect(result.businessRecordEvidence).toEqual(expect.objectContaining({
      hasBusinessRecord: true,
      recordIds: ['DRAFT-1001'],
      queryConfirmed: false,
      submitConfirmed: true,
    }));
  });

  it('does not treat partial multi-choice match as field business verification', () => {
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
          submissionId: 'REQ-CHOICE-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordSignals: ['response.businessRecordId'],
            businessRecordIds: ['REQ-CHOICE-1'],
            request: {
              body: {
                sealTypes: '党委公章',
              },
            },
            preflight: {
              extractedValues: {
                filledFields: {
                  field_3: true,
                },
                fieldOutcomes: {
                  field_3: {
                    state: 'choice_selected',
                    actualControlType: 'checkbox',
                    requestFieldKey: 'field_3',
                    requestFieldLabel: '用印类型',
                    actualFieldLabel: '用印类型',
                    requestedValue: '党委公章、学校公章',
                    readbackValue: '党委公章',
                    readbackVerified: false,
                  },
                },
                resolvedFieldBindings: [
                  {
                    fieldKey: 'field_3',
                    label: '用印类型',
                    requestFieldName: 'sealTypes',
                    controlFamily: 'checkbox',
                    interactionProtocol: 'choice_group',
                    requestedValue: '党委公章、学校公章',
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
      formData: {
        field_3: '党委公章、学校公章',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_3',
          label: '用印类型',
          required: true,
          controlType: 'checkbox',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_3',
        requestVerified: false,
        businessVerified: false,
        probeStatus: 'needs_probe',
      }),
    ]));
    expect(result).toEqual(expect.objectContaining({
      status: 'blocked',
      overall: 'partial',
      failureType: 'field_verification_incomplete',
    }));
  });

  it('prefers observed complex-control protocols over stale explicit direct-input hints', () => {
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
          submissionId: 'REQ-CHOICE-2',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-CHOICE-2'],
            preflight: {
              extractedValues: {
                filledFields: {
                  field_3: true,
                },
                fieldOutcomes: {
                  field_3: {
                    state: 'choice_selected',
                    actualControlType: 'checkbox',
                    actualControlRole: 'checkbox',
                    requestFieldKey: 'field_3',
                    requestFieldLabel: '用印类型',
                    actualFieldLabel: '用印类型',
                    requestedValue: '党委公章、学校公章',
                    readbackValue: '党委公章',
                    readbackVerified: false,
                    interactionProtocol: 'direct_input',
                    readbackProtocol: 'structured_value',
                  },
                },
              },
            },
          },
        },
      },
      queryResult: null,
      statusAvailable: false,
      safeCompletionKind: 'draft',
      formData: {
        field_3: '党委公章、学校公章',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_3',
          label: '用印类型',
          required: true,
          controlType: 'checkbox',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_3',
        controlFamily: 'checkbox',
        interactionProtocol: 'choice_group',
        readbackProtocol: 'structured_choice',
      }),
    ]));
  });

  it('does not carry forward a weak label-echo selector as the next probe default candidate', () => {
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
          submissionId: 'REQ-TEXT-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-TEXT-1'],
            preflight: {
              extractedValues: {
                filledFields: {
                  field_1: true,
                },
                fieldOutcomes: {
                  field_1: {
                    state: 'filled',
                    actualControlType: 'input:text',
                    requestFieldKey: 'field_1',
                    requestFieldLabel: '登记人',
                    actualFieldLabel: '登记人',
                    actualFieldSelector: '#field0003_format',
                    selector: '#field0003_format',
                    requestedValue: '刘兴伟',
                    readbackValue: '登记人',
                    readbackVerified: false,
                    interactionProtocol: 'direct_input',
                    readbackProtocol: 'structured_value',
                  },
                },
              },
            },
          },
        },
      },
      queryResult: null,
      statusAvailable: false,
      safeCompletionKind: 'draft',
      formData: {
        field_1: '刘兴伟',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '登记人',
          required: false,
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        probeStatus: 'needs_probe',
        nextProbePlan: expect.objectContaining({
          candidateHints: expect.objectContaining({
            selector: null,
          }),
        }),
      }),
    ]));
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

  it('keeps runtime probe blocked when submit business truth exists but declared fields still lack strong verification', () => {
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
      failureType: 'field_verification_incomplete',
    }));
    expect(result.probeSummary).toBeUndefined();
    expect(result.businessRecordEvidence).toEqual(expect.objectContaining({
      hasBusinessRecord: true,
      recordIds: ['DRAFT-9001', 'AFFAIR-9002'],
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

  it('treats business-verified field evidence as verified even if initial declared coverage was unfilled', () => {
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
          submissionId: 'REQ-BIZ-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-BIZ-1'],
            request: {
              body: {
                field0003: '张三',
              },
            },
            preflight: {
              extractedValues: {
                resolvedFieldMappings: [
                  {
                    fieldKey: 'field_1',
                    target: {
                      selector: '#field0003',
                      label: '登记人',
                      requestFieldName: 'field0003',
                      requestedValue: '张三',
                      readbackValue: '张三',
                      readbackVerified: true,
                    },
                    readbackVerified: true,
                  },
                ],
                fieldOutcomes: {
                  field_1: {
                    state: 'filled',
                    requestFieldKey: 'field_1',
                    actualFieldKey: 'field_1',
                    requestFieldName: 'field0003',
                    requestedValue: '张三',
                    readbackValue: '张三',
                    readbackVerified: true,
                  },
                },
              },
            },
          },
        },
      },
      queryResult: {
        packet: {
          success: true,
          output: {
            form: {
              field0003: '张三',
            },
          },
        },
        statusResult: {
          status: 'ok',
          exists: true,
          businessRecordId: 'REQ-BIZ-1',
          statusDetail: {
            form: {
              field0003: '张三',
            },
          },
        },
      } as any,
      statusAvailable: true,
      safeCompletionKind: 'draft',
      formData: {
        field_1: '张三',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '登记人',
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
      failureType: undefined,
    }));
    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        probeStatus: 'verified',
        requestVerified: true,
        businessVerified: true,
        readbackVerified: true,
      }),
    ]));
    expect(result.declaredFieldCoverage).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        filled: true,
        evidence: expect.arrayContaining(['runtime_business_verified']),
      }),
    ]));
  });

  it('verifies field values from captured intermediate submit requests without creating non-executable patches', () => {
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
          submissionId: 'REQ-CAPTURE-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-CAPTURE-1'],
            request: {
              body: {
                finalOnly: true,
              },
            },
            preflight: {
              extractedValues: {
                submitCaptureEvents: [
                  {
                    type: 'xhr',
                    action: 'https://oa.example.com/form/saveOrUpdate',
                    method: 'post',
                    fields: {
                      _json_params: JSON.stringify({
                        masterData: {
                          formmain_0001: {
                            field0007: '2026-04-25',
                          },
                        },
                      }),
                    },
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
      formData: {
        field_1: '2026-04-25',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '日期',
          required: true,
          controlType: 'date',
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
        fieldKey: 'field_1',
        probeStatus: 'verified',
        requestVerified: true,
        businessVerified: true,
        requestPath: 'captureEvents.0.fields._json_params.masterData.formmain_0001.field0007',
      }),
    ]));
    expect(result.runtimeFieldContracts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        requestPatches: [],
      }),
    ]));
  });

  it('does not treat short substring matches as request evidence for scalar fields', () => {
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
          submissionId: 'REQ-SHORT-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-SHORT-1'],
            preflight: {
              extractedValues: {
                submitCaptureEvents: [
                  {
                    type: 'xhr',
                    action: 'https://oa.example.com/form/saveOrUpdate',
                    method: 'post',
                    fields: {
                      content: {
                        moduleType: '1',
                      },
                    },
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
      formData: {
        field_1: '13800000000',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '联系电话',
          required: true,
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        requestVerified: false,
        businessVerified: false,
        probeStatus: 'needs_probe',
      }),
    ]));
  });

  it('verifies attachment evidence from captured request bodies', () => {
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
          submissionId: 'REQ-FILE-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-FILE-1'],
            preflight: {
              extractedValues: {
                submitCaptureEvents: [
                  {
                    type: 'xhr',
                    action: 'https://oa.example.com/form/saveDraft',
                    method: 'post',
                    bodyMode: 'form',
                    rawBody: `_json_params=${encodeURIComponent(JSON.stringify({
                      attFileDomain: {
                        attachment_filename: '材料附件.pdf',
                      },
                    }))}`,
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
      formData: {
        field_3: '材料附件.pdf',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_3',
          label: '材料附件',
          required: false,
          controlType: 'file',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_3',
        probeStatus: 'verified',
        requestVerified: true,
        businessVerified: true,
        requestPath: 'captureEvents.0.rawBody._json_params.attFileDomain.attachment_filename',
      }),
    ]));
  });

  it('does not accept label-echo readback as strong field verification', () => {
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
          submissionId: 'REQ-LABEL-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-LABEL-1'],
            preflight: {
              extractedValues: {
                fieldOutcomes: {
                  field_1: {
                    state: 'filled',
                    requestFieldKey: 'field_1',
                    requestFieldLabel: '登记人',
                    actualFieldKey: 'field_1',
                    actualFieldLabel: '登记人',
                    actualFieldSelector: '#field0003_format',
                    requestedValue: '刘兴伟',
                    readbackValue: '登记人',
                    readbackVerified: true,
                  },
                },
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
      formData: {
        field_1: '刘兴伟',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '登记人',
          required: false,
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        probeStatus: 'needs_probe',
        readbackVerified: false,
      }),
    ]));
    expect(result.declaredFieldCoverage).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        filled: false,
      }),
    ]));
  });

  it('does not publish shared-selector DOM readback as independent field verification', () => {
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
          submissionId: 'REQ-SHARED-SELECTOR-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-SHARED-SELECTOR-1'],
            preflight: {
              extractedValues: {
                fieldOutcomes: {
                  field_1: {
                    state: 'filled',
                    requestFieldKey: 'field_1',
                    actualFieldKey: 'field_1',
                    actualFieldSelector: '#shared_input',
                    requestedValue: '值一',
                    readbackValue: '值一',
                    readbackVerified: true,
                  },
                  field_2: {
                    state: 'filled',
                    requestFieldKey: 'field_2',
                    actualFieldKey: 'field_2',
                    actualFieldSelector: '#shared_input',
                    requestedValue: '值二',
                    readbackValue: '值二',
                    readbackVerified: true,
                  },
                },
                filledFields: {
                  field_1: true,
                  field_2: true,
                },
              },
            },
          },
        },
      },
      queryResult: null,
      statusAvailable: false,
      safeCompletionKind: 'draft',
      formData: {
        field_1: '值一',
        field_2: '值二',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          required: true,
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
        {
          fieldKey: 'field_2',
          label: '字段二',
          required: true,
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        probeStatus: 'needs_probe',
        readbackVerified: false,
      }),
      expect.objectContaining({
        fieldKey: 'field_2',
        probeStatus: 'needs_probe',
        readbackVerified: false,
      }),
    ]));
  });

  it('allows shared-selector verification when a stronger runtime field identity uniquely matches the field', () => {
    const { service } = createService();
    const result = (service as any).buildExecutionResult({
      checkedAt: '2026-05-30T00:00:00.000Z',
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
          submissionId: 'REQ-SHARED-ID-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-SHARED-ID-1'],
            preflight: {
              extractedValues: {
                fieldOutcomes: {
                  field_1: {
                    state: 'filled',
                    requestFieldKey: 'field_1',
                    actualFieldKey: 'field_1',
                    actualFieldSelector: '#shared_input',
                    actualFieldId: 'input_a',
                    requestedValue: '值一',
                    readbackValue: '值一',
                    readbackVerified: true,
                  },
                  field_2: {
                    state: 'filled',
                    requestFieldKey: 'field_2',
                    actualFieldKey: 'field_2',
                    actualFieldSelector: '#shared_input',
                    actualFieldId: 'input_b',
                    requestedValue: '值二',
                    readbackValue: '值二',
                    readbackVerified: true,
                  },
                },
                filledFields: {
                  field_1: true,
                  field_2: true,
                },
              },
            },
          },
        },
      },
      queryResult: null,
      statusAvailable: false,
      safeCompletionKind: 'draft',
      formData: {
        field_1: '值一',
        field_2: '值二',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          required: true,
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
        {
          fieldKey: 'field_2',
          label: '字段二',
          required: true,
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        probeStatus: 'verified',
        readbackVerified: true,
      }),
      expect.objectContaining({
        fieldKey: 'field_2',
        probeStatus: 'verified',
        readbackVerified: true,
      }),
    ]));
  });

  it('upgrades a field to verified when queue field-probe confirmation adds strong evidence', () => {
    const { service } = createService();
    const result = (service as any).buildExecutionResult({
      checkedAt: '2026-05-30T00:00:00.000Z',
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
          submissionId: 'REQ-QUEUE-EVIDENCE-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-QUEUE-EVIDENCE-1'],
            preflight: {
              extractedValues: {
                fieldOutcomes: {
                  field_1: {
                    state: 'filled',
                    requestFieldKey: 'field_1',
                    actualFieldKey: 'field_1',
                    actualFieldSelector: '#field_1',
                    requestedValue: '测试值',
                    readbackValue: '测试值',
                    readbackVerified: false,
                  },
                },
                filledFields: {
                  field_1: true,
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
          businessRecordId: 'REQ-QUEUE-EVIDENCE-1',
        },
      } as any,
      statusAvailable: true,
      safeCompletionKind: 'draft',
      formData: {
        field_1: '测试值',
      },
      probeAttempts: [
        {
          phase: 'field_probe',
          strategy: 'field_evidence_evaluation',
          accessPath: 'browser',
          mode: 'deterministic',
          startedAt: '2026-05-30T00:00:01.000Z',
          finishedAt: '2026-05-30T00:00:05.000Z',
          success: true,
          confirmed: true,
          details: {
            fieldKey: 'field_1',
            label: '字段一',
            requestVerified: true,
            requestPath: 'captureEvents.0.fields.field0001',
            readbackVerified: true,
            readbackPath: '#field_1.value',
            queryPacketSuccess: true,
          },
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
    });

    expect(result.fieldProbeResults).toEqual([
      expect.objectContaining({
        fieldKey: 'field_1',
        probeStatus: 'verified',
        requestVerified: true,
        businessVerified: true,
        readbackVerified: true,
        requestPath: 'captureEvents.0.fields.field0001',
        readbackPath: '#field_1.value',
        evidence: expect.arrayContaining([
          'field_probe_queue_request_verified',
          'field_probe_queue_business_verified',
          'field_probe_queue_readback_verified',
        ]),
      }),
    ]);
  });

  it('uses option-level request bindings from field probes as publishable choice-field evidence', () => {
    const { service } = createService();
    const result = (service as any).buildExecutionResult({
      checkedAt: '2026-06-01T00:00:00.000Z',
      endpointChecks: [
        {
          endpointName: 'Choice submit',
          category: 'submit',
          method: 'URL',
          path: 'inline://choice/submit',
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
          submissionId: 'REQ-CHOICE-BINDING-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-CHOICE-BINDING-1'],
            preflight: {
              extractedValues: {
                fieldOutcomes: {
                  choice_field: {
                    state: 'choice_selected',
                    actualFieldKey: 'choice_field',
                    actualFieldLabel: '选项字段',
                    requestedValue: '选项甲、选项乙',
                    readbackValue: '选项甲',
                    readbackVerified: false,
                  },
                },
              },
            },
          },
        },
      },
      queryResult: null,
      statusAvailable: false,
      safeCompletionKind: 'draft',
      formData: {
        choice_field: '选项甲、选项乙',
      },
      probeAttempts: [
        {
          phase: 'field_probe',
          strategy: 'field_evidence_evaluation',
          accessPath: 'browser',
          mode: 'deterministic',
          startedAt: '2026-06-01T00:00:01.000Z',
          finishedAt: '2026-06-01T00:00:05.000Z',
          success: true,
          confirmed: true,
          details: {
            fieldKey: 'choice_field',
            label: '选项字段',
            requestVerified: true,
            submitSuccess: true,
            optionBindings: [
              {
                label: '选项甲',
                value: '选项甲',
                requestScope: 'body',
                requestPath: 'field0101',
                selectedValue: '1',
                unselectedValue: '0',
                verified: true,
                evidence: ['option_binding', 'request_binding'],
              },
              {
                label: '选项乙',
                value: '选项乙',
                requestScope: 'body',
                requestPath: 'field0102',
                selectedValue: '1',
                unselectedValue: '0',
                verified: true,
                evidence: ['option_binding', 'request_binding'],
              },
            ],
          },
        },
      ],
      declaredFieldCoverage: [
        {
          fieldKey: 'choice_field',
          label: '选项字段',
          required: true,
          controlType: 'checkbox',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result.overall).toBe('passed');
    expect(result.fieldProbeResults).toEqual([
      expect.objectContaining({
        fieldKey: 'choice_field',
        probeStatus: 'verified',
        requestVerified: true,
        businessVerified: true,
        optionBindings: expect.arrayContaining([
          expect.objectContaining({
            label: '选项甲',
            requestScope: 'body',
            requestPath: 'field0101',
          }),
          expect.objectContaining({
            label: '选项乙',
            requestScope: 'body',
            requestPath: 'field0102',
          }),
        ]),
      }),
    ]);
    expect(result.runtimeFieldContracts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'choice_field',
        options: expect.arrayContaining([
          expect.objectContaining({ requestPath: 'field0101' }),
          expect.objectContaining({ requestPath: 'field0102' }),
        ]),
        evidence: expect.arrayContaining(['option_binding', 'request_binding', 'readback_verified']),
      }),
    ]));
    expect(result.fieldContracts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'choice_field',
        optionBindings: expect.arrayContaining([
          expect.objectContaining({ requestPath: 'field0101' }),
          expect.objectContaining({ requestPath: 'field0102' }),
        ]),
      }),
    ]));
  });

  it('keeps a generic-selector text field in needs_probe when it only has UI readback evidence', () => {
    const { service } = createService();
    const result = (service as any).buildExecutionResult({
      checkedAt: '2026-05-30T00:00:00.000Z',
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
          submissionId: 'REQ-UI-ONLY-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-UI-ONLY-1'],
            preflight: {
              extractedValues: {
                fieldOutcomes: {
                  field_1: {
                    state: 'filled',
                    requestFieldKey: 'field_1',
                    actualFieldKey: 'field_1',
                    actualFieldSelector: 'div.field > input:nth-of-type(1)',
                    requestedValue: '字段一测试值',
                    readbackValue: '字段一测试值',
                    readbackVerified: true,
                  },
                },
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
      formData: {
        field_1: '字段一测试值',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          required: true,
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result.fieldProbeResults).toEqual([
      expect.objectContaining({
        fieldKey: 'field_1',
        uiReadbackVerified: true,
        readbackVerified: false,
        requestVerified: false,
        businessVerified: false,
        probeStatus: 'needs_probe',
      }),
    ]);
  });

  it('accepts generic-selector UI readback when runtime actual identity is stable and distinct', () => {
    const { service } = createService();
    const result = (service as any).buildExecutionResult({
      checkedAt: '2026-05-30T00:00:00.000Z',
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
          submissionId: 'REQ-UI-STABLE-1',
          metadata: {
            businessTruth: {
              status: 'positive',
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-UI-STABLE-1'],
            preflight: {
              extractedValues: {
                fieldOutcomes: {
                  field_1: {
                    state: 'filled',
                    requestFieldKey: 'field_1',
                    actualFieldKey: 'e58',
                    actualFieldSelector: 'div.field > input:nth-of-type(1)',
                    requestedValue: '字段一测试值',
                    readbackValue: '字段一测试值',
                    readbackVerified: true,
                  },
                },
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
      formData: {
        field_1: '字段一测试值',
      },
      declaredFieldCoverage: [
        {
          fieldKey: 'field_1',
          label: '字段一',
          required: true,
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
        {
          fieldKey: 'field_2',
          label: '字段二',
          required: true,
          controlType: 'text',
          generated: true,
          filled: false,
          evidence: ['generated_form_value'],
        },
      ],
    });

    expect(result.fieldProbeResults).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'field_1',
        uiReadbackVerified: true,
        readbackVerified: true,
        probeStatus: 'verified',
      }),
    ]));
  });

  it('uses field_verification_incomplete when submit succeeded but fields still lack strong verification', () => {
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
              signals: ['response.businessRecordId'],
            },
            businessRecordIds: ['REQ-FIELD-GAP-1'],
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
          businessRecordId: 'REQ-FIELD-GAP-1',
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
      failureType: 'field_verification_incomplete',
    }));
  });
});
