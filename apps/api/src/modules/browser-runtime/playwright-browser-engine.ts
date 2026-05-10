import * as path from 'path';
import type { BrowserSnapshotElement, PageTargetDefinition } from '@uniflow/shared-types';
import { BrowserUploadLocatorInferenceEngine } from '@uniflow/compat-engine';
import type {
  BrowserFieldOutcome,
  BrowserPageCapture,
  BrowserSessionRecord,
  BrowserTabRecord,
} from './browser-runtime.types';
import type { BrowserEngineAdapter } from './browser-engine-adapter';
import { PngImageTemplateMatcher } from './png-image-template-matcher';

interface PlaywrightSessionState {
  browser: any;
  context: any;
  page: any;
}

interface PlaywrightLocatorScope {
  scope: any;
  description: string;
}

interface UploadLocatorMatch {
  locator: any;
  requestFieldName?: string;
}

interface UploadLocatorCandidateMatch extends UploadLocatorMatch {
  candidateId: string;
  scopeDescription: string;
  scopeUrl?: string;
  inputName?: string;
  inputId?: string;
  directMeta?: string;
  nearbyText?: string;
  fileInputCountInScope?: number;
}

type LocatorIntent = 'generic' | 'editable' | 'selectable' | 'toggle';

interface LocatorControlDescriptor {
  tagName: string;
  role: string;
  type: string;
  className: string;
  ariaChecked: string;
  ariaHaspopup: string;
  contenteditable: string;
  disabled: boolean;
  readonly: boolean;
  visible: boolean;
  componentType?: string;
}

const CAPTURE_PAGE_SCRIPT = String.raw`
(() => {
  function isElementNode(node) {
    return Boolean(node)
      && typeof node === 'object'
      && Number(node.nodeType) === 1
      && typeof node.tagName === 'string';
  }

  function classTokensOf(node) {
    if (!isElementNode(node)) {
      return [];
    }

    const className = typeof node.className === 'string'
      ? node.className
      : (typeof node.getAttribute === 'function' ? String(node.getAttribute('class') || '') : '');

    return className
      .split(/\s+/g)
      .map((token) => token.trim())
      .filter(Boolean);
  }

  function textOf(node) {
    return (node && node.textContent ? node.textContent : '').replace(/\s+/g, ' ').trim();
  }

  function parseValidateName(value) {
    const raw = String(value || '');
    const matched = raw.match(/name:\s*"?([^",}]+)"?/i);
    return matched && matched[1] ? matched[1].trim() : '';
  }

  function fieldContainerOf(node) {
    if (!isElementNode(node)) {
      return null;
    }

    let current = node;
    let depth = 0;
    while (current && depth < 8) {
      const tag = current.tagName.toLowerCase();
      const validateName = typeof current.getAttribute === 'function'
        ? parseValidateName(current.getAttribute('validate'))
        : '';
      const id = typeof current.getAttribute === 'function'
        ? String(current.getAttribute('id') || '')
        : '';
      const name = typeof current.getAttribute === 'function'
        ? String(current.getAttribute('name') || '')
        : '';
      const tokens = classTokensOf(current).map((token) => token.toLowerCase());
      if (
        validateName
        || id
        || name
        || ['td', 'th', 'tr', 'li', 'section', 'fieldset'].includes(tag)
        || tokens.some((token) =>
          token.includes('field')
          || token.includes('item')
          || token.includes('cell')
          || token.includes('row')
          || token.includes('group')
          || token.includes('form')
        )
      ) {
        return current;
      }
      current = current.parentElement;
      depth += 1;
    }

    return node.parentElement || null;
  }

  function fieldKeyOf(node) {
    if (!isElementNode(node)) {
      return undefined;
    }

    const directName = node.getAttribute('name') || node.getAttribute('id') || '';
    if (directName.trim()) {
      return directName.trim();
    }

    const container = fieldContainerOf(node);
    if (!container) {
      return undefined;
    }

    const validateName = parseValidateName(container.getAttribute ? container.getAttribute('validate') : '');
    if (validateName) {
      return validateName;
    }

    const containerName = container.getAttribute ? (container.getAttribute('name') || container.getAttribute('id') || '') : '';
    return containerName.trim() || undefined;
  }

  function labelOf(node) {
    if (!isElementNode(node)) {
      return undefined;
    }

    const normalizeLabel = (value) => {
      const text = textOf(value);
      if (!text) {
        return '';
      }
      return text.length > 180 ? text.slice(0, 180) : text;
    };

    const explicit = node.id
      ? document.querySelector('label[for="' + node.id + '"]')
      : null;
    const closestLabel = node.closest('label');
    const container = fieldContainerOf(node);
    const cell = node.closest('td, th');
    const row = node.closest('tr');
    const validateName = parseValidateName(typeof node.getAttribute === 'function' ? node.getAttribute('validate') : '');

    const candidates = [
      normalizeLabel(explicit),
      normalizeLabel(closestLabel),
      normalizeLabel(node.getAttribute('aria-label')),
      normalizeLabel(node.getAttribute('title')),
      normalizeLabel(node.getAttribute('placeholder')),
      validateName,
      normalizeLabel(container ? container.querySelector('label, legend, dt, th, strong, b, pre') : null),
      normalizeLabel(cell ? cell.previousElementSibling : null),
      normalizeLabel(cell ? cell.nextElementSibling : null),
      normalizeLabel(row ? row.querySelector('th, td, pre, label, strong, b') : null),
      normalizeLabel(container ? container.previousElementSibling : null),
      normalizeLabel(container ? container.nextElementSibling : null),
    ].filter(Boolean);

    return candidates[0] || undefined;
  }

  function isVisible(node) {
    if (!isElementNode(node)) {
      return false;
    }

    const style = window.getComputedStyle(node);
    if (
      style.display === 'none'
      || style.visibility === 'hidden'
      || style.visibility === 'collapse'
      || style.opacity === '0'
    ) {
      return false;
    }

    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function cssPath(node) {
    if (!isElementNode(node)) {
      return undefined;
    }

    if (node.id) {
      return '#' + node.id;
    }

    const parts = [];
    let current = node;
    while (current && parts.length < 5) {
      let selector = current.tagName.toLowerCase();
      const tokens = classTokensOf(current)
        .filter((token) => /^[A-Za-z0-9_-]+$/.test(token))
        .slice(0, 2);
      if (tokens.length > 0) {
        selector += '.' + tokens.join('.');
      } else if (current.parentElement) {
        const siblings = Array.from(current.parentElement.children).filter((item) => item.tagName === current.tagName);
        const index = siblings.indexOf(current) + 1;
        selector += ':nth-of-type(' + index + ')';
      }
      parts.unshift(selector);
      current = current.parentElement;
    }
    return parts.join(' > ');
  }

  function roleOf(node) {
    const tag = node.tagName.toLowerCase();
    const role = node.getAttribute('role') || '';
    const ariaChecked = String(node.getAttribute('aria-checked') || '').trim().toLowerCase();
    const tokens = classTokensOf(node).map((token) => token.toLowerCase());
    if (tag === 'button' || role === 'button') return 'button';
    if (tag === 'a' || role === 'link') return 'link';
    if (tag === 'select') return 'select';
    if (tag === 'textarea') return 'textarea';
    if (role === 'checkbox' || ariaChecked) return 'checkbox';
    if (role === 'radio') return 'radio';
    if (tag === 'input') {
      const type = (node.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'file') return 'upload';
      return 'input';
    }
    if (tokens.some((token) => token.includes('radio'))) return 'radio';
    if (tokens.some((token) =>
      token.includes('checkbox')
      || token.includes('choice')
      || token.includes('option')
      || token.includes('toggle')
    )) return 'checkbox';
    return 'unknown';
  }

  function imageHints(node) {
    const directImage = node.tagName.toLowerCase() === 'img'
      ? node
      : node.querySelector('img');

    if (!directImage) {
      return [];
    }

    const src = (directImage.getAttribute('src') || '').trim();
    const filename = src.split('/').pop() || src;
    const alt = (directImage.getAttribute('alt') || directImage.getAttribute('title') || '').trim();
    return [{
      kind: 'image',
      value: filename || alt || 'image-target',
      label: alt || undefined,
      imageUrl: src || undefined,
    }];
  }

  function importantTexts() {
    const candidates = Array.from(document.querySelectorAll('h1, h2, h3, [role="heading"], .title, .ant-page-header-heading-title'))
      .filter((node) => isVisible(node))
      .map((node) => textOf(node))
      .filter(Boolean);
    return Array.from(new Set(candidates)).slice(0, 20);
  }

  function forms() {
    return Array.from(document.querySelectorAll('form'))
      .filter((form) => isVisible(form))
      .slice(0, 10)
      .map((form, index) => ({
        id: form.id || 'form-' + (index + 1),
        name: form.getAttribute('name') || textOf(form.querySelector('legend, h1, h2, h3')) || '表单' + (index + 1),
        fields: Array.from(form.querySelectorAll('input, select, textarea'))
          .filter((field) => isVisible(field))
          .slice(0, 40)
          .map((field) => ({
            label: textOf(field.closest('label') || (field.parentElement ? field.parentElement.querySelector('label') : null)) || undefined,
            fieldKey: field.getAttribute('name') || field.getAttribute('id') || undefined,
            required: field.hasAttribute('required'),
            selector: cssPath(field),
          })),
      }));
  }

  function regions() {
    const regionDefs = [
      { selector: 'header', id: 'header', role: 'header', name: 'Header' },
      { selector: 'nav, [role="navigation"]', id: 'navigation', role: 'navigation', name: 'Navigation' },
      { selector: 'main, [role="main"]', id: 'main', role: 'main', name: 'Main' },
      { selector: 'aside', id: 'sidebar', role: 'sidebar', name: 'Sidebar' },
      { selector: 'footer', id: 'footer', role: 'footer', name: 'Footer' },
      { selector: 'dialog, [role="dialog"], .ant-modal-root, .el-dialog', id: 'dialog', role: 'dialog', name: 'Dialog' },
    ];

    return regionDefs.map((definition) => {
      const node = document.querySelector(definition.selector);
      if (!node || !isVisible(node)) {
        return null;
      }
      const interactiveChildren = Array.from(
        node.querySelectorAll('button, a, input, select, textarea, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [aria-checked], [contenteditable="true"], [onclick], [class*="checkbox"], [class*="radio"]')
      )
        .filter((item) => isVisible(item))
        .map((item) => cssPath(item))
        .filter(Boolean);
      return {
        id: definition.id,
        role: definition.role,
        name: definition.name,
        summary: textOf(node).slice(0, 120) || undefined,
        elementSelectors: interactiveChildren,
      };
    }).filter(Boolean);
  }

  const elements = Array.from(
    document.querySelectorAll('button, a, input, select, textarea, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [aria-checked], [contenteditable="true"], [onclick], [class*="checkbox"], [class*="radio"]')
  )
    .filter((node) => isVisible(node))
    .slice(0, 240)
    .map((node) => {
      const selector = cssPath(node);
      const tag = node.tagName.toLowerCase();
      const label = labelOf(node);
      const text = textOf(node) || undefined;
      const href = tag === 'a' ? (node.getAttribute('href') || undefined) : undefined;
      const fieldKey = fieldKeyOf(node);
      const rect = node.getBoundingClientRect();
      return {
        role: roleOf(node),
        text,
        label,
        fieldKey,
        selector,
        href,
        required: node.hasAttribute('required'),
        disabled: Boolean(node.disabled) || node.getAttribute('aria-disabled') === 'true',
        value: 'value' in node ? String(node.value || '') : undefined,
        bounds: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
        targetHints: imageHints(node),
      };
    });

  return {
    title: document.title,
    url: window.location.href,
    regions: regions(),
    forms: forms(),
    dialogs: Array.from(document.querySelectorAll('dialog, [role="dialog"], .ant-modal-root, .el-dialog'))
      .filter((node) => isVisible(node))
      .slice(0, 10)
      .map((node, index) => ({
        id: node.id || 'dialog-' + (index + 1),
        title: textOf(node.querySelector('h1, h2, h3, .ant-modal-title, .el-dialog__title')) || '弹窗' + (index + 1),
        summary: textOf(node).slice(0, 120) || undefined,
      })),
    tables: Array.from(document.querySelectorAll('table'))
      .filter((node) => isVisible(node))
      .slice(0, 10)
      .map((node, index) => ({
        id: node.id || 'table-' + (index + 1),
        name: textOf(node.querySelector('caption, thead')) || '表格' + (index + 1),
        summary: textOf(node).slice(0, 120) || undefined,
      })),
    importantTexts: importantTexts(),
    interactiveElements: elements,
  };
})()
`;

export class PlaywrightBrowserEngineAdapter implements BrowserEngineAdapter {
  readonly provider = 'playwright';
  private readonly sessions = new Map<string, PlaywrightSessionState>();
  private readonly pngTemplateMatcher = new PngImageTemplateMatcher();
  private readonly uploadLocatorInference = new BrowserUploadLocatorInferenceEngine();

  async initialize(session: BrowserSessionRecord, tab: BrowserTabRecord) {
    const state = await this.ensureSession(session);
    if (tab.url && tab.url !== 'about:blank') {
      await state.page.goto(tab.url, { waitUntil: 'domcontentloaded' });
      await this.syncPageState(state, tab);
    }
  }

