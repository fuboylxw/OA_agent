import { buildProcessLibraryFlowDefinitions } from './process-library-authoring.util';

describe('process-library-authoring util', () => {
  it('ignores 特殊说明 sections so non-applicant notes do not become fields or test data', () => {
    const content = [
      '# 系统基本信息',
      '系统网址: https://oa.example.com/',
      '',
      '## 流程: 用印申请',
      '流程页面: https://oa.example.com/workflow/new?templateId=seal_apply',
      '用户办理时需要补充的信息:',
      '- 用印附件 | 必填 | 说明: 上传本次用印文件 | 示例: 材料.pdf',
      '- 用印类型 | 必填 | 说明: 选择印章类型 | 示例: 学校公章 | 可选值: 学校公章、党委公章 | 可多选',
      '办理步骤:',
      '- 访问 https://oa.example.com/workflow/new?templateId=seal_apply',
      '- 上传 用印附件',
      '- 勾选 用印类型',
      '- 点击 保存待发',
      '测试样例:',
      '- 用印附件: 材料.pdf',
      '- 用印类型: 学校公章',
      '特殊说明:',
      '- 提案须知：自动识别为页面说明，默认不作为申请人填写字段',
      '- 主管审核：自动识别为审批节点字段，默认不作为申请人填写字段',
      '- field0017_format：自动识别为系统/机器字段，默认不作为申请人填写字段',
    ].join('\n');

    const result = buildProcessLibraryFlowDefinitions({
      content,
      accessMode: 'url',
      authoringMode: 'text',
      connectorBaseUrl: 'https://oa.example.com/',
    });

    expect(result.definitions).toHaveLength(1);
    const flow = result.definitions[0] as Record<string, any>;
    const labels = Array.isArray(flow.fields)
      ? flow.fields.map((field: any) => String(field.label || '').trim())
      : [];
    expect(labels).toEqual(expect.arrayContaining(['用印附件', '用印类型']));
    expect(labels).not.toEqual(expect.arrayContaining(['提案须知', '主管审核', 'field0017_format']));
  });

  it('keeps 页面文本推断 fields but marks them as low-confidence semantic inferences', () => {
    const content = [
      '# 系统基本信息',
      '系统网址: https://oa.example.com/',
      '',
      '## 流程: 任务反馈',
      '用户办理时需要补充的信息:',
      '- 反馈内容 | 选填 | 说明: 页面文本推断，待实测确认 | 示例: 反馈内容示例',
      '办理步骤:',
      '- 输入 反馈内容',
      '- 点击 保存待发',
      '测试样例:',
      '- 反馈内容: 反馈内容示例',
    ].join('\n');

    const result = buildProcessLibraryFlowDefinitions({
      content,
      accessMode: 'url',
      authoringMode: 'text',
      connectorBaseUrl: 'https://oa.example.com/',
    });

    const flow = result.definitions[0] as Record<string, any>;
    const field = Array.isArray(flow.fields)
      ? flow.fields.find((item: any) => String(item.label || '').trim() === '反馈内容')
      : null;
    expect(field).toEqual(expect.objectContaining({
      label: '反馈内容',
      semantic: expect.objectContaining({
        sourceScope: 'step_inferred',
      }),
      uiHints: expect.objectContaining({
        fieldConfidence: 'low',
        sourceEvidence: 'text_only',
      }),
    }));
  });

  it('prefers the structured flow page over conflicting step urls in direct-link preflight generation', () => {
    const content = [
      '# 系统基本信息',
      '系统名称: 示例 OA',
      '认证入口: https://auth.example.com/login',
      '系统网址: https://oa.example.com/',
      '',
      '## 流程: 请假申请',
      '描述: 教职工请假申请',
      '流程页面: https://oa.example.com/workflow/new?templateId=correct',
      '用户办理时需要补充的信息:',
      '- 请假事由 | 必填 | 说明: 请假原因 | 示例: 家中有事',
      '办理步骤:',
      '- 访问 https://auth.example.com/login',
      '- 访问 https://oa.example.com/',
      '- 访问 https://oa.example.com/workflow/new?templateId=stale',
      '- 输入 请假事由',
      '- 点击 保存待发',
      '测试样例:',
      '- 请假事由: 家中有事',
    ].join('\n');

    const result = buildProcessLibraryFlowDefinitions({
      content,
      accessMode: 'url',
      authoringMode: 'text',
      connectorBaseUrl: 'https://oa.example.com/',
    });

    expect(result.definitions).toHaveLength(1);

    const flow = result.definitions[0] as Record<string, any>;
    const preflightSteps = Array.isArray(flow.runtime?.preflight?.steps)
      ? flow.runtime.preflight.steps as Array<Record<string, any>>
      : [];
    const gotoUrls = preflightSteps
      .filter((step) => String(step?.type || '').trim().toLowerCase() === 'goto')
      .map((step) => String(step?.value || '').trim())
      .filter(Boolean);

    expect(flow.description).toBe('教职工请假申请');
    expect(flow.platform?.jumpUrlTemplate).toBe('https://oa.example.com/workflow/new?templateId=correct');
    expect(gotoUrls).toContain('https://auth.example.com/login');
    expect(gotoUrls).toContain('https://oa.example.com/workflow/new?templateId=correct');
    expect(gotoUrls).not.toContain('https://oa.example.com/workflow/new?templateId=stale');
  });

  it('keeps deterministic text parsing conservative for undeclared field types', () => {
    const content = [
      '# 系统基本信息',
      '系统名称: 示例 OA',
      '系统网址: https://oa.example.com/',
      '',
      '## 流程: 请假申请',
      '描述: 教职工请假申请',
      '用户办理时需要补充的信息:',
      '- 请假原因 | 必填 | 说明: 请假原因 | 示例: 家中有事，需要请假半天',
      '- 开始日期 | 必填 | 示例: 2026-04-20',
      '办理步骤:',
      '- 输入 请假原因',
      '- 输入 开始日期',
      '- 点击 保存待发',
    ].join('\n');

    const result = buildProcessLibraryFlowDefinitions({
      content,
      accessMode: 'url',
      authoringMode: 'text',
      connectorBaseUrl: 'https://oa.example.com/',
    });

    expect(result.definitions).toHaveLength(1);

    const flow = result.definitions[0] as Record<string, any>;
    expect(flow.fields).toEqual(expect.arrayContaining([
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

  it('does not create extra runtime fields from steps when a field list is declared', () => {
    const content = [
      '# 系统基本信息',
      '系统名称: 示例 OA',
      '系统网址: https://oa.example.com/',
      '',
      '## 流程: 事项申请',
      '描述: 事项申请流程',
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
    ].join('\n');

    const result = buildProcessLibraryFlowDefinitions({
      content,
      accessMode: 'url',
      authoringMode: 'text',
      connectorBaseUrl: 'https://oa.example.com/',
    });

    const flow = result.definitions[0] as Record<string, any>;
    const labels = Array.isArray(flow.fields)
      ? flow.fields.map((field: any) => String(field.label || '').trim())
      : [];

    expect(labels).toEqual(['事项名称', '办理附件']);
    expect(flow.metadata?.textTemplate?.sampleData).toEqual({
      [flow.fields[0].key]: '网络开通申请',
    });

    const submitSteps = flow.actions?.submit?.steps || flow.runtime?.preflight?.steps || [];
    const inputStep = submitSteps.find((step: any) => step.description === '输入 页面说明');
    const uploadStep = submitSteps.find((step: any) => step.description === '上传 系统提示附件');
    expect(inputStep).toBeUndefined();
    expect(uploadStep).toBeUndefined();
  });

  it('normalizes conditional user-provided steps without turning them into clicks', () => {
    const content = [
      '# 系统基本信息',
      '系统名称: 示例 OA',
      '系统网址: https://oa.example.com/',
      '',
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
    ].join('\n');

    const result = buildProcessLibraryFlowDefinitions({
      content,
      accessMode: 'url',
      authoringMode: 'text',
      connectorBaseUrl: 'https://oa.example.com/',
    });

    const flow = result.definitions[0] as Record<string, any>;
    const preflightSteps = Array.isArray(flow.runtime?.preflight?.steps)
      ? flow.runtime.preflight.steps as Array<Record<string, any>>
      : [];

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
    const content = [
      '# 系统基本信息',
      '系统网址: https://oa.example.com/',
      '',
      '## 流程: 信息登记',
      '用户办理时需要补充的信息:',
      '- 事项名称 | 必填',
      '- 说明: 这里解释事项名称怎么填写',
      '- 示例: 网络开通申请',
      '办理步骤:',
      '- 输入 事项名称',
      '- 点击 保存待发',
    ].join('\n');

    const result = buildProcessLibraryFlowDefinitions({
      content,
      accessMode: 'url',
      authoringMode: 'text',
      connectorBaseUrl: 'https://oa.example.com/',
    });

    const flow = result.definitions[0] as Record<string, any>;
    const labels = Array.isArray(flow.fields)
      ? flow.fields.map((field: any) => String(field.label || '').trim())
      : [];

    expect(labels).toEqual(['事项名称']);
  });
});
