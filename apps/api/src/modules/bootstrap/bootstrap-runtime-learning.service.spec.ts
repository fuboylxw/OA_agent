import { BootstrapRuntimeLearningService } from './bootstrap-runtime-learning.service';
import { PrismaService } from '../common/prisma.service';

describe('BootstrapRuntimeLearningService', () => {
  let service: BootstrapRuntimeLearningService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      bootstrapJob: {
        findFirst: jest.fn(),
      },
      bootstrapArtifact: {
        findFirst: jest.fn(),
        create: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    service = new BootstrapRuntimeLearningService(prisma as unknown as PrismaService);
  });

  it('persists runtime patch and upgraded flow model from real submit preflight evidence', async () => {
    prisma.bootstrapJob.findFirst.mockResolvedValue({
      id: 'bootstrap-job-1',
    });
    prisma.bootstrapArtifact.findFirst
      .mockResolvedValueOnce({
        roundNo: 0,
        content: {
          processCode: 'seal_apply',
          processName: '用印申请',
          fieldSemantics: [
            {
              fieldKey: 'seal_type',
              contractStatus: 'semantic_only',
              contractEvidence: [],
              expectedRuntimeLearning: ['需要真实选项绑定'],
              sourceEvidenceRefs: ['draft_ir'],
              controlType: 'checkbox',
              confidence: 0.81,
            },
            {
              fieldKey: 'seal_attachment',
              contractStatus: 'semantic_only',
              contractEvidence: [],
              expectedRuntimeLearning: ['需要真实上传绑定'],
              sourceEvidenceRefs: ['draft_ir'],
              controlType: 'file',
              confidence: 0.84,
            },
          ],
          tableSchemas: [
            {
              tableId: 'seal_apply:table_1',
              rowOperations: ['add'],
              runtimeVerified: false,
            },
          ],
          controlGraph: [
            {
              fieldKey: 'seal_type',
              opensDialog: false,
              opensPicker: false,
            },
            {
              fieldKey: 'seal_attachment',
              opensDialog: false,
              opensPicker: false,
            },
            {
              fieldKey: 'assignee',
              opensDialog: true,
              opensPicker: true,
            },
          ],
          branchRules: [
            {
              branchId: 'seal_apply:branch:documented_condition',
              triggerSource: 'seal_type',
              verified: false,
            },
          ],
          postActions: [
            {
              actionId: 'post_action:offline_present',
              actionType: 'offline_present',
              blocking: true,
              businessCompletionRelevant: true,
            },
          ],
          runtimeModel: {
            resultVerificationStrategy: 'business_record_query',
          },
          verificationState: {
            completenessScore: 0.52,
            fieldCoverageScore: 0.55,
            controlCoverageScore: 0.72,
            tableCoverageScore: 0.4,
            branchCoverageScore: 0.4,
            submitReliabilityScore: 0.3,
            businessTruthScore: 0.2,
            semanticOnlyFieldCount: 2,
            runtimeVerifiedFieldCount: 0,
            publishRisk: 'high',
            unresolvedItems: [
              {
                issueId: 'field_contract:seal_type:unverified',
                severity: 'high',
                category: 'field',
                fieldKey: 'seal_type',
                message: 'seal_type 缺少真实字段契约',
              },
              {
                issueId: 'field_contract:seal_attachment:unverified',
                severity: 'high',
                category: 'field',
                fieldKey: 'seal_attachment',
                message: 'seal_attachment 缺少真实字段契约',
              },
            ],
          },
        },
      })
      .mockResolvedValueOnce(null);
    prisma.bootstrapArtifact.create.mockImplementation(({ data }: any) => data);
    prisma.$transaction.mockImplementation(async (operations: any[]) => Promise.all(operations));

    const result = await service.learnFromDeliveryProbe({
      tenantId: 'tenant-1',
      connectorId: 'connector-1',
      processCode: 'seal_apply',
      execution: {
        submitResult: {
          success: true,
          submissionId: 'OA-DRAFT-2001',
          metadata: {
            preflight: {
              extractedValues: {
                resolvedFieldBindings: [
                  {
                    fieldKey: 'seal_type',
                    label: '用印类型',
                    selector: '#sealType',
                    requestedValue: '党委公章',
                    readbackValue: '党委公章',
                    readbackVerified: true,
                    options: [
                      { label: '党委公章', value: 'party' },
                    ],
                  },
                  {
                    fieldKey: 'assignee',
                    label: '选择人员',
                    selector: '#assigneePicker',
                    componentType: 'dialog_picker',
                    pickerType: 'member_picker',
                  },
                ],
                resolvedFieldMappings: [
                  {
                    fieldKey: 'assignee',
                    target: {
                      label: '选择人员',
                      selector: '#assigneePicker',
                      componentType: 'dialog_picker',
                      pickerType: 'member_picker',
                    },
                  },
                ],
                attachmentFieldMap: {
                  seal_attachment: 'attachmentFile',
                },
                fieldOutcomes: {
                  seal_attachment: {
                    state: 'upload_attached',
                    actualFieldLabel: '用印附件',
                    actualFieldSelector: '#sealAttachment',
                    actualFieldName: 'attachmentFile',
                    requestFieldName: 'attachmentFile',
                    requestedValue: '用印附件.pdf',
                    readbackValue: '用印附件.pdf',
                    readbackVerified: true,
                    writeContract: {
                      interactionDiagnostics: {
                        kind: 'upload',
                        inputFiles: ['用印附件.pdf'],
                        requestFieldName: 'attachmentFile',
                        postSetInputFiles: true,
                      },
                    },
                  },
                },
                filledFields: {
                  seal_type: true,
                  seal_attachment: true,
                  assignee: true,
                },
                submitRawBody: 'detailTable[0].name=test&addRow=true&deleteAll=false',
                branchObservations: [
                  {
                    fieldKey: 'seal_type',
                    beforeVisible: false,
                    afterVisible: true,
                    beforeDisabled: false,
                    afterDisabled: false,
                    beforeReadonly: false,
                    afterReadonly: false,
                  },
                ],
                pickerInteractions: [
                  {
                    fieldKey: 'assignee',
                    pickerType: 'member_picker',
                    selected: true,
                    applied: true,
                    confirmed: true,
                    resolvedValue: '张三',
                  },
                ],
                postSubmitSignals: [
                  {
                    actionType: 'dialog',
                    label: '后续办理',
                    message: '请打印并签字后提交线下部门',
                    blocking: true,
                    pending: true,
                    required: true,
                  },
                ],
              },
            },
          },
        },
        queryResult: {
          packet: {
            success: true,
            output: {
              businessRecordId: 'OA-DRAFT-2001',
            },
          },
          statusResult: {
            status: 'draft_saved',
            statusDetail: {
              businessRecordId: 'OA-DRAFT-2001',
              mode: 'url-network',
              completionKind: 'draft',
              request: {
                method: 'POST',
                url: 'https://oa.example.com/api/seal/status?draftId=OA-DRAFT-2001',
                query: {
                  draftId: 'OA-DRAFT-2001',
                },
                headers: {
                  'Content-Type': 'application/x-www-form-urlencoded',
                  'X-Requested-With': 'XMLHttpRequest',
                },
                body: {
                  draftId: 'OA-DRAFT-2001',
                },
              },
              response: {
                status: 200,
                data: {
                  exists: true,
                  record: {
                    businessRecordId: 'OA-DRAFT-2001',
                    status: 'draft_saved',
                  },
                },
              },
            },
          },
        },
      },
    });

    expect(result).toEqual(expect.objectContaining({
      updated: true,
      bootstrapJobId: 'bootstrap-job-1',
      learnedFieldCount: 2,
    }));
    expect(prisma.bootstrapArtifact.create).toHaveBeenCalledTimes(2);

    const runtimePatchCall = prisma.bootstrapArtifact.create.mock.calls[0][0];
    expect(runtimePatchCall.data.artifactType).toBe('runtime_patch');
    expect(runtimePatchCall.data.content.processCode).toBe('seal_apply');
    expect(runtimePatchCall.data.content.probeSource).toBe('system_submit_probe');
    expect(runtimePatchCall.data.content.tablePatches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        tableId: 'seal_apply:table_1',
        runtimeVerified: true,
      }),
    ]));
    expect(runtimePatchCall.data.content.controlPatches).toEqual(expect.arrayContaining([
      expect.objectContaining({ fieldKey: 'seal_type' }),
      expect.objectContaining({ fieldKey: 'seal_attachment' }),
      expect.objectContaining({ fieldKey: 'assignee' }),
    ]));
    expect(runtimePatchCall.data.content.branchPatches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        branchId: 'seal_apply:branch:documented_condition',
        verified: true,
      }),
    ]));
    expect(runtimePatchCall.data.content.verificationUpdates).toEqual(expect.objectContaining({
      controlCoverageScore: expect.any(Number),
      tableCoverageScore: expect.any(Number),
      branchCoverageScore: expect.any(Number),
      businessTruthScore: 0.72,
      publishRisk: 'high',
      unresolvedItems: expect.arrayContaining([
        expect.objectContaining({
          issueId: 'post_action:seal_apply:runtime_blocking',
          severity: 'high',
          category: 'post_action',
        }),
      ]),
    }));
    expect(runtimePatchCall.data.content.runtimePatches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        verifiedPickerFieldKeys: expect.arrayContaining(['assignee']),
        businessRecordIds: expect.arrayContaining(['OA-DRAFT-2001']),
        blockingPostActionSignals: expect.arrayContaining(['dialog']),
      }),
      expect.objectContaining({
        patchType: 'learned_query_runtime',
        deliveryPath: 'url',
        matchedRecordIds: expect.arrayContaining(['OA-DRAFT-2001']),
        networkStatus: expect.objectContaining({
          url: 'https://oa.example.com/api/seal/status?draftId={{submissionId}}',
          method: 'POST',
          completionKind: 'draft',
        }),
      }),
    ]));
    expect(runtimePatchCall.data.content.runtimeModelPatch).toEqual(expect.objectContaining({
      statusStrategy: 'network_status',
      learnedQueryRuntime: expect.objectContaining({
        deliveryPath: 'url',
        matchedRecordIds: expect.arrayContaining(['OA-DRAFT-2001']),
        networkStatus: expect.objectContaining({
          url: 'https://oa.example.com/api/seal/status?draftId={{submissionId}}',
          method: 'POST',
        }),
      }),
    }));
    expect(runtimePatchCall.data.content.fieldPatches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        fieldKey: 'seal_type',
        changes: expect.objectContaining({
          contractStatus: 'runtime_verified',
          runtimeBinding: expect.objectContaining({
            fieldKey: 'seal_type',
            selector: '#sealType',
          }),
        }),
      }),
      expect.objectContaining({
        fieldKey: 'seal_attachment',
        changes: expect.objectContaining({
          contractStatus: 'runtime_verified',
          runtimeBinding: expect.objectContaining({
            fieldKey: 'seal_attachment',
            requestFieldName: 'attachmentFile',
          }),
          interactionDigest: expect.objectContaining({
            kind: 'upload',
            inputFiles: ['用印附件.pdf'],
            requestFieldName: 'attachmentFile',
            postSetInputFiles: true,
          }),
        }),
      }),
    ]));
    expect(runtimePatchCall.data.content.runtimePatches).toEqual(expect.arrayContaining([
      expect.objectContaining({
        patchType: 'system_submit_probe',
        interactionDigests: expect.arrayContaining([
          expect.objectContaining({
            fieldKey: 'seal_attachment',
            digest: expect.objectContaining({
              kind: 'upload',
              inputFiles: ['用印附件.pdf'],
            }),
          }),
        ]),
      }),
    ]));

    const flowModelCall = prisma.bootstrapArtifact.create.mock.calls[1][0];
    expect(flowModelCall.data.artifactType).toBe('flow_model_ir');
    expect(flowModelCall.data.content).toEqual(expect.objectContaining({
      processCode: 'seal_apply',
      fieldSemantics: expect.arrayContaining([
        expect.objectContaining({
          fieldKey: 'seal_type',
          contractStatus: 'runtime_verified',
        }),
        expect.objectContaining({
          fieldKey: 'seal_attachment',
          contractStatus: 'runtime_verified',
          interactionDigest: expect.objectContaining({
            kind: 'upload',
            inputFiles: ['用印附件.pdf'],
          }),
        }),
      ]),
      verificationState: expect.objectContaining({
        semanticOnlyFieldCount: 0,
        runtimeVerifiedFieldCount: 2,
        controlCoverageScore: expect.any(Number),
        tableCoverageScore: expect.any(Number),
        branchCoverageScore: expect.any(Number),
        businessTruthScore: 0.72,
        publishRisk: 'high',
        unresolvedItems: expect.arrayContaining([
          expect.objectContaining({
            issueId: 'post_action:seal_apply:runtime_blocking',
            severity: 'high',
            category: 'post_action',
          }),
        ]),
      }),
      runtimeModel: expect.objectContaining({
        statusStrategy: 'network_status',
        learnedQueryRuntime: expect.objectContaining({
          deliveryPath: 'url',
          networkStatus: expect.objectContaining({
            url: 'https://oa.example.com/api/seal/status?draftId={{submissionId}}',
            method: 'POST',
            completionKind: 'draft',
          }),
        }),
      }),
      tableSchemas: expect.arrayContaining([
        expect.objectContaining({
          tableId: 'seal_apply:table_1',
          runtimeVerified: true,
          rowOperations: expect.arrayContaining(['add']),
        }),
      ]),
      branchRules: expect.arrayContaining([
        expect.objectContaining({
          branchId: 'seal_apply:branch:documented_condition',
          verified: true,
        }),
      ]),
    }));
  });

  it('skips runtime learning when bootstrap_artifacts table is missing', async () => {
    prisma.bootstrapJob.findFirst.mockResolvedValue({
      id: 'bootstrap-job-2',
    });
    prisma.bootstrapArtifact.findFirst.mockRejectedValue({
      code: 'P2021',
      meta: {
        table: 'public.bootstrap_artifacts',
      },
    });

    const result = await service.learnFromDeliveryProbe({
      tenantId: 'tenant-1',
      connectorId: 'connector-1',
      processCode: 'seal_apply',
      execution: {
        submitResult: {
          success: true,
          metadata: {
            preflight: {
              extractedValues: {
                resolvedFieldBindings: [
                  {
                    fieldKey: 'seal_type',
                    label: '用印类型',
                    selector: '#sealType',
                    requestedValue: '党委公章',
                    readbackValue: '党委公章',
                    readbackVerified: true,
                    options: [
                      { label: '党委公章', value: 'party' },
                    ],
                  },
                ],
              },
            },
          },
        },
      },
    });

    expect(result).toEqual({
      updated: false,
      reason: 'bootstrap_artifact_table_missing',
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not learn query runtime when query execution lacks confirmed business truth', async () => {
    prisma.bootstrapJob.findFirst.mockResolvedValue({
      id: 'bootstrap-job-3',
    });
    prisma.bootstrapArtifact.findFirst
      .mockResolvedValueOnce({
        roundNo: 0,
        content: {
          processCode: 'petition_register',
          processName: '信访登记',
          fieldSemantics: [
            {
              fieldKey: 'title',
              contractStatus: 'semantic_only',
              contractEvidence: [],
              expectedRuntimeLearning: ['需要真实字段契约'],
              sourceEvidenceRefs: ['draft_ir'],
              controlType: 'text',
              confidence: 0.8,
            },
          ],
          verificationState: {
            completenessScore: 0.5,
            fieldCoverageScore: 0.5,
            controlCoverageScore: 0.5,
            tableCoverageScore: 1,
            branchCoverageScore: 1,
            submitReliabilityScore: 0.4,
            businessTruthScore: 0.2,
            semanticOnlyFieldCount: 1,
            runtimeVerifiedFieldCount: 0,
            publishRisk: 'high',
            unresolvedItems: [],
          },
        },
      })
      .mockResolvedValueOnce(null);
    prisma.bootstrapArtifact.create.mockImplementation(({ data }: any) => data);
    prisma.$transaction.mockImplementation(async (operations: any[]) => Promise.all(operations));

    await service.learnFromDeliveryProbe({
      tenantId: 'tenant-1',
      connectorId: 'connector-1',
      processCode: 'petition_register',
      execution: {
        submitResult: {
          success: true,
          metadata: {
            preflight: {
              extractedValues: {
                resolvedFieldBindings: [
                  {
                    fieldKey: 'title',
                    label: '标题',
                    selector: '#title',
                  },
                ],
              },
            },
          },
        },
        queryResult: {
          packet: {
            success: true,
            output: {},
          },
          statusResult: {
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
        },
      },
    });

    const runtimePatchCall = prisma.bootstrapArtifact.create.mock.calls[0][0];
    const runtimePatches = runtimePatchCall.data.content.runtimePatches || [];
    expect(runtimePatches).not.toEqual(expect.arrayContaining([
      expect.objectContaining({
        patchType: 'learned_query_runtime',
      }),
    ]));
    expect(runtimePatchCall.data.content.runtimeModelPatch).toBeUndefined();
  });
});
