import { RuntimeAgent } from './agents/runtime.agent';
import { CriticAgent } from './agents/critic.agent';
import { BootstrapPublisherService } from './bootstrap-publisher.service';
import { BootstrapOrchestratorService } from './bootstrap-orchestrator.service';
import { RuntimeToolsService } from './tools/runtime-tools.service';
import { ModelingAgent } from './agents/modeling.agent';
import { ModelingToolsService } from './tools/modeling-tools.service';
import { StructuredGuideToolsService } from './tools/structured-guide-tools.service';
import { SharedToolsService } from './tools/shared-tools.service';
import { applyNetworkFieldContractsToPayload } from '@uniflow/shared-types';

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
          businessRecordEvidence: {
            hasBusinessRecord: true,
            queryConfirmed: false,
            submitConfirmed: true,
            recordIds: ['REQ-1001'],
          },
          endpointChecks: [
            { category: 'submit', status: 'passed', usable: true },
            { category: 'query', status: 'skipped', usable: false },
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
        queryEvidence: false,
        usableEndpointCount: 1,
        probeSummary: expect.objectContaining({
          totalAttempts: 2,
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
      expect.objectContaining({
        processCode: 'choice_apply',
        failureType: 'missing_submit',
        submitEvidence: false,
        queryEvidence: false,
        usableEndpointCount: 0,
      }),
    ]);
  });

  it('does not describe partial publishability as all flows passed completeness gate', () => {
    const critic = new CriticAgent();
    const decision = critic.evaluateRuntimeEvidence({
      runtimeEvidence: {
        passedFlowCodes: ['flow_a'],
        partialFlowCodes: ['flow_b'],
        failedFlowCodes: [],
        notes: [],
        processFindings: [
          {
            processCode: 'flow_a',
            overall: 'passed',
            runtimeReachable: true,
            contractComplete: true,
            blockedReasons: [],
          },
          {
            processCode: 'flow_b',
            overall: 'partial',
            runtimeReachable: true,
            contractComplete: false,
            blockedReasons: ['still incomplete'],
            publishRisk: 'high',
          },
        ],
      },
      flowModels: [],
    } as any);

    expect(decision.decision).toBe('pass');
    expect(decision.publishableFlowCodes).toEqual(['flow_a']);
    expect(decision.contractIncompleteFlowCodes).toEqual(['flow_b']);
    expect(decision.reason).toContain('1/2');
    expect(decision.reason).not.toBe('所有候选流程均已通过运行验证与 completeness gate。');
  });

  it('preserves flow-code summaries in runtime outcome decisions', () => {
    const critic = new CriticAgent();
    const decision = critic.evaluateRuntimeOutcome({
      finalStatus: 'PUBLISHED',
      reason: 'published',
      publishedCount: 2,
      publishableFlowCodes: ['flow_a', 'flow_b'],
      runtimeReachableFlowCodes: ['flow_a', 'flow_b'],
      contractIncompleteFlowCodes: [],
      blockedFlowCodes: [],
    });

    expect(decision.decision).toBe('pass');
    expect(decision.publishableFlowCodes).toEqual(['flow_a', 'flow_b']);
    expect(decision.runtimeReachableFlowCodes).toEqual(['flow_a', 'flow_b']);
    expect(decision.contractIncompleteFlowCodes).toEqual([]);
    expect(decision.blockedFlowCodes).toEqual([]);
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
            submissionId: 'REQ-choice-apply-1',
            metadata: {
              preflight: {
                extractedValues: {
                  resolvedFieldBindings: [
                    {
                      fieldKey: 'choice_type',
                      label: '选项组',
                      selector: '#field0053',
                      requestFieldName: 'field0053',
                      requestedValue: '选项甲',
                      readbackValue: '选项甲',
                      readbackVerified: true,
                      writeContract: {
                        interactionDiagnostics: {
                          kind: 'choice_group',
                          strategy: 'resolved_container',
                          requestedChoices: ['选项甲'],
                        },
                      },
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
                  fieldOutcomes: {
                    supporting_files: {
                      state: 'upload_attached',
                      actualFieldLabel: '附件材料',
                      actualFieldSelector: '#field0054',
                      actualFieldName: 'field0054',
                      requestFieldName: 'field0054',
                      requestedValue: '材料.pdf',
                      readbackValue: '材料.pdf',
                      readbackVerified: true,
                      writeContract: {
                        interactionDiagnostics: {
                          kind: 'upload',
                          inputFiles: ['材料.pdf'],
                          requestFieldName: 'field0054',
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          query: {
            status: 'submitted',
            statusDetail: {
              mode: 'url-network',
              completionKind: 'submitted',
              businessRecordId: 'REQ-choice-apply-1',
              request: {
                method: 'POST',
                url: 'https://oa.example.com/api/choice/status?requestNo=REQ-choice-apply-1',
                query: {
                  requestNo: 'REQ-choice-apply-1',
                },
                headers: {
                  'Content-Type': 'application/x-www-form-urlencoded',
                  'X-Requested-With': 'XMLHttpRequest',
                },
                body: {
                  requestNo: 'REQ-choice-apply-1',
                },
              },
              response: {
                status: 200,
                data: {
                  found: true,
                  data: {
                    requestNo: 'REQ-choice-apply-1',
                    status: 'submitted',
                  },
                },
              },
            },
          },
          endpointChecks: [
            { category: 'submit', status: 'passed', usable: true },
            { category: 'query', status: 'passed', usable: true },
          ],
          businessRecordEvidence: {
            hasBusinessRecord: true,
            queryConfirmed: true,
            recordIds: ['REQ-choice-apply-1'],
          },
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
          interactionDigest: expect.objectContaining({
            kind: 'choice_group',
            strategy: 'resolved_container',
            requestedChoices: ['选项甲'],
          }),
          runtimeBinding: expect.objectContaining({
            fieldKey: 'choice_type',
            requestFieldName: 'field0053',
            evidence: expect.arrayContaining(['dom_binding', 'request_binding', 'option_binding', 'readback_verified']),
          }),
        }),
      }),
      expect.objectContaining({
        fieldKey: 'supporting_files',
        action: 'reclassify',
        changes: expect.objectContaining({
          contractStatus: 'runtime_verified',
          interactionDigest: expect.objectContaining({
            kind: 'upload',
            inputFiles: ['材料.pdf'],
            requestFieldName: 'field0054',
          }),
          runtimeBinding: expect.objectContaining({
            fieldKey: 'supporting_files',
            requestFieldName: 'field0054',
            evidence: expect.arrayContaining(['request_binding', 'upload_binding', 'readback_verified']),
          }),
        }),
      }),
    ]));
    expect(runtimePatches[0].runtimePatches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        patchType: 'network_field_contracts',
        fields: expect.arrayContaining([
          expect.objectContaining({
            fieldKey: 'choice_type',
            inputMode: 'network_patch',
            requestPatches: expect.arrayContaining([
              expect.objectContaining({
                scope: 'body',
                path: 'field0053',
              }),
            ]),
            optionValueMap: expect.objectContaining({
              '选项甲': '1',
            }),
          }),
          expect.objectContaining({
            fieldKey: 'supporting_files',
            inputMode: 'upload_network',
            requestPatches: expect.arrayContaining([
              expect.objectContaining({
                scope: 'body',
                path: 'field0054',
              }),
            ]),
          }),
        ]),
      }),
      expect.objectContaining({
        patchType: 'validation_summary',
        interactionDigests: expect.arrayContaining([
          expect.objectContaining({
            fieldKey: 'choice_type',
            digest: expect.objectContaining({
              kind: 'choice_group',
            }),
          }),
          expect.objectContaining({
            fieldKey: 'supporting_files',
            digest: expect.objectContaining({
              kind: 'upload',
            }),
          }),
        ]),
      }),
    ]));
    const networkPatch = runtimePatches[0].runtimePatches.find((patch) =>
      patch.patchType === 'network_field_contracts');
    const patchedPayload = applyNetworkFieldContractsToPayload({
      payloadTemplate: {
        body: {
          field0053: '',
          field0054: '',
        },
      },
      fieldContracts: networkPatch?.fields || [],
      values: {
        choice_type: '选项甲',
        supporting_files: 'UPLOAD_TOKEN_1',
      },
    });
    expect(patchedPayload.body).toEqual(expect.objectContaining({
      field0053: '1',
      field0054: 'UPLOAD_TOKEN_1',
    }));
    expect(runtimePatches[0].runtimeModelPatch).toEqual(expect.objectContaining({
      statusStrategy: 'network_status',
      learnedQueryRuntime: expect.objectContaining({
        deliveryPath: 'url',
        matchedRecordIds: expect.arrayContaining(['REQ-choice-apply-1']),
        networkStatus: expect.objectContaining({
          url: 'https://oa.example.com/api/choice/status?requestNo={{submissionId}}',
          method: 'POST',
          completionKind: 'submitted',
        }),
      }),
    }));

    const updatedFlowModels = runtimeAgent.applyRuntimePatches({
      flowModels,
      runtimePatches,
    });

    expect(updatedFlowModels[0].fieldSemantics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'choice_type',
        contractStatus: 'runtime_verified',
        interactionDigest: expect.objectContaining({
          kind: 'choice_group',
          requestedChoices: ['选项甲'],
        }),
        expectedRuntimeLearning: [],
      }),
      expect.objectContaining({
        fieldKey: 'supporting_files',
        contractStatus: 'runtime_verified',
        interactionDigest: expect.objectContaining({
          kind: 'upload',
          inputFiles: ['材料.pdf'],
        }),
        expectedRuntimeLearning: [],
      }),
    ]));
    expect(updatedFlowModels[0].verificationState.semanticOnlyFieldCount).toBe(0);
    expect(updatedFlowModels[0].verificationState.runtimeVerifiedFieldCount).toBe(2);
    expect(updatedFlowModels[0].verificationState.unresolvedItems).toEqual([]);
    expect(updatedFlowModels[0].runtimeModel).toEqual(expect.objectContaining({
      statusStrategy: 'network_status',
      learnedQueryRuntime: expect.objectContaining({
        deliveryPath: 'url',
        networkStatus: expect.objectContaining({
          url: 'https://oa.example.com/api/choice/status?requestNo={{submissionId}}',
          method: 'POST',
        }),
      }),
    }));
  });

  it('critic blocks passed flows when complex controls still miss validated interaction digests', () => {
    const critic = new CriticAgent();
    const decision = critic.evaluateRuntimeEvidence({
      runtimeEvidence: {
        evidenceSource: 'runtime_validation_summary_with_flow_model_gate',
        candidateFlowCount: 1,
        passedFlowCodes: ['complex_apply'],
        partialFlowCodes: [],
        failedFlowCodes: [],
        processFindings: [
          {
            processCode: 'complex_apply',
            overall: 'passed',
            submitEvidence: true,
            queryEvidence: true,
            usableEndpointCount: 2,
            checkedEndpointCount: 2,
            completenessScore: 0.9,
            publishRisk: 'low',
            blockedReasons: [],
          },
        ],
        notes: [],
      },
      flowModels: [
        {
          processCode: 'complex_apply',
          processName: '复杂表单',
          fieldSemantics: [
            {
              fieldKey: 'seal_type',
              label: '用印类型',
              controlType: 'checkbox',
              interactionDigest: {
                kind: 'choice_group',
              },
            },
            {
              fieldKey: 'seal_attachment',
              label: '用印附件',
              controlType: 'file',
            },
          ],
          verificationState: {
            completenessScore: 0.9,
            fieldCoverageScore: 0.9,
            controlCoverageScore: 0.9,
            tableCoverageScore: 1,
            branchCoverageScore: 1,
            submitReliabilityScore: 0.9,
            businessTruthScore: 0.9,
            publishRisk: 'low',
            unresolvedItems: [],
          },
        } as any,
      ],
    });

    expect(decision.publishable).toBe(false);
    expect(decision.decision).toBe('retry');
    expect(decision.criticReports?.[0]).toEqual(expect.objectContaining({
      publishable: false,
      runtimeReachable: true,
      contractComplete: false,
      blockedReasons: expect.arrayContaining([
        expect.stringContaining('复杂控件真实交互摘要仍不完整'),
      ]),
      missingEvidence: expect.arrayContaining([
        'complex_apply:interaction_digest_incomplete',
      ]),
    }));
  });

  it('critic does not block runtime-verified complex controls that already have interaction protocols', () => {
    const critic = new CriticAgent();
    const decision = critic.evaluateRuntimeEvidence({
      runtimeEvidence: {
        evidenceSource: 'runtime_validation_summary_with_flow_model_gate',
        candidateFlowCount: 1,
        passedFlowCodes: ['complex_apply'],
        partialFlowCodes: [],
        failedFlowCodes: [],
        processFindings: [
          {
            processCode: 'complex_apply',
            overall: 'passed',
            submitEvidence: true,
            queryEvidence: true,
            usableEndpointCount: 2,
            checkedEndpointCount: 2,
            completenessScore: 0.9,
            publishRisk: 'low',
            blockedReasons: [],
          },
        ],
        notes: [],
      },
      flowModels: [
        {
          processCode: 'complex_apply',
          processName: '复杂表单',
          fieldSemantics: [
            {
              fieldKey: 'seal_type',
              label: '用印类型',
              controlType: 'checkbox',
              contractStatus: 'runtime_verified',
              interactionProtocol: 'choice_group',
              readbackProtocol: 'structured_choice',
              contractEvidence: ['option_binding', 'readback_verified'],
            },
            {
              fieldKey: 'seal_attachment',
              label: '用印附件',
              controlType: 'file',
              contractStatus: 'runtime_verified',
              interactionProtocol: 'file_attachment',
              readbackProtocol: 'structured_value',
              contractEvidence: ['upload_binding', 'readback_verified'],
            },
          ],
          verificationState: {
            completenessScore: 0.9,
            fieldCoverageScore: 0.9,
            controlCoverageScore: 0.9,
            tableCoverageScore: 1,
            branchCoverageScore: 1,
            submitReliabilityScore: 0.9,
            businessTruthScore: 0.9,
            publishRisk: 'low',
            unresolvedItems: [],
          },
        } as any,
      ],
    });

    expect(decision.publishable).toBe(true);
    expect(decision.decision).toBe('pass');
    expect(decision.criticReports?.[0]).toEqual(expect.objectContaining({
      publishable: true,
      blockedReasons: [],
    }));
  });

  it('applies network field contracts into nested JSON-string request bodies', () => {
    const patchedPayload = applyNetworkFieldContractsToPayload({
      payloadTemplate: {
        body: {
          _json_params: JSON.stringify({
            masterData: {
              field0008: {
                value: '',
              },
            },
          }),
        },
      },
      fieldContracts: [
        {
          fieldKey: 'start_date',
          inputMode: 'network_patch',
          requestPatches: [
            {
              scope: 'body',
              path: '_json_params.masterData.field0008.value',
            },
          ],
          verificationStatus: 'runtime_verified',
          evidence: ['request_binding', 'readback_verified'],
        },
      ],
      values: {
        start_date: '2026-06-01',
      },
    });

    expect(JSON.parse(String(patchedPayload.body?._json_params || '{}'))).toEqual({
      masterData: {
        field0008: {
          value: '2026-06-01',
        },
      },
    });
  });

  it('applies option-level network bindings for multi-choice fields', () => {
    const patchedPayload = applyNetworkFieldContractsToPayload({
      payloadTemplate: {
        body: {
          field0101: '0',
          field0102: '0',
          field0103: '0',
        },
      },
      fieldContracts: [
        {
          fieldKey: 'choice_field',
          label: '选项字段',
          inputMode: 'network_patch',
          requestPatches: [],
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
            {
              label: '选项丙',
              value: '选项丙',
              requestScope: 'body',
              requestPath: 'field0103',
              selectedValue: '1',
              unselectedValue: '0',
              verified: true,
              evidence: ['option_binding', 'request_binding'],
            },
          ],
          verificationStatus: 'runtime_verified',
          evidence: ['option_binding', 'request_binding', 'readback_verified'],
        },
      ],
      values: {
        choice_field: '选项甲、选项乙',
      },
    });

    expect(patchedPayload.body).toEqual({
      field0101: '1',
      field0102: '1',
      field0103: '0',
    });
  });

  it('does not verify distinct fields that resolve to the same DOM binding', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());
    const flowModels: any[] = [{
      processCode: 'generic_form',
      processName: '通用表单',
      fieldSemantics: [
        {
          fieldKey: 'description',
          label: '事项说明',
          role: 'applicant_input',
          controlType: 'text',
          contractStatus: 'semantic_only',
          contractEvidence: [],
          expectedRuntimeLearning: ['真实字段定位'],
          confidence: 0.82,
          sourceEvidenceRefs: ['description'],
        },
        {
          fieldKey: 'location',
          label: '发生地点',
          role: 'applicant_input',
          controlType: 'text',
          contractStatus: 'semantic_only',
          contractEvidence: [],
          expectedRuntimeLearning: ['真实字段定位'],
          confidence: 0.82,
          sourceEvidenceRefs: ['location'],
        },
      ],
      verificationState: {
        completenessScore: 0.58,
        fieldCoverageScore: 0.5,
        controlCoverageScore: 1,
        tableCoverageScore: 1,
        branchCoverageScore: 1,
        submitReliabilityScore: 0.92,
        businessTruthScore: 0.88,
        semanticOnlyFieldCount: 2,
        runtimeVerifiedFieldCount: 0,
        publishRisk: 'high',
        unresolvedItems: [],
      },
    }];

    const validationResults: any[] = [
      {
        processCode: 'generic_form',
        overall: 'passed',
        submit: {
          success: true,
          metadata: {
            preflight: {
              extractedValues: {
                fieldOutcomes: {
                  description: {
                    state: 'filled',
                    selector: 'div.field > input:nth-of-type(1)',
                  },
                  location: {
                    state: 'filled',
                    selector: 'div.field > input:nth-of-type(1)',
                  },
                },
              },
            },
          },
        },
        businessRecordEvidence: {
          hasBusinessRecord: true,
          recordIds: ['record-1'],
        },
        endpointChecks: [
          { category: 'submit', status: 'passed', usable: true },
        ],
      },
    ];

    const runtimePatches = runtimeAgent.buildRuntimePatches({
      validationResults,
      flowModels,
    });

    expect(runtimePatches[0].fieldPatches).toEqual([]);
    expect(runtimePatches[0].verificationUpdates?.unresolvedItems).toEqual(expect.arrayContaining([
      expect.objectContaining({
        message: expect.stringContaining('DOM 绑定不唯一'),
      }),
    ]));

    const evidence = runtimeAgent.buildRuntimeValidationEvidence({
      validationResults,
      flowModels,
    });

    expect(evidence.passedFlowCodes).toEqual([]);
    expect(evidence.partialFlowCodes).toEqual(['generic_form']);
    expect(evidence.processFindings[0].blockedReasons).toEqual(expect.arrayContaining([
      expect.stringContaining('DOM 绑定不唯一'),
    ]));
  });

  it('critic blocks publish when the batch is not fully validated', () => {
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

    expect(decision.publishable).toBe(false);
    expect(decision.publishableFlowCodes).toEqual([]);
    expect(decision.runtimeReachableFlowCodes).toEqual(['leave_request']);
    expect(decision.contractIncompleteFlowCodes).toEqual([]);
    expect(decision.blockedFlowCodes).toEqual(['expense_apply', 'choice_apply']);
    expect(decision.decision).toBe('retry');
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

  it('does not block publish when an unfilled declared field is only a semantic runtime candidate', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());
    const evidence = runtimeAgent.buildRuntimeValidationEvidence({
      validationResults: [
        {
          processCode: 'generic_submit',
          overall: 'passed',
          submit: {
            success: true,
            submissionId: 'REQ-CANDIDATE-1',
          },
          businessRecordEvidence: {
            hasBusinessRecord: true,
            queryConfirmed: true,
            recordIds: ['REQ-CANDIDATE-1'],
          },
          declaredFieldCoverage: [
            {
              fieldKey: 'candidate_note',
              generated: true,
              filled: false,
              runtimeCandidateOnly: true,
              evidence: ['runtime_candidate_only', 'generated_form_value'],
            },
          ],
          endpointChecks: [
            { category: 'submit', status: 'passed', usable: true },
          ],
        },
      ],
      flowModels: [{
        processCode: 'generic_submit',
        processName: 'Generic Submit',
        runtimeModel: {
          resultVerificationStrategy: 'page_success_only',
        },
        fieldSemantics: [],
        verificationState: {
          completenessScore: 0.9,
          fieldCoverageScore: 0.9,
          controlCoverageScore: 0.9,
          tableCoverageScore: 1,
          branchCoverageScore: 1,
          submitReliabilityScore: 0.9,
          businessTruthScore: 0.8,
          semanticOnlyFieldCount: 0,
          runtimeVerifiedFieldCount: 0,
          publishRisk: 'low',
          unresolvedItems: [],
        },
      } as any],
    });

    expect(evidence.passedFlowCodes).toEqual(['generic_submit']);
    expect(evidence.partialFlowCodes).toEqual([]);
    expect(evidence.processFindings[0].blockedReasons).toEqual([]);
  });

  it('does not block publish when declared coverage is stale but runtime field proof is already strong', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());
    const evidence = runtimeAgent.buildRuntimeValidationEvidence({
      validationResults: [
        {
          processCode: 'petition_register',
          overall: 'passed',
          submit: {
            success: true,
            submissionId: 'PETITION-1001',
          },
          businessRecordEvidence: {
            hasBusinessRecord: true,
            queryConfirmed: true,
            recordIds: ['PETITION-1001'],
          },
          declaredFieldCoverage: [
            {
              fieldKey: 'petition_title',
              generated: true,
              filled: false,
              runtimeCandidateOnly: false,
              evidence: ['generated_form_value'],
            },
          ],
          fieldProbeResults: [
            {
              fieldKey: 'petition_title',
              label: '信访标题',
              probeStatus: 'needs_probe',
              requestBound: true,
              contract: {
                fieldKey: 'petition_title',
                label: '信访标题',
                verificationStatus: 'readback_verified',
                readbackVerified: true,
                evidence: ['dom_binding', 'readback_verified'],
                filled: true,
              },
              writeContract: {
                mode: 'dom',
                verified: true,
              },
              readbackContract: {
                mode: 'structured_value',
                verified: true,
              },
            },
          ],
          endpointChecks: [
            { category: 'submit', status: 'passed', usable: true },
            { category: 'query', status: 'passed', usable: true },
          ],
        },
      ],
      flowModels: [{
        processCode: 'petition_register',
        processName: '信访登记',
        runtimeModel: {
          resultVerificationStrategy: 'business_record_query',
        },
        fieldSemantics: [
          {
            fieldKey: 'petition_title',
            label: '信访标题',
            role: 'applicant_input',
            controlType: 'text',
            contractStatus: 'semantic_only',
            confidence: 0.88,
            sourceEvidenceRefs: ['petition_title'],
          },
        ],
        verificationState: {
          completenessScore: 0.82,
          fieldCoverageScore: 0.8,
          controlCoverageScore: 0.82,
          tableCoverageScore: 1,
          branchCoverageScore: 1,
          submitReliabilityScore: 0.8,
          businessTruthScore: 0.8,
          semanticOnlyFieldCount: 1,
          runtimeVerifiedFieldCount: 0,
          publishRisk: 'medium',
          unresolvedItems: [],
        },
      } as any],
    });

    expect(evidence.passedFlowCodes).toEqual(['petition_register']);
    expect(evidence.partialFlowCodes).toEqual([]);
    expect(evidence.processFindings[0].blockedReasons).toEqual([]);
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
          businessRecordEvidence: {
            hasBusinessRecord: true,
            queryConfirmed: true,
            recordIds: ['SYS-1001'],
          },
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
            queryConfirmed: true,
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

  it('does not upgrade editable fields from request binding alone', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());
    const flowModels: any[] = [{
      processCode: 'request_only',
      processName: '仅请求绑定',
      runtimeModel: {
        resultVerificationStrategy: 'business_record_query',
      },
      fieldSemantics: [
        {
          fieldKey: 'amount',
          label: '金额',
          role: 'applicant_input',
          controlType: 'text',
          contractStatus: 'semantic_only',
          confidence: 0.8,
          expectedRuntimeLearning: ['真实字段回读'],
          sourceEvidenceRefs: ['amount'],
        },
      ],
      verificationState: {
        completenessScore: 0.55,
        fieldCoverageScore: 0.55,
        controlCoverageScore: 0.7,
        tableCoverageScore: 1,
        branchCoverageScore: 1,
        submitReliabilityScore: 0.8,
        businessTruthScore: 0.8,
        semanticOnlyFieldCount: 1,
        runtimeVerifiedFieldCount: 0,
        publishRisk: 'high',
        unresolvedItems: [
          {
            issueId: 'field_contract:amount:unverified',
            severity: 'high',
            category: 'field',
            fieldKey: 'amount',
            message: '字段缺少真实字段契约',
          },
        ],
      },
    }];

    const runtimePatches = runtimeAgent.buildRuntimePatches({
      validationResults: [
        {
          processCode: 'request_only',
          overall: 'passed',
          submit: {
            success: true,
            submissionId: 'REQ-REQUEST-ONLY',
            metadata: {
              preflight: {
                extractedValues: {
                  resolvedFieldBindings: [
                    {
                      fieldKey: 'amount',
                      label: '金额',
                      requestFieldName: 'amount',
                    },
                  ],
                },
              },
            },
          },
          businessRecordEvidence: {
            hasBusinessRecord: true,
            queryConfirmed: true,
            recordIds: ['REQ-REQUEST-ONLY'],
          },
          endpointChecks: [
            { category: 'submit', status: 'passed', usable: true },
            { category: 'query', status: 'passed', usable: true },
          ],
        },
      ],
      flowModels,
    });

    expect(runtimePatches[0].fieldPatches).toEqual([]);
    expect(runtimePatches[0].verificationUpdates?.unresolvedItems).toEqual(expect.arrayContaining([
      expect.objectContaining({
        issueId: 'field_contract:amount:unverified',
      }),
      expect.objectContaining({
        message: expect.stringContaining('缺少真实字段契约验证'),
      }),
    ]));
  });

  it('turns field probe gaps into runtime probe queue patches', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());
    const flowModels: any[] = [{
      processCode: 'field_probe_flow',
      processName: '字段探测流程',
      runtimeModel: {
        resultVerificationStrategy: 'business_record_query',
      },
      fieldSemantics: [
        {
          fieldKey: 'amount',
          label: '金额',
          role: 'applicant_input',
          controlType: 'text',
          contractStatus: 'semantic_only',
          confidence: 0.8,
          expectedRuntimeLearning: ['真实字段回读'],
          sourceEvidenceRefs: ['amount'],
        },
      ],
      verificationState: {
        completenessScore: 0.75,
        fieldCoverageScore: 0.7,
        controlCoverageScore: 0.8,
        tableCoverageScore: 1,
        branchCoverageScore: 1,
        submitReliabilityScore: 0.84,
        businessTruthScore: 0.84,
        semanticOnlyFieldCount: 1,
        runtimeVerifiedFieldCount: 0,
        publishRisk: 'medium',
        unresolvedItems: [],
      },
    }];

    const validationResults: any[] = [
      {
        processCode: 'field_probe_flow',
        overall: 'partial',
        failureType: 'param_error',
        reason: 'field needs probe',
        runtimeFieldContracts: [
          {
            fieldKey: 'amount',
            label: '金额',
            selector: '#amount',
            evidence: ['dom_binding', 'readback_verified'],
            readbackVerified: true,
            source: 'field_outcomes',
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
          unverifiedHardFieldKeys: ['amount'],
        },
        fieldProbeResults: [
          {
            fieldKey: 'amount',
            label: '金额',
            probeStatus: 'needs_probe',
            blockingReason: 'request_binding_without_readback',
            nextProbePlan: {
              objective: 'verify_written_value',
              needsLlm: false,
              requiredEvidence: ['readback_verified'],
              candidateHints: {
                selector: '#amount',
                requestFieldName: 'field0001',
                controlFamily: 'text',
              },
            },
          },
        ],
        businessRecordEvidence: {
          hasBusinessRecord: true,
          queryConfirmed: true,
          recordIds: ['REQ-FIELD-PROBE'],
        },
        endpointChecks: [
          { category: 'submit', status: 'passed', usable: true },
          { category: 'query', status: 'passed', usable: true },
        ],
      },
    ];

    const runtimePatches = runtimeAgent.buildRuntimePatches({
      validationResults,
      flowModels,
    });

    expect(runtimePatches[0].fieldPatches).toEqual([]);
    expect(runtimePatches[0].runtimePatches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        patchType: 'validation_summary',
        fieldProbeSummary: expect.any(Object),
      }),
    ]));
    expect(runtimePatches[0].runtimePatches).not.toEqual(expect.arrayContaining([
      expect.objectContaining({
        patchType: 'field_probe_queue',
      }),
    ]));
    expect(runtimePatches[0].verificationUpdates?.unresolvedItems).toEqual(expect.arrayContaining([
      expect.objectContaining({
        message: expect.stringContaining('字段需要继续真实字段探测'),
      }),
    ]));

    const evidence = runtimeAgent.buildRuntimeValidationEvidence({
      validationResults,
      flowModels,
    });
    expect(evidence.passedFlowCodes).toEqual([]);
    expect(evidence.partialFlowCodes).toEqual(['field_probe_flow']);
    expect(evidence.processFindings[0]).toEqual(expect.objectContaining({
      fieldProbeSummary: expect.objectContaining({
        needsProbeFields: 1,
      }),
      fieldProbeResults: expect.arrayContaining([
        expect.objectContaining({
          fieldKey: 'amount',
          probeStatus: 'needs_probe',
        }),
      ]),
    }));
  });

  it('treats strong field probe contract evidence as verified even when probeStatus is stale', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());
    const flowModels: any[] = [{
      processCode: 'petition_register',
      processName: '信访登记',
      runtimeModel: {
        resultVerificationStrategy: 'business_record_query',
      },
      fieldSemantics: [
        {
          fieldKey: 'petition_title',
          label: '信访标题',
          role: 'applicant_input',
          controlType: 'text',
          contractStatus: 'semantic_only',
          confidence: 0.88,
          expectedRuntimeLearning: ['字段“信访标题”的真实 DOM/请求绑定'],
          sourceEvidenceRefs: ['petition_title'],
        },
      ],
      verificationState: {
        completenessScore: 0.75,
        fieldCoverageScore: 0.7,
        controlCoverageScore: 0.8,
        tableCoverageScore: 1,
        branchCoverageScore: 1,
        submitReliabilityScore: 0.84,
        businessTruthScore: 0.84,
        semanticOnlyFieldCount: 1,
        runtimeVerifiedFieldCount: 0,
        publishRisk: 'medium',
        unresolvedItems: [
          {
            issueId: 'field_contract:petition_title:unverified',
            severity: 'high',
            category: 'field',
            message: '字段“信访标题”当前只有语义识别结果，尚未完成真实字段契约验证。',
            fieldKey: 'petition_title',
          },
        ],
      },
    }];

    const validationResults: any[] = [
      {
        processCode: 'petition_register',
        overall: 'passed',
        reason: '系统已自动实测通过，并成功到达保存待发/草稿态。',
        runtimeFieldContracts: [
          {
            fieldKey: 'petition_title',
            label: '信访标题',
            selector: 'div.field > input:nth-of-type(1)',
            requestFieldName: 'field0006',
            readbackVerified: true,
            verificationStatus: 'readback_verified',
            evidence: ['dom_binding', 'readback_verified'],
            source: 'field_outcomes',
          },
        ],
        declaredFieldCoverage: [
          {
            fieldKey: 'petition_title',
            label: '信访标题',
            filled: true,
            generated: true,
            runtimeCandidateOnly: false,
            evidence: ['runtime_filled_field', 'readback_verified'],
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
          requestBoundOnlyFields: 0,
          unverifiedHardFieldKeys: ['petition_title'],
        },
        fieldProbeResults: [
          {
            fieldKey: 'petition_title',
            label: '信访标题',
            probeStatus: 'needs_probe',
            readbackVerified: false,
            requestVerified: true,
            businessVerified: false,
            requestBound: true,
            interactionProtocol: 'direct_input',
            readbackProtocol: 'structured_value',
            contract: {
              fieldKey: 'petition_title',
              label: '信访标题',
              selector: 'div.field > input:nth-of-type(1)',
              requestFieldName: 'field0006',
              readbackVerified: true,
              verificationStatus: 'readback_verified',
              evidence: ['dom_binding', 'readback_verified'],
              filled: true,
            },
            writeContract: {
              mode: 'dom',
              verified: true,
            },
            readbackContract: {
              mode: 'structured_value',
              verified: true,
            },
            blockingReason: 'request_binding_without_readback',
          },
        ],
        businessRecordEvidence: {
          hasBusinessRecord: true,
          queryConfirmed: true,
          recordIds: ['PETITION-001'],
        },
        endpointChecks: [
          { category: 'submit', status: 'passed', usable: true },
          { category: 'query', status: 'passed', usable: true },
        ],
      },
    ];

    const runtimePatches = runtimeAgent.buildRuntimePatches({
      validationResults,
      flowModels,
    });

    expect(runtimePatches[0].fieldPatches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'petition_title',
        changes: expect.objectContaining({
          contractStatus: 'runtime_verified',
        }),
      }),
    ]));
    expect(runtimePatches[0].verificationUpdates?.unresolvedItems).not.toEqual(expect.arrayContaining([
      expect.objectContaining({
        issueId: 'field_contract:petition_title:unverified',
      }),
      expect.objectContaining({
        message: expect.stringContaining('字段需要继续真实字段探测'),
      }),
    ]));

    const evidence = runtimeAgent.buildRuntimeValidationEvidence({
      validationResults,
      flowModels,
    });
    expect(evidence.passedFlowCodes).toEqual(['petition_register']);
    expect(evidence.partialFlowCodes).toEqual([]);
    expect(evidence.processFindings[0]).toEqual(expect.objectContaining({
      blockedReasons: [],
    }));
  });

  it('does not keep stale field-probe blockers once updated flow model already marks the field runtime verified', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());
    const flowModels: any[] = [{
      processCode: 'petition_register',
      processName: '信访登记',
      runtimeModel: {
        resultVerificationStrategy: 'business_record_query',
      },
      fieldSemantics: [
        {
          fieldKey: 'petition_title',
          label: '信访标题',
          role: 'applicant_input',
          controlType: 'text',
          contractStatus: 'runtime_verified',
          contractEvidence: ['dom_binding', 'readback_verified'],
          interactionProtocol: 'direct_input',
          readbackProtocol: 'structured_value',
          expectedRuntimeLearning: [],
          confidence: 0.88,
          sourceEvidenceRefs: ['petition_title'],
        },
      ],
      verificationState: {
        completenessScore: 0.95,
        fieldCoverageScore: 0.95,
        controlCoverageScore: 0.95,
        tableCoverageScore: 1,
        branchCoverageScore: 1,
        submitReliabilityScore: 0.92,
        businessTruthScore: 0.88,
        semanticOnlyFieldCount: 0,
        runtimeVerifiedFieldCount: 1,
        publishRisk: 'low',
        unresolvedItems: [],
      },
    }];

    const validationResults: any[] = [
      {
        processCode: 'petition_register',
        overall: 'passed',
        reason: '系统已自动实测通过，并捕获到真实提交成功证据（业务编号：PETITION-002）。',
        declaredFieldCoverage: [
          {
            fieldKey: 'petition_title',
            label: '信访标题',
            filled: true,
            generated: true,
            runtimeCandidateOnly: false,
            evidence: ['runtime_filled_field', 'readback_verified'],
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
          unverifiedHardFieldKeys: ['petition_title'],
        },
        fieldProbeResults: [
          {
            fieldKey: 'petition_title',
            label: '信访标题',
            probeStatus: 'needs_probe',
            readbackVerified: false,
            requestVerified: true,
            businessVerified: false,
            requestBound: true,
            blockingReason: 'request_binding_without_readback',
          },
        ],
        businessRecordEvidence: {
          hasBusinessRecord: true,
          queryConfirmed: true,
          recordIds: ['PETITION-002'],
        },
        endpointChecks: [
          { category: 'submit', status: 'passed', usable: true },
          { category: 'query', status: 'passed', usable: true },
        ],
      },
    ];

    const evidence = runtimeAgent.buildRuntimeValidationEvidence({
      validationResults,
      flowModels,
    });

    expect(evidence.passedFlowCodes).toEqual(['petition_register']);
    expect(evidence.partialFlowCodes).toEqual([]);
    expect(evidence.processFindings[0]).toEqual(expect.objectContaining({
      overall: 'passed',
      blockedReasons: [],
    }));
  });

  it('does not learn query runtime into worker patch when query truth is unconfirmed', () => {
    const runtimeAgent = new RuntimeAgent(new RuntimeToolsService());
    const flowModels: any[] = [{
      processCode: 'petition_register',
      processName: '信访登记',
      runtimeModel: {
        resultVerificationStrategy: 'business_record_query',
      },
      fieldSemantics: [],
      verificationState: {
        completenessScore: 0.7,
        fieldCoverageScore: 0.7,
        controlCoverageScore: 0.7,
        tableCoverageScore: 1,
        branchCoverageScore: 1,
        submitReliabilityScore: 0.7,
        businessTruthScore: 0.4,
        semanticOnlyFieldCount: 0,
        runtimeVerifiedFieldCount: 0,
        publishRisk: 'medium',
        unresolvedItems: [],
      },
    }];

    const runtimePatches = runtimeAgent.buildRuntimePatches({
      validationResults: [
        {
          processCode: 'petition_register',
          overall: 'partial',
          submit: {
            success: true,
            submissionId: 'REQ-UNCONFIRMED-1',
          },
          query: {
            status: 'draft_saved',
            statusDetail: {
              mode: 'url-network',
              request: {
                method: 'POST',
                url: 'https://oa.example.com/collaboration.do?action=status',
              },
              response: {
                status: 200,
                data: {
                  ok: true,
                },
              },
            },
          },
          businessRecordEvidence: {
            hasBusinessRecord: false,
            queryConfirmed: false,
            recordIds: [],
          },
          endpointChecks: [
            { category: 'submit', status: 'passed', usable: true },
            { category: 'query', status: 'passed', usable: true },
          ],
        },
      ],
      flowModels,
    });

    expect(runtimePatches[0].runtimePatches || []).not.toEqual(expect.arrayContaining([
      expect.objectContaining({
        patchType: 'learned_query_runtime',
      }),
    ]));
    expect(runtimePatches[0].runtimeModelPatch).toBeUndefined();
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
                    requestedValue: '请假事由测试值',
                    readbackValue: '请假事由测试值',
                    readbackVerified: true,
                  },
                  {
                    fieldKey: 'field_2',
                    label: '开始日期',
                    selector: '#field_2',
                    requestedValue: '2026-05-22',
                    readbackValue: '2026-05-22',
                    readbackVerified: true,
                  },
                ],
              },
            },
          },
        },
          businessRecordEvidence: {
            hasBusinessRecord: true,
            queryConfirmed: true,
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
    expect(contract.runtimeReachableFlowCodes).toEqual(['leave_request']);
    expect(contract.contractIncompleteFlowCodes).toEqual([]);
    expect(contract.blockedFlowCodes).toEqual(['seal_apply']);
    expect(contract.flowContracts).toEqual([
      expect.objectContaining({
        processCode: 'leave_request',
        publishable: true,
        runtimeReachable: true,
        contractComplete: true,
        overall: 'passed',
      }),
      expect.objectContaining({
        processCode: 'seal_apply',
        publishable: false,
        runtimeReachable: false,
        contractComplete: false,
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
          businessRecordEvidence: {
            hasBusinessRecord: true,
            queryConfirmed: true,
            recordIds: ['REQ-3001'],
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

    expect(result.publishableFlowCodes).toEqual([]);
    expect(result.runtimeReachableFlowCodes).toEqual(['leave_request']);
    expect(result.contractIncompleteFlowCodes).toEqual([]);
    expect(result.blockedFlowCodes).toEqual(['seal_apply']);
    expect(result.runtimeContract.flowContracts).toEqual([
      expect.objectContaining({
        processCode: 'leave_request',
        publishable: false,
        runtimeReachable: true,
        contractComplete: true,
      }),
      expect.objectContaining({
        processCode: 'seal_apply',
        publishable: false,
        runtimeReachable: false,
        contractComplete: false,
      }),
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
