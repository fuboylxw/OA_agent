import { BrowserActionExecutor } from './browser-action-executor';

describe('BrowserActionExecutor', () => {
  it('uses actual runtime-resolved selector for field readback verification', async () => {
    const engine = {
      input: jest.fn().mockResolvedValue({
        state: 'filled',
        actualFieldSelector: '#field0005',
        actualFieldId: 'field0005',
        actualFieldName: 'field0005',
        actualFieldLabel: '开始日期',
      }),
      extract: jest.fn().mockResolvedValue('2026-04-20'),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'start-date',
        role: 'input',
        selector: '.semantic-start-date',
        fieldKey: 'field_2',
        label: '开始日期',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const session = { sessionId: 'session-readback-actual-selector' } as any;
    const tab = {
      tabId: 'tab-readback-actual-selector',
      payload: {
        formData: {
          field_2: '2026-04-20',
        },
      },
      extractedValues: {},
      artifacts: {},
      flow: {
        fields: [{
          key: 'field_2',
          label: '开始日期',
          required: true,
        }],
      },
    } as any;

    const result = await executor.executeStep(
      session,
      tab,
      {
        type: 'input',
        fieldKey: 'field_2',
        selector: '.semantic-start-date',
        description: '填写开始日期',
      },
      0,
      'snapshot-readback',
    );

    expect(engine.extract).toHaveBeenCalledWith(
      session,
      tab,
      expect.objectContaining({
        selector: '#field0005',
        label: '开始日期',
        fieldKey: 'field_2',
      }),
    );
    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      readbackValue: '2026-04-20',
      readbackVerified: true,
      actualFieldSelector: '#field0005',
    }));
  });

  it('persists runtime protocol hints on field outcomes', async () => {
    const engine = {
      input: jest.fn().mockResolvedValue({
        state: 'filled',
        actualFieldSelector: '#field0005',
        actualFieldId: 'field0005',
        actualFieldName: 'field0005',
        actualFieldLabel: '开始日期',
      }),
      extract: jest.fn().mockResolvedValue('2026-04-20'),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'start-date',
        role: 'input',
        selector: '.semantic-start-date',
        fieldKey: 'field_2',
        label: '开始日期',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const session = { sessionId: 'session-protocol-persist' } as any;
    const tab = {
      tabId: 'tab-protocol-persist',
      payload: {
        formData: {
          field_2: '2026-04-20',
        },
      },
      extractedValues: {},
      artifacts: {},
      flow: {
        fields: [{
          key: 'field_2',
          label: '开始日期',
          required: true,
        }],
      },
    } as any;

    const result = await executor.executeStep(
      session,
      tab,
      {
        type: 'input',
        fieldKey: 'field_2',
        selector: '.semantic-start-date',
        description: '填写开始日期',
        options: {
          __runtime: {
            interactionProtocol: 'date_with_format',
            readbackProtocol: 'structured_value',
          },
        },
      },
      0,
      'snapshot-protocol',
    );

    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      interactionProtocol: 'date_with_format',
      readbackProtocol: 'structured_value',
    }));
    expect((tab.extractedValues as any).fieldOutcomes.field_2).toEqual(expect.objectContaining({
      interactionProtocol: 'date_with_format',
      readbackProtocol: 'structured_value',
    }));
  });

  it('adds interactionDigest hints into ad-hoc target resolution', async () => {
    const engine = {
      select: jest.fn().mockResolvedValue({
        state: 'choice_selected',
        actualFieldSelector: '#field0010',
        actualFieldLabel: '用印类型',
      }),
      extract: jest.fn().mockResolvedValue('党委公章'),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue(undefined),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    await executor.executeStep(
      { sessionId: 'session-digest-hints' } as any,
      {
        tabId: 'tab-digest-hints',
        payload: {
          formData: {
            seal_type: '党委公章',
          },
        },
        extractedValues: {},
        artifacts: {},
        flow: {
          fields: [{
            key: 'seal_type',
            label: '用印类型',
            required: true,
          }],
        },
      } as any,
      {
        type: 'input',
        fieldKey: 'seal_type',
        selector: '.seal-type-field',
        description: '填写用印类型',
        options: {
          __runtime: {
            interactionDigest: {
              kind: 'choice_group',
              requestedChoices: ['党委公章', '学校公章'],
              requestFieldName: 'field0053',
            },
          },
        },
      },
      0,
      'snapshot-digest-hints',
    );

    expect(engine.select).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        targetHints: expect.arrayContaining([
          expect.objectContaining({
            value: '党委公章',
            description: 'runtime_digest_choice',
          }),
          expect.objectContaining({
            value: '学校公章',
            description: 'runtime_digest_choice',
          }),
          expect.objectContaining({
            value: 'field0053',
            description: 'runtime_digest_request_field',
          }),
        ]),
      }),
      '党委公章',
    );
  });

  it('uses interactionDigest to recover the correct action family when protocol is absent', async () => {
    const engine = {
      select: jest.fn().mockResolvedValue({
        state: 'choice_selected',
        actualFieldSelector: '#field-choice',
        actualFieldLabel: '人员类别',
      }),
      observeFieldState: jest.fn().mockResolvedValue({
        kind: 'choice',
        values: ['学生'],
        selectedTexts: ['学生'],
      }),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'field-choice',
        role: 'input',
        selector: '#field-choice',
        fieldKey: 'person_type',
        label: '人员类别',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const result = await executor.executeStep(
      { sessionId: 'session-digest-action' } as any,
      {
        tabId: 'tab-digest-action',
        payload: {
          formData: {
            person_type: '学生',
          },
        },
        extractedValues: {},
        artifacts: {},
        flow: {
          fields: [{
            key: 'person_type',
            label: '人员类别',
            required: true,
          }],
        },
      } as any,
      {
        type: 'input',
        fieldKey: 'person_type',
        selector: '#field-choice',
        description: '填写人员类别',
        options: {
          __runtime: {
            interactionDigest: {
              kind: 'choice_group',
              requestedChoices: ['学生'],
            },
          },
        },
      },
      0,
      'snapshot-digest-action',
    );

    expect(engine.select).toHaveBeenCalled();
    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      state: 'choice_selected',
    }));
  });

  it('prefers structured field observation when generic extract is not reliable for date-like controls', async () => {
    const engine = {
      input: jest.fn().mockResolvedValue({
        state: 'filled',
        actualFieldSelector: '#field0005',
        actualFieldId: 'field0005',
        actualFieldName: 'field0005',
        actualFieldLabel: '开始日期',
      }),
      observeFieldState: jest.fn().mockResolvedValue({
        kind: 'value',
        value: '2026-04-20',
        values: ['2026-04-20', '20260420'],
        hiddenValues: ['1713542400000'],
      }),
      extract: jest.fn().mockResolvedValue('开始日期'),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'start-date',
        role: 'input',
        selector: '.semantic-start-date',
        fieldKey: 'field_2',
        label: '开始日期',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const session = { sessionId: 'session-structured-readback' } as any;
    const tab = {
      tabId: 'tab-structured-readback',
      payload: {
        formData: {
          field_2: '2026-04-20',
        },
      },
      extractedValues: {},
      artifacts: {},
      flow: {
        fields: [{
          key: 'field_2',
          label: '开始日期',
          required: true,
        }],
      },
    } as any;

    const result = await executor.executeStep(
      session,
      tab,
      {
        type: 'input',
        fieldKey: 'field_2',
        selector: '.semantic-start-date',
        description: '填写开始日期',
      },
      0,
      'snapshot-structured-readback',
    );

    expect(engine.observeFieldState).toHaveBeenCalledWith(
      session,
      tab,
      expect.objectContaining({
        selector: '#field0005',
        fieldKey: 'field_2',
      }),
    );
    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      readbackValue: '2026-04-20',
      readbackVerified: true,
      readbackObservedKind: 'value',
      readbackObservedValues: expect.arrayContaining(['2026-04-20']),
    }));
  });

  it('verifies date-like fields from hidden timestamp readback when visible text is unavailable', async () => {
    const engine = {
      input: jest.fn().mockResolvedValue({
        state: 'filled',
        actualFieldSelector: '#field0010',
        actualFieldId: 'field0010',
        actualFieldName: 'field0010',
        actualFieldLabel: '登记日期',
      }),
      observeFieldState: jest.fn().mockResolvedValue({
        kind: 'hidden_value',
        value: '1777075200000',
        values: ['1777075200000'],
        hiddenValues: ['1777075200000'],
      }),
      extract: jest.fn().mockResolvedValue('登记日期'),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'register-date',
        role: 'input',
        selector: '.register-date',
        fieldKey: 'field_10',
        label: '登记日期',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const session = { sessionId: 'session-date-hidden-readback' } as any;
    const tab = {
      tabId: 'tab-date-hidden-readback',
      payload: {
        formData: {
          field_10: '2026-04-25',
        },
      },
      extractedValues: {},
      artifacts: {},
      flow: {
        fields: [{
          key: 'field_10',
          label: '登记日期',
          required: true,
        }],
      },
    } as any;

    const result = await executor.executeStep(
      session,
      tab,
      {
        type: 'input',
        fieldKey: 'field_10',
        selector: '.register-date',
        description: '填写登记日期',
        options: {
          __runtime: {
            interactionProtocol: 'date_with_format',
            readbackProtocol: 'hidden_value',
          },
        },
      },
      0,
      'snapshot-date-hidden-readback',
    );

    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      readbackVerified: true,
      readbackObservedKind: 'hidden_value',
      readbackObservedValues: expect.arrayContaining(['1777075200000']),
    }));
  });

  it('verifies pseudo-select choices from structured observed selections', async () => {
    const engine = {
      select: jest.fn().mockResolvedValue({
        state: 'choice_selected',
        actualFieldSelector: 'section.choice',
        actualFieldLabel: '信访人员类别',
      }),
      observeFieldState: jest.fn().mockResolvedValue({
        kind: 'choice',
        value: '学生',
        values: ['学生'],
        selectedTexts: ['学生'],
        selectedValues: ['student'],
      }),
      extract: jest.fn().mockResolvedValue('信访人员类别'),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'choice-field',
        role: 'select',
        selector: 'section.choice',
        fieldKey: 'field_12',
        label: '信访人员类别',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const session = { sessionId: 'session-choice-readback' } as any;
    const tab = {
      tabId: 'tab-choice-readback',
      payload: {
        formData: {
          field_12: '学生',
        },
      },
      extractedValues: {},
      artifacts: {},
      flow: {
        fields: [{
          key: 'field_12',
          label: '信访人员类别',
          required: true,
        }],
      },
    } as any;

    const result = await executor.executeStep(
      session,
      tab,
      {
        type: 'select',
        fieldKey: 'field_12',
        selector: 'section.choice',
        description: '选择信访人员类别',
      },
      0,
      'snapshot-choice-readback',
    );

    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      readbackValue: '学生',
      readbackVerified: true,
      readbackObservedKind: 'choice',
      readbackObservedValues: expect.arrayContaining(['学生']),
    }));
  });

  it('verifies picker-dialog fields from structured entity readback', async () => {
    const engine = {
      select: jest.fn().mockResolvedValue({
        state: 'choice_selected',
        actualFieldSelector: '#field0018',
        actualFieldId: 'field0018',
        actualFieldName: 'field0018',
        actualFieldLabel: '办理人',
        actualControlType: 'picker',
        actualComponentType: 'dialog_picker',
        actualControlRole: 'picker',
      }),
      observeFieldState: jest.fn().mockResolvedValue({
        kind: 'value',
        value: '张三',
        values: ['张三', '工号1001'],
        hiddenValues: ['zhangsan'],
      }),
      extract: jest.fn().mockResolvedValue('办理人'),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'handler-picker',
        role: 'select',
        selector: '.handler-picker',
        fieldKey: 'field_18',
        label: '办理人',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const result = await executor.executeStep(
      { sessionId: 'session-picker-readback' } as any,
      {
        tabId: 'tab-picker-readback',
        payload: {
          formData: {
            field_18: '张三',
          },
        },
        extractedValues: {},
        artifacts: {},
        flow: {
          fields: [{
            key: 'field_18',
            label: '办理人',
            required: true,
          }],
        },
      } as any,
      {
        type: 'select',
        fieldKey: 'field_18',
        selector: '.handler-picker',
        description: '选择办理人',
        options: {
          __runtime: {
            interactionProtocol: 'picker_dialog',
            readbackProtocol: 'business_query',
          },
        },
      },
      0,
      'snapshot-picker-readback',
    );

    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      interactionProtocol: 'picker_dialog',
      readbackProtocol: 'business_query',
      readbackVerified: true,
      readbackObservedKind: 'value',
      readbackObservedValues: expect.arrayContaining(['张三']),
    }));
  });

  it('verifies table-cell fields from structured row readback', async () => {
    const engine = {
      input: jest.fn().mockResolvedValue({
        state: 'filled',
        actualFieldSelector: '#detail-row-1-amount',
        actualFieldId: 'detail-row-1-amount',
        actualFieldName: 'detail.row[0].amount',
        actualFieldLabel: '金额',
        actualControlType: 'table-cell',
        actualComponentType: 'subtable_input',
        actualControlRole: 'subtable',
      }),
      observeFieldState: jest.fn().mockResolvedValue({
        kind: 'value',
        value: '金额: 100.50',
        values: ['金额: 100.50', '100.50'],
      }),
      extract: jest.fn().mockResolvedValue('金额: 100.50'),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'detail-amount',
        role: 'input',
        selector: '.detail-row .amount',
        fieldKey: 'detail_amount',
        label: '金额',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const result = await executor.executeStep(
      { sessionId: 'session-table-cell-readback' } as any,
      {
        tabId: 'tab-table-cell-readback',
        payload: {
          formData: {
            detail_amount: '100.50',
          },
        },
        extractedValues: {},
        artifacts: {},
        flow: {
          fields: [{
            key: 'detail_amount',
            label: '金额',
            required: true,
          }],
        },
      } as any,
      {
        type: 'input',
        fieldKey: 'detail_amount',
        selector: '.detail-row .amount',
        description: '填写金额',
        options: {
          __runtime: {
            interactionProtocol: 'table_cell',
            readbackProtocol: 'structured_value',
          },
        },
      },
      0,
      'snapshot-table-cell-readback',
    );

    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      interactionProtocol: 'table_cell',
      readbackVerified: true,
      readbackObservedKind: 'value',
      readbackObservedValues: expect.arrayContaining(['100.50']),
    }));
  });

  it('propagates interaction diagnostics into write and readback contracts for complex controls', async () => {
    const engine = {
      select: jest.fn().mockResolvedValue({
        state: 'choice_selected',
        actualFieldSelector: '#choice-group',
        actualFieldLabel: '用印类型',
        interactionDiagnostics: {
          kind: 'choice_group',
          strategy: 'resolved_container',
          requestedChoices: ['党委公章', '学校公章'],
          choiceGroup: [
            { desiredChoice: '党委公章', verified: true },
            { desiredChoice: '学校公章', verified: true },
          ],
        },
      }),
      observeFieldState: jest.fn().mockResolvedValue({
        kind: 'choice',
        value: '党委公章, 学校公章',
        values: ['党委公章', '学校公章'],
        selectedTexts: ['党委公章', '学校公章'],
        selectedValues: ['党委公章', '学校公章'],
      }),
      extract: jest.fn().mockResolvedValue('党委公章, 学校公章'),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'seal-type',
        role: 'checkbox',
        selector: '#choice-group',
        fieldKey: 'field_3',
        label: '用印类型',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const result = await executor.executeStep(
      { sessionId: 'session-diagnostics-contracts' } as any,
      {
        tabId: 'tab-diagnostics-contracts',
        payload: {
          formData: {
            field_3: '党委公章、学校公章',
          },
        },
        extractedValues: {},
        artifacts: {},
        flow: {
          fields: [{
            key: 'field_3',
            label: '用印类型',
            required: true,
          }],
        },
      } as any,
      {
        type: 'select',
        fieldKey: 'field_3',
        selector: '#choice-group',
        description: '勾选用印类型',
        options: {
          __runtime: {
            interactionProtocol: 'choice_group',
            readbackProtocol: 'structured_choice',
          },
        },
      },
      0,
      'snapshot-diagnostics-contracts',
    );

    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      interactionDiagnostics: expect.objectContaining({
        kind: 'choice_group',
        strategy: 'resolved_container',
      }),
      writeContract: expect.objectContaining({
        interactionDiagnostics: expect.objectContaining({
          kind: 'choice_group',
          strategy: 'resolved_container',
        }),
      }),
      readbackContract: expect.objectContaining({
        interactionDiagnostics: expect.objectContaining({
          kind: 'choice_group',
          strategy: 'resolved_container',
        }),
      }),
    }));
  });

  it('does not use OCR readback when structured readback only returns field label text', async () => {
    const engine = {
      input: jest.fn().mockResolvedValue({
        state: 'filled',
        actualFieldSelector: '#field0008',
        actualFieldId: 'field0008',
        actualFieldName: 'field0008',
        actualFieldLabel: '信访日期',
      }),
      observeFieldState: jest.fn().mockResolvedValue({
        kind: 'value',
        value: '信访日期',
        values: ['信访日期'],
      }),
      extract: jest.fn().mockResolvedValue('信访日期'),
      captureElementScreenshot: jest.fn().mockResolvedValue({
        imagePath: '/tmp/readback-field.png',
      }),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'petition-date',
        role: 'input',
        selector: '.petition-date',
        fieldKey: 'field_8',
        label: '信访日期',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };
    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const session = { sessionId: 'session-ocr-readback' } as any;
    const tab = {
      tabId: 'tab-ocr-readback',
      payload: {
        formData: {
          field_8: '2026-04-25',
        },
      },
      extractedValues: {},
      artifacts: {},
      flow: {
        fields: [{
          key: 'field_8',
          label: '信访日期',
          required: true,
        }],
      },
    } as any;

    const result = await executor.executeStep(
      session,
      tab,
      {
        type: 'input',
        fieldKey: 'field_8',
        selector: '.petition-date',
        description: '填写信访日期',
      },
      0,
      'snapshot-ocr-readback',
    );

    expect(engine.captureElementScreenshot).not.toHaveBeenCalled();
    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      readbackValue: '信访日期',
      readbackVerified: false,
      readbackSource: 'structured',
      readbackReason: 'structured business readback did not match the requested field value',
    }));
  });

  it('keeps readback failed when structured readback fails', async () => {
    const engine = {
      input: jest.fn().mockResolvedValue({
        state: 'filled',
        actualFieldSelector: '#field0008',
        actualFieldId: 'field0008',
        actualFieldName: 'field0008',
        actualFieldLabel: '信访日期',
      }),
      observeFieldState: jest.fn().mockResolvedValue(undefined),
      extract: jest.fn().mockRejectedValue(new Error('locator detached')),
      captureElementScreenshot: jest.fn().mockResolvedValue({
        imagePath: '/tmp/readback-field-failed.png',
      }),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'petition-date',
        role: 'input',
        selector: '.petition-date',
        fieldKey: 'field_8',
        label: '信访日期',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };
    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const session = { sessionId: 'session-ocr-mismatch' } as any;
    const tab = {
      tabId: 'tab-ocr-mismatch',
      payload: {
        formData: {
          field_8: '2026-04-25',
        },
      },
      extractedValues: {},
      artifacts: {},
      flow: {
        fields: [{
          key: 'field_8',
          label: '信访日期',
          required: true,
        }],
      },
    } as any;

    const result = await executor.executeStep(
      session,
      tab,
      {
        type: 'input',
        fieldKey: 'field_8',
        selector: '.petition-date',
        description: '填写信访日期',
      },
      0,
      'snapshot-ocr-mismatch',
    );

    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      readbackValue: '',
      readbackVerified: false,
      readbackSource: 'structured',
      readbackReason: expect.stringContaining('structured readback failed: locator detached'),
    }));
    expect(engine.captureElementScreenshot).not.toHaveBeenCalled();
  });

  it('prefers business page upload readback over transient tab upload records', async () => {
    const engine = {
      upload: jest.fn().mockResolvedValue({
        state: 'upload_attached',
        actualFieldSelector: '#field0030',
        actualFieldId: 'field0030',
        actualFieldName: 'field0030',
        actualFieldLabel: '材料附件',
        actualControlRole: 'upload',
        actualControlType: 'file',
        actualComponentType: 'input:file',
      }),
      observeFieldState: jest.fn().mockResolvedValue({
        kind: 'value',
        value: 'test-upload.pdf',
        values: ['test-upload.pdf'],
      }),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'upload-field',
        role: 'upload',
        selector: '.upload-field',
        fieldKey: 'field_30',
        label: '材料附件',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const result = await executor.executeStep(
      { sessionId: 'session-upload-readback' } as any,
      {
        tabId: 'tab-upload-readback',
        payload: {
          formData: {
            field_30: '/tmp/test-upload.pdf',
          },
        },
        uploads: [{
          fieldKey: 'field_30',
          filename: 'stale-local-name.pdf',
        }],
        extractedValues: {},
        artifacts: {},
        flow: {
          fields: [{
            key: 'field_30',
            label: '材料附件',
            required: true,
          }],
        },
      } as any,
      {
        type: 'upload',
        fieldKey: 'field_30',
        selector: '.upload-field',
        description: '上传材料附件',
        options: {
          __runtime: {
            interactionProtocol: 'file_attachment',
            readbackProtocol: 'structured_value',
          },
        },
      },
      0,
      'snapshot-upload-readback',
    );

    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      readbackValue: 'test-upload.pdf',
      readbackVerified: true,
      readbackObservedKind: 'value',
      readbackObservedValues: ['test-upload.pdf'],
      readbackReason: 'uploaded file list was confirmed from business page readback after the file input was accepted',
    }));
  });

  it('uses interactionDigest inputFiles as upload readback expectation when runtime payload is ambiguous', async () => {
    const engine = {
      upload: jest.fn().mockResolvedValue({
        state: 'upload_attached',
        actualFieldSelector: '.upload-field',
        actualFieldLabel: '材料附件',
      }),
      observeFieldState: jest.fn().mockResolvedValue({
        kind: 'value',
        values: ['材料附件.pdf'],
      }),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'upload-field',
        role: 'upload',
        selector: '.upload-field',
        fieldKey: 'field_31',
        label: '材料附件',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const result = await executor.executeStep(
      { sessionId: 'session-upload-digest-readback' } as any,
      {
        tabId: 'tab-upload-digest-readback',
        payload: {
          formData: {
            field_31: '/tmp/材料附件.pdf',
          },
        },
        extractedValues: {},
        uploads: [],
        artifacts: {},
        flow: {
          fields: [{
            key: 'field_31',
            label: '材料附件',
            required: true,
          }],
        },
      } as any,
      {
        type: 'upload',
        fieldKey: 'field_31',
        selector: '.upload-field',
        description: '上传材料附件',
        options: {
          __runtime: {
            interactionDigest: {
              kind: 'upload',
              inputFiles: ['材料附件.pdf'],
            },
          },
        },
      },
      0,
      'snapshot-upload-digest-readback',
    );

    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      readbackValue: '材料附件.pdf',
      readbackVerified: true,
    }));
  });

  it('passes an explicit timeout to navigation steps', async () => {
    const engine = {
      navigate: jest.fn().mockResolvedValue(undefined),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue(undefined),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const session = { sessionId: 'session-nav-timeout' } as any;
    const tab = {
      tabId: 'tab-nav-timeout',
      payload: {},
      extractedValues: {},
      artifacts: {},
      ticket: {
        jumpUrl: 'https://example.com/fallback',
      },
    } as any;

    await executor.executeStep(
      session,
      tab,
      {
        type: 'goto',
        value: 'https://example.com/form',
        timeoutMs: 12000,
      },
      0,
      'snapshot-nav',
    );

    expect(engine.navigate).toHaveBeenCalledWith(
      session,
      tab,
      'https://example.com/form',
      12000,
    );
  });

  it('interpolates selector templates and falls back to ad-hoc elements for extract', async () => {
    const engine = {
      extract: jest.fn().mockResolvedValue('IN_APPROVAL'),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue(undefined),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const session = { sessionId: 'session-1' } as any;
    const tab = {
      tabId: 'tab-1',
      payload: {
        submissionId: 'LV-001',
      },
      extractedValues: {},
      artifacts: {},
    } as any;

    const result = await executor.executeStep(
      session,
      tab,
      {
        type: 'extract',
        fieldKey: 'status',
        selector: 'xpath=//article[contains(., "{{submissionId}}")]//*[contains(@class, "status-chip")]',
        description: 'Read status',
      },
      0,
      'snapshot-1',
    );

    expect(engine.extract).toHaveBeenCalledWith(
      session,
      tab,
      expect.objectContaining({
        fieldKey: 'status',
        selector: 'xpath=//article[contains(., "LV-001")]//*[contains(@class, "status-chip")]',
      }),
    );
    expect(result.extractedValues).toEqual({
      status: 'IN_APPROVAL',
    });
  });

  it('prefers runtime formData over step sample values for input steps', async () => {
    const engine = {
      input: jest.fn().mockResolvedValue(undefined),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'amount-input',
        role: 'input',
        selector: '#amount',
        fieldKey: 'amount',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const session = { sessionId: 'session-1' } as any;
    const tab = {
      tabId: 'tab-1',
      payload: {
        formData: {
          amount: '888.00',
        },
      },
      extractedValues: {},
      artifacts: {},
    } as any;

    const result = await executor.executeStep(
      session,
      tab,
      {
        type: 'input',
        selector: '#amount',
        fieldKey: 'amount',
        value: '100.00',
        description: 'Fill amount',
      },
      1,
      'snapshot-2',
    );

    expect(engine.input).toHaveBeenCalledWith(
      session,
      tab,
      expect.objectContaining({
        ref: 'amount-input',
        fieldKey: 'amount',
      }),
      '888.00',
    );
    expect(result.stepResult).toMatchObject({
      type: 'input',
      fieldKey: 'amount',
      value: '888.00',
      status: 'executed',
    });
  });

  it('falls back to delegated auth payload for login credential steps', async () => {
    const engine = {
      input: jest.fn().mockResolvedValue(undefined),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'username-input',
        role: 'input',
        selector: '#username',
        fieldKey: 'username',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const session = { sessionId: 'session-1' } as any;
    const tab = {
      tabId: 'tab-1',
      payload: {
        auth: {
          username: 'delegated-user',
        },
      },
      extractedValues: {},
      artifacts: {},
    } as any;

    await executor.executeStep(
      session,
      tab,
      {
        type: 'input',
        selector: '#username',
        fieldKey: 'username',
        value: 'sample-user',
        description: 'Fill login username',
      },
      0,
      'snapshot-3',
    );

    expect(engine.input).toHaveBeenCalledWith(
      session,
      tab,
      expect.objectContaining({
        ref: 'username-input',
        fieldKey: 'username',
      }),
      'delegated-user',
    );
  });

  it('merges object results from evaluate steps into extracted values', async () => {
    const engine = {
      evaluate: jest.fn().mockResolvedValue({
        csrfToken: '',
        saveDraft: {
          action: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=saveDraft',
          fields: {
            _json_params: '{"colMainData":{"subject":"请假申请"}}',
          },
        },
      }),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue(undefined),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const session = { sessionId: 'session-1' } as any;
    const tab = {
      tabId: 'tab-1',
      url: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=newColl',
      title: '新建页面',
      action: 'submit',
      pageVersion: 2,
      history: ['https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=newColl'],
      ticket: {
        jumpUrl: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=newColl',
      },
      payload: {
        formData: {
          reason: '出差开会',
        },
      },
      extractedValues: {},
      artifacts: {},
    } as any;

    const result = await executor.executeStep(
      session,
      tab,
      {
        type: 'evaluate',
        script: 'return { ok: true };',
        description: '截获保存待发表单',
      },
      0,
      'snapshot-9',
    );

    expect(engine.evaluate).toHaveBeenCalledWith(
      session,
      tab,
      'return { ok: true };',
      expect.objectContaining({
        formData: {
          reason: '出差开会',
        },
        step: expect.objectContaining({
          type: 'evaluate',
          description: '截获保存待发表单',
        }),
      }),
    );
    expect(result.extractedValues).toEqual({
      csrfToken: '',
      saveDraft: {
        action: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=saveDraft',
        fields: {
          _json_params: '{"colMainData":{"subject":"请假申请"}}',
        },
      },
    });
    expect(tab.extractedValues).toEqual(result.extractedValues);
    expect(engine.stabilize).toHaveBeenLastCalledWith(session, tab, 1000);
    expect(result.stepResult).toMatchObject({
      type: 'evaluate',
      status: 'executed',
    });
  });

  it('honors explicit post-evaluate stabilization budget without reusing the full step timeout', async () => {
    const engine = {
      evaluate: jest.fn().mockResolvedValue({ ok: true }),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue(undefined),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );
    const session = { sessionId: 'session-eval-stabilize' } as any;
    const tab = {
      tabId: 'tab-eval-stabilize',
      payload: {},
      extractedValues: {},
      artifacts: {},
    } as any;

    await executor.executeStep(
      session,
      tab,
      {
        type: 'evaluate',
        script: 'return { ok: true };',
        timeoutMs: 45000,
        options: {
          postEvaluateStabilizeMs: 250,
        },
      } as any,
      0,
      'snapshot-eval-stabilize',
    );

    expect(engine.stabilize).toHaveBeenLastCalledWith(session, tab, 250);
  });

  it('keeps previously extracted attachment mappings when evaluate returns an empty attachmentFieldMap', async () => {
    const engine = {
      evaluate: jest.fn().mockResolvedValue({
        submitCapture: {
          action: 'https://oa.example.com/form/saveDraft',
          fields: {},
        },
        attachmentFieldMap: {},
      }),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue(undefined),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const tab = {
      tabId: 'tab-1',
      payload: {
        formData: {},
      },
      extractedValues: {
        attachmentFieldMap: {
          field_2: 'attachmentRealField',
        },
      },
      artifacts: {},
    } as any;

    const result = await executor.executeStep(
      { sessionId: 'session-1' } as any,
      tab,
      {
        type: 'evaluate',
        builtin: 'capture_form_submit',
      } as any,
      0,
      'snapshot-attach-1',
    );

    expect(result.extractedValues).toEqual(expect.objectContaining({
      attachmentFieldMap: {
        field_2: 'attachmentRealField',
      },
    }));
    expect(tab.extractedValues.attachmentFieldMap).toEqual({
      field_2: 'attachmentRealField',
    });
  });

  it('keeps previously confirmed filledFields evidence when evaluate returns false for the same field', async () => {
    const engine = {
      evaluate: jest.fn().mockResolvedValue({
        submitCapture: {
          action: 'https://oa.example.com/form/saveDraft',
          fields: {},
        },
        filledFields: {
          field_2: false,
          '附件材料': false,
        },
      }),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue(undefined),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const tab = {
      tabId: 'tab-1',
      payload: {
        formData: {},
      },
      extractedValues: {
        filledFields: {
          field_2: true,
          '附件材料': true,
        },
      },
      artifacts: {},
    } as any;

    const result = await executor.executeStep(
      { sessionId: 'session-1' } as any,
      tab,
      {
        type: 'evaluate',
        builtin: 'capture_form_submit',
      } as any,
      0,
      'snapshot-filled-1',
    );

    expect(result.extractedValues).toEqual(expect.objectContaining({
      filledFields: {
        field_2: true,
        '附件材料': true,
      },
    }));
    expect(tab.extractedValues.filledFields).toEqual({
      field_2: true,
      '附件材料': true,
    });
  });

  it('marks uploaded fields as filled so later URL validation can reuse the DOM binding evidence', async () => {
    const engine = {
      upload: jest.fn().mockResolvedValue(undefined),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'upload-field-2',
        role: 'upload',
        fieldKey: 'field_2',
        label: '附件材料',
        text: '附件材料',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const tab = {
      tabId: 'tab-1',
      payload: {
        formData: {},
        attachments: [
          {
            fieldKey: 'field_2',
            filename: 'attachment.pdf',
            content: Buffer.from('test attachment'),
          },
        ],
      },
      extractedValues: {},
      artifacts: {},
    } as any;

    await executor.executeStep(
      { sessionId: 'session-1' } as any,
      tab,
      {
        type: 'upload',
        fieldKey: 'field_2',
        target: {
          kind: 'upload',
          value: '附件材料',
          label: '附件材料',
        },
      } as any,
      0,
      'snapshot-upload-1',
    );

    expect(engine.upload).toHaveBeenCalled();
    expect(tab.extractedValues.filledFields).toEqual(expect.objectContaining({
      field_2: true,
      '附件材料': true,
    }));
  });

  it('skips optional upload steps when no actual file payload is provided', async () => {
    const engine = {
      upload: jest.fn().mockResolvedValue(undefined),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'upload-field-optional',
        role: 'upload',
        fieldKey: 'optional_file',
        label: '附件材料',
        text: '附件材料',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const tab = {
      tabId: 'tab-1',
      payload: {
        formData: {},
        attachments: [],
      },
      flow: {
        fields: [
          { key: 'optional_file', label: '附件材料', type: 'file', required: false },
        ],
      },
      extractedValues: {},
      artifacts: {},
    } as any;

    const result = await executor.executeStep(
      { sessionId: 'session-1' } as any,
      tab,
      {
        type: 'upload',
        fieldKey: 'optional_file',
        target: {
          kind: 'upload',
          value: '附件材料',
          label: '附件材料',
        },
        value: '附件材料',
      } as any,
      0,
      'snapshot-upload-optional',
    );

    expect(engine.upload).not.toHaveBeenCalled();
    expect(result.stepResult.status).toBe('skipped');
  });

  it('fails required upload steps clearly when no actual file payload is provided', async () => {
    const engine = {
      upload: jest.fn().mockResolvedValue(undefined),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'upload-field-required',
        role: 'upload',
        fieldKey: 'required_file',
        label: '必传附件',
        text: '必传附件',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const tab = {
      tabId: 'tab-1',
      payload: {
        formData: {},
        attachments: [],
      },
      flow: {
        fields: [
          { key: 'required_file', label: '必传附件', type: 'file', required: true },
        ],
      },
      extractedValues: {},
      artifacts: {},
    } as any;

    await expect(executor.executeStep(
      { sessionId: 'session-1' } as any,
      tab,
      {
        type: 'upload',
        fieldKey: 'required_file',
        target: {
          kind: 'upload',
          value: '必传附件',
          label: '必传附件',
        },
        value: '必传附件',
      } as any,
      0,
      'snapshot-upload-required',
    )).rejects.toThrow('缺少必传附件：必传附件');
    expect(engine.upload).not.toHaveBeenCalled();
  });

  it('skips optional input steps when runtime payload does not provide a field value', async () => {
    const engine = {
      input: jest.fn().mockResolvedValue(undefined),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'optional-input',
        role: 'input',
        selector: '#optional_reason',
        fieldKey: 'optional_reason',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const result = await executor.executeStep(
      { sessionId: 'session-optional-input' } as any,
      {
        tabId: 'tab-optional-input',
        payload: {
          formData: {},
        },
        flow: {
          fields: [
            { key: 'optional_reason', label: '补充说明', type: 'text', required: false },
          ],
        },
        extractedValues: {},
        artifacts: {},
      } as any,
      {
        type: 'input',
        selector: '#optional_reason',
        fieldKey: 'optional_reason',
        value: '初始化示例值',
        description: '填写补充说明',
      },
      0,
      'snapshot-optional-input',
    );

    expect(refCache.resolveElement).not.toHaveBeenCalled();
    expect(engine.input).not.toHaveBeenCalled();
    expect(result.stepResult.status).toBe('skipped');
  });

  it('fails required select steps when runtime payload does not provide a field value', async () => {
    const engine = {
      select: jest.fn().mockResolvedValue(undefined),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn(),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    await expect(executor.executeStep(
      { sessionId: 'session-required-select' } as any,
      {
        tabId: 'tab-required-select',
        payload: {
          formData: {},
        },
        flow: {
          fields: [
            { key: 'visit_source', label: '访件来源', type: 'select', required: true },
          ],
        },
        extractedValues: {},
        artifacts: {},
      } as any,
      {
        type: 'select',
        selector: '#visit_source',
        fieldKey: 'visit_source',
        value: '来电信访',
        description: '选择访件来源',
      },
      0,
      'snapshot-required-select',
    )).rejects.toThrow('缺少必填字段：访件来源');

    expect(refCache.resolveElement).not.toHaveBeenCalled();
    expect(engine.select).not.toHaveBeenCalled();
  });

  it('records generic field failure evidence when browser locator resolution fails', async () => {
    const engine = {
      input: jest.fn().mockRejectedValue(new Error('Unable to build locator for browser element adhoc-field_1')),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue(undefined),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );
    const tab = {
      tabId: 'tab-1',
      payload: {
        formData: {
          field_1: '示例值',
        },
      },
      extractedValues: {},
      artifacts: {},
    } as any;

    await expect(executor.executeStep(
      { sessionId: 'session-1' } as any,
      tab,
      {
        type: 'input',
        fieldKey: 'field_1',
        target: {
          kind: 'text',
          value: '字段一',
          label: '字段一',
        },
        description: '填写字段一',
      } as any,
      0,
      'snapshot-field-failure',
    )).rejects.toThrow('Unable to build locator');

    expect(tab.extractedValues.fieldFailures).toEqual({
      field_1: expect.objectContaining({
        fieldKey: 'field_1',
        stepType: 'input',
        effectiveAction: 'input',
        failureType: 'locator_missing',
        label: '字段一',
        elementRef: 'adhoc-field_1',
      }),
    });
  });

  it('resolves builtin evaluate plugins without embedding raw per-flow scripts', async () => {
    const engine = {
      evaluate: jest.fn().mockResolvedValue({
        submitCapture: {
          action: 'https://oa.example.com/form/saveDraft',
          headers: {
            'content-type': 'application/json',
          },
          rawBody: '{"ok":true}',
          fields: {
            _json_params: '{"ok":true}',
          },
        },
        submitRequestHeaders: {
          'content-type': 'application/json',
        },
        submitRawBody: '{"ok":true}',
      }),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue(undefined),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    await executor.executeStep(
      { sessionId: 'session-1' } as any,
      {
        tabId: 'tab-1',
        url: 'https://oa.example.com/form/new',
        title: '新建页面',
        action: 'submit',
        pageVersion: 1,
        history: ['https://oa.example.com/form/new'],
        ticket: { jumpUrl: 'https://oa.example.com/form/new' },
        payload: {
          formData: {
            reason: '出差',
          },
        },
        extractedValues: {},
        artifacts: {},
      } as any,
      {
        type: 'evaluate',
        builtin: 'capture_form_submit',
        options: {
          frame: {
            name: 'zwIframe',
          },
          trigger: {
            text: '保存待发',
          },
          capture: {
            actionPattern: 'saveDraft',
          },
        },
      },
      0,
      'snapshot-10',
    );

    expect(engine.evaluate).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('__uniflowSubmitCaptureStore'),
      expect.objectContaining({
        step: expect.objectContaining({
          builtin: 'capture_form_submit',
          options: expect.objectContaining({
            frame: {
              name: 'zwIframe',
            },
          }),
        }),
      }),
    );
  });

  it('passes prior field outcomes into capture_form_submit so the builtin can skip already satisfied fields', async () => {
    const engine = {
      evaluate: jest.fn().mockResolvedValue({
        submitCapture: {
          action: 'https://oa.example.com/form/saveDraft',
          method: 'post',
          fields: {},
        },
        filledFields: {
          field_2: true,
        },
      }),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue(undefined),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const tab = {
      tabId: 'tab-capture-skip',
      url: 'https://oa.example.com/form/new',
      title: '新建页面',
      action: 'submit',
      pageVersion: 1,
      history: ['https://oa.example.com/form/new'],
      ticket: { jumpUrl: 'https://oa.example.com/form/new' },
      payload: {
        formData: {
          field_1: '值1',
          field_2: '值2',
        },
      },
      extractedValues: {
        filledFields: {
          field_1: true,
          '字段一': true,
        },
        fieldOutcomes: {
          field_1: {
            state: 'filled',
            controlType: 'text',
          },
          field_2: {
            state: 'system_derived',
            controlType: 'picker',
          },
        },
      },
      artifacts: {},
    } as any;

    const result = await executor.executeStep(
      { sessionId: 'session-capture-skip' } as any,
      tab,
      {
        type: 'evaluate',
        builtin: 'capture_form_submit',
      } as any,
      0,
      'snapshot-capture-skip',
    );

    expect(engine.evaluate).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.stringContaining('isFieldAlreadySatisfied'),
      expect.objectContaining({
        extractedValues: expect.objectContaining({
          filledFields: expect.objectContaining({
            field_1: true,
            '字段一': true,
          }),
          fieldOutcomes: expect.objectContaining({
            field_1: expect.objectContaining({ state: 'filled' }),
            field_2: expect.objectContaining({ state: 'system_derived' }),
          }),
        }),
      }),
    );
    expect(result.extractedValues?.filledFields).toEqual(expect.objectContaining({
      field_1: true,
      '字段一': true,
      field_2: true,
    }));
  });

  it('records request-field aliases for resolved input outcomes', async () => {
    const engine = {
      input: jest.fn().mockResolvedValue({
        state: 'filled',
        fieldId: 'field0001',
        fieldName: 'field0001',
        fieldLabel: '申请时间',
        selector: '#field0001',
        fieldSelector: '#field0001',
      }),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'e1',
        role: 'input',
        selector: '#field0001',
        fieldKey: 'field0001',
        label: '申请时间',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );
    const tab = {
      tabId: 'tab-field-alias',
      payload: {
        formData: {
          field_2: '2026-04-20',
        },
      },
      extractedValues: {},
      artifacts: {},
    } as any;

    await executor.executeStep(
      { sessionId: 'session-field-alias' } as any,
      tab,
      {
        type: 'input',
        fieldKey: 'field_2',
        target: {
          kind: 'text',
          value: '开始日期',
          label: '开始日期',
        },
      } as any,
      0,
      'snapshot-field-alias',
    );

    expect(tab.extractedValues.filledFields).toEqual(expect.objectContaining({
      field_2: true,
      '开始日期': true,
      field0001: true,
      '申请时间': true,
      '#field0001': true,
    }));
    expect(tab.extractedValues.fieldOutcomes).toEqual(expect.objectContaining({
      field_2: expect.objectContaining({
        state: 'filled',
        requestFieldKey: 'field_2',
        actualFieldKey: 'field0001',
      }),
      '开始日期': expect.objectContaining({
        requestFieldLabel: '开始日期',
      }),
      field0001: expect.objectContaining({
        actualFieldLabel: '申请时间',
      }),
    }));
  });

  it('adapts select steps to click when the repaired element is a checkbox-like option', async () => {
    const engine = {
      click: jest.fn().mockResolvedValue(undefined),
      select: jest.fn().mockResolvedValue(undefined),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'choice-option-a',
        role: 'radio',
        selector: '#choice-option-a',
        fieldKey: 'choice_type',
        label: '选项甲',
        text: '选项甲',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    await executor.executeStep(
      { sessionId: 'session-1' } as any,
      {
        tabId: 'tab-1',
        payload: {
          formData: {
            choice_type: '选项甲',
          },
        },
        extractedValues: {},
        artifacts: {},
      } as any,
      {
        type: 'select',
        fieldKey: 'choice_type',
        description: '勾选选项组',
        options: {
          __runtime: {
            repairedElementRole: 'radio',
          },
        },
      },
      0,
      'snapshot-select-repair',
    );

    expect(engine.click).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        ref: 'choice-option-a',
        role: 'radio',
        selector: '#choice-option-a',
      }),
      undefined,
    );
    expect(engine.select).not.toHaveBeenCalled();
  });

  it('keeps select semantics for checkbox-like elements when the value is multi-choice', async () => {
    const engine = {
      click: jest.fn().mockResolvedValue(undefined),
      select: jest.fn().mockResolvedValue(undefined),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'seal-group',
        role: 'checkbox',
        selector: '#seal-group',
        fieldKey: 'select_type',
        label: '选项组',
        text: '选项组',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    await executor.executeStep(
      { sessionId: 'session-1' } as any,
      {
        tabId: 'tab-1',
        payload: {
          formData: {
            select_type: ['选项甲', '选项乙'],
          },
        },
        extractedValues: {},
        artifacts: {},
      } as any,
      {
        type: 'select',
        fieldKey: 'select_type',
        description: '勾选选项组',
        options: {
          __runtime: {
            repairedElementRole: 'checkbox',
          },
        },
      },
      0,
      'snapshot-select-repair-multi',
    );

    expect(engine.select).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        ref: 'seal-group',
        role: 'checkbox',
        selector: '#seal-group',
      }),
      ['选项甲', '选项乙'],
    );
    expect(engine.click).not.toHaveBeenCalled();
  });

  it('verifies multi-choice readback when requested choices are provided as a delimited string', async () => {
    const engine = {
      select: jest.fn().mockResolvedValue({
        state: 'choice_selected',
        actualFieldSelector: '#seal-type',
        actualFieldLabel: '用印类型',
      }),
      observeFieldState: jest.fn().mockResolvedValue({
        kind: 'choice',
        value: '党委公章, 学校公章',
        values: ['党委公章', '学校公章'],
        selectedTexts: ['党委公章', '学校公章'],
        selectedValues: ['党委公章', '学校公章'],
      }),
      extract: jest.fn().mockResolvedValue('党委公章, 学校公章'),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'seal-type',
        role: 'checkbox',
        selector: '#seal-type',
        fieldKey: 'field_3',
        label: '用印类型',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const result = await executor.executeStep(
      { sessionId: 'session-choice-multi-string' } as any,
      {
        tabId: 'tab-choice-multi-string',
        payload: {
          formData: {
            field_3: '党委公章、学校公章',
          },
        },
        extractedValues: {},
        artifacts: {},
        flow: {
          fields: [{
            key: 'field_3',
            label: '用印类型',
            required: true,
          }],
        },
      } as any,
      {
        type: 'select',
        fieldKey: 'field_3',
        selector: '#seal-type',
        description: '勾选用印类型',
        options: {
          __runtime: {
            interactionProtocol: 'choice_group',
            readbackProtocol: 'structured_choice',
          },
        },
      },
      0,
      'snapshot-choice-multi-string',
    );

    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      readbackVerified: true,
      readbackObservedKind: 'choice',
      readbackObservedValues: expect.arrayContaining(['党委公章', '学校公章']),
    }));
  });

  it('uses interactionDigest requestedChoices as choice readback expectation when submitted value is compacted', async () => {
    const engine = {
      select: jest.fn().mockResolvedValue({
        state: 'choice_selected',
        actualFieldSelector: '#field-choice',
        actualFieldLabel: '用印类型',
      }),
      observeFieldState: jest.fn().mockResolvedValue({
        kind: 'choice',
        value: '党委公章,学校公章',
        values: ['党委公章', '学校公章'],
        selectedTexts: ['党委公章', '学校公章'],
      }),
      extract: jest.fn().mockResolvedValue('党委公章,学校公章'),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'field-choice',
        role: 'checkbox',
        selector: '#field-choice',
        fieldKey: 'seal_type',
        label: '用印类型',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const result = await executor.executeStep(
      { sessionId: 'session-choice-digest-readback' } as any,
      {
        tabId: 'tab-choice-digest-readback',
        payload: {
          formData: {
            seal_type: '1,2',
          },
        },
        extractedValues: {},
        artifacts: {},
        flow: {
          fields: [{
            key: 'seal_type',
            label: '用印类型',
            required: true,
          }],
        },
      } as any,
      {
        type: 'select',
        fieldKey: 'seal_type',
        selector: '#field-choice',
        description: '勾选用印类型',
        options: {
          __runtime: {
            interactionProtocol: 'choice_group',
            readbackProtocol: 'structured_choice',
            interactionDigest: {
              kind: 'choice_group',
              requestedChoices: ['党委公章', '学校公章'],
            },
          },
        },
      },
      0,
      'snapshot-choice-digest-readback',
    );

    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      readbackVerified: true,
      readbackObservedValues: expect.arrayContaining(['党委公章', '学校公章']),
    }));
  });

  it('falls back to repaired element-role hints when ref cache is unavailable', async () => {
    const engine = {
      click: jest.fn().mockResolvedValue(undefined),
      select: jest.fn().mockResolvedValue(undefined),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue(undefined),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    await executor.executeStep(
      { sessionId: 'session-1' } as any,
      {
        tabId: 'tab-1',
        payload: {
          formData: {
            choice_type: '选项甲',
          },
        },
        extractedValues: {},
        artifacts: {},
      } as any,
      {
        type: 'select',
        fieldKey: 'choice_type',
        selector: '#choice-option-a',
        description: '勾选选项组',
        options: {
          __runtime: {
            repairedElementRole: 'radio',
          },
        },
      },
      0,
      'snapshot-select-repair-fallback',
    );

    expect(engine.click).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        role: 'radio',
        selector: '#choice-option-a',
        fieldKey: 'choice_type',
      }),
      undefined,
    );
    expect(engine.select).not.toHaveBeenCalled();
  });

  it('preserves frame-scope runtime hints when building ad-hoc fallback elements', async () => {
    const engine = {
      click: jest.fn().mockResolvedValue(undefined),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue(undefined),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    await executor.executeStep(
      { sessionId: 'session-iframe' } as any,
      {
        tabId: 'tab-iframe',
        payload: {
          formData: {},
        },
        extractedValues: {},
        artifacts: {},
      } as any,
      {
        type: 'click',
        selector: '.send-button',
        description: '点击发送',
        options: {
          __runtime: {
            preferredRegionId: 'frame-1',
            preferredFrameUrl: 'https://example.com/frame/send',
            repairedElementRole: 'button',
          },
        },
      },
      0,
      'snapshot-iframe-fallback',
    );

    expect(engine.click).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        role: 'button',
        selector: '.send-button',
        regionId: 'frame-1',
        targetHints: expect.arrayContaining([
          expect.objectContaining({
            kind: 'url',
            value: 'https://example.com/frame/send',
            label: 'scope:frame',
          }),
        ]),
      }),
      undefined,
    );
  });

  it('adds field semantic hints to ad-hoc input targets when ref cache is unavailable', async () => {
    const engine = {
      input: jest.fn().mockResolvedValue({
        state: 'filled',
        fieldSelector: '#field0005',
      }),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue(undefined),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    await executor.executeStep(
      { sessionId: 'session-semantic-hints' } as any,
      {
        tabId: 'tab-semantic-hints',
        payload: {
          formData: {
            field_2: '2026-04-20',
          },
        },
        flow: {
          fields: [
            {
              key: 'field_2',
              label: '开始日期',
              description: '请假开始日期',
            },
          ],
        },
        extractedValues: {},
        artifacts: {},
      } as any,
      {
        type: 'input',
        fieldKey: 'field_2',
        target: {
          kind: 'text',
          label: '开始日期',
          value: '开始日期',
        },
        description: '输入 开始日期',
        options: {
          __runtime: {
            locatorHintTexts: ['field0005', 'leave_start_date'],
          },
        },
      },
      0,
      'snapshot-semantic-hints',
    );

    expect(engine.input).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        fieldKey: 'field_2',
        label: '开始日期',
        targetHints: expect.arrayContaining([
          expect.objectContaining({
            kind: 'text',
            value: '开始日期',
            label: '开始日期',
          }),
          expect.objectContaining({
            kind: 'text',
            value: '请假开始日期',
            label: '请假开始日期',
            description: 'semantic_field_hint',
          }),
          expect.objectContaining({
            kind: 'text',
            value: 'field0005',
            label: 'field0005',
            description: 'runtime_locator_hint',
          }),
          expect.objectContaining({
            kind: 'text',
            value: 'leave_start_date',
            label: 'leave_start_date',
            description: 'runtime_locator_hint',
          }),
        ]),
      }),
      '2026-04-20',
    );
  });

  it('requires every requested delimited choice value to appear in readback', async () => {
    const engine = {
      select: jest.fn().mockResolvedValue({
        state: 'choice_selected',
        actualControlRole: 'checkbox',
        actualFieldSelector: '#choice-group',
        actualFieldLabel: '多选字段',
      }),
      observeFieldState: jest.fn().mockResolvedValue({
        kind: 'choice',
        value: '选项A',
        values: ['选项A'],
        selectedTexts: ['选项A'],
      }),
      extract: jest.fn().mockResolvedValue('选项A'),
      stabilize: jest.fn().mockResolvedValue(undefined),
    };
    const refCache = {
      resolveElement: jest.fn().mockReturnValue({
        ref: 'choice-group',
        role: 'checkbox',
        selector: '#choice-group',
        fieldKey: 'field_choice',
        label: '多选字段',
      }),
    };
    const securityPolicy = {
      assertStepAllowed: jest.fn(),
      sanitizeUrl: jest.fn((value: string) => value),
    };

    const executor = new BrowserActionExecutor(
      engine as any,
      refCache as any,
      securityPolicy as any,
    );

    const result = await executor.executeStep(
      { sessionId: 'session-choice-all-values' } as any,
      {
        tabId: 'tab-choice-all-values',
        payload: {
          formData: {
            field_choice: '选项A、选项B',
          },
        },
        extractedValues: {},
        artifacts: {},
        flow: {
          fields: [{
            key: 'field_choice',
            label: '多选字段',
            type: 'checkbox',
          }],
        },
      } as any,
      {
        type: 'select',
        fieldKey: 'field_choice',
        selector: '#choice-group',
        description: '选择多选字段',
        options: {
          __runtime: {
            interactionProtocol: 'choice_group',
            readbackProtocol: 'structured_choice',
          },
        },
      },
      0,
      'snapshot-choice-all-values',
    );

    expect(result.stepResult.fieldOutcome).toEqual(expect.objectContaining({
      readbackValue: '选项A',
      readbackVerified: false,
    }));
  });
});
