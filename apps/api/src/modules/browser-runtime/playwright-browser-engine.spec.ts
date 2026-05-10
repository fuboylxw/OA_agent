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
    const uploadLocator = {
      setInputFiles: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn().mockResolvedValue(''),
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
    const uploadLocator = {
      setInputFiles: jest.fn().mockResolvedValue(undefined),
      evaluate: jest.fn().mockResolvedValue(''),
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
