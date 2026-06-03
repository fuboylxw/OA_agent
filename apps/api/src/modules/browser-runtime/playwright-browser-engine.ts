import * as path from 'path';
import type { BrowserSnapshotElement, PageTargetDefinition } from '@uniflow/shared-types';
import { BrowserUploadLocatorInferenceEngine } from '@uniflow/compat-engine';
import type {
  BrowserElementReadbackCapture,
  BrowserFieldOutcome,
  BrowserObservedFieldState,
  BrowserPageCapture,
  BrowserSessionRecord,
  BrowserTabRecord,
} from './browser-runtime.types';
import type { BrowserEngineAdapter } from './browser-engine-adapter';
import { PngImageTemplateMatcher } from './png-image-template-matcher';
import { playwrightLaunchManager } from './playwright-launch-manager';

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
  scope?: any;
  requestFieldName?: string;
  actualFieldKey?: string;
  actualFieldLabel?: string;
  actualFieldId?: string;
  actualFieldName?: string;
  actualFieldSelector?: string;
  actualControlRole?: string;
  actualControlType?: string;
  actualComponentType?: string;
  postSetInputFiles?: ((inputFiles: any[]) => Promise<void>) | undefined;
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

interface UploadTriggerMatch extends UploadLocatorMatch {
  scopeDescription: string;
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

