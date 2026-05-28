import { StructuredGuideToolsService } from './structured-guide-tools.service';

describe('StructuredGuideToolsService', () => {
  it('ignores 特殊说明 sections when compiling raw structured guides', () => {
    const service = new StructuredGuideToolsService();

    const definitions = service.compileToFlowDefinitions({
      content: [
        '# 系统基本信息',
        '系统网址: https://oa.example.com',
        '## 流程: 用印申请',
        '用户办理时需要补充的信息:',
        '- 用印附件 | 必填 | 说明: 上传本次用印文件 | 示例: 材料.pdf',
        '- 用印类型 | 必填 | 说明: 选择印章类型 | 示例: 学校公章 | 可选值: 学校公章、党委公章 | 可多选',
        '办理步骤:',
        '- 访问 https://oa.example.com/seal/new',
        '- 上传 用印附件',
        '- 勾选 用印类型',
        '- 点击 保存待发',
        '测试样例:',
        '- 用印附件: 材料.pdf',
        '- 用印类型: 学校公章',
        '特殊说明:',
        '- 提案须知：自动识别为页面说明，默认不作为申请人填写字段',
        '- 主管审核：自动识别为审批节点字段，默认不作为申请人填写字段',
      ].join('\n'),
      connectorBaseUrl: 'https://oa.example.com',
      defaultAccessMode: 'direct_link',
    });

    expect(definitions).toHaveLength(1);
    const labels = Array.isArray(definitions[0].fields)
      ? definitions[0].fields.map((field) => String(field.label || '').trim())
      : [];
    expect(labels).toEqual(expect.arrayContaining(['用印附件', '用印类型']));
    expect(labels).not.toEqual(expect.arrayContaining(['提案须知', '主管审核']));
  });

  it('marks 页面文本推断 guide fields as low-confidence semantic inferences', () => {
    const service = new StructuredGuideToolsService();

    const definitions = service.compileToFlowDefinitions({
      content: [
        '# 系统基本信息',
        '系统网址: https://oa.example.com',
        '## 流程: 任务反馈',
        '用户办理时需要补充的信息:',
        '- 反馈内容 | 选填 | 说明: 页面文本推断，待实测确认 | 示例: 反馈内容示例',
        '办理步骤:',
        '- 输入 反馈内容',
        '- 点击 保存待发',
        '测试样例:',
        '- 反馈内容: 反馈内容示例',
      ].join('\n'),
      connectorBaseUrl: 'https://oa.example.com',
      defaultAccessMode: 'direct_link',
    });

    expect(definitions).toHaveLength(1);
    expect(definitions[0].fields).toEqual(expect.arrayContaining([
      expect.objectContaining({
        label: '反馈内容',
        semantic: expect.objectContaining({
          sourceScope: 'step_inferred',
        }),
        uiHints: expect.objectContaining({
          fieldConfidence: 'low',
          sourceEvidence: 'text_only',
        }),
      }),
    ]));
  });

  it('does not create extra runtime fields from steps when a field list is declared', () => {
    const service = new StructuredGuideToolsService();

    const definitions = service.compileToFlowDefinitions({
      content: [
        '# 系统基本信息',
        '系统网址: https://oa.example.com',
        '## 流程: 事项申请',
        '用户办理时需要补充的信息:',
        '- 事项名称 | 必填 | 说明: 申请事项名称 | 示例: 网络开通申请',
        '- 办理附件 | 选填 | 说明: 支撑材料 | 示例: 材料.pdf',
        '办理步骤:',
        '- 输入 事项名称',
        '- 输入 页面说明',
        '- 上传 办理附件',
        '- 上传 系统提示附件',
        '- 点击 保存待发',
        '测试样例:',
        '- 事项名称: 网络开通申请',
        '- 页面说明: 这只是页面说明，不是用户字段',
        '- 系统提示附件: 这只是测试说明，不是用户字段',
      ].join('\n'),
      connectorBaseUrl: 'https://oa.example.com',
      defaultAccessMode: 'direct_link',
    });

    expect(definitions).toHaveLength(1);
    const flow = definitions[0] as any;
    const labels = Array.isArray(flow.fields)
      ? flow.fields.map((field: any) => String(field.label || '').trim())
      : [];

    expect(labels).toEqual(['事项名称', '办理附件']);

    const submitSteps = flow.actions?.submit?.steps || flow.runtime?.preflight?.steps || [];
    const inputStep = submitSteps.find((step: any) => step.description === '输入 页面说明');
    const uploadStep = submitSteps.find((step: any) => step.description === '上传 系统提示附件');
    expect(inputStep).toBeUndefined();
    expect(uploadStep).toBeUndefined();
  });

  it('normalizes conditional user-provided steps into executable field actions', () => {
    const service = new StructuredGuideToolsService();

    const definitions = service.compileToFlowDefinitions({
      content: [
        '# 系统基本信息',
        '系统网址: https://oa.example.com',
        '## 流程: 信访登记',
        '用户办理时需要补充的信息:',
        '- 登记人 | 选填 | 示例: 张三',
        '- 材料附件 | 选填 | 示例: 材料.pdf | 上传要求: 支持上传文件',
        '办理步骤:',
        '- 如用户提供 登记人，则输入 登记人',
        '- 如用户提供 材料附件，则上传 材料附件',
        '- 点击 保存待发',
        '- 看到 保存待发成功 就结束',
        '测试样例:',
        '- 登记人: 张三',
        '- 材料附件: 材料.pdf',
      ].join('\n'),
      connectorBaseUrl: 'https://oa.example.com',
      defaultAccessMode: 'direct_link',
    });

    expect(definitions).toHaveLength(1);
    const flow = definitions[0] as any;
    const preflightSteps = flow.runtime?.preflight?.steps || [];

    expect(flow.runtime?.networkSubmit?.completionKind).toBe('draft');
    expect(preflightSteps).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'input', description: '输入 登记人' }),
      expect.objectContaining({ type: 'upload', description: '上传 材料附件' }),
      expect.objectContaining({
        type: 'evaluate',
        builtin: 'capture_form_submit',
        options: expect.objectContaining({
          trigger: expect.objectContaining({ text: '保存待发' }),
          completionKind: 'draft',
        }),
      }),
    ]));
    expect(preflightSteps).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'click', description: expect.stringContaining('如用户提供') }),
    ]));
  });

  it('ignores description and example lines inside the field section', () => {
    const service = new StructuredGuideToolsService();

    const definitions = service.compileToFlowDefinitions({
      content: [
        '# 系统基本信息',
        '系统网址: https://oa.example.com',
        '## 流程: 信息登记',
        '用户办理时需要补充的信息:',
        '- 事项名称 | 必填',
        '- 说明: 这里解释事项名称怎么填写',
        '- 示例: 网络开通申请',
        '办理步骤:',
        '- 输入 事项名称',
        '- 点击 保存待发',
      ].join('\n'),
      connectorBaseUrl: 'https://oa.example.com',
      defaultAccessMode: 'direct_link',
    });

    expect(definitions).toHaveLength(1);
    const flow = definitions[0] as any;
    const labels = flow.fields.map((field: any) => String(field.label || '').trim());
    expect(labels).toEqual(['事项名称']);
  });

  it('compiles a structured guide document into a direct-link flow definition', () => {
    const service = new StructuredGuideToolsService();

    const definitions = service.compileToFlowDefinitions({
      content: JSON.stringify({
        platformConfig: {
          entryUrl: 'https://portal.example.com/workbench',
        },
        sharedSteps: ['点击 登录工作台'],
        flows: [
          {
            processName: '请假申请',
            processCode: 'leave_request',
            description: '请假流程',
            fields: [
              {
                label: '请假原因',
                type: 'textarea',
                required: true,
                example: '家中有事',
              },
            ],
            steps: [
              '访问 https://oa.example.com/leave/new',
              '输入 请假原因',
              '点击 保存待发',
            ],
          },
        ],
      }),
      connectorBaseUrl: 'https://oa.example.com',
      defaultAccessMode: 'direct_link',
    });

    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toEqual(expect.objectContaining({
      processName: '请假申请',
      fields: expect.arrayContaining([
        expect.objectContaining({
          label: '请假原因',
          type: 'textarea',
          required: true,
          example: '家中有事',
        }),
      ]),
      runtime: expect.objectContaining({
        executorMode: 'http',
        networkSubmit: expect.objectContaining({
          url: '{{preflight.submitCapture.action}}',
        }),
      }),
      platform: expect.objectContaining({
        entryUrl: 'https://portal.example.com/workbench',
        jumpUrlTemplate: 'https://oa.example.com/leave/new',
      }),
    }));
  });

  it('compiles a raw structured text guide into a direct-link flow definition', () => {
    const service = new StructuredGuideToolsService();

    const definitions = service.compileToFlowDefinitions({
      content: [
        '# 系统基本信息',
        '系统网址: https://oa.example.com',
        '入口链接: https://portal.example.com/workbench',
        '## 流程: 请假申请',
        '描述: 请假流程',
        '用户办理时需要补充的信息:',
        '- 请假原因 | 必填 | 说明: 请填写请假原因 | 示例: 家中有事',
        '- 开始日期 | 必填 | 示例: 2026-04-20',
        '办理步骤:',
        '- 访问 https://oa.example.com/leave/new',
        '- 输入 请假原因',
        '- 输入 开始日期',
        '- 点击 保存待发',
      ].join('\n'),
      connectorBaseUrl: 'https://oa.example.com',
      defaultAccessMode: 'direct_link',
    });

    expect(definitions).toHaveLength(1);
    expect(definitions[0]).toEqual(expect.objectContaining({
      processName: '请假申请',
      fields: expect.arrayContaining([
        expect.objectContaining({
          label: '请假原因',
          type: 'text',
          required: true,
          example: '家中有事',
        }),
        expect.objectContaining({
          label: '开始日期',
          type: 'text',
          required: true,
          example: '2026-04-20',
        }),
      ]),
      platform: expect.objectContaining({
        entryUrl: 'https://portal.example.com/workbench',
        jumpUrlTemplate: 'https://oa.example.com/leave/new',
        businessBaseUrl: 'https://oa.example.com',
      }),
      runtime: expect.objectContaining({
        executorMode: 'http',
        networkSubmit: expect.objectContaining({
          url: '{{preflight.submitCapture.action}}',
        }),
      }),
    }));
    expect(definitions[0].processCode).toMatch(/^leave_request|^flow_/);
  });

  it('keeps implicit field typing conservative when the template does not explicitly declare a type', () => {
    const service = new StructuredGuideToolsService();

    const definitions = service.compileToFlowDefinitions({
      content: [
        '# 系统基本信息',
        '系统网址: https://oa.example.com',
        '## 流程: 请假申请',
        '用户办理时需要补充的信息:',
        '- 请假原因 | 必填 | 说明: 请填写请假原因 | 示例: 家中有事，需要请假半天',
        '- 开始日期 | 必填 | 示例: 2026-04-20',
        '办理步骤:',
        '- 输入 请假原因',
        '- 输入 开始日期',
        '- 点击 保存待发',
      ].join('\n'),
      connectorBaseUrl: 'https://oa.example.com',
      defaultAccessMode: 'direct_link',
    });

    expect(definitions).toHaveLength(1);
    expect(definitions[0].fields).toEqual(expect.arrayContaining([
      expect.objectContaining({
        label: '请假原因',
        type: 'text',
      }),
      expect.objectContaining({
        label: '开始日期',
        type: 'text',
      }),
    ]));
  });
});