  async dispose(session: BrowserSessionRecord) {
    const state = this.sessions.get(session.sessionId);
    if (!state) {
      return;
    }

    await state.context?.close?.().catch(() => undefined);
    await state.browser?.close?.().catch(() => undefined);
    this.sessions.delete(session.sessionId);
  }

  async capturePage(session: BrowserSessionRecord, _tab: BrowserTabRecord): Promise<BrowserPageCapture | undefined> {
    const state = await this.ensureSession(session);
    const pageCapture = await this.captureScope(state.page);
    const mainFrame = typeof state.page.mainFrame === 'function'
      ? state.page.mainFrame()
      : undefined;
    const frameCaptures: Array<{ regionId: string; url: string; capture: BrowserPageCapture }> = [];

    if (typeof state.page.frames === 'function') {
      let frameIndex = 0;
      for (const frame of state.page.frames()) {
        if (!frame || frame === mainFrame) {
          continue;
        }

        const capture = await this.captureScope(frame).catch(() => undefined);
        if (!capture) {
          continue;
        }

        frameIndex += 1;
        frameCaptures.push({
          regionId: `frame-${frameIndex}`,
          url: typeof frame.url === 'function' ? frame.url() : '',
          capture,
        });
      }
    }

    return this.mergeCapturedScopes(pageCapture, frameCaptures);
  }

  async stabilize(session: BrowserSessionRecord, tab: BrowserTabRecord, timeoutMs?: number) {
    const state = await this.ensureSession(session);
    await this.syncPageState(state, tab, timeoutMs);
  }

  async navigate(session: BrowserSessionRecord, tab: BrowserTabRecord, url: string) {
    const state = await this.ensureSession(session);
    await state.page.goto(url, { waitUntil: 'domcontentloaded' });
    await this.syncPageState(state, tab, undefined, true);
    tab.pageVersion += 1;
  }

  async input(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
    value: any,
  ): Promise<BrowserFieldOutcome> {
    const locator = await this.resolveLocator(session, element, 'editable');
    const descriptor = await this.describeLocatorControl(locator);
    if (!this.descriptorSupportsIntent(descriptor, 'editable')) {
      const fieldOutcome = this.buildNonEditableFieldOutcome(descriptor);
      this.recordFieldOutcome(tab, element, fieldOutcome);
      return fieldOutcome;
    }
    const normalizedValue = await this.normalizeInputValue(locator, value);
    await locator.fill(normalizedValue);
    if (element?.fieldKey) {
      tab.formValues[element.fieldKey] = value;
    }
    const fieldOutcome: BrowserFieldOutcome = {
      state: 'filled',
      controlRole: descriptor?.role || undefined,
      controlType: descriptor?.type || descriptor?.tagName || undefined,
    };
    this.recordFieldOutcome(tab, element, fieldOutcome);
    return fieldOutcome;
  }

  async select(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
    value: any,
  ): Promise<BrowserFieldOutcome> {
    const desiredChoices = this.normalizeChoiceValues(value);
    if (desiredChoices.length > 0) {
      const selectedFromCapture = await this.trySelectChoiceOptionsFromCapturedElements(
        session,
        tab,
        element,
        desiredChoices,
      );
      if (selectedFromCapture) {
        if (element?.fieldKey) {
          tab.formValues[element.fieldKey] = value;
        }
        const fieldOutcome: BrowserFieldOutcome = { state: 'choice_selected' };
        this.recordFieldOutcome(tab, element, fieldOutcome);
        return fieldOutcome;
      }
    }
    const shouldTryAnchoredChoiceGroup = desiredChoices.length > 0
      && Boolean(element);
    if (shouldTryAnchoredChoiceGroup) {
      const selectedNearAnchor = await this.trySelectChoiceOptionsNearAnchor(
        session,
        element,
        desiredChoices,
      );
      if (selectedNearAnchor) {
        if (element?.fieldKey) {
          tab.formValues[element.fieldKey] = value;
        }
        const fieldOutcome: BrowserFieldOutcome = { state: 'choice_selected' };
        this.recordFieldOutcome(tab, element, fieldOutcome);
        return fieldOutcome;
      }
    }
    if (desiredChoices.length > 0) {
      const selectedByValue = await this.trySelectChoiceOptionsByValue(
        session,
        element,
        desiredChoices,
      );
      if (selectedByValue) {
        if (element?.fieldKey) {
          tab.formValues[element.fieldKey] = value;
        }
        const fieldOutcome: BrowserFieldOutcome = { state: 'choice_selected' };
        this.recordFieldOutcome(tab, element, fieldOutcome);
        return fieldOutcome;
      }
    }

    const intent = element?.role === 'checkbox' || element?.role === 'radio'
      ? 'toggle'
      : 'selectable';
    const locator = await this.resolveLocator(session, element, intent);
    if (desiredChoices.length > 0) {
      const selectedInsideResolvedContainer = await this.trySelectChoiceOptionsWithinResolvedContainer(
        locator,
        desiredChoices,
      );
      if (selectedInsideResolvedContainer) {
        if (element?.fieldKey) {
          tab.formValues[element.fieldKey] = value;
        }
        const fieldOutcome: BrowserFieldOutcome = { state: 'choice_selected' };
        this.recordFieldOutcome(tab, element, fieldOutcome);
        return fieldOutcome;
      }
    }
    if (intent === 'toggle') {
      await this.selectToggleWithFallback(locator, value);
    } else {
      await this.selectOptionWithFallback(locator, String(value ?? ''));
    }
    if (element?.fieldKey) {
      tab.formValues[element.fieldKey] = value;
    }
    const descriptor = await this.describeLocatorControl(locator);
    const fieldOutcome: BrowserFieldOutcome = {
      state: 'choice_selected',
      controlRole: descriptor?.role || undefined,
      controlType: descriptor?.type || descriptor?.tagName || undefined,
    };
    this.recordFieldOutcome(tab, element, fieldOutcome);
    return fieldOutcome;
  }

  async click(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
    target?: PageTargetDefinition,
  ) {
    const state = await this.ensureSession(session);
    const pixelClicked = await this.tryTemplateClick(state.page, tab, element, target);
    if (pixelClicked) {
      tab.artifacts.lastClickedRef = pixelClicked.ref;
      tab.artifacts.lastClickedLabel = pixelClicked.label || pixelClicked.text;
      return;
    }

    const locator = await this.resolveLocator(session, element);
    await locator.click();
    tab.artifacts.lastClickedRef = element?.ref;
    tab.artifacts.lastClickedLabel = element?.label || element?.text;
  }

  async upload(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
    value: any,
  ): Promise<BrowserFieldOutcome> {
    const uploadTarget = await this.resolveUploadLocator(session, element);
    const locator = uploadTarget.locator;
    const inputFiles = this.normalizeInputFiles(value);
    await locator.setInputFiles(inputFiles);
    if (element?.fieldKey && uploadTarget.requestFieldName) {
      const attachmentFieldMap = (tab.extractedValues.attachmentFieldMap
        && typeof tab.extractedValues.attachmentFieldMap === 'object')
        ? tab.extractedValues.attachmentFieldMap as Record<string, string>
        : {};
      attachmentFieldMap[element.fieldKey] = uploadTarget.requestFieldName;
      tab.extractedValues.attachmentFieldMap = attachmentFieldMap;
    }
    for (const file of inputFiles) {
      tab.uploads.push({
        fieldKey: element?.fieldKey,
        filename: typeof file === 'string' ? path.basename(file) : file.name,
      });
    }
    const fieldOutcome: BrowserFieldOutcome = { state: 'upload_attached' };
    this.recordFieldOutcome(tab, element, fieldOutcome);
    return fieldOutcome;
  }