    const tag = node.tagName.toLowerCase();
    const role = String(node.getAttribute('role') || '').toLowerCase();
    const inputType = tag === 'input'
      ? String(node.getAttribute('type') || node.type || '').toLowerCase()
      : '';
    const isActionElement = tag === 'button'
      || tag === 'a'
      || role === 'button'
      || role === 'link'
      || (tag === 'input' && ['button', 'submit', 'reset'].includes(inputType));
    if (isActionElement) {
      const directText = normalizeLabel(
        ('value' in node && typeof node.value === 'string' ? node.value : '')
        || node.getAttribute('aria-label')
        || node.getAttribute('title')
        || Array.from(node.childNodes || [])
          .filter((child) => child && child.nodeType === Node.TEXT_NODE)
          .map((child) => child.textContent || '')
          .join(' ')
        || node.textContent,
      );
      if (directText) {
        return directText;
      }
    }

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

const OBSERVED_FIELD_CONTROL_LOCATOR_SCRIPT = String.raw`
const hints = Array.isArray(input?.hints) ? input.hints : [];
const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const compact = (value) => normalize(value)
  .toLowerCase()
  .replace(/[:：*＊()（）]/g, '')
  .replace(/请勾选|请选择|请填写/g, '')
  .replace(/日期|时间/g, '');
const isElementNode = (node) => Boolean(node)
  && typeof node === 'object'
  && Number(node.nodeType) === 1
  && typeof node.tagName === 'string';
const isVisible = (node) => {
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
const cssEscape = (value) => {
  const raw = String(value || '');
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(raw);
  }
  return raw.replace(/[^A-Za-z0-9_-]/g, '\\$&');
};
const cssPath = (node) => {
  if (!isElementNode(node)) {
    return '';
  }
  if (node.id) {
    return '#' + cssEscape(node.id);
  }
  const parts = [];
  let current = node;
  while (current && parts.length < 7) {
    let selector = String(current.tagName || '').toLowerCase();
    const classes = String(current.getAttribute?.('class') || '')
      .split(/\s+/g)
      .filter((item) => /^[A-Za-z0-9_-]+$/.test(item))
      .slice(0, 2);
    if (classes.length > 0) {
      selector += '.' + classes.map(cssEscape).join('.');
    } else if (current.parentElement) {
      const siblings = Array.from(current.parentElement.children).filter((item) => item.tagName === current.tagName);
      selector += ':nth-of-type(' + (siblings.indexOf(current) + 1) + ')';
    }
    parts.unshift(selector);
    current = current.parentElement;
  }
  return parts.join(' > ');
};
const hintSet = Array.from(new Set(hints.map((hint) => compact(hint)).filter(Boolean)));
const matchesHint = (text) => {
  const value = compact(text);
  return Boolean(value) && hintSet.some((hint) => value === hint || value.includes(hint) || hint.includes(value));
};
const controlSelector = [
  'input:not([type="hidden"])',
  'textarea',
  'select',
  '[contenteditable="true"]',
  '[role="textbox"]',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[aria-checked]',
  '[aria-haspopup="listbox"]',
  '[class*="field-content"]',
  '[class*="input"]',
  '[class*="text"]',
  '[class*="select"]',
  '[class*="picker"]',
  '[class*="people"]',
  '[class*="dept"]',
  '[class*="date"]',
  '[class*="radio"]',
  '[class*="checkbox"]',
].join(', ');
const labelNodes = Array.from(document.querySelectorAll('label, span, div, td, th, pre, font, strong, b, p, li, dt, dd, section'))
  .filter((node) => isVisible(node))
  .filter((node) => {
    const text = normalize(node.textContent);
    return text && text.length <= 220 && matchesHint(text);
  });
const selectors = [];
const weightedSelectors = [];
for (const labelNode of labelNodes) {
  const labelCell = labelNode.closest('td, th');
  const row = labelNode.closest('tr');
  const pushControl = (control, score) => {
    if (!control || !isVisible(control)) {
      return;
    }
    const selector = cssPath(control);
    if (!selector) {
      return;
    }
    selectors.push(selector);
    weightedSelectors.push({ selector, score: Number(score || 0) });
  };
  if (labelCell?.nextElementSibling) {
    const adjacentControls = Array.from(labelCell.nextElementSibling.querySelectorAll(controlSelector))
      .filter((node) => isVisible(node));
    for (const control of adjacentControls) {
      pushControl(control, 1000);
    }
  }
  if (labelCell?.nextElementSibling?.nextElementSibling) {
    const nearbyControls = Array.from(labelCell.nextElementSibling.nextElementSibling.querySelectorAll(controlSelector))
      .filter((node) => isVisible(node));
    for (const control of nearbyControls) {
      pushControl(control, 700);
    }
  }
  if (row) {
    const cells = Array.from(row.querySelectorAll('td, th'));
    const labelIndex = labelCell ? cells.indexOf(labelCell) : -1;
    for (let index = 0; index < cells.length; index += 1) {
      if (index <= labelIndex) {
        continue;
      }
      const distance = labelIndex >= 0 ? index - labelIndex : 9;
      if (distance > 2) {
        continue;
      }
      const cell = cells[index];
      const rowControls = Array.from(cell.querySelectorAll(controlSelector))
        .filter((node) => isVisible(node));
      for (const control of rowControls) {
        pushControl(control, 900 - (distance * 120));
      }
    }
  }
  const roots = [
    labelNode.closest('tr'),
    labelNode.closest('td, th'),
    labelNode.parentElement,
    labelNode.nextElementSibling,
    labelNode.previousElementSibling,
    document.body,
  ].filter(Boolean);
  for (const root of roots) {
    const controls = Array.from(root.querySelectorAll(controlSelector))
      .filter((node) => isVisible(node));
    for (const control of controls) {
      pushControl(control, root === row ? 200 : root === labelCell ? 300 : 100);
    }
  }
}
if (weightedSelectors.length > 0) {
  weightedSelectors.sort((left, right) => right.score - left.score);
  return weightedSelectors[0]?.selector || null;
}
return Array.from(new Set(selectors)).slice(0, 20)[0] || null;
`;

const OBSERVED_UPLOAD_TRIGGER_LOCATOR_SCRIPT = String.raw`
const hints = Array.isArray(input?.hints) ? input.hints : [];
const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const compact = (value) => normalize(value)
  .toLowerCase()
  .replace(/[:：*＊()（）]/g, '')
  .replace(/请上传|请添加|请填写|请勾选|请选择/g, '');
const isElementNode = (node) => Boolean(node)
  && typeof node === 'object'
  && Number(node.nodeType) === 1
  && typeof node.tagName === 'string';
const isVisible = (node) => {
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
const cssEscape = (value) => {
  const raw = String(value || '');
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(raw);
  }
  return raw.replace(/[^A-Za-z0-9_-]/g, '\\$&');
};
const cssPath = (node) => {
  if (!isElementNode(node)) {
    return '';
  }
  if (node.id) {
    return '#' + cssEscape(node.id);
  }
  const parts = [];
  let current = node;
  while (current && parts.length < 7) {
    let selector = String(current.tagName || '').toLowerCase();
    const classes = String(current.getAttribute?.('class') || '')
      .split(/\s+/g)
      .filter((item) => /^[A-Za-z0-9_-]+$/.test(item))
      .slice(0, 2);
    if (classes.length > 0) {
      selector += '.' + classes.map(cssEscape).join('.');
    } else if (current.parentElement) {
      const siblings = Array.from(current.parentElement.children).filter((item) => item.tagName === current.tagName);
      selector += ':nth-of-type(' + (siblings.indexOf(current) + 1) + ')';
    }
    parts.unshift(selector);
    current = current.parentElement;
  }
  return parts.join(' > ');
};
const hintSet = Array.from(new Set(hints.map((hint) => compact(hint)).filter(Boolean)));
const matchesHint = (text) => {
  const value = compact(text);
  return Boolean(value) && hintSet.some((hint) => value === hint || value.includes(hint) || hint.includes(value));
};
const uploadishSelector = [
  'input[type="file"]',
  'button',
  'a',
  '[role="button"]',
  '[class*="attach"]',
  '[class*="upload"]',
  '[class*="file"]',
  '[class*="picker"]',
  '[class*="field-content"]',
  '[class*="field-content-wrapper"]',
].join(', ');
const labelNodes = Array.from(document.querySelectorAll('label, span, div, td, th, pre, font, strong, b, p, li, dt, dd, section'))
  .filter((node) => isVisible(node))
  .filter((node) => {
    const text = normalize(node.textContent);
    return text && text.length <= 240 && matchesHint(text);
  });
let best = null;
const consider = (node, score) => {
  if (!isElementNode(node) || !isVisible(node)) {
    return;
  }
  const selector = cssPath(node);
  if (!selector) {
    return;
  }
  const tagName = String(node.tagName || '').toLowerCase();
  const type = String(node.getAttribute?.('type') || '').toLowerCase();
  const classBlob = [
    node.getAttribute?.('class'),
    node.getAttribute?.('id'),
    node.getAttribute?.('name'),
    node.getAttribute?.('title'),
    node.getAttribute?.('aria-label'),
    node.textContent,
  ].filter(Boolean).join(' ').toLowerCase();
  let total = Number(score || 0);
  if (tagName === 'input' && type === 'file') total += 1500;
  if (/attach|upload|file|附件|上传|文件|材料/.test(classBlob)) total += 900;
  if (/picker/.test(classBlob)) total += 700;
  if (/field-content/.test(classBlob)) total += 400;
  if (tagName === 'button' || tagName === 'a' || node.getAttribute?.('role') === 'button') total += 200;
  if (/download|delete|remove|下载|删除/.test(classBlob)) total -= 1200;
  if (!best || total > best.score) {
    best = { selector, score: total };
  }
};
for (const labelNode of labelNodes) {
  const row = labelNode.closest('tr');
  const cell = labelNode.closest('td, th');
  const roots = [
    cell?.nextElementSibling,
    row,
    labelNode.parentElement,
    labelNode.nextElementSibling,
    labelNode.closest('section'),
    labelNode.closest('td, th'),
  ].filter(Boolean);
  for (const root of roots) {
    const controls = Array.from(root.querySelectorAll(uploadishSelector)).filter((node) => isVisible(node));
    for (const control of controls) {
      const rootScore = root === cell?.nextElementSibling ? 1100 : root === row ? 950 : 700;
      consider(control, rootScore);
    }
  }
}
return best?.selector || null;
`;

const UPLOAD_DIALOG_PRIMARY_ACTION_LOCATOR_SCRIPT = String.raw`
const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const isElementNode = (node) => Boolean(node)
  && typeof node === 'object'
  && Number(node.nodeType) === 1
  && typeof node.tagName === 'string';
const isVisible = (node) => {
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
const isDisabled = (node) => Boolean(
  node.getAttribute?.('disabled') !== null
  || node.getAttribute?.('aria-disabled') === 'true'
);
const cssEscape = (value) => {
  const raw = String(value || '');
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(raw);
  }
  return raw.replace(/[^A-Za-z0-9_-]/g, '\\$&');
};
const cssPath = (node) => {
  if (!isElementNode(node)) {
    return '';
  }
  if (node.id) {
    return '#' + cssEscape(node.id);
  }
  const parts = [];
  let current = node;
  while (current && parts.length < 7) {
    let selector = String(current.tagName || '').toLowerCase();
    const classes = String(current.getAttribute?.('class') || '')
      .split(/\s+/g)
      .filter((item) => /^[A-Za-z0-9_-]+$/.test(item))
      .slice(0, 2);
    if (classes.length > 0) {
      selector += '.' + classes.map(cssEscape).join('.');
    } else if (current.parentElement) {
      const siblings = Array.from(current.parentElement.children).filter((item) => item.tagName === current.tagName);
      selector += ':nth-of-type(' + (siblings.indexOf(current) + 1) + ')';
    }
    parts.unshift(selector);
    current = current.parentElement;
  }
  return parts.join(' > ');
};
const candidates = Array.from(document.querySelectorAll('button, a, input[type="button"], input[type="submit"], [role="button"], span, div'))
  .filter((node) => isVisible(node) && !isDisabled(node));
let best = null;
for (const node of candidates) {
  const blob = normalize([
    node.textContent,
    node.getAttribute?.('value'),
    node.getAttribute?.('title'),
    node.getAttribute?.('aria-label'),
    node.getAttribute?.('class'),
    node.getAttribute?.('id'),
  ].filter(Boolean).join(' ')).toLowerCase();
  if (!blob) {
    continue;
  }
  let score = 0;
  if (/确定|上传|保存|完成|继续|提交|ok|confirm|upload|save|done|submit|apply/.test(blob)) score += 1200;
  if (/primary|emphasize|submit|ok|confirm/.test(blob)) score += 500;
  if (/取消|关闭|返回|删除|移除|帮助|cancel|close|back|delete|remove|help/.test(blob)) score -= 1400;
  if (String(node.tagName || '').toLowerCase() === 'button') score += 100;
  if (!best || score > best.score) {
    best = { selector: cssPath(node), score };
  }
}
return best && best.score > 0 ? best.selector : null;
`;

const UPLOAD_DIALOG_SCOPE_SUMMARY_SCRIPT = String.raw`
const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const bodyText = normalize(document.body?.innerText || '');
const title = normalize(document.title || '');
const dialogText = normalize(
  Array.from(document.querySelectorAll('dialog, [role="dialog"], .layui-layer, .ant-modal-root, .el-dialog'))
    .map((node) => node.textContent || '')
    .join(' '),
);
const combined = [title, bodyText, dialogText].filter(Boolean).join(' ').toLowerCase();
return {
  title,
  bodyPreview: bodyText.slice(0, 600),
  hasUploadSemantics: /上传|附件|文件|添加|确定|选择|upload|attach|file|confirm|select/i.test(combined),
};
`;

const POPUP_VISIBLE_CHOICE_LOCATOR_SCRIPT = String.raw`
const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const compact = (value) => normalize(value)
  .toLowerCase()
  .replace(/[:：*＊()（）]/g, '')
  .replace(/请勾选|请选择|请填写/g, '')
  .replace(/日期|时间/g, '');
const isElementNode = (node) => Boolean(node)
  && typeof node === 'object'
  && Number(node.nodeType) === 1
  && typeof node.tagName === 'string';
const isVisible = (node) => {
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
const isDisabled = (node) => Boolean(node?.disabled)
  || String(node?.getAttribute?.('aria-disabled') || '').toLowerCase() === 'true';
const textOf = (node) => normalize(node?.textContent || '');
const cssEscape = (value) => {
  const raw = String(value || '');
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(raw);
  }
  return raw.replace(/[^A-Za-z0-9_-]/g, '\\$&');
};
const cssPath = (node) => {
  if (!isElementNode(node)) {
    return null;
  }
  if (node.id) {
    return '#' + cssEscape(node.id);
  }
  const parts = [];
  let current = node;
  while (current && parts.length < 8) {
    let selector = String(current.tagName || '').toLowerCase();
    const classes = String(current.getAttribute?.('class') || '')
      .split(/\s+/g)
      .filter((item) => /^[A-Za-z0-9_-]+$/.test(item))
      .slice(0, 2);
    if (classes.length > 0) {
      selector += '.' + classes.map(cssEscape).join('.');
      if (current.parentElement) {
        const sameClassSiblings = Array.from(current.parentElement.children)
          .filter((item) => item.tagName === current.tagName)
          .filter((item) => {
            const itemClasses = String(item.getAttribute?.('class') || '')
              .split(/\s+/g)
              .filter(Boolean)
              .slice(0, 2)
              .join(' ');
            return itemClasses === classes.join(' ');
          });
        if (sameClassSiblings.length > 1) {
          selector += ':nth-of-type(' + (sameClassSiblings.indexOf(current) + 1) + ')';
        }
      }
    } else if (current.parentElement) {
      const siblings = Array.from(current.parentElement.children).filter((item) => item.tagName === current.tagName);
      selector += ':nth-of-type(' + (siblings.indexOf(current) + 1) + ')';
    }
    parts.unshift(selector);
    current = current.parentElement;
  }
  return parts.join(' > ');
};
const repeatedItemInfo = (node) => {
  if (!isElementNode(node)) {
    return { repeated: false, popupLike: false, childCount: 0 };
  }
  const parent = node.parentElement;
  if (!parent) {
    return { repeated: false, popupLike: false, childCount: 0 };
  }
  const visibleChildren = Array.from(parent.children || []).filter((child) => isElementNode(child) && isVisible(child));
  if (visibleChildren.length < 2 || visibleChildren.length > 20) {
    return { repeated: false, popupLike: false, childCount: visibleChildren.length };
  }
  const sameTagSiblings = visibleChildren.filter((child) => String(child.tagName || '') === String(node.tagName || ''));
  const shortTextSiblings = visibleChildren.filter((child) => {
    const text = textOf(child);
    return text.length > 0 && text.length <= 40;
  });
  const style = window.getComputedStyle(parent);
  const popupLike = parent.parentElement === document.body
    || ['absolute', 'fixed', 'sticky'].includes(style.position)
    || Number.parseInt(style.zIndex || '0', 10) > 1;
  return {
    repeated: sameTagSiblings.length >= 2 && shortTextSiblings.length >= 2,
    popupLike,
    childCount: visibleChildren.length,
  };
};
const resolveClickable = (node) => {
  if (!isElementNode(node)) {
    return null;
  }
  let current = node;
  let depth = 0;
  while (current && depth < 4) {
    const repeated = repeatedItemInfo(current);
    if (repeated.repeated && isVisible(current) && !isDisabled(current)) {
      return current;
    }
    current = current.parentElement;
    depth += 1;
  }
  return isVisible(node) && !isDisabled(node) ? node : null;
};
const values = Array.isArray(input?.values) ? input.values : [];
const desiredSet = Array.from(new Set(values.map((value) => compact(value)).filter(Boolean)));
if (desiredSet.length === 0) {
  return null;
}
const candidates = Array.from(document.querySelectorAll('div, span, li, dd, dt, label, button, a, p'))
  .filter((node) => isVisible(node) && !isDisabled(node))
  .map((node) => ({
    node,
    text: textOf(node),
    compactText: compact(textOf(node)),
  }))
  .filter((entry) => entry.text && entry.text.length <= 80);
const selectors = [];
for (const desired of desiredSet) {
  const best = candidates
    .filter((entry) => entry.compactText === desired)
    .map((entry) => {
      const clickable = resolveClickable(entry.node);
      const repeated = repeatedItemInfo(clickable || entry.node);
      let score = 100;
      if (repeated.repeated) {
        score += repeated.popupLike ? 120 : 40;
      }
      if ((clickable || entry.node).parentElement === document.body) {
        score += 60;
      }
      return {
        clickable,
        score,
      };
    })
    .filter((entry) => entry.clickable)
    .sort((left, right) => right.score - left.score)[0];
  const selector = best?.clickable ? cssPath(best.clickable) : null;
  if (!selector) {
    return null;
  }
  selectors.push(selector);
}
return selectors.length === desiredSet.length ? selectors : null;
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

  async navigate(session: BrowserSessionRecord, tab: BrowserTabRecord, url: string, timeoutMs?: number) {
    const state = await this.ensureSession(session);
    const timeout = this.resolveOperationTimeoutMs(timeoutMs);
    await state.page.goto(url, { waitUntil: 'domcontentloaded', timeout });
    await this.syncPageState(state, tab, undefined, true);
    tab.pageVersion += 1;
  }

  async input(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
    value: any,
  ): Promise<BrowserFieldOutcome> {
    const locator = await this.resolveLocatorForInput(session, element);
    const descriptor = await this.describeLocatorControl(locator);
    const previousValue = await this.readLocatorValue(locator);
    const fieldMetadata = await this.readLocatorFieldMetadata(locator);
    if (!this.descriptorSupportsIntent(descriptor, 'editable')) {
      const fieldOutcome = this.buildNonEditableFieldOutcome(descriptor, element, previousValue, fieldMetadata);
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
      actualControlRole: fieldMetadata.actualControlRole || descriptor?.role || undefined,
      actualControlType: fieldMetadata.actualComponentType || fieldMetadata.actualControlType || descriptor?.componentType || descriptor?.type || descriptor?.tagName || undefined,
      actualComponentType: fieldMetadata.actualComponentType || undefined,
      actualFieldKey: fieldMetadata.actualFieldKey || undefined,
      actualFieldLabel: fieldMetadata.actualFieldLabel || undefined,
      actualFieldId: fieldMetadata.actualFieldId || undefined,
      actualFieldName: fieldMetadata.actualFieldName || undefined,
      actualFieldSelector: fieldMetadata.actualFieldSelector || element?.selector || undefined,
      ...this.buildFieldIdentityOutcome(element, previousValue),
    };
    this.recordFieldOutcome(tab, element, fieldOutcome);
    return fieldOutcome;
  }

  private async resolveLocatorForInput(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
  ) {
    try {
      return await this.resolveLocator(session, element, 'editable');
    } catch (error: any) {
      if (!this.isLocatorBuildFailure(error)) {
        throw error;
      }
      const fallback = await this.resolveObservedFieldControlLocator(session, element);
      if (fallback) {
        return fallback;
      }
      throw error;
    }
  }

  private async resolveLocatorForSelection(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
    intent: LocatorIntent,
  ) {
    try {
      return await this.resolveLocator(session, element, intent);
    } catch (error: any) {
      if (!this.isLocatorBuildFailure(error)) {
        throw error;
      }
      const fallback = await this.resolveObservedFieldControlLocator(session, element);
      if (fallback) {
        const supportsIntent = await this.locatorSupportsIntent(fallback, intent);
        if (supportsIntent) {
          return fallback;
        }
      }
      throw error;
    }
  }

  async select(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
    value: any,
  ): Promise<BrowserFieldOutcome> {
    const desiredChoices = this.normalizeChoiceValues(value);
    const shouldUseToggleProtocol = this.shouldUseToggleSelectionProtocol(
      element,
      value,
      desiredChoices,
    );
    const isChoiceLikeTarget = this.isChoiceLikeSnapshotElement(element);
    const verifyChoiceGroupOutcome = async () => {
      if (desiredChoices.length === 0) {
        return true;
      }
      const verification = await this.verifyChoiceGroupSelection(session, element, desiredChoices);
      return verification.verified;
    };
    const finishChoiceSelection = (
      strategy: string,
      options: { deferredToNetworkVerification?: boolean } = {},
    ): BrowserFieldOutcome => {
      if (element?.fieldKey) {
        tab.formValues[element.fieldKey] = value;
      }
      const fieldOutcome: BrowserFieldOutcome = {
        state: 'choice_selected',
        actualControlRole: undefined,
        actualControlType: undefined,
        actualFieldSelector: element?.selector || undefined,
        interactionDiagnostics: this.buildInteractionDiagnostics(tab, 'choice_group', {
          strategy,
          requestedChoices: desiredChoices,
          deferredToNetworkVerification: Boolean(options.deferredToNetworkVerification),
        }),
        ...this.buildFieldIdentityOutcome(element),
      };
      this.recordFieldOutcome(tab, element, fieldOutcome);
      return fieldOutcome;
    };
    if (desiredChoices.length > 0) {
      const selectedFromCapture = await this.trySelectChoiceOptionsFromCapturedElements(
        session,
        tab,
        element,
        desiredChoices,
      );
      if (selectedFromCapture) {
        if (await verifyChoiceGroupOutcome()) {
          return finishChoiceSelection('captured_elements');
        }
        if (isChoiceLikeTarget) {
          return finishChoiceSelection('captured_elements', { deferredToNetworkVerification: true });
        }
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
        if (await verifyChoiceGroupOutcome()) {
          return finishChoiceSelection('anchor_choice');
        }
        if (isChoiceLikeTarget) {
          return finishChoiceSelection('anchor_choice', { deferredToNetworkVerification: true });
        }
      }
    }
    if (desiredChoices.length > 0) {
      const selectedByValue = await this.trySelectChoiceOptionsByValue(
        session,
        element,
        desiredChoices,
      );
      if (selectedByValue) {
        if (await verifyChoiceGroupOutcome()) {
          return finishChoiceSelection('value_choice');
        }
        if (isChoiceLikeTarget) {
          return finishChoiceSelection('value_choice', { deferredToNetworkVerification: true });
        }
      }
    }

    const intent = shouldUseToggleProtocol
      ? 'toggle'
      : 'selectable';
    const locator = await this.resolveLocatorForSelection(session, element, intent);
    if (desiredChoices.length > 0) {
      const selectedInsideResolvedContainer = await this.trySelectChoiceOptionsWithinResolvedContainer(
        locator,
        desiredChoices,
      );
      if (selectedInsideResolvedContainer && (await verifyChoiceGroupOutcome() || isChoiceLikeTarget)) {
        const fieldMetadata = await this.readLocatorFieldMetadata(locator);
        if (element?.fieldKey) {
          tab.formValues[element.fieldKey] = value;
        }
        const fieldOutcome: BrowserFieldOutcome = {
          state: 'choice_selected',
          actualControlRole: fieldMetadata.actualControlRole || undefined,
          actualControlType: fieldMetadata.actualComponentType || fieldMetadata.actualControlType || undefined,
          actualComponentType: fieldMetadata.actualComponentType || undefined,
          actualFieldKey: fieldMetadata.actualFieldKey || undefined,
          actualFieldLabel: fieldMetadata.actualFieldLabel || undefined,
          actualFieldId: fieldMetadata.actualFieldId || undefined,
          actualFieldName: fieldMetadata.actualFieldName || undefined,
          actualFieldSelector: fieldMetadata.actualFieldSelector || element?.selector || undefined,
          interactionDiagnostics: this.buildInteractionDiagnostics(tab, 'choice_group', {
            strategy: 'resolved_container',
            requestedChoices: desiredChoices,
            deferredToNetworkVerification: isChoiceLikeTarget,
          }),
          ...this.buildFieldIdentityOutcome(element),
        };
        this.recordFieldOutcome(tab, element, fieldOutcome);
        return fieldOutcome;
      }
    }
    if (shouldUseToggleProtocol) {
      await this.selectToggleWithFallback(locator, value);
    } else {
      await this.selectOptionWithFallback(session, element, locator, String(value ?? ''));
    }
    if (element?.fieldKey) {
      tab.formValues[element.fieldKey] = value;
    }
    const descriptor = await this.describeLocatorControl(locator);
    const fieldMetadata = await this.readLocatorFieldMetadata(locator);
    const fieldOutcome: BrowserFieldOutcome = {
      state: 'choice_selected',
      controlRole: descriptor?.role || undefined,
      controlType: descriptor?.type || descriptor?.tagName || undefined,
      actualControlRole: fieldMetadata.actualControlRole || descriptor?.role || undefined,
      actualControlType: fieldMetadata.actualComponentType || fieldMetadata.actualControlType || descriptor?.componentType || descriptor?.type || descriptor?.tagName || undefined,
      actualComponentType: fieldMetadata.actualComponentType || undefined,
      actualFieldKey: fieldMetadata.actualFieldKey || undefined,
      actualFieldLabel: fieldMetadata.actualFieldLabel || undefined,
      actualFieldId: fieldMetadata.actualFieldId || undefined,
      actualFieldName: fieldMetadata.actualFieldName || undefined,
      actualFieldSelector: fieldMetadata.actualFieldSelector || element?.selector || undefined,
      interactionDiagnostics: this.buildInteractionDiagnostics(tab, 'choice_group', {
        strategy: shouldUseToggleProtocol ? 'toggle_fallback' : 'select_fallback',
        requestedChoices: desiredChoices,
      }),
      ...this.buildFieldIdentityOutcome(element),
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
    if (uploadTarget.postSetInputFiles) {
      await uploadTarget.postSetInputFiles(inputFiles);
    }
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
    const fieldOutcome: BrowserFieldOutcome = {
      state: 'upload_attached',
      actualFieldKey: uploadTarget.actualFieldKey || element?.fieldKey || undefined,
      actualFieldLabel: uploadTarget.actualFieldLabel || element?.label || element?.text || undefined,
      actualFieldId: uploadTarget.actualFieldId || undefined,
      actualFieldName: uploadTarget.actualFieldName || undefined,
      actualFieldSelector: uploadTarget.actualFieldSelector || element?.selector || undefined,
      actualControlRole: uploadTarget.actualControlRole || undefined,
      actualControlType: uploadTarget.actualControlType || undefined,
      actualComponentType: uploadTarget.actualComponentType || undefined,
      interactionDiagnostics: this.buildInteractionDiagnostics(tab, 'upload', {
        inputFiles: inputFiles.map((file) => typeof file === 'string' ? path.basename(file) : file.name),
        requestFieldName: uploadTarget.requestFieldName || undefined,
        postSetInputFiles: Boolean(uploadTarget.postSetInputFiles),
      }),
      ...this.buildFieldIdentityOutcome(element),
    };
    this.recordFieldOutcome(tab, element, fieldOutcome);
    return fieldOutcome;
  }

  async extract(session: BrowserSessionRecord, tab: BrowserTabRecord, element: BrowserSnapshotElement | undefined) {
    const locator = await this.resolveLocator(session, element);
    const value = await locator.evaluate((node: Element) => {
      const tagName = node.tagName.toLowerCase();
      const readAttr = (name: string) => node.getAttribute(name) || '';
      const normalize = (raw: unknown) => String(raw || '').replace(/\s+/g, ' ').trim();
      const readSelectedText = (root: Element | null) => {
        if (!root || typeof (root as any).querySelectorAll !== 'function') {
          return '';
        }
        const selectedNodes = Array.from((root as any).querySelectorAll(
          '[aria-selected="true"], [aria-checked="true"], [aria-checked="mixed"], option:checked, input[type="radio"]:checked, input[type="checkbox"]:checked, .is-selected, .selected, .checked, .is-checked, .active',
        ));
        const texts = selectedNodes
          .map((candidate: any) => normalize(
            candidate?.textContent
            || candidate?.getAttribute?.('aria-label')
            || candidate?.getAttribute?.('title')
            || candidate?.value
            || '',
          ))
          .filter(Boolean);
        return Array.from(new Set(texts)).join(', ');
      };

      if (tagName === 'meta') {
        return readAttr('content');
      }

      if (tagName === 'input') {
        const htmlNode = node as HTMLInputElement;
        const type = String(htmlNode.type || readAttr('type') || '').toLowerCase();
        if (type === 'checkbox' || type === 'radio') {
          return htmlNode.checked
            ? (htmlNode.value || readAttr('value') || 'checked')
            : '';
        }
        return htmlNode.value
          || readAttr('value')
          || readAttr('content')
          || node.textContent
          || '';
      }

      if (tagName === 'select') {
        const htmlNode = node as HTMLSelectElement;
        return Array.from(htmlNode.selectedOptions || [])
          .map((option) => option.textContent || option.value || '')
          .filter(Boolean)
          .join(', ')
          || htmlNode.value
          || readAttr('value')
          || node.textContent
          || '';
      }

      if (tagName === 'textarea') {
        const htmlNode = node as HTMLTextAreaElement;
        return htmlNode.value
          || readAttr('value')
          || readAttr('content')
          || node.textContent
          || '';
      }

      const selectedText = readSelectedText(node);
      if (selectedText) {
        return selectedText;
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

  async observeFieldState(
    session: BrowserSessionRecord,
    _tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
  ): Promise<BrowserObservedFieldState | undefined> {
    const locator = await this.resolveLocatorForReadback(session, element);
    if (!locator || typeof locator.evaluate !== 'function') {
      return undefined;
    }

    const observed = await this.observeLocatorFieldState(locator).catch(() => undefined);
    if (!observed) {
      return undefined;
    }

    return {
      kind: ['value', 'choice', 'toggle', 'hidden_value', 'text', 'unknown'].includes(String(observed.kind || ''))
        ? observed.kind as BrowserObservedFieldState['kind']
        : 'unknown',
      value: String(observed.value || '').trim(),
      values: Array.isArray(observed.values)
        ? observed.values.map((item) => String(item || '').trim()).filter(Boolean)
        : [],
      checked: typeof observed.checked === 'boolean' ? observed.checked : undefined,
      ariaChecked: typeof observed.ariaChecked === 'string'
        ? observed.ariaChecked
        : null,
      selectedTexts: Array.isArray(observed.selectedTexts)
        ? observed.selectedTexts.map((item) => String(item || '').trim()).filter(Boolean)
        : [],
      selectedValues: Array.isArray(observed.selectedValues)
        ? observed.selectedValues.map((item) => String(item || '').trim()).filter(Boolean)
        : [],
      hiddenValues: Array.isArray(observed.hiddenValues)
        ? observed.hiddenValues.map((item) => String(item || '').trim()).filter(Boolean)
        : [],
      // protocol hints are derived in the caller from field outcome metadata
    };
  }

  async captureElementScreenshot(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
  ): Promise<BrowserElementReadbackCapture | undefined> {
    const locator = await this.resolveLocatorForReadback(session, element).catch(() => undefined);
    if (!locator || typeof locator.screenshot !== 'function') {
      return undefined;
    }

    const outputDir = path.join(process.cwd(), 'tmp', 'browser-runtime', 'field-readback-ocr');
    await require('fs').promises.mkdir(outputDir, { recursive: true });
    const screenshotCount = Number(tab.artifacts.readbackScreenshotCount || 0) + 1;
    tab.artifacts.readbackScreenshotCount = screenshotCount;
    const filePath = path.join(
      outputDir,
      `${session.sessionId}-${tab.pageVersion}-field-readback-${screenshotCount}.png`,
    );

    if (typeof locator.scrollIntoViewIfNeeded === 'function') {
      await locator.scrollIntoViewIfNeeded().catch(() => undefined);
    }
    await locator.screenshot({ path: filePath });
    tab.artifacts.lastReadbackElementScreenshot = filePath;
    return {
      imagePath: filePath,
      targetSelector: element?.selector || undefined,
      targetLabel: element?.label || element?.text || undefined,
    };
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

    const browser = await playwrightLaunchManager.launchChromium({
      label: 'browser_runtime',
      observer: session.runtimeObserver,
      options: {
      headless: session.headless,
      executablePath: session.browserExecutablePath || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
      },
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

  private resolveOperationTimeoutMs(timeoutMs: number | undefined) {
    const numeric = Number(timeoutMs);
    if (Number.isFinite(numeric) && numeric > 0) {
      return Math.max(1000, Math.min(Math.round(numeric), 120000));
    }
    return 30000;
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

  private async selectOptionWithFallback(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
    locator: any,
    rawValue: string,
  ) {
    const desiredValue = rawValue.trim();
    const descriptor = await this.describeLocatorControl(locator);
    const desiredChoices = this.normalizeChoiceValues(desiredValue);

    if (this.hasDescribedTagName(descriptor) && descriptor.tagName !== 'select') {
      const isChoiceLike = this.isChoiceLikeDescriptor(descriptor);
      const isCustomSelectable = this.isCustomSelectableDescriptor(descriptor);

      if (desiredChoices.length > 0) {
        const selectedByClick = await this.selectChoiceByClickFallback(
          session,
          element,
          locator,
          desiredChoices,
          { allowUnverifiedAttempt: isChoiceLike },
        );
        if (selectedByClick) {
          return;
        }
      }

      if (isChoiceLike && desiredChoices.length > 0) {
        throw new Error(`Choice group selection could not be verified for requested options: ${desiredChoices.join(', ')}`);
      }

      if (isCustomSelectable || desiredChoices.length > 0) {
        throw new Error('Locator is not a native <select> element and no matching selectable option could be resolved');
      }
    }

    await this.selectNativeOptionWithFallback(locator, desiredValue);
  }

  private async selectNativeOptionWithFallback(locator: any, rawValue: string, allowDomValueSet = false) {
    const desiredValue = rawValue.trim();
    const descriptor = await this.describeLocatorControl(locator);
    if (allowDomValueSet && descriptor?.tagName === 'select' && descriptor.visible === false) {
      const hiddenMatchedOption = await this.findSelectOptionByEvaluation(locator, desiredValue);
      if (hiddenMatchedOption) {
        const changed = await this.setNativeSelectValueThroughDom(locator, hiddenMatchedOption.value);
        if (changed) {
          return true;
        }
      }
      const changed = await this.setNativeSelectValueThroughDom(locator, desiredValue);
      if (changed) {
        return true;
      }
      return false;
    }

    try {
      await locator.selectOption(desiredValue);
      return true;
    } catch (error) {
      const matchedOption = await this.findSelectOptionByEvaluation(locator, desiredValue);
      if (!matchedOption) {
        if (allowDomValueSet) {
          const changed = await this.setNativeSelectValueThroughDom(locator, desiredValue);
          if (changed) {
            return true;
          }
        }
        throw error;
      }

      try {
        await locator.selectOption(matchedOption.value);
        return true;
      } catch (matchedError) {
        if (!allowDomValueSet) {
          throw matchedError;
        }
        const changed = await this.setNativeSelectValueThroughDom(locator, matchedOption.value);
        if (changed) {
          return true;
        }
        throw matchedError;
      }
    }
  }

  private hasDescribedTagName(descriptor: LocatorControlDescriptor | null): descriptor is LocatorControlDescriptor {
    return Boolean(descriptor && typeof descriptor.tagName === 'string' && descriptor.tagName.trim());
  }

  private async findSelectOptionByEvaluation(
    locator: any,
    desiredValue: string,
  ) {
    const options = await locator.evaluate((node: HTMLSelectElement) =>
      Array.from(node.options || []).map((option) => ({
        value: option.value || '',
        label: option.label || '',
        text: option.textContent || '',
      })),
    ).catch(() => [] as Array<{ value: string; label: string; text: string }>);
    return this.findMatchingSelectOption(options, desiredValue);
  }

  private async setNativeSelectValueThroughDom(locator: any, rawValue: string) {
    if (!locator || typeof locator.evaluate !== 'function') {
      return false;
    }

    return locator.evaluate((node: HTMLSelectElement, value: string) => {
      if (!node || String(node.tagName || '').toLowerCase() !== 'select') {
        return false;
      }

      const options = Array.from(node.options || []);
      const option = options.find((item) => item.value === value);
      if (!option) {
        return false;
      }

      node.value = option.value;
      option.selected = true;
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }, rawValue).catch(() => false);
  }

  private isCustomSelectableDescriptor(descriptor: LocatorControlDescriptor | null) {
    if (!descriptor || descriptor.visible === false || descriptor.disabled) {
      return false;
    }

    if (descriptor.tagName === 'select') {
      return false;
    }

    const classBlob = String(descriptor.className || '').toLowerCase();
    const componentBlob = String(descriptor.componentType || '').toLowerCase();
    const isEntityPicker = this.isEntityPickerDescriptor(descriptor);
    return (
      descriptor.role === 'combobox'
      || descriptor.role === 'listbox'
      || descriptor.ariaHaspopup === 'listbox'
      || classBlob.includes('select')
      || classBlob.includes('option')
      || componentBlob.includes('select')
      || componentBlob.includes('option')
      || (!isEntityPicker && (
        classBlob.includes('picker')
        || componentBlob.includes('picker')
      ))
    );
  }

  private isChoiceLikeDescriptor(descriptor: LocatorControlDescriptor | null) {
    if (!descriptor || descriptor.visible === false || descriptor.disabled) {
      return false;
    }

    const classBlob = String(descriptor.className || '').toLowerCase();
    const componentBlob = String(descriptor.componentType || '').toLowerCase();
    return (
      (descriptor.tagName === 'input' && ['checkbox', 'radio'].includes(descriptor.type))
      || ['checkbox', 'radio'].includes(descriptor.role)
      || Boolean(descriptor.ariaChecked)
      || classBlob.includes('checkbox')
      || classBlob.includes('radio')
      || componentBlob.includes('checkbox')
      || componentBlob.includes('radio')
    );
  }

  private isChoiceLikeSnapshotElement(element: BrowserSnapshotElement | undefined) {
    if (!element) {
      return false;
    }

    const role = String(element.role || '').toLowerCase();
    const textBlob = [
      element.label,
      element.text,
      element.selector,
      ...(Array.isArray(element.targetHints) ? element.targetHints.flatMap((hint) => [hint.label, hint.value]) : []),
    ].filter(Boolean).join(' ').toLowerCase();
    return (
      ['checkbox', 'radio'].includes(role)
      || textBlob.includes('checkbox')
      || textBlob.includes('radio')
      || textBlob.includes('多选')
      || textBlob.includes('单选')
    );
  }

  private isEntityPickerDescriptor(descriptor: LocatorControlDescriptor | null) {
    if (!descriptor) {
      return false;
    }

    const blob = [
      descriptor.className,
      descriptor.componentType,
      descriptor.role,
      descriptor.ariaHaspopup,
    ].filter(Boolean).join(' ').toLowerCase();
    return /selectpeople|selectdept|people|person|member|user|dept|department|org|organization|tree/.test(blob);
  }

  private async findNativeSelectDescendant(locator: any) {
    if (!locator || typeof locator.locator !== 'function') {
      return null;
    }

    const candidate = locator.locator('select').first?.() || locator.locator('select');
    if (!candidate || typeof candidate.count !== 'function') {
      return null;
    }

    const count = await candidate.count().catch(() => 0);
    return count > 0 ? candidate : null;
  }

  private async selectChoiceByClickFallback(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
    locator: any,
    desiredChoices: string[],
    options: { allowUnverifiedAttempt?: boolean } = {},
  ) {
    if (desiredChoices.length === 0) {
      return false;
    }

    const descriptor = await this.describeLocatorControl(locator);
    const isChoiceLikeContainer = this.isChoiceLikeDescriptor(descriptor);
    const shouldVerifyEachChoice = isChoiceLikeContainer
      || await this.shouldVerifyChoiceSelectionPerAttempt(locator);
    const choiceDiagnostics: Array<Record<string, any>> = [];
    const tab = this.getActiveTab(session);
    for (const desiredChoice of desiredChoices) {
      const choiceTrace: Record<string, any> = {
        desiredChoice,
        isChoiceLikeContainer,
        allowUnverifiedAttempt: Boolean(options.allowUnverifiedAttempt),
        shouldVerifyEachChoice,
        startedAt: new Date().toISOString(),
        beforeSnapshot: await this.captureChoiceGroupSnapshot(locator).catch(() => null),
        attempts: [],
      };
      if (!isChoiceLikeContainer) {
        const activationLocator = await this.findSelectableActivationLocator(locator);
        await this.clickLocatorWithFallback(activationLocator || locator).catch(() => undefined);
        await this.waitForChoiceCandidates(session);
      }
      const singleChoice = [desiredChoice];
      if (!isChoiceLikeContainer && await this.tryClickPopupChoiceOptions(session, element, singleChoice)) {
        choiceTrace.attempts.push({ strategy: 'popup_choice', success: true });
        const verified = !shouldVerifyEachChoice || await this.verifyChoiceSelection(session, element, desiredChoice);
        choiceTrace.attempts[choiceTrace.attempts.length - 1].verified = verified;
        if (verified) {
          choiceTrace.afterSnapshot = await this.captureChoiceGroupSnapshot(locator).catch(() => null);
          choiceTrace.verified = true;
          choiceTrace.finishedAt = new Date().toISOString();
          choiceDiagnostics.push(choiceTrace);
          continue;
        }
      }
      if (await this.trySelectChoiceOptionsWithinResolvedContainer(locator, singleChoice)) {
        choiceTrace.attempts.push({ strategy: 'resolved_container', success: true });
        const verified = !shouldVerifyEachChoice || await this.verifyChoiceSelection(session, element, desiredChoice);
        choiceTrace.attempts[choiceTrace.attempts.length - 1].verified = verified;
        if (verified) {
          choiceTrace.afterSnapshot = await this.captureChoiceGroupSnapshot(locator).catch(() => null);
          choiceTrace.verified = true;
          choiceTrace.finishedAt = new Date().toISOString();
          choiceDiagnostics.push(choiceTrace);
          continue;
        }
      }
      const nestedSelect = await this.findNativeSelectDescendant(locator);
      if (nestedSelect) {
        const selectedHiddenSelect = await this.selectNativeOptionWithFallback(
          nestedSelect,
          desiredChoice,
          true,
        ).catch(() => false);
        if (selectedHiddenSelect) {
          choiceTrace.attempts.push({ strategy: 'hidden_native_select', success: true });
          const verified = !shouldVerifyEachChoice || await this.verifyChoiceSelection(session, element, desiredChoice);
          choiceTrace.attempts[choiceTrace.attempts.length - 1].verified = verified;
          if (verified) {
            choiceTrace.afterSnapshot = await this.captureChoiceGroupSnapshot(locator).catch(() => null);
            choiceTrace.verified = true;
            choiceTrace.finishedAt = new Date().toISOString();
            choiceDiagnostics.push(choiceTrace);
            continue;
          }
        }
      }
      if (await this.tryClickVisibleChoiceOptions(session, element, singleChoice)) {
        choiceTrace.attempts.push({ strategy: 'visible_choice', success: true });
        const verified = !shouldVerifyEachChoice || await this.verifyChoiceSelection(session, element, desiredChoice);
        choiceTrace.attempts[choiceTrace.attempts.length - 1].verified = verified;
        if (verified) {
          choiceTrace.afterSnapshot = await this.captureChoiceGroupSnapshot(locator).catch(() => null);
          choiceTrace.verified = true;
          choiceTrace.finishedAt = new Date().toISOString();
          choiceDiagnostics.push(choiceTrace);
          continue;
        }
      }
      if (await this.trySelectChoiceOptionsNearAnchor(session, element, singleChoice)) {
        choiceTrace.attempts.push({ strategy: 'anchor_choice', success: true });
        const verified = !shouldVerifyEachChoice || await this.verifyChoiceSelection(session, element, desiredChoice);
        choiceTrace.attempts[choiceTrace.attempts.length - 1].verified = verified;
        if (verified) {
          choiceTrace.afterSnapshot = await this.captureChoiceGroupSnapshot(locator).catch(() => null);
          choiceTrace.verified = true;
          choiceTrace.finishedAt = new Date().toISOString();
          choiceDiagnostics.push(choiceTrace);
          continue;
        }
      }
      if (await this.trySelectChoiceOptionsByValue(session, element, singleChoice)) {
        choiceTrace.attempts.push({ strategy: 'value_choice', success: true });
        const verified = !shouldVerifyEachChoice || await this.verifyChoiceSelection(session, element, desiredChoice);
        choiceTrace.attempts[choiceTrace.attempts.length - 1].verified = verified;
        if (verified) {
          choiceTrace.afterSnapshot = await this.captureChoiceGroupSnapshot(locator).catch(() => null);
          choiceTrace.verified = true;
          choiceTrace.finishedAt = new Date().toISOString();
          choiceDiagnostics.push(choiceTrace);
          continue;
        }
      }
      if (
        options.allowUnverifiedAttempt
        && choiceTrace.attempts.some((attempt: Record<string, any>) => attempt.success)
      ) {
        choiceTrace.afterSnapshot = await this.captureChoiceGroupSnapshot(locator).catch(() => null);
        choiceTrace.verified = false;
        choiceTrace.deferredToNetworkVerification = true;
        choiceTrace.finishedAt = new Date().toISOString();
        choiceDiagnostics.push(choiceTrace);
        continue;
      }
      choiceTrace.afterSnapshot = await this.captureChoiceGroupSnapshot(locator).catch(() => null);
      choiceTrace.verified = false;
      choiceTrace.finishedAt = new Date().toISOString();
      choiceDiagnostics.push(choiceTrace);
      if (tab) {
        tab.artifacts = tab.artifacts || {};
        tab.artifacts.lastChoiceGroupDiagnostics = choiceDiagnostics;
      }
      return false;
    }

    if (tab) {
      tab.artifacts = tab.artifacts || {};
      tab.artifacts.lastChoiceGroupDiagnostics = choiceDiagnostics;
    }
    if (desiredChoices.length <= 1) {
      return true;
    }
    const finalVerification = await this.verifyChoiceGroupSelection(session, element, desiredChoices);
    if (!finalVerification.verified && tab) {
      tab.artifacts = tab.artifacts || {};
      tab.artifacts.lastChoiceGroupDiagnostics = [
        ...choiceDiagnostics,
        {
          desiredChoices,
          strategy: 'group_readback',
          verified: false,
          observedState: finalVerification.observedState,
          deferredToNetworkVerification: Boolean(options.allowUnverifiedAttempt),
          finishedAt: new Date().toISOString(),
        },
      ];
    }
    return finalVerification.verified || Boolean(options.allowUnverifiedAttempt);
  }

  private getActiveTab(session: BrowserSessionRecord) {
    if (!session || !session.tabs || typeof session.tabs.get !== 'function') {
      return null;
    }
    return session.tabs.get(session.activeTabId) || null;
  }

  private buildInteractionDiagnostics(
    tab: BrowserTabRecord | null | undefined,
    kind: 'choice_group' | 'upload',
    extra?: Record<string, any>,
  ) {
    const diagnostics: Record<string, any> = {
      kind,
      ...(extra && typeof extra === 'object' ? extra : {}),
    };
    if (kind === 'choice_group' && Array.isArray(tab?.artifacts?.lastChoiceGroupDiagnostics)) {
      diagnostics.choiceGroup = tab?.artifacts?.lastChoiceGroupDiagnostics;
    }
    return Object.keys(diagnostics).length > 0 ? diagnostics : undefined;
  }

  private async captureChoiceGroupSnapshot(locator: any) {
    if (!locator || typeof locator.evaluate !== 'function') {
      return null;
    }

    return locator.evaluate((root: any) => {
      const normalize = (value: unknown) => String(value || '').replace(/\s+/g, ' ').trim();
      const textOf = (node: any) => normalize(node?.textContent || '');
      const readAttr = (node: any, name: string) => normalize(node?.getAttribute?.(name));
      const isElementNode = (node: any) => Boolean(node) && Number(node?.nodeType) === 1;
      const candidates = Array.from(root?.querySelectorAll?.(
        'label, span, div, li, input[type=\"checkbox\"], input[type=\"radio\"], [role=\"checkbox\"], [role=\"radio\"], [aria-checked], [class*=\"checkbox\"], [class*=\"radio\"]',
      ) || [])
        .filter((node: any) => isElementNode(node))
        .map((node: any) => ({
          text: textOf(node),
          value: normalize(node?.value),
          ariaChecked: readAttr(node, 'aria-checked'),
          checked: typeof node?.checked === 'boolean' ? node.checked : undefined,
          className: normalize(node?.className),
        }))
        .filter((entry: any) => entry.text || entry.value || entry.ariaChecked || entry.checked !== undefined)
        .slice(0, 40);

      return {
        rootText: textOf(root),
        rootAriaChecked: readAttr(root, 'aria-checked'),
        rootClassName: normalize(root?.className),
        candidates,
      };
    }).catch(() => null);
  }

  private async shouldVerifyChoiceSelectionPerAttempt(locator: any) {
    const descriptor = await this.describeLocatorControl(locator);
    if (!descriptor) {
      return false;
    }

    if (descriptor.tagName === 'input' && ['checkbox', 'radio'].includes(descriptor.type)) {
      return true;
    }

    if (['checkbox', 'radio'].includes(descriptor.role)) {
      return true;
    }

    const blob = [descriptor.className, descriptor.componentType].filter(Boolean).join(' ').toLowerCase();
    return blob.includes('checkbox') || blob.includes('radio');
  }

  private async verifyChoiceSelection(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
    desiredChoice: string,
  ) {
    const observed = await this.observeFieldState(session, {} as BrowserTabRecord, element).catch(() => undefined);
    const desired = this.normalizeChoiceValues(desiredChoice);
    if (!observed || desired.length === 0) {
      return false;
    }

    const observedValues = [
      ...(Array.isArray(observed.values) ? observed.values : []),
      ...(Array.isArray(observed.selectedTexts) ? observed.selectedTexts : []),
      ...(Array.isArray(observed.selectedValues) ? observed.selectedValues : []),
      observed.value,
    ]
      .map((entry) => this.normalizeSelectOptionValue(String(entry || '')))
      .filter(Boolean);

    return desired.every((candidate) => {
      const normalizedCandidate = this.normalizeSelectOptionValue(candidate);
      return observedValues.some((observedValue) =>
        observedValue === normalizedCandidate
        || observedValue.includes(normalizedCandidate)
        || normalizedCandidate.includes(observedValue),
      );
    });
  }

  private async verifyChoiceGroupSelection(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
    desiredChoices: string[],
  ) {
    const observed = await this.observeFieldState(session, {} as BrowserTabRecord, element).catch(() => undefined);
    const desired = this.normalizeChoiceValues(desiredChoices);
    if (!observed || desired.length === 0) {
      return {
        verified: false,
        observedState: observed,
      };
    }

    let observedValues = [
      ...(Array.isArray(observed.values) ? observed.values : []),
      ...(Array.isArray(observed.selectedTexts) ? observed.selectedTexts : []),
      ...(Array.isArray(observed.selectedValues) ? observed.selectedValues : []),
      observed.value,
    ]
      .map((entry) => this.normalizeSelectOptionValue(String(entry || '')))
      .filter(Boolean);
    let mergedObservedState: any = observed;

    const hasAllDesired = (values: string[]) => desired.every((candidate) => {
      const normalizedCandidate = this.normalizeSelectOptionValue(candidate);
      return values.some((observedValue) =>
        observedValue === normalizedCandidate
        || observedValue.includes(normalizedCandidate)
        || normalizedCandidate.includes(observedValue),
      );
    });

    if (!hasAllDesired(observedValues)) {
      const anchoredObserved = await this.observeChoiceGroupStateNearAnchor(session, element, desired).catch(() => null);
      if (anchoredObserved) {
        const anchoredValues = [
          ...(Array.isArray(anchoredObserved.values) ? anchoredObserved.values : []),
          ...(Array.isArray(anchoredObserved.selectedTexts) ? anchoredObserved.selectedTexts : []),
          ...(Array.isArray(anchoredObserved.selectedValues) ? anchoredObserved.selectedValues : []),
          anchoredObserved.value,
        ]
          .map((entry) => this.normalizeSelectOptionValue(String(entry || '')))
          .filter(Boolean);
        if (anchoredValues.length > 0) {
          observedValues = Array.from(new Set([...observedValues, ...anchoredValues]));
          mergedObservedState = {
            ...observed,
            anchoredGroupState: anchoredObserved,
            values: Array.from(new Set([
              ...(Array.isArray(observed.values) ? observed.values : []),
              ...(Array.isArray(anchoredObserved.values) ? anchoredObserved.values : []),
            ])),
            selectedTexts: Array.from(new Set([
              ...(Array.isArray(observed.selectedTexts) ? observed.selectedTexts : []),
              ...(Array.isArray(anchoredObserved.selectedTexts) ? anchoredObserved.selectedTexts : []),
            ])),
            selectedValues: Array.from(new Set([
              ...(Array.isArray(observed.selectedValues) ? observed.selectedValues : []),
              ...(Array.isArray(anchoredObserved.selectedValues) ? anchoredObserved.selectedValues : []),
            ])),
          };
        }
      }
    }

    if (!hasAllDesired(observedValues)) {
      const tab = this.getActiveTab(session);
      const groupObserved = await this.observeCapturedChoiceGroupState(session, tab, element, desired).catch(() => null);
      if (groupObserved) {
        const groupValues = [
          ...(Array.isArray(groupObserved.values) ? groupObserved.values : []),
          ...(Array.isArray(groupObserved.selectedTexts) ? groupObserved.selectedTexts : []),
          ...(Array.isArray(groupObserved.selectedValues) ? groupObserved.selectedValues : []),
          groupObserved.value,
        ]
          .map((entry) => this.normalizeSelectOptionValue(String(entry || '')))
          .filter(Boolean);
        if (groupValues.length > 0) {
          observedValues = Array.from(new Set([...observedValues, ...groupValues]));
          mergedObservedState = {
            ...observed,
            groupState: groupObserved,
            values: Array.from(new Set([
              ...(Array.isArray(observed.values) ? observed.values : []),
              ...(Array.isArray(groupObserved.values) ? groupObserved.values : []),
            ])),
            selectedTexts: Array.from(new Set([
              ...(Array.isArray(observed.selectedTexts) ? observed.selectedTexts : []),
              ...(Array.isArray(groupObserved.selectedTexts) ? groupObserved.selectedTexts : []),
            ])),
            selectedValues: Array.from(new Set([
              ...(Array.isArray(observed.selectedValues) ? observed.selectedValues : []),
              ...(Array.isArray(groupObserved.selectedValues) ? groupObserved.selectedValues : []),
            ])),
          };
        }
      }
    }

    return {
      verified: hasAllDesired(observedValues),
      observedState: mergedObservedState,
    };
  }

  private async observeChoiceGroupStateNearAnchor(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
    desiredChoices: string[],
  ): Promise<BrowserObservedFieldState | null> {
    if (!element || desiredChoices.length === 0) {
      return null;
    }

    const anchorTexts = Array.from(new Set([
      element.label,
      element.text,
      ...((element.targetHints || []).flatMap((hint) => [hint.label, hint.value])),
    ].map((value) => this.normalizeLocatorText(value)).filter(Boolean))) as string[];
    if (anchorTexts.length === 0) {
      return null;
    }

    const state = await this.ensureSession(session);
    const scopes = this.rankLocatorScopes(this.getLocatorScopes(state), element);
    for (const entry of scopes) {
      if (typeof entry.scope?.evaluate !== 'function') {
        continue;
      }
      const observed = await entry.scope.evaluate(({ anchors, values }: any) => {
        const normalize = (value: string | null | undefined) => String(value || '')
          .replace(/\s+/g, ' ')
          .trim();
        const compact = (value: string | null | undefined) => normalize(value)
          .toLowerCase()
          .replace(/[\s:：*＊()（）、,，;；]/g, '')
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
        const isChoiceLike = (node: any) => {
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
          if (['checkbox', 'radio'].includes(role)) {
            return true;
          }
          if (String(node.getAttribute?.('aria-checked') || '').trim()) {
            return true;
          }
          return classTokensOf(node).some((token) => token.includes('checkbox') || token.includes('radio') || token.includes('choice') || token.includes('option'));
        };
        const resolveChoiceControl = (node: any, root: any) => {
          if (!isElementNode(node)) {
            return null;
          }
          const nested = node.querySelector?.('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [aria-checked], [class*="checkbox"], [class*="radio"]');
          if (isElementNode(nested) && isVisible(nested)) {
            return nested;
          }
          let current = node;
          let depth = 0;
          while (current && depth < 6) {
            if (isChoiceLike(current)) {
              return current;
            }
            if (current === root) {
              break;
            }
            current = current.parentElement;
            depth += 1;
          }
          return null;
        };
        const isSelected = (node: any) => {
          if (!isElementNode(node)) {
            return false;
          }
          if (typeof node.checked === 'boolean' && node.checked) {
            return true;
          }
          const ariaChecked = String(node.getAttribute?.('aria-checked') || '').toLowerCase();
          if (ariaChecked === 'true' || ariaChecked === 'mixed') {
            return true;
          }
          const classBlob = classTokensOf(node).join(' ');
          return /\b(is-)?(checked|selected|active)\b/.test(classBlob);
        };
        const pushRoot = (bucket: any[], node: any) => {
          if (isElementNode(node) && !bucket.includes(node) && isVisible(node)) {
            bucket.push(node);
          }
        };
        const buildRoots = (anchor: any) => {
          const roots: any[] = [];
          pushRoot(roots, anchor.closest?.('tr'));
          pushRoot(roots, anchor.closest?.('table'));
          pushRoot(roots, anchor.closest?.('form, section, .form-group, .field, .item, .row, td, th, li, dd, dt'));
          pushRoot(roots, anchor.parentElement);
          pushRoot(roots, document.body);
          return roots;
        };
        const anchorNodes = Array.from(document.querySelectorAll('label, span, div, td, th, pre, font, strong, b, p, li, dt, dd, section'))
          .filter((node) => isVisible(node))
          .filter((node) => {
            const text = textOf(node);
            return text && text.length <= 240 && matchesHint(text);
          });
        for (const anchor of anchorNodes) {
          const roots = buildRoots(anchor);
          const selectedTexts: string[] = [];
          for (const desired of desiredSet) {
            let selected = false;
            for (const root of roots) {
              const candidates = [
                root,
                ...Array.from(root.querySelectorAll?.('label, span, div, td, th, section, li, button, a, input') || []),
              ]
                .filter((node: any) => isVisible(node))
                .map((node: any) => ({ node, text: textOf(node) }))
                .filter((item: any) => matchesDesired(item.text, desired))
                .sort((left: any, right: any) => left.text.length - right.text.length);
              for (const candidate of candidates) {
                const control = resolveChoiceControl(candidate.node, root);
                if (control && isSelected(control)) {
                  selected = true;
                  selectedTexts.push(candidate.text);
                  break;
                }
              }
              if (selected) {
                break;
              }
            }
          }
          if (selectedTexts.length > 0) {
            const unique = Array.from(new Set(selectedTexts));
            return {
              kind: 'choice',
              value: unique[0] || '',
              values: unique,
              selectedTexts: unique,
              selectedValues: [],
              hiddenValues: [],
            };
          }
        }
        return null;
      }, {
        anchors: anchorTexts,
        values: desiredChoices,
      }).catch(() => null);

      if (observed) {
        return observed as BrowserObservedFieldState;
      }
    }
    return null;
  }

  private async observeCapturedChoiceGroupState(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord | null | undefined,
    element: BrowserSnapshotElement | undefined,
    desiredChoices: string[] = [],
  ): Promise<BrowserObservedFieldState | null> {
    const candidates = await this.collectChoiceGroupCaptureCandidates(session, tab, element, desiredChoices);
    if (candidates.length === 0) {
      return null;
    }

    const values: string[] = [];
    const selectedTexts: string[] = [];
    const selectedValues: string[] = [];
    const hiddenValues: string[] = [];
    let checked = false;
    let sawCheckedFlag = false;
    let ariaChecked: string | null = null;

    for (const candidate of candidates) {
      const locator = await this.resolveLocator(session, {
        ref: `capture-choice-readback:${candidate.selector}`,
        role: candidate.role,
        selector: candidate.selector,
        fieldKey: candidate.fieldKey,
        label: candidate.label,
        text: candidate.text,
        targetHints: candidate.targetHints,
      } as BrowserSnapshotElement, 'toggle').catch(() => null);
      if (!locator) {
        continue;
      }
      const state = await this.observeLocatorFieldState(locator).catch(() => null);
      if (!state) {
        continue;
      }
      if (typeof state.checked === 'boolean') {
        sawCheckedFlag = true;
        checked = checked || state.checked;
      }
      if (!ariaChecked && state.ariaChecked) {
        ariaChecked = state.ariaChecked;
      }
      const optionTexts = [
        candidate.text,
        candidate.label,
        ...(Array.isArray(candidate.targetHints) ? candidate.targetHints.flatMap((hint) => [hint.label, hint.value]) : []),
      ].map((value) => String(value || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
      const optionIsSelected = state.checked === true
        || ['true', 'mixed'].includes(String(state.ariaChecked || '').toLowerCase())
        || (Array.isArray(state.selectedTexts) && state.selectedTexts.length > 0)
        || (Array.isArray(state.selectedValues) && state.selectedValues.length > 0);

      if (optionIsSelected) {
        selectedTexts.push(...optionTexts);
        values.push(...optionTexts);
        selectedValues.push(...(Array.isArray(state.selectedValues) ? state.selectedValues : []));
        values.push(...(Array.isArray(state.values) ? state.values : []));
      }
      hiddenValues.push(...(Array.isArray(state.hiddenValues) ? state.hiddenValues : []));
    }

    const unique = (entries: unknown[]) => Array.from(new Set(entries
      .map((entry) => String(entry || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)));
    const mergedValues = unique(values);
    if (mergedValues.length === 0 && !sawCheckedFlag && !ariaChecked) {
      return null;
    }

    return {
      kind: mergedValues.length > 0 ? 'choice' : 'toggle',
      value: mergedValues[0] || '',
      values: mergedValues,
      checked: sawCheckedFlag ? checked : undefined,
      ariaChecked,
      selectedTexts: unique(selectedTexts),
      selectedValues: unique(selectedValues),
      hiddenValues: unique(hiddenValues),
    };
  }

  private async collectChoiceGroupCaptureCandidates(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord | null | undefined,
    element: BrowserSnapshotElement | undefined,
    desiredChoices: string[] = [],
  ) {
    const pageCapture = tab?.artifacts?.lastPageCapture as BrowserPageCapture | undefined;
    const capturedElements = Array.isArray(pageCapture?.interactiveElements)
      ? pageCapture.interactiveElements
      : [];
    if (capturedElements.length === 0) {
      return [] as Array<BrowserPageCapture['interactiveElements'][number]>;
    }

    const compact = (value: string | undefined) => this.normalizeLocatorText(value)
      .replace(/[:：*＊()（）]/g, '')
      .replace(/请勾选|请选择|请填写/g, '')
      .replace(/日期|时间/g, '');
    const groupHints = Array.from(new Set([
      element?.fieldKey,
      element?.label,
      element?.text,
      ...((element?.targetHints || []).flatMap((hint) => [hint.label, hint.value])),
    ].map((value) => compact(value)).filter(Boolean)));
    const desiredHints = Array.from(new Set(
      desiredChoices.map((value) => compact(value)).filter(Boolean),
    ));
    const preferredFrameUrl = this.extractFrameScopeUrl(element);
    const state = await this.ensureSession(session).catch(() => null);
    const preferredScope = state && element
      ? this.rankLocatorScopes(this.getLocatorScopes(state), element)[0]?.description || ''
      : '';

    const scored = capturedElements
      .filter((candidate) =>
        Boolean(candidate.selector)
        && ['checkbox', 'radio', 'unknown'].includes(String(candidate.role || '').toLowerCase()),
      )
      .map((candidate) => {
        const candidateHints = Array.isArray(candidate.targetHints) ? candidate.targetHints : [];
        const hintValues = candidateHints
          .flatMap((hint) => [hint.label, hint.value])
          .map((value) => compact(String(value || '')))
          .filter(Boolean);
        const candidateFieldKey = compact(String(candidate.fieldKey || ''));
        const candidateLabel = compact(String(candidate.label || ''));
        const candidateText = compact(String(candidate.text || ''));
        let score = 0;
        let optionMatch = false;
        if (groupHints.length > 0) {
          if (candidateFieldKey && groupHints.some((hint) => hint === candidateFieldKey)) {
            score += 12;
          }
          if (candidateLabel && groupHints.some((hint) => hint === candidateLabel || candidateLabel.includes(hint) || hint.includes(candidateLabel))) {
            score += 8;
          }
          if (hintValues.some((value) => groupHints.some((hint) => value === hint || value.includes(hint) || hint.includes(value)))) {
            score += 6;
          }
          if (candidateText && groupHints.some((hint) => candidateText === hint)) {
            score += 2;
          }
        }
        if (desiredHints.length > 0) {
          const optionTexts = [candidateText, candidateLabel, ...hintValues].filter(Boolean);
          optionMatch = optionTexts.some((value) =>
            desiredHints.some((desired) => value === desired || value.includes(desired) || desired.includes(value)),
          );
          if (optionMatch) {
            score += 18;
          }
        }

        const candidateFrameUrl = candidateHints.find((hint) => hint.kind === 'url' && hint.label === 'scope:frame')?.value;
        const frameMatch = Boolean(
          preferredFrameUrl
          && candidateFrameUrl
          && String(candidateFrameUrl).trim() === String(preferredFrameUrl).trim(),
        );
        if (preferredFrameUrl && candidateFrameUrl && String(candidateFrameUrl).trim() === String(preferredFrameUrl).trim()) {
          score += 14;
        }
        if (!preferredFrameUrl && preferredScope && candidateFrameUrl && preferredScope.includes(String(candidateFrameUrl).trim())) {
          score += 10;
        }

        return {
          candidate,
          optionMatch,
          frameMatch,
          score,
        };
      })
      .filter((entry) => entry.score > 0)
      .sort((left, right) => right.score - left.score);

    if (scored.length === 0) {
      return [] as Array<BrowserPageCapture['interactiveElements'][number]>;
    }

    const bestScore = scored[0]?.score || 0;
    return scored
      .filter((entry) =>
        entry.score >= Math.max(6, bestScore - 4)
        || (entry.optionMatch && (entry.frameMatch || !preferredFrameUrl)),
      )
      .map((entry) => entry.candidate);
  }

  private async tryClickPopupChoiceOptions(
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

      const selectors = await this.evaluateScopeScript<string[] | null>(
        entry.scope,
        POPUP_VISIBLE_CHOICE_LOCATOR_SCRIPT,
        { values: desiredChoices },
      ).catch(() => null);

      if (!Array.isArray(selectors) || selectors.length !== desiredChoices.length) {
        continue;
      }

      let clicked = 0;
      for (const selector of selectors) {
        const target = entry.scope.locator(selector).first();
        const count = await target.count().catch(() => 0);
        if (!count) {
          clicked = -1;
          break;
        }
        await this.clickLocatorWithFallback(target);
        clicked += 1;
      }

      if (clicked === desiredChoices.length) {
        return true;
      }
    }

    return false;
  }

  private async findSelectableActivationLocator(locator: any) {
    if (!locator || typeof locator.locator !== 'function') {
      return null;
    }

    const selectorCandidates = [
      'input[type="text"], textarea, [role="combobox"], [aria-haspopup="listbox"]',
      '[class*="select__browse"], [class*="select__icon"], [class*="picker"], [class*="browse"]',
      '[class*="select__text"], [class*="select__box"], .field-content, .field-content-wrapper',
    ];

    for (const selector of selectorCandidates) {
      const candidate = locator.locator(selector).first();
      const count = await candidate.count().catch(() => 0);
      if (count > 0) {
        return candidate;
      }
    }

    return null;
  }

  private async waitForChoiceCandidates(
    session: BrowserSessionRecord,
    timeoutMs = 750,
  ) {
    if (timeoutMs <= 0) {
      return;
    }

    const state = await this.ensureSession(session);
    if (typeof state.page?.waitForTimeout === 'function') {
      await state.page.waitForTimeout(timeoutMs).catch(() => undefined);
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, timeoutMs));
  }

  private async tryClickVisibleChoiceOptions(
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

      const selectors = await entry.scope.evaluate(({ values, candidateMode }: any) => {
        const normalize = (value: string | null | undefined) => String(value || '')
          .replace(/\s+/g, ' ')
          .trim();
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
        const isDisabled = (node: any) => Boolean(node?.disabled)
          || String(node?.getAttribute?.('aria-disabled') || '').toLowerCase() === 'true'
          || classTokensOf(node).some((token) => token.includes('disabled'));
        const textOf = (node: any) => normalize(node?.textContent);
        const repeatedItemInfo = (node: any) => {
          if (!isElementNode(node)) {
            return { repeated: false, childCount: 0, popupLike: false };
          }
          const parent = node.parentElement;
          if (!parent) {
            return { repeated: false, childCount: 0, popupLike: false };
          }
          const visibleChildren = Array.from(parent.children || [])
            .filter((child) => isElementNode(child) && isVisible(child));
          if (visibleChildren.length < 2 || visibleChildren.length > 20) {
            return { repeated: false, childCount: visibleChildren.length, popupLike: false };
          }
          const sameTagSiblings = visibleChildren.filter((child: any) => String(child?.tagName || '') === String(node?.tagName || ''));
          const shortTextSiblings = visibleChildren.filter((child: any) => textOf(child).length > 0 && textOf(child).length <= 40);
          const style = window.getComputedStyle(parent);
          const popupLike = parent.parentElement === document.body
            || ['absolute', 'fixed', 'sticky'].includes(style.position)
            || Number.parseInt(style.zIndex || '0', 10) > 1;
          return {
            repeated: sameTagSiblings.length >= 2 && shortTextSiblings.length >= 2,
            childCount: visibleChildren.length,
            popupLike,
          };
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
          while (current && parts.length < 7) {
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
        const isOptionLike = (node: any) => {
          if (!isElementNode(node)) {
            return false;
          }
          const tag = tagNameOf(node);
          const role = String(node.getAttribute?.('role') || '').toLowerCase();
          if (['option', 'menuitem', 'radio', 'checkbox', 'button'].includes(role)) {
            return true;
          }
          if (['option', 'li', 'dd', 'dt', 'button', 'a', 'label'].includes(tag)) {
            return true;
          }
          if (String(node.getAttribute?.('aria-selected') || '').trim()) {
            return true;
          }
          if (String(node.getAttribute?.('aria-checked') || '').trim()) {
            return true;
          }
          const classes = classTokensOf(node);
          const repeated = repeatedItemInfo(node);
          return classes.some((token) =>
            token.includes('option')
            || token.includes('menu')
            || token.includes('dropdown')
            || token.includes('select')
            || token.includes('picker')
            || token.includes('radio')
            || token.includes('checkbox')
          ) || repeated.repeated;
        };
        const hasChoiceControlDescendant = (node: any) => Boolean(node?.querySelector?.(
          'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [aria-checked], [class*="checkbox__icon"], [class*="radio__icon"], [class*="checkbox__cnt"], [class*="radio__cnt"]',
        ));
        const isChoiceFamilyNode = (node: any) => {
          if (!isElementNode(node)) {
            return false;
          }
          const role = String(node.getAttribute?.('role') || '').toLowerCase();
          const tag = tagNameOf(node);
          const type = tag === 'input'
            ? String(node.getAttribute?.('type') || (node as any).type || '').toLowerCase()
            : '';
          if (tag === 'input' && ['checkbox', 'radio'].includes(type)) {
            return true;
          }
          if (['checkbox', 'radio'].includes(role)) {
            return true;
          }
          return classTokensOf(node).some((token) => token.includes('checkbox') || token.includes('radio'));
        };
        const resolveChoiceContainer = (node: any) => {
          if (!isElementNode(node)) {
            return null;
          }
          const wantedText = textOf(node);
          let current = node;
          let depth = 0;
          while (current && depth < 6) {
            if (
              isChoiceFamilyNode(current)
              && hasChoiceControlDescendant(current)
              && isVisible(current)
              && !isDisabled(current)
              && (!wantedText || textOf(current).includes(wantedText))
            ) {
              return current;
            }
            current = current.parentElement;
            depth += 1;
          }
          return null;
        };
        const resolveClickable = (node: any) => {
          if (!isElementNode(node)) {
            return null;
          }

          const choiceContainer = resolveChoiceContainer(node);
          if (choiceContainer) {
            return choiceContainer;
          }

          let current: any = node;
          let depth = 0;
          while (current && depth < 5) {
            if (isOptionLike(current) && isVisible(current) && !isDisabled(current)) {
              return current;
            }
            current = current.parentElement;
            depth += 1;
          }

          current = node;
          depth = 0;
          while (current && depth < 4) {
            const repeated = repeatedItemInfo(current);
            if (repeated.repeated && isVisible(current) && !isDisabled(current)) {
              return current;
            }
            current = current.parentElement;
            depth += 1;
          }

          const nested = node.querySelector?.(
            '[role="option"], [role="menuitem"], [role="radio"], [role="checkbox"], [aria-selected], [aria-checked], button, a, label, li, dd, dt, [class*="option"], [class*="menu"], [class*="dropdown"], [class*="select"], [class*="picker"], [class*="radio"], [class*="checkbox"]',
          );
          if (isElementNode(nested) && isVisible(nested) && !isDisabled(nested)) {
            return nested;
          }

          return isVisible(node) && !isDisabled(node) ? node : null;
        };
        const scoreCandidate = (node: any, desired: string) => {
          const text = textOf(node);
          const compactText = compact(text);
          if (!compactText || !matchesDesired(text, desired)) {
            return -1;
          }

          let score = compactText === desired ? 100 : 60;
          if (isOptionLike(node)) {
            score += 40;
          }
          const clickable = resolveClickable(node);
          if (clickable && clickable !== node && isOptionLike(clickable)) {
            score += 25;
          }
          const repeated = repeatedItemInfo(clickable || node);
          if (repeated.repeated) {
            score += repeated.popupLike ? 120 : 45;
          }
          const textLength = text.length;
          if (textLength <= 40) score += 20;
          else if (textLength <= 100) score += 8;
          else score -= Math.min(50, textLength - 100);

          const rect = typeof node.getBoundingClientRect === 'function'
            ? node.getBoundingClientRect()
            : null;
          if (rect) {
            const area = rect.width * rect.height;
            if (area > 0 && area <= 120000) {
              score += 6;
            } else if (area > 500000) {
              score -= 40;
            }
          }

          return score;
        };

        const desiredSet: string[] = Array.from(new Set((values || []).map((value: string) => compact(value)).filter(Boolean)));
        if (candidateMode !== 'visible_choice' || desiredSet.length === 0) {
          return null;
        }

        const query = [
          '[role="option"]',
          '[role="menuitem"]',
          '[role="radio"]',
          '[role="checkbox"]',
          '[aria-selected]',
          '[aria-checked]',
          '[class*="option"]',
          '[class*="menu"]',
          '[class*="dropdown"]',
          '[class*="select"]',
          '[class*="picker"]',
          '[class*="radio"]',
          '[class*="checkbox"]',
          'option',
          'li',
          'dd',
          'dt',
          'label',
          'button',
          'a',
          'span',
          'div',
          'td',
          'th',
          'p',
        ].join(', ');
        const candidates = Array.from(document.querySelectorAll(query))
          .filter((node) => isVisible(node) && !isDisabled(node))
          .map((node) => ({
            node,
            text: textOf(node),
          }))
          .filter((entry) => entry.text && entry.text.length <= 240);

        const selectors: string[] = [];
        for (const desired of desiredSet) {
          const best = candidates
            .map((entry) => ({
              node: entry.node,
              clickable: resolveClickable(entry.node),
              score: scoreCandidate(entry.node, desired),
            }))
            .filter((entry) => entry.score >= 0 && entry.clickable)
            .sort((left, right) => right.score - left.score)[0];
          const selector = best?.clickable ? cssPath(best.clickable) : null;
          if (!selector) {
            return null;
          }
          selectors.push(selector);
        }

        return selectors.length === desiredSet.length ? selectors : null;
      }, {
        values: desiredChoices,
        candidateMode: 'visible_choice',
      }).catch(() => null);

      if (!Array.isArray(selectors) || selectors.length !== desiredChoices.length) {
        continue;
      }

      let clicked = 0;
      for (const selector of selectors) {
        const target = entry.scope.locator(selector).first();
        const count = await target.count().catch(() => 0);
        if (!count) {
          clicked = -1;
          break;
        }
        await this.clickLocatorWithFallback(target);
        clicked += 1;
      }

      if (clicked === desiredChoices.length) {
        return true;
      }
    }

    return false;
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
    options: Array<{ value: string; label: string; text: string }> | any,
    desiredValue: string,
  ) {
    if (!Array.isArray(options) || options.length === 0) {
      return null;
    }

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

  private shouldUseToggleSelectionProtocol(
    element: BrowserSnapshotElement | undefined,
    rawValue: any,
    desiredChoices: string[],
  ) {
    if (!element || !['checkbox', 'radio'].includes(String(element.role || '').toLowerCase())) {
      return false;
    }

    if (typeof rawValue === 'boolean') {
      return true;
    }

    if (typeof rawValue === 'number') {
      return rawValue === 0 || rawValue === 1;
    }

    if (desiredChoices.length !== 1) {
      return false;
    }

    const normalized = String(desiredChoices[0] || '').trim().toLowerCase();
    return [
      '',
      'true',
      'false',
      '1',
      '0',
      'yes',
      'no',
      'on',
      'off',
      'checked',
      'unchecked',
      '是',
      '否',
      '开',
      '关',
      '不',
    ].includes(normalized);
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
    const capturedElements = await this.collectChoiceGroupCaptureCandidates(session, tab, element, desiredChoices);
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
      element?.fieldKey,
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
    const inferenceHints = this.collectLocatorInferenceHints(element);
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
      const inferredByFieldKey = inferenceHints.length > 0
        ? await this.findInferredControlLocator(scopes, intent, inferenceHints)
        : null;
      if (inferredByFieldKey) {
        return inferredByFieldKey;
      }
    }

    if (prefersTextLocator) {
      if (intent !== 'generic') {
        const inferred = await this.findInferredControlLocator(scopes, intent, inferenceHints);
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
        const inferred = await this.findInferredControlLocator(scopes, intent, inferenceHints);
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
        const inferred = await this.findInferredControlLocator(scopes, intent, inferenceHints);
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

  private collectLocatorInferenceHints(element: BrowserSnapshotElement) {
    return Array.from(new Set([
      element.fieldKey,
      element.label,
      element.text,
      ...((element.targetHints || []).flatMap((hint) => [hint.label, hint.value, hint.description])),
    ]
      .map((value) => this.normalizeLocatorText(value))
      .filter(Boolean)));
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
    const componentBlob = String(descriptor.componentType || '').toLowerCase();
    const entityPicker = this.isEntityPickerDescriptor(descriptor);
    const pseudoToggle = classBlob.includes('checkbox') || classBlob.includes('radio');
    const pseudoSelect = classBlob.includes('select')
      || classBlob.includes('option')
      || componentBlob.includes('select')
      || componentBlob.includes('option')
      || (!entityPicker && (classBlob.includes('picker') || componentBlob.includes('picker')));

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

  private buildNonEditableFieldOutcome(
    descriptor: LocatorControlDescriptor | null,
    element?: BrowserSnapshotElement,
    previousValue?: string,
    actualMetadata: Partial<BrowserFieldOutcome> = {},
  ): BrowserFieldOutcome {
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
      actualControlRole: actualMetadata.actualControlRole || descriptor?.role || undefined,
      actualControlType: actualMetadata.actualComponentType || actualMetadata.actualControlType || descriptor?.componentType || descriptor?.type || descriptor?.tagName || undefined,
      actualComponentType: actualMetadata.actualComponentType || undefined,
      actualFieldKey: actualMetadata.actualFieldKey || undefined,
      actualFieldLabel: actualMetadata.actualFieldLabel || undefined,
      actualFieldId: actualMetadata.actualFieldId || undefined,
      actualFieldName: actualMetadata.actualFieldName || undefined,
      actualFieldSelector: actualMetadata.actualFieldSelector || element?.selector || undefined,
      ...this.buildFieldIdentityOutcome(element, previousValue),
    };
  }

  private buildFieldIdentityOutcome(
    element: BrowserSnapshotElement | undefined,
    previousValue?: string,
  ): Partial<BrowserFieldOutcome> {
    const selector = String(element?.selector || '').trim();
    const fieldKey = String(element?.fieldKey || '').trim();
    const fieldLabel = String(element?.label || element?.text || '').trim();
    return {
      ...(selector ? { selector } : {}),
      ...(selector ? { fieldSelector: selector } : {}),
      ...(fieldLabel ? { fieldLabel } : {}),
      ...(fieldKey ? { requestFieldKey: fieldKey } : {}),
      ...(selector ? { requestFieldSelector: selector } : {}),
      ...(fieldLabel ? { requestFieldLabel: fieldLabel } : {}),
      ...(typeof previousValue === 'string' ? { previousValue } : {}),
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

  private async readLocatorValue(locator: any) {
    if (!locator || typeof locator.evaluate !== 'function') {
      return undefined;
    }

    return locator.evaluate((node: any) => {
      if (!node) {
        return '';
      }
      const normalize = (raw: unknown) => String(raw || '').replace(/\s+/g, ' ').trim();
      const readSelectedText = (root: any) => {
        if (!root || typeof root.querySelectorAll !== 'function') {
          return '';
        }
        const selectedNodes = Array.from(root.querySelectorAll(
          '[aria-selected="true"], [aria-checked="true"], [aria-checked="mixed"], option:checked, input[type="radio"]:checked, input[type="checkbox"]:checked, .is-selected, .selected, .checked, .is-checked, .active',
        ));
        const texts = selectedNodes
          .map((candidate: any) => normalize(
            candidate?.textContent
            || candidate?.getAttribute?.('aria-label')
            || candidate?.getAttribute?.('title')
            || candidate?.value
            || '',
          ))
          .filter(Boolean);
        return Array.from(new Set(texts)).join(', ');
      };
      const tagName = typeof node.tagName === 'string' ? String(node.tagName).toLowerCase() : '';
      if (tagName === 'input') {
        const type = String(node.type || node.getAttribute?.('type') || '').toLowerCase();
        if (type === 'checkbox' || type === 'radio') {
          return node.checked ? String(node.value || node.getAttribute?.('value') || 'checked') : '';
        }
      }
      if (tagName === 'select') {
        const selected = Array.from(node.selectedOptions || [])
          .map((option: any) => option.textContent || option.value || '')
          .filter(Boolean)
          .join(', ');
        if (selected) {
          return selected;
        }
      }
      if (typeof node.value === 'string') {
        return node.value;
      }
      const selectedText = readSelectedText(node);
      if (selectedText) {
        return selectedText;
      }
      return normalize(node.textContent || '');
    }).catch(() => undefined);
  }

  private async resolveLocatorForReadback(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
  ) {
    try {
      return await this.resolveLocator(session, element);
    } catch (error: any) {
      if (!this.isLocatorBuildFailure(error)) {
        throw error;
      }
      return this.resolveObservedFieldControlLocator(session, element);
    }
  }

  private async observeLocatorFieldState(locator: any): Promise<BrowserObservedFieldState> {
    return locator.evaluate((node: any) => {
      const normalize = (value: unknown) => String(value || '').replace(/\s+/g, ' ').trim();
      const compact = (value: unknown) => normalize(value)
        .toLowerCase()
        .replace(/[\s\/\-_.:：,，;；()（）\[\]【】]+/g, '');
      const unique = (values: unknown[]) => Array.from(new Set(
        values
          .map((item) => normalize(item))
          .filter(Boolean),
      ));
      const isElementNode = (value: any) => Boolean(value)
        && typeof value === 'object'
        && Number(value.nodeType) === 1
        && typeof value.tagName === 'string';
      const textOf = (value: any) => normalize(value?.textContent);
      const readAttr = (value: any, name: string) => normalize(value?.getAttribute?.(name));
      const tagNameOf = (value: any) => isElementNode(value)
        ? String(value.tagName || '').toLowerCase()
        : '';
      const classTokensOf = (value: any) => {
        if (!isElementNode(value)) {
          return [] as string[];
        }
        const className = typeof value.className === 'string'
          ? value.className
          : String(value.getAttribute?.('class') || '');
        return String(className || '')
          .split(/\s+/g)
          .map((token) => token.trim().toLowerCase())
          .filter(Boolean);
      };
      const isVisible = (value: any) => {
        if (!isElementNode(value)) {
          return false;
        }
        const style = window.getComputedStyle(value);
        if (
          style.display === 'none'
          || style.visibility === 'hidden'
          || style.visibility === 'collapse'
          || style.opacity === '0'
        ) {
          return false;
        }
        const rect = value.getBoundingClientRect?.();
        return Boolean(rect) && rect.width > 0 && rect.height > 0;
      };
      const pushNode = (bucket: any[], value: any) => {
        if (!isElementNode(value) || bucket.includes(value)) {
          return;
        }
        bucket.push(value);
      };
      const findRelatedNodes = (root: any) => {
        const related: any[] = [];
        pushNode(related, root);
        if (!isElementNode(root)) {
          return related;
        }

        const id = normalize(root.id);
        const name = normalize(root.name || root.getAttribute?.('name'));
        const relatedSelectors = [
          id && !id.endsWith('_format') ? `#${id}_format` : '',
          id.endsWith('_format') ? `#${id.slice(0, -7)}` : '',
          name && !name.endsWith('_format') ? `[name="${name}_format"]` : '',
          name.endsWith('_format') ? `[name="${name.slice(0, -7)}"]` : '',
        ].filter(Boolean);
        for (const selector of relatedSelectors) {
          try {
            pushNode(related, document.querySelector(selector));
          } catch {}
        }

        const fieldContainer = root.closest?.('section, td, th, tr, form, .field, .cap-field, .cap4-formmain__td, .field-content-wrapper, .item, .row');
        if (fieldContainer && isElementNode(fieldContainer)) {
          pushNode(related, fieldContainer);
          const descendants = Array.from(fieldContainer.querySelectorAll?.(
            'input, select, textarea, [contenteditable="true"], [aria-selected], [aria-checked], [class*="selected"], [class*="checked"], [class*="value"], [class*="text"], [class*="content"]',
          ) || []).slice(0, 24);
          descendants.forEach((value) => pushNode(related, value));
        }

        return related;
      };
      const readNodeValues = (value: any) => {
        const nodeValue: any = value;
        const tagName = tagNameOf(nodeValue);
        const type = readAttr(nodeValue, 'type').toLowerCase();
        const directValues: string[] = [];
        const hiddenValues: string[] = [];
        const selectedTexts: string[] = [];
        const selectedValues: string[] = [];
        let checked: boolean | undefined;
        let ariaChecked = readAttr(nodeValue, 'aria-checked') || undefined;

        if (tagName === 'input') {
          if (type === 'checkbox' || type === 'radio') {
            checked = Boolean(nodeValue.checked);
            if (checked) {
              directValues.push(nodeValue.value || readAttr(nodeValue, 'value') || 'checked');
            }
          } else if (type === 'hidden') {
            hiddenValues.push(nodeValue.value || readAttr(nodeValue, 'value'));
          } else {
            directValues.push(nodeValue.value || readAttr(nodeValue, 'value'));
          }
        } else if (tagName === 'textarea') {
          directValues.push(nodeValue.value || readAttr(nodeValue, 'value') || nodeValue.textContent || '');
        } else if (tagName === 'select') {
          const options = Array.from(nodeValue.selectedOptions || []) as any[];
          for (const option of options) {
            selectedTexts.push(option.textContent || option.label || option.value || '');
            selectedValues.push(option.value || option.textContent || '');
          }
          directValues.push(
            options.map((option: any) => option.textContent || option.label || option.value || '').filter(Boolean).join(', ')
            || nodeValue.value
            || readAttr(nodeValue, 'value'),
          );
        } else if (nodeValue.isContentEditable) {
          directValues.push(textOf(nodeValue));
        }

        const checkedDescendants = Array.from(nodeValue.querySelectorAll?.(
          '[aria-selected="true"], [aria-checked="true"], [aria-checked="mixed"], option:checked, input[type="radio"]:checked, input[type="checkbox"]:checked, .is-selected, .selected, .checked, .is-checked, .active, [class*="checked"], [class*="selected"]',
        ) || []) as any[];
        for (const candidate of checkedDescendants.slice(0, 32)) {
          const candidateText = normalize(
            candidate?.getAttribute?.('aria-label')
            || candidate?.getAttribute?.('title')
            || candidate?.value
            || candidate?.textContent
            || '',
          );
          if (candidateText) {
            selectedTexts.push(candidateText);
          }
          const candidateValue = normalize(candidate?.value || candidate?.getAttribute?.('value'));
          if (candidateValue) {
            selectedValues.push(candidateValue);
          }
          const nearbyChoiceTexts = Array.from(candidate.querySelectorAll?.(
            'label, .cap4-checkbox__text, .cap4-checkbox__label, .checkbox__label, .checkbox__text, [class*="label"], [class*="text"], span, div',
          ) || [])
            .map((entry: any) => normalize(entry?.textContent || ''))
            .filter(Boolean)
            .filter((entry: string) => entry.length <= 40)
            .slice(0, 6);
          if (nearbyChoiceTexts.length > 0) {
            selectedTexts.push(...nearbyChoiceTexts);
          }
          if (checked === undefined && typeof candidate?.checked === 'boolean') {
            checked = Boolean(candidate.checked);
          }
          if (!ariaChecked) {
            ariaChecked = readAttr(candidate, 'aria-checked') || ariaChecked;
          }
        }

        const displayNodes = Array.from(nodeValue.querySelectorAll?.(
          '[class*="selected"], [class*="checked"], [class*="value"], [class*="text"], [class*="content"], [class*="choice"], [class*="picker"], [class*="select"]',
        ) || []).slice(0, 24);
        for (const candidate of displayNodes) {
          const candidateText = textOf(candidate);
          if (!candidateText) {
            continue;
          }
          const candidateCompact = compact(candidateText);
          if (!candidateCompact) {
            continue;
          }
          directValues.push(candidateText);
        }

        const hiddenInputs = Array.from(nodeValue.querySelectorAll?.('input[type="hidden"]') || []).slice(0, 12);
        for (const hiddenInput of hiddenInputs) {
          hiddenValues.push((hiddenInput as HTMLInputElement).value || readAttr(hiddenInput, 'value'));
        }

        return {
          directValues: unique(directValues),
          hiddenValues: unique(hiddenValues),
          selectedTexts: unique(selectedTexts),
          selectedValues: unique(selectedValues),
          checked,
          ariaChecked: ariaChecked || null,
        };
      };

      const relatedNodes = findRelatedNodes(node);
      const visibleValues: string[] = [];
      const hiddenValues: string[] = [];
      const selectedTexts: string[] = [];
      const selectedValues: string[] = [];
      let checked: boolean | undefined;
      let ariaChecked: string | null = null;
      for (const relatedNode of relatedNodes) {
        const observed = readNodeValues(relatedNode);
        if (observed.directValues.length > 0) {
          for (const value of observed.directValues) {
            const candidate = normalize(value);
            if (candidate) {
              visibleValues.push(candidate);
            }
          }
        }
        if (observed.hiddenValues.length > 0) {
          for (const value of observed.hiddenValues) {
            const candidate = normalize(value);
            if (candidate) {
              hiddenValues.push(candidate);
            }
          }
        }
        if (observed.selectedTexts.length > 0) {
          selectedTexts.push(...observed.selectedTexts);
        }
        if (observed.selectedValues.length > 0) {
          selectedValues.push(...observed.selectedValues);
        }
        if (checked === undefined && typeof observed.checked === 'boolean') {
          checked = observed.checked;
        }
        if (!ariaChecked && observed.ariaChecked) {
          ariaChecked = observed.ariaChecked;
        }
      }

      const visibleUnique = unique(visibleValues);
      const hiddenUnique = unique(hiddenValues);
      const selectedTextUnique = unique(selectedTexts);
      const selectedValueUnique = unique(selectedValues);
      const rootText = textOf(node);
      const choiceSummary = selectedTextUnique.length > 0
        ? [selectedTextUnique.join(', ')]
        : [];
      const values = unique([
        ...selectedTextUnique,
        ...selectedValueUnique,
        ...choiceSummary,
        ...visibleUnique,
        ...hiddenUnique,
        ...((visibleUnique.length === 0 && hiddenUnique.length === 0 && selectedTextUnique.length === 0)
          ? [rootText]
          : []),
      ]);

      let kind: BrowserObservedFieldState['kind'] = 'unknown';
      if (selectedTextUnique.length > 0 || selectedValueUnique.length > 0) {
        kind = 'choice';
      } else if (typeof checked === 'boolean' || ariaChecked) {
        kind = 'toggle';
      } else if (visibleUnique.length > 0) {
        kind = 'value';
      } else if (hiddenUnique.length > 0) {
        kind = 'hidden_value';
      } else if (rootText) {
        kind = 'text';
      }

      return {
        kind,
        value: values[0] || '',
        values,
        checked,
        ariaChecked,
        selectedTexts: selectedTextUnique,
        selectedValues: selectedValueUnique,
        hiddenValues: hiddenUnique,
      };
    }).catch(() => ({
      kind: 'unknown',
      value: '',
      values: [],
      selectedTexts: [],
      selectedValues: [],
      hiddenValues: [],
    } satisfies BrowserObservedFieldState));
  }

  private isLocatorBuildFailure(error: unknown) {
    const message = String((error as any)?.message || error || '');
    return /unable to build locator|locator .*missing|browser element .*required|无法.*定位|定位.*失败/i.test(message);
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
        const isTightHintMatch = (text: string | null | undefined) => {
          const value = compact(text);
          if (!value) {
            return false;
          }
          return hintSet.some((hint: string) => value === hint || (value.length <= Math.max(hint.length + 12, hint.length * 2) && value.includes(hint)));
        };

        const controlSelector = currentIntent === 'editable'
          ? 'input:not([type="hidden"]):not([type="file"]), textarea, [contenteditable="true"], [role="textbox"]'
          : currentIntent === 'selectable'
            ? 'select, input[type="radio"], input[type="checkbox"], [role="combobox"], [role="listbox"], [aria-haspopup="listbox"], [role="checkbox"], [role="radio"], [aria-checked], [class*="checkbox"], [class*="radio"], [class*="select"], [class*="option"]'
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
          })
          .sort((left, right) => {
            const leftText = normalize(left.textContent);
            const rightText = normalize(right.textContent);
            const leftTight = isTightHintMatch(leftText) ? 1 : 0;
            const rightTight = isTightHintMatch(rightText) ? 1 : 0;
            if (leftTight !== rightTight) return rightTight - leftTight;
            return leftText.length - rightText.length;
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
          const anchorText = normalize(anchor.textContent);
          const anchorTight = isTightHintMatch(anchorText);
          const anchorCell = anchor.closest('td, th');
          const controlCell = control.closest('td, th');
          const anchorRow = anchor.closest('tr');
          const controlRow = control.closest('tr');
          const cellSiblings = anchorCell?.parentElement
            ? Array.from(anchorCell.parentElement.children)
            : [];
          const anchorCellIndex = anchorCell ? cellSiblings.indexOf(anchorCell) : -1;
          const controlCellIndex = controlCell ? cellSiblings.indexOf(controlCell) : -1;
          const sameRow = Boolean(anchorRow && anchorRow === controlRow);
          const sameCell = Boolean(anchorCell && anchorCell === controlCell);
          const adjacentValueCell = sameRow && anchorCellIndex >= 0 && controlCellIndex >= 0 && controlCellIndex > anchorCellIndex && controlCellIndex <= anchorCellIndex + 2;
          const controlBlob = [
            String(control.getAttribute?.('class') || ''),
            String(control.getAttribute?.('comptype') || ''),
            String(control.getAttribute?.('data-comptype') || ''),
            String(control.getAttribute?.('data-component') || ''),
            String(control.getAttribute?.('role') || ''),
          ].join(' ').toLowerCase();
          if (anchor === control.closest('label')) total += 500;
          if (anchor.parentElement && anchor.parentElement.contains(control)) total += 350;
          if (anchor.parentElement === control.parentElement) total += 220;
          if (anchor.nextElementSibling === control || anchor.previousElementSibling === control) total += 260;
          if (sameRow) total += anchorTight ? 240 : 80;
          if (sameCell) total += 260;
          if (adjacentValueCell) total += 420;
          if (anchor.closest('li') && anchor.closest('li') === control.closest('li')) total += 180;
          if (anchorTight) total += 220;
          else total -= Math.min(260, Math.max(0, anchorText.length - 40));
          if (currentIntent === 'selectable') {
            if (/select|option|combobox|listbox/.test(controlBlob)) total += 180;
            if (/people|person|member|user|dept|department|org|organization|tree/.test(controlBlob)) total -= 360;
          }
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

  private async resolveObservedFieldControlLocator(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
  ) {
    if (!element) {
      return null;
    }

    const state = await this.ensureSession(session);
    const scopes = this.rankLocatorScopes(this.getLocatorScopes(state), element);
    const anchors = [
      element.label,
      element.text,
      ...((element.targetHints || []).flatMap((hint) => [hint.label, hint.value])),
    ]
      .map((value) => this.normalizeLocatorText(value))
      .filter(Boolean) as string[];
    if (anchors.length === 0) {
      return null;
    }

    for (const entry of scopes) {
      if (typeof entry.scope?.evaluate !== 'function' || typeof entry.scope?.locator !== 'function') {
        continue;
      }

      const selector = await this.evaluateScopeScript<string | null>(
        entry.scope,
        OBSERVED_FIELD_CONTROL_LOCATOR_SCRIPT,
        { hints: anchors },
      ).catch(() => null);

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

  private async resolveObservedUploadTriggerLocator(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement | undefined,
  ): Promise<UploadTriggerMatch | null> {
    if (!element) {
      return null;
    }

    const state = await this.ensureSession(session);
    const scopes = this.rankLocatorScopes(this.getLocatorScopes(state), element);
    const anchors = [
      element.label,
      element.text,
      ...((element.targetHints || []).flatMap((hint) => [hint.label, hint.value])),
    ]
      .map((value) => this.normalizeLocatorText(value))
      .filter(Boolean) as string[];
    if (anchors.length === 0) {
      return null;
    }

    for (const entry of scopes) {
      if (typeof entry.scope?.evaluate !== 'function' || typeof entry.scope?.locator !== 'function') {
        continue;
      }

      const selector = await this.evaluateScopeScript<string | null>(
        entry.scope,
        OBSERVED_UPLOAD_TRIGGER_LOCATOR_SCRIPT,
        { hints: anchors },
      ).catch(() => null);

      if (!selector) {
        continue;
      }

      const locator = entry.scope.locator(selector).first();
      const count = await locator.count().catch(() => 0);
      if (count === 0) {
        continue;
      }

      const metadata = await this.readUploadLocatorMetadata(locator);
      return {
        locator,
        scope: entry.scope,
        scopeDescription: entry.description,
        actualFieldKey: metadata.actualFieldKey || element.fieldKey || undefined,
        actualFieldLabel: metadata.actualFieldLabel || element.label || element.text || undefined,
        actualFieldId: metadata.actualFieldId || undefined,
        actualFieldName: metadata.actualFieldName || undefined,
        actualFieldSelector: metadata.actualFieldSelector || selector,
        actualControlRole: metadata.actualControlRole || 'upload',
        actualControlType: metadata.actualControlType || 'upload_trigger',
        actualComponentType: metadata.actualComponentType || 'upload_trigger',
      };
    }

    return null;
  }

  private async tryFindUploadDialogInputAfterTrigger(
    state: PlaywrightSessionState,
    beforeScopeUrls: Set<string>,
    triggerMatch: UploadTriggerMatch,
  ): Promise<UploadLocatorMatch | null> {
    const scopes = this.getLocatorScopes(state);
    let bestMatch: { score: number; match: UploadLocatorMatch } | null = null;

    for (const entry of scopes) {
      if (typeof entry.scope?.locator !== 'function') {
        continue;
      }

      const fileInputCollection = entry.scope.locator('input[type="file"]');
      const fileInputCount = await fileInputCollection.count().catch(() => 0);
      if (fileInputCount === 0) {
        continue;
      }

      const scopeUrl = typeof entry.scope?.url === 'function'
        ? String(entry.scope.url() || '').trim()
        : '';
      const summary = typeof entry.scope?.evaluate === 'function'
        ? await this.evaluateScopeScript<any>(entry.scope, UPLOAD_DIALOG_SCOPE_SUMMARY_SCRIPT, {}).catch(() => null)
        : null;
      const confirmSelector = typeof entry.scope?.evaluate === 'function'
        ? await this.evaluateScopeScript<string | null>(entry.scope, UPLOAD_DIALOG_PRIMARY_ACTION_LOCATOR_SCRIPT, {}).catch(() => null)
        : null;

      let score = 0;
      if (scopeUrl && !beforeScopeUrls.has(scopeUrl)) {
        score += 1800;
      }
      if (/(?:upload|attach|file|上传|附件|文件)/i.test(scopeUrl)) {
        score += 1400;
      }
      if (summary?.hasUploadSemantics) {
        score += 900;
      }
      if (confirmSelector) {
        score += 700;
      }
      if (entry.description.startsWith('frame:')) {
        score += 200;
      }
      if (fileInputCount === 1) {
        score += 100;
      }

      const locator = fileInputCollection.first();
      const metadata = await this.readUploadLocatorMetadata(locator);
      const confirmLocator = confirmSelector
        ? entry.scope.locator(confirmSelector).first()
        : null;
      const match: UploadLocatorMatch = {
        locator,
        scope: entry.scope,
        requestFieldName: this.normalizeUploadRequestFieldName(
          await this.readLocatorRequestFieldName(locator),
        ),
        actualFieldKey: triggerMatch.actualFieldKey,
        actualFieldLabel: triggerMatch.actualFieldLabel,
        actualFieldId: triggerMatch.actualFieldId,
        actualFieldName: triggerMatch.actualFieldName,
        actualFieldSelector: triggerMatch.actualFieldSelector,
        actualControlRole: triggerMatch.actualControlRole || 'upload',
        actualControlType: triggerMatch.actualControlType || metadata.actualControlType || 'upload',
        actualComponentType: triggerMatch.actualComponentType || metadata.actualComponentType || 'upload_dialog',
        postSetInputFiles: async (inputFiles: any[]) => {
          if (confirmLocator) {
            const confirmCount = await confirmLocator.count().catch(() => 0);
            if (confirmCount > 0) {
              await this.clickLocatorWithFallback(confirmLocator);
            }
          }
          await this.waitForTriggeredUploadCommit(state.page, triggerMatch.locator, inputFiles, confirmLocator);
        },
      };

      if (!bestMatch || score > bestMatch.score) {
        bestMatch = { score, match };
      }
    }

    return bestMatch?.match || null;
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

    const triggeredDialogMatch = await this.findTriggeredUploadDialogLocator(session, element);
    if (triggeredDialogMatch) {
      return triggeredDialogMatch;
    }

    const uniqueFileInput = await this.findUniqueFileInputLocator(scopes);
    if (uniqueFileInput) {
      const uniqueLooksLikeAttachment = await uniqueFileInput.locator.evaluate((node: any) => {
        const normalize = (value: string | null | undefined) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const isElementNode = (value: any) => Boolean(value) && typeof value === 'object' && Number(value.nodeType) === 1 && typeof value.tagName === 'string';
        const collectText = (element: any) => {
          if (!isElementNode(element)) return '';
          return normalize([
            element.getAttribute?.('name'),
            element.getAttribute?.('id'),
            element.getAttribute?.('title'),
            element.getAttribute?.('aria-label'),
            element.getAttribute?.('placeholder'),
            element.getAttribute?.('class'),
            element.parentElement?.textContent,
            element.closest?.('label')?.textContent,
            element.previousElementSibling?.textContent,
            element.nextElementSibling?.textContent,
          ].filter(Boolean).join(' '));
        };
        const tagName = normalize(node?.tagName || '');
        const type = normalize(node?.getAttribute?.('type') || node?.type || '');
        const text = collectText(node);
        return tagName === 'input'
          && type === 'file'
          && /(?:附件|上传|文件|材料|upload|attach|file)/i.test(text);
      }).catch(() => false);
      if (uniqueLooksLikeAttachment === true) {
        return uniqueFileInput;
      }
    }

    return null;
  }

  private async findTriggeredUploadDialogLocator(
    session: BrowserSessionRecord,
    element: BrowserSnapshotElement,
  ): Promise<UploadLocatorMatch | null> {
    const state = await this.ensureSession(session);
    const triggerMatch = await this.resolveObservedUploadTriggerLocator(session, element);
    if (!triggerMatch) {
      return null;
    }

    const beforeScopeUrls = new Set(
      this.getLocatorScopes(state)
        .map((entry) => typeof entry.scope?.url === 'function' ? String(entry.scope.url() || '').trim() : '')
        .filter(Boolean),
    );

    await this.clickLocatorWithFallback(triggerMatch.locator);

    const deadline = Date.now() + 10000;
    while (Date.now() <= deadline) {
      const dialogMatch = await this.tryFindUploadDialogInputAfterTrigger(state, beforeScopeUrls, triggerMatch);
      if (dialogMatch) {
        return dialogMatch;
      }

      if (typeof state.page.waitForTimeout === 'function') {
        await state.page.waitForTimeout(250).catch(() => undefined);
      } else {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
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
          ...(await this.readUploadLocatorMetadata(nestedLocator)),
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
        ...(await this.readUploadLocatorMetadata(directLocator)),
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

  private async evaluateScopeScript<T = unknown>(
    scope: any,
    script: string,
    input: Record<string, any> = {},
  ): Promise<T> {
    if (typeof scope?.evaluate !== 'function') {
      throw new Error('Browser scope does not support evaluate');
    }
    return scope.evaluate(({ scriptSource, executionInput }: any) => {
      const evaluator = new Function('input', String(scriptSource || ''));
      return evaluator(executionInput || {});
    }, {
      scriptSource: script,
      executionInput: input,
    }) as Promise<T>;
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
      if (!locator || typeof locator.count !== 'function') {
        continue;
      }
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
          actualFieldKey: matched.actualFieldKey,
          actualFieldLabel: matched.actualFieldLabel,
          actualFieldId: matched.actualFieldId,
          actualFieldName: matched.actualFieldName,
          actualFieldSelector: matched.actualFieldSelector,
          actualControlRole: matched.actualControlRole,
          actualControlType: matched.actualControlType,
          actualComponentType: matched.actualComponentType,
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
          actualFieldKey: candidate.inputName || candidate.inputId || candidate.requestFieldName || undefined,
          actualFieldLabel: candidate.nearbyText || undefined,
          actualFieldId: candidate.inputId || undefined,
          actualFieldName: candidate.inputName || undefined,
          actualFieldSelector: candidate.inputId ? `#${candidate.inputId}` : undefined,
          actualControlRole: 'upload',
          actualControlType: 'file',
          actualComponentType: candidate.directMeta ? 'file_input' : undefined,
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
      actualFieldKey: matches[0].requestFieldName || undefined,
      actualFieldName: matches[0].requestFieldName || undefined,
      actualControlRole: 'upload',
      actualControlType: 'file',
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

  private async readLocatorFieldMetadata(locator: any): Promise<Partial<BrowserFieldOutcome>> {
    if (!locator || typeof locator.evaluate !== 'function') {
      return {};
    }

    const metadata = await Promise.resolve(locator.evaluate((node: any) => {
      const tagName = typeof node?.tagName === 'string'
        ? String(node.tagName).toLowerCase()
        : '';
      const readAttr = (name: string) => String(node?.getAttribute?.(name) || '').trim();
      const cssEscape = (value: string) => {
        const raw = String(value || '');
        if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
          return CSS.escape(raw);
        }
        return raw.replace(/[^A-Za-z0-9_-]/g, '\\$&');
      };
      const parseValidateName = (value: string) => {
        const raw = String(value || '');
        const matched = raw.match(/name:\s*"?([^",}]+)"?/i);
        return matched && matched[1] ? matched[1].trim() : '';
      };
      const cssPath = (element: any) => {
        if (!element || typeof element.tagName !== 'string') {
          return '';
        }
        if (element.id) {
          return '#' + cssEscape(String(element.id));
        }
        const name = String(element?.getAttribute?.('name') || '').trim();
        if (name) {
          const nameSelector = `[name="${cssEscape(name)}"]`;
          try {
            if (document.querySelectorAll(nameSelector).length === 1) {
              return nameSelector;
            }
          } catch {}
          const typedNameSelector = tagName ? `${tagName}${nameSelector}` : nameSelector;
          try {
            if (document.querySelectorAll(typedNameSelector).length === 1) {
              return typedNameSelector;
            }
          } catch {}
        }
        const parts: string[] = [];
        let current = element;
        while (current && parts.length < 7) {
          let selector = String(current.tagName || '').toLowerCase();
          const classes = String(current.getAttribute?.('class') || '')
            .split(/\s+/g)
            .filter((item) => /^[A-Za-z0-9_-]+$/.test(item))
            .slice(0, 2);
          if (classes.length > 0) {
            selector += '.' + classes.map(cssEscape).join('.');
          } else if (current.parentElement) {
            const siblings = Array.from(current.parentElement.children).filter((item: any) => item.tagName === current.tagName);
            selector += `:nth-of-type(${siblings.indexOf(current) + 1})`;
          }
          parts.unshift(selector);
          current = current.parentElement;
        }
        return parts.join(' > ');
      };
      const resolveFieldKey = () => {
        const direct = String(node?.name || node?.id || readAttr('data-field-name') || '').trim();
        if (direct) {
          return direct;
        }
        let current = node;
        let depth = 0;
        while (current && depth < 8) {
          const validateName = parseValidateName(String(current?.getAttribute?.('validate') || ''));
          if (validateName) {
            return validateName;
          }
          const datasetFieldName = String(current?.dataset?.fieldName || current?.dataset?.name || '').trim();
          if (datasetFieldName) {
            return datasetFieldName;
          }
          current = current.parentElement;
          depth += 1;
        }
        return '';
      };
      const componentType = readAttr('comptype')
        || readAttr('data-comptype')
        || readAttr('data-component')
        || readAttr('data-role')
        || (tagName === 'input' && readAttr('type') ? `input:${readAttr('type')}` : '');
      return {
        actualFieldKey: resolveFieldKey() || undefined,
        actualFieldLabel: readAttr('aria-label') || readAttr('title') || readAttr('placeholder') || undefined,
        actualFieldId: String(node?.id || '').trim() || undefined,
        actualFieldName: String(node?.name || '').trim() || undefined,
        actualFieldSelector: cssPath(node) || undefined,
        actualControlRole: readAttr('role') || tagName || undefined,
        actualControlType: componentType || readAttr('type') || tagName || undefined,
        actualComponentType: componentType || undefined,
      };
    })).catch(() => ({}));
    return metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? metadata as Partial<BrowserFieldOutcome>
      : {};
  }

  private async readUploadLocatorMetadata(locator: any): Promise<Partial<UploadLocatorMatch>> {
    const metadata = await this.readLocatorFieldMetadata(locator);
    return {
      actualFieldKey: metadata.actualFieldKey || undefined,
      actualFieldLabel: metadata.actualFieldLabel || undefined,
      actualFieldId: metadata.actualFieldId || undefined,
      actualFieldName: metadata.actualFieldName || undefined,
      actualFieldSelector: metadata.actualFieldSelector || undefined,
      actualControlRole: 'upload',
      actualControlType: metadata.actualControlType === 'file' ? 'file' : 'upload',
      actualComponentType: metadata.actualComponentType || undefined,
    };
  }

  private normalizeUploadRequestFieldName(value: unknown) {
    if (typeof value !== 'string') {
      return undefined;
    }
    const normalized = value.trim();
    if (!normalized) {
      return undefined;
    }
    if (/^file\d*$/i.test(normalized)) {
      return undefined;
    }
    return normalized;
  }

  private async waitForTriggeredUploadCommit(
    page: any,
    triggerLocator: any,
    inputFiles: any[],
    confirmLocator?: any,
  ) {
    const expectedNames = inputFiles
      .map((item) => typeof item === 'string' ? path.basename(item) : String(item?.name || '').trim())
      .filter(Boolean)
      .map((value) => value.toLowerCase());
    if (expectedNames.length === 0) {
      return;
    }

    const deadline = Date.now() + 10000;
    while (Date.now() <= deadline) {
      const triggerValue = this.normalizeLocatorText(await this.readLocatorValue(triggerLocator) || '').toLowerCase();
      if (expectedNames.some((name) => triggerValue.includes(name))) {
        return;
      }

      if (confirmLocator) {
        const confirmCount = await confirmLocator.count().catch(() => 0);
        if (confirmCount === 0) {
          return;
        }
      }

      if (typeof page?.waitForTimeout === 'function') {
        await page.waitForTimeout(250).catch(() => undefined);
      } else {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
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
