import {
  inferOptionValueBindingHeuristically,
  OptionValueBindingInferenceEngine,
} from './option-value-binding';

describe('OptionValueBindingInferenceEngine', () => {
  it('resolves an exact single-select option value', () => {
    const result = inferOptionValueBindingHeuristically({
      submittedValue: '线上办理',
      field: {
        key: 'apply_mode',
        label: '办理方式',
        type: 'select',
      },
      options: [
        { label: '线下办理', value: 'offline' },
        { label: '线上办理', value: 'online' },
      ],
    });

    expect(result.canResolve).toBe(true);
    expect(result.resolvedValue).toBe('online');
  });

  it('refuses to resolve generic fragments that do not uniquely identify one option', () => {
    const result = inferOptionValueBindingHeuristically({
      submittedValue: '办理',
      field: {
        key: 'apply_mode',
        label: '办理方式',
        type: 'select',
      },
      options: [
        { label: '线下办理', value: 'offline' },
        { label: '线上办理', value: 'online' },
      ],
    });

    expect(result.canResolve).toBe(false);
  });

  it('resolves exact multi-select values conservatively', () => {
    const result = inferOptionValueBindingHeuristically({
      submittedValue: '选项甲、选项乙',
      field: {
        key: 'choice_values',
        label: '选项组',
        type: 'checkbox',
        multiple: true,
      },
      options: [
        { label: '选项甲', value: 'option_a' },
        { label: '选项乙', value: 'option_b' },
        { label: '选项丙', value: 'option_c' },
      ],
    });

    expect(result.canResolve).toBe(true);
    expect(result.resolvedValue).toEqual(['option_a', 'option_b']);
  });

  it('accepts a high-confidence llm override for natural aliases', async () => {
    const fakeClient = {
      chat: jest.fn().mockResolvedValue({
        content: JSON.stringify({
          canResolve: true,
          confidence: 0.93,
          reason: '甲类 clearly refers to 选项甲 in this option set',
          resolvedValue: 'option_a',
          signals: ['candidate phrase is a natural alias of 选项甲'],
        }),
        model: 'fake-model',
        usage: {
          promptTokens: 12,
          completionTokens: 8,
          totalTokens: 20,
        },
      }),
    };

    const engine = new OptionValueBindingInferenceEngine(fakeClient as any);
    const result = await engine.infer({
      submittedValue: '甲类',
      userMessage: '把选项组改成甲类',
      field: {
        key: 'choice_values',
        label: '选项组',
        type: 'select',
      },
      options: [
        { label: '选项甲', value: 'option_a' },
        { label: '选项乙', value: 'option_b' },
      ],
    });

    expect(result.canResolve).toBe(true);
    expect(result.resolvedValue).toBe('option_a');
    expect(result.llmSucceeded).toBe(true);
  });
});
