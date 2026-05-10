import { RuntimeAgent } from './agents/runtime.agent';
import { CriticAgent } from './agents/critic.agent';
import { BootstrapPublisherService } from './bootstrap-publisher.service';
import { BootstrapOrchestratorService } from './bootstrap-orchestrator.service';
import { RuntimeToolsService } from './tools/runtime-tools.service';
import { ModelingAgent } from './agents/modeling.agent';
import { ModelingToolsService } from './tools/modeling-tools.service';
import { StructuredGuideToolsService } from './tools/structured-guide-tools.service';
import { SharedToolsService } from './tools/shared-tools.service';

describe('bootstrap runtime gate pipeline', () => {
  it('builds runtime evidence from validation results', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());

    const evidence = runtimeAgent.buildRuntimeValidationEvidence({
      validationResults: [
        {
          processCode: 'leave_request',
          overall: 'passed',
          submit: {
            success: true,
            submissionId: 'REQ-1001',
          },
          endpointChecks: [
            { category: 'submit', status: 'passed', usable: true },
            { category: 'query', status: 'passed', usable: true },
          ],
        },
        {
          processCode: 'choice_apply',
          overall: 'failed',
          failureType: 'missing_submit',
          reason: 'submit not found',
          endpointChecks: [
            { category: 'query', status: 'failed', usable: false },
          ],
        },
      ],
    });

    expect(evidence.passedFlowCodes).toEqual(['leave_request']);
    expect(evidence.failedFlowCodes).toEqual(['choice_apply']);
    expect(evidence.processFindings).toEqual([
      expect.objectContaining({
        processCode: 'leave_request',
        submitEvidence: true,
        queryEvidence: true,
        usableEndpointCount: 2,
      }),
      expect.objectContaining({
        processCode: 'choice_apply',
        failureType: 'missing_submit',
        submitEvidence: false,
        queryEvidence: false,
        usableEndpointCount: 0,
      }),
    ]);
  });

  it('upgrades semantic-only fields when runtime preflight returns real field contracts', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());
    const flowModels: any[] = [{
      processCode: 'choice_apply',
      processName: '选项申请',
      fieldSemantics: [
        {
          fieldKey: 'choice_type',
          label: '选项组',
          controlType: 'checkbox',
          contractStatus: 'semantic_only',
          contractEvidence: [],
          expectedRuntimeLearning: ['真实选项值绑定', '请求中的选项提交结构'],
          confidence: 0.82,
          sourceEvidenceRefs: ['choice_type'],
        },
        {
          fieldKey: 'supporting_files',
          label: '附件材料',
          controlType: 'file',
          contractStatus: 'semantic_only',
          contractEvidence: [],
          expectedRuntimeLearning: ['真实附件绑定字段', '上传组件绑定方式'],
          confidence: 0.8,
          sourceEvidenceRefs: ['supporting_files'],
        },
      ],
      verificationState: {
        completenessScore: 0.58,
        fieldCoverageScore: 0.63,
        controlCoverageScore: 0.7,
        tableCoverageScore: 1,
        branchCoverageScore: 1,
        submitReliabilityScore: 0.72,
        businessTruthScore: 0.42,
        semanticOnlyFieldCount: 2,
        runtimeVerifiedFieldCount: 0,
        publishRisk: 'high',
        unresolvedItems: [
          {
            issueId: 'field_contract:choice_type:unverified',
            severity: 'high',
            category: 'field',
            message: '字段“选项组”当前只有语义识别结果，尚未完成真实字段契约验证。',
            fieldKey: 'choice_type',
          },
          {
            issueId: 'field_contract:supporting_files:unverified',
            severity: 'high',
            category: 'field',
            message: '字段“附件材料”当前只有语义识别结果，尚未完成真实字段契约验证。',
            fieldKey: 'supporting_files',
          },
        ],
      },
    }];

    const runtimePatches = runtimeAgent.buildRuntimePatches({
      validationResults: [
        {
          processCode: 'choice_apply',
          overall: 'passed',
          submit: {
            metadata: {
              preflight: {
                extractedValues: {
                  resolvedFieldBindings: [
                    {
                      fieldKey: 'choice_type',
                      label: '选项组',
                      selector: '#field0053',
                      requestFieldName: 'field0053',
                    },
                  ],
                  resolvedFieldMappings: [
                    {
                      fieldKey: 'choice_type',
                      target: {
                        label: '选项组',
                        id: 'field0053',
                      },
                      options: [
                        {
                          label: '选项甲',
                          value: '选项甲',
                          requestValue: '1',
                        },
                      ],
                    },
                  ],
                  attachmentFieldMap: {
                    supporting_files: 'field0054',
                  },
                },
              },
            },
          },
          endpointChecks: [
            { category: 'submit', status: 'passed', usable: true },
          ],
        },
      ],
      flowModels,
    });

    expect(runtimePatches[0].fieldPatches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'choice_type',
        action: 'reclassify',
        changes: expect.objectContaining({
          contractStatus: 'runtime_verified',
          runtimeBinding: expect.objectContaining({
            fieldKey: 'choice_type',
            requestFieldName: 'field0053',
            evidence: expect.arrayContaining(['dom_binding', 'request_binding', 'option_binding']),
          }),
        }),
      }),
      expect.objectContaining({
        fieldKey: 'supporting_files',
        action: 'reclassify',
        changes: expect.objectContaining({
          contractStatus: 'runtime_verified',
          runtimeBinding: expect.objectContaining({
            fieldKey: 'supporting_files',
            requestFieldName: 'field0054',
            evidence: expect.arrayContaining(['request_binding', 'upload_binding']),
          }),
        }),
      }),
    ]));

    const updatedFlowModels = runtimeAgent.applyRuntimePatches({
      flowModels,
      runtimePatches,
    });

    expect(updatedFlowModels[0].fieldSemantics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'choice_type',
        contractStatus: 'runtime_verified',
        expectedRuntimeLearning: [],
      }),
      expect.objectContaining({
        fieldKey: 'supporting_files',
        contractStatus: 'runtime_verified',
        expectedRuntimeLearning: [],
      }),
    ]));
    expect(updatedFlowModels[0].verificationState.semanticOnlyFieldCount).toBe(0);
    expect(updatedFlowModels[0].verificationState.runtimeVerifiedFieldCount).toBe(2);
    expect(updatedFlowModels[0].verificationState.unresolvedItems).toEqual([]);
  });

  it('critic only allows passed flows to enter publish set', () => {
    const critic = new CriticAgent();

    const decision = critic.evaluateRuntimeEvidence({
      runtimeEvidence: {
        evidenceSource: 'runtime_validation_summary',
        candidateFlowCount: 3,
        passedFlowCodes: ['leave_request'],
        partialFlowCodes: ['expense_apply'],
        failedFlowCodes: ['choice_apply'],
        processFindings: [
          {
            processCode: 'leave_request',
            overall: 'passed',
            submitEvidence: true,
            queryEvidence: true,
            usableEndpointCount: 2,
            checkedEndpointCount: 2,
          },
          {
            processCode: 'expense_apply',
            overall: 'partial',
            submitEvidence: true,
            queryEvidence: false,
            usableEndpointCount: 1,
            checkedEndpointCount: 2,
          },
          {
            processCode: 'choice_apply',
            overall: 'failed',
            failureType: 'missing_submit',
            submitEvidence: false,
            queryEvidence: false,
            usableEndpointCount: 0,
            checkedEndpointCount: 1,
          },
        ],
        notes: [],
      },
    });

    expect(decision.publishable).toBe(true);
    expect(decision.publishableFlowCodes).toEqual(['leave_request']);
    expect(decision.blockedFlowCodes).toEqual(['expense_apply', 'choice_apply']);
    expect(decision.decision).toBe('pass');
  });

  it('blocks publish when runtime submit succeeds but a declared field was not filled', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());
    const flowModels: any[] = [{
      processCode: 'field_submit',
      processName: '字段提交',
      runtimeModel: {
        resultVerificationStrategy: 'page_success_only',
      },
      fieldSemantics: [
        {
          fieldKey: 'main_text',
          label: '主文本',
          role: 'applicant_input',
          controlType: 'text',
          contractStatus: 'runtime_verified',
          confidence: 0.9,
          sourceEvidenceRefs: ['main_text'],
        },
        {
          fieldKey: 'secondary_text',
          label: '附加文本',
          role: 'applicant_input',
          controlType: 'text',
          contractStatus: 'runtime_verified',
          confidence: 0.9,
          sourceEvidenceRefs: ['secondary_text'],
        },
      ],
      verificationState: {
        completenessScore: 0.9,
        fieldCoverageScore: 0.9,
        controlCoverageScore: 0.9,
        tableCoverageScore: 1,
        branchCoverageScore: 1,
        submitReliabilityScore: 0.9,
        businessTruthScore: 0.8,
        semanticOnlyFieldCount: 0,
        runtimeVerifiedFieldCount: 2,
        publishRisk: 'low',
        unresolvedItems: [],
      },
    }];

    const evidence = runtimeAgent.buildRuntimeValidationEvidence({
      validationResults: [
        {
          processCode: 'field_submit',
          overall: 'passed',
          submit: { success: true },
          declaredFieldCoverage: [
            { fieldKey: 'main_text', generated: true, filled: true },
            { fieldKey: 'secondary_text', generated: true, filled: false },
          ],
          endpointChecks: [
            { category: 'submit', status: 'passed', usable: true },
          ],
        },
      ],
      flowModels,
    });

    expect(evidence.passedFlowCodes).toEqual([]);
    expect(evidence.partialFlowCodes).toEqual(['field_submit']);
    expect(evidence.processFindings[0].blockedReasons).toEqual(
      expect.arrayContaining(['仍有 1 个声明字段未在初始化实测中确认填写成功']),
    );
  });

  it('does not block publish for declared fields resolved as system-derived during runtime probe', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());
    const flowModels: any[] = [{
      processCode: 'system_generated_submit',
      processName: '系统派生字段提交',
      runtimeModel: {
        resultVerificationStrategy: 'page_success_only',
      },
      fieldSemantics: [
        {
          fieldKey: 'generated_owner',
          label: '发起人',
          role: 'applicant_input',
          controlType: 'text',
          contractStatus: 'semantic_only',
          contractEvidence: [],
          confidence: 0.8,
          sourceEvidenceRefs: ['generated_owner'],
        },
      ],
      verificationState: {
        completenessScore: 0.76,
        fieldCoverageScore: 0.7,
        controlCoverageScore: 0.8,
        tableCoverageScore: 1,
        branchCoverageScore: 1,
        submitReliabilityScore: 0.75,
        businessTruthScore: 0.72,
        semanticOnlyFieldCount: 1,
        runtimeVerifiedFieldCount: 0,
        publishRisk: 'medium',
        unresolvedItems: [
          {
            issueId: 'field_contract:generated_owner:unverified',
            severity: 'high',
            category: 'field',
            message: '字段当前只有语义识别结果，尚未完成真实字段契约验证。',
            fieldKey: 'generated_owner',
          },
        ],
      },
    }];

    const evidence = runtimeAgent.buildRuntimeValidationEvidence({
      validationResults: [
        {
          processCode: 'system_generated_submit',
          overall: 'passed',
          submit: { success: true, submissionId: 'SYS-1001' },
          declaredFieldCoverage: [
            {
              fieldKey: 'generated_owner',
              generated: true,
              filled: true,
              evidence: ['generated_form_value', 'runtime_system_derived'],
            },
          ],
          endpointChecks: [
            { category: 'submit', status: 'passed', usable: true },
          ],
        },
      ],
      flowModels,
    });

    expect(evidence.passedFlowCodes).toEqual(['system_generated_submit']);
    expect(evidence.processFindings[0].blockedReasons).toEqual([]);
    const runtimePatches = runtimeAgent.buildRuntimePatches({
      validationResults: [
        {
          processCode: 'system_generated_submit',
          overall: 'passed',
          submit: { success: true, submissionId: 'SYS-1001' },
          declaredFieldCoverage: [
            {
              fieldKey: 'generated_owner',
              generated: true,
              filled: true,
              evidence: ['generated_form_value', 'runtime_system_derived'],
            },
          ],
          endpointChecks: [
            { category: 'submit', status: 'passed', usable: true },
          ],
        },
      ],
      flowModels,
    });
    const updatedFlowModels = runtimeAgent.applyRuntimePatches({
      flowModels,
      runtimePatches,
    });
    expect(updatedFlowModels[0].fieldSemantics[0]).toEqual(expect.objectContaining({
      fieldKey: 'generated_owner',
      contractStatus: 'runtime_verified',
      contractEvidence: expect.arrayContaining(['system_derived']),
      role: 'system_derived',
      editable: false,
      expectedRuntimeLearning: [],
      sourceEvidenceRefs: expect.arrayContaining(['runtime_patch:runtime_system_derived']),
    }));
  });

  it('upgrades partial runtime evidence to passed when runtime truth is strong enough', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());
    const flowModels: any[] = [{
      processCode: 'expense_apply',
      processName: '费用申请',
      runtimeModel: {
        resultVerificationStrategy: 'business_record_query',
      },
      fieldSemantics: [],
      verificationState: {
        completenessScore: 0.8,
        fieldCoverageScore: 0.8,
        controlCoverageScore: 0.8,
        tableCoverageScore: 1,
        branchCoverageScore: 1,
        submitReliabilityScore: 0.6,
        businessTruthScore: 0.5,
        semanticOnlyFieldCount: 0,
        runtimeVerifiedFieldCount: 0,
        publishRisk: 'medium',
        unresolvedItems: [],
      },
    }];

    const evidence = runtimeAgent.buildRuntimeValidationEvidence({
      validationResults: [
        {
          processCode: 'expense_apply',
          overall: 'partial',
          submit: {
            success: true,
            submissionId: 'REQ-2001',
            metadata: {
              preflight: {
                extractedValues: {
                  resolvedFieldBindings: [
                    {
                      fieldKey: 'field_1',
                      label: '金额',
                      selector: '#amount',
                      requestFieldName: 'amount',
                    },
                  ],
                },
              },
            },
          },
          businessRecordEvidence: {
            hasBusinessRecord: true,
            recordIds: ['REQ-2001'],
          },
          query: {
            status: 'ok',
          },
          endpointChecks: [
            { category: 'submit', status: 'passed', usable: true },
            { category: 'query', status: 'passed', usable: true },
          ],
        },
      ],
      flowModels,
    });

    expect(evidence.passedFlowCodes).toEqual(['expense_apply']);
    expect(evidence.partialFlowCodes).toEqual([]);
  });

  it('keeps submit success partial when no business record evidence exists', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());

    const evidence = runtimeAgent.buildRuntimeValidationEvidence({
      validationResults: [
        {
          processCode: 'draft_submit',
          overall: 'passed',
          submit: { success: true },
          declaredFieldCoverage: [
            { fieldKey: 'field_1', generated: true, filled: true },
          ],
          endpointChecks: [
            { category: 'submit', status: 'passed', usable: true },
          ],
        },
      ],
      flowModels: [{
        processCode: 'draft_submit',
        processName: '草稿提交',
        runtimeModel: {
          resultVerificationStrategy: 'page_success_only',
        },
        fieldSemantics: [],
        verificationState: {
          completenessScore: 0.8,
          fieldCoverageScore: 0.8,
          controlCoverageScore: 0.8,
          tableCoverageScore: 1,
          branchCoverageScore: 1,
          submitReliabilityScore: 0.6,
          businessTruthScore: 0.5,
          semanticOnlyFieldCount: 0,
          runtimeVerifiedFieldCount: 0,
          publishRisk: 'medium',
          unresolvedItems: [],
        },
      } as any],
    });

    expect(evidence.passedFlowCodes).toEqual([]);
    expect(evidence.partialFlowCodes).toEqual(['draft_submit']);
    expect(evidence.processFindings[0].blockedReasons).toEqual(
      expect.arrayContaining(['初始化试跑缺少可验证的业务记录证据']),
    );
  });

  it('replaces stale runtime blockers when a later round already has real submit success', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());
    const flowModels: any[] = [{
      processCode: 'leave_request',
      processName: '请假申请',
      runtimeModel: {
        resultVerificationStrategy: 'page_success_only',
      },
      fieldSemantics: [
        {
          fieldKey: 'field_1',
          label: '请假事由',
          role: 'applicant_input',
          controlType: 'text',
          contractStatus: 'semantic_only',
          contractEvidence: ['dom_binding'],
          expectedRuntimeLearning: ['真实字段绑定'],
          confidence: 0.88,
          sourceEvidenceRefs: ['field_1'],
        },
        {
          fieldKey: 'field_2',
          label: '开始日期',
          role: 'applicant_input',
          controlType: 'text',
          contractStatus: 'semantic_only',
          contractEvidence: ['dom_binding'],
          expectedRuntimeLearning: ['真实字段绑定'],
          confidence: 0.88,
          sourceEvidenceRefs: ['field_2'],
        },
      ],
      verificationState: {
        completenessScore: 0.8,
        fieldCoverageScore: 0.8,
        controlCoverageScore: 0.88,
        tableCoverageScore: 1,
        branchCoverageScore: 1,
        submitReliabilityScore: 0.6,
        businessTruthScore: 0.58,
        semanticOnlyFieldCount: 2,
        runtimeVerifiedFieldCount: 0,
        publishRisk: 'high',
        unresolvedItems: [
          {
            issueId: 'field_contract:field_1:unverified',
            severity: 'medium',
            category: 'field',
            message: '字段“请假事由”当前只有语义识别结果，尚未完成真实字段契约验证。',
            fieldKey: 'field_1',
          },
          {
            issueId: 'field_contract:field_2:unverified',
            severity: 'medium',
            category: 'field',
            message: '字段“开始日期”当前只有语义识别结果，尚未完成真实字段契约验证。',
            fieldKey: 'field_2',
          },
          {
            issueId: 'runtime:leave_request:auth_failed',
            severity: 'medium',
            category: 'runtime',
            message: '上一轮缺少登录态，未自动实测。',
          },
          {
            issueId: 'runtime:leave_request:blocked:仍有 2 个字段缺少真实字段契约验证',
            severity: 'high',
            category: 'runtime',
            message: '仍有 2 个字段缺少真实字段契约验证',
          },
        ],
      },
    }];

    const validationResults = [
      {
        processCode: 'leave_request',
        overall: 'partial',
        reason: '系统已自动实测通过，但沿用了上一轮的旧阻断原因。',
        submit: {
          success: true,
          submissionId: 'DRAFT-1001',
          metadata: {
            preflight: {
              extractedValues: {
                resolvedFieldBindings: [
                  {
                    fieldKey: 'field_1',
                    label: '请假事由',
                    selector: '#field_1',
                  },
                  {
                    fieldKey: 'field_2',
                    label: '开始日期',
                    selector: '#field_2',
                  },
                ],
              },
            },
          },
        },
        businessRecordEvidence: {
          hasBusinessRecord: true,
          recordIds: ['DRAFT-1001'],
        },
        endpointChecks: [
          { category: 'submit', status: 'passed', usable: false },
        ],
      },
    ];

    const runtimePatches = runtimeAgent.buildRuntimePatches({
      validationResults,
      flowModels,
    });

    expect(runtimePatches[0].fieldPatches).toHaveLength(2);
    expect(runtimePatches[0].verificationUpdates?.unresolvedItems || []).toEqual([]);

    const updatedFlowModels = runtimeAgent.applyRuntimePatches({
      flowModels,
      runtimePatches,
    });

    expect(updatedFlowModels[0].verificationState.semanticOnlyFieldCount).toBe(0);
    expect(updatedFlowModels[0].verificationState.unresolvedItems).toEqual([]);

    const evidence = runtimeAgent.buildRuntimeValidationEvidence({
      validationResults,
      flowModels: updatedFlowModels,
    });

    expect(evidence.passedFlowCodes).toEqual(['leave_request']);
    expect(evidence.processFindings[0]).toEqual(expect.objectContaining({
      processCode: 'leave_request',
      overall: 'passed',
      blockedReasons: [],
    }));
  });

  it('publisher projects decision and validation results into runtime contract', () => {
    const publisher = new BootstrapPublisherService();

    const contract = publisher.buildRuntimeContract({
      decision: {
        decision: 'pass',
        publishable: true,
        reason: 'only validated flows may publish',
        missingEvidence: ['flow:seal_apply'],
        publishableFlowCodes: ['leave_request'],
        blockedFlowCodes: ['seal_apply'],
      },
      validationResults: [
        {
          processCode: 'leave_request',
          overall: 'passed',
        },
        {
          processCode: 'seal_apply',
          overall: 'failed',
          failureType: 'missing_submit',
          reason: 'submit not found',
        },
      ],
    });

    expect(contract.contractSource).toBe('runtime_compile_contract');
    expect(contract.publishableFlowCodes).toEqual(['leave_request']);
    expect(contract.blockedFlowCodes).toEqual(['seal_apply']);
    expect(contract.flowContracts).toEqual([
      expect.objectContaining({
        processCode: 'leave_request',
        publishable: true,
        overall: 'passed',
      }),
      expect.objectContaining({
        processCode: 'seal_apply',
        publishable: false,
        overall: 'failed',
        failureType: 'missing_submit',
      }),
    ]);
  });

  it('orchestrator bridges validation results into publishable flow contract', async () => {
    const artifactService = {
      createArtifact: jest.fn().mockResolvedValue(undefined),
    };
    const taskService = {
      createTaskRun: jest.fn()
        .mockResolvedValueOnce({ id: 'task-runtime' })
        .mockResolvedValueOnce({ id: 'task-critic' })
        .mockResolvedValueOnce({ id: 'task-publish' }),
      completeTaskRun: jest.fn().mockResolvedValue(undefined),
      failTaskRun: jest.fn().mockResolvedValue(undefined),
    };
    const orchestrator = new BootstrapOrchestratorService(
      {} as any,
      {} as any,
      artifactService as any,
      taskService as any,
      {} as any,
      {} as any,
      new RuntimeAgent(new RuntimeToolsService()),
      new CriticAgent(),
      new BootstrapPublisherService(),
    );

    const result = await orchestrator.runRuntimeValidationRound({
      bootstrapJobId: 'job-1',
      validationResults: [
        {
          processCode: 'leave_request',
          overall: 'passed',
          submit: {
            success: true,
            submissionId: 'REQ-3001',
          },
          endpointChecks: [{ category: 'submit', status: 'passed', usable: true }],
        },
        {
          processCode: 'seal_apply',
          overall: 'failed',
          failureType: 'missing_submit',
          reason: 'submit not found',
          endpointChecks: [],
        },
      ],
    });

    expect(result.publishableFlowCodes).toEqual(['leave_request']);
    expect(result.blockedFlowCodes).toEqual(['seal_apply']);
    expect(result.runtimeContract.flowContracts).toEqual([
      expect.objectContaining({ processCode: 'leave_request', publishable: true }),
      expect.objectContaining({ processCode: 'seal_apply', publishable: false }),
    ]);
    expect(artifactService.createArtifact).toHaveBeenCalledTimes(7);
    expect(artifactService.createArtifact.mock.calls.map((call: any[]) => call[0]?.artifactType)).toEqual([
      'runtime_patch',
      'runtime_patch',
      'runtime_evidence',
      'critic_report',
      'critic_report',
      'validation_decision',
      'runtime_contract',
    ]);
    expect(taskService.completeTaskRun).toHaveBeenCalledTimes(3);
  });

  it('orchestrator persists flow definition artifacts during modeling initialization', async () => {
    const artifactService = {
      findLatestArtifact: jest.fn().mockResolvedValue(null),
      listArtifacts: jest.fn().mockResolvedValue([]),
      createArtifact: jest.fn().mockResolvedValue(undefined),
    };
    const taskService = {
      createTaskRun: jest.fn()
        .mockResolvedValueOnce({ id: 'task-plan' })
        .mockResolvedValueOnce({ id: 'task-model' }),
      completeTaskRun: jest.fn().mockResolvedValue(undefined),
      failTaskRun: jest.fn().mockResolvedValue(undefined),
    };
    const sharedTools = new SharedToolsService();
    const modelingAgent = new ModelingAgent(
      new ModelingToolsService(sharedTools, new StructuredGuideToolsService()),
    );
    const orchestrator = new BootstrapOrchestratorService(
      {} as any,
      sharedTools,
      artifactService as any,
      taskService as any,
      {
        plan: jest.fn().mockResolvedValue({
          roundNo: 0,
          objective: 'build modeling context',
          rationale: 'need structure',
          tasks: [{
            taskType: 'modeling',
            assignedAgent: 'modeling_agent',
            goal: 'model source bundle',
            whyNow: 'missing model',
            inputArtifactKeys: ['source_bundle:latest'],
            allowedTools: [],
            successCriteria: [],
            escalationWhen: [],
          }],
        }),
      } as any,
      modelingAgent,
      {} as any,
      {} as any,
      {} as any,
    );

    await orchestrator.initializeContext({
      bootstrapJob: {
        id: 'job-structured',
        tenantId: 'tenant-1',
        status: 'CREATED',
        identityScope: 'both',
        authConfig: {
          accessMode: 'direct_link',
          bootstrapMode: 'page_flow_only',
        },
        sources: [
          {
            id: 'src-1',
            sourceType: 'page_source_structured',
            sourceContent: JSON.stringify({
              platformConfig: {
                entryUrl: 'https://portal.example.com/workbench',
              },
              flows: [{
                processName: '请假申请',
                processCode: 'leave_request',
                description: '请假流程',
                fields: [
                  {
                    label: '请假原因',
                    type: 'textarea',
                    required: true,
                  },
                ],
                steps: [
                  '访问 https://oa.example.com/leave/new',
                  '输入 请假原因',
                  '点击 保存待发',
                ],
              }],
            }),
            metadata: {},
          },
        ],
      },
    });

    expect(artifactService.createArtifact).toHaveBeenCalledWith(expect.objectContaining({
      artifactType: 'flow_definition',
      artifactKey: 'flow_definition:leave_request',
      producerAgent: 'modeling_agent',
      content: expect.objectContaining({
        processCode: 'leave_request',
        processName: '请假申请',
        sourceType: 'page_source_structured',
        definition: expect.objectContaining({
          processCode: 'leave_request',
          processName: '请假申请',
        }),
      }),
    }));
  });

  it('modeling derives direct-link flow artifacts from raw executable json without compat bundles', async () => {
    const sharedTools = new SharedToolsService();
    const modelingAgent = new ModelingAgent(
      new ModelingToolsService(sharedTools, new StructuredGuideToolsService()),
    );

    const result = await modelingAgent.analyze({
      sourceBundle: {
        jobId: 'job-raw-direct-link',
        tenantId: 'tenant-1',
        status: 'CREATED',
        oaUrl: 'https://oa.example.com',
        accessMode: 'direct_link',
        bootstrapMode: 'page_flow_only',
        hasAuthSeed: false,
        sources: [
          {
            id: 'src-raw-1',
            sourceType: 'page_source_raw',
            sourceContent: JSON.stringify({
              flows: [{
                processCode: 'expense_submit',
                processName: 'Expense Submit',
                fields: [{
                  key: 'reason',
                  label: '事由',
                  type: 'textarea',
                  required: true,
                }],
                actions: {
                  submit: {
                    steps: [
                      { type: 'goto', value: 'https://oa.example.com/workflow/new?templateId=expense_submit' },
                      { type: 'click', target: { kind: 'text', value: '保存待发' } },
                    ],
                  },
                },
              }],
            }),
            metadata: {
              accessMode: 'direct_link',
              platformConfig: {
                businessBaseUrl: 'https://oa.example.com',
              },
            },
          },
        ],
      },
    });

    expect(result.materialMap.candidateAccessModes).toContain('direct_link');
    expect(result.flowArtifacts).toEqual([
      expect.objectContaining({
        flowCode: 'expense_submit',
        processName: 'Expense Submit',
        accessMode: 'url',
        hasSubmitCapability: true,
      }),
    ]);
    expect(result.flowDefinitionArtifacts).toEqual([
      expect.objectContaining({
        processCode: 'expense_submit',
        sourceType: 'page_source_raw',
        definition: expect.objectContaining({
          accessMode: 'direct_link',
          sourceType: 'direct_link',
          runtime: expect.objectContaining({
            executorMode: 'http',
            networkSubmit: expect.objectContaining({
              url: '{{preflight.submitCapture.action}}',
            }),
          }),
        }),
      }),
    ]);
  });

  it('modeling tools keep historical compat materials as page-flow evidence without misclassifying them as text-guide', () => {
    const sharedTools = new SharedToolsService();
    const modelingTools = new ModelingToolsService(sharedTools, new StructuredGuideToolsService());

    const result = modelingTools.buildMaterialMap({
      jobId: 'job-historical-compat',
      tenantId: 'tenant-1',
      status: 'CREATED',
      accessMode: 'direct_link',
      bootstrapMode: 'page_flow_only',
      hasAuthSeed: false,
      sources: [
        {
          id: 'src-legacy-1',
          sourceType: 'manual_page_flow',
          sourceContent: JSON.stringify({
            someLegacyBundle: true,
          }),
          metadata: {},
        },
      ],
    });

    expect(result.hasPageFlowSource).toBe(true);
    expect(result.hasTextGuideSource).toBe(false);
    expect(result.candidateAccessModes).toEqual(expect.arrayContaining(['direct_link']));
    expect(result.candidateAccessModes).not.toContain('text_guide');
    expect(result.notes).toEqual(expect.arrayContaining([
      expect.stringContaining('历史页面流程兼容材料'),
    ]));
  });
});
