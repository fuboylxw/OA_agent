import { ModelingToolsService } from './modeling-tools.service';
import { SharedToolsService } from './shared-tools.service';
import { StructuredGuideToolsService } from './structured-guide-tools.service';

describe('ModelingToolsService', () => {
  const service = new ModelingToolsService(
    new SharedToolsService(),
    new StructuredGuideToolsService(),
  );

  it('carries explicit field roles instead of inferring business semantics from labels', () => {
    const sourceBundle: any = {
      jobId: 'job-1',
      tenantId: 'tenant-1',
      connectorName: '示例 OA',
      oaUrl: 'https://oa.example.com',
      status: 'CREATED',
      identityScope: 'teacher',
      accessMode: 'direct_link',
      bootstrapMode: 'page_flow_only',
      hasAuthSeed: false,
      sources: [
        {
          id: 'source-1',
          sourceType: 'page_source_structured',
          sourceContent: [
            '流程: 通用申请',
            '描述: 通用办理流程',
            '用户办理时需要补充的信息:',
            '- 申请附件 | 必填 | 说明: 上传本次申请文件 | 示例: 材料.pdf | 上传要求: 支持上传多份 | 可多选',
            '- 申请选项 | 必填 | 说明: 选择本次需要办理的选项 | 示例: 选项A | 可选值: 选项A、选项B | 可多选',
            '- 注意事项 | 必填 | 角色: instruction | 说明: 这是填写说明，不是申请人字段',
            '- 主管审核 | 必填 | 角色: approval_node | 说明: 这是审批节点，不是申请人填写',
            '- 印章管理员确认 | 必填 | 角色: approval_node | 说明: 这是审批确认节点，不是申请人填写',
            '- 五、提案必须包括以下三部分 | 必填 | 角色: instruction | 说明: 这是表单里的说明标题，不是申请人字段',
            '- field0017_format | 必填 | 角色: system_derived | 说明: 这是页面机器字段，不是申请人填写',
            '办理步骤:',
            '- 访问 https://oa.example.com/workflow/new?templateId=generic_apply',
            '- 上传 申请附件',
            '- 勾选 申请选项',
            '- 点击 保存待发',
          ].join('\n'),
          metadata: {
            sourceMaturity: 'semantic_draft',
          },
        },
      ],
    };

    const [flowModel] = service.buildDraftFlowModelArtifacts(sourceBundle);
    expect(flowModel).toBeDefined();

    const roleByLabel = new Map(
      flowModel.fieldSemantics.map((field) => [field.label, field.role] as const),
    );

    expect(roleByLabel.get('申请附件')).toBe('attachment');
    expect(roleByLabel.get('申请选项')).toBe('applicant_input');
    expect(roleByLabel.get('注意事项')).toBe('instruction');
    expect(roleByLabel.get('主管审核')).toBe('approval_node');
    expect(roleByLabel.get('印章管理员确认')).toBe('approval_node');
    expect(roleByLabel.get('五、提案必须包括以下三部分')).toBe('instruction');
    expect(roleByLabel.get('field0017_format')).toBe('system_derived');
    expect(flowModel.verificationState.semanticOnlyFieldCount).toBe(2);

    const [semanticAudit] = service.buildSemanticAuditArtifacts(sourceBundle, [flowModel]);
    expect(semanticAudit.confirmedFieldKeys).toEqual(
      expect.arrayContaining([
        flowModel.fieldSemantics.find((field) => field.label === '申请附件')?.fieldKey,
        flowModel.fieldSemantics.find((field) => field.label === '申请选项')?.fieldKey,
      ]),
    );
    expect(semanticAudit.noiseFieldKeys).toEqual(
      expect.arrayContaining([
        flowModel.fieldSemantics.find((field) => field.label === '注意事项')?.fieldKey,
        flowModel.fieldSemantics.find((field) => field.label === '五、提案必须包括以下三部分')?.fieldKey,
      ]),
    );
    expect(semanticAudit.suspectedFieldKeys).toEqual(
      expect.arrayContaining([
        flowModel.fieldSemantics.find((field) => field.label === '主管审核')?.fieldKey,
        flowModel.fieldSemantics.find((field) => field.label === '印章管理员确认')?.fieldKey,
        flowModel.fieldSemantics.find((field) => field.label === 'field0017_format')?.fieldKey,
      ]),
    );
  });

  it('scopes model source per flow so table and post-action evidence does not leak across flows', () => {
    const sourceBundle: any = {
      jobId: 'job-2',
      tenantId: 'tenant-1',
      connectorName: '示例 OA',
      oaUrl: 'https://oa.example.com',
      status: 'CREATED',
      identityScope: 'teacher',
      accessMode: 'direct_link',
      bootstrapMode: 'page_flow_only',
      hasAuthSeed: false,
      sources: [
        {
          id: 'source-2',
          sourceType: 'page_source_structured',
          sourceContent: JSON.stringify({
            flows: [
              {
                processCode: 'plain_flow',
                processName: '普通流程',
                description: '普通流程描述',
                fields: [
                  { key: 'title', label: '标题', type: 'text', required: true },
                ],
                actions: {
                  submit: {
                    steps: [
                      { type: 'goto', value: 'https://oa.example.com/plain' },
                      { type: 'input', fieldKey: 'title' },
                      { type: 'click', target: { kind: 'text', value: '保存待发' } },
                    ],
                  },
                },
                runtime: {
                  preflight: { steps: [{ type: 'goto', value: 'https://oa.example.com/plain' }] },
                  networkSubmit: { url: 'https://oa.example.com/plain/save', method: 'POST' },
                },
              },
              {
                processCode: 'table_flow',
                processName: '明细流程',
                description: '包含真实明细字段和显式后置动作',
                fields: [
                  { key: 'detail_name', label: '明细名称', type: 'table_cell', role: 'subtable_column', required: true, uiHints: { tableId: 'detail_table' } },
                ],
                actions: {
                  submit: {
                    steps: [
                      { type: 'goto', value: 'https://oa.example.com/table' },
                      { type: 'input', fieldKey: 'detail_name' },
                      { type: 'click', target: { kind: 'text', value: '保存待发' } },
                    ],
                  },
                },
                runtime: {
                  preflight: { steps: [{ type: 'goto', value: 'https://oa.example.com/table' }] },
                  networkSubmit: { url: 'https://oa.example.com/table/save', method: 'POST' },
                },
                metadata: {
                  postActions: [
                    {
                      actionType: 'offline_present',
                      description: '提交后需要线下出示材料',
                      blocking: true,
                    },
                  ],
                },
              },
            ],
          }),
          metadata: {
            sourceMaturity: 'semantic_draft',
          },
        },
      ],
    };

    const flowModels = service.buildDraftFlowModelArtifacts(sourceBundle);
    const plainFlow = flowModels.find((flow) => flow.processCode === 'plain_flow');
    const tableFlow = flowModels.find((flow) => flow.processCode === 'table_flow');

    expect(plainFlow).toBeDefined();
    expect(tableFlow).toBeDefined();
    expect(plainFlow?.tableSchemas).toEqual([]);
    expect(plainFlow?.postActions).toEqual([]);
    expect(plainFlow?.verificationState.unresolvedItems.some((issue) => issue.category === 'table')).toBe(false);
    expect(plainFlow?.verificationState.unresolvedItems.some((issue) => issue.category === 'post_action')).toBe(false);
    expect(tableFlow?.tableSchemas).toHaveLength(1);
    expect(tableFlow?.postActions).toHaveLength(1);
  });

  it('exposes per-flow scoped source excerpts instead of reusing the whole material preview', () => {
    const sourceBundle: any = {
      jobId: 'job-3',
      tenantId: 'tenant-1',
      connectorName: '示例 OA',
      oaUrl: 'https://oa.example.com',
      status: 'CREATED',
      identityScope: 'teacher',
      accessMode: 'direct_link',
      bootstrapMode: 'page_flow_only',
      hasAuthSeed: false,
      sources: [
        {
          id: 'source-3',
          sourceType: 'page_source_structured',
          sourceContent: JSON.stringify({
            flows: [
              {
                processCode: 'flow_alpha',
                processName: '流程甲',
                description: '流程甲描述',
                fields: [
                  { key: 'guide_alpha', label: '说明甲', type: 'text', required: true },
                ],
                runtime: {
                  preflight: { steps: [{ type: 'goto', value: 'https://oa.example.com/alpha' }] },
                  networkSubmit: { url: 'https://oa.example.com/alpha/save', method: 'POST' },
                },
              },
              {
                processCode: 'flow_beta',
                processName: '流程乙',
                description: '流程乙描述',
                fields: [
                  { key: 'guide_beta', label: '说明乙', type: 'text', required: true },
                ],
                runtime: {
                  preflight: { steps: [{ type: 'goto', value: 'https://oa.example.com/beta' }] },
                  networkSubmit: { url: 'https://oa.example.com/beta/save', method: 'POST' },
                },
              },
            ],
          }),
          metadata: {
            sourceMaturity: 'semantic_draft',
          },
        },
      ],
    };

    const scopedArtifacts = service.buildFlowScopedSourceArtifacts(sourceBundle);
    const alpha = scopedArtifacts.find((item) => item.processCode === 'flow_alpha');
    const beta = scopedArtifacts.find((item) => item.processCode === 'flow_beta');

    expect(alpha?.sourceExcerpt).toContain('flow_alpha');
    expect(alpha?.sourceExcerpt).toContain('流程甲');
    expect(alpha?.sourceExcerpt).not.toContain('flow_beta');
    expect(beta?.sourceExcerpt).toContain('flow_beta');
    expect(beta?.sourceExcerpt).toContain('流程乙');
    expect(beta?.sourceExcerpt).not.toContain('flow_alpha');
  });

  it('keeps executable field bindings semantic_only until strong runtime truth exists', () => {
    const sourceBundle: any = {
      jobId: 'job-4',
      tenantId: 'tenant-1',
      connectorName: '示例 OA',
      oaUrl: 'https://oa.example.com',
      status: 'CREATED',
      identityScope: 'teacher',
      accessMode: 'direct_link',
      bootstrapMode: 'page_flow_only',
      hasAuthSeed: false,
      sources: [
        {
          id: 'source-4',
          sourceType: 'page_source_structured',
          sourceContent: JSON.stringify({
            flows: [
              {
                processCode: 'flow_runtime_hints_only',
                processName: '带运行线索的流程',
                fields: [
                  {
                    key: 'title',
                    label: '标题',
                    type: 'text',
                    required: true,
                  },
                  {
                    key: 'category',
                    label: '类型',
                    type: 'select',
                    required: true,
                    options: [{ label: 'A', value: 'A' }],
                  },
                  {
                    key: 'attachment',
                    label: '附件',
                    type: 'file',
                    required: true,
                  },
                ],
                runtime: {
                  preflight: {
                    steps: [
                      {
                        type: 'evaluate',
                        builtin: 'capture_form_submit',
                        options: {
                          fieldMappings: [
                            {
                              fieldKey: 'title',
                              target: {
                                selector: '#field0001',
                                requestFieldName: '_json_params.masterData.field0001',
                              },
                            },
                            {
                              fieldKey: 'category',
                              target: {
                                selector: '#field0002',
                                requestFieldName: '_json_params.masterData.field0002',
                              },
                              options: [{ label: 'A', value: 'A' }],
                            },
                          ],
                          fileMappings: [
                            {
                              fieldKey: 'attachment',
                              target: {
                                selector: '#file_field',
                                requestFieldName: '_json_params.files.attachment',
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                  networkSubmit: {
                    url: 'https://oa.example.com/flow_runtime_hints_only/save',
                    method: 'POST',
                  },
                },
              },
            ],
          }),
          metadata: {
            sourceMaturity: 'executable',
          },
        },
      ],
    };

    const [flowModel] = service.buildDraftFlowModelArtifacts(sourceBundle);
    expect(flowModel).toBeDefined();

    const titleField = flowModel.fieldSemantics.find((field) => field.fieldKey === 'title');
    const categoryField = flowModel.fieldSemantics.find((field) => field.fieldKey === 'category');
    const attachmentField = flowModel.fieldSemantics.find((field) => field.fieldKey === 'attachment');

    expect(titleField).toEqual(expect.objectContaining({
      contractStatus: 'semantic_only',
      contractEvidence: expect.arrayContaining(['dom_binding', 'request_binding']),
    }));
    expect(categoryField).toEqual(expect.objectContaining({
      contractStatus: 'semantic_only',
      contractEvidence: expect.arrayContaining(['dom_binding', 'request_binding', 'option_binding']),
    }));
    expect(attachmentField).toEqual(expect.objectContaining({
      contractStatus: 'semantic_only',
      contractEvidence: expect.arrayContaining(['dom_binding', 'request_binding', 'upload_binding']),
    }));
    expect(flowModel.verificationState.semanticOnlyFieldCount).toBe(3);
    expect(flowModel.verificationState.runtimeVerifiedFieldCount).toBe(0);
  });

  it('allows strong runtime truth to promote a field contract', () => {
    const status = (service as any).resolveFieldContractStatus(
      { key: 'title', label: '标题', type: 'text' },
      'executable',
      ['dom_binding', 'request_binding', 'readback_verified'],
    );
    const evidence = (service as any).resolveFieldContractEvidence(
      {
        key: 'title',
        label: '标题',
        type: 'text',
        selector: '#field0001',
        requestFieldName: '_json_params.masterData.field0001',
      },
      status,
      ['dom_binding', 'request_binding', 'readback_verified'],
    );

    expect(status).toBe('runtime_verified');
    expect(evidence).toEqual(expect.arrayContaining([
      'dom_binding',
      'request_binding',
      'readback_verified',
    ]));
  });
});
