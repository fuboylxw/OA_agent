import { ModelingAgent } from './modeling.agent';
import { ModelingToolsService } from '../tools/modeling-tools.service';
import { SharedToolsService } from '../tools/shared-tools.service';
import { StructuredGuideToolsService } from '../tools/structured-guide-tools.service';

describe('ModelingAgent', () => {
  function createAgent() {
    const modelingTools = new ModelingToolsService(
      new SharedToolsService(),
      new StructuredGuideToolsService(),
    );
    return new ModelingAgent(modelingTools);
  }

  it('lets LLM semantic patches correct deterministic applicant-field roles without adding flow-specific rules', async () => {
    const agent = createAgent();
    const chat = jest.fn().mockResolvedValue({
      content: JSON.stringify({
        draftFlowModels: [
          {
            processCode: 'generic_apply',
            processName: '通用办理流程',
            fieldSemantics: [
              {
                fieldKey: 'guide_text',
                label: '办理须知',
                role: 'instruction',
              },
            ],
          },
        ],
      }),
    });
    (agent as any).hasConfiguredLlm = () => true;
    (agent as any).llmClient = { chat };

    const result = await agent.analyze({
      sourceBundle: {
        jobId: 'job-generic-modeling',
        tenantId: 'tenant-1',
        connectorName: '示例系统',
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
            sourceContent: JSON.stringify({
              flows: [
                {
                  processCode: 'generic_apply',
                  processName: '通用办理流程',
                  description: '用于验证字段语义纠偏的通用流程',
                  fields: [
                    {
                      key: 'guide_text',
                      label: '办理须知',
                      type: 'text',
                      required: true,
                      description: '页面展示给用户阅读的说明文字',
                    },
                    {
                      key: 'apply_reason',
                      label: '申请原因',
                      type: 'textarea',
                      required: true,
                    },
                  ],
                  runtime: {
                    preflight: {
                      steps: [
                        { type: 'goto', value: 'https://oa.example.com/generic/new' },
                      ],
                    },
                    networkSubmit: {
                      url: 'https://oa.example.com/generic/save',
                      method: 'POST',
                    },
                  },
                },
              ],
            }),
            metadata: {
              sourceMaturity: 'semantic_draft',
            },
          },
        ],
      } as any,
    });

    expect(chat).toHaveBeenCalledTimes(1);
    const [flowModel] = result.draftFlowModels;
    const guideField = flowModel.fieldSemantics.find((field) => field.fieldKey === 'guide_text');
    const reasonField = flowModel.fieldSemantics.find((field) => field.fieldKey === 'apply_reason');
    expect(guideField?.role).toBe('instruction');
    expect(guideField?.editable).toBe(false);
    expect(reasonField?.role).toBe('applicant_input');
    expect(flowModel.launchContext.launchFieldKeys).not.toContain('guide_text');
    expect(flowModel.launchContext.launchFieldKeys).toContain('apply_reason');
    expect(flowModel.verificationState.semanticOnlyFieldCount).toBe(1);
    expect(flowModel.verificationState.unresolvedItems).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ issueId: 'field_contract:guide_text:unverified' }),
      ]),
    );

    const [semanticAudit] = result.semanticAudits;
    expect(semanticAudit.confirmedFieldKeys).toContain('apply_reason');
    expect(semanticAudit.confirmedFieldKeys).not.toContain('guide_text');
    expect(semanticAudit.noiseFieldKeys).toContain('guide_text');
  });

  it('uses a production-sized default timeout for modeling LLM calls while keeping env override', () => {
    const agent = createAgent();
    const previous = process.env.BOOTSTRAP_MODELING_LLM_TIMEOUT_MS;
    delete process.env.BOOTSTRAP_MODELING_LLM_TIMEOUT_MS;
    expect((agent as any).getLlmTimeoutMs()).toBe(60_000);

    process.env.BOOTSTRAP_MODELING_LLM_TIMEOUT_MS = '120000';
    expect((agent as any).getLlmTimeoutMs()).toBe(120_000);

    process.env.BOOTSTRAP_MODELING_LLM_TIMEOUT_MS = 'not-a-number';
    expect((agent as any).getLlmTimeoutMs()).toBe(60_000);

    if (previous === undefined) {
      delete process.env.BOOTSTRAP_MODELING_LLM_TIMEOUT_MS;
    } else {
      process.env.BOOTSTRAP_MODELING_LLM_TIMEOUT_MS = previous;
    }
  });

  it('keeps semantic-audit field key corrections when merging LLM output with deterministic output', () => {
    const agent = createAgent();
    const merged = (agent as any).mergeSemanticAudit(
      {
        processCode: 'generic_apply',
        processName: 'Generic Apply',
        confirmedFieldKeys: ['actual_field', 'guidance_field'],
        suspectedFieldKeys: ['candidate_field'],
        suspectedTableIds: [],
        suspectedBranchIds: [],
        noiseFieldKeys: [],
        unresolvedItems: [],
        notes: [],
      },
      {
        processCode: 'generic_apply',
        processName: 'Generic Apply',
        confirmedFieldKeys: [],
        suspectedFieldKeys: ['guidance_field'],
        suspectedTableIds: [],
        suspectedBranchIds: [],
        noiseFieldKeys: ['guidance_field'],
        unresolvedItems: [
          {
            issueId: 'field:noisy:guidance_field',
            category: 'field',
            severity: 'medium',
            fieldKey: 'guidance_field',
            message: 'This field is explanatory guidance, not applicant input.',
          },
        ],
        notes: ['LLM marked guidance_field as non-executable guidance.'],
      },
    );

    expect(merged.noiseFieldKeys).toEqual(['guidance_field']);
    expect(merged.confirmedFieldKeys).toEqual(['actual_field']);
    expect(merged.suspectedFieldKeys).toEqual(['candidate_field']);
    expect(merged.unresolvedItems).toEqual(expect.arrayContaining([
      expect.objectContaining({ issueId: 'field:noisy:guidance_field' }),
    ]));
  });

  it('splits large multi-flow modeling into scoped LLM batches', async () => {
    const previousThreshold = process.env.BOOTSTRAP_MODELING_FLOW_SCOPE_THRESHOLD;
    const previousBatchSize = process.env.BOOTSTRAP_MODELING_FLOW_BATCH_SIZE;
    const previousConcurrency = process.env.BOOTSTRAP_MODELING_FLOW_CONCURRENCY;
    process.env.BOOTSTRAP_MODELING_FLOW_SCOPE_THRESHOLD = '2';
    process.env.BOOTSTRAP_MODELING_FLOW_BATCH_SIZE = '2';
    process.env.BOOTSTRAP_MODELING_FLOW_CONCURRENCY = '1';

    try {
      const agent = createAgent();
      const chat = jest.fn().mockImplementation(async (messages: any[]) => {
        const payload = JSON.parse(messages[1].content);
        expect(Array.isArray(payload.scopedSourceEvidence)).toBe(true);
        expect(payload.scopedSourceEvidence.length).toBeGreaterThan(0);
        for (const scoped of payload.scopedSourceEvidence) {
          expect(scoped.sourceExcerpt).toContain(scoped.processCode);
        }
        return {
          content: JSON.stringify({
            draftFlowModels: payload.deterministic.draftFlowModels.map((flowModel: any) => ({
              processCode: flowModel.processCode,
              processName: flowModel.processName,
              fieldSemantics: [
                {
                  fieldKey: flowModel.fieldSemantics[0].fieldKey,
                  label: flowModel.fieldSemantics[0].label,
                  role: 'instruction',
                },
              ],
            })),
          }),
        };
      });
      (agent as any).hasConfiguredLlm = () => true;
      (agent as any).llmClient = { chat };

      const result = await agent.analyze({
        sourceBundle: {
          jobId: 'job-batched-modeling',
          tenantId: 'tenant-1',
          connectorName: '示例系统',
          oaUrl: 'https://oa.example.com',
          status: 'CREATED',
          identityScope: 'teacher',
          accessMode: 'direct_link',
          bootstrapMode: 'page_flow_only',
          hasAuthSeed: false,
          sources: [
            {
              id: 'source-batched',
              sourceType: 'page_source_structured',
              sourceContent: JSON.stringify({
                flows: [1, 2, 3].map((index) => ({
                  processCode: `flow_${index}`,
                  processName: `通用流程${index}`,
                  fields: [
                    {
                      key: `guide_${index}`,
                      label: `说明文字${index}`,
                      type: 'text',
                      required: true,
                    },
                    {
                      key: `value_${index}`,
                      label: `办理内容${index}`,
                      type: 'textarea',
                      required: true,
                    },
                  ],
                  runtime: {
                    preflight: {
                      steps: [
                        { type: 'goto', value: `https://oa.example.com/flow-${index}/new` },
                      ],
                    },
                    networkSubmit: {
                      url: `https://oa.example.com/flow-${index}/save`,
                      method: 'POST',
                    },
                  },
                })),
              }),
              metadata: {
                sourceMaturity: 'semantic_draft',
              },
            },
          ],
        } as any,
      });

      expect(chat).toHaveBeenCalledTimes(2);
      expect(result.draftFlowModels).toHaveLength(3);
      for (const flowModel of result.draftFlowModels) {
        const guideField = flowModel.fieldSemantics.find((field) => field.fieldKey.startsWith('guide_'));
        const valueField = flowModel.fieldSemantics.find((field) => field.fieldKey.startsWith('value_'));
        expect(guideField?.role).toBe('instruction');
        expect(valueField?.role).toBe('applicant_input');
        expect(flowModel.launchContext.launchFieldKeys).not.toContain(guideField?.fieldKey);
        expect(flowModel.launchContext.launchFieldKeys).toContain(valueField?.fieldKey);
      }
    } finally {
      if (previousThreshold === undefined) {
        delete process.env.BOOTSTRAP_MODELING_FLOW_SCOPE_THRESHOLD;
      } else {
        process.env.BOOTSTRAP_MODELING_FLOW_SCOPE_THRESHOLD = previousThreshold;
      }
      if (previousBatchSize === undefined) {
        delete process.env.BOOTSTRAP_MODELING_FLOW_BATCH_SIZE;
      } else {
        process.env.BOOTSTRAP_MODELING_FLOW_BATCH_SIZE = previousBatchSize;
      }
      if (previousConcurrency === undefined) {
        delete process.env.BOOTSTRAP_MODELING_FLOW_CONCURRENCY;
      } else {
        process.env.BOOTSTRAP_MODELING_FLOW_CONCURRENCY = previousConcurrency;
      }
    }
  });
});
