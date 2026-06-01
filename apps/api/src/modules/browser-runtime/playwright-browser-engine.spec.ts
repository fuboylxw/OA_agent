import { PlaywrightBrowserEngineAdapter } from './playwright-browser-engine';

describe('PlaywrightBrowserEngineAdapter', () => {
  afterEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
  });

  it('prefers text locators for ad-hoc text click targets', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const labelLocator = {
      click: jest.fn().mockResolvedValue(undefined),
    };
    const textLocator = {
      click: jest.fn().mockResolvedValue(undefined),
    };
    const page = {
      getByLabel: jest.fn(() => ({
        first: () => labelLocator,
      })),
      getByText: jest.fn(() => ({
        first: () => textLocator,
      })),
    };

    (engine as any).sessions.set('session-1', {
      browser: {},
      context: {},
      page,
    });

    await engine.click(
      { sessionId: 'session-1' } as any,
      { artifacts: {} } as any,
      {
        ref: 'adhoc-click',
        role: 'button',
        label: '点击 请假申请',
        text: '请假申请',
        targetHints: [{ kind: 'text', value: '请假申请' }],
      } as any,
      { kind: 'text', value: '请假申请' } as any,
    );

    expect(page.getByText).toHaveBeenCalledWith('请假申请', { exact: false });
    expect(textLocator.click).toHaveBeenCalled();
    expect(page.getByLabel).not.toHaveBeenCalled();
  });

  it('restores storageState and skips duplicate bootstrap cookies', async () => {
    const addCookies = jest.fn().mockResolvedValue(undefined);
    const newContext = jest.fn().mockResolvedValue({
      addCookies,
      newPage: jest.fn().mockResolvedValue({}),
    });

    jest.doMock('playwright', () => ({
      chromium: {
        launch: jest.fn().mockResolvedValue({
          newContext,
          close: jest.fn().mockResolvedValue(undefined),
        }),
      },
    }), { virtual: true });

    const { PlaywrightBrowserEngineAdapter: Adapter } = require('./playwright-browser-engine');
    const engine = new Adapter();

    await (engine as any).ensureSession({
      sessionId: 'session-storage',
      headless: true,
      storageState: JSON.stringify({
        cookies: [{
          name: 'XPU-SESSION',
          value: 'from-storage',
          url: 'https://sz.xpu.edu.cn',
        }],
        origins: [],
      }),
      cookieHeader: 'XPU-SESSION=from-header',
      cookieOrigin: 'https://sz.xpu.edu.cn',
    });

    expect(newContext).toHaveBeenCalledWith({
      storageState: {
        cookies: [{
          name: 'XPU-SESSION',
          value: 'from-storage',
          url: 'https://sz.xpu.edu.cn',
        }],
        origins: [],
      },
    });
    expect(addCookies).not.toHaveBeenCalled();
  });

  it('adds bootstrap cookies when no storageState is available', async () => {
    const addCookies = jest.fn().mockResolvedValue(undefined);
    const newContext = jest.fn().mockResolvedValue({
      addCookies,
      newPage: jest.fn().mockResolvedValue({}),
    });

    jest.doMock('playwright', () => ({
      chromium: {
        launch: jest.fn().mockResolvedValue({
          newContext,
          close: jest.fn().mockResolvedValue(undefined),
        }),
      },
    }), { virtual: true });

    const { PlaywrightBrowserEngineAdapter: Adapter } = require('./playwright-browser-engine');
    const engine = new Adapter();

    await (engine as any).ensureSession({
      sessionId: 'session-cookie',
      headless: true,
      cookieHeader: 'XPU-SESSION=header-value; route=portal',
      cookieOrigin: 'https://sz.xpu.edu.cn',
    });

    expect(addCookies).toHaveBeenCalledWith([
      {
        name: 'XPU-SESSION',
        value: 'header-value',
        path: '/',
        url: 'https://sz.xpu.edu.cn',
      },
      {
        name: 'route',
        value: 'portal',
        path: '/',
        url: 'https://sz.xpu.edu.cn',
      },
    ]);
  });

  it('prefers field-key locators over inferred labels for form inputs', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const fill = jest.fn().mockResolvedValue(undefined);
    const fieldKeyLocator = {
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'input',
        type: 'text',
        value: '',
      }),
      fill,
    };
    const page = {
      locator: jest.fn(() => ({
        first: () => fieldKeyLocator,
      })),
      getByLabel: jest.fn(() => ({
        first: () => ({
          evaluate: jest.fn().mockResolvedValue({
            tagName: 'input',
            type: 'text',
            value: '',
          }),
          fill: jest.fn(),
        }),
      })),
    };

    (engine as any).sessions.set('session-2', {
      browser: {},
      context: {},
      page,
    });

    await engine.input(
      { sessionId: 'session-2' } as any,
      { formValues: {} } as any,
      {
        ref: 'captured-input',
        role: 'input',
        fieldKey: 'field_1',
        label: '寮€濮嬫棩鏈?',
      } as any,
      '2026-04-09',
    );

    expect(page.locator).toHaveBeenCalledWith('[name=\"field_1\"]:visible, [id=\"field_1\"]:visible');
    expect(fill).toHaveBeenCalledWith('2026-04-09');
    expect(page.getByLabel).not.toHaveBeenCalled();
  });

  it('records actual DOM identity for resolved input controls instead of reusing semantic field keys as DOM ids', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const locator = {
      fill: jest.fn().mockResolvedValue(undefined),
    };
    jest.spyOn(engine as any, 'resolveLocatorForInput').mockResolvedValue(locator);
    jest.spyOn(engine as any, 'describeLocatorControl').mockResolvedValue({
      tagName: 'input',
      role: 'textbox',
      type: 'text',
      className: '',
      ariaChecked: '',
      ariaHaspopup: '',
      contenteditable: '',
      disabled: false,
      readonly: false,
      visible: true,
    });
    jest.spyOn(engine as any, 'readLocatorValue').mockResolvedValue('');
    jest.spyOn(engine as any, 'normalizeInputValue').mockResolvedValue('2026-04-09');
    jest.spyOn(engine as any, 'readLocatorFieldMetadata').mockResolvedValue({
      actualFieldKey: 'field0001',
      actualFieldId: 'field0001_id',
      actualFieldName: 'field0001',
      actualFieldSelector: '#field0001_id',
      actualControlRole: 'textbox',
      actualControlType: 'input:text',
      actualComponentType: 'input:text',
    });

    const tab = {
      formValues: {},
      extractedValues: {},
    } as any;

    const outcome = await engine.input(
      { sessionId: 'session-dom-metadata' } as any,
      tab,
      {
        ref: 'captured-input',
        role: 'input',
        fieldKey: 'start_date',
        label: '开始日期',
        selector: 'div.cap-field > input:nth-of-type(1)',
      } as any,
      '2026-04-09',
    );

    expect(outcome).toEqual(expect.objectContaining({
      actualFieldKey: 'field0001',
      actualFieldId: 'field0001_id',
      actualFieldName: 'field0001',
      actualFieldSelector: '#field0001_id',
      requestFieldKey: 'start_date',
      requestFieldSelector: 'div.cap-field > input:nth-of-type(1)',
    }));
    expect((tab.extractedValues as any).fieldOutcomes.start_date).toEqual(expect.objectContaining({
      actualFieldId: 'field0001_id',
      actualFieldName: 'field0001',
      actualFieldSelector: '#field0001_id',
      requestFieldKey: 'start_date',
    }));
  });

  it('reads selected option text from custom selectable containers', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const locator = {
      evaluate: jest.fn(async (fn: any) => fn({
        tagName: 'SECTION',
        textContent: '访件来源',
        querySelectorAll: (selector: string) => selector.includes('[aria-selected="true"]')
          ? [{
              textContent: '来电信访',
              getAttribute: (name: string) => name === 'aria-label' ? '' : '',
              value: '',
            }]
          : [],
      })),
    };

    jest.spyOn(engine as any, 'resolveLocator').mockResolvedValue(locator);

    const value = await engine.extract(
      { sessionId: 'session-custom-select-readback' } as any,
      { extractedValues: {} } as any,
      {
        ref: 'custom-select',
        role: 'select',
        fieldKey: 'field_12',
        label: '访件来源',
        selector: '.cap4-select',
      } as any,
    );

    expect(value).toBe('来电信访');
  });

  it('anchors text targets to nearby editable controls for input steps', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const inferredLocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'input',
        type: 'text',
        value: '',
      }),
      fill: jest.fn().mockResolvedValue(undefined),
    };
    const textLocator = {
      count: jest.fn().mockResolvedValue(1),
      fill: jest.fn().mockRejectedValue(new Error('should not fill static text')),
    };
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === '#real-input' ? inferredLocator : textLocator,
      })),
      getByText: jest.fn(() => ({
        first: () => textLocator,
      })),
      getByLabel: jest.fn(() => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(0),
        }),
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (arg?.currentIntent === 'editable') {
          return Promise.resolve('#real-input');
        }
        return Promise.resolve(null);
      }),
    };

    (engine as any).sessions.set('session-text-input', {
      browser: {},
      context: {},
      page,
    });

    await engine.input(
      { sessionId: 'session-text-input' } as any,
      { formValues: {} } as any,
      {
        ref: 'reason-label',
        role: 'input',
        text: '请假事由',
        targetHints: [{ kind: 'text', value: '请假事由' }],
      } as any,
      '外出开会',
    );

    expect(page.evaluate).toHaveBeenCalled();
    expect(inferredLocator.fill).toHaveBeenCalledWith('外出开会');
    expect(textLocator.fill).not.toHaveBeenCalled();
  });

  it('passes semantic target hints into inferred editable control lookup', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const inferredLocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn()
        .mockResolvedValueOnce({
          tagName: 'input',
          role: 'textbox',
          type: 'text',
          className: '',
          ariaChecked: '',
          ariaHaspopup: '',
          contenteditable: '',
          disabled: false,
          readonly: false,
          visible: true,
        })
        .mockResolvedValueOnce('')
        .mockResolvedValueOnce({
          actualFieldKey: 'field0005',
          actualFieldLabel: '请假开始时间',
          actualFieldId: 'field0005',
          actualFieldName: 'field0005',
          actualFieldSelector: '#field0005',
          actualControlRole: 'textbox',
          actualControlType: 'input:text',
          actualComponentType: 'input:text',
        }),
      fill: jest.fn().mockResolvedValue(undefined),
    };
    const emptyLocator = {
      count: jest.fn().mockResolvedValue(0),
      fill: jest.fn(),
    };
    const page = {
      locator: jest.fn(() => ({
        first: () => emptyLocator,
      })),
      getByText: jest.fn(() => ({
        first: () => emptyLocator,
      })),
      getByLabel: jest.fn(() => ({
        first: () => emptyLocator,
      })),
    };

    (engine as any).sessions.set('session-semantic-input', {
      browser: {},
      context: {},
      page,
    });

    const findInferredControlLocator = jest
      .spyOn(engine as any, 'findInferredControlLocator')
      .mockResolvedValue(inferredLocator);
    jest.spyOn(engine as any, 'normalizeInputValue').mockResolvedValue('2026-04-20');

    await engine.input(
      { sessionId: 'session-semantic-input' } as any,
      { formValues: {}, extractedValues: {} } as any,
      {
        ref: 'adhoc-field-2',
        role: 'input',
        fieldKey: 'field_2',
        label: '开始日期',
        text: '开始日期',
        targetHints: [
          { kind: 'text', value: '开始日期', label: '开始日期' },
          { kind: 'text', value: '请假开始日期', label: '请假开始日期', description: 'semantic_field_hint' },
        ],
      } as any,
      '2026-04-20',
    );

    expect(findInferredControlLocator).toHaveBeenCalledWith(
      expect.any(Array),
      'editable',
      expect.arrayContaining(['field_2', '开始日期', '请假开始日期', 'semantic_field_hint']),
    );
    expect(inferredLocator.fill).toHaveBeenCalledWith('2026-04-20');
  });

  it('records an observed non-editable business control instead of failing ad-hoc input locator resolution', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const observedControl = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn()
        .mockResolvedValueOnce({
          tagName: 'section',
          role: '',
          type: '',
          className: 'business-people-picker field-content-wrapper',
          ariaChecked: '',
          ariaHaspopup: '',
          contenteditable: '',
          disabled: false,
          readonly: true,
          visible: true,
          componentType: 'people_picker',
        })
        .mockResolvedValueOnce('System User'),
      fill: jest.fn().mockRejectedValue(new Error('should not fill non-editable business controls')),
    };
    const emptyLocator = {
      count: jest.fn().mockResolvedValue(0),
    };
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === '#business-picker' ? observedControl : emptyLocator,
      })),
      getByText: jest.fn(() => ({
        first: () => emptyLocator,
      })),
      getByLabel: jest.fn(() => ({
        first: () => emptyLocator,
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (arg?.executionInput?.hints) {
          return Promise.resolve('#business-picker');
        }
        if (arg?.currentIntent === 'editable') {
          return Promise.resolve(null);
        }
        if (Array.isArray(arg?.hints)) {
          return Promise.resolve('#business-picker');
        }
        return Promise.resolve(null);
      }),
    };
    const tab = {
      formValues: {},
      extractedValues: {},
    };

    (engine as any).sessions.set('session-observed-business-control', {
      browser: {},
      context: {},
      page,
    });

    const outcome = await engine.input(
      { sessionId: 'session-observed-business-control' } as any,
      tab as any,
      {
        ref: 'adhoc-field',
        role: 'input',
        fieldKey: 'field_1',
        text: '申请人',
        targetHints: [{ kind: 'text', value: '申请人' }],
      } as any,
      '张三',
    );

    expect(outcome.state).toBe('system_derived');
    expect(observedControl.fill).not.toHaveBeenCalled();
    expect((tab.extractedValues as any).fieldOutcomes.field_1.state).toBe('system_derived');
  });

  it('falls back to an observed selectable business control when ad-hoc select locator resolution fails', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const observedToggle = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn()
        .mockResolvedValueOnce({
          tagName: 'div',
          role: 'radio',
          type: '',
          className: 'field-content-wrapper radio-group',
          ariaChecked: '',
          ariaHaspopup: '',
          contenteditable: '',
          disabled: false,
          readonly: false,
          visible: true,
          componentType: 'radio_group',
        })
        .mockResolvedValueOnce({
          signature: 'before',
          confident: false,
          enabled: false,
        })
        .mockResolvedValueOnce({
          signature: 'after',
          confident: true,
          enabled: false,
        }),
    };
    const emptyLocator = {
      count: jest.fn().mockResolvedValue(0),
      first: jest.fn().mockReturnThis(),
      nth: jest.fn().mockReturnThis(),
      locator: jest.fn().mockReturnThis(),
      evaluate: jest.fn().mockResolvedValue(''),
    };
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === '#business-toggle' ? observedToggle : emptyLocator,
      })),
      getByText: jest.fn(() => ({
        first: () => emptyLocator,
      })),
      getByLabel: jest.fn(() => ({
        first: () => emptyLocator,
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (arg?.executionInput?.hints) {
          return Promise.resolve('#business-toggle');
        }
        if (arg?.currentIntent === 'toggle') {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      }),
    };

    (engine as any).sessions.set('session-observed-select-control', {
      browser: {},
      context: {},
      page,
    });

    const tab = {
      formValues: {},
      extractedValues: {},
    } as any;

    const outcome = await engine.select(
      { sessionId: 'session-observed-select-control' } as any,
      tab,
      {
        ref: 'adhoc-field-6',
        role: 'radio',
        fieldKey: 'field_6',
        text: '是否匿名',
        targetHints: [{ kind: 'text', value: '是否匿名' }],
      } as any,
      '否',
    );

    expect(page.locator).toHaveBeenCalledWith('#business-toggle');
    expect(outcome.state).toBe('choice_selected');
    expect((tab.extractedValues as any).fieldOutcomes.field_6.state).toBe('choice_selected');
  });

  it('rejects hidden or readonly inferred controls for editable intents', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const hiddenDescriptorLocator = {
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'input',
        type: 'text',
        className: '',
        ariaChecked: '',
        ariaHaspopup: '',
        contenteditable: '',
        disabled: false,
        readonly: true,
        visible: false,
      }),
    };

    await expect((engine as any).locatorSupportsIntent(hiddenDescriptorLocator, 'editable')).resolves.toBe(false);
  });

  it('collects all selected labels from multi-choice checkbox groups during readback', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const locator = {
      evaluate: jest.fn().mockResolvedValue({
        kind: 'choice',
        value: '党委公章, 学校公章',
        values: ['党委公章', '学校公章'],
        checked: undefined,
        ariaChecked: null,
        selectedTexts: ['党委公章', '学校公章'],
        selectedValues: ['党委公章', '学校公章'],
        hiddenValues: [],
      }),
    };

    jest.spyOn(engine as any, 'resolveLocatorForReadback').mockResolvedValue(locator);

    const observed = await engine.observeFieldState(
      { sessionId: 'session-multi-choice-readback' } as any,
      {} as any,
      {
        ref: 'seal-type',
        role: 'checkbox',
        fieldKey: 'field_3',
        label: '用印类型',
        selector: '#seal-type',
      } as any,
    );

    expect(observed).toEqual(expect.objectContaining({
      kind: 'choice',
      value: '党委公章, 学校公章',
      values: expect.arrayContaining(['党委公章', '学校公章']),
      selectedTexts: expect.arrayContaining(['党委公章', '学校公章']),
      selectedValues: expect.arrayContaining(['党委公章', '学校公章']),
    }));
  });

  it('retries multi-choice selection paths until the requested choice is truly read back', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const resolvedLocator = {
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'section',
        role: 'checkbox',
        type: '',
        className: 'cap4-checkbox is-after',
        ariaChecked: '',
        ariaHaspopup: '',
        contenteditable: '',
        disabled: false,
        readonly: false,
        visible: true,
        componentType: 'checkbox-group',
      }),
    } as any;
    const clickVisible = jest.fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true);
    const observeFieldState = jest.spyOn(engine as any, 'observeFieldState')
      .mockResolvedValueOnce({
        kind: 'choice',
        value: '党委公章',
        values: ['党委公章'],
        selectedTexts: ['党委公章'],
        selectedValues: ['党委公章'],
      })
      .mockResolvedValueOnce({
        kind: 'choice',
        value: '党委公章, 学校公章',
        values: ['党委公章', '学校公章'],
        selectedTexts: ['党委公章', '学校公章'],
        selectedValues: ['党委公章', '学校公章'],
      })
      .mockResolvedValueOnce({
        kind: 'choice',
        value: '党委公章, 学校公章',
        values: ['党委公章', '学校公章'],
        selectedTexts: ['党委公章', '学校公章'],
        selectedValues: ['党委公章', '学校公章'],
      });

    jest.spyOn(engine as any, 'findSelectableActivationLocator').mockResolvedValue(null);
    jest.spyOn(engine as any, 'clickLocatorWithFallback').mockResolvedValue(undefined);
    jest.spyOn(engine as any, 'waitForChoiceCandidates').mockResolvedValue(undefined);
    jest.spyOn(engine as any, 'tryClickPopupChoiceOptions').mockResolvedValue(false);
    jest.spyOn(engine as any, 'trySelectChoiceOptionsWithinResolvedContainer').mockResolvedValue(false);
    jest.spyOn(engine as any, 'findNativeSelectDescendant').mockResolvedValue(null);
    jest.spyOn(engine as any, 'tryClickVisibleChoiceOptions').mockImplementation(clickVisible);
    jest.spyOn(engine as any, 'trySelectChoiceOptionsNearAnchor').mockResolvedValue(false);
    jest.spyOn(engine as any, 'trySelectChoiceOptionsByValue').mockResolvedValue(false);

    const result = await (engine as any).selectChoiceByClickFallback(
      { sessionId: 'session-multi-choice-verify' },
      {
        ref: 'seal-type',
        role: 'checkbox',
        fieldKey: 'field_3',
        label: '用印类型',
      },
      resolvedLocator,
      ['党委公章', '学校公章'],
    );

    expect(result).toBe(true);
    expect(clickVisible).toHaveBeenCalledTimes(2);
    expect(observeFieldState).toHaveBeenCalledTimes(3);
  });

  it('rejects multi-choice selection when per-choice attempts pass but final group readback is incomplete', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const resolvedLocator = {
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'section',
        role: 'checkbox',
        type: '',
        className: 'cap4-checkbox is-after',
        ariaChecked: '',
        ariaHaspopup: '',
        contenteditable: '',
        disabled: false,
        readonly: false,
        visible: true,
        componentType: 'checkbox-group',
      }),
    } as any;
    const tab = {
      artifacts: {},
    } as any;
    const session = {
      sessionId: 'session-multi-choice-incomplete-group',
      activeTabId: 'tab-1',
      tabs: new Map([['tab-1', tab]]),
    } as any;
    const observeFieldState = jest.spyOn(engine as any, 'observeFieldState')
      .mockResolvedValueOnce({
        kind: 'choice',
        value: '党委公章',
        values: ['党委公章'],
        selectedTexts: ['党委公章'],
        selectedValues: ['党委公章'],
      })
      .mockResolvedValueOnce({
        kind: 'choice',
        value: '学校公章',
        values: ['学校公章'],
        selectedTexts: ['学校公章'],
        selectedValues: ['学校公章'],
      })
      .mockResolvedValueOnce({
        kind: 'choice',
        value: '学校公章',
        values: ['学校公章'],
        selectedTexts: ['学校公章'],
        selectedValues: ['学校公章'],
      });

    jest.spyOn(engine as any, 'findSelectableActivationLocator').mockResolvedValue(null);
    jest.spyOn(engine as any, 'clickLocatorWithFallback').mockResolvedValue(undefined);
    jest.spyOn(engine as any, 'waitForChoiceCandidates').mockResolvedValue(undefined);
    jest.spyOn(engine as any, 'tryClickPopupChoiceOptions').mockResolvedValue(false);
    jest.spyOn(engine as any, 'trySelectChoiceOptionsWithinResolvedContainer').mockResolvedValue(false);
    jest.spyOn(engine as any, 'findNativeSelectDescendant').mockResolvedValue(null);
    jest.spyOn(engine as any, 'tryClickVisibleChoiceOptions').mockResolvedValue(true);
    jest.spyOn(engine as any, 'trySelectChoiceOptionsNearAnchor').mockResolvedValue(false);
    jest.spyOn(engine as any, 'trySelectChoiceOptionsByValue').mockResolvedValue(false);

    const result = await (engine as any).selectChoiceByClickFallback(
      session,
      {
        ref: 'seal-type',
        role: 'checkbox',
        fieldKey: 'field_3',
        label: '用印类型',
      },
      resolvedLocator,
      ['党委公章', '学校公章'],
    );

    expect(result).toBe(false);
    expect(observeFieldState).toHaveBeenCalledTimes(3);
    expect(tab.artifacts.lastChoiceGroupDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        strategy: 'group_readback',
        verified: false,
      }),
    ]));
  });

  it('anchors text targets to nearby select controls for select steps', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const inferredLocator = {
      count: jest.fn().mockResolvedValue(1),
      selectOption: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn().mockResolvedValue([]),
    };
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === '#real-select' ? inferredLocator : {
          count: jest.fn().mockResolvedValue(0),
        },
      })),
      getByText: jest.fn(() => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(1),
          selectOption: jest.fn().mockRejectedValue(new Error('should not select on static text')),
        }),
      })),
      getByLabel: jest.fn(() => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(0),
        }),
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (arg?.currentIntent === 'selectable') {
          return Promise.resolve('#real-select');
        }
        return Promise.resolve(null);
      }),
    };

    (engine as any).sessions.set('session-text-select', {
      browser: {},
      context: {},
      page,
    });

    await engine.select(
      { sessionId: 'session-text-select' } as any,
      { formValues: {} } as any,
      {
        ref: 'way-label',
        role: 'select',
        text: '办理方式',
        targetHints: [{ kind: 'text', value: '办理方式' }],
      } as any,
      '线上办理',
    );

    expect(inferredLocator.selectOption).toHaveBeenCalledWith('线上办理');
  });

  it('does not infer an entity picker when an adjacent select-like control matches the same field row', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();

    const createElement = (
      tagName: string,
      options: {
        id?: string;
        textContent?: string;
        className?: string;
        attributes?: Record<string, string>;
        left?: number;
        top?: number;
        width?: number;
        height?: number;
      } = {},
    ) => {
      const element: any = {
        nodeType: 1,
        tagName: tagName.toUpperCase(),
        id: options.id || '',
        textContent: options.textContent || '',
        className: options.className || '',
        parentElement: null,
        previousElementSibling: null,
        nextElementSibling: null,
        children: [] as any[],
        matches(selector: string) {
          return selector.split(',').some((item) => {
            const candidate = item.trim();
            if (!candidate) {
              return false;
            }
            if (/^[a-z]+$/i.test(candidate)) {
              return tagName.toLowerCase() === candidate.toLowerCase();
            }
            if (candidate.startsWith('.')) {
              const className = candidate.slice(1);
              return String(this.className || '').split(/\s+/g).includes(className);
            }
            if (candidate.startsWith('[class*="') || candidate.startsWith("[class*='")) {
              const fragment = candidate.match(/\[class\*=["']([^"']+)["']\]/)?.[1] || '';
              return Boolean(fragment) && String(this.className || '').includes(fragment);
            }
            if (candidate.startsWith('[role="') || candidate.startsWith("[role='")) {
              const role = candidate.match(/\[role=["']([^"']+)["']\]/)?.[1] || '';
              return this.getAttribute('role') === role;
            }
            if (candidate === '[aria-haspopup="listbox"]') {
              return this.getAttribute('aria-haspopup') === 'listbox';
            }
            if (candidate === '[aria-checked]') {
              return Boolean(this.getAttribute('aria-checked'));
            }
            if (candidate.startsWith('input')) {
              return tagName.toLowerCase() === 'input';
            }
            return false;
          });
        },
        getAttribute(name: string) {
          if (name === 'id') return this.id || null;
          if (name === 'class') return this.className || null;
          return options.attributes?.[name] ?? null;
        },
        hasAttribute(name: string) {
          return this.getAttribute(name) !== null;
        },
        getBoundingClientRect() {
          const left = options.left ?? 0;
          const top = options.top ?? 0;
          return {
            left,
            top,
            width: options.width ?? 100,
            height: options.height ?? 30,
            x: left,
            y: top,
          };
        },
        closest(selector: string) {
          let current: any = this;
          while (current) {
            if (current.matches?.(selector)) {
              return current;
            }
            current = current.parentElement;
          }
          return null;
        },
        contains(target: any) {
          let current = target;
          while (current) {
            if (current === this) {
              return true;
            }
            current = current.parentElement;
          }
          return false;
        },
        querySelector(selector: string) {
          return this.querySelectorAll(selector)[0] || null;
        },
        querySelectorAll(selector: string) {
          const results: any[] = [];
          const visit = (node: any) => {
            for (const child of node.children || []) {
              if (child.matches?.(selector)) {
                results.push(child);
              }
              visit(child);
            }
          };
          visit(this);
          return results;
        },
      };

      Object.defineProperty(element, 'classList', {
        get() {
          return String(element.className || '')
            .split(/\s+/g)
            .map((token) => token.trim())
            .filter(Boolean);
        },
      });

      return element;
    };

    const appendChild = (parent: any, child: any) => {
      const previous = parent.children[parent.children.length - 1] || null;
      child.parentElement = parent;
      child.previousElementSibling = previous;
      if (previous) {
        previous.nextElementSibling = child;
      }
      parent.children.push(child);
    };

    const table = createElement('table', { left: 0, top: 0, width: 720, height: 120 });
    const row = createElement('tr', { left: 0, top: 0, width: 720, height: 40 });
    const unrelatedLabelCell = createElement('td', { textContent: '对象字段', left: 20, top: 0 });
    const unrelatedValueCell = createElement('td', { left: 140, top: 0 });
    const targetLabelCell = createElement('td', { textContent: '办理类别', left: 300, top: 0 });
    const targetValueCell = createElement('td', { left: 430, top: 0 });
    const entityPicker = createElement('div', {
      id: 'entity-picker',
      className: 'person-select-picker',
      left: 150,
      top: 0,
    });
    const targetSelect = createElement('div', {
      id: 'target-select',
      className: 'generic-select-trigger',
      left: 440,
      top: 0,
    });

    appendChild(table, row);
    appendChild(row, unrelatedLabelCell);
    appendChild(row, unrelatedValueCell);
    appendChild(row, targetLabelCell);
    appendChild(row, targetValueCell);
    appendChild(unrelatedValueCell, entityPicker);
    appendChild(targetValueCell, targetSelect);

    const allNodes = [
      table,
      row,
      unrelatedLabelCell,
      unrelatedValueCell,
      targetLabelCell,
      targetValueCell,
      entityPicker,
      targetSelect,
    ];
    const scope = {
      evaluate: jest.fn(async (fn: any, arg: any) => {
        const previousWindow = (global as any).window;
        const previousDocument = (global as any).document;

        (global as any).window = {
          getComputedStyle: () => ({
            display: 'block',
            visibility: 'visible',
            opacity: '1',
          }),
        };
        (global as any).document = {
          querySelectorAll(selector: string) {
            return allNodes.filter((node) => node.matches?.(selector));
          },
        };

        try {
          return fn(arg);
        } finally {
          (global as any).window = previousWindow;
          (global as any).document = previousDocument;
        }
      }),
      locator: jest.fn((selector: string) => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(selector === '#target-select' ? 1 : 0),
        }),
      })),
    };

    const selector = await (engine as any).findInferredControlLocator(
      [{ scope, description: 'page' }],
      'selectable',
      ['办理类别'],
    );

    expect(scope.locator).toHaveBeenCalledWith('#target-select');
    expect(scope.locator).not.toHaveBeenCalledWith('#entity-picker');
    expect(selector).toBeTruthy();
  });

  it('toggles checkbox-like controls when select steps resolve to a checkbox target', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const checkboxLocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'input',
        type: 'checkbox',
        checked: false,
      }),
      check: jest.fn().mockResolvedValue(undefined),
      uncheck: jest.fn().mockResolvedValue(undefined),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockResolvedValue(false),
    };
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === '#need-checkbox' ? checkboxLocator : {
          count: jest.fn().mockResolvedValue(0),
        },
      })),
      getByText: jest.fn(() => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(0),
        }),
      })),
      getByLabel: jest.fn(() => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(0),
        }),
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (arg?.currentIntent === 'toggle') {
          return Promise.resolve('#need-checkbox');
        }
        return Promise.resolve(null);
      }),
    };

    (engine as any).sessions.set('session-checkbox-select', {
      browser: {},
      context: {},
      page,
    });

    await engine.select(
      { sessionId: 'session-checkbox-select' } as any,
      { formValues: {} } as any,
      {
        ref: 'checkbox-field',
        role: 'checkbox',
        text: '本人已阅读并同意',
        targetHints: [{ kind: 'text', value: '本人已阅读并同意' }],
      } as any,
      '是',
    );

    expect(checkboxLocator.check).toHaveBeenCalled();
    expect(checkboxLocator.uncheck).not.toHaveBeenCalled();
  });

  it('keeps multi-value checkbox groups on choice protocol instead of native select fallback', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const checkboxGroupLocator = {
      count: jest.fn().mockResolvedValue(1),
      selectOption: jest.fn().mockRejectedValue(new Error('native select fallback should not be used')),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'section',
        role: 'checkbox',
        type: '',
        className: 'cap4-checkbox is-after',
        ariaChecked: '',
        ariaHaspopup: '',
        contenteditable: '',
        disabled: false,
        readonly: false,
        visible: true,
        componentType: 'checkbox-group',
      }),
    };
    const tab = { formValues: {}, extractedValues: {}, artifacts: {} } as any;
    const session = {
      sessionId: 'session-checkbox-multi',
      activeTabId: 'tab-1',
      tabs: new Map([['tab-1', tab]]),
    } as any;

    jest.spyOn(engine as any, 'trySelectChoiceOptionsFromCapturedElements').mockResolvedValue(false);
    jest.spyOn(engine as any, 'trySelectChoiceOptionsNearAnchor').mockResolvedValue(false);
    jest.spyOn(engine as any, 'trySelectChoiceOptionsByValue').mockResolvedValue(false);
    jest.spyOn(engine as any, 'resolveLocatorForSelection').mockResolvedValue(checkboxGroupLocator);
    jest.spyOn(engine as any, 'trySelectChoiceOptionsWithinResolvedContainer')
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true);
    jest.spyOn(engine as any, 'tryClickPopupChoiceOptions').mockResolvedValue(false);
    jest.spyOn(engine as any, 'findNativeSelectDescendant').mockResolvedValue(null);
    jest.spyOn(engine as any, 'tryClickVisibleChoiceOptions').mockResolvedValue(false);
    jest.spyOn(engine as any, 'verifyChoiceSelection').mockResolvedValue(false);
    jest.spyOn(engine as any, 'verifyChoiceGroupSelection').mockResolvedValue({
      verified: false,
      observedState: { kind: 'choice', values: [] },
    });

    const outcome = await engine.select(
      session,
      tab,
      {
        ref: 'choice-group',
        role: 'checkbox',
        fieldKey: 'field_choice',
        label: '多选字段',
        selector: '#choice-group',
      } as any,
      '选项A、选项B',
    );

    expect(outcome.state).toBe('choice_selected');
    expect(checkboxGroupLocator.selectOption).not.toHaveBeenCalled();
    expect(tab.artifacts.lastChoiceGroupDiagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        deferredToNetworkVerification: true,
      }),
    ]));
  });

  it('clicks and selects options for custom select containers instead of using native selectOption', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const customSelectSelector = '#custom-select';
    const optionSelector = '#custom-option-a';
    const customSelectLocator = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
      selectOption: jest.fn().mockRejectedValue(new Error('should not use native selectOption on custom controls')),
      evaluate: jest.fn((_fn: any, arg?: any) => {
        if (Array.isArray(arg)) {
          return Promise.resolve(null);
        }
        return Promise.resolve({
          tagName: 'div',
          role: '',
          type: '',
          className: 'common_selectbox_wrap custom-picker',
          ariaChecked: '',
          ariaHaspopup: '',
          contenteditable: '',
          disabled: false,
          readonly: false,
          visible: true,
          componentType: '',
        });
      }),
      locator: jest.fn((selector: string) => ({
        first: () => selector === 'select'
          ? {
              count: jest.fn().mockResolvedValue(0),
            }
          : {
              count: jest.fn().mockResolvedValue(0),
            },
      })),
    };
    const optionLocator = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
      evaluate: jest
        .fn()
        .mockResolvedValueOnce({
          tagName: 'div',
          role: 'option',
          ariaChecked: '',
        })
        .mockResolvedValueOnce({
          signature: 'before',
          confident: false,
          enabled: false,
        })
        .mockResolvedValueOnce({
          signature: 'after',
          confident: true,
          enabled: true,
        }),
    };
    let anchoredAttemptCount = 0;
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === customSelectSelector
          ? customSelectLocator
          : selector === optionSelector
            ? optionLocator
            : {
                count: jest.fn().mockResolvedValue(0),
              },
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (Array.isArray(arg?.anchors) && Array.isArray(arg?.values)) {
          anchoredAttemptCount += 1;
          return Promise.resolve(anchoredAttemptCount === 1 ? null : [optionSelector]);
        }
        if (Array.isArray(arg?.values)) {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      }),
    };

    (engine as any).sessions.set('session-custom-select', {
      browser: {},
      context: {},
      page,
    });

    await engine.select(
      { sessionId: 'session-custom-select' } as any,
      { formValues: {} } as any,
      {
        ref: 'custom-select',
        role: 'select',
        label: '办理方式',
        selector: customSelectSelector,
      } as any,
      '线上办理',
    );

    expect(customSelectLocator.click).toHaveBeenCalled();
    expect(optionLocator.click).toHaveBeenCalled();
    expect(customSelectLocator.selectOption).not.toHaveBeenCalled();
  });

  it('uses generic visible option fallback for non-native selectable fields without select-like classes', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const fieldSelector = '#field-choice';
    const optionSelector = '#choice-option';
    const fieldLocator = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
      selectOption: jest.fn().mockRejectedValue(new Error('should not use native selectOption on non-native selectable fields')),
      evaluate: jest.fn((_fn: any, arg?: any) => {
        if (Array.isArray(arg)) {
          return Promise.resolve(null);
        }
        return Promise.resolve({
          tagName: 'div',
          role: '',
          type: '',
          className: 'field-content-wrapper',
          ariaChecked: '',
          ariaHaspopup: 'listbox',
          contenteditable: '',
          disabled: false,
          readonly: false,
          visible: true,
          componentType: '',
        });
      }),
      locator: jest.fn((selector: string) => ({
        first: () => selector === 'select'
          ? {
              count: jest.fn().mockResolvedValue(0),
            }
          : {
              count: jest.fn().mockResolvedValue(0),
            },
      })),
    };
    const optionLocator = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'label',
        role: 'radio',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not a native radio')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native radio')),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native radio')),
    };
    const page = {
      waitForTimeout: jest.fn().mockResolvedValue(undefined),
      locator: jest.fn((selector: string) => ({
        first: () => selector === fieldSelector
          ? fieldLocator
          : selector === optionSelector
            ? optionLocator
            : {
                count: jest.fn().mockResolvedValue(0),
              },
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (Array.isArray(arg?.anchors) && Array.isArray(arg?.values)) {
          return Promise.resolve(null);
        }
        if (arg?.candidateMode === 'visible_choice' && Array.isArray(arg?.values)) {
          return Promise.resolve([optionSelector]);
        }
        if (Array.isArray(arg?.values)) {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      }),
    };

    (engine as any).sessions.set('session-generic-visible-option', {
      browser: {},
      context: {},
      page,
    });

    await engine.select(
      { sessionId: 'session-generic-visible-option' } as any,
      { formValues: {} } as any,
      {
        ref: 'generic-selectable-field',
        role: 'select',
        selector: fieldSelector,
        label: '选择字段',
      } as any,
      '目标选项',
    );

    expect(fieldLocator.click).toHaveBeenCalled();
    expect(page.waitForTimeout).toHaveBeenCalledWith(750);
    expect(optionLocator.click).toHaveBeenCalled();
    expect(fieldLocator.selectOption).not.toHaveBeenCalled();
  });

  it('sets a hidden native select through DOM when selectOption cannot complete on a non-visible control', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const containerLocator = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: '',
        type: '',
        className: 'common_selectbox_wrap common_txtbox_wrap comp_select_ctl',
        ariaChecked: '',
        ariaHaspopup: '',
        contenteditable: '',
        disabled: false,
        readonly: false,
        visible: true,
        componentType: '',
      }),
      locator: jest.fn((selector: string) => ({
        first: () => selector === 'select' ? selectLocator : {
          count: jest.fn().mockResolvedValue(0),
        },
      })),
    };
    const selectLocator = {
      count: jest.fn().mockResolvedValue(1),
      selectOption: jest.fn().mockRejectedValue(new Error('element is not visible')),
      evaluate: jest
        .fn()
        .mockResolvedValueOnce({
          tagName: 'select',
          role: '',
          type: '',
          className: 'comp comp_select',
          ariaChecked: '',
          ariaHaspopup: '',
          contenteditable: '',
          disabled: false,
          readonly: false,
          visible: false,
          componentType: 'CtpUiComSelect',
        })
        .mockResolvedValueOnce([
          { value: '', label: '请选择', text: '请选择' },
          { value: 'important', label: '重要', text: '重要' },
        ])
        .mockResolvedValueOnce(true),
    };
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === '#importantLevel_wrap'
          ? containerLocator
          : selector === '#importantLevel_select'
            ? selectLocator
            : {
                count: jest.fn().mockResolvedValue(0),
              },
      })),
      getByText: jest.fn(() => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(0),
        }),
      })),
      getByLabel: jest.fn(() => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(0),
        }),
      })),
      evaluate: jest.fn().mockResolvedValue(null),
    };

    (engine as any).sessions.set('session-hidden-native-select', {
      browser: {},
      context: {},
      page,
    });

    await engine.select(
      { sessionId: 'session-hidden-native-select' } as any,
      { formValues: {} } as any,
      {
        ref: 'important-level',
        role: 'select',
        selector: '#importantLevel_wrap',
        label: '重要程度',
      } as any,
      '重要',
    );

    expect(selectLocator.selectOption).not.toHaveBeenCalled();
    expect(selectLocator.evaluate).toHaveBeenCalledTimes(3);
    expect(containerLocator.locator).toHaveBeenCalledWith('select');
  });

  it('falls back to visible custom options when a hidden backing select has no matching option', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const containerSelector = '#custom-with-hidden-select';
    const optionSelector = '#visible-option';
    const hiddenSelectLocator = {
      count: jest.fn().mockResolvedValue(1),
      selectOption: jest.fn().mockRejectedValue(new Error('should not wait on hidden select visibility')),
      evaluate: jest
        .fn()
        .mockResolvedValueOnce({
          tagName: 'select',
          role: '',
          type: '',
          className: 'native-backing-select',
          ariaChecked: '',
          ariaHaspopup: '',
          contenteditable: '',
          disabled: false,
          readonly: false,
          visible: false,
          componentType: '',
        })
        .mockResolvedValueOnce([
          { value: 'one', label: '选项一', text: '选项一' },
        ])
        .mockResolvedValueOnce(false),
    };
    const containerLocator = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn((_fn: any, arg?: any) => {
        if (Array.isArray(arg)) {
          return Promise.resolve(null);
        }
        return Promise.resolve({
          tagName: 'div',
          role: '',
          type: '',
          className: 'common_selectbox_wrap custom-picker',
          ariaChecked: '',
          ariaHaspopup: '',
          contenteditable: '',
          disabled: false,
          readonly: false,
          visible: true,
          componentType: '',
        });
      }),
      locator: jest.fn((selector: string) => ({
        first: () => selector === 'select'
          ? hiddenSelectLocator
          : {
              count: jest.fn().mockResolvedValue(0),
            },
      })),
    };
    const optionLocator = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
      evaluate: jest
        .fn()
        .mockResolvedValueOnce({
          tagName: 'div',
          role: 'option',
          ariaChecked: '',
        })
        .mockResolvedValueOnce({
          signature: 'before',
          confident: false,
          enabled: false,
        })
        .mockResolvedValueOnce({
          signature: 'after',
          confident: true,
          enabled: true,
        }),
    };
    let anchorAttemptCount = 0;
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === containerSelector
          ? containerLocator
          : selector === optionSelector
            ? optionLocator
            : {
                count: jest.fn().mockResolvedValue(0),
              },
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (Array.isArray(arg?.anchors) && Array.isArray(arg?.values)) {
          anchorAttemptCount += 1;
          return Promise.resolve(anchorAttemptCount === 1 ? null : [optionSelector]);
        }
        if (Array.isArray(arg?.values)) {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      }),
    };

    (engine as any).sessions.set('session-hidden-select-click-fallback', {
      browser: {},
      context: {},
      page,
    });

    await engine.select(
      { sessionId: 'session-hidden-select-click-fallback' } as any,
      { formValues: {} } as any,
      {
        ref: 'custom-select-with-hidden',
        role: 'select',
        selector: containerSelector,
        label: '选择字段',
      } as any,
      '目标选项',
    );

    expect(containerLocator.click).toHaveBeenCalled();
    expect(optionLocator.click).toHaveBeenCalled();
    expect(hiddenSelectLocator.selectOption).not.toHaveBeenCalled();
  });

  it('clicks visible global overlay options after opening a custom selectable control', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const containerSelector = '#custom-select-overlay';
    const optionSelector = '#overlay-option';
    const containerLocator = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn((_fn: any, arg?: any) => {
        if (Array.isArray(arg)) {
          return Promise.resolve(null);
        }
        return Promise.resolve({
          tagName: 'div',
          role: '',
          type: '',
          className: 'custom-select-trigger',
          ariaChecked: '',
          ariaHaspopup: 'listbox',
          contenteditable: '',
          disabled: false,
          readonly: false,
          visible: true,
          componentType: '',
        });
      }),
      locator: jest.fn((selector: string) => ({
        first: () => selector === 'select'
          ? {
              count: jest.fn().mockResolvedValue(0),
            }
          : {
              count: jest.fn().mockResolvedValue(0),
            },
      })),
    };
    const optionLocator = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'li',
        role: 'option',
        ariaChecked: '',
      }),
    };
    const page = {
      waitForTimeout: jest.fn().mockResolvedValue(undefined),
      locator: jest.fn((selector: string) => ({
        first: () => selector === containerSelector
          ? containerLocator
          : selector === optionSelector
            ? optionLocator
            : {
                count: jest.fn().mockResolvedValue(0),
              },
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (Array.isArray(arg?.anchors) && Array.isArray(arg?.values)) {
          return Promise.resolve(null);
        }
        if (arg?.candidateMode === 'visible_choice' && Array.isArray(arg?.values)) {
          return Promise.resolve([optionSelector]);
        }
        return Promise.resolve(null);
      }),
    };

    (engine as any).sessions.set('session-custom-select-overlay', {
      browser: {},
      context: {},
      page,
    });

    await engine.select(
      { sessionId: 'session-custom-select-overlay' } as any,
      { formValues: {} } as any,
      {
        ref: 'custom-select-overlay',
        role: 'select',
        selector: containerSelector,
        label: '选择字段',
      } as any,
      '目标选项',
    );

    expect(containerLocator.click).toHaveBeenCalled();
    expect(page.waitForTimeout).toHaveBeenCalledWith(750);
    expect(optionLocator.click).toHaveBeenCalled();
  });

  it('selects grouped checkbox options near an anchored label before falling back to native select logic', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const optionASelector = '#choice-option-a';
    const optionBSelector = '#choice-option-b';
    const groupLabel = '选项分组';
    const optionAText = '选项甲';
    const optionBText = '选项乙';
    const optionALocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: 'checkbox',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
    };
    const optionBLocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: 'checkbox',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
    };
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === optionASelector
          ? optionALocator
          : selector === optionBSelector
            ? optionBLocator
            : {
                count: jest.fn().mockResolvedValue(0),
              },
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (Array.isArray(arg?.anchors) && Array.isArray(arg?.values)) {
          return Promise.resolve([optionASelector, optionBSelector]);
        }
        return Promise.resolve(null);
      }),
    };

    (engine as any).sessions.set('session-choice-group', {
      browser: {},
      context: {},
      page,
    });
    jest.spyOn(engine as any, 'verifyChoiceGroupSelection').mockResolvedValue({
      verified: true,
      observedState: {
        kind: 'choice',
        value: '选项甲, 选项乙',
        values: ['选项甲', '选项乙'],
        selectedTexts: ['选项甲', '选项乙'],
        selectedValues: ['选项甲', '选项乙'],
        hiddenValues: [],
      },
    });

    await engine.select(
      { sessionId: 'session-choice-group' } as any,
      { formValues: {} } as any,
      {
        ref: 'choice-group',
        role: 'select',
        text: groupLabel,
        targetHints: [{ kind: 'text', value: groupLabel }],
      } as any,
      `${optionAText}、${optionBText}`,
    );

    expect(optionALocator.click).toHaveBeenCalled();
    expect(optionBLocator.click).toHaveBeenCalled();
  });

  it('falls back to matching grouped choice controls by option text before resolving a raw text locator', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const optionASelector = '#choice-option-a';
    const optionBSelector = '#choice-option-b';
    const groupLabel = '选项分组';
    const optionAText = '选项甲';
    const optionBText = '选项乙';
    const optionALocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: 'checkbox',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
    };
    const optionBLocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: 'checkbox',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
    };
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === optionASelector
          ? optionALocator
          : selector === optionBSelector
            ? optionBLocator
            : {
                count: jest.fn().mockResolvedValue(0),
              },
      })),
      getByText: jest.fn(() => ({
        first: jest.fn(() => ({
          count: jest.fn().mockResolvedValue(1),
          evaluate: jest.fn().mockResolvedValue({
            tagName: 'pre',
            role: '',
            type: '',
            className: '',
            ariaChecked: '',
            ariaHaspopup: '',
            contenteditable: 'false',
          }),
          selectOption: jest.fn().mockRejectedValue(new Error('should not reach raw text locator')),
        })),
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (Array.isArray(arg?.anchors) && Array.isArray(arg?.values)) {
          return Promise.resolve(null);
        }
        if (Array.isArray(arg?.values)) {
          return Promise.resolve([optionASelector, optionBSelector]);
        }
        return Promise.resolve(null);
      }),
    };

    (engine as any).sessions.set('session-choice-group-by-value', {
      browser: {},
      context: {},
      page,
    });
    jest.spyOn(engine as any, 'verifyChoiceGroupSelection').mockResolvedValue({
      verified: true,
      observedState: {
        kind: 'choice',
        value: '选项甲, 选项乙',
        values: ['选项甲', '选项乙'],
        selectedTexts: ['选项甲', '选项乙'],
        selectedValues: ['选项甲', '选项乙'],
        hiddenValues: [],
      },
    });

    await engine.select(
      { sessionId: 'session-choice-group-by-value' } as any,
      { formValues: {} } as any,
      {
        ref: 'choice-group',
        role: 'select',
        text: groupLabel,
        targetHints: [{ kind: 'text', value: groupLabel }],
      } as any,
      `${optionAText}、${optionBText}`,
    );

    expect(optionALocator.click).toHaveBeenCalled();
    expect(optionBLocator.click).toHaveBeenCalled();
    expect(page.getByText).not.toHaveBeenCalled();
  });

  it('prefers already captured checkbox/radio elements for grouped choice selection before fresh DOM guessing', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const optionASelector = '#choice-option-a';
    const optionBSelector = '#choice-option-b';
    const groupLabel = '选项分组';
    const optionAText = '选项甲';
    const optionBText = '选项乙';
    const optionALocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: 'checkbox',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
    };
    const optionBLocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: 'checkbox',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
    };
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === optionASelector
          ? optionALocator
          : selector === optionBSelector
            ? optionBLocator
            : {
                count: jest.fn().mockResolvedValue(0),
              },
      })),
      getByText: jest.fn(() => ({
        first: jest.fn(() => ({
          count: jest.fn().mockResolvedValue(1),
        })),
      })),
      evaluate: jest.fn().mockResolvedValue(null),
    };

    (engine as any).sessions.set('session-choice-group-from-capture', {
      browser: {},
      context: {},
      page,
    });
    jest.spyOn(engine as any, 'verifyChoiceGroupSelection').mockResolvedValue({
      verified: true,
      observedState: {
        kind: 'choice',
        value: '选项甲, 选项乙',
        values: ['选项甲', '选项乙'],
        selectedTexts: ['选项甲', '选项乙'],
        selectedValues: ['选项甲', '选项乙'],
        hiddenValues: [],
      },
    });

    await engine.select(
      { sessionId: 'session-choice-group-from-capture' } as any,
      {
        formValues: {},
        artifacts: {
          lastPageCapture: {
            interactiveElements: [
              {
                role: 'checkbox',
                selector: optionASelector,
                label: groupLabel,
                text: optionAText,
              },
              {
                role: 'checkbox',
                selector: optionBSelector,
                label: groupLabel,
                text: optionBText,
              },
            ],
          },
        },
      } as any,
      {
        ref: 'choice-group',
        role: 'select',
        text: groupLabel,
        targetHints: [{ kind: 'text', value: groupLabel }],
      } as any,
      `${optionAText}、${optionBText}`,
    );

    expect(optionALocator.click).toHaveBeenCalled();
    expect(optionBLocator.click).toHaveBeenCalled();
    expect(page.getByText).not.toHaveBeenCalled();
  });

  it('does not re-run broad choice fallbacks after captured checkbox candidates were clicked', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const optionASelector = '#choice-option-a';
    const optionBSelector = '#choice-option-b';
    const optionALocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: 'checkbox',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not native')),
      uncheck: jest.fn().mockRejectedValue(new Error('not native')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not native')),
    };
    const optionBLocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: 'checkbox',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not native')),
      uncheck: jest.fn().mockRejectedValue(new Error('not native')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not native')),
    };
    const broadFallback = jest.spyOn(engine as any, 'trySelectChoiceOptionsNearAnchor');
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === optionASelector
          ? optionALocator
          : selector === optionBSelector
            ? optionBLocator
            : {
                count: jest.fn().mockResolvedValue(0),
              },
      })),
      evaluate: jest.fn().mockResolvedValue(null),
    };
    const tab = {
      formValues: {},
      artifacts: {
        lastPageCapture: {
          interactiveElements: [
            {
              role: 'checkbox',
              selector: optionASelector,
              label: '多选字段',
              text: '选项甲',
            },
            {
              role: 'checkbox',
              selector: optionBSelector,
              label: '选项甲',
              text: '选项乙',
            },
          ],
        },
      },
    } as any;

    (engine as any).sessions.set('session-choice-group-capture-defer', {
      browser: {},
      context: {},
      page,
    });
    jest.spyOn(engine as any, 'verifyChoiceGroupSelection').mockResolvedValue({
      verified: false,
      observedState: {
        kind: 'choice',
        value: '选项甲',
        values: ['选项甲'],
      },
    });

    const outcome = await engine.select(
      { sessionId: 'session-choice-group-capture-defer' } as any,
      tab,
      {
        ref: 'choice-group',
        role: 'checkbox',
        text: '多选字段',
        targetHints: [{ kind: 'text', value: '多选字段' }],
      } as any,
      '选项甲、选项乙',
    );

    expect(outcome.state).toBe('choice_selected');
    expect(optionALocator.click).toHaveBeenCalled();
    expect(optionBLocator.click).toHaveBeenCalled();
    expect(broadFallback).not.toHaveBeenCalled();
    expect(outcome.interactionDiagnostics).toEqual(expect.objectContaining({
      deferredToNetworkVerification: true,
      strategy: 'captured_elements',
    }));
  });

  it('still tries anchored grouped-choice selection when the field already has a selector and fieldKey', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const optionASelector = '#choice-option-a';
    const optionBSelector = '#choice-option-b';
    const groupLabel = '选项分组';
    const optionAText = '选项甲';
    const optionBText = '选项乙';
    const optionALocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: 'checkbox',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
    };
    const optionBLocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: 'checkbox',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
    };
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === optionASelector
          ? optionALocator
          : selector === optionBSelector
            ? optionBLocator
            : {
                count: jest.fn().mockResolvedValue(0),
                selectOption: jest.fn().mockRejectedValue(new Error('should not reach native select path')),
                evaluate: jest.fn().mockResolvedValue([]),
              },
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (Array.isArray(arg?.anchors) && Array.isArray(arg?.values)) {
          return Promise.resolve([optionASelector, optionBSelector]);
        }
        return Promise.resolve(null);
      }),
    };

    (engine as any).sessions.set('session-choice-group-with-selector', {
      browser: {},
      context: {},
      page,
    });
    jest.spyOn(engine as any, 'verifyChoiceGroupSelection').mockResolvedValue({
      verified: true,
      observedState: {
        kind: 'choice',
        value: '选项甲, 选项乙',
        values: ['选项甲', '选项乙'],
        selectedTexts: ['选项甲', '选项乙'],
        selectedValues: ['选项甲', '选项乙'],
        hiddenValues: [],
      },
    });

    await engine.select(
      { sessionId: 'session-choice-group-with-selector' } as any,
      { formValues: {} } as any,
      {
        ref: 'choice-group',
        role: 'select',
        label: groupLabel,
        selector: '#existing-group',
        fieldKey: 'choice_group',
      } as any,
      `${optionAText}、${optionBText}`,
    );

    expect(optionALocator.click).toHaveBeenCalled();
    expect(optionBLocator.click).toHaveBeenCalled();
  });

  it('falls back to selecting grouped choices inside an already resolved non-native container', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const optionAText = '选项甲';
    const optionBText = '选项乙';
    const groupLabel = '选项分组';
    const optionALocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'label',
        role: '',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
    };
    const optionBLocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'label',
        role: '',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
    };
    const groupLocator = {
      count: jest.fn().mockResolvedValue(1),
      first: jest.fn(),
      selectOption: jest.fn().mockRejectedValue(new Error('should not reach native select path')),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (Array.isArray(arg)) {
          return Promise.resolve(['label:nth-of-type(1)', 'label:nth-of-type(2)']);
        }
        return Promise.resolve(null);
      }),
      locator: jest.fn((selector: string) => ({
        first: () => selector === 'label:nth-of-type(1)'
          ? optionALocator
          : selector === 'label:nth-of-type(2)'
            ? optionBLocator
            : {
                count: jest.fn().mockResolvedValue(0),
              },
      })),
    } as any;
    groupLocator.first.mockReturnValue(groupLocator);

    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === '#existing-group'
          ? groupLocator
          : {
              count: jest.fn().mockResolvedValue(0),
            },
      })),
      evaluate: jest.fn().mockResolvedValue(null),
    };

    (engine as any).sessions.set('session-choice-group-resolved-container', {
      browser: {},
      context: {},
      page,
    });
    jest.spyOn(engine as any, 'verifyChoiceGroupSelection').mockResolvedValue({
      verified: true,
      observedState: {
        kind: 'choice',
        value: '选项甲, 选项乙',
        values: ['选项甲', '选项乙'],
        selectedTexts: ['选项甲', '选项乙'],
        selectedValues: ['选项甲', '选项乙'],
        hiddenValues: [],
      },
    });

    await engine.select(
      { sessionId: 'session-choice-group-resolved-container' } as any,
      { formValues: {} } as any,
      {
        ref: 'choice-group',
        role: 'select',
        label: groupLabel,
        selector: '#existing-group',
        fieldKey: 'choice_group',
      } as any,
      `${optionAText}、${optionBText}`,
    );

    expect(optionALocator.click).toHaveBeenCalled();
    expect(optionBLocator.click).toHaveBeenCalled();
    expect(groupLocator.selectOption).not.toHaveBeenCalled();
  });

  it('does not treat partial grouped-choice selection as success before full group readback matches', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const optionASelector = '#choice-option-a';
    const optionBSelector = '#choice-option-b';
    const optionALocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: 'checkbox',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
    };
    const optionBLocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: 'checkbox',
        ariaChecked: 'false',
      }),
      check: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      click: jest.fn().mockResolvedValue(undefined),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
    };
    const fallbackLocator = {
      count: jest.fn().mockResolvedValue(1),
      selectOption: jest.fn().mockRejectedValue(new Error('still not a native select')),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: '',
        type: '',
        className: 'field-content-wrapper',
        ariaChecked: '',
        ariaHaspopup: '',
        contenteditable: '',
        disabled: false,
        readonly: false,
        visible: true,
        componentType: '',
      }),
      locator: jest.fn(() => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(0),
        }),
      })),
    } as any;
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === optionASelector
          ? optionALocator
          : selector === optionBSelector
            ? optionBLocator
            : selector === '#existing-group'
              ? fallbackLocator
              : {
                  count: jest.fn().mockResolvedValue(0),
                },
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (Array.isArray(arg?.anchors) && Array.isArray(arg?.values)) {
          return Promise.resolve([optionASelector, optionBSelector]);
        }
        if (Array.isArray(arg?.values)) {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      }),
      waitForTimeout: jest.fn().mockResolvedValue(undefined),
    };

    (engine as any).sessions.set('session-choice-group-partial-readback', {
      browser: {},
      context: {},
      page,
    });

    jest.spyOn(engine as any, 'verifyChoiceGroupSelection')
      .mockResolvedValueOnce({
        verified: false,
        observedState: {
          kind: 'choice',
          value: '党委公章',
          values: ['党委公章'],
          selectedTexts: ['党委公章'],
          selectedValues: ['党委公章'],
          hiddenValues: [],
        },
      })
      .mockResolvedValue({
        verified: false,
        observedState: {
          kind: 'choice',
          value: '党委公章',
          values: ['党委公章'],
          selectedTexts: ['党委公章'],
          selectedValues: ['党委公章'],
          hiddenValues: [],
        },
      });

    jest.spyOn(engine as any, 'resolveLocatorForSelection').mockResolvedValue(fallbackLocator);
    jest.spyOn(engine as any, 'selectOptionWithFallback').mockResolvedValue(undefined);
    jest.spyOn(engine as any, 'readLocatorFieldMetadata').mockResolvedValue({
      actualFieldSelector: '#existing-group',
      actualControlRole: 'group',
      actualControlType: 'custom',
      actualComponentType: 'custom',
    });

    await engine.select(
      { sessionId: 'session-choice-group-partial-readback' } as any,
      { formValues: {} } as any,
      {
        ref: 'choice-group',
        role: 'select',
        label: '用印类型',
        selector: '#existing-group',
        fieldKey: 'choice_group',
      } as any,
      '党委公章、学校公章',
    );

    expect(optionALocator.click).toHaveBeenCalled();
    expect(optionBLocator.click).toHaveBeenCalled();
    expect((engine as any).verifyChoiceGroupSelection).toHaveBeenCalled();
    expect((engine as any).selectOptionWithFallback).toHaveBeenCalled();
  });

  it('verifies grouped choices from captured sibling candidates when root readback is incomplete', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const frameUrl = 'https://example.com/form-frame';
    const tab = {
      artifacts: {
        lastPageCapture: {
          interactiveElements: [
            {
              role: 'checkbox',
              selector: '#choice-a',
              fieldKey: 'choice_group',
              label: '选项分组',
              text: '选项甲',
              targetHints: [{ kind: 'url', label: 'scope:frame', value: frameUrl }],
            },
            {
              role: 'checkbox',
              selector: '#choice-b',
              fieldKey: 'choice_group',
              label: '选项分组',
              text: '选项乙',
              targetHints: [{ kind: 'url', label: 'scope:frame', value: frameUrl }],
            },
          ],
        },
      },
    } as any;
    const session = {
      sessionId: 'session-choice-group-captured-readback',
      activeTabId: 'tab-1',
      tabs: new Map([['tab-1', tab]]),
    } as any;
    const page = {
      frames: jest.fn(() => []),
      mainFrame: jest.fn(() => undefined),
    };
    (engine as any).sessions.set('session-choice-group-captured-readback', {
      browser: {},
      context: {},
      page,
    });
    const locatorA = {};
    const locatorB = {};
    jest.spyOn(engine as any, 'observeFieldState').mockResolvedValue({
      kind: 'choice',
      value: '选项甲',
      values: ['选项甲'],
      selectedTexts: ['选项甲'],
      selectedValues: ['选项甲'],
      hiddenValues: [],
    });
    const resolveLocatorSpy = jest.spyOn(engine as any, 'resolveLocator')
      .mockResolvedValueOnce(locatorA)
      .mockResolvedValueOnce(locatorB);
    jest.spyOn(engine as any, 'observeLocatorFieldState')
      .mockResolvedValueOnce({
        kind: 'toggle',
        value: '选项甲',
        values: ['选项甲'],
        checked: true,
        selectedTexts: [],
        selectedValues: [],
        hiddenValues: [],
      })
      .mockResolvedValueOnce({
        kind: 'toggle',
        value: '选项乙',
        values: ['选项乙'],
        checked: true,
        selectedTexts: [],
        selectedValues: [],
        hiddenValues: [],
      });

    const result = await (engine as any).verifyChoiceGroupSelection(
      session,
      {
        ref: 'choice-group',
        role: 'select',
        fieldKey: 'choice_group',
        label: '选项分组',
        targetHints: [{ kind: 'url', label: 'scope:frame', value: frameUrl }],
      },
      ['选项甲', '选项乙'],
    );

    expect(result.verified).toBe(true);
    expect(resolveLocatorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'session-choice-group-captured-readback' }),
      expect.objectContaining({
        selector: '#choice-a',
        targetHints: expect.arrayContaining([
          expect.objectContaining({ label: 'scope:frame', value: frameUrl }),
        ]),
      }),
      'toggle',
    );
    expect(result.observedState.groupState.selectedTexts).toEqual(expect.arrayContaining(['选项甲', '选项乙']));
  });

  it('verifies grouped choices from anchored DOM state when captured readback is unavailable', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const page = {
      frames: jest.fn(() => []),
      mainFrame: jest.fn(() => undefined),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (Array.isArray(arg?.anchors) && Array.isArray(arg?.values)) {
          return Promise.resolve({
            kind: 'choice',
            value: '选项甲',
            values: ['选项甲', '选项乙'],
            selectedTexts: ['选项甲', '选项乙'],
            selectedValues: [],
            hiddenValues: [],
          });
        }
        return Promise.resolve(null);
      }),
    };
    (engine as any).sessions.set('session-choice-group-anchored-readback', {
      browser: {},
      context: {},
      page,
    });
    jest.spyOn(engine as any, 'observeFieldState').mockResolvedValue({
      kind: 'choice',
      value: '选项甲',
      values: ['选项甲'],
      selectedTexts: ['选项甲'],
      selectedValues: ['选项甲'],
      hiddenValues: [],
    });

    const result = await (engine as any).verifyChoiceGroupSelection(
      {
        sessionId: 'session-choice-group-anchored-readback',
        activeTabId: 'tab-1',
        tabs: new Map(),
      } as any,
      {
        ref: 'choice-group',
        role: 'select',
        label: '选项分组',
        targetHints: [{ kind: 'text', value: '选项分组' }],
      } as any,
      ['选项甲', '选项乙'],
    );

    expect(result.verified).toBe(true);
    expect(page.evaluate).toHaveBeenCalled();
    expect(result.observedState.anchoredGroupState.selectedTexts).toEqual(expect.arrayContaining(['选项甲', '选项乙']));
  });

  it('treats checkbox fields with non-boolean choice values as selectable groups instead of toggle fallbacks', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const locator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'section',
        role: 'checkbox',
        type: '',
        className: 'cap4-checkbox-group',
        ariaChecked: '',
        ariaHaspopup: '',
        contenteditable: '',
        disabled: false,
        readonly: false,
        visible: true,
        componentType: 'checkbox-group',
      }),
    } as any;
    const tab = {
      formValues: {},
      artifacts: {},
    } as any;

    jest.spyOn(engine as any, 'trySelectChoiceOptionsFromCapturedElements').mockResolvedValue(false);
    jest.spyOn(engine as any, 'trySelectChoiceOptionsNearAnchor').mockResolvedValue(false);
    jest.spyOn(engine as any, 'trySelectChoiceOptionsByValue').mockResolvedValue(false);
    jest.spyOn(engine as any, 'resolveLocatorForSelection').mockResolvedValue(locator);
    jest.spyOn(engine as any, 'trySelectChoiceOptionsWithinResolvedContainer').mockResolvedValue(false);
    jest.spyOn(engine as any, 'selectOptionWithFallback').mockResolvedValue(undefined);
    jest.spyOn(engine as any, 'selectToggleWithFallback').mockResolvedValue(undefined);
    jest.spyOn(engine as any, 'describeLocatorControl').mockResolvedValue({
      tagName: 'section',
      role: 'checkbox',
      type: '',
      className: 'cap4-checkbox-group',
      ariaChecked: '',
      ariaHaspopup: '',
      contenteditable: '',
      disabled: false,
      readonly: false,
      visible: true,
      componentType: 'checkbox-group',
    });
    jest.spyOn(engine as any, 'readLocatorFieldMetadata').mockResolvedValue({
      actualFieldSelector: '#seal-type',
      actualControlRole: 'checkbox',
      actualControlType: 'custom',
      actualComponentType: 'checkbox-group',
    });

    await engine.select(
      { sessionId: 'session-checkbox-choice-group' } as any,
      tab,
      {
        ref: 'seal-type',
        role: 'checkbox',
        label: '用印类型',
        selector: '#seal-type',
        fieldKey: 'field_3',
      } as any,
      '党委公章、学校公章',
    );

    expect((engine as any).selectOptionWithFallback).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        ref: 'seal-type',
        role: 'checkbox',
      }),
      locator,
      '党委公章、学校公章',
    );
    expect((engine as any).selectToggleWithFallback).not.toHaveBeenCalled();
  });

  it('anchors table label cells to controls in sibling cells for input steps', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const inferredLocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'textarea',
        type: 'textarea',
        value: '',
      }),
      fill: jest.fn().mockResolvedValue(undefined),
    };
    const textLocator = {
      count: jest.fn().mockResolvedValue(1),
      fill: jest.fn().mockRejectedValue(new Error('should not fill static label text')),
    };
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === '#field0050' ? inferredLocator : textLocator,
      })),
      getByText: jest.fn(() => ({
        first: () => textLocator,
      })),
      getByLabel: jest.fn(() => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(0),
        }),
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (arg?.currentIntent === 'editable') {
          return Promise.resolve('#field0050');
        }
        return Promise.resolve(null);
      }),
    };

    (engine as any).sessions.set('session-table-input', {
      browser: {},
      context: {},
      page,
    });

    await engine.input(
      { sessionId: 'session-table-input' } as any,
      { formValues: {} } as any,
      {
        ref: 'seal-content',
        role: 'input',
        text: '文件类型、名称及份数',
        targetHints: [{ kind: 'text', value: '文件类型、名称及份数' }],
      } as any,
      '劳务合同 2份',
    );

    expect(inferredLocator.fill).toHaveBeenCalledWith('劳务合同 2份');
    expect(textLocator.fill).not.toHaveBeenCalled();
  });

  it('resolves id selectors even when ancestor class names contain css-special characters', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const toggleSelector = '#choice_toggle_a';
    const toggleText = '选项甲';
    const checkboxLocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({
        tagName: 'div',
        role: 'checkbox',
      }),
      click: jest.fn().mockResolvedValue(undefined),
      check: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      uncheck: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
      isChecked: jest.fn().mockRejectedValue(new Error('not a native checkbox')),
    };
    const page = {
      locator: jest.fn((selector: string) => ({
        first: () => selector === toggleSelector ? checkboxLocator : {
          count: jest.fn().mockResolvedValue(0),
        },
      })),
      getByText: jest.fn(() => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(0),
        }),
      })),
      getByLabel: jest.fn(() => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(0),
        }),
      })),
      evaluate: jest.fn((_fn: any, arg: any) => {
        if (arg?.currentIntent === 'toggle') {
          return Promise.resolve(toggleSelector);
        }
        return Promise.resolve(null);
      }),
    };

    (engine as any).sessions.set('session-special-class-toggle', {
      browser: {},
      context: {},
      page,
    });

    await engine.select(
      { sessionId: 'session-special-class-toggle' } as any,
      { formValues: {} } as any,
      {
        ref: 'choice-toggle',
        role: 'checkbox',
        text: toggleText,
        targetHints: [{ kind: 'text', value: toggleText }],
      } as any,
      true,
    );

    expect(page.locator).toHaveBeenCalledWith(toggleSelector);
    expect(checkboxLocator.click).toHaveBeenCalled();
  });

  it('retries pseudo-toggle controls through clickable descendants when the root container does not toggle', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const rootLocator = {
      evaluate: jest
        .fn()
        .mockResolvedValueOnce({
          tagName: 'section',
          role: '',
          ariaChecked: '',
        })
        .mockResolvedValueOnce({
          signature: 'before',
          confident: false,
          enabled: false,
        })
        .mockResolvedValueOnce({
          signature: 'before',
          confident: false,
          enabled: false,
        })
        .mockResolvedValueOnce({
          signature: 'after',
          confident: true,
          enabled: true,
        }),
      click: jest.fn().mockResolvedValue(undefined),
      locator: jest.fn((selector: string) => ({
        first: () => selector.includes('checkbox__icon')
          ? nestedIconLocator
          : {
              count: jest.fn().mockResolvedValue(0),
            },
      })),
    } as any;
    const nestedIconLocator = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
    };

    await (engine as any).selectToggleWithFallback(rootLocator, true);

    expect(rootLocator.click).toHaveBeenCalledTimes(1);
    expect(nestedIconLocator.click).toHaveBeenCalledTimes(1);
  });

  it('does not fail initialization when title lookup races with navigation', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const page = {
      goto: jest.fn().mockResolvedValue(undefined),
      waitForLoadState: jest.fn().mockResolvedValue(undefined),
      url: jest.fn().mockReturnValue('https://sz.xpu.edu.cn/'),
      title: jest.fn().mockRejectedValue(new Error('Execution context was destroyed')),
    };

    (engine as any).sessions.set('session-3', {
      browser: {},
      context: {},
      page,
    });

    const tab = {
      url: 'https://sz.xpu.edu.cn/',
      title: '请假申请',
      history: ['https://sz.xpu.edu.cn/'],
      pageVersion: 1,
    };

    await expect(
      engine.initialize(
        { sessionId: 'session-3' } as any,
        tab as any,
      ),
    ).resolves.toBeUndefined();

    expect(tab.url).toBe('https://sz.xpu.edu.cn/');
    expect(tab.title).toBe('请假申请');
  });

  it('does not fuzzy-match generic select fragments', () => {
    const engine = new PlaywrightBrowserEngineAdapter();

    const result = (engine as any).findMatchingSelectOption(
      [
        { value: 'offline', label: '线下办理', text: '线下办理' },
        { value: 'online', label: '线上办理', text: '线上办理' },
      ],
      '办理',
    );

    expect(result).toBeNull();
  });

  it('executes evaluation scripts against the page context', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const page = {
      evaluate: jest.fn(async (fn: any, arg: any) => fn(arg)),
    };

    (engine as any).sessions.set('session-4', {
      browser: {},
      context: {},
      page,
    });

    const tab = {
      artifacts: {},
    } as any;

    const result = await engine.evaluate(
      { sessionId: 'session-4' } as any,
      tab,
      'return { reason: context.formData.reason, jumpUrl: context.ticket.jumpUrl };',
      {
        formData: {
          reason: '出差开会',
        },
        ticket: {
          jumpUrl: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=newColl',
        },
      },
    );

    expect(page.evaluate).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      reason: '出差开会',
      jumpUrl: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=newColl',
    });
    expect(tab.artifacts.lastEvaluatedValue).toEqual(result);
  });

  it('retries page evaluation after navigation context races', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const page = {
      evaluate: jest
        .fn()
        .mockRejectedValueOnce(new Error('page.evaluate: Execution context was destroyed, most likely because of a navigation.'))
        .mockImplementationOnce(async (fn: any, arg: any) => fn(arg)),
      waitForLoadState: jest.fn().mockResolvedValue(undefined),
      waitForTimeout: jest.fn().mockResolvedValue(undefined),
      url: jest.fn().mockReturnValue('https://example.com/after-navigation'),
      title: jest.fn().mockResolvedValue('After Navigation'),
    };

    (engine as any).sessions.set('session-evaluate-retry', {
      browser: {},
      context: {},
      page,
    });

    const tab = {
      artifacts: {},
      url: 'https://example.com/before-navigation',
      title: '',
      history: [],
      pageVersion: 1,
    } as any;

    const result = await engine.evaluate(
      { sessionId: 'session-evaluate-retry' } as any,
      tab,
      'return context.value;',
      { value: 'captured' },
    );

    expect(result).toBe('captured');
    expect(page.evaluate).toHaveBeenCalledTimes(2);
    expect(page.waitForLoadState).toHaveBeenCalled();
    expect(tab.url).toBe('https://example.com/after-navigation');
  });

  it('does not retry non-navigation evaluation errors', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const page = {
      evaluate: jest.fn().mockRejectedValue(new Error('business script failed')),
      waitForLoadState: jest.fn().mockResolvedValue(undefined),
    };

    (engine as any).sessions.set('session-evaluate-no-retry', {
      browser: {},
      context: {},
      page,
    });

    await expect(engine.evaluate(
      { sessionId: 'session-evaluate-no-retry' } as any,
      { artifacts: {} } as any,
      'throw new Error("business script failed")',
      {},
    )).rejects.toThrow('business script failed');

    expect(page.evaluate).toHaveBeenCalledTimes(1);
    expect(page.waitForLoadState).not.toHaveBeenCalled();
  });

  it('falls back to the only file input across frames for upload steps', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const uploadNode: any = {
      nodeType: 1,
      tagName: 'INPUT',
      type: 'file',
      name: 'field_2',
      id: 'field_2',
      getAttribute: (attr: string) => {
        if (attr === 'type') return 'file';
        if (attr === 'name') return 'field_2';
        if (attr === 'id') return 'field_2';
        return '';
      },
      parentElement: { textContent: '用印附件 上传' },
      closest: () => ({ textContent: '用印附件 上传' }),
      previousElementSibling: { textContent: '用印附件' },
      nextElementSibling: { textContent: '' },
    };
    const uploadLocator = {
      setInputFiles: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn((fn: any) => Promise.resolve(fn(uploadNode))),
    };
    const emptyLocator = {
      count: jest.fn().mockResolvedValue(0),
      first: jest.fn().mockReturnThis(),
      nth: jest.fn().mockReturnThis(),
      evaluate: jest.fn().mockResolvedValue(''),
    };
    const fileLocatorCollection = {
      count: jest.fn().mockResolvedValue(1),
      nth: jest.fn().mockReturnValue(uploadLocator),
      first: jest.fn().mockReturnValue(uploadLocator),
    };
    const mainFrame = {};
    const childFrame = {
      locator: jest.fn((selector: string) => {
        if (selector === 'input[type="file"]') {
          return fileLocatorCollection;
        }
        return emptyLocator;
      }),
      getByLabel: jest.fn(() => emptyLocator),
      evaluate: jest.fn().mockResolvedValue({
        index: 0,
        requestFieldName: '',
        score: 2,
      }),
      url: jest.fn(() => 'https://oa2023.xpu.edu.cn/custom-frame'),
    };
    const page = {
      locator: jest.fn(() => emptyLocator),
      getByLabel: jest.fn(() => emptyLocator),
      frames: jest.fn(() => [mainFrame, childFrame]),
      mainFrame: jest.fn(() => mainFrame),
    };

    (engine as any).sessions.set('session-upload', {
      browser: {},
      context: {},
      page,
    });

    const tab = {
      uploads: [],
      extractedValues: {},
    } as any;

    await engine.upload(
      { sessionId: 'session-upload' } as any,
      tab,
      {
        ref: 'upload-1',
        role: 'upload',
        fieldKey: 'field_2',
        label: '用印附件',
      } as any,
      '/tmp/test-upload.pdf',
    );

    expect(uploadLocator.setInputFiles).toHaveBeenCalledWith(['/tmp/test-upload.pdf']);
    expect(tab.uploads).toEqual([
      {
        fieldKey: 'field_2',
        filename: 'test-upload.pdf',
      },
    ]);
  });

  it('accepts attachment payloads with content buffers for upload steps', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const uploadNode: any = {
      nodeType: 1,
      tagName: 'INPUT',
      type: 'file',
      name: 'field_2',
      id: 'field_2',
      getAttribute: (attr: string) => {
        if (attr === 'type') return 'file';
        if (attr === 'name') return 'field_2';
        if (attr === 'id') return 'field_2';
        return '';
      },
      parentElement: { textContent: '用印附件 上传' },
      closest: () => ({ textContent: '用印附件 上传' }),
      previousElementSibling: { textContent: '用印附件' },
      nextElementSibling: { textContent: '' },
    };
    const uploadLocator = {
      setInputFiles: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn((fn: any) => Promise.resolve(fn(uploadNode))),
    };
    const emptyLocator = {
      count: jest.fn().mockResolvedValue(0),
      first: jest.fn().mockReturnThis(),
      nth: jest.fn().mockReturnThis(),
      evaluate: jest.fn().mockResolvedValue(''),
    };
    const fileLocatorCollection = {
      count: jest.fn().mockResolvedValue(1),
      nth: jest.fn().mockReturnValue(uploadLocator),
      first: jest.fn().mockReturnValue(uploadLocator),
    };
    const mainFrame = {};
    const childFrame = {
      locator: jest.fn((selector: string) => {
        if (selector === 'input[type="file"]') {
          return fileLocatorCollection;
        }
        return emptyLocator;
      }),
      getByLabel: jest.fn(() => emptyLocator),
      evaluate: jest.fn().mockResolvedValue({
        index: 0,
        requestFieldName: '',
        score: 2,
      }),
      url: jest.fn(() => 'https://oa2023.xpu.edu.cn/custom-frame'),
    };
    const page = {
      locator: jest.fn(() => emptyLocator),
      getByLabel: jest.fn(() => emptyLocator),
      frames: jest.fn(() => [mainFrame, childFrame]),
      mainFrame: jest.fn(() => mainFrame),
    };

    (engine as any).sessions.set('session-upload-buffer', {
      browser: {},
      context: {},
      page,
    });

    const tab = {
      uploads: [],
      extractedValues: {},
    } as any;

    await engine.upload(
      { sessionId: 'session-upload-buffer' } as any,
      tab,
      {
        ref: 'upload-1',
        role: 'upload',
        fieldKey: 'field_2',
        label: '用印附件',
      } as any,
      {
        fieldKey: 'field_2',
        filename: 'seal.pdf',
        mimeType: 'application/pdf',
        content: Buffer.from('seal-file'),
      },
    );

    expect(uploadLocator.setInputFiles).toHaveBeenCalledWith([
      {
        name: 'seal.pdf',
        mimeType: 'application/pdf',
        buffer: expect.any(Buffer),
      },
    ]);
    expect(tab.uploads).toEqual([
      {
        fieldKey: 'field_2',
        filename: 'seal.pdf',
      },
    ]);
  });

  it('uses shared upload inference to choose the scoped frame upload input when direct rules are ambiguous', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const frameUrl = 'https://example.com/frame/upload';
    const mainUploadLocator = {
      setInputFiles: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn().mockResolvedValue(''),
    };
    const frameUploadLocator = {
      setInputFiles: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn().mockResolvedValue(''),
    };
    const emptyLocator = {
      count: jest.fn().mockResolvedValue(0),
      first: jest.fn().mockReturnThis(),
      nth: jest.fn().mockReturnThis(),
      locator: jest.fn().mockReturnThis(),
      evaluate: jest.fn().mockResolvedValue(''),
    };
    const buildScope = (uploadLocator: any, nearbyText: string, scopeUrl: string) => ({
      locator: jest.fn((selector: string) => {
        if (selector === 'input[type="file"]') {
          return {
            count: jest.fn().mockResolvedValue(1),
            nth: jest.fn().mockReturnValue(uploadLocator),
            first: jest.fn().mockReturnValue(uploadLocator),
          };
        }
        return emptyLocator;
      }),
      getByLabel: jest.fn(() => emptyLocator),
      evaluate: jest.fn((_fn?: any, arg?: any) => {
        if (arg && Object.prototype.hasOwnProperty.call(arg, 'hintText')) {
          return Promise.resolve(null);
        }
        return Promise.resolve([
          {
            index: 0,
            requestFieldName: scopeUrl === frameUrl ? 'seal_attachment' : 'other_attachment',
            inputName: '',
            inputId: '',
            directMeta: 'attach-file',
            nearbyText,
            fileInputCountInScope: 1,
          },
        ]);
      }),
      url: jest.fn(() => scopeUrl),
    });
    const mainFrame = {};
    const page = {
      ...buildScope(mainUploadLocator, '用印附件 上传', 'https://example.com/main'),
      frames: jest.fn(() => [mainFrame, buildScope(frameUploadLocator, '用印附件 上传', frameUrl)]),
      mainFrame: jest.fn(() => mainFrame),
    };

    (engine as any).sessions.set('session-upload-infer', {
      browser: {},
      context: {},
      page,
    });

    const tab = {
      uploads: [],
      extractedValues: {},
    } as any;

    await engine.upload(
      { sessionId: 'session-upload-infer' } as any,
      tab,
      {
        ref: 'upload-frame',
        role: 'upload',
        fieldKey: 'seal_attachment',
        label: '用印附件',
        targetHints: [
          {
            kind: 'url',
            value: frameUrl,
            label: 'scope:frame',
          },
        ],
      } as any,
      '/tmp/frame-upload.pdf',
    );

    expect(frameUploadLocator.setInputFiles).toHaveBeenCalledWith(['/tmp/frame-upload.pdf']);
    expect(mainUploadLocator.setInputFiles).not.toHaveBeenCalled();
  });

  it('uploads through a triggered dialog frame when the field only exposes an attachment picker', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const triggerLocator = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn()
        .mockResolvedValueOnce({
          actualFieldKey: 'field_3',
          actualFieldLabel: '材料附件',
          actualFieldId: 'field_3',
          actualFieldName: 'field_3',
          actualFieldSelector: '#field_3',
          actualControlRole: 'upload',
          actualControlType: 'div',
          actualComponentType: 'attach_picker',
        })
        .mockResolvedValue('材料附件 test-upload.pdf (20B)'),
    };
    const dialogInputLocator = {
      count: jest.fn().mockResolvedValue(1),
      setInputFiles: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn()
        .mockResolvedValueOnce('')
        .mockResolvedValueOnce({
          actualFieldKey: undefined,
          actualFieldLabel: undefined,
          actualFieldId: 'file1',
          actualFieldName: 'file1',
          actualFieldSelector: '#file1',
          actualControlRole: 'upload',
          actualControlType: 'file',
          actualComponentType: 'input:file',
        }),
    };
    const confirmLocator = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
    };
    const emptyLocator = {
      count: jest.fn().mockResolvedValue(0),
      first: jest.fn().mockReturnThis(),
      nth: jest.fn().mockReturnThis(),
      locator: jest.fn().mockReturnThis(),
      evaluate: jest.fn().mockResolvedValue(''),
    };
    const formFrame = {
      locator: jest.fn((selector: string) => {
        if (selector === '#attachment-picker') {
          return { first: () => triggerLocator };
        }
        if (selector === 'input[type="file"]') {
          return {
            count: jest.fn().mockResolvedValue(0),
            first: jest.fn().mockReturnValue(emptyLocator),
          };
        }
        return emptyLocator;
      }),
      evaluate: jest.fn((_fn?: any, arg?: any) => {
        if (arg?.executionInput?.hints) {
          return Promise.resolve('#attachment-picker');
        }
        return Promise.resolve(null);
      }),
      url: jest.fn(() => 'https://example.com/form-frame'),
    };
    const dialogFrame = {
      locator: jest.fn((selector: string) => {
        if (selector === 'input[type="file"]') {
          return {
            count: jest.fn().mockResolvedValue(1),
            first: jest.fn().mockReturnValue(dialogInputLocator),
          };
        }
        if (selector === '#confirm-upload') {
          return { first: () => confirmLocator };
        }
        return emptyLocator;
      }),
      evaluate: jest.fn((_fn?: any, arg?: any) => {
        if (arg?.scriptSource && String(arg.scriptSource).includes('hasUploadSemantics')) {
          return Promise.resolve({
            title: '上传本地文件',
            bodyPreview: '选择您要上传的文件 添加 确定 取消',
            hasUploadSemantics: true,
          });
        }
        if (arg?.scriptSource && String(arg.scriptSource).includes('button, a, input[type="button"]')) {
          return Promise.resolve('#confirm-upload');
        }
        return Promise.resolve(null);
      }),
      url: jest.fn(() => 'https://example.com/fileUpload.do?id=1'),
    };
    const mainFrame = {};
    const page = {
      locator: jest.fn((selector: string) => {
        if (selector === 'input[type="file"]') {
          return {
            count: jest.fn().mockResolvedValue(0),
            first: jest.fn().mockReturnValue(emptyLocator),
          };
        }
        return emptyLocator;
      }),
      getByLabel: jest.fn(() => emptyLocator),
      waitForTimeout: jest.fn().mockResolvedValue(undefined),
      frames: jest.fn(() => [mainFrame, formFrame, dialogFrame]),
      mainFrame: jest.fn(() => mainFrame),
    };

    (engine as any).sessions.set('session-upload-dialog', {
      browser: {},
      context: {},
      page,
    });

    const tab = {
      uploads: [],
      extractedValues: {},
    } as any;

    await engine.upload(
      { sessionId: 'session-upload-dialog' } as any,
      tab,
      {
        ref: 'upload-dialog',
        role: 'upload',
        fieldKey: 'field_3',
        label: '材料附件',
        targetHints: [
          { kind: 'text', value: '材料附件' },
          { kind: 'url', value: 'https://example.com/form-frame', label: 'scope:frame' },
        ],
      } as any,
      '/tmp/test-upload.pdf',
    );

    expect(triggerLocator.click).toHaveBeenCalled();
    expect(dialogInputLocator.setInputFiles).toHaveBeenCalledWith(['/tmp/test-upload.pdf']);
    expect(confirmLocator.click).toHaveBeenCalled();
    expect((tab.extractedValues as any).fieldOutcomes.field_3.state).toBe('upload_attached');
    expect((tab.extractedValues as any).attachmentFieldMap).toBeUndefined();
  });

  it('does not accept a unique file input as upload target when it lacks attachment semantics', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const uploadNode: any = {
      nodeType: 1,
      tagName: 'INPUT',
      type: 'file',
      name: 'field0001',
      id: 'field0001',
      getAttribute: (attr: string) => {
        if (attr === 'type') return 'file';
        if (attr === 'name') return 'field0001';
        if (attr === 'id') return 'field0001';
        return '';
      },
      parentElement: { textContent: '制单日期' },
      closest: () => ({ textContent: '制单日期' }),
      previousElementSibling: { textContent: '制单日期' },
      nextElementSibling: { textContent: '' },
    };
    const fileLocator = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn((fn: any) => Promise.resolve(fn(uploadNode))),
      setInputFiles: jest.fn().mockResolvedValue(undefined),
    };
    const emptyLocator = {
      count: jest.fn().mockResolvedValue(0),
      first: jest.fn().mockReturnThis(),
      nth: jest.fn().mockReturnThis(),
      evaluate: jest.fn().mockResolvedValue(''),
    };
    const page = {
      locator: jest.fn((selector: string) => {
        if (selector === 'input[type="file"]') {
          return {
            count: jest.fn().mockResolvedValue(1),
            nth: jest.fn().mockReturnValue(fileLocator),
            first: jest.fn().mockReturnValue(fileLocator),
          };
        }
        return emptyLocator;
      }),
      getByLabel: jest.fn(() => emptyLocator),
      evaluate: jest.fn().mockResolvedValue([]),
      waitForTimeout: jest.fn().mockResolvedValue(undefined),
      frames: jest.fn(() => []),
      mainFrame: jest.fn(() => ({})),
    };

    (engine as any).sessions.set('session-upload-guard', {
      browser: {},
      context: {},
      page,
    });

    await expect(engine.upload(
      { sessionId: 'session-upload-guard' } as any,
      { uploads: [], extractedValues: {} } as any,
      {
        ref: 'upload-guard',
        role: 'upload',
        fieldKey: 'field_2',
        label: '用印附件',
      } as any,
      '/tmp/guard.pdf',
    )).rejects.toThrow(/Unable to resolve upload locator/);
  });

  it('merges accessible child-frame captures into the page snapshot', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const mainFrame = {};
    const childFrame = {
      evaluate: jest.fn().mockResolvedValue({
        title: 'Frame Form',
        url: 'https://example.com/frame/form',
        regions: [],
        forms: [],
        tables: [],
        dialogs: [],
        importantTexts: ['Frame Form'],
        interactiveElements: [
          {
            ref: 'frame-e1',
            role: 'input',
            selector: '[name="frame_field"]',
            label: 'Frame 字段',
          },
        ],
      }),
      url: jest.fn(() => 'https://example.com/frame/form'),
    };
    const page = {
      evaluate: jest.fn().mockResolvedValue({
        title: 'Main Page',
        url: 'https://example.com/main',
        regions: [],
        forms: [],
        tables: [],
        dialogs: [],
        importantTexts: ['Main Page'],
        interactiveElements: [
          {
            ref: 'main-e1',
            role: 'button',
            selector: '#submit',
            label: '提交',
          },
        ],
      }),
      frames: jest.fn(() => [mainFrame, childFrame]),
      mainFrame: jest.fn(() => mainFrame),
    };

    (engine as any).sessions.set('session-capture-frame', {
      browser: {},
      context: {},
      page,
    });

    const capture = await engine.capturePage(
      { sessionId: 'session-capture-frame' } as any,
      { artifacts: {} } as any,
    );

    expect(capture?.interactiveElements).toEqual(expect.arrayContaining([
      expect.objectContaining({
        selector: '[name="frame_field"]',
        regionId: 'frame-1',
        targetHints: expect.arrayContaining([
          expect.objectContaining({
            kind: 'url',
            value: 'https://example.com/frame/form',
            label: 'scope:frame',
          }),
        ]),
      }),
    ]));
    expect(capture?.regions).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'frame-1',
        summary: 'https://example.com/frame/form',
      }),
    ]));
  });

  it('prefers the scoped frame locator before checking the main page', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();
    const mainFrame = {};
    const childTextLocator = {
      count: jest.fn().mockResolvedValue(1),
      click: jest.fn().mockResolvedValue(undefined),
    };
    const childFrame = {
      getByText: jest.fn(() => ({
        first: () => childTextLocator,
      })),
      url: jest.fn(() => 'https://example.com/frame/send'),
    };
    const page = {
      getByText: jest.fn(() => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(1),
          click: jest.fn().mockResolvedValue(undefined),
        }),
      })),
      frames: jest.fn(() => [mainFrame, childFrame]),
      mainFrame: jest.fn(() => mainFrame),
    };

    (engine as any).sessions.set('session-frame-click', {
      browser: {},
      context: {},
      page,
    });

    await engine.click(
      { sessionId: 'session-frame-click' } as any,
      { artifacts: {} } as any,
      {
        ref: 'frame-send',
        role: 'button',
        text: '发送',
        targetHints: [
          {
            kind: 'url',
            value: 'https://example.com/frame/send',
            label: 'scope:frame',
          },
        ],
      } as any,
      { kind: 'text', value: '发送' } as any,
    );

    expect(childFrame.getByText).toHaveBeenCalledWith('发送', { exact: false });
    expect(childTextLocator.click).toHaveBeenCalled();
    expect(page.getByText).not.toHaveBeenCalled();
  });

  it('infers nearby controls even when page constructors break instanceof checks', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();

    const createElement = (
      tagName: string,
      options: {
        id?: string;
        textContent?: string;
        className?: string;
        attributes?: Record<string, string>;
        type?: string;
        control?: any;
      } = {},
    ) => {
      const element: any = {
        nodeType: 1,
        tagName: tagName.toUpperCase(),
        id: options.id || '',
        textContent: options.textContent || '',
        className: options.className || '',
        parentElement: null,
        previousElementSibling: null,
        nextElementSibling: null,
        children: [] as any[],
        control: options.control,
        matches(selector: string) {
          return selector.split(',').some((item) => {
            const candidate = item.trim();
            if (!candidate) {
              return false;
            }
            if (candidate === tagName.toLowerCase()) {
              return true;
            }
            if (candidate === '[role="textbox"]') {
              return this.getAttribute('role') === 'textbox';
            }
            if (candidate === '[contenteditable="true"]') {
              return this.getAttribute('contenteditable') === 'true';
            }
            if (candidate === 'textarea') {
              return tagName.toLowerCase() === 'textarea';
            }
            if (candidate.startsWith('input')) {
              if (tagName.toLowerCase() !== 'input') {
                return false;
              }
              const hiddenBlocked = candidate.includes(':not([type="hidden"])') && this.type === 'hidden';
              const fileBlocked = candidate.includes(':not([type="file"])') && this.type === 'file';
              const checkboxRequired = candidate.includes('[type="checkbox"]') && this.type !== 'checkbox';
              const radioRequired = candidate.includes('[type="radio"]') && this.type !== 'radio';
              return !hiddenBlocked && !fileBlocked && !checkboxRequired && !radioRequired;
            }
            return false;
          });
        },
        getAttribute(name: string) {
          if (name === 'id') {
            return this.id || null;
          }
          if (name === 'class') {
            return this.className || null;
          }
          if (name === 'type') {
            return this.type || null;
          }
          return options.attributes?.[name] ?? null;
        },
        hasAttribute(name: string) {
          return this.getAttribute(name) !== null;
        },
        getBoundingClientRect() {
          const left = tagName.toLowerCase() === 'textarea' ? 220 : 20;
          const top = tagName.toLowerCase() === 'textarea' ? 20 : 12;
          return { left, top, width: 180, height: 40, x: left, y: top };
        },
        closest(selector: string) {
          let current: any = this;
          while (current) {
            if (current.matches?.(selector)) {
              return current;
            }
            current = current.parentElement;
          }
          return null;
        },
        contains(target: any) {
          let current = target;
          while (current) {
            if (current === this) {
              return true;
            }
            current = current.parentElement;
          }
          return false;
        },
        querySelector(selector: string) {
          return this.querySelectorAll(selector)[0] || null;
        },
        querySelectorAll(selector: string) {
          const results: any[] = [];
          const visit = (node: any) => {
            for (const child of node.children || []) {
              if (child.matches?.(selector)) {
                results.push(child);
              }
              visit(child);
            }
          };
          visit(this);
          return results;
        },
      };

      Object.defineProperty(element, 'classList', {
        get() {
          return String(element.className || '')
            .split(/\s+/g)
            .map((token) => token.trim())
            .filter(Boolean);
        },
      });

      if (options.type) {
        element.type = options.type;
      }

      return element;
    };

    const appendChild = (parent: any, child: any) => {
      const previous = parent.children[parent.children.length - 1] || null;
      child.parentElement = parent;
      child.previousElementSibling = previous;
      if (previous) {
        previous.nextElementSibling = child;
      }
      child.nextElementSibling = null;
      parent.children.push(child);
    };

    const table = createElement('table');
    const row = createElement('tr');
    const labelCell = createElement('td');
    const valueCell = createElement('td');
    const label = createElement('font', { textContent: '请假事由' });
    const textarea = createElement('textarea', { id: 'field0004', className: 'cap4-textarea|polluted' });

    appendChild(table, row);
    appendChild(row, labelCell);
    appendChild(row, valueCell);
    appendChild(labelCell, label);
    appendChild(valueCell, textarea);

    const allNodes = [table, row, labelCell, valueCell, label, textarea];
    const documentStub = {
      querySelectorAll(selector: string) {
        return allNodes.filter((node) => node.matches?.(selector));
      },
    };

    const scope = {
      evaluate: jest.fn(async (fn: any, arg: any) => {
        const previousWindow = (global as any).window;
        const previousDocument = (global as any).document;
        const previousElement = (global as any).Element;
        const previousInput = (global as any).HTMLInputElement;
        const previousLabel = (global as any).HTMLLabelElement;

        (global as any).window = {
          getComputedStyle: () => ({
            display: 'block',
            visibility: 'visible',
            opacity: '1',
          }),
        };
        (global as any).document = documentStub;
        (global as any).Element = function BrokenElement() {};
        (global as any).HTMLInputElement = function BrokenInput() {};
        (global as any).HTMLLabelElement = function BrokenLabel() {};

        try {
          return fn(arg);
        } finally {
          (global as any).window = previousWindow;
          (global as any).document = previousDocument;
          (global as any).Element = previousElement;
          (global as any).HTMLInputElement = previousInput;
          (global as any).HTMLLabelElement = previousLabel;
        }
      }),
      locator: jest.fn((selector: string) => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(selector === '#field0004' ? 1 : 0),
        }),
      })),
    };

    const selector = await (engine as any).findInferredControlLocator(
      [{ scope, description: 'page' }],
      'editable',
      ['请假事由'],
    );

    expect(scope.evaluate).toHaveBeenCalled();
    expect(scope.locator).toHaveBeenCalledWith('#field0004');
    expect(selector).toBeTruthy();
  });

  it('matches semantic date aliases against control attributes when visible labels differ from page field names', async () => {
    const engine = new PlaywrightBrowserEngineAdapter();

    const createElement = (
      tagName: string,
      options: {
        id?: string;
        textContent?: string;
        className?: string;
        attributes?: Record<string, string>;
        type?: string;
      } = {},
    ) => {
      const element: any = {
        nodeType: 1,
        tagName: tagName.toUpperCase(),
        id: options.id || '',
        textContent: options.textContent || '',
        className: options.className || '',
        parentElement: null,
        previousElementSibling: null,
        nextElementSibling: null,
        children: [] as any[],
        type: options.type || '',
        matches(selector: string) {
          return selector.split(',').some((item) => {
            const candidate = item.trim();
            if (!candidate) {
              return false;
            }
            if (candidate === 'tr') {
              return tagName.toLowerCase() === 'tr';
            }
            if (candidate === 'td' || candidate === 'th') {
              return tagName.toLowerCase() === candidate;
            }
            if (candidate === 'font') {
              return tagName.toLowerCase() === 'font';
            }
            if (candidate === 'textarea') {
              return tagName.toLowerCase() === 'textarea';
            }
            if (candidate.startsWith('input')) {
              if (tagName.toLowerCase() !== 'input') {
                return false;
              }
              const hiddenBlocked = candidate.includes(':not([type="hidden"])') && this.type === 'hidden';
              const fileBlocked = candidate.includes(':not([type="file"])') && this.type === 'file';
              return !hiddenBlocked && !fileBlocked;
            }
            if (candidate === '[role="textbox"]') {
              return this.getAttribute('role') === 'textbox';
            }
            if (candidate === '[contenteditable="true"]') {
              return this.getAttribute('contenteditable') === 'true';
            }
            return false;
          });
        },
        getAttribute(name: string) {
          if (name === 'id') {
            return this.id || null;
          }
          if (name === 'class') {
            return this.className || null;
          }
          if (name === 'type') {
            return this.type || null;
          }
          return options.attributes?.[name] ?? null;
        },
        hasAttribute(name: string) {
          return this.getAttribute(name) !== null;
        },
        getBoundingClientRect() {
          const left = tagName.toLowerCase() === 'input' ? 220 : 20;
          const top = tagName.toLowerCase() === 'input' ? 20 : 12;
          return { left, top, width: 180, height: 40, x: left, y: top };
        },
        closest(selector: string) {
          let current: any = this;
          while (current) {
            if (current.matches?.(selector)) {
              return current;
            }
            current = current.parentElement;
          }
          return null;
        },
        contains(target: any) {
          let current = target;
          while (current) {
            if (current === this) {
              return true;
            }
            current = current.parentElement;
          }
          return false;
        },
        querySelector(selector: string) {
          return this.querySelectorAll(selector)[0] || null;
        },
        querySelectorAll(selector: string) {
          const results: any[] = [];
          const visit = (node: any) => {
            for (const child of node.children || []) {
              if (child.matches?.(selector)) {
                results.push(child);
              }
              visit(child);
            }
          };
          visit(this);
          return results;
        },
      };

      Object.defineProperty(element, 'classList', {
        get() {
          return String(element.className || '')
            .split(/\s+/g)
            .map((token) => token.trim())
            .filter(Boolean);
        },
      });

      return element;
    };

    const appendChild = (parent: any, child: any) => {
      const previous = parent.children[parent.children.length - 1] || null;
      child.parentElement = parent;
      child.previousElementSibling = previous;
      if (previous) {
        previous.nextElementSibling = child;
      }
      child.nextElementSibling = null;
      parent.children.push(child);
    };

    const table = createElement('table');
    const row = createElement('tr');
    const labelCell = createElement('td', { textContent: '请假时间：--' });
    const valueCell = createElement('td');
    const label = createElement('font', { textContent: '请假时间：' });
    const input = createElement('input', {
      id: 'field0005',
      type: 'text',
      attributes: {
        validate: 'name:\"请假开始时间\",fieldType:\"TIMESTAMP\",notNull:true',
      },
    });

    appendChild(table, row);
    appendChild(row, labelCell);
    appendChild(row, valueCell);
    appendChild(labelCell, label);
    appendChild(valueCell, input);

    const allNodes = [table, row, labelCell, valueCell, label, input];
    const documentStub = {
      querySelectorAll(selector: string) {
        return allNodes.filter((node) => node.matches?.(selector));
      },
    };

    const scope = {
      evaluate: jest.fn(async (fn: any, arg: any) => {
        const previousWindow = (global as any).window;
        const previousDocument = (global as any).document;
        const previousElement = (global as any).Element;
        const previousInput = (global as any).HTMLInputElement;
        const previousLabel = (global as any).HTMLLabelElement;

        (global as any).window = {
          getComputedStyle: () => ({
            display: 'block',
            visibility: 'visible',
            opacity: '1',
          }),
        };
        (global as any).document = documentStub;
        (global as any).Element = function BrokenElement() {};
        (global as any).HTMLInputElement = function BrokenInput() {};
        (global as any).HTMLLabelElement = function BrokenLabel() {};

        try {
          return fn(arg);
        } finally {
          (global as any).window = previousWindow;
          (global as any).document = previousDocument;
          (global as any).Element = previousElement;
          (global as any).HTMLInputElement = previousInput;
          (global as any).HTMLLabelElement = previousLabel;
        }
      }),
      locator: jest.fn((selector: string) => ({
        first: () => ({
          count: jest.fn().mockResolvedValue(selector === '#field0005' ? 1 : 0),
        }),
      })),
    };

    const selector = await (engine as any).findInferredControlLocator(
      [{ scope, description: 'page' }],
      'editable',
      ['开始日期'],
    );

    expect(scope.locator).toHaveBeenCalledWith('#field0005');
    expect(selector).toBeTruthy();
  });
});