  async extract(session: BrowserSessionRecord, tab: BrowserTabRecord, element: BrowserSnapshotElement | undefined) {
    const locator = await this.resolveLocator(session, element);
    const value = await locator.evaluate((node: Element) => {
      const tagName = node.tagName.toLowerCase();
      const readAttr = (name: string) => node.getAttribute(name) || '';

      if (tagName === 'meta') {
        return readAttr('content');
      }

      if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
        const htmlNode = node as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
        return htmlNode.value
          || readAttr('value')
          || readAttr('content')
          || node.textContent
          || '';
      }

      return readAttr('value')
        || readAttr('content')
        || readAttr('href')
        || readAttr('src')
        || node.textContent
        || '';
    }).catch(() => '');
    if (element?.fieldKey) {
      tab.extractedValues[element.fieldKey] = value;
    }
    return value;
  }

  async evaluate(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
    script: string,
    context: Record<string, any> = {},
  ) {
    const state = await this.ensureSession(session);
    const value = await this.evaluateWithNavigationRetry(state, tab, script, context);

    tab.artifacts.lastEvaluatedScript = String(script || '').slice(0, 2000);
    tab.artifacts.lastEvaluatedValue = value;
    return value;
  }

  async download(session: BrowserSessionRecord, tab: BrowserTabRecord, element: BrowserSnapshotElement | undefined) {
    const state = await this.ensureSession(session);
    const locator = await this.resolveLocator(session, element);
    const downloadPromise = state.page.waitForEvent('download', { timeout: 10000 }).catch(() => null);
    await locator.click();
    const download = await downloadPromise;
    if (!download) {
      return undefined;
    }

    const suggestedFilename = await download.suggestedFilename();
    tab.artifacts.lastDownload = suggestedFilename;
    return suggestedFilename;
  }

  async screenshot(session: BrowserSessionRecord, tab: BrowserTabRecord) {
    const state = await this.ensureSession(session);
    const outputDir = path.join(process.cwd(), 'tmp', 'browser-runtime');
    await require('fs').promises.mkdir(outputDir, { recursive: true });
    const screenshotCount = Number(tab.artifacts.screenshotCount || 0) + 1;
    tab.artifacts.screenshotCount = screenshotCount;
    const filePath = path.join(outputDir, `${session.sessionId}-${tab.pageVersion}-shot-${screenshotCount}.png`);
    await state.page.screenshot({ path: filePath, fullPage: true });
    tab.artifacts.lastScreenshot = filePath;
    return filePath;
  }

  private async ensureSession(session: BrowserSessionRecord): Promise<PlaywrightSessionState> {
    const existing = this.sessions.get(session.sessionId);
    if (existing) {
      return existing;
    }

    const playwright = require('playwright');
    const browser = await playwright.chromium.launch({
      headless: session.headless,
      executablePath: session.browserExecutablePath || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    });
    const contextOptions: Record<string, any> = {};
    const storageState = this.parseStorageState(session.storageState);
    if (storageState) {
      contextOptions.storageState = storageState;
    }
    const context = await browser.newContext(contextOptions);
    const bootstrapCookies = storageState?.cookies?.length
      ? [] as Array<Record<string, any>>
      : this.normalizeBootstrapCookies(session);
    if (bootstrapCookies.length > 0) {
      await context.addCookies(bootstrapCookies);
    }
    const page = await context.newPage();
    const created = { browser, context, page };
    this.sessions.set(session.sessionId, created);
    return created;
  }

  private async syncPageState(
    state: PlaywrightSessionState,
    tab: BrowserTabRecord,
    timeoutMs?: number,
    appendHistory = false,
  ) {
    const timeout = timeoutMs || 5000;
    await state.page.waitForLoadState('domcontentloaded', { timeout }).catch(() => undefined);
    await state.page.waitForLoadState('networkidle', { timeout }).catch(() => undefined);
    const nextUrl = state.page.url();
    tab.url = nextUrl;
    tab.title = await this.readPageTitle(state.page, tab.title);
    if (appendHistory && tab.history[tab.history.length - 1] !== nextUrl) {
      tab.history.push(nextUrl);
    }
  }

  private async readPageTitle(page: any, fallbackTitle = '') {
    try {
      return await page.title();
    } catch {
      return fallbackTitle;
    }
  }

  private async evaluateWithNavigationRetry(
    state: PlaywrightSessionState,
    tab: BrowserTabRecord,
    script: string,
    context: Record<string, any>,
  ) {
    let lastError: any;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await state.page.evaluate(async ({ scriptSource, executionContext }: any) => {
          const evaluator = new Function(
            'context',
            `
              const scope = typeof window !== 'undefined' ? window : globalThis;
              return (async function () {
                ${scriptSource}
              }).call(scope);
            `,
          );
          return await evaluator(executionContext);
        }, {
          scriptSource: String(script || ''),
          executionContext: context,
        });
      } catch (error: any) {
        lastError = error;
        if (!this.isNavigationContextError(error)) {
          throw error;
        }
        await this.syncPageState(state, tab, Math.min(5000, 1000 + attempt * 1500)).catch(() => undefined);
        await this.waitForPageTimeout(state.page, 250 + attempt * 250);
      }
    }

    throw lastError;
  }

  private isNavigationContextError(error: any) {
    const message = String(error?.message || error || '');
    return /Execution context was destroyed|Cannot find context with specified id|Target closed|Frame was detached/i.test(message);
  }

  private async waitForPageTimeout(page: any, timeoutMs: number) {
    if (typeof page?.waitForTimeout === 'function') {
      await page.waitForTimeout(timeoutMs).catch(() => undefined);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, timeoutMs));
  }

  private parseStorageState(value: BrowserSessionRecord['storageState']) {
    if (!value) {
      return undefined;
    }

    if (typeof value === 'string') {
      try {
        return JSON.parse(value);
      } catch {
        return undefined;
      }
    }

    if (typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }

    return value;
  }

  private normalizeBootstrapCookies(session: BrowserSessionRecord) {
    if (Array.isArray(session.cookies) && session.cookies.length > 0) {
      return session.cookies
        .map((cookie) => this.normalizeCookie(cookie, session.cookieOrigin))
        .filter(Boolean) as Array<Record<string, any>>;
    }

    if (!session.cookieHeader) {
      return [];
    }

    return session.cookieHeader
      .split(';')
      .map((segment) => segment.trim())
      .filter(Boolean)
      .map((segment) => {
        const separatorIndex = segment.indexOf('=');
        if (separatorIndex <= 0) {
          return undefined;
        }

        return this.normalizeCookie({
          name: segment.slice(0, separatorIndex).trim(),
          value: segment.slice(separatorIndex + 1).trim(),
          path: '/',
        }, session.cookieOrigin);
      })
      .filter(Boolean) as Array<Record<string, any>>;
  }

  private normalizeCookie(cookie: any, cookieOrigin?: string) {
    if (!cookie || typeof cookie !== 'object' || !cookie.name) {
      return undefined;
    }

    const normalized: Record<string, any> = {
      name: String(cookie.name),
      value: String(cookie.value || ''),
      path: String(cookie.path || '/'),
    };

    if (cookie.domain) {
      normalized.domain = String(cookie.domain);
    } else if (cookie.url) {
      normalized.url = String(cookie.url);
    } else if (cookieOrigin) {
      normalized.url = cookieOrigin;
    } else {
      return undefined;
    }

    if (cookie.expires !== undefined) normalized.expires = cookie.expires;
    if (cookie.httpOnly !== undefined) normalized.httpOnly = Boolean(cookie.httpOnly);
    if (cookie.secure !== undefined) normalized.secure = Boolean(cookie.secure);
    if (cookie.sameSite !== undefined) normalized.sameSite = cookie.sameSite;
    return normalized;
  }

  private async selectOptionWithFallback(locator: any, rawValue: string) {
    const desiredValue = rawValue.trim();
    try {
      await locator.selectOption(desiredValue);
      return;
    } catch (error) {
      const options = await locator.evaluate((node: HTMLSelectElement) =>
        Array.from(node.options || []).map((option) => ({
          value: option.value || '',
          label: option.label || '',
          text: option.textContent || '',
        })),
      ).catch(() => [] as Array<{ value: string; label: string; text: string }>);

      const matchedOption = this.findMatchingSelectOption(options, desiredValue);
      if (!matchedOption) {
        throw error;
      }

      await locator.selectOption(matchedOption.value);
    }
  }

  private async clickLocatorWithFallback(locator: any) {
    if (locator && typeof locator.click !== 'function' && typeof locator.first === 'function') {
      locator = locator.first();
    }
    if (!locator || typeof locator.click !== 'function') {
      throw new Error('Locator does not support click');
    }

    await locator.click({ force: true }).catch(() => locator.click());
  }

  private async observeToggleState(locator: any): Promise<{
    signature: string;
    confident: boolean;
    enabled: boolean;
  }> {
    const fallback = {
      signature: '',
      confident: false,
      enabled: false,
    };

    if (!locator || typeof locator.evaluate !== 'function') {
      return fallback;
    }

    return locator.evaluate((node: any) => {
      const normalize = (value: string | null | undefined) => String(value || '')
        .replace(/\s+/g, ' ')
        .trim();
      const isElementNode = (value: any) => Boolean(value)
        && typeof value === 'object'
        && Number(value.nodeType) === 1
        && typeof value.tagName === 'string';
      const classTokensOf = (element: any) => {
        if (!isElementNode(element)) {
          return [] as string[];
        }
        const className = typeof element.className === 'string'
          ? element.className
          : (typeof element.getAttribute === 'function' ? String(element.getAttribute('class') || '') : '');
        return String(className || '')
          .split(/\s+/g)
          .map((token) => token.trim().toLowerCase())
          .filter(Boolean);
      };
      const collectClassTokens = (root: any) => {
        if (!isElementNode(root)) {
          return [] as string[];
        }
        const tokens = new Set<string>();
        const pushTokens = (element: any) => {
          for (const token of classTokensOf(element)) {
            tokens.add(token);
          }
        };

        pushTokens(root);
        const descendants = Array.from(
          root.querySelectorAll?.('[class], [aria-checked], input[type="checkbox"], input[type="radio"]') || [],
        ).slice(0, 24);
        for (const element of descendants) {
          pushTokens(element);
        }
        return [...tokens];
      };
      const rootAria = normalize(node?.getAttribute?.('aria-checked')).toLowerCase();
      const ariaValues = Array.from(
        node?.querySelectorAll?.('[aria-checked]') || [],
      )
        .map((element: any) => normalize(element.getAttribute?.('aria-checked')).toLowerCase())
        .filter(Boolean);
      const inputs = Array.from(
        node?.querySelectorAll?.('input[type="checkbox"], input[type="radio"]') || [],
      ) as any[];
      const checkedInputs = inputs.filter((input) => Boolean(input?.checked)).length;
      const classTokens = collectClassTokens(node);
      const positiveSignals = [
        'checked',
        'selected',
        'active',
        'enabled',
        'true',
        'xuanzhong',
        'gouxuan',
        'fill',
      ];
      const negativeSignals = [
        'unchecked',
        'unselected',
        'disabled',
        'false',
        'moren',
        'default',
        'empty',
      ];
      const positiveClass = classTokens.some((token) =>
        positiveSignals.some((signal) => token.includes(signal)),
      );
      const negativeClass = classTokens.some((token) =>
        negativeSignals.some((signal) => token.includes(signal)),
      );

      let confident = false;
      let enabled = false;
      if (rootAria === 'true' || rootAria === 'mixed') {
        confident = true;
        enabled = true;
      } else if (rootAria === 'false') {
        confident = true;
        enabled = false;
      } else if (ariaValues.includes('true') || ariaValues.includes('mixed')) {
        confident = true;
        enabled = true;
      } else if (ariaValues.includes('false')) {
        confident = true;
        enabled = false;
      } else if (checkedInputs > 0) {
        confident = true;
        enabled = true;
      } else if (positiveClass && !negativeClass) {
        confident = true;
        enabled = true;
      } else if (negativeClass && !positiveClass) {
        confident = true;
        enabled = false;
      }

      const rootTagName = typeof node?.tagName === 'string'
        ? String(node.tagName).toLowerCase()
        : '';
      const signature = JSON.stringify({
        rootTagName,
        rootAria,
        checkedInputs,
        classTokens,
      });

      return {
        signature,
        confident,
        enabled,
      };
    }).catch(() => fallback);
  }

  private async selectPseudoToggleWithFallback(
    locator: any,
    shouldEnable: boolean,
  ) {
    const before = await this.observeToggleState(locator);
    if (before.confident && before.enabled === shouldEnable) {
      return;
    }

    const candidateSelectors = [
      '',
      '[class*="checkbox__icon"], [class*="radio__icon"], [class*="checkbox__cnt"], [class*="radio__cnt"]',
      '.field-content, .field-content-wrapper, [role="checkbox"], [role="radio"], [aria-checked]',
      'button, [class*="option"], [class*="picker"], [class*="select"]',
    ];

    let lastObservation = before;
    for (const selector of candidateSelectors) {
      const target = selector
        ? (typeof locator.locator === 'function'
          ? locator.locator(selector).first()
          : null)
        : locator;
      if (!target) {
        continue;
      }
      if (selector) {
        const count = await target.count().catch(() => 0);
        if (!count) {
          continue;
        }
      }

      await this.clickLocatorWithFallback(target);
      const after = await this.observeToggleState(locator);
      lastObservation = after;

      if (after.confident && after.enabled === shouldEnable) {
        return;
      }

      if (before.signature && after.signature && before.signature !== after.signature) {
        if (!before.confident || !after.confident || shouldEnable) {
          return;
        }
      }
    }

    if (before.signature && lastObservation.signature && before.signature !== lastObservation.signature) {
      return;
    }

    await this.clickLocatorWithFallback(locator);
  }

  private async selectToggleWithFallback(locator: any, rawValue: any) {
    const normalized = String(rawValue ?? '').trim().toLowerCase();
    const shouldEnable = !['', 'false', '0', '否', '不', 'unchecked', 'off', 'no'].includes(normalized);

    if (!locator || typeof locator.evaluate !== 'function') {
      await this.clickLocatorWithFallback(locator);
      return;
    }

    const descriptor = await locator.evaluate((node: any) => {
      const tagName = typeof node?.tagName === 'string'
        ? String(node.tagName).toLowerCase()
        : '';
      if (tagName === 'input') {
        return {
          tagName,
          type: String(node?.type || node?.getAttribute?.('type') || '').toLowerCase(),
          checked: Boolean(node?.checked),
        };
      }

      return {
        tagName,
        role: String(node?.getAttribute?.('role') || '').toLowerCase(),
        ariaChecked: String(node?.getAttribute?.('aria-checked') || '').toLowerCase(),
      };
    }).catch(() => null);

    if (descriptor?.tagName === 'input' && ['checkbox', 'radio'].includes(descriptor.type)) {
      if (shouldEnable) {
        await locator.check();
      } else {
        await locator.uncheck().catch(async () => {
          const checked = await locator.isChecked?.().catch(() => false);
          if (checked) {
            await locator.click();
          }
        });
      }
      return;
    }

    const alreadyEnabled = descriptor?.ariaChecked === 'true' || descriptor?.ariaChecked === 'mixed';
    if (alreadyEnabled !== shouldEnable) {
      await this.selectPseudoToggleWithFallback(locator, shouldEnable);
    }
  }

  private findMatchingSelectOption(
    options: Array<{ value: string; label: string; text: string }>,
    desiredValue: string,
  ) {
    const normalizedDesired = this.normalizeSelectOptionValue(desiredValue);
    if (!normalizedDesired) {
      return null;
    }

    const exactMatch = options.find((option) =>
      [option.value, option.label, option.text].some((candidate) =>
        this.normalizeSelectOptionValue(candidate) === normalizedDesired,
      ),
    );
    if (exactMatch) {
      return exactMatch;
    }

    return null;
  }

  private normalizeChoiceValues(rawValue: any) {
    if (rawValue === undefined || rawValue === null) {
      return [] as string[];
    }

    const values: string[] = [];
    const pushValue = (value: unknown) => {
      if (value === undefined || value === null) {
        return;
      }
      const normalized = String(value).trim();
      if (!normalized) {
        return;
      }
      values.push(normalized);
    };

    if (Array.isArray(rawValue)) {
      for (const item of rawValue) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          pushValue((item as Record<string, any>).value ?? (item as Record<string, any>).label ?? (item as Record<string, any>).name);
          continue;
        }
        pushValue(item);
      }
      return [...new Set(values)];
    }

    if (rawValue && typeof rawValue === 'object') {
      pushValue(rawValue.value ?? rawValue.label ?? rawValue.name);
      return [...new Set(values)];
    }

    if (typeof rawValue !== 'string') {
      return [];
    }

    const normalized = rawValue.trim();
    if (!normalized) {
      return [];
    }

    const fragments = normalized
      .split(/[,\n;；，、]+/g)
      .map((item) => item.trim())
      .filter(Boolean);
    return [...new Set(fragments.length > 0 ? fragments : [normalized])];
  }

  private async trySelectChoiceOptionsNearAnchor(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
    desiredChoices: string[],
  ) {
    if (!element || desiredChoices.length === 0) {
      return false;
    }

    const anchorTexts = Array.from(new Set([
      element.label,
      element.text,
      ...((element.targetHints || []).flatMap((hint) => [hint.label, hint.value])),
    ].map((value) => this.normalizeLocatorText(value)).filter(Boolean))) as string[];
    if (anchorTexts.length === 0) {
      return false;
    }

    const state = await this.ensureSession(session);
    const scopes = this.rankLocatorScopes(this.getLocatorScopes(state), element);
    for (const entry of scopes) {
      if (typeof entry.scope?.evaluate !== 'function' || typeof entry.scope?.locator !== 'function') {
        continue;
      }

      const selectors = await entry.scope.evaluate(({ anchors, values }: any) => {
        const normalize = (value: string | null | undefined) => String(value || '')
          .replace(/\s+/g, ' ')
          .trim();
        const textOf = (node: any) => normalize(node?.textContent);
        const compact = (value: string | null | undefined) => normalize(value)
          .toLowerCase()
          .replace(/[:：*＊()（）]/g, '')
          .replace(/请勾选|请选择|请填写/g, '')
          .replace(/日期|时间/g, '');
        const isElementNode = (node: any) => Boolean(node)
          && typeof node === 'object'
          && Number(node.nodeType) === 1
          && typeof node.tagName === 'string';
        const tagNameOf = (node: any) => isElementNode(node)
          ? String(node.tagName || '').toLowerCase()
          : '';
        const classTokensOf = (node: any) => {
          if (!isElementNode(node)) {
            return [] as string[];
          }
          const className = typeof node.className === 'string'
            ? node.className
            : (typeof node.getAttribute === 'function' ? String(node.getAttribute('class') || '') : '');
          return String(className || '')
            .split(/\s+/g)
            .map((token) => token.trim().toLowerCase())
            .filter(Boolean);
        };
        const isVisible = (node: any) => {
          if (!isElementNode(node)) {
            return false;
          }
          const style = window.getComputedStyle(node);
          if (
            style.display === 'none'
            || style.visibility === 'hidden'
            || style.visibility === 'collapse'
            || style.opacity === '0'
          ) {
            return false;
          }
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };
        const hintSet: string[] = Array.from(new Set((anchors || []).map((value: string) => compact(value)).filter(Boolean)));
        const desiredSet: string[] = Array.from(new Set((values || []).map((value: string) => compact(value)).filter(Boolean)));
        if (hintSet.length === 0 || desiredSet.length === 0) {
          return null;
        }

        const matchesHint = (text: string | null | undefined) => {
          const value = compact(text);
          return Boolean(value) && hintSet.some((hint: string) => value.includes(hint) || hint.includes(value));
        };
        const matchesDesired = (text: string | null | undefined, desired: string) => {
          const value = compact(text);
          return Boolean(value) && (value === desired || value.includes(desired) || desired.includes(value));
        };

        const cssEscape = (value: string) => value.replace(/([ !"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');
        const cssPath = (node: any) => {
          if (!isElementNode(node)) {
            return undefined;
          }
          if (node.id) {
            return `#${cssEscape(node.id)}`;
          }
          const parts: string[] = [];
          let current: Element | null = node;
          while (current && parts.length < 6) {
            let selector = current.tagName.toLowerCase();
            const safeClasses = classTokensOf(current)
              .filter((token) => /^[a-z0-9_-]+$/i.test(token))
              .slice(0, 2);
            if (safeClasses.length > 0) {
              selector += '.' + safeClasses.map((token) => cssEscape(token)).join('.');
            } else if (current.parentElement) {
              const siblings = Array.from(current.parentElement.children)
                .filter((item) => item.tagName === current!.tagName);
              selector += `:nth-of-type(${siblings.indexOf(current) + 1})`;
            }
            parts.unshift(selector);
            current = current.parentElement;
          }
          return parts.join(' > ');
        };

        const isPseudoInteractive = (node: any) => {
          if (!isElementNode(node)) {
            return false;
          }
          const tag = tagNameOf(node);
          const role = String(node.getAttribute?.('role') || '').toLowerCase();
          const type = tag === 'input'
            ? String(node.getAttribute?.('type') || (node as any).type || '').toLowerCase()
            : '';
          if (tag === 'input' && ['checkbox', 'radio'].includes(type)) {
            return true;
          }
          if (['button', 'label', 'a'].includes(tag)) {
            return true;
          }
          if (['checkbox', 'radio', 'button', 'option'].includes(role)) {
            return true;
          }
          if (String(node.getAttribute?.('aria-checked') || '').trim()) {
            return true;
          }
          const classes = classTokensOf(node);
          return classes.some((token) =>
            token.includes('checkbox')
            || token.includes('radio')
            || token.includes('option')
            || token.includes('picker')
            || token.includes('upload')
            || token.includes('attach')
            || token.includes('select')
          );
        };

        const findNestedChoiceControl = (node: any) => {
          if (!isElementNode(node)) {
            return null;
          }

          return node.querySelector?.(
            'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [aria-checked], [class*="checkbox__icon"], [class*="radio__icon"], [class*="checkbox__cnt"], [class*="radio__cnt"], .field-content, .field-content-wrapper, label, button, [class*="checkbox"], [class*="radio"], [class*="option"]',
          );
        };

        const resolveChoiceControl = (node: any) => {
          if (!isElementNode(node)) {
            return null;
          }

          let current: any = node;
          let depth = 0;
          while (current && depth < 5) {
            if (isPseudoInteractive(current)) {
              const nested = findNestedChoiceControl(current);
              return isElementNode(nested) && isVisible(nested) ? nested : current;
            }
            current = current.parentElement;
            depth += 1;
          }

          const direct = findNestedChoiceControl(node);
          return isElementNode(direct) ? direct : null;
        };

        const pushRoot = (bucket: any[], node: any) => {
          if (!isElementNode(node) || bucket.includes(node)) {
            return;
          }
          bucket.push(node);
        };

        const buildSearchRoots = (anchor: any) => {
          const roots: any[] = [];
          pushRoot(roots, anchor.closest?.('tr'));
          const row = anchor.closest?.('tr');
          if (row?.nextElementSibling) pushRoot(roots, row.nextElementSibling);
          if (row?.previousElementSibling) pushRoot(roots, row.previousElementSibling);
          pushRoot(roots, anchor.closest?.('table'));
          pushRoot(roots, anchor.parentElement);
          pushRoot(roots, anchor.nextElementSibling);
          pushRoot(roots, anchor.previousElementSibling);
          pushRoot(roots, anchor.closest?.('form, section, .form-group, .field, .item, .row, td, th, li, dd, dt'));
          pushRoot(roots, document.body);
          return roots.filter((node) => isVisible(node));
        };

        const anchorNodes = Array.from(document.querySelectorAll('label, span, div, td, th, pre, font, strong, b, p, li, dt, dd, section'))
          .filter((node) => isVisible(node))
          .filter((node) => {
            const text = textOf(node);
            return text && text.length <= 240 && matchesHint(text);
          }) as Element[];
        if (anchorNodes.length === 0) {
          return null;
        }

        for (const anchor of anchorNodes) {
          const roots = buildSearchRoots(anchor);
          const selectors: string[] = [];
          let allMatched = true;
          for (const desired of desiredSet) {
            let matchedSelector: string | null = null;
            for (const root of roots) {
              const candidates = [
                root,
                ...Array.from(root.querySelectorAll?.('label, span, div, td, th, section, li, button, a, input') || []),
              ]
                .filter((node: any) => isVisible(node))
                .map((node: any) => ({
                  node,
                  text: textOf(node),
                }))
                .filter((entry: any) => matchesDesired(entry.text, desired))
                .sort((left: any, right: any) => left.text.length - right.text.length);

              for (const entry of candidates) {
                const candidate = entry.node;
                const resolved = resolveChoiceControl(candidate);
                const selector = cssPath(resolved || candidate);
                if (selector) {
                  matchedSelector = selector;
                  break;
                }
              }

              if (matchedSelector) {
                break;
              }
            }

            if (!matchedSelector) {
              allMatched = false;
              break;
            }
            selectors.push(matchedSelector);
          }

          if (allMatched && selectors.length === desiredSet.length) {
            return selectors;
          }
        }

        return null;
      }, {
        anchors: anchorTexts,
        values: desiredChoices,
      }).catch(() => null);

      if (!Array.isArray(selectors) || selectors.length !== desiredChoices.length) {
        continue;
      }

      let matched = 0;
      for (const selector of selectors) {
        const locator = entry.scope.locator(selector).first();
        const count = await locator.count().catch(() => 0);
        if (!count) {
          matched = -1;
          break;
        }
        await this.selectToggleWithFallback(locator, true);
        matched += 1;
      }

      if (matched === desiredChoices.length) {
        return true;
      }
    }

    return false;
  }

  private async trySelectChoiceOptionsFromCapturedElements(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
    desiredChoices: string[],
  ) {
    const pageCapture = tab.artifacts?.lastPageCapture as BrowserPageCapture | undefined;
    const capturedElements = Array.isArray(pageCapture?.interactiveElements)
      ? pageCapture.interactiveElements
      : [];
    if (capturedElements.length === 0 || desiredChoices.length === 0) {
      return false;
    }

    const normalize = (value: string | undefined) => String(value || '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    const compact = (value: string | undefined) => normalize(value)
      .replace(/[:：*＊()（）]/g, '')
      .replace(/请勾选|请选择|请填写/g, '')
      .replace(/日期|时间/g, '');
    const groupHints = Array.from(new Set([
      element?.label,
      element?.text,
      ...((element?.targetHints || []).flatMap((hint) => [hint.label, hint.value])),
    ].map((value) => compact(value)).filter(Boolean)));

    const candidates = capturedElements.filter((candidate) =>
      Boolean(candidate.selector)
      && ['checkbox', 'radio', 'unknown'].includes(candidate.role),
    );
    if (candidates.length === 0) {
      return false;
    }

    const usedSelectors = new Set<string>();
    const matched: typeof candidates = [];
    for (const desiredChoice of desiredChoices) {
      const desired = compact(desiredChoice);
      if (!desired) {
        return false;
      }

      const best = candidates
        .filter((candidate) => candidate.selector && !usedSelectors.has(candidate.selector))
        .map((candidate) => {
          const label = compact(candidate.label);
          const text = compact(candidate.text);
          const haystacks = [label, text].filter(Boolean);
          const exact = haystacks.some((value) => value === desired);
          const partial = haystacks.some((value) => value.includes(desired) || desired.includes(value));
          if (!exact && !partial) {
            return null;
          }

          let score = exact ? 10 : 7;
          if (candidate.role === 'checkbox' || candidate.role === 'radio') {
            score += 2;
          }
          if (groupHints.length > 0 && haystacks.some((value) =>
            groupHints.some((hint) => value.includes(hint) || hint.includes(value)),
          )) {
            score += 1;
          }

          return {
            candidate,
            score,
          };
        })
        .filter(Boolean)
        .sort((left: any, right: any) => right.score - left.score)[0] as { candidate: typeof candidates[number]; score: number } | undefined;

      if (!best?.candidate?.selector) {
        return false;
      }

      matched.push(best.candidate);
      usedSelectors.add(best.candidate.selector);
    }

    for (const candidate of matched) {
      const locator = await this.resolveLocator(session, {
        ref: `capture-choice:${candidate.selector}`,
        role: candidate.role,
        selector: candidate.selector,
        fieldKey: candidate.fieldKey,
        label: candidate.label,
        text: candidate.text,
        targetHints: candidate.targetHints,
      } as BrowserSnapshotElement, 'toggle');
      await this.selectToggleWithFallback(locator, true);
    }

    return true;
  }

  private async trySelectChoiceOptionsByValue(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
    desiredChoices: string[],
  ) {
    if (desiredChoices.length === 0) {
      return false;
    }

    const state = await this.ensureSession(session);
    const scopes = element
      ? this.rankLocatorScopes(this.getLocatorScopes(state), element)
      : this.getLocatorScopes(state);

    for (const entry of scopes) {
      if (typeof entry.scope?.evaluate !== 'function' || typeof entry.scope?.locator !== 'function') {
        continue;
      }

      const selectors = await entry.scope.evaluate(({ values }: any) => {
        const normalize = (value: string | null | undefined) => String(value || '')
          .replace(/\s+/g, ' ')
          .trim();
        const textOf = (node: any) => normalize(node?.textContent);
        const compact = (value: string | null | undefined) => normalize(value)
          .toLowerCase()
          .replace(/[:：*＊()（）]/g, '')
          .replace(/请勾选|请选择|请填写/g, '')
          .replace(/日期|时间/g, '');
        const isElementNode = (node: any) => Boolean(node)
          && typeof node === 'object'
          && Number(node.nodeType) === 1
          && typeof node.tagName === 'string';
        const tagNameOf = (node: any) => isElementNode(node)
          ? String(node.tagName || '').toLowerCase()
          : '';
        const classTokensOf = (node: any) => {
          if (!isElementNode(node)) {
            return [] as string[];
          }
          const className = typeof node.className === 'string'
            ? node.className
            : (typeof node.getAttribute === 'function' ? String(node.getAttribute('class') || '') : '');
          return String(className || '')
            .split(/\s+/g)
            .map((token) => token.trim().toLowerCase())
            .filter(Boolean);
        };
        const isVisible = (node: any) => {
          if (!isElementNode(node)) {
            return false;
          }
          const style = window.getComputedStyle(node);
          if (
            style.display === 'none'
            || style.visibility === 'hidden'
            || style.visibility === 'collapse'
            || style.opacity === '0'
          ) {
            return false;
          }
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };
        const matchesDesired = (text: string | null | undefined, desired: string) => {
          const value = compact(text);
          return Boolean(value) && (value === desired || value.includes(desired) || desired.includes(value));
        };
        const cssEscape = (value: string) => value.replace(/([ !"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');
        const desiredSet: string[] = Array.from(new Set((values || []).map((value: string) => compact(value)).filter(Boolean)));
        if (desiredSet.length === 0) {
          return null;
        }

        const isPseudoInteractive = (node: any) => {
          if (!isElementNode(node)) {
            return false;
          }
          const tag = tagNameOf(node);
          const role = String(node.getAttribute?.('role') || '').toLowerCase();
          const type = tag === 'input'
            ? String(node.getAttribute?.('type') || (node as any).type || '').toLowerCase()
            : '';
          if (tag === 'input' && ['checkbox', 'radio'].includes(type)) {
            return true;
          }
          if (['button', 'label', 'a'].includes(tag)) {
            return true;
          }
          if (['checkbox', 'radio', 'button', 'option'].includes(role)) {
            return true;
          }
          if (String(node.getAttribute?.('aria-checked') || '').trim()) {
            return true;
          }
          const classes = classTokensOf(node);
          return classes.some((token) =>
            token.includes('checkbox')
            || token.includes('radio')
            || token.includes('option')
            || token.includes('picker')
            || token.includes('select')
          );
        };

        const findNestedChoiceControl = (node: any) => {
          if (!isElementNode(node)) {
            return null;
          }

          return node.querySelector?.(
            'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [aria-checked], [class*="checkbox__icon"], [class*="radio__icon"], [class*="checkbox__cnt"], [class*="radio__cnt"], .field-content, .field-content-wrapper, label, button, [class*="checkbox"], [class*="radio"], [class*="option"]',
          );
        };

        const resolveChoiceControl = (node: any) => {
          if (!isElementNode(node)) {
            return null;
          }

          let current: any = node;
          let depth = 0;
          while (current && depth < 6) {
            if (isPseudoInteractive(current)) {
              const nested = findNestedChoiceControl(current);
              return isElementNode(nested) && isVisible(nested) ? nested : current;
            }
            current = current.parentElement;
            depth += 1;
          }

          const direct = findNestedChoiceControl(node);
          return isElementNode(direct) ? direct : null;
        };

        const cssPath = (node: any) => {
          if (!isElementNode(node)) {
            return undefined;
          }
          if (node.id) {
            return `#${cssEscape(node.id)}`;
          }
          const parts: string[] = [];
          let current: Element | null = node;
          while (current && parts.length < 6) {
            let selector = current.tagName.toLowerCase();
            const safeClasses = classTokensOf(current)
              .filter((token) => /^[a-z0-9_-]+$/i.test(token))
              .slice(0, 2);
            if (safeClasses.length > 0) {
              selector += '.' + safeClasses.map((token) => cssEscape(token)).join('.');
            } else if (current.parentElement) {
              const siblings = Array.from(current.parentElement.children)
                .filter((item) => item.tagName === current!.tagName);
              selector += `:nth-of-type(${siblings.indexOf(current) + 1})`;
            }
            parts.unshift(selector);
            current = current.parentElement;
          }
          return parts.join(' > ');
        };

        const candidates = Array.from(document.querySelectorAll('label, span, div, td, th, section, li, button, a, input'))
          .filter((node) => isVisible(node))
          .map((node) => ({
            node,
            text: textOf(node),
          }))
          .filter((entry) => entry.text && entry.text.length <= 240);

        const selectors: string[] = [];
        for (const desired of desiredSet) {
          const matchedCandidate = candidates
            .filter((entry) => matchesDesired(entry.text, desired))
            .sort((left, right) => left.text.length - right.text.length)
            .map((entry) => resolveChoiceControl(entry.node) || entry.node)
            .find((entry) => Boolean(cssPath(entry)));

          const selector = matchedCandidate ? cssPath(matchedCandidate) : null;
          if (!selector) {
            return null;
          }
          selectors.push(selector);
        }

        return selectors.length === desiredSet.length ? selectors : null;
      }, {
        values: desiredChoices,
      }).catch(() => null);

      if (!Array.isArray(selectors) || selectors.length !== desiredChoices.length) {
        continue;
      }

      let matched = 0;
      for (const selector of selectors) {
        const locator = entry.scope.locator(selector).first();
        const count = await locator.count().catch(() => 0);
        if (!count) {
          matched = -1;
          break;
        }
        await this.selectToggleWithFallback(locator, true);
        matched += 1;
      }

      if (matched === desiredChoices.length) {
        return true;
      }
    }

    return false;
  }

  private async trySelectChoiceOptionsWithinResolvedContainer(
    locator: any,
    desiredChoices: string[],
  ) {
    if (!locator || desiredChoices.length === 0) {
      return false;
    }

    if (typeof locator.evaluate !== 'function' || typeof locator.locator !== 'function') {
      return false;
    }

    const selectors = await locator.evaluate((root: any, values: string[]) => {
      const normalize = (value: string | null | undefined) => String(value || '')
        .replace(/\s+/g, ' ')
        .trim();
      const compact = (value: string | null | undefined) => normalize(value)
        .toLowerCase()
        .replace(/[:：*＊()（）]/g, '')
        .replace(/请勾选|请选择|请填写/g, '')
        .replace(/日期|时间/g, '');
      const textOf = (node: any) => normalize(node?.textContent);
      const isElementNode = (node: any) => Boolean(node)
        && typeof node === 'object'
        && Number(node.nodeType) === 1
        && typeof node.tagName === 'string';
      const tagNameOf = (node: any) => isElementNode(node)
        ? String(node.tagName || '').toLowerCase()
        : '';
      const classTokensOf = (node: any) => {
        if (!isElementNode(node)) {
          return [] as string[];
        }
        const className = typeof node.className === 'string'
          ? node.className
          : (typeof node.getAttribute === 'function' ? String(node.getAttribute('class') || '') : '');
        return String(className || '')
          .split(/\s+/g)
          .map((token) => token.trim().toLowerCase())
          .filter(Boolean);
      };
      const isVisible = (node: any) => {
        if (!isElementNode(node)) {
          return false;
        }
        const style = window.getComputedStyle(node);
        if (
          style.display === 'none'
          || style.visibility === 'hidden'
          || style.visibility === 'collapse'
          || style.opacity === '0'
        ) {
          return false;
        }
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const matchesDesired = (text: string | null | undefined, desired: string) => {
        const value = compact(text);
        return Boolean(value) && (value === desired || value.includes(desired) || desired.includes(value));
      };
      const cssEscape = (value: string) => value.replace(/([ !"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');
      const desiredSet: string[] = Array.from(new Set((values || []).map((value: string) => compact(value)).filter(Boolean)));
      if (!isElementNode(root) || desiredSet.length === 0) {
        return null;
      }

      const isPseudoInteractive = (node: any) => {
        if (!isElementNode(node)) {
          return false;
        }
        const tag = tagNameOf(node);
        const role = String(node.getAttribute?.('role') || '').toLowerCase();
        const type = tag === 'input'
          ? String(node.getAttribute?.('type') || (node as any).type || '').toLowerCase()
          : '';
        if (tag === 'input' && ['checkbox', 'radio'].includes(type)) {
          return true;
        }
        if (['button', 'label', 'a'].includes(tag)) {
          return true;
        }
        if (['checkbox', 'radio', 'button', 'option'].includes(role)) {
          return true;
        }
        if (String(node.getAttribute?.('aria-checked') || '').trim()) {
          return true;
        }
        const classes = classTokensOf(node);
        return classes.some((token) =>
          token.includes('checkbox')
          || token.includes('radio')
          || token.includes('option')
          || token.includes('picker')
          || token.includes('select')
        );
      };

      const resolveChoiceControl = (node: any) => {
        if (!isElementNode(node)) {
          return null;
        }

      const nested = node.querySelector?.('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [aria-checked], [class*="checkbox__icon"], [class*="radio__icon"], [class*="checkbox__cnt"], [class*="radio__cnt"], .field-content, .field-content-wrapper, label, button, [class*="checkbox"], [class*="radio"], [class*="option"]');
        if (isElementNode(nested) && isVisible(nested)) {
          return nested;
        }

        let current: any = node;
        let depth = 0;
        while (current && depth < 6) {
          if (isPseudoInteractive(current)) {
            const clickableDescendant = current.querySelector?.('[class*="checkbox__icon"], [class*="radio__icon"], [class*="checkbox__cnt"], [class*="radio__cnt"], .field-content, .field-content-wrapper, input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [aria-checked], button, label');
            return isElementNode(clickableDescendant) && isVisible(clickableDescendant)
              ? clickableDescendant
              : current;
          }
          if (current === root) {
            break;
          }
          current = current.parentElement;
          depth += 1;
        }

        return isPseudoInteractive(root) ? root : null;
      };

      const relativeCssPath = (container: any, node: any) => {
        if (!isElementNode(container) || !isElementNode(node) || !container.contains(node)) {
          return null;
        }
        if (container === node) {
          return ':scope';
        }

        const parts: string[] = [];
        let current: Element | null = node;
        while (current && current !== container && parts.length < 8) {
          let selector = current.tagName.toLowerCase();
          if ((current as HTMLElement).id) {
            selector += `#${cssEscape((current as HTMLElement).id)}`;
            parts.unshift(selector);
            return parts.join(' > ');
          }
          const safeClasses = classTokensOf(current)
            .filter((token) => /^[a-z0-9_-]+$/i.test(token))
            .slice(0, 2);
          if (safeClasses.length > 0) {
            selector += '.' + safeClasses.map((token) => cssEscape(token)).join('.');
          } else if (current.parentElement) {
            const siblings = Array.from(current.parentElement.children)
              .filter((item) => item.tagName === current!.tagName);
            selector += `:nth-of-type(${siblings.indexOf(current) + 1})`;
          }
          parts.unshift(selector);
          current = current.parentElement;
        }

        return current === container ? parts.join(' > ') : null;
      };

      const candidates = Array.from(root.querySelectorAll('label, span, div, li, button, a, input, section'))
        .filter((node) => isVisible(node))
        .sort((left, right) => textOf(left).length - textOf(right).length);
      candidates.push(root);

      const selectors: string[] = [];
      for (const desired of desiredSet) {
        let matchedSelector: string | null = null;
        for (const candidate of candidates) {
          if (!matchesDesired(textOf(candidate), desired)) {
            continue;
          }
          const resolved = resolveChoiceControl(candidate) || candidate;
          const selector = relativeCssPath(root, resolved);
          if (selector) {
            matchedSelector = selector;
            break;
          }
        }

        if (!matchedSelector) {
          return null;
        }
        selectors.push(matchedSelector);
      }

      return selectors.length === desiredSet.length ? selectors : null;
    }, desiredChoices).catch(() => null);

    if (!Array.isArray(selectors) || selectors.length !== desiredChoices.length) {
      return false;
    }

    let matched = 0;
    for (const selector of selectors) {
      const target = selector === ':scope'
        ? locator
        : locator.locator(selector).first();
      if (selector !== ':scope') {
        const count = await target.count().catch(() => 0);
        if (!count) {
          matched = -1;
          break;
        }
      }
      await this.selectToggleWithFallback(target, true);
      matched += 1;
    }

    return matched === desiredChoices.length;
  }

  private normalizeSelectOptionValue(value: string | undefined | null) {
    return String(value || '')
      .replace(/\s+/g, '')
      .trim()
      .toLowerCase();
  }

  private async normalizeInputValue(locator: any, value: any) {
    const rawValue = String(value ?? '');
    const descriptor = await locator.evaluate((node: any) => {
      const tagName = typeof node?.tagName === 'string'
        ? String(node.tagName).toLowerCase()
        : '';
      if (tagName === 'input') {
        return {
          tagName,
          type: String(node?.type || node?.getAttribute?.('type') || ''),
          value: String(node?.value || ''),
        };
      }

      return {
        tagName,
        type: '',
        value: '',
      };
    }).catch(() => null);

    if (descriptor?.tagName === 'input' && descriptor.type === 'datetime-local') {
      return this.normalizeDatetimeLocalValue(rawValue, descriptor.value);
    }

    return rawValue;
  }

  private normalizeDatetimeLocalValue(value: string, currentValue: string) {
    const trimmed = value.trim();
    if (!trimmed) {
      return trimmed;
    }

    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
      return trimmed.slice(0, 16);
    }

    if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(trimmed)) {
      return trimmed.replace(/\s+/, 'T').slice(0, 16);
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const timeSuffix = currentValue.match(/T\d{2}:\d{2}/)?.[0] || 'T09:00';
      return `${trimmed}${timeSuffix}`;
    }

    return trimmed;
  }

  private async resolveLocator(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
    intent: LocatorIntent = 'generic',
  ) {
    if (!element) {
      throw new Error('Browser element target is required');
    }

    const state = await this.ensureSession(session);
    const scopes = this.rankLocatorScopes(this.getLocatorScopes(state), element);
    const prefersTextLocator = element.targetHints?.some((hint) => hint.kind === 'text') && element.text;
    if (element.selector) {
      const matched = await this.findFirstScopedLocator(
        scopes,
        (scope) => scope.locator(element.selector!).first(),
      );
      if (matched && await this.locatorSupportsIntent(matched, intent)) {
        return matched;
      }
    }

    if (element.role === 'upload' && element.label) {
      const matched = await this.findFirstScopedLocator(
        scopes,
        (scope) => typeof scope.getByLabel === 'function'
          ? scope.getByLabel(element.label!).first()
          : null,
      );
      if (matched) {
        return matched;
      }
    }

    if (intent !== 'generic') {
      const inferredByFieldKey = element.fieldKey
        ? await this.findInferredControlLocator(scopes, intent, [element.fieldKey])
        : null;
      if (inferredByFieldKey) {
        return inferredByFieldKey;
      }
    }

    if (prefersTextLocator) {
      if (intent !== 'generic') {
        const inferred = await this.findInferredControlLocator(scopes, intent, [element.text!]);
        if (inferred) {
          return inferred;
        }
      }
      const matched = await this.findFirstScopedLocator(
        scopes,
        (scope) => typeof scope.getByText === 'function'
          ? scope.getByText(element.text!, { exact: false }).first()
          : null,
      );
      if (matched && await this.locatorSupportsIntent(matched, intent)) {
        return matched;
      }
    }

    if (element.fieldKey) {
      const matched = await this.findFirstScopedLocator(
        scopes,
        (scope) => scope.locator(this.buildVisibleFieldKeySelector(element.fieldKey!)).first(),
      );
      if (matched) {
        return matched;
      }
    }

    if (element.label) {
      if (intent !== 'generic') {
        const inferred = await this.findInferredControlLocator(scopes, intent, [element.label!]);
        if (inferred) {
          return inferred;
        }
      }
      const matched = await this.findFirstScopedLocator(
        scopes,
        (scope) => typeof scope.getByLabel === 'function'
          ? scope.getByLabel(element.label!).first()
          : null,
      );
      if (matched) {
        return matched;
      }
    }

    if (element.text) {
      if (intent !== 'generic') {
        const inferred = await this.findInferredControlLocator(scopes, intent, [element.text!]);
        if (inferred) {
          return inferred;
        }
      }
      const matched = await this.findFirstScopedLocator(
        scopes,
        (scope) => typeof scope.getByText === 'function'
          ? scope.getByText(element.text!, { exact: false }).first()
          : null,
      );
      if (matched && await this.locatorSupportsIntent(matched, intent)) {
        return matched;
      }
    }

    const imageHint = element.targetHints?.find((hint) => hint.kind === 'image');
    if (imageHint?.imageUrl) {
      const srcSelector = `img[src*="${this.escapeCssValue(imageHint.imageUrl)}"]`;
      const matched = await this.findFirstScopedLocator(
        scopes,
        (scope) => scope.locator(srcSelector).locator('xpath=..').first(),
      );
      if (matched) {
        return matched;
      }
    }

    if (imageHint?.label) {
      const matched = await this.findFirstScopedLocator(
        scopes,
        (scope) => scope.getByAltText(imageHint.label!).locator('xpath=..').first(),
      );
      if (matched) {
        return matched;
      }
    }

    throw new Error(`Unable to build locator for browser element ${element.ref}`);
  }

  private async describeLocatorControl(locator: any): Promise<LocatorControlDescriptor | null> {
    if (!locator || typeof locator.evaluate !== 'function') {
      return null;
    }

    return locator.evaluate((node: any) => {
      const tagName = typeof node?.tagName === 'string'
        ? String(node.tagName).toLowerCase()
        : '';
      const role = String(node?.getAttribute?.('role') || '').toLowerCase();
      const type = tagName === 'input'
        ? String(node?.type || node?.getAttribute?.('type') || '').toLowerCase()
        : '';
      const className = typeof node?.className === 'string'
        ? node.className
        : String(node?.getAttribute?.('class') || '');
      const ariaChecked = String(node?.getAttribute?.('aria-checked') || '').toLowerCase();
      const ariaHaspopup = String(node?.getAttribute?.('aria-haspopup') || '').toLowerCase();
      const contenteditable = String(node?.getAttribute?.('contenteditable') || '').toLowerCase();
      const disabled = Boolean(node?.disabled) || String(node?.getAttribute?.('aria-disabled') || '').toLowerCase() === 'true';
      const readonly = Boolean(node?.readOnly) || String(node?.getAttribute?.('readonly') || '').toLowerCase() === 'true' || String(node?.getAttribute?.('aria-readonly') || '').toLowerCase() === 'true';
      const hiddenAttr = Boolean(node?.hasAttribute?.('hidden'));
      const ariaHidden = String(node?.getAttribute?.('aria-hidden') || '').toLowerCase() === 'true';
      const style = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
        ? window.getComputedStyle(node)
        : null;
      const rect = typeof node?.getBoundingClientRect === 'function'
        ? node.getBoundingClientRect()
        : null;
      const visible = !hiddenAttr
        && !ariaHidden
        && style?.display !== 'none'
        && style?.visibility !== 'hidden'
        && style?.visibility !== 'collapse'
        && style?.opacity !== '0'
        && Boolean(rect && rect.width > 0 && rect.height > 0);
      const componentType = String(
        node?.getAttribute?.('comptype')
        || node?.getAttribute?.('data-comptype')
        || node?.getAttribute?.('data-component')
        || node?.getAttribute?.('data-role')
        || '',
      ).toLowerCase();

      return {
        tagName,
        role,
        type,
        className,
        ariaChecked,
        ariaHaspopup,
        contenteditable,
        disabled,
        readonly,
        visible,
        componentType,
      };
    }).catch(() => null);
  }

  private async locatorSupportsIntent(locator: any, intent: LocatorIntent) {
    if (!locator || intent === 'generic' || typeof locator.evaluate !== 'function') {
      return Boolean(locator);
    }

    const descriptor = await this.describeLocatorControl(locator);
    return this.descriptorSupportsIntent(descriptor, intent);
  }

  private descriptorSupportsIntent(descriptor: LocatorControlDescriptor | null, intent: LocatorIntent) {
    if (!descriptor) {
      return true;
    }

    if (descriptor.visible === false) {
      return false;
    }

    const classBlob = String(descriptor.className || '').toLowerCase();
    const pseudoToggle = classBlob.includes('checkbox') || classBlob.includes('radio');
    const pseudoSelect = classBlob.includes('select') || classBlob.includes('option') || classBlob.includes('picker');

    if (intent === 'editable') {
      return (
        !descriptor.disabled
        && !descriptor.readonly
        && (
        descriptor.tagName === 'textarea'
        || descriptor.contenteditable === 'true'
        || descriptor.role === 'textbox'
        || (descriptor.tagName === 'input' && !['hidden', 'file', 'checkbox', 'radio'].includes(descriptor.type))
        )
      );
    }

    if (intent === 'toggle') {
      return (
        !descriptor.disabled
        && (
        (descriptor.tagName === 'input' && ['checkbox', 'radio'].includes(descriptor.type))
        || ['checkbox', 'radio'].includes(descriptor.role)
        || Boolean(descriptor.ariaChecked)
        || pseudoToggle
        )
      );
    }

    if (intent === 'selectable') {
      return (
        !descriptor.disabled
        && (
        descriptor.tagName === 'select'
        || descriptor.role === 'combobox'
        || descriptor.role === 'listbox'
        || descriptor.ariaHaspopup === 'listbox'
        || (descriptor.tagName === 'input' && ['checkbox', 'radio'].includes(descriptor.type))
        || ['checkbox', 'radio'].includes(descriptor.role)
        || Boolean(descriptor.ariaChecked)
        || pseudoToggle
        || pseudoSelect
        )
      );
    }

    return true;
  }

  private buildNonEditableFieldOutcome(descriptor: LocatorControlDescriptor | null): BrowserFieldOutcome {
    const controlBlob = [
      descriptor?.role,
      descriptor?.type,
      descriptor?.className,
      descriptor?.componentType,
      descriptor?.ariaHaspopup,
    ].filter(Boolean).join(' ').toLowerCase();
    const state: BrowserFieldOutcome['state'] = descriptor?.readonly
      || descriptor?.disabled
      || /selectpeople|selectdept|department|member|person|picker|lookup|tree|dialog|combobox|listbox/.test(controlBlob)
        ? 'system_derived'
        : 'unresolved';

    return {
      state,
      reason: state === 'system_derived'
        ? 'resolved control is not directly editable and appears to be populated by the business system or a picker component'
        : 'resolved control is not directly editable',
      controlRole: descriptor?.role || undefined,
      controlType: descriptor?.componentType || descriptor?.type || descriptor?.tagName || undefined,
    };
  }

  private recordFieldOutcome(
    tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
    outcome: BrowserFieldOutcome,
  ) {
    const fieldKey = String(element?.fieldKey || '').trim();
    const label = String(element?.label || element?.text || '').trim();
    if (!fieldKey && !label) {
      return;
    }
    if (!tab.extractedValues || typeof tab.extractedValues !== 'object' || Array.isArray(tab.extractedValues)) {
      tab.extractedValues = {};
    }

    const fieldOutcomes = (
      tab.extractedValues.fieldOutcomes
      && typeof tab.extractedValues.fieldOutcomes === 'object'
      && !Array.isArray(tab.extractedValues.fieldOutcomes)
    )
      ? tab.extractedValues.fieldOutcomes as Record<string, BrowserFieldOutcome>
      : {};
    if (fieldKey) fieldOutcomes[fieldKey] = outcome;
    if (label) fieldOutcomes[label] = outcome;
    tab.extractedValues.fieldOutcomes = fieldOutcomes;

    if (outcome.state === 'filled' || outcome.state === 'choice_selected' || outcome.state === 'upload_attached') {
      const filledFields = (
        tab.extractedValues.filledFields
        && typeof tab.extractedValues.filledFields === 'object'
        && !Array.isArray(tab.extractedValues.filledFields)
      )
        ? tab.extractedValues.filledFields as Record<string, any>
        : {};
      if (fieldKey) filledFields[fieldKey] = true;
      if (label) filledFields[label] = true;
      tab.extractedValues.filledFields = filledFields;
    }
  }

  private async findInferredControlLocator(
    scopes: PlaywrightLocatorScope[],
    intent: LocatorIntent,
    anchors: string[],
  ) {
    const normalizedAnchors = Array.from(new Set(
      anchors.map((value) => this.normalizeLocatorText(value)).filter(Boolean),
    ));
    if (normalizedAnchors.length === 0) {
      return null;
    }

    for (const entry of scopes) {
      if (typeof entry.scope?.evaluate !== 'function' || typeof entry.scope?.locator !== 'function') {
        continue;
      }

      const selector = await entry.scope.evaluate(({ hints, currentIntent }: any) => {
        const normalize = (value: string | null | undefined) => String(value || '')
          .replace(/\s+/g, ' ')
          .trim();
        const textOf = (node: any) => normalize(node?.textContent);
        const compact = (value: string | null | undefined) => normalize(value)
          .toLowerCase()
          .replace(/[:：*＊()（）]/g, '')
          .replace(/请勾选|请选择|请填写/g, '')
          .replace(/日期|时间/g, '');
        const isElementNode = (node: any) => Boolean(node)
          && typeof node === 'object'
          && Number(node.nodeType) === 1
          && typeof node.tagName === 'string';
        const tagNameOf = (node: any) => isElementNode(node)
          ? String(node.tagName || '').toLowerCase()
          : '';
        const classTokensOf = (node: any) => {
          if (!isElementNode(node)) {
            return [] as string[];
          }

          const className = typeof node.className === 'string'
            ? node.className
            : (typeof node.getAttribute === 'function' ? String(node.getAttribute('class') || '') : '');

          return String(className || '')
            .split(/\s+/g)
            .map((token) => token.trim())
            .filter(Boolean);
        };
        const hintSet = Array.from(new Set((hints || []).map((hint: string) => compact(hint)).filter(Boolean)));

        const isVisible = (node: any) => {
          if (!isElementNode(node)) {
            return false;
          }
          const style = window.getComputedStyle(node);
          if (
            style.display === 'none'
            || style.visibility === 'hidden'
            || style.visibility === 'collapse'
            || style.opacity === '0'
          ) {
            return false;
          }
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };
        const isInteractable = (node: any) => {
          if (!isVisible(node)) {
            return false;
          }
          const disabled = Boolean(node?.disabled) || String(node?.getAttribute?.('aria-disabled') || '').toLowerCase() === 'true';
          if (disabled) {
            return false;
          }
          if (currentIntent === 'editable') {
            const readonly = Boolean(node?.readOnly)
              || String(node?.getAttribute?.('readonly') || '').toLowerCase() === 'true'
              || String(node?.getAttribute?.('aria-readonly') || '').toLowerCase() === 'true';
            if (readonly) {
              return false;
            }
          }
          return true;
        };

        const matchesHint = (text: string | null | undefined) => {
          const value = compact(text);
          return Boolean(value) && hintSet.some((hint: string) => value.includes(hint) || hint.includes(value));
        };

        const controlSelector = currentIntent === 'editable'
          ? 'input:not([type="hidden"]):not([type="file"]), textarea, [contenteditable="true"], [role="textbox"]'
          : currentIntent === 'selectable'
            ? 'select, input[type="radio"], input[type="checkbox"], [role="combobox"], [role="listbox"], [aria-haspopup="listbox"], [role="checkbox"], [role="radio"], [aria-checked], [class*="checkbox"], [class*="radio"], [class*="select"]'
            : 'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [aria-checked], [class*="checkbox"], [class*="radio"]';

        const controls = Array.from(document.querySelectorAll(controlSelector))
          .filter((node) => isInteractable(node)) as Element[];
        if (controls.length === 0) {
          return null;
        }

        const attributeTextsOf = (node: any) => {
          if (!isElementNode(node)) {
            return [] as string[];
          }

          const validateAttr = typeof node.getAttribute === 'function'
            ? String(node.getAttribute('validate') || '')
            : '';
          const validateName = validateAttr.match(/name:\s*"?([^",}]+)"?/i)?.[1] || '';
          const closestRow = node.closest?.('tr');
          const closestCell = node.closest?.('td, th');
          return [
            textOf(node),
            typeof node.getAttribute === 'function' ? String(node.getAttribute('aria-label') || '') : '',
            typeof node.getAttribute === 'function' ? String(node.getAttribute('title') || '') : '',
            typeof node.getAttribute === 'function' ? String(node.getAttribute('placeholder') || '') : '',
            typeof node.getAttribute === 'function' ? String(node.getAttribute('name') || '') : '',
            typeof node.getAttribute === 'function' ? String(node.getAttribute('id') || '') : '',
            validateName,
            validateAttr,
            textOf(node.previousElementSibling),
            textOf(node.nextElementSibling),
            textOf(closestCell),
            textOf(closestRow),
            textOf(closestCell?.previousElementSibling),
            textOf(closestCell?.nextElementSibling),
            textOf(node.closest?.('section, div, li, fieldset')?.previousElementSibling),
            textOf(node.closest?.('section, div, li, fieldset')?.nextElementSibling),
          ].filter(Boolean);
        };

        const anchorNodes = Array.from(document.querySelectorAll('label, span, div, td, th, pre, font, strong, b, p, li, dt, dd'))
          .filter((node) => isVisible(node))
          .filter((node) => {
            const text = normalize(node.textContent);
            return text && text.length <= 200 && matchesHint(text);
          }) as Element[];

        const cssEscape = (value: string) => value.replace(/([ !"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');

        const cssPath = (node: any) => {
          if (!isElementNode(node)) {
            return undefined;
          }
          if (node.id) {
            return `#${cssEscape(node.id)}`;
          }
          const parts: string[] = [];
          let current: Element | null = node;
          while (current && parts.length < 6) {
            let selector = current.tagName.toLowerCase();
            const safeClasses = classTokensOf(current)
              .filter((token) => /^[A-Za-z0-9_-]+$/.test(token))
              .slice(0, 2);
            if (safeClasses.length > 0) {
              if (safeClasses.length > 0) {
                selector += '.' + safeClasses.map((token) => cssEscape(token)).join('.');
              }
            } else if (current.parentElement) {
              const siblings = Array.from(current.parentElement.children)
                .filter((item) => item.tagName === current!.tagName);
              selector += `:nth-of-type(${siblings.indexOf(current) + 1})`;
            }
            parts.unshift(selector);
            current = current.parentElement;
          }
          return parts.join(' > ');
        };

        const score = (anchor: Element, control: Element) => {
          const anchorRect = anchor.getBoundingClientRect();
          const controlRect = control.getBoundingClientRect();
          let total = 1000;
          total -= Math.min(500, Math.abs(controlRect.left - anchorRect.left) + Math.abs(controlRect.top - anchorRect.top));
          if (anchor === control.closest('label')) total += 500;
          if (anchor.parentElement && anchor.parentElement.contains(control)) total += 350;
          if (anchor.parentElement === control.parentElement) total += 220;
          if (anchor.nextElementSibling === control || anchor.previousElementSibling === control) total += 260;
          if (anchor.closest('tr') && anchor.closest('tr') === control.closest('tr')) total += 200;
          if (anchor.closest('td') && anchor.closest('td') === control.closest('td')) total += 240;
          if (anchor.closest('li') && anchor.closest('li') === control.closest('li')) total += 180;
          return total;
        };

        let best: { selector: string; score: number } | null = null;
        const consider = (anchor: Element, control: Element | null | undefined) => {
          if (!control || !isInteractable(control)) {
            return;
          }
          if (currentIntent === 'toggle') {
            const tag = tagNameOf(control);
            const role = String(control.getAttribute('role') || '').toLowerCase();
            const type = tag === 'input'
              ? String((control as any).type || control.getAttribute('type') || '').toLowerCase()
              : '';
            const classTokens = classTokensOf(control);
            const pseudoToggle = classTokens.some((token) => token.includes('checkbox') || token.includes('radio'))
              || Boolean(String(control.getAttribute('aria-checked') || '').trim());
            if (!['input', 'label', 'span', 'div', 'section'].includes(tag) && !['checkbox', 'radio'].includes(role) && !pseudoToggle) {
              return;
            }
            if (tag === 'input' && !['checkbox', 'radio'].includes(type)) {
              return;
            }
          }

          const selector = cssPath(control);
          if (!selector) {
            return;
          }
          const currentScore = score(anchor, control);
          if (!best || currentScore > best.score) {
            best = { selector, score: currentScore };
          }
        };

        for (const control of controls) {
          if (attributeTextsOf(control).some((text) => matchesHint(text))) {
            consider(control, control);
          }
        }

        for (const anchor of anchorNodes) {
          const labelControl = tagNameOf(anchor) === 'label' && 'control' in anchor
            ? (anchor as any).control
            : null;
          if (labelControl) {
            consider(anchor, labelControl);
          }

          consider(anchor, anchor.querySelector(controlSelector));

          const row = anchor.closest('tr, li, .ant-form-item, .el-form-item, .form-group, .field, .item, .row, .ant-row, .el-row');
          if (row) {
            const rowControl = row.querySelector(controlSelector);
            consider(anchor, rowControl);
            for (const candidate of Array.from(row.querySelectorAll(controlSelector)).slice(0, 24)) {
              consider(anchor, candidate as Element);
            }
          }

          const cell = anchor.closest('td, th');
          const tableRow = anchor.closest('tr');
          if (tableRow) {
            const tableCells = Array.from(tableRow.querySelectorAll('td, th'));
            for (const candidateCell of tableCells) {
              if (candidateCell === cell) {
                continue;
              }
              consider(anchor, candidateCell.querySelector(controlSelector));
            }
          }

          if (cell?.nextElementSibling) {
            consider(anchor, cell.nextElementSibling.querySelector(controlSelector));
          }
          if (cell?.previousElementSibling) {
            consider(anchor, cell.previousElementSibling.querySelector(controlSelector));
          }

          const siblings = [anchor.nextElementSibling, anchor.previousElementSibling];
          for (const sibling of siblings) {
            if (sibling && sibling.matches(controlSelector)) {
              consider(anchor, sibling);
            }
          }

          for (const control of controls.slice(0, 64)) {
            consider(anchor, control);
          }
        }

        return best?.selector || null;
      }, {
        hints: normalizedAnchors,
        currentIntent: intent,
      }).catch(() => null);

      if (!selector) {
        continue;
      }

      const locator = entry.scope.locator(selector).first();
      const count = await locator.count().catch(() => 0);
      if (count > 0) {
        return locator;
      }
    }

    return null;
  }

  private async resolveUploadLocator(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
  ): Promise<UploadLocatorMatch> {
    if (!element) {
      throw new Error('Browser upload target is required');
    }

    const deadline = Date.now() + 15000;
    let lastError: Error | null = null;

    while (Date.now() <= deadline) {
      try {
        const match = await this.tryResolveUploadLocator(session, element);
        if (match) {
          return match;
        }
      } catch (error: any) {
        lastError = error instanceof Error
          ? error
          : new Error(error?.message || String(error));
      }

      const state = await this.ensureSession(session);
      if (typeof state.page.waitForTimeout === 'function') {
        await state.page.waitForTimeout(500).catch(() => undefined);
      } else {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }

    if (lastError) {
      throw lastError;
    }

    const debug = await this.describeUploadLocatorState(session, element).catch(() => null);
    if (debug) {
      console.warn('[PlaywrightBrowserEngineAdapter] Upload locator unresolved', JSON.stringify(debug));
    }

    throw new Error(`Unable to resolve upload locator for ${element.label || element.text || element.fieldKey || element.ref}`);
  }

  private async tryResolveUploadLocator(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement,
  ): Promise<UploadLocatorMatch | null> {
    const state = await this.ensureSession(session);
    const scopes = this.getLocatorScopes(state);
    const labels = this.collectUploadLocatorLabels(element);

    if (element.selector) {
      const selectorMatch = await this.findUploadLocatorBySelector(scopes, element.selector);
      if (selectorMatch) {
        return selectorMatch;
      }
    }

    if (element.fieldKey) {
      const fieldKeySelector = `input[type="file"][name="${this.escapeCssValue(element.fieldKey)}"], input[type="file"][id="${this.escapeCssValue(element.fieldKey)}"]`;
      const fieldKeyMatch = await this.findFirstMatchingLocator(
        scopes,
        (scope) => scope.locator(fieldKeySelector).first(),
      );
      if (fieldKeyMatch) {
        return fieldKeyMatch;
      }
    }

    for (const label of labels) {
      const labelMatch = await this.findFirstMatchingLocator(
        scopes,
        (scope) => typeof scope.getByLabel === 'function'
          ? scope.getByLabel(label).first()
          : null,
      );
      if (labelMatch) {
        return labelMatch;
      }
    }

    for (const label of labels) {
      const attributeSelector = [
        `input[type="file"][name*="${this.escapeCssValue(label)}"]`,
        `input[type="file"][id*="${this.escapeCssValue(label)}"]`,
        `input[type="file"][title*="${this.escapeCssValue(label)}"]`,
        `input[type="file"][aria-label*="${this.escapeCssValue(label)}"]`,
        `input[type="file"][placeholder*="${this.escapeCssValue(label)}"]`,
      ].join(', ');
      const attributeMatch = await this.findFirstMatchingLocator(
        scopes,
        (scope) => scope.locator(attributeSelector).first(),
      );
      if (attributeMatch) {
        return attributeMatch;
      }
    }

    const inferredMatch = await this.findInferredUploadLocator(scopes, element, labels);
    if (inferredMatch) {
      return inferredMatch;
    }

    const uniqueFileInput = await this.findUniqueFileInputLocator(scopes);
    if (uniqueFileInput) {
      return uniqueFileInput;
    }

    return null;
  }

  private async findUploadLocatorBySelector(
    scopes: PlaywrightLocatorScope[],
    selector: string,
  ): Promise<UploadLocatorMatch | null> {
    for (const entry of scopes) {
      const nestedLocator = entry.scope.locator(selector).locator('input[type="file"]').first();
      const nestedCount = await nestedLocator.count().catch(() => 0);
      if (nestedCount > 0) {
        return {
          locator: nestedLocator,
          requestFieldName: await this.readLocatorRequestFieldName(nestedLocator),
        };
      }

      const directLocator = entry.scope.locator(selector).first();
      const directCount = await directLocator.count().catch(() => 0);
      if (directCount === 0) {
        continue;
      }

      const isDirectFileInput = await directLocator.evaluate((node: any) => {
        const tagName = typeof node?.tagName === 'string'
          ? String(node.tagName).toLowerCase()
          : '';
        const type = tagName === 'input'
          ? String(node?.type || node?.getAttribute?.('type') || '').toLowerCase()
          : '';
        return tagName === 'input' && type === 'file';
      }).catch(() => false);
      if (!isDirectFileInput) {
        continue;
      }

      return {
        locator: directLocator,
        requestFieldName: await this.readLocatorRequestFieldName(directLocator),
      };
    }

    return null;
  }

  private getLocatorScopes(state: PlaywrightSessionState): PlaywrightLocatorScope[] {
    const scopes: PlaywrightLocatorScope[] = [{
      scope: state.page,
      description: 'page',
    }];

    if (typeof state.page.frames === 'function') {
      const mainFrame = typeof state.page.mainFrame === 'function'
        ? state.page.mainFrame()
        : undefined;
      for (const frame of state.page.frames()) {
        if (!frame || frame === mainFrame) {
          continue;
        }
        scopes.push({
          scope: frame,
          description: `frame:${typeof frame.url === 'function' ? frame.url() : 'unknown'}`,
        });
      }
    }

    return scopes;
  }

  private async captureScope(scope: any): Promise<BrowserPageCapture | undefined> {
    if (typeof scope?.evaluate !== 'function') {
      return undefined;
    }

    const capture = await scope.evaluate(CAPTURE_PAGE_SCRIPT).catch(() => undefined);
    return capture as BrowserPageCapture | undefined;
  }

  private mergeCapturedScopes(
    pageCapture: BrowserPageCapture | undefined,
    frameCaptures: Array<{ regionId: string; url: string; capture: BrowserPageCapture }>,
  ): BrowserPageCapture | undefined {
    if (!pageCapture && frameCaptures.length === 0) {
      return undefined;
    }

    const base: BrowserPageCapture = pageCapture
      ? JSON.parse(JSON.stringify(pageCapture))
      : {
          title: '',
          url: '',
          regions: [],
          forms: [],
          tables: [],
          dialogs: [],
          importantTexts: [],
          interactiveElements: [],
        };

    for (const frameEntry of frameCaptures) {
      const frameUrl = String(frameEntry.url || '').trim();
      base.regions = [
        ...(base.regions || []),
        {
          id: frameEntry.regionId,
          role: 'main',
          name: `Frame ${frameEntry.regionId}`,
          summary: frameUrl || 'iframe scope',
          elementSelectors: frameEntry.capture.interactiveElements
            .map((element) => element.selector)
            .filter(Boolean) as string[],
        },
      ];
      base.forms = [
        ...(base.forms || []),
        ...(frameEntry.capture.forms || []).map((form) => ({
          ...form,
          id: `${frameEntry.regionId}:${form.id}`,
          name: `${form.name} [Frame]`,
        })),
      ];
      base.tables = [
        ...(base.tables || []),
        ...(frameEntry.capture.tables || []).map((table) => ({
          ...table,
          id: `${frameEntry.regionId}:${table.id}`,
        })),
      ];
      base.dialogs = [
        ...(base.dialogs || []),
        ...(frameEntry.capture.dialogs || []).map((dialog) => ({
          ...dialog,
          id: `${frameEntry.regionId}:${dialog.id}`,
        })),
      ];
      base.importantTexts = Array.from(new Set([
        ...(base.importantTexts || []),
        ...(frameEntry.capture.importantTexts || []).map((text) => `[Frame] ${text}`),
      ]));
      base.interactiveElements = [
        ...(base.interactiveElements || []),
        ...(frameEntry.capture.interactiveElements || []).map((element) => ({
          ...element,
          regionId: frameEntry.regionId,
          targetHints: [
            ...(element.targetHints || []),
            ...(frameUrl ? [{ kind: 'url', value: frameUrl, label: 'scope:frame' } as PageTargetDefinition] : []),
          ],
        })),
      ];
    }

    return base;
  }

  private rankLocatorScopes(
    scopes: PlaywrightLocatorScope[],
    element: BrowserSnapshotElement,
  ) {
    const preferredFrameUrl = this.extractFrameScopeUrl(element);
    if (!preferredFrameUrl) {
      return scopes;
    }

    const normalized = preferredFrameUrl.trim();
    return [
      ...scopes.filter((entry) => entry.description.includes(normalized)),
      ...scopes.filter((entry) => !entry.description.includes(normalized)),
    ];
  }

  private extractFrameScopeUrl(element: BrowserSnapshotElement) {
    return element.targetHints?.find((hint) =>
      hint.kind === 'url' && hint.label === 'scope:frame',
    )?.value;
  }

  private async findFirstScopedLocator(
    scopes: PlaywrightLocatorScope[],
    buildLocator: (scope: any) => any,
  ) {
    for (const entry of scopes) {
      const locator = buildLocator(entry.scope);
      if (!locator) {
        continue;
      }

      if (typeof locator.count === 'function') {
        const count = await locator.count().catch(() => 0);
        if (!count) {
          continue;
        }
      }

      return locator;
    }

    return null;
  }

  private collectUploadLocatorLabels(element: BrowserSnapshotElement) {
    return Array.from(new Set([
      element.label,
      element.text,
      ...((element.targetHints || []).flatMap((hint) => [hint.label, hint.value])),
    ]
      .map((value) => this.normalizeLocatorText(value))
      .filter(Boolean))) as string[];
  }

  private normalizeLocatorText(value: string | undefined) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  private async findFirstMatchingLocator(
    scopes: PlaywrightLocatorScope[],
    buildLocator: (scope: any) => any,
  ): Promise<UploadLocatorMatch | null> {
    for (const entry of scopes) {
      const locator = buildLocator(entry.scope);
      const count = await locator.count().catch(() => 0);
      if (!count) {
        continue;
      }

      return {
        locator,
        requestFieldName: await this.readLocatorRequestFieldName(locator),
      };
    }

    return null;
  }

  private async findInferredUploadLocator(
    scopes: PlaywrightLocatorScope[],
    element: BrowserSnapshotElement,
    labels: string[],
  ): Promise<UploadLocatorMatch | null> {
    const candidates = await this.collectUploadLocatorCandidates(scopes);
    if (candidates.length === 0) {
      return null;
    }

    const judgement = await this.uploadLocatorInference.infer({
      element: {
        ref: element.ref,
        fieldKey: element.fieldKey,
        label: element.label,
        text: element.text,
        targetHints: element.targetHints,
      },
      labels,
      preferredFrameUrl: this.extractFrameScopeUrl(element),
      candidates: candidates.map((candidate) => ({
        candidateId: candidate.candidateId,
        scopeDescription: candidate.scopeDescription,
        scopeUrl: candidate.scopeUrl,
        requestFieldName: candidate.requestFieldName,
        inputName: candidate.inputName,
        inputId: candidate.inputId,
        directMeta: candidate.directMeta,
        nearbyText: candidate.nearbyText,
        fileInputCountInScope: candidate.fileInputCountInScope,
      })),
    });

    if (!judgement.canResolve || !judgement.matchedCandidateId) {
      return null;
    }

    const matched = candidates.find((candidate) => candidate.candidateId === judgement.matchedCandidateId);
    return matched
      ? {
          locator: matched.locator,
          requestFieldName: matched.requestFieldName,
        }
      : null;
  }

  private async collectUploadLocatorCandidates(
    scopes: PlaywrightLocatorScope[],
  ): Promise<UploadLocatorCandidateMatch[]> {
    const collected: UploadLocatorCandidateMatch[] = [];

    for (let scopeIndex = 0; scopeIndex < scopes.length; scopeIndex += 1) {
      const entry = scopes[scopeIndex];
      if (typeof entry.scope?.evaluate !== 'function') {
        continue;
      }

      const candidates = await entry.scope.evaluate(() => {
        const normalize = (value: string | null | undefined) => String(value || '')
          .replace(/\s+/g, ' ')
          .trim();
        const fileInputs = Array.from(document.querySelectorAll('input[type="file"]')) as HTMLInputElement[];
        const readNearbyText = (input: HTMLInputElement) => {
          const chunks = [
            input.closest('label')?.textContent,
            input.id ? document.querySelector(`label[for="${input.id}"]`)?.textContent : '',
            input.parentElement?.textContent,
            input.closest('[class*="upload"], [class*="attach"], [id*="upload"], [id*="attach"]')?.textContent,
            input.previousElementSibling?.textContent,
            input.nextElementSibling?.textContent,
          ];
          return normalize(chunks.filter(Boolean).join(' '));
        };

        return fileInputs.map((input, index) => ({
          index,
          requestFieldName: normalize(input.name || input.id || ''),
          inputName: normalize(input.name || ''),
          inputId: normalize(input.id || ''),
          directMeta: normalize([
            input.name,
            input.id,
            input.title,
            input.getAttribute('aria-label'),
            input.getAttribute('placeholder'),
            input.className,
          ].filter(Boolean).join(' ')),
          nearbyText: readNearbyText(input),
          fileInputCountInScope: fileInputs.length,
        }));
      }).catch(() => []);

      if (!Array.isArray(candidates)) {
        continue;
      }

      for (const candidate of candidates) {
        if (!Number.isFinite(candidate?.index)) {
          continue;
        }

        collected.push({
          candidateId: `scope-${scopeIndex}:${candidate.index}`,
          locator: entry.scope.locator('input[type="file"]').nth(candidate.index),
          requestFieldName: candidate.requestFieldName || undefined,
          scopeDescription: entry.description,
          scopeUrl: typeof entry.scope?.url === 'function' ? entry.scope.url() : undefined,
          inputName: candidate.inputName || undefined,
          inputId: candidate.inputId || undefined,
          directMeta: candidate.directMeta || undefined,
          nearbyText: candidate.nearbyText || undefined,
          fileInputCountInScope: candidate.fileInputCountInScope,
        });
      }
    }

    return collected;
  }

  private async findUniqueFileInputLocator(
    scopes: PlaywrightLocatorScope[],
  ): Promise<UploadLocatorMatch | null> {
    const matches: Array<{ scope: any; index: number; requestFieldName?: string }> = [];

    for (const entry of scopes) {
      const count = await entry.scope.locator('input[type="file"]').count().catch(() => 0);
      for (let index = 0; index < count; index += 1) {
        const locator = entry.scope.locator('input[type="file"]').nth(index);
        matches.push({
          scope: entry.scope,
          index,
          requestFieldName: await this.readLocatorRequestFieldName(locator),
        });
      }
    }

    if (matches.length !== 1) {
      return null;
    }

    return {
      locator: matches[0].scope.locator('input[type="file"]').nth(matches[0].index),
      requestFieldName: matches[0].requestFieldName,
    };
  }

  private async readLocatorRequestFieldName(locator: any) {
    return locator.evaluate((node: any) => {
      const tagName = typeof node?.tagName === 'string'
        ? String(node.tagName).toLowerCase()
        : '';
      if (tagName !== 'input') {
        return '';
      }
      return String(node?.name || node?.id || '').trim();
    }).catch(() => '');
  }

  private async describeUploadLocatorState(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement,
  ) {
    const state = await this.ensureSession(session);
    const scopes = this.getLocatorScopes(state);
    const labels = this.collectUploadLocatorLabels(element);
    const scopeSummaries = await Promise.all(scopes.map(async (entry) => {
      const fileInputCount = await entry.scope.locator('input[type="file"]').count().catch(() => 0);
      const bodyPreview = typeof entry.scope?.evaluate === 'function'
        ? await entry.scope.evaluate(() =>
          (document.body?.innerText || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 300),
        ).catch(() => '')
        : '';

      return {
        description: entry.description,
        fileInputCount,
        url: typeof entry.scope?.url === 'function' ? entry.scope.url() : state.page.url(),
        bodyPreview,
      };
    }));

    return {
      element: {
        ref: element.ref,
        fieldKey: element.fieldKey,
        label: element.label,
        text: element.text,
      },
      labels,
      pageUrl: state.page.url(),
      scopeSummaries,
    };
  }

  private normalizeInputFiles(value: any) {
    const items = Array.isArray(value) ? value : [value];
    return items.map((item: any, index: number) => {
      const resolvedName = item?.filename || item?.fileName || item?.name || `upload-${index + 1}.bin`;
      const resolvedMimeType = item?.mimeType || item?.type || 'application/octet-stream';

      if (Buffer.isBuffer(item)) {
        return {
          name: resolvedName,
          mimeType: resolvedMimeType,
          buffer: item,
        };
      }

      if (item && Buffer.isBuffer(item.buffer)) {
        return {
          name: resolvedName,
          mimeType: resolvedMimeType,
          buffer: item.buffer,
        };
      }

      if (item && Buffer.isBuffer(item.content)) {
        return {
          name: resolvedName,
          mimeType: resolvedMimeType,
          buffer: item.content,
        };
      }

      if (item && typeof item.content === 'string') {
        return {
          name: resolvedName,
          mimeType: resolvedMimeType,
          buffer: Buffer.from(item.content, 'base64'),
        };
      }

      if (item && item.content instanceof Uint8Array) {
        return {
          name: resolvedName,
          mimeType: resolvedMimeType,
          buffer: Buffer.from(item.content),
        };
      }

      if (item && item.buffer instanceof Uint8Array) {
        return {
          name: resolvedName,
          mimeType: resolvedMimeType,
          buffer: Buffer.from(item.buffer),
        };
      }

      if (item && item.content instanceof ArrayBuffer) {
        return {
          name: resolvedName,
          mimeType: resolvedMimeType,
          buffer: Buffer.from(item.content),
        };
      }

      if (typeof item === 'string') {
        return item;
      }

      throw new Error('Unsupported upload payload for Playwright engine');
    });
  }

  private escapeCssValue(value: string) {
    return value.replace(/["\\]/g, '\\$&');
  }

  private buildVisibleFieldKeySelector(fieldKey: string) {
    const escaped = this.escapeCssValue(fieldKey);
    return `[name="${escaped}"]:visible, [id="${escaped}"]:visible`;
  }

  private async tryTemplateClick(
    page: any,
    tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
    target?: PageTargetDefinition,
  ) {
    if (!target || target.kind !== 'image') {
      return undefined;
    }

    const pageCapture = tab.artifacts.lastPageCapture as BrowserPageCapture | undefined;
    const candidates = this.collectImageCandidates(pageCapture, element);
    if (candidates.length === 0) {
      return undefined;
    }

    try {
      const screenshot = await page.screenshot({ type: 'png', fullPage: false });
      const matched = await this.pngTemplateMatcher.matchTargetOnScreenshot(screenshot, target, candidates);
      if (!matched.matched || !matched.bounds) {
        return undefined;
      }

      await page.mouse.click(
        matched.bounds.x + matched.bounds.width / 2,
        matched.bounds.y + matched.bounds.height / 2,
      );
      tab.artifacts.lastTemplateMatchScore = matched.score;
      return matched.element;
    } catch (error: any) {
      tab.artifacts.lastTemplateMatchError = error.message || String(error);
      return undefined;
    }
  }

  private collectImageCandidates(pageCapture: BrowserPageCapture | undefined, currentElement: BrowserSnapshotElement | undefined) {
    const candidates = (pageCapture?.interactiveElements || [])
      .filter((element) => !!element.bounds)
      .filter((element) =>
        (element.targetHints || []).some((hint) => hint.kind === 'image')
        || element.role === 'button'
        || element.role === 'link',
      );

    if (currentElement?.bounds) {
      candidates.unshift(currentElement);
    }

    const unique = new Map<string, BrowserSnapshotElement>();
    for (const candidate of candidates) {
      const key = candidate.selector || `${candidate.bounds?.x}:${candidate.bounds?.y}:${candidate.bounds?.width}:${candidate.bounds?.height}`;
      if (!unique.has(key)) {
        unique.set(key, candidate as BrowserSnapshotElement);
      }
    }
    return [...unique.values()];
  }
}
