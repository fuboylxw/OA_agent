import type { PageStepDefinition } from '@uniflow/shared-types';

const CAPTURE_FORM_SUBMIT_SCRIPT = String.raw`
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nowMs = () => Date.now();
const clampNumber = (value, fallback, min, max) => {
  const next = Number(value);
  if (!Number.isFinite(next)) {
    return fallback;
  }
  return Math.max(min, Math.min(next, max));
};
const runtimeLimits = {
  maxSemanticFieldNodes: 1800,
  maxAttachmentFieldNodes: 1200,
  maxPickerCandidateNodes: 900,
  maxPickerOptionNodes: 900,
  maxConfirmButtonNodes: 500,
  maxChoiceGroupSize: 120,
  maxChoiceClickTargets: 12,
  maxSelectOptions: 1200,
  maxUploadInputs: 120,
  maxFrames: 80,
  maxDescendantCountNodes: 80,
  maxTitleNodes: 80,
  maxFeedbackNodes: 1200,
  maxFeedbackRoots: 80,
  fillBudgetMs: 85000,
  yieldEvery: 25,
};
const mergeRuntimeLimits = (overrides) => {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    return;
  }
  runtimeLimits.maxSemanticFieldNodes = clampNumber(overrides.maxSemanticFieldNodes, runtimeLimits.maxSemanticFieldNodes, 100, 10000);
  runtimeLimits.maxAttachmentFieldNodes = clampNumber(overrides.maxAttachmentFieldNodes, runtimeLimits.maxAttachmentFieldNodes, 50, 10000);
  runtimeLimits.maxPickerCandidateNodes = clampNumber(overrides.maxPickerCandidateNodes, runtimeLimits.maxPickerCandidateNodes, 50, 10000);
  runtimeLimits.maxPickerOptionNodes = clampNumber(overrides.maxPickerOptionNodes, runtimeLimits.maxPickerOptionNodes, 50, 10000);
  runtimeLimits.maxConfirmButtonNodes = clampNumber(overrides.maxConfirmButtonNodes, runtimeLimits.maxConfirmButtonNodes, 20, 5000);
  runtimeLimits.maxChoiceGroupSize = clampNumber(overrides.maxChoiceGroupSize, runtimeLimits.maxChoiceGroupSize, 10, 2000);
  runtimeLimits.maxChoiceClickTargets = clampNumber(overrides.maxChoiceClickTargets, runtimeLimits.maxChoiceClickTargets, 2, 100);
  runtimeLimits.maxSelectOptions = clampNumber(overrides.maxSelectOptions, runtimeLimits.maxSelectOptions, 20, 10000);
  runtimeLimits.maxUploadInputs = clampNumber(overrides.maxUploadInputs, runtimeLimits.maxUploadInputs, 1, 2000);
  runtimeLimits.maxFrames = clampNumber(overrides.maxFrames, runtimeLimits.maxFrames, 1, 1000);
  runtimeLimits.maxDescendantCountNodes = clampNumber(overrides.maxDescendantCountNodes, runtimeLimits.maxDescendantCountNodes, 10, 1000);
  runtimeLimits.maxTitleNodes = clampNumber(overrides.maxTitleNodes, runtimeLimits.maxTitleNodes, 10, 2000);
  runtimeLimits.maxFeedbackNodes = clampNumber(overrides.maxFeedbackNodes, runtimeLimits.maxFeedbackNodes, 50, 10000);
  runtimeLimits.maxFeedbackRoots = clampNumber(overrides.maxFeedbackRoots, runtimeLimits.maxFeedbackRoots, 10, 1000);
  runtimeLimits.fillBudgetMs = clampNumber(overrides.fillBudgetMs, runtimeLimits.fillBudgetMs, 5000, 115000);
  runtimeLimits.yieldEvery = clampNumber(overrides.yieldEvery, runtimeLimits.yieldEvery, 5, 500);
};
const sliceNodeList = (nodeList, maxNodes) => {
  const length = Number(nodeList?.length || 0);
  const limit = Math.max(0, Math.min(length, Number(maxNodes || length)));
  const nodes = [];
  for (let index = 0; index < limit; index += 1) {
    const node = nodeList[index];
    if (node) {
      nodes.push(node);
    }
  }
  return nodes;
};
const collectLimitedMatches = (root, selector, maxNodes) => {
  if (!root?.querySelectorAll) {
    return [];
  }
  return sliceNodeList(root.querySelectorAll(selector), maxNodes);
};
const countDescendantsUpTo = (element, limit) => {
  if (!element) {
    return 0;
  }
  const maxCount = Math.max(0, Number(limit || runtimeLimits.maxDescendantCountNodes));
  if (maxCount <= 0) {
    return 0;
  }
  let count = 0;
  try {
    const walker = element.ownerDocument?.createTreeWalker?.(element, NodeFilter.SHOW_ELEMENT);
    while (walker?.nextNode?.()) {
      count += 1;
      if (count >= maxCount) {
        return count;
      }
    }
    return count;
  } catch {
    return Math.min(Number(element.childElementCount || 0), maxCount);
  }
};
const readPath = (input, path) => String(path || '')
  .split('.')
  .filter(Boolean)
  .reduce((current, key) => current?.[key], input);
const normalizeText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const normalizeComparableLabel = (value) => normalizeText(String(value ?? '')
  .replace(/[：:]\s*$/u, '')
  .replace(/[（(][^）)]*[）)]/gu, ' '))
  .toLowerCase();
const labelsRoughlyMatch = (left, right) => {
  const normalizedLeft = normalizeComparableLabel(left);
  const normalizedRight = normalizeComparableLabel(right);
  if (!normalizedLeft || !normalizedRight) {
    return false;
  }
  if (normalizedLeft === normalizedRight) {
    return true;
  }
  const compactLeft = normalizedLeft.replace(/\s+/g, '');
  const compactRight = normalizedRight.replace(/\s+/g, '');
  return compactLeft === compactRight
    || compactLeft.startsWith(compactRight)
    || compactRight.startsWith(compactLeft);
};
const normalizeValue = (value) => {
  if (value === undefined || value === null) {
    return '';
  }
  const next = Array.isArray(value)
    ? value.filter((item) => item !== undefined && item !== null).join('、')
    : String(value);
  return normalizeText(next).replace('T', ' ');
};
const looksLikeJson = (value) => {
  const normalized = normalizeText(value);
  return (normalized.startsWith('{') && normalized.endsWith('}'))
    || (normalized.startsWith('[') && normalized.endsWith(']'));
};
const toAbsoluteUrl = (value) => {
  const raw = normalizeText(value);
  if (!raw) {
    return '';
  }
  if (/^(javascript:|#)/i.test(raw)) {
    return raw;
  }
  try {
    return new URL(raw, window.location.href).toString();
  } catch {
    return raw;
  }
};
const isUnsafeCapturedAction = (value) => {
  const normalized = normalizeText(value).toLowerCase();
  return !normalized
    || normalized === '#'
    || normalized === 'about:blank'
    || normalized.startsWith('javascript:');
};
const normalizeCompletionKind = (value) => {
  const normalized = normalizeText(value).toLowerCase();
  return normalized === 'draft' || normalized === 'submitted' ? normalized : '';
};
const readCompletionIntentText = (record) => normalizeText([
  record?.action,
  record?.url,
  record?.fields?.managerMethod,
  record?.fields?.method,
  record?.fields?.operation,
  record?.fields?.action,
  record?.triggerLabel,
  record?.triggerIntentText,
  record?.triggerCompletionKind,
].filter(Boolean).join('\n'));
const readRequestActionIntentText = (record) => normalizeText([
  record?.action,
  record?.url,
  record?.fields?.managerMethod,
  record?.fields?.method,
  record?.fields?.operation,
  record?.fields?.action,
].filter(Boolean).join('\n'));
const isPreTerminalRequestIntent = (record) => {
  const requestIntentText = readRequestActionIntentText(record);
  const normalized = normalizeText(requestIntentText);
  if (!normalized) {
    return false;
  }
  return /(?:^|[\s/?&#._:=-])(check|validate|verify|preview|precheck|before|lock|canuse)(?:$|[\s/?&#._:=-])/i.test(normalized)
    || /(?:managerMethod|method|action|operation|op|cmd|command|event|type|intent)\s*[:=]\s*(?:check|validate|verify|preview|precheck|before|lock|canuse)/i.test(normalized);
};
const hasDraftCompletionIntent = (text) => {
  const normalized = normalizeText(text);
  return /save[\s_-]*draft|savedraft|draft/i.test(normalized)
    || /(保存待发|草稿|待发|暂存)/u.test(normalized);
};
const hasSubmittedCompletionIntent = (text) => {
  const normalized = normalizeText(text);
  if (!normalized) {
    return false;
  }
  return /(?:^|[\s/?&#._=-])(send|submit|approve|startworkflow|startprocess)(?:$|[\s/?&#._=-])/i.test(normalized)
    || /(?:method|managerMethod|action|operation|op)\s*[=:]\s*(send|submit|approve|startworkflow|startprocess)(?:\b|[\s&#])/i.test(normalized)
    || /(提交|发送|发起)/u.test(normalized);
};
const isCompletionIntentCompatible = (record, completionKind) => {
  const expected = normalizeCompletionKind(completionKind);
  if (!expected) {
    return true;
  }
  const intentText = readCompletionIntentText(record);
  const hasDraft = hasDraftCompletionIntent(intentText);
  const hasSubmitted = hasSubmittedCompletionIntent(intentText);
  if (expected === 'draft' && hasSubmitted && !hasDraft) {
    return false;
  }
  if (expected === 'submitted' && hasDraft && !hasSubmitted) {
    return false;
  }
  return true;
};
const getAccessibleWindows = () => {
  const windows = [window];
  const iframes = collectLimitedMatches(document, 'iframe', runtimeLimits.maxFrames);
  for (const iframe of iframes) {
    try {
      const frameWindow = iframe.contentWindow;
      const frameDocument = frameWindow?.document;
      if (!frameWindow || !frameDocument) {
        continue;
      }
      if (!windows.includes(frameWindow)) {
        windows.push(frameWindow);
      }
    } catch {
      // ignore cross-origin frames
    }
  }
  return windows;
};
const getAccessibleDocuments = () => getAccessibleWindows()
  .map((currentWindow) => {
    try {
      return currentWindow.document ? {
        window: currentWindow,
        document: currentWindow.document,
      } : null;
    } catch {
      return null;
    }
  })
  .filter(Boolean);
const resolveDocuments = (frameOptions) => {
  const docs = getAccessibleDocuments();
  if (!frameOptions || typeof frameOptions !== 'object') {
    return docs;
  }
  const matched = docs.filter((entry) => {
    const currentWindow = entry.window;
    const frameElement = currentWindow.frameElement;
    if (frameOptions.selector) {
      return frameElement?.matches?.(frameOptions.selector);
    }
    if (frameOptions.name) {
      return currentWindow.name === frameOptions.name || frameElement?.name === frameOptions.name || frameElement?.id === frameOptions.name;
    }
    return false;
  });
  if (matched.length === 0) {
    throw new Error('Configured iframe target is not ready');
  }
  return matched;
};
const extractTableCellLabel = (element) => {
  const cell = element?.closest?.('td, th');
  const row = cell?.parentElement;
  if (!cell || !row) {
    return '';
  }
  const cellContainsFieldValue = (candidateCell) => {
    if (!candidateCell?.querySelectorAll) {
      return false;
    }
    if (candidateCell.querySelector('input:not([type="hidden"]), textarea, select, button, [role="textbox"], [role="checkbox"], [role="radio"], [role="combobox"]')) {
      return true;
    }
    return collectLimitedMatches(candidateCell, 'div, span, section, label', runtimeLimits.maxTitleNodes).some((node) =>
      node !== candidateCell
      && (isChoiceLikeElement(node) || isAttachmentLikeElement(node) || isFieldContainerLikeElement(node)));
  };
  const cells = Array.from(row.children || []).filter((node) => node?.matches?.('td, th'));
  const index = cells.indexOf(cell);
  if (index < 0) {
    return '';
  }
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    if (cellContainsFieldValue(cells[cursor])) {
      continue;
    }
    const text = normalizeText(cells[cursor]?.textContent || '').replace(/[：:]\s*$/u, '');
    if (text) {
      return text;
    }
  }
  return '';
};
const getRowEditableElements = (element) => {
  const row = element?.closest?.('tr');
  if (!row?.querySelectorAll) {
    return [];
  }
  return collectLimitedMatches(row, 'input, textarea, select', runtimeLimits.maxSemanticFieldNodes)
    .filter((node) => {
      if (!node || node === element) {
        return false;
      }
      const type = normalizeText(node.getAttribute?.('type') || node.type || '').toLowerCase();
      return type !== 'hidden' && !isFileInputElement(node);
    });
};
const looksLikeDateBoundaryLabel = (value) => {
  const normalized = normalizeText(value).toLowerCase();
  if (!normalized) {
    return '';
  }
  if (/(开始|起始|起|from|start)/iu.test(normalized)) {
    return 'start';
  }
  if (/(结束|截止|止|to|end)/iu.test(normalized)) {
    return 'end';
  }
  return '';
};
const collectTargetSemanticHints = (target) => {
  if (!target || typeof target !== 'object') {
    return [];
  }
  const rawHints = [
    target.label,
    target.text,
    target.placeholder,
    target.description,
    ...(Array.isArray(target.semanticHints) ? target.semanticHints : []),
  ];
  return Array.from(new Set(rawHints
    .map((value) => normalizeText(value))
    .filter((value) => value && !/^field[_\-\d]+$/i.test(value))));
};
const normalizeTemporalFamilyLabel = (value) => normalizeComparableLabel(value)
  .replace(/(?:开始|起始|起|from|start|结束|截止|止|to|end)/giu, ' ')
  .replace(/\s+/g, ' ')
  .trim();
const isGenericTemporalFamilyLabel = (value) => /^(?:时间|日期|date|time)$/iu.test(normalizeText(value));
const resolveRangeFieldAlternativeTarget = (documents, requestedTarget) => {
  const semanticHints = collectTargetSemanticHints(requestedTarget);
  const expectedLabel = semanticHints[0] || '';
  const boundary = semanticHints
    .map((hint) => looksLikeDateBoundaryLabel(hint))
    .find(Boolean) || '';
  const familyHints = semanticHints
    .map((hint) => normalizeTemporalFamilyLabel(hint))
    .filter((hint) => hint && !isGenericTemporalFamilyLabel(hint));
  if (!expectedLabel || !boundary) {
    return null;
  }

  for (const entry of documents) {
    const doc = entry.document;
    const editableFields = collectLimitedMatches(doc, 'input:not([type="hidden"]), textarea, select', runtimeLimits.maxSemanticFieldNodes);
    for (const field of editableFields) {
      const rowLabel = extractTableCellLabel(field);
      if (!/(时间|日期|time|date)/iu.test(rowLabel || '')) {
        continue;
      }
      const siblings = [field, ...getRowEditableElements(field)];
      if (siblings.length < 2) {
        continue;
      }
      const sameRowLabels = siblings
        .map((candidate) => normalizeText(extractElementLabel(candidate) || candidate?.getAttribute?.('placeholder') || candidate?.getAttribute?.('name') || candidate?.getAttribute?.('id') || ''))
        .filter(Boolean);
      const boundaryMatches = sameRowLabels.filter((label) => looksLikeDateBoundaryLabel(label) === boundary);
      const rowFamilies = [
        normalizeTemporalFamilyLabel(rowLabel || ''),
        ...sameRowLabels.map((label) => normalizeTemporalFamilyLabel(label)),
      ].filter((label) => label && !isGenericTemporalFamilyLabel(label));
      const hasFamilyContextMatch = familyHints.length > 0
        && rowFamilies.some((familyLabel) =>
          familyHints.some((hint) => labelsRoughlyMatch(familyLabel, hint)));
      const target = siblings.find((candidate) => looksLikeDateBoundaryLabel(
        normalizeText(extractElementLabel(candidate) || candidate?.getAttribute?.('placeholder') || candidate?.getAttribute?.('name') || candidate?.getAttribute?.('id') || ''),
      ) === boundary)
        || (
          hasFamilyContextMatch && siblings.length >= 2
            ? (boundary === 'start' ? siblings[0] : siblings[siblings.length - 1])
            : null
        );
      if (boundaryMatches.length === 0 && !hasFamilyContextMatch) {
        continue;
      }
      if (target) {
        return { element: target, document: doc, window: entry.window };
      }
    }
  }

  return null;
};
const checkedKeywords = ['checked', 'selected', 'active', 'enabled', 'on'];
const uncheckedKeywords = ['unchecked', 'unselected', 'inactive', 'disabled', 'off', 'default'];
const closestMatchingAncestor = (element, predicate, maxDepth = 8) => {
  let current = element;
  let depth = 0;
  while (current && depth <= maxDepth) {
    if (predicate(current)) {
      return current;
    }
    current = current.parentElement;
    depth += 1;
  }
  return null;
};
const isFileInputElement = (element) => {
  if (!element) {
    return false;
  }
  const typeAttr = normalizeText(element.getAttribute?.('type') || '');
  const typeProp = normalizeText(element.type || '');
  return typeAttr.toLowerCase() === 'file' || typeProp.toLowerCase() === 'file';
};
const isAttachmentLikeElement = (element) => Boolean(
  isFileInputElement(element)
  || element?.querySelector?.('input[type="file"]')
);
const isChoiceLikeElement = (element) => Boolean(
  element?.matches?.('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"]')
  || /(?:^|[\s_-])(checkbox|radio|choice|option)(?:$|[\s_-])/i.test(normalizeText([
    element?.getAttribute?.('class'),
    element?.getAttribute?.('role'),
    element?.tagName,
  ].filter(Boolean).join(' ')))
  || element?.querySelector?.('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"]')
  || element?.querySelector?.('[class*="checkbox"], [class*="radio"], [class*="choice"], [class*="option"]')
);
const isFieldContainerLikeElement = (element) => Boolean(
  element?.matches?.('input, textarea, select, [role="textbox"], [role="combobox"], [role="group"]')
  || element?.querySelector?.('input:not([type="hidden"]), textarea, select, [role="textbox"], [role="combobox"]')
);
const scoreSemanticFieldRootCandidate = (candidate) => {
  if (!candidate) {
    return -1;
  }
  let score = 0;
  const tagName = normalizeText(candidate?.tagName || '').toLowerCase();
  const className = normalizeText(candidate?.getAttribute?.('class') || '').toLowerCase();
  const identity = normalizeText(
    candidate?.id
    || candidate?.getAttribute?.('name')
    || candidate?.dataset?.fieldName
    || candidate?.dataset?.name
    || '',
  );
  if (identity) {
    score += 14;
  }
  if (candidate?.matches?.('input, textarea, select, [role="textbox"], [role="combobox"]')) {
    score += 12;
  }
  if (candidate?.matches?.('[role="checkbox"], [role="radio"]')) {
    score += 10;
  }
  if (candidate?.querySelector?.('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"]')) {
    score += 8;
  }
  if (candidate?.querySelector?.('input:not([type="hidden"]), textarea, select, [role="textbox"], [role="combobox"]')) {
    score += 6;
  }
  if (findSemanticTitleNode(candidate)) {
    score += 6;
  }
  const descendantCount = countDescendantsUpTo(candidate, runtimeLimits.maxDescendantCountNodes);
  score -= Math.min(descendantCount, 80) / 10;
  const textLength = normalizeText(candidate?.textContent || '').length;
  score -= Math.min(textLength, 240) / 60;
  if (/(icon|prefix|suffix|caption|content|wrapper|left|right)/i.test(className)) {
    score -= 6;
  }
  if (/^(i|svg|img)$/i.test(tagName) || /icon/i.test(className)) {
    score -= 8;
  }
  return score;
};
const findSemanticFieldRoot = (element) => {
  let current = element;
  let depth = 0;
  let bestMatch = null;
  let bestScore = -1;
  while (current && depth <= 8) {
    if (isAttachmentLikeElement(current) || isChoiceLikeElement(current) || isFieldContainerLikeElement(current)) {
      const score = scoreSemanticFieldRootCandidate(current);
      if (score >= bestScore) {
        bestScore = score;
        bestMatch = current;
      }
    }
    current = current.parentElement;
    depth += 1;
  }
  return bestMatch;
};
const findSemanticTitleNode = (container) => {
  if (!container?.querySelectorAll) {
    return null;
  }
  return collectLimitedMatches(container,
    'label, legend, th, td, h1, h2, h3, h4, [role="heading"], [class*="title"], [class*="label"], [class*="name"], [class*="caption"], [class*="header"], [class*="left"]',
    runtimeLimits.maxTitleNodes,
  ).find((node) => normalizeText(node?.textContent || '').length > 0) || null;
};
const readOwnActionElementLabel = (element) => {
  if (!element) {
    return '';
  }
  const tagName = normalizeText(element.tagName || '').toLowerCase();
  const role = normalizeText(element.getAttribute?.('role') || '').toLowerCase();
  const inputType = normalizeText(element.getAttribute?.('type') || element.type || '').toLowerCase();
  const isActionElement = tagName === 'button'
    || tagName === 'a'
    || role === 'button'
    || role === 'link'
    || (tagName === 'input' && ['button', 'submit', 'reset'].includes(inputType));
  if (!isActionElement) {
    return '';
  }
  const directText = normalizeText(
    ('value' in element && typeof element.value === 'string' ? element.value : '')
    || element.getAttribute?.('aria-label')
    || element.getAttribute?.('title')
    || '',
  ) || normalizeText(Array.from(element.childNodes || [])
    .filter((node) => node?.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent || '')
    .join(' '));
  return directText || normalizeText(element.textContent || '');
};
const collectSemanticFieldCandidates = (doc, expectedKind) => {
  if (!doc?.querySelectorAll) {
    return [];
  }
  const selector = expectedKind === 'attachment'
    ? 'input[type="file"], button, a, div, span, label, section'
    : 'input, textarea, select, button, a, div, span, label, section, [role="textbox"], [role="checkbox"], [role="radio"], [role="combobox"], [role="group"]';
  const maxNodes = expectedKind === 'attachment'
    ? runtimeLimits.maxAttachmentFieldNodes
    : runtimeLimits.maxSemanticFieldNodes;
  const seen = new Set();
  const results = [];
  const nodes = collectLimitedMatches(doc, selector, maxNodes);
  for (const node of nodes) {
    const root = expectedKind === 'attachment'
      ? closestMatchingAncestor(node, isAttachmentLikeElement, 8)
      : findSemanticFieldRoot(node);
    if (!root || seen.has(root)) {
      continue;
    }
    seen.add(root);
    if (expectedKind === 'attachment' && !isAttachmentLikeElement(root)) {
      continue;
    }
    results.push(root);
  }
  return results;
};
const extractElementLabel = (element) => {
  if (!element) {
    return '';
  }
  const ownActionLabel = readOwnActionElementLabel(element);
  if (ownActionLabel) {
    return ownActionLabel;
  }
  const fieldRoot = findSemanticFieldRoot(element);
  const titleNode = findSemanticTitleNode(fieldRoot);
  const labelNode = element.closest('label')
    || (element.id ? element.ownerDocument.querySelector('label[for="' + element.id + '"]') : null)
    || element.parentElement?.querySelector?.('label')
    || null;
  return normalizeText(
    titleNode?.textContent
    || fieldRoot?.getAttribute?.('title')
    || labelNode?.textContent
    || extractTableCellLabel(element)
    || element.getAttribute?.('aria-label')
    || element.getAttribute?.('title')
    || element.getAttribute?.('placeholder')
    || element.getAttribute?.('name')
    || element.getAttribute?.('id')
    || ''
  );
};
const normalizeHeaders = (headersLike) => {
  if (!headersLike) {
    return {};
  }
  if (typeof Headers !== 'undefined' && headersLike instanceof Headers) {
    return Object.fromEntries(Array.from(headersLike.entries()).map(([key, value]) => [
      normalizeText(key).toLowerCase(),
      normalizeText(value),
    ]).filter(([, value]) => Boolean(value)));
  }
  if (Array.isArray(headersLike)) {
    return Object.fromEntries(headersLike
      .map((entry) => Array.isArray(entry) && entry.length >= 2
        ? [normalizeText(entry[0]).toLowerCase(), normalizeText(entry[1])]
        : null)
      .filter(Boolean));
  }
  if (typeof headersLike === 'object') {
    return Object.fromEntries(Object.entries(headersLike)
      .map(([key, value]) => [normalizeText(key).toLowerCase(), normalizeText(value)])
      .filter(([, value]) => Boolean(value)));
  }
  return {};
};
const inferBodyMode = (headers, fallback) => {
  const contentType = normalizeText(headers?.['content-type'] || headers?.['Content-Type'] || '').toLowerCase();
  if (fallback === 'multipart' || contentType.includes('multipart/form-data')) {
    return 'multipart';
  }
  if (fallback === 'json' || contentType.includes('application/json') || contentType.includes('text/json')) {
    return 'json';
  }
  if (fallback === 'form' || contentType.includes('application/x-www-form-urlencoded')) {
    return 'form';
  }
  return fallback || 'form';
};
const normalizeBodyFields = (body, bodyMode, ownerWindow) => {
  const nextBodyMode = bodyMode || 'form';
  if (body === undefined || body === null) {
    return {
      bodyMode: nextBodyMode,
      fields: {},
      rawBody: '',
    };
  }

  if (typeof ownerWindow?.FormData !== 'undefined' && body instanceof ownerWindow.FormData) {
    return {
      bodyMode: 'multipart',
      fields: Object.fromEntries(Array.from(body.entries()).map(([key, value]) => [
        key,
        typeof value === 'string' ? value : value?.name || '',
      ])),
      rawBody: '',
    };
  }

  if (typeof ownerWindow?.URLSearchParams !== 'undefined' && body instanceof ownerWindow.URLSearchParams) {
    return {
      bodyMode: 'form',
      fields: Object.fromEntries(Array.from(body.entries())),
      rawBody: String(body),
    };
  }

  if (typeof body === 'string') {
    const trimmed = body.trim();
    if (looksLikeJson(trimmed)) {
      try {
        return {
          bodyMode: 'json',
          fields: JSON.parse(trimmed),
          rawBody: trimmed,
        };
      } catch {
        // fall through
      }
    }
    try {
      const params = new URLSearchParams(trimmed);
      const parsedEntries = Array.from(params.entries());
      if (parsedEntries.length > 0) {
        return {
          bodyMode: 'form',
          fields: Object.fromEntries(parsedEntries),
          rawBody: trimmed,
        };
      }
    } catch {
      // ignore parse errors
    }
    return {
      bodyMode: nextBodyMode,
      fields: {},
      rawBody: trimmed,
    };
  }

  if (typeof body === 'object') {
    return {
      bodyMode: nextBodyMode === 'form' ? 'json' : nextBodyMode,
      fields: body,
      rawBody: JSON.stringify(body),
    };
  }

  return {
    bodyMode: nextBodyMode,
    fields: {},
    rawBody: String(body),
  };
};
const createSubmitRecord = (input) => {
  const ownerWindow = input?.ownerWindow || window;
  const absoluteUrl = toAbsoluteUrl(input?.action || input?.url || ownerWindow.location?.href || '');
  const headers = normalizeHeaders(input?.headers);
  const normalizedBody = normalizeBodyFields(
    input?.body,
    inferBodyMode(headers, input?.bodyMode),
    ownerWindow,
  );
  return {
    type: normalizeText(input?.type || 'request') || 'request',
    action: absoluteUrl,
    url: absoluteUrl,
    method: normalizeText(input?.method || 'post').toLowerCase() || 'post',
    headers,
    fields: normalizedBody.fields || {},
    rawBody: normalizedBody.rawBody || '',
    bodyMode: normalizedBody.bodyMode || 'form',
    enctype: normalizeText(input?.enctype || ''),
    origin: (() => {
      try {
        return new URL(absoluteUrl || ownerWindow.location?.href || ownerWindow.location?.origin || '', ownerWindow.location?.href || window.location.href).origin;
      } catch {
        return normalizeText(ownerWindow.location?.origin || '');
      }
    })(),
  };
};
const buildTriggerSubmitAttributeCandidates = (trigger) => {
  if (!trigger) {
    return [];
  }
  const ownerWindow = trigger?.ownerDocument?.defaultView || window;
  const form = trigger?.closest?.('form') || trigger?.form || null;
  const actionCandidates = [
    trigger?.getAttribute?.('formaction'),
    trigger?.getAttribute?.('data-action'),
    trigger?.getAttribute?.('data-url'),
    trigger?.getAttribute?.('href'),
  ].filter(Boolean);
  const candidates = [];
  for (const action of actionCandidates) {
    try {
      const method = trigger?.getAttribute?.('formmethod')
        || form?.getAttribute?.('method')
        || form?.method
        || 'post';
      const body = form ? new ownerWindow.FormData(form) : {};
      const candidate = createSubmitRecord({
        type: 'trigger.attribute',
        action,
        method,
        body,
        enctype: form?.getAttribute?.('enctype') || form?.enctype || '',
        ownerWindow,
      });
      if (!candidate.action || isUnsafeCapturedAction(candidate.action)) {
        continue;
      }
      candidates.push({
        ...candidate,
        synthetic: true,
        source: 'trigger_attribute',
        fieldCount: Object.keys(candidate.fields || {}).length,
      });
    } catch {
      // Ignore attributes that cannot be normalized into a submit request.
    }
  }
  return candidates;
};
const isLikelyTerminalSubmitRecord = (record) => {
  if (!record || typeof record !== 'object') {
    return false;
  }
  const type = normalizeText(record.type || '').toLowerCase();
  const action = normalizeText(record.action || record.url || '').toLowerCase();
  const method = normalizeText(record.method || '').toLowerCase();
  const rawBody = normalizeText(record.rawBody || '').toLowerCase();
  const fields = record.fields && typeof record.fields === 'object' ? record.fields : {};
  const fieldCount = Object.keys(fields).length;
  const hasStructuredPayload = Boolean(
    fields._json_params
    || fields.CSRFTOKEN
    || (fields.content && typeof fields.content === 'object')
    || rawBody.includes('_json_params')
    || rawBody.includes('csrftoken'),
  );
  const isValidationLike = /check|validate|verify|canuse|preview|precheck/i.test(action)
    || /checktemplatecanuse|validate|verify|preview/i.test(rawBody)
    || isPreTerminalRequestIntent(record);
  if (isValidationLike) {
    return false;
  }
  if (isUnsafeCapturedAction(action)) {
    return false;
  }
  if (type === 'form.submit' || type === 'form.requestsubmit') {
    return true;
  }
  if (/saveorupdate/i.test(action)) {
    return false;
  }
  if (/(savedraft|submit|send|approve|apply|startworkflow|startprocess)/i.test(action)) {
    return true;
  }
  if (/(savedraft|submit|send|approve|apply|startworkflow|startprocess)/i.test(readRequestActionIntentText(record))) {
    return true;
  }
  return ['post', 'put', 'patch'].includes(method) && hasStructuredPayload && fieldCount >= 3;
};
const shouldMatchCaptureRecord = (record, pattern) => {
  if (!pattern) {
    return isLikelyTerminalSubmitRecord(record);
  }
  return pattern.test(String(record?.action || record?.url || ''))
    || pattern.test(String(record?.rawBody || ''));
};
const createStubResponsePayload = (record) => {
  const contentType = normalizeText(record?.headers?.['content-type'] || '').toLowerCase();
  if (contentType.includes('application/json') || /json|ajax/i.test(String(record?.action || ''))) {
    return {
      body: '{"success":true}',
      contentType: 'application/json',
    };
  }
  return {
    body: '',
    contentType: 'text/plain',
  };
};
const createSyntheticSubmitCandidates = (documents, trigger, options = {}) => {
  const completionKind = normalizeCompletionKind(options.completionKind);
  const triggerLabel = normalizeText(
    extractElementLabel(trigger)
    || trigger?.textContent
    || trigger?.value
    || trigger?.getAttribute?.('aria-label')
    || trigger?.getAttribute?.('title')
    || '',
  );
  const triggerCompact = normalizeComparableLabel(triggerLabel).replace(/\s+/g, '');
  const forms = [];
  const seenForms = new Set();
  const triggerForm = trigger?.closest?.('form') || trigger?.form || null;
  if (triggerForm && !seenForms.has(triggerForm)) {
    seenForms.add(triggerForm);
    forms.push(triggerForm);
  }

  for (const entry of documents) {
    const doc = entry.document;
    const visibleForms = collectLimitedMatches(doc, 'form', runtimeLimits.maxSemanticFieldNodes)
      .filter((form) => computeElementVisibility(form).visible || Boolean(trigger && form.contains(trigger)));
    for (const form of visibleForms) {
      if (seenForms.has(form)) {
        continue;
      }
      seenForms.add(form);
      forms.push(form);
    }
  }

  const candidates = [];
  for (const candidate of buildTriggerSubmitAttributeCandidates(trigger)) {
    const terminalLike = isCompletionIntentCompatible(candidate, completionKind);
    if (!terminalLike && completionKind) {
      continue;
    }
    candidates.push({
      ...candidate,
      triggerLabel,
      terminalLike,
    });
  }
  for (const form of forms) {
    const ownerWindow = form?.ownerDocument?.defaultView || window;
    const formText = normalizeText(form?.textContent || '');
    const formCompact = normalizeComparableLabel(formText).replace(/\s+/g, '');
    const buttonTextMatches = triggerCompact
      && collectLimitedMatches(form, 'button, a, input[type="submit"], input[type="button"], [role="button"], [role="link"]', runtimeLimits.maxConfirmButtonNodes)
        .some((button) => {
          const buttonText = normalizeText(
            ('value' in button && typeof button.value === 'string' ? button.value : '')
            || button.textContent
            || button.getAttribute?.('aria-label')
            || button.getAttribute?.('title')
            || '',
          );
          const buttonCompact = normalizeComparableLabel(buttonText).replace(/\s+/g, '');
          return Boolean(buttonCompact)
            && (
              buttonCompact === triggerCompact
              || buttonCompact.includes(triggerCompact)
              || triggerCompact.includes(buttonCompact)
            );
        });
    if (!buttonTextMatches && triggerForm !== form && !formCompact && !triggerCompact) {
      continue;
    }

    let candidate;
    try {
      candidate = createSubmitRecord({
        type: 'form.submit',
        action: form?.getAttribute?.('action') || form?.action || ownerWindow.location?.href || '',
        method: normalizeText(form?.getAttribute?.('method') || form?.method || 'post').toLowerCase(),
        body: new ownerWindow.FormData(form),
        enctype: normalizeText(form?.getAttribute?.('enctype') || form?.enctype || ''),
        ownerWindow,
      });
    } catch {
      continue;
    }

    const fieldCount = Object.keys(candidate.fields || {}).length;
    if (!candidate.action || isUnsafeCapturedAction(candidate.action)) {
      continue;
    }
    if (fieldCount === 0 && !buttonTextMatches && triggerForm !== form) {
      continue;
    }
    const candidateWithMetadata = {
      ...candidate,
      synthetic: true,
      source: 'form_snapshot',
      triggerLabel,
      fieldCount,
    };
    const compatibleWithCompletion = isCompletionIntentCompatible(candidateWithMetadata, completionKind);
    candidates.push({
      ...candidateWithMetadata,
      terminalLike: compatibleWithCompletion,
      completionIntentMismatch: !compatibleWithCompletion,
    });
  }

  return candidates;
};
const scoreResolvedElementCandidate = (element, expectedLabel, options = {}) => {
  if (!element) {
    return -1;
  }
  const normalizedExpectedLabel = normalizeText(expectedLabel);
  if (!normalizedExpectedLabel) {
    return -1;
  }
  const componentRoot = findSemanticFieldRoot(element) || element;
  const extractedLabel = extractElementLabel(element);
  const componentLabel = extractElementLabel(componentRoot);
  const aliases = Array.from(new Set([
    extractedLabel,
    componentLabel,
    normalizeText(componentRoot?.textContent || ''),
    normalizeText(element?.textContent || ''),
    normalizeText(element?.getAttribute?.('title') || ''),
    normalizeText(element?.getAttribute?.('aria-label') || ''),
  ].filter(Boolean)));
  if (!aliases.some((alias) => labelsRoughlyMatch(alias, normalizedExpectedLabel))) {
    return -1;
  }

  let score = 0;
  if (aliases.some((alias) => normalizeComparableLabel(alias) === normalizeComparableLabel(normalizedExpectedLabel))) {
    score += 16;
  }
  if (labelsRoughlyMatch(extractedLabel, normalizedExpectedLabel)) {
    score += 12;
  }
  if (labelsRoughlyMatch(componentLabel, normalizedExpectedLabel)) {
    score += 10;
  }
  if (options.expectAttachmentComponent && isAttachmentLikeElement(componentRoot)) {
    score += 12;
  }
  if (!options.expectAttachmentComponent && isChoiceLikeElement(componentRoot)) {
    score += 10;
  }
  if (!options.expectAttachmentComponent && isFieldContainerLikeElement(componentRoot)) {
    score += 6;
  }

  const roleHints = normalizeText([
    componentRoot?.getAttribute?.('role'),
    componentRoot?.getAttribute?.('class'),
    componentRoot?.tagName,
    element?.getAttribute?.('role'),
    element?.getAttribute?.('class'),
    element?.tagName,
  ].filter(Boolean).join(' ')).toLowerCase();
  if (/(checkbox|radio|choice|option)/i.test(roleHints)) {
    score += 8;
  }
  if (/(upload|attach|file)/i.test(roleHints)) {
    score += 8;
  }

  const textLength = normalizeText(componentRoot?.textContent || '').length;
  if (textLength > 0) {
    score += Math.max(0, 12 - Math.min(textLength, 120) / 10);
  }

  const descendantCount = countDescendantsUpTo(componentRoot, runtimeLimits.maxDescendantCountNodes);
  score -= Math.min(descendantCount, 80) / 10;
  if (componentRoot === element) {
    score += 2;
  }
  return score;
};
const pickBestResolvedElementCandidate = (documents, target, options = {}) => {
  const expectedLabel = normalizeText(target?.label || target?.text || target?.placeholder || '');
  if (!expectedLabel) {
    return null;
  }

  let bestMatch = null;
  let bestScore = -1;
  for (const entry of documents) {
    const doc = entry.document;
    const candidates = collectSemanticFieldCandidates(
      doc,
      options.expectAttachmentComponent ? 'attachment' : 'field',
    );
    for (const candidate of candidates) {
      if (!candidate) {
        continue;
      }
      if (options.allowFileInput === false && isFileInputElement(candidate)) {
        continue;
      }
      if (options.expectAttachmentComponent && !isAttachmentLikeElement(candidate)) {
        continue;
      }
      const score = scoreResolvedElementCandidate(candidate, expectedLabel, options);
      if (score <= bestScore) {
        continue;
      }
      bestScore = score;
      bestMatch = {
        element: candidate,
        document: doc,
        window: entry.window,
        score,
      };
    }
  }

  return bestMatch;
};
const scoreCapturedRequest = (record, pattern, options = {}) => {
  if (!record) {
    return -1;
  }
  let score = 0;
  const completionKind = normalizeCompletionKind(options.completionKind);
  const action = normalizeText(record.action || record.url || '').toLowerCase();
  if (isUnsafeCapturedAction(action)) {
    return -1;
  }
  if (!isCompletionIntentCompatible(record, completionKind)) {
    return -1;
  }
  const type = normalizeText(record.type || '').toLowerCase();
  const method = normalizeText(record.method || '').toLowerCase();
  const headers = normalizeHeaders(record.headers);
  const fields = record.fields && typeof record.fields === 'object' ? record.fields : {};
  const rawBody = normalizeText(record.rawBody || '');
  const fieldCount = Object.keys(fields).length;
  const hasStructuredPayload = Boolean(
    fields._json_params
    || fields.CSRFTOKEN
    || (fields.content && typeof fields.content === 'object')
    || /_json_params|csrftoken/i.test(rawBody)
  );
  if (pattern && shouldMatchCaptureRecord(record, pattern)) {
    score += 40;
  }
  if (type === 'fetch' || type === 'xhr') {
    score += 4;
  }
  if (type === 'form.submit' || type === 'form.requestsubmit') {
    score += 16;
  }
  if (/savedraft|submit|send|collaboration/i.test(action)) {
    score += 18;
  }
  if (/checktemplatecanuse|check|validate|verify/i.test(action) || isPreTerminalRequestIntent(record)) {
    score -= 28;
  }
  if (method === 'post') {
    score += 6;
  }
  if (fieldCount > 3) {
    score += 8;
  }
  if (fieldCount <= 2 && !hasStructuredPayload && (type === 'fetch' || type === 'xhr')) {
    score -= 18;
  }
  if (fields._json_params || fields.CSRFTOKEN) {
    score += 14;
  }
  if (/application\/x-www-form-urlencoded|multipart\/form-data|application\/json/i.test(String(headers['content-type'] || ''))) {
    score += 4;
  }
  if (/managerMethod=saveDraft|method=saveDraft|_json_params|CSRFTOKEN/i.test(rawBody)) {
    score += 14;
  }
  if (/managerMethod=checkTemplateCanUse|checkTemplateCanUse/i.test(rawBody) || isPreTerminalRequestIntent(record)) {
    score -= 24;
  }
  const intentText = readCompletionIntentText(record);
  const hasDraftIntent = hasDraftCompletionIntent(intentText);
  const hasSubmittedIntent = hasSubmittedCompletionIntent(intentText);
  if (completionKind === 'draft') {
    if (hasDraftIntent) {
      score += 60;
    }
    if (hasSubmittedIntent && !hasDraftIntent) {
      score -= 80;
    }
  } else if (completionKind === 'submitted') {
    if (hasSubmittedIntent) {
      score += 60;
    }
    if (hasDraftIntent && !hasSubmittedIntent) {
      score -= 80;
    }
  }
  return score;
};
const rankCapturedRequests = (records, pattern, options = {}) => {
  if (!Array.isArray(records) || records.length === 0) {
    return [];
  }
  return records
    .map((record, index) => ({
      record,
      index,
      score: scoreCapturedRequest(record, pattern, options),
      terminalLike: isLikelyTerminalSubmitRecord(record) && isCompletionIntentCompatible(record, options.completionKind),
    }))
    .filter((entry) => entry.score >= 0 && !isUnsafeCapturedAction(normalizeText(entry.record?.action || entry.record?.url || '').toLowerCase()))
    .sort((left, right) => {
      if (left.terminalLike !== right.terminalLike) {
        return left.terminalLike ? -1 : 1;
      }
      if (left.score !== right.score) {
        return right.score - left.score;
      }
      return right.index - left.index;
    });
};
const pickBestCapturedRequest = (matches, pattern, options = {}) => {
  if (!Array.isArray(matches) || matches.length === 0) {
    return null;
  }
  return rankCapturedRequests(matches, pattern, options)[0]?.record || null;
};
const pickBestTerminalCapturedRequest = (matches, pattern, options = {}) => {
  if (!Array.isArray(matches) || matches.length === 0) {
    return null;
  }
  return rankCapturedRequests(matches, pattern, options).find((entry) => entry.terminalLike)?.record || null;
};
const resolveNamedElement = (documents, target, options = {}) => {
  if (!Array.isArray(documents) || !target || typeof target !== 'object') {
    return null;
  }
  const allowFileInput = options.allowFileInput !== false;
  const expectAttachmentComponent = options.expectAttachmentComponent === true;
  for (const entry of documents) {
    const doc = entry.document;
    if (!doc) {
      continue;
    }
    if (target.selector) {
      const selectorMatch = doc.querySelector(target.selector);
      if (
        selectorMatch
        && (allowFileInput || !isFileInputElement(selectorMatch))
        && (!expectAttachmentComponent || isAttachmentLikeElement(selectorMatch))
      ) {
        return { element: selectorMatch, document: doc, window: entry.window };
      }
    }
    if (target.id) {
      const idMatch = doc.getElementById(target.id);
      if (
        idMatch
        && (allowFileInput || !isFileInputElement(idMatch))
        && (!expectAttachmentComponent || isAttachmentLikeElement(idMatch))
      ) {
        return { element: idMatch, document: doc, window: entry.window };
      }
    }
    if (target.name) {
      const nameMatch = doc.getElementsByName(target.name)?.[0] || null;
      if (
        nameMatch
        && (allowFileInput || !isFileInputElement(nameMatch))
        && (!expectAttachmentComponent || isAttachmentLikeElement(nameMatch))
      ) {
        return { element: nameMatch, document: doc, window: entry.window };
      }
    }
  }
  const expectedLabel = normalizeText(target.label || target.text || target.placeholder || '');
  if (!expectedLabel) {
    return null;
  }
  if (!expectAttachmentComponent) {
    const rangeTarget = resolveRangeFieldAlternativeTarget(documents, target);
    if (rangeTarget) {
      return rangeTarget;
    }
  }
  const scoredMatch = pickBestResolvedElementCandidate(documents, target, {
    allowFileInput,
    expectAttachmentComponent,
  });
  if (scoredMatch?.element) {
    return {
      element: scoredMatch.element,
      document: scoredMatch.document,
      window: scoredMatch.window,
    };
  }
  if (expectAttachmentComponent) {
    return null;
  }
  if (!allowFileInput) {
    return null;
  }
  const uploadCandidates = [];
  for (const entry of documents) {
    const doc = entry.document;
    const fileInputs = collectLimitedMatches(doc, 'input[type="file"]', runtimeLimits.maxUploadInputs);
    for (let index = 0; index < fileInputs.length; index += 1) {
      const input = fileInputs[index];
      const directMeta = normalizeText([
        input.getAttribute?.('name'),
        input.getAttribute?.('id'),
        input.getAttribute?.('title'),
        input.getAttribute?.('aria-label'),
        input.getAttribute?.('placeholder'),
        input.getAttribute?.('class'),
      ].filter(Boolean).join(' '));
      const nearbyText = normalizeText([
        input.closest('label')?.textContent,
        input.id ? doc.querySelector('label[for="' + input.id + '"]')?.textContent : '',
        input.parentElement?.textContent,
        input.closest('[class*="upload"], [class*="attach"], [id*="upload"], [id*="attach"]')?.textContent,
        input.previousElementSibling?.textContent,
        input.nextElementSibling?.textContent,
      ].filter(Boolean).join(' '));
      let score = 0;
      if (labelsRoughlyMatch(directMeta, expectedLabel)) {
        score += 8;
      }
      if (labelsRoughlyMatch(nearbyText, expectedLabel)) {
        score += 6;
      }
      if (fileInputs.length === 1 && score > 0) {
        score += 2;
      }
      if (score > 0) {
        uploadCandidates.push({
          element: input,
          document: doc,
          window: entry.window,
          score,
        });
      }
    }
  }
  uploadCandidates.sort((left, right) => right.score - left.score);
  if (uploadCandidates[0]) {
    return uploadCandidates[0];
  }
  const allFileInputs = documents.flatMap((entry) =>
    collectLimitedMatches(entry.document, 'input[type="file"]', runtimeLimits.maxUploadInputs).map((element) => ({
      element,
      document: entry.document,
      window: entry.window,
    })));
  if (allFileInputs.length === 1) {
    return allFileInputs[0];
  }
  return null;
};
const resolveSourceValue = (mapping) => {
  const candidates = [
    ...(Array.isArray(mapping?.sources) ? mapping.sources : []),
    mapping?.source,
    mapping?.fieldKey,
  ].filter(Boolean);
  for (const candidate of candidates) {
    const path = String(candidate);
    const explicit = path.includes('.')
      ? readPath(context, path)
      : (
        context.formData?.[path]
        ?? context.payload?.formData?.[path]
        ?? readPath(context, path)
      );
    if (explicit !== undefined && explicit !== null && normalizeValue(explicit)) {
      return explicit;
    }
  }
  return mapping?.defaultValue;
};
const splitChoiceValues = (value) => {
  const queue = Array.isArray(value) ? value : [value];
  const results = [];
  for (const entry of queue) {
    const normalizedEntry = normalizeText(entry);
    if (!normalizedEntry) {
      continue;
    }
    const parts = normalizedEntry.split(/[、,，;；\n]/).map((item) => normalizeText(item)).filter(Boolean);
    if (parts.length > 0) {
      results.push(...parts);
    } else {
      results.push(normalizedEntry);
    }
  }
  return Array.from(new Set(results));
};
const collectOptionAliases = (option) => {
  if (typeof option === 'string') {
    const normalized = normalizeText(option);
    return normalized ? [normalized] : [];
  }
  if (!option || typeof option !== 'object') {
    return [];
  }
  return Array.from(new Set([
    normalizeText(option.label),
    normalizeText(option.value),
  ].filter(Boolean)));
};
const escapeCssValue = (value) => {
  const normalized = String(value ?? '');
  if (window.CSS && typeof window.CSS.escape === 'function') {
    return window.CSS.escape(normalized);
  }
  return normalized.replace(/["\\]/g, '\\$&');
};
const dispatchFieldEvents = (target) => {
  const ownerWindow = target?.ownerDocument?.defaultView || window;
  ['input', 'change', 'blur'].forEach((eventName) => {
    target.dispatchEvent(new ownerWindow.Event(eventName, { bubbles: true }));
  });
};
const collectElementAliases = (element) => {
  if (!element) {
    return [];
  }
  const componentRoot = findSemanticFieldRoot(element) || element;
  return Array.from(new Set([
    normalizeText(element.value),
    normalizeText(element.getAttribute?.('value')),
    normalizeText(element.getAttribute?.('aria-label')),
    normalizeText(element.getAttribute?.('title')),
    normalizeText(element.nextElementSibling?.textContent),
    normalizeText(element.previousElementSibling?.textContent),
    normalizeText(componentRoot?.textContent),
    extractElementLabel(element),
  ].filter(Boolean)));
};
const resolveChoiceGroup = (target, inputType) => {
  const ownerDocument = target?.ownerDocument;
  if (!ownerDocument) {
    return target ? [target] : [];
  }
  const normalizedType = normalizeText(inputType || target?.type || target?.getAttribute?.('type')).toLowerCase();
  const normalizedName = normalizeText(target?.getAttribute?.('name') || target?.name || '');
  if (normalizedType && normalizedName) {
    try {
      const namedGroup = sliceNodeList(ownerDocument.querySelectorAll(
        'input[type="' + normalizedType + '"][name="' + escapeCssValue(normalizedName) + '"]',
      ), runtimeLimits.maxChoiceGroupSize);
      if (namedGroup.length > 0) {
        return namedGroup;
      }
    } catch {
      // ignore selector failures
    }
  }
  const container = target.closest?.('fieldset, tr, .form-row, .ant-form-item, .el-form-item, .layui-form-item, td, li, div, section');
  if (container && normalizedType) {
    const localGroup = collectLimitedMatches(container, 'input[type="' + normalizedType + '"]', runtimeLimits.maxChoiceGroupSize);
    if (localGroup.length > 0) {
      return localGroup;
    }
  }
  return target ? [target] : [];
};
const aliasesMatchChoices = (aliases, choices) => choices.some((choice) =>
  aliases.some((alias) => alias === choice));
const collectMappedOptionAliases = (optionElement, mappingOptions) => {
  const baseAliases = Array.from(new Set([
    normalizeText(optionElement?.value),
    normalizeText(optionElement?.label),
    normalizeText(optionElement?.textContent),
  ].filter(Boolean)));
  const matchedMappingOptions = (Array.isArray(mappingOptions) ? mappingOptions : [])
    .filter((option) => {
      const aliases = collectOptionAliases(option);
      return aliasesMatchChoices(baseAliases, aliases) || aliasesMatchChoices(aliases, baseAliases);
    });
  return Array.from(new Set([
    ...baseAliases,
    ...matchedMappingOptions.flatMap((option) => collectOptionAliases(option)),
  ].filter(Boolean)));
};
const resolveEditableTarget = (target) => {
  if (!target) {
    return target;
  }
  if (target.matches?.('input, textarea, select')) {
    return target;
  }
  const nestedEditable = target.querySelector?.('textarea, input:not([type="hidden"]):not([type="file"]), select');
  return nestedEditable || target;
};
const isChoiceLikeFieldType = (fieldType) => {
  const normalizedType = normalizeText(fieldType).toLowerCase();
  return normalizedType === 'checkbox'
    || normalizedType === 'radio'
    || normalizedType === 'select';
};
const findBindingContainer = (element) => {
  if (!element) {
    return null;
  }
  const semanticRoot = findSemanticFieldRoot(element) || element;
  const bindingContainer = closestMatchingAncestor(
    semanticRoot,
    (candidate) => {
      const identity = normalizeText(
        candidate?.id
        || candidate?.getAttribute?.('name')
        || candidate?.dataset?.fieldName
        || candidate?.dataset?.name
        || '',
      );
      if (!identity) {
        return false;
      }
      const tagName = normalizeText(candidate?.tagName || '').toLowerCase();
      const role = normalizeText(candidate?.getAttribute?.('role') || '').toLowerCase();
      const className = normalizeText(candidate?.getAttribute?.('class') || '').toLowerCase();
      return (
        tagName === 'input'
        || tagName === 'textarea'
        || tagName === 'select'
        || role === 'textbox'
        || role === 'combobox'
        || role === 'checkbox'
        || role === 'radio'
        || /(?:field|input|textarea|select|checkbox|radio|upload|attach|picker|choice|form-item|cap-field|field-content)/i.test(className)
      );
    },
    8,
  );
  return bindingContainer || semanticRoot;
};
const buildResolvedTargetDescriptor = (target, requestedTarget, mapping) => {
  if (!target) {
    return null;
  }
  const componentRoot = findSemanticFieldRoot(target) || target;
  const bindingContainer = findBindingContainer(componentRoot);
  const editableTarget = resolveEditableTarget(bindingContainer);
  const id = normalizeText(
    bindingContainer?.id
    || componentRoot?.id
    || editableTarget?.id
    || requestedTarget?.id,
  );
  const name = normalizeText(
    bindingContainer?.getAttribute?.('name')
    || componentRoot?.getAttribute?.('name')
    || editableTarget?.getAttribute?.('name')
    || editableTarget?.name
    || requestedTarget?.name,
  );
  const label = normalizeText(requestedTarget?.label || requestedTarget?.text || extractElementLabel(target) || extractElementLabel(componentRoot));
  const selector = normalizeText(
    requestedTarget?.selector
    || (id ? ('#' + String(id).replace(/["\\]/g, '\\$&')) : ''),
  );
  const requestFieldName = normalizeText(
    bindingContainer?.dataset?.fieldName
    || bindingContainer?.getAttribute?.('name')
    || bindingContainer?.id
    || componentRoot?.dataset?.fieldName
    || componentRoot?.getAttribute?.('name')
    || editableTarget?.getAttribute?.('name')
    || editableTarget?.name
    || (isAttachmentLikeElement(componentRoot) ? (componentRoot?.id || editableTarget?.id || '') : '')
    || requestedTarget?.requestFieldName,
  );
  const inferredType = normalizeText(
    mapping?.fieldType
    || (isAttachmentLikeElement(componentRoot) ? 'file' : '')
    || (isChoiceLikeElement(componentRoot) ? 'checkbox' : '')
    || editableTarget?.type
    || editableTarget?.tagName,
  ).toLowerCase();
  const rootClassName = normalizeText(
    componentRoot?.getAttribute?.('class')
    || bindingContainer?.getAttribute?.('class')
    || editableTarget?.getAttribute?.('class')
    || '',
  );
  const pickerType = /(member|person|people|user)/i.test(rootClassName)
    ? 'member_picker'
    : /(association|relation|lookup)/i.test(rootClassName)
      ? 'association_lookup'
      : /(tree|dialog|picker|search)/i.test(rootClassName)
        ? 'dialog_picker'
        : '';
  const componentType = pickerType
    || (isAttachmentLikeElement(componentRoot) ? 'attachment' : '')
    || (isChoiceLikeElement(componentRoot) ? 'choice' : '')
    || inferredType;
  const descriptor = {
    ...(requestedTarget && typeof requestedTarget === 'object' ? requestedTarget : {}),
    ...(label ? { label } : {}),
    ...(id ? { id } : {}),
    ...(name ? { name } : {}),
    ...(selector ? { selector } : {}),
    ...(requestFieldName ? { requestFieldName } : {}),
    ...(componentType ? { componentType } : {}),
    ...(pickerType ? { pickerType } : {}),
  };
  return {
    descriptor,
    binding: {
      key: normalizeText(mapping?.fieldKey),
      ...(label ? { label } : {}),
      ...(inferredType ? { type: inferredType } : {}),
      ...(Array.isArray(mapping?.options) && mapping.options.length > 1 ? { multiple: true } : {}),
      ...(id ? { id } : {}),
      ...(name ? { name } : {}),
      ...(selector ? { selector } : {}),
      ...(requestFieldName ? { requestFieldName } : {}),
      ...(componentType ? { componentType } : {}),
      ...(pickerType ? { pickerType } : {}),
    },
  };
};
const withResolutionTargetHints = (target, mapping) => {
  if (!target || typeof target !== 'object') {
    return target;
  }
  const semanticHints = Array.from(new Set([
    ...(Array.isArray(target.semanticHints) ? target.semanticHints : []),
    normalizeText(target.description || ''),
    normalizeText(mapping?.description || ''),
  ].filter(Boolean)));
  return semanticHints.length > 0
    ? {
        ...target,
        semanticHints,
      }
    : target;
};
const resolveExecutableMappings = (documents, mapping) => {
  const resolutionTarget = withResolutionTargetHints(mapping?.target, mapping);
  const originalMatch = resolveNamedElement(documents, resolutionTarget, { allowFileInput: false });
  const originalTarget = originalMatch?.element;
  const originalComponentRoot = findSemanticFieldRoot(originalTarget) || originalTarget;
  const originalEditableTarget = resolveEditableTarget(originalComponentRoot);
  const originalTagName = normalizeText(originalEditableTarget?.tagName || originalTarget?.tagName).toLowerCase();
  const options = Array.isArray(mapping?.options) ? mapping.options : [];
  const shouldExpandChoices = isChoiceLikeFieldType(mapping?.fieldType)
    && options.length > 1
    && originalTagName !== 'select';
  if (!shouldExpandChoices) {
    return [{
      mapping,
      targetMatch: originalMatch,
    }];
  }
  const expanded = options.map((option) => {
    const aliases = collectOptionAliases(option);
    const optionLabel = aliases[0] || normalizeText(resolutionTarget?.label);
    const optionTarget = {
      ...(resolutionTarget && typeof resolutionTarget === 'object' ? resolutionTarget : {}),
      ...(optionLabel ? { label: optionLabel } : {}),
    };
    const optionMatch = resolveNamedElement(documents, optionTarget, { allowFileInput: false });
    if (!optionMatch?.element) {
      return null;
    }
    return {
      mapping: {
        ...mapping,
        fieldType: 'checkbox',
        target: optionTarget,
        options: [option],
      },
      targetMatch: optionMatch,
    };
  }).filter(Boolean);
  return expanded.length > 0
    ? expanded
    : [{
        mapping,
        targetMatch: originalMatch,
      }];
};
const collectChoiceClickTargets = (choiceRoot) => {
  if (!choiceRoot) {
    return [];
  }
  const selectors = [
    '[role="checkbox"]',
    '[role="radio"]',
    'input[type="checkbox"]',
    'input[type="radio"]',
    'label',
    'button',
    '[class*="icon"]',
    '[class*="check"]',
    '[class*="radio"]',
    '[class*="option"]',
    '[class*="choice"]',
    '.field-content',
    '.field-content-wrapper',
  ];
  const results = [];
  const seen = new Set();
  selectors.forEach((selector) => {
    if (results.length >= runtimeLimits.maxChoiceClickTargets) {
      return;
    }
    const matched = choiceRoot.querySelector?.(selector);
    if (!matched || seen.has(matched)) {
      return;
    }
    results.push(matched);
    seen.add(matched);
  });
  const titleNode = findSemanticTitleNode(choiceRoot);
  [titleNode, choiceRoot].filter(Boolean).forEach((item) => {
    if (results.length >= runtimeLimits.maxChoiceClickTargets) {
      return;
    }
    if (seen.has(item)) {
      return;
    }
    results.push(item);
    seen.add(item);
  });
  return results;
};
const readChoiceCheckedState = (choiceRoot) => {
  if (!choiceRoot) {
    return false;
  }
  const checkboxRoot = choiceRoot;
  const nativeInput = checkboxRoot?.matches?.('input[type="checkbox"], input[type="radio"]')
    ? checkboxRoot
    : checkboxRoot?.querySelector?.('input[type="checkbox"], input[type="radio"]');
  if (nativeInput && typeof nativeInput.checked === 'boolean') {
    return Boolean(nativeInput.checked);
  }
  const ariaChecked = normalizeText(
    checkboxRoot?.getAttribute?.('aria-checked')
    || nativeInput?.getAttribute?.('aria-checked'),
  ).toLowerCase();
  if (ariaChecked === 'true') {
    return true;
  }
  if (ariaChecked === 'false') {
    return false;
  }
  const iconCandidates = [
    checkboxRoot,
    ...collectLimitedMatches(checkboxRoot, '[class*="icon"], [class*="check"], [class*="radio"], [class*="choice"]', runtimeLimits.maxChoiceClickTargets),
  ].filter(Boolean);
  for (const iconCandidate of iconCandidates) {
    const iconClass = normalizeText(iconCandidate?.getAttribute?.('class')).toLowerCase();
    if (!iconClass) {
      continue;
    }
    if (checkedKeywords.includes(iconClass) || /(xuanzhong|checked|selected|active|on)\b/i.test(iconClass)) {
      return true;
    }
    if (uncheckedKeywords.includes(iconClass) || /(moren|unchecked|unselected|inactive|off|default)\b/i.test(iconClass)) {
      return false;
    }
  }
  const checkboxClass = normalizeText([
    checkboxRoot?.getAttribute?.('class'),
    checkboxRoot?.getAttribute?.('data-state'),
    checkboxRoot?.getAttribute?.('aria-pressed'),
  ].filter(Boolean).join(' ')).toLowerCase();
  if (checkedKeywords.includes(checkboxClass) || /(checked|selected|active|on)\b/i.test(checkboxClass)) {
    return true;
  }
  if (uncheckedKeywords.includes(checkboxClass) || /(unchecked|unselected|inactive|off|default)\b/i.test(checkboxClass)) {
    return false;
  }
  return false;
};
const triggerChoiceClick = (target) => {
  if (!target) {
    return;
  }
  const ownerWindow = target?.ownerDocument?.defaultView || window;
  if ('focus' in target && typeof target.focus === 'function') {
    target.focus();
  }
  if (typeof target.click === 'function') {
    target.click();
    return;
  }
  target.dispatchEvent(new ownerWindow.MouseEvent('click', { bubbles: true, cancelable: true }));
};
const normalizePickerText = (value) => normalizeComparableLabel(value).replace(/\s+/g, '');
const collectPickerCandidates = (documents, hint) => {
  const expected = normalizeText(hint?.label || hint?.text || hint?.selector || '');
  const pickerType = normalizeText(hint?.pickerType || hint?.componentType || '');
  const componentType = normalizeText(hint?.componentType || hint?.pickerType || '');
  const expectedCompact = normalizePickerText(expected);
  const candidates = [];
  for (const entry of documents) {
    const doc = entry.document;
    const nodes = collectLimitedMatches(doc, [
      'input',
      'textarea',
      'select',
      'button',
      'a',
      '[role="button"]',
      '[role="combobox"]',
      '[role="treeitem"]',
      '[role="option"]',
      '[role="menuitem"]',
      '[role="dialog"]',
      '[class*="picker"]',
      '[class*="dialog"]',
      '[class*="lookup"]',
      '[class*="select"]',
      '[class*="tree"]',
      '[class*="member"]',
      '[class*="person"]',
      '[class*="associate"]',
      '[class*="search"]',
      '[class*="choose"]',
    ].join(', '), runtimeLimits.maxPickerCandidateNodes);
    for (const node of nodes) {
      const componentRoot = findSemanticFieldRoot(node) || node;
      const label = extractElementLabel(node) || extractElementLabel(componentRoot);
      const text = normalizeText([
        label,
        componentRoot?.textContent,
        node?.textContent,
        node?.getAttribute?.('aria-label'),
        node?.getAttribute?.('title'),
      ].filter(Boolean).join(' '));
      const compact = normalizePickerText(text);
      let score = 0;
      if (expectedCompact && (compact.includes(expectedCompact) || expectedCompact.includes(compact))) {
        score += 18;
      }
      if (expectedCompact && labelsRoughlyMatch(label, expected)) {
        score += 12;
      }
      if (/(dialog|popup|modal|drawer)/i.test(text)) {
        score += 8;
      }
      if (/(member|person|user)/i.test(text) || /(member_picker|person_picker)/i.test(pickerType)) {
        score += 8;
      }
      if (/(association|relation|lookup)/i.test(text) || /(association_lookup)/i.test(componentType)) {
        score += 8;
      }
      if (/(tree|search|choose)/i.test(text) || /(tree_picker|search_picker)/i.test(pickerType)) {
        score += 6;
      }
      if (score > 0) {
        candidates.push({
          element: node,
          document: doc,
          window: entry.window,
          score,
        });
      }
    }
  }
  candidates.sort((left, right) => right.score - left.score);
  return candidates;
};
const findConfirmButton = (documents, labels) => {
  const labelPatterns = Array.isArray(labels) && labels.length > 0
    ? labels
    : ['确定', '确认', '完成', '保存', '选择', '提交', 'OK', 'Ok'];
  for (const entry of documents) {
    const doc = entry.document;
    const nodes = collectLimitedMatches(doc, 'button, a, input[type="button"], input[type="submit"], [role="button"]', runtimeLimits.maxConfirmButtonNodes);
    for (const node of nodes) {
      const text = normalizeText([
        node.value,
        node.textContent,
        node.getAttribute?.('aria-label'),
        node.getAttribute?.('title'),
      ].filter(Boolean).join(' '));
      if (labelPatterns.some((label) => labelsRoughlyMatch(text, label))) {
        return { element: node, document: doc, window: entry.window };
      }
    }
  }
  return null;
};
const readResolvedValueAfterPicker = (target, mapping, resolvedValue) => {
  const componentRoot = findSemanticFieldRoot(target) || target;
  const editableTarget = resolveEditableTarget(target);
  const value = normalizeValue(resolvedValue);
  const nativeValue = normalizeText(editableTarget?.value || editableTarget?.getAttribute?.('value') || '');
  const rootText = normalizeText(componentRoot?.textContent || '');
  const label = normalizeText(mapping?.target?.label || mapping?.target?.text || '');
  const aliases = [
    nativeValue,
    rootText,
    label,
    normalizeText(componentRoot?.getAttribute?.('aria-label')),
    normalizeText(componentRoot?.getAttribute?.('title')),
  ].filter(Boolean);
  return Boolean(value) && aliases.some((alias) => aliasesMatchChoices([normalizeText(alias)], splitChoiceValues(value)))
    ? value
    : nativeValue || rootText || value;
};
const fillMappedField = async (target, resolvedValue, mapping) => {
  if (!target) {
    return false;
  }
  const componentRoot = findSemanticFieldRoot(target) || target;
  const editableTarget = resolveEditableTarget(target);
  const tagName = normalizeText(editableTarget?.tagName || target.tagName).toLowerCase();
  const inputType = normalizeText(
    editableTarget?.type
    || editableTarget?.getAttribute?.('type')
    || target.type
    || target.getAttribute?.('type')
    || mapping?.fieldType,
  ).toLowerCase();
  if ('focus' in editableTarget && typeof editableTarget.focus === 'function') {
    editableTarget.focus();
  }
  if (tagName === 'select') {
    const choices = splitChoiceValues(resolvedValue);
    const optionElements = sliceNodeList(editableTarget.options || [], runtimeLimits.maxSelectOptions);
    let matchedCount = 0;
    if (editableTarget.multiple) {
      optionElements.forEach((optionElement) => {
        const shouldSelect = choices.length > 0
          && aliasesMatchChoices(collectMappedOptionAliases(optionElement, mapping?.options), choices);
        optionElement.selected = shouldSelect;
        if (shouldSelect) {
          matchedCount += 1;
        }
      });
    } else {
      const matchedOption = optionElements.find((optionElement) =>
        choices.length > 0
          && aliasesMatchChoices(collectMappedOptionAliases(optionElement, mapping?.options), choices));
      if (matchedOption) {
        editableTarget.value = matchedOption.value;
        matchedCount = 1;
      } else {
        editableTarget.value = normalizeValue(resolvedValue);
        matchedCount = normalizeText(editableTarget.value) ? 1 : 0;
      }
    }
    dispatchFieldEvents(editableTarget);
    return matchedCount > 0;
  }
  if (
    inputType === 'checkbox'
    || inputType === 'radio'
    || mapping?.fieldType === 'checkbox'
    || mapping?.fieldType === 'radio'
    || (
      isChoiceLikeElement(componentRoot)
      && (
        isChoiceLikeFieldType(mapping?.fieldType)
        || (Array.isArray(mapping?.options) && mapping.options.length > 0)
      )
    )
  ) {
    const normalizedType = inputType === 'radio' || mapping?.fieldType === 'radio' ? 'radio' : 'checkbox';
    const choiceRoot = isChoiceLikeElement(componentRoot) ? componentRoot : null;
    if (choiceRoot) {
      const choices = splitChoiceValues(resolvedValue);
      const aliases = Array.from(new Set([
        ...collectElementAliases(choiceRoot),
        ...(Array.isArray(mapping?.options) ? mapping.options.flatMap((option) => collectOptionAliases(option)) : []),
      ]));
      const shouldCheck = choices.length === 0
        ? Boolean(resolvedValue)
        : aliasesMatchChoices(aliases, choices);
      if (readChoiceCheckedState(choiceRoot) === shouldCheck) {
        dispatchFieldEvents(choiceRoot);
        return shouldCheck;
      }
      const clickTargets = collectChoiceClickTargets(choiceRoot);
      for (const clickTarget of clickTargets) {
        triggerChoiceClick(clickTarget);
        dispatchFieldEvents(clickTarget || choiceRoot);
        dispatchFieldEvents(choiceRoot);
        await wait(50);
        if (readChoiceCheckedState(choiceRoot) === shouldCheck) {
          return shouldCheck;
        }
      }
      return false;
    }
    const group = resolveChoiceGroup(target, normalizedType);
    const choices = splitChoiceValues(resolvedValue);
    let matchedCount = 0;
    group.forEach((element) => {
      const aliases = Array.from(new Set([
        ...collectElementAliases(element),
        ...(Array.isArray(mapping?.options) ? mapping.options.flatMap((option) => collectOptionAliases(option)) : []),
      ]));
      const shouldCheck = choices.length === 0
        ? Boolean(resolvedValue)
        : aliasesMatchChoices(aliases, choices);
      const nextChecked = normalizedType === 'radio'
        ? shouldCheck && matchedCount === 0
        : shouldCheck;
      element.checked = nextChecked;
      if (nextChecked) {
        matchedCount += 1;
      }
      dispatchFieldEvents(element);
    });
    return matchedCount > 0;
  }
  if (mapping?.fieldType === 'file' && isAttachmentLikeElement(componentRoot)) {
    dispatchFieldEvents(componentRoot);
    return true;
  }
  if (
    mapping?.fieldType === 'picker'
    || String(mapping?.target?.componentType || '').toLowerCase().includes('picker')
    || String(mapping?.target?.pickerType || '').toLowerCase().includes('picker')
    || String(mapping?.target?.pickerType || '').toLowerCase().includes('lookup')
  ) {
    const pickerCandidates = collectPickerCandidates(
      getAccessibleDocuments().length > 0 ? getAccessibleDocuments() : [{ window, document }],
      mapping?.target || mapping,
    );
    const pickerTarget = pickerCandidates[0]?.element || componentRoot;
    if (pickerTarget) {
      triggerChoiceClick(pickerTarget);
      dispatchFieldEvents(pickerTarget);
      await wait(120);
	      const pickerScopeDocuments = getAccessibleDocuments().length > 0 ? getAccessibleDocuments() : [{ window, document }];
	      const candidateNodes = [
	        ...pickerCandidates,
	        ...pickerScopeDocuments.flatMap((entry) => collectLimitedMatches(entry.document, '[role="option"], [role="treeitem"], li, tr, .option, .tree-node, .selected-item, .result-item, .search-result, .dialog-item', runtimeLimits.maxPickerOptionNodes)),
	      ].slice(0, runtimeLimits.maxPickerCandidateNodes + runtimeLimits.maxPickerOptionNodes);
      const expected = splitChoiceValues(resolvedValue);
      let selectedNode = null;
      for (const candidate of candidateNodes) {
        const text = normalizeText(candidate?.textContent || candidate?.getAttribute?.('aria-label') || candidate?.getAttribute?.('title') || '');
        const labels = Array.from(new Set([
          text,
          extractElementLabel(candidate),
          normalizeText(candidate?.getAttribute?.('data-label')),
        ].filter(Boolean)));
        if (expected.length === 0 || labels.some((label) => aliasesMatchChoices(labels, expected))) {
          selectedNode = candidate;
          break;
        }
      }
      if (selectedNode) {
        triggerChoiceClick(selectedNode);
        dispatchFieldEvents(selectedNode);
        await wait(120);
      }
      const confirmButton = findConfirmButton(getAccessibleDocuments().length > 0 ? getAccessibleDocuments() : [{ window, document }], [
        mapping?.target?.confirmLabel,
        mapping?.target?.okLabel,
      ].filter(Boolean));
      if (confirmButton?.element) {
        triggerChoiceClick(confirmButton.element);
        dispatchFieldEvents(confirmButton.element);
        await wait(120);
      }
      const readBack = readResolvedValueAfterPicker(pickerTarget, mapping, resolvedValue);
      if (readBack) {
        if ('value' in editableTarget) {
          editableTarget.value = normalizeValue(readBack);
        } else {
          editableTarget.textContent = normalizeValue(readBack);
        }
        dispatchFieldEvents(editableTarget);
        upsertPickerInteraction({
          fieldKey: normalizeText(mapping?.fieldKey || ''),
          targetLabel: normalizeText(mapping?.target?.label || mapping?.target?.text || extractElementLabel(pickerTarget)),
          targetSelector: normalizeText(mapping?.target?.selector || pickerTarget?.getAttribute?.('id') || ''),
          pickerType: normalizeText(mapping?.target?.pickerType || mapping?.target?.componentType || ''),
          selected: Boolean(selectedNode),
          applied: true,
          confirmed: Boolean(confirmButton?.element),
          resolvedValue: normalizeValue(readBack),
        });
        return true;
      }
      upsertPickerInteraction({
        fieldKey: normalizeText(mapping?.fieldKey || ''),
        targetLabel: normalizeText(mapping?.target?.label || mapping?.target?.text || extractElementLabel(pickerTarget)),
        targetSelector: normalizeText(mapping?.target?.selector || pickerTarget?.getAttribute?.('id') || ''),
        pickerType: normalizeText(mapping?.target?.pickerType || mapping?.target?.componentType || ''),
        selected: Boolean(selectedNode),
        applied: Boolean(selectedNode || confirmButton?.element),
        confirmed: Boolean(confirmButton?.element),
        resolvedValue: normalizeValue(resolvedValue),
      });
      return Boolean(selectedNode || confirmButton?.element);
    }
  }
  const nextValue = normalizeValue(resolvedValue);
  if ('value' in editableTarget) {
    editableTarget.value = nextValue;
  } else {
    editableTarget.textContent = nextValue;
  }
  dispatchFieldEvents(editableTarget);
  return Boolean(nextValue);
};
const sanitizeFeedbackFieldLabel = (value) => normalizeText(value)
  .replace(/^(?:系统提示|提示|错误|警告|校验失败|表单校验)[:：\s]*/iu, '')
  .replace(/(?:确定|确认|关闭|知道了|ok)$/iu, '')
  .replace(/^[“"'‘’]+|[”"'‘’]+$/gu, '')
  .replace(/[：:，,。；;\s]+$/gu, '')
  .trim();
const inferFeedbackRepairHints = (signals) => {
  const hints = [];
  const seen = new Set();
  const addHint = (label, fieldType, reason) => {
    const normalizedLabel = sanitizeFeedbackFieldLabel(label);
    if (!normalizedLabel || normalizedLabel.length > 60) {
      return;
    }
    const key = normalizeComparableLabel(normalizedLabel) + '|' + fieldType;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    hints.push({
      label: normalizedLabel,
      fieldType,
      reason: normalizeText(reason || ''),
    });
  };

  for (const signal of Array.isArray(signals) ? signals : []) {
    const message = normalizeText(signal?.message || signal?.signal || signal?.text || '');
    if (!message || signal?.blocking === false) {
      continue;
    }
    const datetimeMatch = message.match(/(.{1,80}?)(?:为|是)?(?:日期时间|时间日期|datetime|date\s*time)(?:类型)?[^，。；;]*?(?:格式|类型|不正确|错误|无效|invalid)/iu);
    if (datetimeMatch?.[1]) {
      addHint(datetimeMatch[1], 'datetime', message);
      continue;
    }
    const dateMatch = message.match(/(.{1,80}?)(?:为|是)?(?:日期|date)(?:类型)?[^，。；;]*?(?:格式|类型|不正确|错误|无效|invalid)/iu);
    if (dateMatch?.[1]) {
      addHint(dateMatch[1], 'date', message);
      continue;
    }
    const requiredMatch = message.match(/(?:请(?:填写|输入|录入)|请输入|请填写)(.{1,60}?)(?:[，。；;]|$)/iu)
      || message.match(/(.{1,60}?)(?:不能为空|不得为空|必填|为必填项|是必填项)/iu);
    if (requiredMatch?.[1]) {
      addHint(requiredMatch[1], 'text', message);
    }
  }
  return hints;
};
const inferTemporalKindFromTarget = (target, fallbackType) => {
  const blob = normalizeText([
    fallbackType,
    target?.getAttribute?.('validate'),
    target?.getAttribute?.('formatType'),
    target?.getAttribute?.('format-type'),
    target?.getAttribute?.('pattern'),
    target?.getAttribute?.('dateFormat'),
    target?.getAttribute?.('date-format'),
    target?.getAttribute?.('data-format'),
    target?.getAttribute?.('data-date-format'),
    target?.getAttribute?.('comp'),
    target?.getAttribute?.('comptype'),
    target?.getAttribute?.('format'),
    target?.getAttribute?.('placeholder'),
    target?.getAttribute?.('class'),
    target?.type,
  ].filter(Boolean).join(' ')).toLowerCase();
  if (/datetime|date\s*time|日期时间|showstime\s*:\s*true|%h|hh|小时|时分|minute/i.test(blob)) {
    return 'datetime';
  }
  if (/date|calendar|日期/i.test(blob)) {
    return 'date';
  }
  return fallbackType === 'datetime' || fallbackType === 'date' ? fallbackType : 'text';
};
const readTemporalFormatHint = (target) => normalizeText([
  target?.getAttribute?.('format'),
  target?.getAttribute?.('formatType'),
  target?.getAttribute?.('format-type'),
  target?.getAttribute?.('pattern'),
  target?.getAttribute?.('dateFormat'),
  target?.getAttribute?.('date-format'),
  target?.getAttribute?.('data-format'),
  target?.getAttribute?.('data-date-format'),
  target?.getAttribute?.('placeholder'),
  target?.getAttribute?.('validate'),
].filter(Boolean).join(' '));
const formatTemporalRepairValue = (kind, target) => {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  const year = String(now.getFullYear());
  const month = pad(now.getMonth() + 1);
  const day = pad(now.getDate());
  const hour = pad(now.getHours());
  const minute = pad(now.getMinutes());
  const second = pad(now.getSeconds());
  const formatHint = readTemporalFormatHint(target);
  const lowerFormatHint = formatHint.toLowerCase();
  const datePart = [
    year,
    month,
    day,
  ].join('-');
  if (kind === 'datetime') {
    if (/yyyy\/mm\/dd/i.test(formatHint)) {
      return year + '/' + month + '/' + day + ' ' + hour + ':' + minute + (/ss|秒/i.test(lowerFormatHint) ? ':' + second : '');
    }
    if (/yyyy年mm月dd日/i.test(formatHint)) {
      return year + '年' + month + '月' + day + '日 ' + hour + ':' + minute + (/ss|秒/i.test(lowerFormatHint) ? ':' + second : '');
    }
    if (/t\d{2}:?\d{2}|datetime-local/i.test(lowerFormatHint) || target?.type === 'datetime-local') {
      return datePart + 'T' + hour + ':' + minute;
    }
    return datePart + ' ' + hour + ':' + minute + (/ss|秒/i.test(lowerFormatHint) ? ':' + second : '');
  }
  if (/yyyy\/mm\/dd/i.test(formatHint)) {
    return year + '/' + month + '/' + day;
  }
  if (/yyyy年mm月dd日/i.test(formatHint)) {
    return year + '年' + month + '月' + day + '日';
  }
  return datePart;
};
const resolveFeedbackRepairValue = (hint, target) => {
  const kind = inferTemporalKindFromTarget(target, hint?.fieldType);
  if (kind === 'datetime' || kind === 'date') {
    return formatTemporalRepairValue(kind, target);
  }
  const existing = readElementCurrentValue(target);
  if (normalizeText(existing)) {
    return existing;
  }
  return '自动校验补充值';
};
const dismissFeedbackDialogs = async (documents) => {
  const labels = ['确定', '确认', '关闭', '知道了', 'OK', 'Ok', 'ok'];
  let clicked = 0;
  for (const entry of documents) {
    const doc = entry?.document;
    if (!doc || clicked >= 3) {
      continue;
    }
    const nodes = collectLimitedMatches(
      doc,
      'button, a, input[type="button"], input[type="submit"], [role="button"], span, div',
      runtimeLimits.maxConfirmButtonNodes,
    );
    for (const node of nodes) {
      if (clicked >= 3) {
        break;
      }
      if (!computeElementVisibility(node).visible) {
        continue;
      }
      const text = normalizeText(
        ('value' in node && typeof node.value === 'string' ? node.value : '')
        || node.textContent
        || node.getAttribute?.('aria-label')
        || node.getAttribute?.('title')
        || '',
      );
      if (!labels.some((label) => normalizeComparableLabel(text) === normalizeComparableLabel(label))) {
        continue;
      }
      triggerChoiceClick(node);
      dispatchFieldEvents(node);
      clicked += 1;
      await wait(80);
    }
  }
  return clicked;
};
const applyFeedbackDrivenRepairs = async (signals) => {
  const hints = inferFeedbackRepairHints(signals);
  if (hints.length === 0) {
    return {
      attemptedCount: 0,
      appliedCount: 0,
      dismissedDialogCount: 0,
      hints: [],
    };
  }
  const documents = frameDocuments.length > 0 ? frameDocuments : rootDocuments;
  const dismissedDialogCount = await dismissFeedbackDialogs(getAccessibleDocuments());
  const applied = [];
  for (const hint of hints.slice(0, 5)) {
    const targetMatch = resolveFeedbackRepairTarget(documents, hint);
    const target = targetMatch?.element;
    if (!target) {
      applied.push({
        label: hint.label,
        fieldType: hint.fieldType,
        applied: false,
        reason: 'target_not_found',
      });
      continue;
    }
    const resolvedType = inferTemporalKindFromTarget(target, hint.fieldType);
    const resolvedValue = resolveFeedbackRepairValue({ ...hint, fieldType: resolvedType }, target);
    const mapping = {
      fieldKey: hint.label,
      fieldType: resolvedType,
      target: { label: hint.label },
      sources: [hint.label],
      defaultValue: resolvedValue,
    };
    const resolvedTarget = buildResolvedTargetDescriptor(target, mapping.target, mapping);
    if (resolvedTarget?.descriptor) {
      resolvedFieldMappings.push({
        ...mapping,
        target: resolvedTarget.descriptor,
      });
    }
    if (resolvedTarget?.binding) {
      upsertResolvedFieldBinding(resolvedTarget.binding);
    }
    const filled = await fillMappedField(target, resolvedValue, mapping);
    const targetKey = resolvedTarget?.descriptor?.id
      || resolvedTarget?.descriptor?.name
      || resolvedTarget?.descriptor?.label
      || resolvedTarget?.descriptor?.selector
      || hint.label;
    filledFields[targetKey] = filled;
    filledFields[hint.label] = filled;
    applied.push({
      label: hint.label,
      fieldType: resolvedType,
      value: resolvedValue,
      applied: filled,
      source: targetMatch?.source || undefined,
      targetSelector: resolvedTarget?.descriptor?.selector || undefined,
      requestFieldName: resolvedTarget?.descriptor?.requestFieldName || undefined,
    });
  }
  return {
    attemptedCount: hints.length,
    appliedCount: applied.filter((item) => item.applied).length,
    dismissedDialogCount,
    hints: applied,
  };
};
const resolveTriggerElement = (trigger, rootDocuments, frameDocuments) => {
  const completionKind = normalizeCompletionKind(trigger?.completionKind);
  const candidates = trigger?.scope === 'root'
    ? rootDocuments
    : trigger?.scope === 'frame'
      ? frameDocuments
      : [...frameDocuments, ...rootDocuments].filter(Boolean);
  const readTriggerCandidateText = (element) => normalizeText(
    extractElementLabel(element)
    || ('value' in element && typeof element.value === 'string' ? element.value : '')
    || element.textContent
    || element.getAttribute?.('aria-label')
    || element.getAttribute?.('title')
    || '',
  );
  const readTriggerCandidateIntentText = (element) => {
    if (!element) {
      return '';
    }
    const attributeValues = [];
    try {
      const attributes = Array.from(element.attributes || []).slice(0, 24);
      for (const attribute of attributes) {
        const name = normalizeText(attribute?.name || '').toLowerCase();
        const value = normalizeText(attribute?.value || '');
        if (!value) {
          continue;
        }
        if (
          name === 'id'
          || name === 'name'
          || name === 'class'
          || name === 'type'
          || name === 'role'
          || name === 'title'
          || name === 'aria-label'
          || name === 'href'
          || name === 'onclick'
          || name.startsWith('data-')
        ) {
          attributeValues.push(value);
        }
      }
    } catch {
      // ignore attribute enumeration issues
    }
    return normalizeText([
      readTriggerCandidateText(element),
      element.getAttribute?.('id'),
      element.getAttribute?.('name'),
      element.getAttribute?.('class'),
      element.getAttribute?.('type'),
      element.getAttribute?.('role'),
      element.getAttribute?.('title'),
      element.getAttribute?.('aria-label'),
      element.getAttribute?.('href'),
      element.getAttribute?.('onclick'),
      ...attributeValues,
    ].filter(Boolean).join('\n'));
  };
  const isTriggerCandidateCompletionCompatible = (element, expectedCompletionKind) => {
    const normalizedCompletionKind = normalizeCompletionKind(expectedCompletionKind);
    if (!normalizedCompletionKind) {
      return true;
    }
    const intentText = readTriggerCandidateIntentText(element);
    const hasDraftIntent = hasDraftCompletionIntent(intentText);
    const hasSubmittedIntent = hasSubmittedCompletionIntent(intentText);
    if (normalizedCompletionKind === 'draft' && hasSubmittedIntent && !hasDraftIntent) {
      return false;
    }
    if (normalizedCompletionKind === 'submitted' && hasDraftIntent && !hasSubmittedIntent) {
      return false;
    }
    return true;
  };
  const scoreTriggerElementCandidate = (element, expectedText, options = {}) => {
    if (!element) {
      return -1;
    }
    const visibility = computeElementVisibility(element);
    if (!visibility.visible) {
      return -1;
    }
    const normalizedExpectedText = normalizeText(expectedText);
    const expectedCompact = normalizeComparableLabel(normalizedExpectedText).replace(/\s+/g, '');
    const candidateText = readTriggerCandidateText(element);
    const candidateCompact = normalizeComparableLabel(candidateText).replace(/\s+/g, '');
    const ownText = normalizeText(
      ('value' in element && typeof element.value === 'string' ? element.value : '')
      || element.getAttribute?.('aria-label')
      || element.getAttribute?.('title')
      || '',
    ) || normalizeText(Array.from(element.childNodes || [])
      .filter((node) => node?.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent || '')
      .join(' '));
    const ownCompact = normalizeComparableLabel(ownText).replace(/\s+/g, '');
    const exact = options.exact !== false;
    if (!isTriggerCandidateCompletionCompatible(element, options.completionKind)) {
      return -1;
    }

    let score = 0;
    const tagName = normalizeText(element.tagName || '').toLowerCase();
    const inputType = normalizeText(element.getAttribute?.('type') || element.type || '').toLowerCase();
    const role = normalizeText(element.getAttribute?.('role') || '').toLowerCase();
    const hasExplicitClickHandler = Boolean(element.getAttribute?.('onclick')) || typeof element.onclick === 'function';
    const tabIndex = Number(element.getAttribute?.('tabindex') || element.tabIndex || -1);
    const isInteractiveTrigger = tagName === 'button'
      || tagName === 'input'
      || tagName === 'a'
      || role === 'button'
      || role === 'link'
      || hasExplicitClickHandler
      || tabIndex >= 0;
    const descendantTriggerControls = !isInteractiveTrigger
      ? collectLimitedMatches(
          element,
          'button, a, input, [role="button"], [role="link"]',
          12,
        ).filter((node) => node !== element && computeElementVisibility(node).visible).length
      : 0;
    if (options.completionKind && !normalizedExpectedText && !isInteractiveTrigger && descendantTriggerControls > 0) {
      return -1;
    }
    if (tagName === 'button') {
      score += 24;
    } else if (tagName === 'input') {
      score += 20;
    } else if (tagName === 'a') {
      score += 18;
    } else if (tagName === 'label') {
      score += 8;
    }
    if (role === 'button' || role === 'link') {
      score += 14;
    }
    if (hasExplicitClickHandler || tabIndex >= 0) {
      score += 10;
    }
    if (inputType === 'submit' || inputType === 'button') {
      score += 14;
    }
    if (!visibility.disabled) {
      score += 6;
    }
    if (!visibility.readonly) {
      score += 2;
    }

    if (expectedCompact) {
      const ownExactMatch = ownText === normalizedExpectedText || ownCompact === expectedCompact;
      const exactMatch = ownExactMatch || candidateText === normalizedExpectedText || candidateCompact === expectedCompact;
      const looseMatch = Boolean(
        candidateCompact
        && (
          candidateCompact.includes(expectedCompact)
          || expectedCompact.includes(candidateCompact)
        ),
      );
      if (exactMatch) {
        score += 140;
      } else if (!exact && looseMatch) {
        score += 64;
      } else if (!options.completionKind) {
        return -1;
      }
      if (descendantTriggerControls > 0 && !ownExactMatch) {
        score -= 180;
      }
    }

    const intentText = readTriggerCandidateIntentText(element);
    if (options.completionKind === 'draft' && hasDraftCompletionIntent(intentText)) {
      score += 120;
    }
    if (options.completionKind === 'submitted' && hasSubmittedCompletionIntent(intentText)) {
      score += 120;
    }
    if (!candidateText && !intentText) {
      return -1;
    }
    return score;
  };
  let bestMatch = null;
  const consider = (element, entry, source) => {
    const baseScore = scoreTriggerElementCandidate(
      element,
      normalizeText(trigger?.text),
      {
        exact: trigger?.exact !== false,
        completionKind,
      },
    );
    if (baseScore < 0) {
      return;
    }
    const rootDocumentTriggerScoreBoost = !trigger?.scope && rootDocuments.includes(entry) ? 18 : 0;
    const score = baseScore + rootDocumentTriggerScoreBoost;
    if (!bestMatch || score > bestMatch.score) {
      bestMatch = {
        score,
        source,
        element,
        document: entry.document,
        window: entry.window,
      };
    }
  };
  for (const entry of candidates) {
    const scope = entry?.document;
    if (!scope) {
      continue;
    }
    if (trigger?.selector) {
      const selectorMatch = scope.querySelector(trigger.selector);
      if (selectorMatch) {
        consider(selectorMatch, entry, 'selector');
      }
    }
  }
  const expectedText = normalizeText(trigger?.text);
  for (const entry of candidates) {
    const scope = entry?.document;
    if (!scope) {
      continue;
    }
    const nodes = collectLimitedMatches(
      scope,
      'button, a, input, [role="button"], [role="link"], label, span, div',
      runtimeLimits.maxConfirmButtonNodes,
    );
    for (const element of nodes) {
      consider(element, entry, 'semantic');
    }
  }
  return bestMatch ? {
    element: bestMatch.element,
    document: bestMatch.document,
    window: bestMatch.window,
  } : null;
};
const ensureCaptureStore = (windows, actionPattern) => {
  const pattern = actionPattern ? new RegExp(String(actionPattern), 'i') : null;
  const captureTriggerPolicy = normalizeText(options.capture?.triggerPolicy || 'click_first').toLowerCase();
  const shouldPassThroughNonTerminalByDefault = captureTriggerPolicy === 'click_first'
    || captureTriggerPolicy === 'always_click';
  const stubNonTerminalNetwork = options.capture?.stubNonTerminalNetwork !== undefined
    ? options.capture.stubNonTerminalNetwork !== false
    : (
        options.capture?.allowRealNonTerminalNetwork !== true
        && !shouldPassThroughNonTerminalByDefault
      );
  const store = window.__uniflowSubmitCaptureStore || {
    events: [],
    matches: [],
    dialogs: [],
  };
  if (!Array.isArray(store.dialogs)) {
    store.dialogs = [];
  }
  const attachActiveTriggerContext = (record) => {
    const activeTrigger = store.activeTriggerContext && typeof store.activeTriggerContext === 'object'
      ? store.activeTriggerContext
      : null;
    if (!activeTrigger) {
      return record;
    }
    return {
      ...record,
      triggerLabel: normalizeText(activeTrigger.label || ''),
      triggerIntentText: normalizeText(activeTrigger.intentText || ''),
      triggerCompletionKind: normalizeCompletionKind(activeTrigger.completionKind),
    };
  };
  window.__uniflowSubmitCaptureStore = store;
  for (const currentWindow of windows) {
    if (currentWindow.__uniflowSubmitCaptureStoreInstalled) {
      currentWindow.__uniflowSubmitCaptureStore = store;
      continue;
    }
    const originalSubmit = currentWindow.HTMLFormElement?.prototype?.submit;
    const originalRequestSubmit = currentWindow.HTMLFormElement?.prototype?.requestSubmit;
    const originalFetch = currentWindow.fetch?.bind(currentWindow);
    const originalOpen = currentWindow.XMLHttpRequest?.prototype?.open;
    const originalSend = currentWindow.XMLHttpRequest?.prototype?.send;
    const originalSetRequestHeader = currentWindow.XMLHttpRequest?.prototype?.setRequestHeader;
    const originalAlert = currentWindow.alert;
    const originalConfirm = currentWindow.confirm;
    const originalPrompt = currentWindow.prompt;
    const recordRequest = (record) => {
      const enrichedRecord = attachActiveTriggerContext(record);
      store.events.push(enrichedRecord);
      if (shouldMatchCaptureRecord(enrichedRecord, pattern)) {
        store.matches.push(enrichedRecord);
        return true;
      }
      return false;
    };
    const recordNativeDialog = (kind, message, defaultValue) => {
      const text = normalizeText(message);
      const normalizedKind = normalizeText(kind || 'dialog').toLowerCase() || 'dialog';
      store.dialogs.push({
        kind: normalizedKind,
        message: text,
        defaultValue: normalizeText(defaultValue),
        at: Date.now(),
        origin: normalizeText(currentWindow.location?.origin || ''),
      });
    };
    const recordSubmission = function (form, type = 'form.submit') {
      const ownerWindow = form?.ownerDocument?.defaultView || currentWindow;
      const enctype = normalizeText(form?.getAttribute?.('enctype') || form?.enctype || '').toLowerCase();
      const formData = new ownerWindow.FormData(form);
      const record = createSubmitRecord({
        type,
        action: form?.getAttribute?.('action') || form?.action || ownerWindow.location?.href || '',
        method: normalizeText(form?.getAttribute?.('method') || form?.method || 'post').toLowerCase(),
        body: formData,
        enctype,
        ownerWindow,
      });
      return recordRequest(record);
    };
    const submitEventListener = function (event) {
      const form = event?.target;
      if (!form || normalizeText(form.tagName || '').toLowerCase() !== 'form') {
        return;
      }
      const matched = recordSubmission(form, 'form.submit_event');
      if (matched || stubNonTerminalNetwork) {
        event.preventDefault?.();
        event.stopPropagation?.();
        event.stopImmediatePropagation?.();
      }
    };
    try {
      currentWindow.document?.addEventListener?.('submit', submitEventListener, false);
    } catch {
      // ignore inaccessible documents
    }
    currentWindow.HTMLFormElement.prototype.submit = function () {
      const matched = recordSubmission(this, 'form.submit');
      if (matched || stubNonTerminalNetwork) {
        return undefined;
      }
      if (typeof originalSubmit === 'function') {
        return originalSubmit.call(this);
      }
      return undefined;
    };
    currentWindow.HTMLFormElement.prototype.requestSubmit = function (submitter) {
      if (typeof originalRequestSubmit === 'function') {
        return originalRequestSubmit.call(this, submitter);
      }
      recordSubmission(this, 'form.requestsubmit');
      return undefined;
    };
    if (typeof originalFetch === 'function') {
      currentWindow.fetch = async function (input, init) {
        const requestUrl = typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input?.url;
        const requestHeaders = normalizeHeaders(init?.headers || input?.headers);
        let requestBody = init?.body;
        if (requestBody === undefined && typeof Request !== 'undefined' && input instanceof Request) {
          try {
            requestBody = await input.clone().text();
          } catch {
            requestBody = undefined;
          }
        }
        const record = createSubmitRecord({
          type: 'fetch',
          action: requestUrl,
          method: init?.method || input?.method || 'GET',
          headers: requestHeaders,
          body: requestBody,
          ownerWindow: currentWindow,
        });
        const matched = recordRequest(record);
        if (matched || stubNonTerminalNetwork) {
          const stub = createStubResponsePayload(record);
          return new currentWindow.Response(stub.body, {
            status: 200,
            headers: {
              'Content-Type': stub.contentType,
            },
          });
        }
        return originalFetch(input, init);
      };
    }
    if (typeof originalOpen === 'function' && typeof originalSend === 'function') {
      currentWindow.XMLHttpRequest.prototype.open = function (method, url) {
        this.__uniflowRequestMeta = {
          method: normalizeText(method || 'GET') || 'GET',
          url: String(url || ''),
          headers: {},
        };
        return originalOpen.apply(this, arguments);
      };
      currentWindow.XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
        const meta = this.__uniflowRequestMeta || { headers: {} };
        meta.headers = meta.headers || {};
        meta.headers[String(name || '').toLowerCase()] = String(value || '');
        this.__uniflowRequestMeta = meta;
        if (typeof originalSetRequestHeader === 'function') {
          return originalSetRequestHeader.apply(this, arguments);
        }
        return undefined;
      };
      currentWindow.XMLHttpRequest.prototype.send = function (body) {
        const meta = this.__uniflowRequestMeta || {};
        const record = createSubmitRecord({
          type: 'xhr',
          action: meta.url || '',
          method: meta.method || 'GET',
          headers: meta.headers || {},
          body,
          ownerWindow: currentWindow,
        });
        const matched = recordRequest(record);
        if (!matched && !stubNonTerminalNetwork) {
          return originalSend.apply(this, arguments);
        }
        const stub = createStubResponsePayload(record);
        try {
          Object.defineProperty(this, 'readyState', { configurable: true, value: 4 });
          Object.defineProperty(this, 'status', { configurable: true, value: 200 });
          Object.defineProperty(this, 'responseURL', { configurable: true, value: record.action || '' });
          Object.defineProperty(this, 'responseText', { configurable: true, value: stub.body });
          Object.defineProperty(this, 'response', { configurable: true, value: stub.body });
        } catch {
          // ignore readonly property failures
        }
        currentWindow.setTimeout(() => {
          try {
            const readyStateEvent = new currentWindow.Event('readystatechange');
            this.onreadystatechange?.(readyStateEvent);
            this.dispatchEvent?.(readyStateEvent);
            const loadEvent = new currentWindow.ProgressEvent('load');
            this.onload?.(loadEvent);
            this.dispatchEvent?.(loadEvent);
            const loadEndEvent = new currentWindow.ProgressEvent('loadend');
            this.onloadend?.(loadEndEvent);
            this.dispatchEvent?.(loadEndEvent);
          } catch {
            // ignore event dispatch failures
          }
        }, 0);
        return undefined;
      };
    }
    if (typeof originalAlert === 'function') {
      currentWindow.alert = function (message) {
        recordNativeDialog('alert', message);
        return undefined;
      };
    }
    if (typeof originalConfirm === 'function') {
      currentWindow.confirm = function (message) {
        recordNativeDialog('confirm', message);
        return true;
      };
    }
    if (typeof originalPrompt === 'function') {
      currentWindow.prompt = function (message, defaultValue) {
        recordNativeDialog('prompt', message, defaultValue);
        return defaultValue === undefined || defaultValue === null ? '' : String(defaultValue);
      };
    }
    currentWindow.__uniflowSubmitCaptureStoreInstalled = true;
    currentWindow.__uniflowSubmitCaptureStore = store;
    currentWindow.__uniflowNativeDialogRestore = () => {
      if (typeof originalAlert === 'function') {
        currentWindow.alert = originalAlert;
      }
      if (typeof originalConfirm === 'function') {
        currentWindow.confirm = originalConfirm;
      }
      if (typeof originalPrompt === 'function') {
        currentWindow.prompt = originalPrompt;
      }
    };
    currentWindow.__uniflowSubmitCaptureStoreRestore = () => {
      if (typeof originalSubmit === 'function') {
        currentWindow.HTMLFormElement.prototype.submit = originalSubmit;
      }
      if (typeof originalRequestSubmit === 'function') {
        currentWindow.HTMLFormElement.prototype.requestSubmit = originalRequestSubmit;
      }
      if (typeof originalFetch === 'function') {
        currentWindow.fetch = originalFetch;
      }
      if (typeof originalOpen === 'function') {
        currentWindow.XMLHttpRequest.prototype.open = originalOpen;
      }
      if (typeof originalSend === 'function') {
        currentWindow.XMLHttpRequest.prototype.send = originalSend;
      }
      if (typeof originalSetRequestHeader === 'function') {
        currentWindow.XMLHttpRequest.prototype.setRequestHeader = originalSetRequestHeader;
      }
      currentWindow.__uniflowNativeDialogRestore?.();
      try {
        currentWindow.document?.removeEventListener?.('submit', submitEventListener, false);
      } catch {
        // ignore inaccessible documents
      }
      currentWindow.__uniflowSubmitCaptureStoreInstalled = false;
    };
  }
  return store;
};

const options = context.step?.options || {};
mergeRuntimeLimits(options.runtimeLimits || options.limits);
const output = options.output || {};
const captureKey = output.captureKey || 'submitCapture';
const fieldsKey = output.fieldsKey || 'submitFields';
const csrfKey = output.csrfKey || 'csrfToken';
const filledFieldsKey = output.filledFieldsKey || 'filledFields';
const captureEventCountKey = output.captureEventCountKey || 'captureEventCount';
const captureCandidatesKey = output.captureCandidatesKey || 'submitCaptureCandidates';
const captureEventsKey = output.captureEventsKey || 'submitCaptureEvents';
const captureFailureKey = output.captureFailureKey || 'submitCaptureFailure';
const bodyModeKey = output.bodyModeKey || 'submitBodyMode';
const originKey = output.originKey || 'submitOrigin';
const attachmentFieldMapKey = output.attachmentFieldMapKey || 'attachmentFieldMap';
const headersKey = output.headersKey || 'submitRequestHeaders';
const rawBodyKey = output.rawBodyKey || 'submitRawBody';
const postActionSignalsKey = output.postActionSignalsKey || 'postActionSignals';
const postSubmitSignalsKey = output.postSubmitSignalsKey || 'postSubmitSignals';
const resolvedFieldBindingsKey = output.resolvedFieldBindingsKey || 'resolvedFieldBindings';
const resolvedFieldMappingsKey = output.resolvedFieldMappingsKey || 'resolvedFieldMappings';
const branchObservationsKey = output.branchObservationsKey || 'branchObservations';
const timingsKey = output.timingsKey || 'submitCaptureTimings';
const rootDocuments = getAccessibleDocuments().filter((entry) => entry.document === document);
const frameDocuments = resolveDocuments(options.frame);
const allWindows = getAccessibleWindows();
const captureStore = ensureCaptureStore(allWindows, options.capture?.actionPattern);
const previousMatchCount = captureStore.matches.length;
const previousEventCount = captureStore.events.length;
const previousDialogCount = Array.isArray(captureStore.dialogs) ? captureStore.dialogs.length : 0;
const fieldMappings = Array.isArray(options.fieldMappings) ? options.fieldMappings : [];
const fileMappings = Array.isArray(options.fileMappings) ? options.fileMappings : [];
const priorExtractedValues = context.extractedValues && typeof context.extractedValues === 'object'
  ? context.extractedValues
  : {};
const priorFilledFields = priorExtractedValues.filledFields && typeof priorExtractedValues.filledFields === 'object' && !Array.isArray(priorExtractedValues.filledFields)
  ? priorExtractedValues.filledFields
  : {};
const priorFieldOutcomes = priorExtractedValues.fieldOutcomes && typeof priorExtractedValues.fieldOutcomes === 'object' && !Array.isArray(priorExtractedValues.fieldOutcomes)
  ? priorExtractedValues.fieldOutcomes
  : {};
const filledFields = { ...priorFilledFields };
const priorFieldOutcomeEntries = Object.entries(priorFieldOutcomes).filter((entry) =>
  entry[1] && typeof entry[1] === 'object' && !Array.isArray(entry[1]));
const attachmentFieldMap = {};
const resolvedFieldBindings = [];
const resolvedFieldBindingIndex = {};
const resolvedFieldMappings = [];
const branchObservations = [];
const branchObservationIndex = {};
const pickerInteractions = [];
const pickerInteractionIndex = {};
const postSubmitSignals = [];
const postSubmitSignalIndex = {};
const phaseTimings = {};
const phaseCounters = {};
const recordPhase = (name, startedAt, extra) => {
  const endedAt = nowMs();
  const safeStart = typeof startedAt === 'number' && Number.isFinite(startedAt) ? startedAt : endedAt;
  phaseTimings[name] = Math.max(0, endedAt - safeStart);
  if (extra && typeof extra === 'object' && !Array.isArray(extra)) {
    phaseCounters[name] = {
      ...(phaseCounters[name] && typeof phaseCounters[name] === 'object' && !Array.isArray(phaseCounters[name])
        ? phaseCounters[name]
        : {}),
      ...extra,
    };
  }
  return endedAt;
};
const totalStartedAt = nowMs();
const computeElementVisibility = (element) => {
  if (!element) {
    return {
      visible: false,
      disabled: false,
      readonly: false,
    };
  }
  const style = element.ownerDocument?.defaultView?.getComputedStyle?.(element);
  const rect = typeof element.getBoundingClientRect === 'function'
    ? element.getBoundingClientRect()
    : null;
  const hiddenAttr = element.hasAttribute?.('hidden');
  const ariaHidden = normalizeText(element.getAttribute?.('aria-hidden') || '') === 'true';
  const visible = !hiddenAttr
    && !ariaHidden
    && style?.display !== 'none'
    && style?.visibility !== 'hidden'
    && style?.visibility !== 'collapse'
    && Number(style?.opacity || 1) !== 0
    && (!rect || rect.width > 0 || rect.height > 0);
  return {
    visible,
    disabled: Boolean(element.disabled || normalizeText(element.getAttribute?.('disabled') || '') === 'true'),
    readonly: Boolean(element.readOnly || normalizeText(element.getAttribute?.('readonly') || '') === 'true'),
  };
};
const countVisibleDescendants = (element, selector) => {
  if (!element?.querySelectorAll) {
    return 0;
  }
  return collectLimitedMatches(element, selector, runtimeLimits.maxSemanticFieldNodes)
    .filter((candidate) => computeElementVisibility(candidate).visible)
    .length;
};
const resolvePostSubmitSignalRoot = (element) => {
  if (!element) {
    return null;
  }
  return closestMatchingAncestor(
    element,
    (candidate) => candidate?.matches?.('dialog, [role="dialog"], [role="alertdialog"], [role="alert"], [role="status"], [aria-live]'),
    6,
  ) || findSemanticFieldRoot(element) || element;
};
const readPostSubmitSignalLabel = (element) => normalizeText(
  extractElementLabel(element)
  || element?.getAttribute?.('aria-label')
  || element?.getAttribute?.('title')
  || ''
);
const readPostSubmitSignalText = (element) => normalizeText(
  element?.textContent
  || element?.getAttribute?.('aria-label')
  || element?.getAttribute?.('title')
  || ''
);
const normalizeFeedbackText = (value) => normalizeText(value).slice(0, 240);
const isLikelyFeedbackText = (value) => {
  const text = normalizeFeedbackText(value);
  if (!text || text.length < 2 || text.length > 240) {
    return false;
  }
  return /(required|invalid|error|warning|failed|failure|success|saved|submitted|complete|please|missing|format|type|confirm|continue|必填|不能为空|不正确|错误|失败|成功|保存|提交|完成|确认|确定|继续|请选择|请填写|请上传|格式|类型|校验|验证|缺失|未通过|待发|草稿)/iu.test(text);
};
const buildPostSubmitSignalFingerprint = (element) => {
  const role = normalizeText(element?.getAttribute?.('role') || element?.tagName || '').toLowerCase();
  const identity = normalizeText(
    element?.id
    || element?.getAttribute?.('name')
    || element?.getAttribute?.('data-testid')
    || element?.getAttribute?.('data-name')
    || '',
  );
  const label = readPostSubmitSignalLabel(element);
  const text = readPostSubmitSignalText(element).slice(0, 160);
  return [role, identity, label, text].filter(Boolean).join('|');
};
const snapshotPostSubmitSignalCandidates = () => {
  const documents = getAccessibleDocuments();
  const seen = new Set();
  const entries = [];
  const scanMode = normalizeText(options.capture?.signalScanMode || 'minimal').toLowerCase();
  const selectors = scanMode === 'full'
    ? [
        'dialog',
        '[role="dialog"]',
        '[role="alertdialog"]',
        '[role="alert"]',
        '[role="status"]',
        '[aria-live]',
        'input:not([type="hidden"])',
        'textarea',
        'select',
        'button',
        'a',
        '[role="button"]',
        '[role="link"]',
        '[role="checkbox"]',
        '[role="radio"]',
        '[role="textbox"]',
        '[role="combobox"]',
      ].join(', ')
    : [
        'dialog',
        '[role="dialog"]',
        '[role="alertdialog"]',
        '[role="alert"]',
        '[role="status"]',
        '[aria-live]',
      ].join(', ');
  const maxRoots = Math.max(10, Math.min(Number(options.capture?.maxSignalRoots || (scanMode === 'full' ? 200 : 60)), 800));
  const maxNodes = Math.max(50, Math.min(Number(options.capture?.maxSignalNodes || (scanMode === 'full' ? 5000 : 800)), 40000));
  const scanTimeoutMs = Math.max(100, Math.min(Number(options.capture?.signalScanTimeoutMs || (scanMode === 'full' ? 4000 : 1200)), 15000));
  const scanStartedAt = Date.now();
  for (const entry of documents) {
    if (entries.length >= maxRoots || (Date.now() - scanStartedAt) > scanTimeoutMs) {
      break;
    }
    const doc = entry.document;
    const nodes = collectLimitedMatches(doc, selectors, maxNodes);
    for (const node of nodes) {
      if (entries.length >= maxRoots || (Date.now() - scanStartedAt) > scanTimeoutMs) {
        break;
      }
      const root = resolvePostSubmitSignalRoot(node);
      if (!root || seen.has(root) || !computeElementVisibility(root).visible) {
        continue;
      }
      const fingerprint = buildPostSubmitSignalFingerprint(root);
      if (!fingerprint) {
        continue;
      }
      seen.add(root);
      entries.push({
        element: root,
        fingerprint,
      });
    }
  }
  return entries;
};
const snapshotFeedbackSignals = (baselineFingerprints = new Set()) => {
  const documents = getAccessibleDocuments();
  const seen = new Set();
  const entries = [];
  const selectors = [
    'dialog',
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[role="alert"]',
    '[role="status"]',
    '[aria-live]',
    '.error',
    '.errors',
    '.errorMsg',
    '.error-msg',
    '.warning',
    '.warn',
    '.message',
    '.msg',
    '.notice',
    '.tip',
    '.tips',
    '.toast',
    '.alert',
    '.validation',
    '.invalid',
    '.required',
    'table',
    'tr',
    'td',
    'th',
    'span',
    'div',
  ].join(', ');
  for (const entry of documents) {
    if (entries.length >= runtimeLimits.maxFeedbackRoots) {
      break;
    }
    const doc = entry.document;
    const nodes = collectLimitedMatches(doc, selectors, runtimeLimits.maxFeedbackNodes);
    for (const node of nodes) {
      if (entries.length >= runtimeLimits.maxFeedbackRoots) {
        break;
      }
      if (!node || seen.has(node) || !computeElementVisibility(node).visible) {
        continue;
      }
      const message = normalizeFeedbackText(readPostSubmitSignalText(node));
      if (!isLikelyFeedbackText(message)) {
        continue;
      }
      const fingerprint = buildPostSubmitSignalFingerprint(node) || message;
      if (!fingerprint || baselineFingerprints.has(fingerprint)) {
        continue;
      }
      seen.add(node);
      entries.push({
        element: node,
        fingerprint,
      });
    }
  }
  return entries;
};
const upsertPostSubmitSignal = (signal) => {
  if (!signal || typeof signal !== 'object') {
    return;
  }
  const fieldKey = normalizeText(signal.fieldKey || '');
  const targetLabel = normalizeText(signal.targetLabel || signal.label || '');
  const targetSelector = normalizeText(signal.targetSelector || '');
  const message = normalizeText(signal.message || signal.signal || '');
  const actionType = normalizeText(signal.actionType || '');
  const key = fieldKey || targetSelector || targetLabel || message || actionType;
  if (!key) {
    return;
  }
  const existingIndex = postSubmitSignalIndex[key];
  const next = Object.fromEntries(Object.entries({
    ...signal,
    ...(fieldKey ? { fieldKey } : {}),
    ...(targetLabel ? { targetLabel } : {}),
    ...(targetSelector ? { targetSelector } : {}),
    ...(message ? { message } : {}),
    ...(actionType ? { actionType } : {}),
  }).filter(([, value]) => value !== undefined && value !== null && value !== ''));
  if (existingIndex === undefined) {
    postSubmitSignalIndex[key] = postSubmitSignals.length;
    postSubmitSignals.push(next);
    return;
  }
  postSubmitSignals[existingIndex] = {
    ...postSubmitSignals[existingIndex],
    ...next,
  };
};
const capturePostSubmitSignal = (element) => {
  if (!element) {
    return;
  }
  const role = normalizeText(element.getAttribute?.('role') || element.tagName || '').toLowerCase();
  const label = readPostSubmitSignalLabel(element);
  const message = readPostSubmitSignalText(element);
  const targetSelector = element.id ? ('#' + element.id) : undefined;
  const fieldLikeDescendants = countVisibleDescendants(
    element,
    'input:not([type="hidden"]), textarea, select, [role="checkbox"], [role="radio"], [role="textbox"], [role="combobox"]',
  );
  const uploadDescendants = countVisibleDescendants(element, 'input[type="file"]');
  const actionDescendants = countVisibleDescendants(element, 'button, a, [role="button"], [role="link"]');
  const modalLike = ['dialog', 'alertdialog', 'alert'].includes(role);
  const required = uploadDescendants > 0 || fieldLikeDescendants > 0;
  const feedbackLike = isLikelyFeedbackText(message);
  const blocking = required || feedbackLike || (modalLike ? actionDescendants > 2 : actionDescendants > 0);
  const pending = !blocking && !modalLike && actionDescendants > 0 && Boolean(message);
  upsertPostSubmitSignal({
    fieldKey: normalizeText(
      element.id
      || element.getAttribute?.('name')
      || element.getAttribute?.('data-testid')
      || '',
    ),
    actionType: role || normalizeText(element.tagName || '').toLowerCase(),
    label,
    message,
    signal: message,
    targetLabel: label,
    targetSelector,
    blocking,
    pending,
    required,
    feedback: feedbackLike,
  });
};
const captureNativeDialogSignals = (fromIndex = 0) => {
  const dialogs = Array.isArray(captureStore.dialogs)
    ? captureStore.dialogs.slice(Math.max(0, Number(fromIndex || 0)))
    : [];
  for (const dialog of dialogs) {
    const message = normalizeFeedbackText(dialog?.message || '');
    if (!message) {
      continue;
    }
    upsertPostSubmitSignal({
      actionType: 'native_dialog',
      label: normalizeText(dialog?.kind || 'dialog'),
      message,
      signal: message,
      blocking: true,
      pending: false,
      required: false,
      feedback: isLikelyFeedbackText(message),
      nativeDialog: true,
    });
  }
};
const upsertBranchObservation = (observation) => {
  if (!observation || typeof observation !== 'object') {
    return;
  }
  const fieldKey = normalizeText(observation.fieldKey || '');
  const targetLabel = normalizeText(observation.targetLabel || '');
  const targetSelector = normalizeText(observation.targetSelector || '');
  const key = fieldKey || targetLabel || targetSelector;
  if (!key) {
    return;
  }
  const existingIndex = branchObservationIndex[key];
  const next = Object.fromEntries(Object.entries({
    ...observation,
    ...(fieldKey ? { fieldKey } : {}),
    ...(targetLabel ? { targetLabel } : {}),
    ...(targetSelector ? { targetSelector } : {}),
  }).filter(([, value]) => value !== undefined && value !== null && value !== ''));
  if (existingIndex === undefined) {
    branchObservationIndex[key] = branchObservations.length;
    branchObservations.push(next);
    return;
  }
  branchObservations[existingIndex] = {
    ...branchObservations[existingIndex],
    ...next,
  };
};
const upsertPickerInteraction = (interaction) => {
  if (!interaction || typeof interaction !== 'object') {
    return;
  }
  const fieldKey = normalizeText(interaction.fieldKey || '');
  const targetLabel = normalizeText(interaction.targetLabel || '');
  const targetSelector = normalizeText(interaction.targetSelector || '');
  const key = fieldKey || targetLabel || targetSelector;
  if (!key) {
    return;
  }
  const existingIndex = pickerInteractionIndex[key];
  const next = Object.fromEntries(Object.entries({
    ...interaction,
    ...(fieldKey ? { fieldKey } : {}),
    ...(targetLabel ? { targetLabel } : {}),
    ...(targetSelector ? { targetSelector } : {}),
  }).filter(([, value]) => value !== undefined && value !== null && value !== ''));
  if (existingIndex === undefined) {
    pickerInteractionIndex[key] = pickerInteractions.length;
    pickerInteractions.push(next);
    return;
  }
  pickerInteractions[existingIndex] = {
    ...pickerInteractions[existingIndex],
    ...next,
  };
};
const trackedBranchTargets = [];
const registerBranchTarget = (mapping, target, resolvedTarget) => {
  if (!target) {
    return;
  }
  const fieldKey = normalizeText(mapping?.fieldKey || '');
  const targetLabel = normalizeText(mapping?.target?.label || resolvedTarget?.descriptor?.label || '');
  const targetSelector = normalizeText(mapping?.target?.selector || resolvedTarget?.descriptor?.selector || '');
  const key = fieldKey || targetLabel || targetSelector;
  if (!key) {
    return;
  }
  if (trackedBranchTargets.some((item) => item.key === key)) {
    return;
  }
  trackedBranchTargets.push({
    key,
    fieldKey,
    targetLabel,
    targetSelector,
    element: target,
    before: computeElementVisibility(target),
  });
};
const upsertResolvedFieldBinding = (binding) => {
  if (!binding || typeof binding !== 'object') {
    return;
  }
  const fieldKey = normalizeText(binding.key || binding.fieldKey);
  if (!fieldKey) {
    return;
  }
  const existingIndex = resolvedFieldBindingIndex[fieldKey];
  const nextBinding = Object.fromEntries(Object.entries({
    ...(fieldKey ? { key: fieldKey } : {}),
    ...binding,
  }).filter(([, value]) => value !== undefined && value !== null && value !== ''));
  if (existingIndex === undefined) {
    resolvedFieldBindingIndex[fieldKey] = resolvedFieldBindings.length;
    resolvedFieldBindings.push(nextBinding);
    return;
  }
  resolvedFieldBindings[existingIndex] = {
    ...resolvedFieldBindings[existingIndex],
    ...nextBinding,
  };
};
const fieldIdentityMatches = (left, right) => {
  const normalizedLeft = normalizeText(left).replace(/[：:]+$/g, '').trim();
  const normalizedRight = normalizeText(right).replace(/[：:]+$/g, '').trim();
  if (!normalizedLeft || !normalizedRight) {
    return false;
  }
  return normalizedLeft === normalizedRight
    || normalizedLeft.startsWith(normalizedRight)
    || normalizedRight.startsWith(normalizedLeft);
};
const readFieldOutcomeIdentities = (outcome) => Array.from(new Set([
  normalizeText(outcome?.requestFieldKey || ''),
  normalizeText(outcome?.requestFieldLabel || ''),
  normalizeText(outcome?.requestFieldSelector || ''),
  normalizeText(outcome?.actualFieldKey || ''),
  normalizeText(outcome?.actualFieldLabel || ''),
  normalizeText(outcome?.actualFieldId || ''),
  normalizeText(outcome?.actualFieldName || ''),
  normalizeText(outcome?.actualFieldSelector || ''),
  normalizeText(outcome?.fieldKey || ''),
  normalizeText(outcome?.fieldLabel || outcome?.label || ''),
  normalizeText(outcome?.fieldName || ''),
  normalizeText(outcome?.fieldId || ''),
  normalizeText(outcome?.fieldSelector || outcome?.selector || ''),
].filter(Boolean)));
const findPriorFieldOutcomeForHint = (hint) => {
  const hintLabel = normalizeText(hint?.label || '');
  if (!hintLabel) {
    return null;
  }
  for (const [, rawOutcome] of priorFieldOutcomeEntries) {
    const outcome = rawOutcome && typeof rawOutcome === 'object' ? rawOutcome : null;
    if (!outcome || !isSuccessfulFieldOutcome(outcome)) {
      continue;
    }
    const identities = readFieldOutcomeIdentities(outcome);
    if (identities.some((identity) => fieldIdentityMatches(identity, hintLabel))) {
      return outcome;
    }
  }
  return null;
};
const resolveFeedbackRepairTarget = (documents, hint) => {
  const directTarget = resolveNamedElement(documents, { label: hint?.label }, { allowFileInput: false });
  if (directTarget?.element) {
    return {
      ...directTarget,
      source: 'feedback_label',
    };
  }

  const outcome = findPriorFieldOutcomeForHint(hint);
  const selector = normalizeText(
    outcome?.actualFieldSelector
    || outcome?.fieldSelector
    || outcome?.selector
    || outcome?.requestFieldSelector
    || '',
  );
  if (!selector) {
    return null;
  }

  const outcomeTarget = resolveNamedElement(documents, {
    selector,
    id: outcome?.actualFieldId || outcome?.fieldId,
    name: outcome?.actualFieldName || outcome?.fieldName,
    label: outcome?.actualFieldLabel || outcome?.fieldLabel || hint?.label,
  }, { allowFileInput: false });
  if (!outcomeTarget?.element) {
    return null;
  }

  return {
    ...outcomeTarget,
    source: 'prior_field_outcome',
    outcome,
  };
};
const readElementCurrentValue = (element) => {
  if (!element) {
    return '';
  }
  if (typeof element.value === 'string') {
    return element.value;
  }
  return String(element.textContent || '').trim();
};
const restoreElementValue = (element, previousValue) => {
  if (!element) {
    return false;
  }
  const nextValue = typeof previousValue === 'string' ? previousValue : '';
  if ('value' in element) {
    element.value = nextValue;
  } else {
    element.textContent = nextValue;
  }
  dispatchFieldEvents(element);
  return readElementCurrentValue(element) === nextValue;
};
const revertSupersededFieldTargets = (mapping, target, currentValue) => {
  const fieldKey = normalizeText(mapping?.fieldKey || '');
  if (!fieldKey || !target) {
    return [];
  }
  const reverted = [];
  const nextFieldIdentities = Array.from(new Set([
    fieldKey,
    normalizeText(mapping?.target?.label || ''),
    normalizeText(mapping?.target?.text || ''),
    normalizeText(mapping?.target?.name || ''),
    normalizeText(mapping?.target?.id || ''),
    normalizeText(mapping?.target?.selector || ''),
  ].filter(Boolean)));
  for (const [, rawOutcome] of priorFieldOutcomeEntries) {
    const outcome = rawOutcome && typeof rawOutcome === 'object' ? rawOutcome : null;
    if (!outcome) {
      continue;
    }
    const outcomeIdentities = readFieldOutcomeIdentities(outcome);
    if (!outcomeIdentities.some((identity) => nextFieldIdentities.some((candidate) => fieldIdentityMatches(identity, candidate)))) {
      continue;
    }
    const previousSelector = normalizeText(
      outcome.actualFieldSelector
      || outcome.requestFieldSelector
      || outcome.fieldSelector
      || outcome.selector
      || '',
    );
    if (!previousSelector || fieldIdentityMatches(previousSelector, mapping?.target?.selector || '')) {
      continue;
    }
    const previousFieldKey = normalizeText(outcome.requestFieldKey || outcome.actualFieldKey || outcome.fieldKey || fieldKey);
    const previousMatches = resolveNamedElement(
      frameDocuments.length > 0 ? frameDocuments : rootDocuments,
      {
        selector: previousSelector,
        label: outcome.actualFieldLabel || outcome.fieldLabel || outcome.label,
        name: outcome.actualFieldName || outcome.fieldName,
        id: outcome.actualFieldId || outcome.fieldId,
      },
      { allowFileInput: false },
    );
    const previousElement = previousMatches?.element;
    if (!previousElement || previousElement === target) {
      continue;
    }
    const beforeValue = readElementCurrentValue(previousElement);
    if (normalizeText(beforeValue) !== normalizeText(currentValue)) {
      continue;
    }
    const restored = restoreElementValue(previousElement, outcome.previousValue);
    reverted.push({
      selector: previousSelector,
      restored,
      previousValue: typeof outcome.previousValue === 'string' ? outcome.previousValue : '',
      fieldKey: previousFieldKey,
    });
  }
  return reverted;
};
const isSuccessfulFieldOutcome = (outcome) => {
  const state = normalizeText(outcome?.state || '').toLowerCase();
  return state === 'filled'
    || state === 'choice_selected'
    || state === 'upload_attached'
    || state === 'system_derived';
};
const isFieldAlreadySatisfied = (mapping, targetKey) => {
  const candidates = Array.from(new Set([
    normalizeText(mapping?.fieldKey || ''),
    normalizeText(mapping?.target?.label || ''),
    normalizeText(mapping?.target?.text || ''),
    normalizeText(mapping?.target?.name || ''),
    normalizeText(mapping?.target?.id || ''),
    normalizeText(mapping?.target?.selector || ''),
    normalizeText(targetKey || ''),
  ].filter(Boolean)));
  return candidates.some((candidate) =>
    priorFilledFields[candidate] === true
    || isSuccessfulFieldOutcome(priorFieldOutcomes[candidate]));
};

const fillPhaseStartedAt = nowMs();
let fieldMappingCount = 0;
let executableMappingCount = 0;
let attemptedFieldFillCount = 0;
let successfulFieldFillCount = 0;
let skippedSatisfiedMappingCount = 0;
let missingTargetMappingCount = 0;
let missingValueMappingCount = 0;
let budgetSkippedMappingCount = 0;
let fillLoopIterations = 0;
let fillBudgetExceeded = false;
const isFillBudgetExceeded = () => nowMs() - fillPhaseStartedAt > runtimeLimits.fillBudgetMs;

for (const mapping of fieldMappings) {
  if (isFillBudgetExceeded()) {
    fillBudgetExceeded = true;
    budgetSkippedMappingCount += 1;
    continue;
  }
  fillLoopIterations += 1;
  if (fillLoopIterations % runtimeLimits.yieldEvery === 0) {
    await wait(0);
  }
  fieldMappingCount += 1;
  if (isFieldAlreadySatisfied(mapping, mapping?.target?.id || mapping?.target?.name || mapping?.target?.label || mapping?.target?.selector || mapping?.fieldKey)) {
    skippedSatisfiedMappingCount += 1;
    const fieldKey = normalizeText(mapping?.fieldKey || '');
    const targetKey = mapping?.target?.id
      || mapping?.target?.name
      || mapping?.target?.label
      || mapping?.target?.selector
      || mapping?.fieldKey
      || 'unknown';
    filledFields[targetKey] = true;
    if (fieldKey) {
      filledFields[fieldKey] = true;
    }
    if (mapping?.target?.label) {
      filledFields[mapping.target.label] = true;
    }
    continue;
  }
  const executableMappings = resolveExecutableMappings(
    frameDocuments.length > 0 ? frameDocuments : rootDocuments,
    mapping,
  );
  executableMappingCount += executableMappings.length;
  for (const executable of executableMappings) {
    if (isFillBudgetExceeded()) {
      fillBudgetExceeded = true;
      budgetSkippedMappingCount += 1;
      break;
    }
    fillLoopIterations += 1;
    if (fillLoopIterations % runtimeLimits.yieldEvery === 0) {
      await wait(0);
    }
    const nextMapping = executable?.mapping || mapping;
    const resolutionTarget = withResolutionTargetHints(nextMapping?.target, nextMapping);
    const targetMatch = executable?.targetMatch || resolveNamedElement(
      frameDocuments.length > 0 ? frameDocuments : rootDocuments,
      resolutionTarget,
      { allowFileInput: false },
    );
    const target = targetMatch?.element;
    const targetKey = nextMapping?.target?.id
      || nextMapping?.target?.name
      || nextMapping?.target?.label
      || nextMapping?.target?.selector
      || nextMapping?.fieldKey
      || 'unknown';
    const fieldKey = normalizeText(nextMapping?.fieldKey || '');
    if (isFieldAlreadySatisfied(nextMapping, targetKey)) {
      filledFields[targetKey] = true;
      if (fieldKey) {
        filledFields[fieldKey] = true;
      }
      if (nextMapping?.target?.label) {
        filledFields[nextMapping.target.label] = true;
      }
      continue;
    }
    const resolvedValue = resolveSourceValue(nextMapping);
    if (fieldKey && filledFields[fieldKey] === undefined) {
      filledFields[fieldKey] = false;
    }
    if (!target || resolvedValue === undefined || resolvedValue === null) {
      if (!target) {
        missingTargetMappingCount += 1;
      } else {
        missingValueMappingCount += 1;
      }
      filledFields[targetKey] = false;
      continue;
    }
    const resolvedTarget = buildResolvedTargetDescriptor(target, nextMapping?.target, nextMapping);
    if (resolvedTarget?.descriptor) {
      resolvedFieldMappings.push({
        ...nextMapping,
        target: resolvedTarget.descriptor,
      });
    }
    registerBranchTarget(nextMapping, target, resolvedTarget);
    if (resolvedTarget?.binding) {
      upsertResolvedFieldBinding(resolvedTarget.binding);
    }
    attemptedFieldFillCount += 1;
    const filled = await fillMappedField(target, resolvedValue, nextMapping);
    if (filled) {
      successfulFieldFillCount += 1;
      const revertedTargets = revertSupersededFieldTargets(nextMapping, target, normalizeValue(resolvedValue));
      if (revertedTargets.length > 0) {
        for (const revertedTarget of revertedTargets) {
          const revertedKey = normalizeText(revertedTarget?.fieldKey || '');
          const revertedSelector = normalizeText(revertedTarget?.selector || '');
          if (revertedKey) {
            filledFields[revertedKey] = false;
          }
          if (revertedSelector) {
            filledFields[revertedSelector] = false;
          }
        }
        upsertBranchObservation({
          fieldKey,
          targetLabel: normalizeText(nextMapping?.target?.label || ''),
          targetSelector: normalizeText(nextMapping?.target?.selector || ''),
          branchType: 'superseded_target_reverted',
          revertedTargets,
        });
      }
    }
    filledFields[targetKey] = filled;
    if (fieldKey) {
      filledFields[fieldKey] = Boolean(filledFields[fieldKey]) || filled;
    }
  }
}
recordPhase('fill_fields', fillPhaseStartedAt, {
  fieldMappingCount,
  executableMappingCount,
  attemptedFieldFillCount,
  successfulFieldFillCount,
  skippedSatisfiedMappingCount,
	  missingTargetMappingCount,
	  missingValueMappingCount,
  budgetSkippedMappingCount,
  fillBudgetExceeded,
  fillBudgetMs: runtimeLimits.fillBudgetMs,
});

for (const mapping of fileMappings) {
  const targetMatch = resolveNamedElement(
    frameDocuments.length > 0 ? frameDocuments : rootDocuments,
    mapping?.target,
    {
      allowFileInput: true,
      expectAttachmentComponent: true,
    },
  );
  const target = targetMatch?.element;
  const componentRoot = findSemanticFieldRoot(target) || target;
  const requestFieldName = normalizeText(
    componentRoot?.getAttribute?.('name')
    || componentRoot?.getAttribute?.('id')
    || target?.getAttribute?.('name')
    || target?.getAttribute?.('id')
    || '',
  );
  const fieldKey = normalizeText(mapping?.fieldKey || mapping?.source || '');
  const targetKey = mapping?.target?.id
    || mapping?.target?.name
    || mapping?.target?.label
    || mapping?.target?.selector
    || fieldKey
    || 'unknown';
  if (isFieldAlreadySatisfied(mapping, targetKey)) {
    if (fieldKey) {
      filledFields[fieldKey] = true;
    }
    if (mapping?.target?.label) {
      filledFields[mapping.target.label] = true;
    }
    continue;
  }
  const resolvedTarget = target
    ? buildResolvedTargetDescriptor(target, mapping?.target, {
        ...mapping,
        fieldType: mapping?.fieldType || 'file',
      })
    : null;
  if (resolvedTarget?.descriptor) {
    resolvedFieldMappings.push({
      ...mapping,
      target: resolvedTarget.descriptor,
    });
  }
  registerBranchTarget(mapping, target, resolvedTarget);
  if (resolvedTarget?.binding) {
    upsertResolvedFieldBinding({
      ...resolvedTarget.binding,
      ...(requestFieldName ? { requestFieldName } : {}),
      ...(fieldKey ? { key: fieldKey } : {}),
      type: 'file',
    });
  }
  if (fieldKey && requestFieldName) {
    attachmentFieldMap[fieldKey] = requestFieldName;
  }
  if (fieldKey) {
    filledFields[fieldKey] = Boolean(target);
  }
  if (mapping?.target?.label) {
    filledFields[mapping.target.label] = Boolean(target);
  }
}

const preTriggerStartedAt = nowMs();
await wait(Number(options.beforeTriggerDelayMs || 500));
recordPhase('pre_trigger_wait', preTriggerStartedAt, {
  beforeTriggerDelayMs: Number(options.beforeTriggerDelayMs || 500),
});

const baselineSignalsStartedAt = nowMs();
const baselinePostSubmitSignals = snapshotPostSubmitSignalCandidates();
const baselineFeedbackSignals = snapshotFeedbackSignals();
recordPhase('baseline_post_submit_signals', baselineSignalsStartedAt, {
  baselineSignalRoots: Array.isArray(baselinePostSubmitSignals) ? baselinePostSubmitSignals.length : 0,
  baselineFeedbackRoots: Array.isArray(baselineFeedbackSignals) ? baselineFeedbackSignals.length : 0,
});

const completionKind = normalizeCompletionKind(options.completionKind || options.capture?.completionKind);
const triggerResolveStartedAt = nowMs();
const triggerMatch = resolveTriggerElement({
  ...(options.trigger || {}),
  completionKind,
}, rootDocuments, frameDocuments);
const trigger = triggerMatch?.element;
if (!trigger) {
  throw new Error('Configured submit trigger not found');
}
const triggerLabel = normalizeText(
  extractElementLabel(trigger)
  || ('value' in trigger && typeof trigger.value === 'string' ? trigger.value : '')
  || trigger.textContent
  || trigger.getAttribute?.('aria-label')
  || trigger.getAttribute?.('title')
  || '',
);
const triggerIntentText = normalizeText([
  triggerLabel,
  trigger.getAttribute?.('id'),
  trigger.getAttribute?.('name'),
  trigger.getAttribute?.('class'),
  trigger.getAttribute?.('type'),
  trigger.getAttribute?.('role'),
  trigger.getAttribute?.('href'),
  trigger.getAttribute?.('onclick'),
  trigger.getAttribute?.('data-action'),
  trigger.getAttribute?.('data-method'),
  trigger.getAttribute?.('data-operation'),
].filter(Boolean).join('\n'));
captureStore.activeTriggerContext = {
  label: triggerLabel,
  intentText: triggerIntentText,
  completionKind,
};
recordPhase('resolve_trigger', triggerResolveStartedAt, {
  triggerScope: normalizeText(options.trigger?.scope || ''),
  hasSelector: Boolean(options.trigger?.selector),
  hasText: Boolean(options.trigger?.text),
});
const capturePattern = options.capture?.actionPattern ? new RegExp(String(options.capture.actionPattern), 'i') : null;
const preTriggerSyntheticStartedAt = nowMs();
const preTriggerSyntheticCandidates = createSyntheticSubmitCandidates(
  [...frameDocuments, ...rootDocuments].filter(Boolean),
  trigger,
  { completionKind },
);
const preTriggerRankedCandidates = rankCapturedRequests(preTriggerSyntheticCandidates, capturePattern, { completionKind });
const preTriggerBestEntry = preTriggerRankedCandidates.find((entry) => entry.terminalLike) || null;
const preTriggerBestCandidate = preTriggerBestEntry?.record || null;
const triggerPolicy = normalizeText(options.capture?.triggerPolicy || 'click_first').toLowerCase();
const canUsePreTriggerSynthetic = Boolean(preTriggerBestCandidate)
  && triggerPolicy !== 'click_first'
  && triggerPolicy !== 'always_click'
  && options.capture?.requireTriggerClick !== true;
recordPhase('pre_trigger_synthetic_candidates', preTriggerSyntheticStartedAt, {
  syntheticCandidateCount: Array.isArray(preTriggerSyntheticCandidates) ? preTriggerSyntheticCandidates.length : 0,
  rankedSyntheticCandidateCount: preTriggerRankedCandidates.length,
  hasUsableSyntheticCandidate: Boolean(preTriggerBestCandidate),
  completionKind,
  triggerPolicy,
});
let triggerClicked = false;
const triggerClickStartedAt = nowMs();
if (canUsePreTriggerSynthetic) {
  recordPhase('click_trigger', triggerClickStartedAt, {
    skipped: true,
    reason: 'pre_trigger_synthetic_candidate',
  });
} else if (typeof trigger.click === 'function') {
  trigger.click();
  triggerClicked = true;
} else {
  trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  triggerClicked = true;
}
if (triggerClicked) {
  recordPhase('click_trigger', triggerClickStartedAt, { skipped: false });
}

const configuredCaptureTimeoutMs = Number(options.capture?.timeoutMs || 0);
const stepTimeoutBudgetMs = Number(context.step?.timeoutMs || 0);
const timeoutSafetyMarginMs = Math.max(1000, Math.min(Number(options.capture?.timeoutSafetyMarginMs || 3000), 10000));
const rawTimeoutMs = configuredCaptureTimeoutMs > 0 ? configuredCaptureTimeoutMs : 10000;
const outerSafeTimeoutMs = stepTimeoutBudgetMs > timeoutSafetyMarginMs
  ? Math.max(1000, stepTimeoutBudgetMs - timeoutSafetyMarginMs)
  : rawTimeoutMs;
const timeoutMs = Math.max(500, Math.min(rawTimeoutMs, outerSafeTimeoutMs));
const startedAt = Date.now();
const nonTerminalGraceMs = Math.max(500, Math.min(Number(options.capture?.nonTerminalGraceMs || 3000), timeoutMs));
let lastObservedEventCount = captureStore.events.length;
let lastObservedAt = startedAt;
while (triggerClicked) {
  const now = Date.now();
  if (captureStore.events.length !== lastObservedEventCount) {
    lastObservedEventCount = captureStore.events.length;
    lastObservedAt = now;
  }
  const currentNewMatches = captureStore.matches.length > previousMatchCount
    ? captureStore.matches.slice(previousMatchCount)
    : [];
  const currentNewEvents = captureStore.events.slice(previousEventCount);
  const currentTerminalCandidate = pickBestTerminalCapturedRequest(
    currentNewMatches.length > 0 ? currentNewMatches : currentNewEvents,
    capturePattern,
    { completionKind },
  );
  if (currentTerminalCandidate) {
    break;
  }
  if (now - startedAt > timeoutMs) {
    break;
  }
  await wait(250);
}
recordPhase('capture_wait_loop', startedAt, {
  timeoutMs,
  skipped: !triggerClicked,
  previousMatchCount,
  previousEventCount,
  matchCount: Array.isArray(captureStore.matches) ? captureStore.matches.length : 0,
  eventCount: Array.isArray(captureStore.events) ? captureStore.events.length : 0,
});
const settleDelayMs = Math.max(250, Math.min(Number(options.capture?.settleDelayMs || 1200), 4000));
const settleStartedAt = nowMs();
if (triggerClicked) {
  await wait(settleDelayMs);
}
recordPhase('capture_settle_wait', settleStartedAt, {
  settleDelayMs,
  skipped: !triggerClicked,
});
const baselinePostSubmitSignalFingerprints = new Set(baselinePostSubmitSignals.map((entry) => entry.fingerprint));
const nextSignalsStartedAt = nowMs();
const nextPostSubmitSignals = triggerClicked ? snapshotPostSubmitSignalCandidates() : [];
recordPhase('next_post_submit_signals', nextSignalsStartedAt, {
  skipped: !triggerClicked,
  nextSignalRoots: Array.isArray(nextPostSubmitSignals) ? nextPostSubmitSignals.length : 0,
});
for (const entry of nextPostSubmitSignals) {
  if (baselinePostSubmitSignalFingerprints.has(entry.fingerprint)) {
    continue;
  }
  capturePostSubmitSignal(entry.element);
}
captureNativeDialogSignals(previousDialogCount);
for (const target of trackedBranchTargets) {
  const after = computeElementVisibility(target.element);
  if (after.visible !== target.before.visible || after.disabled !== target.before.disabled || after.readonly !== target.before.readonly) {
    upsertBranchObservation({
      fieldKey: target.fieldKey,
      targetLabel: target.targetLabel,
      targetSelector: target.targetSelector,
      beforeVisible: target.before.visible,
      afterVisible: after.visible,
      beforeDisabled: target.before.disabled,
      afterDisabled: after.disabled,
      beforeReadonly: target.before.readonly,
      afterReadonly: after.readonly,
    });
  }
}
const newMatches = captureStore.matches.length > previousMatchCount
  ? captureStore.matches.slice(previousMatchCount)
  : [];
const newEvents = captureStore.events.slice(previousEventCount);
const clickedRuntimeCandidate = pickBestCapturedRequest(
  newMatches.length > 0 ? newMatches : newEvents,
  capturePattern,
  { completionKind },
) || pickBestCapturedRequest(captureStore.matches, capturePattern, { completionKind });
let matched = clickedRuntimeCandidate
  || (!triggerClicked ? preTriggerBestCandidate : null);
let feedbackRepairResult = null;
let reclickedAfterFeedbackRepair = false;
let captureFailureReason = '';
if (!matched && triggerClicked) {
  const baselineFeedbackFingerprints = new Set([
    ...baselinePostSubmitSignals.map((entry) => entry.fingerprint),
    ...baselineFeedbackSignals.map((entry) => entry.fingerprint),
  ]);
  const feedbackScanStartedAt = nowMs();
  const feedbackSignals = snapshotFeedbackSignals(baselineFeedbackFingerprints);
  for (const entry of feedbackSignals) {
    capturePostSubmitSignal(entry.element);
  }
  recordPhase('feedback_signal_scan', feedbackScanStartedAt, {
    feedbackSignalRoots: Array.isArray(feedbackSignals) ? feedbackSignals.length : 0,
    skipped: false,
  });
  const blockingFeedbackSignals = postSubmitSignals.filter((signal) => signal?.blocking === true && signal?.feedback === true);
  if (blockingFeedbackSignals.length > 0) {
    const feedbackRepairStartedAt = nowMs();
    feedbackRepairResult = await applyFeedbackDrivenRepairs(blockingFeedbackSignals);
    recordPhase('feedback_driven_repair', feedbackRepairStartedAt, {
      attemptedCount: feedbackRepairResult.attemptedCount,
      appliedCount: feedbackRepairResult.appliedCount,
      dismissedDialogCount: feedbackRepairResult.dismissedDialogCount,
    });
    if (feedbackRepairResult.appliedCount > 0) {
      const retryStartedAt = Date.now();
      const retryPreviousEventCount = captureStore.events.length;
      const retryPreviousMatchCount = captureStore.matches.length;
      const retryTriggerMatch = resolveTriggerElement({
        ...(options.trigger || {}),
        completionKind,
      }, rootDocuments, frameDocuments);
      const retryTrigger = retryTriggerMatch?.element;
      if (retryTrigger) {
        if (typeof retryTrigger.click === 'function') {
          retryTrigger.click();
        } else {
          retryTrigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        }
        reclickedAfterFeedbackRepair = true;
        let retryLastEventCount = captureStore.events.length;
        let retryLastObservedAt = retryStartedAt;
        while (true) {
          const now = Date.now();
          if (captureStore.events.length !== retryLastEventCount) {
            retryLastEventCount = captureStore.events.length;
            retryLastObservedAt = now;
          }
          const currentRetryMatches = captureStore.matches.length > retryPreviousMatchCount
            ? captureStore.matches.slice(retryPreviousMatchCount)
            : [];
          const currentRetryEvents = captureStore.events.slice(retryPreviousEventCount);
          const currentRetryTerminalCandidate = pickBestTerminalCapturedRequest(
            currentRetryMatches.length > 0 ? currentRetryMatches : currentRetryEvents,
            capturePattern,
            { completionKind },
          );
          if (currentRetryTerminalCandidate) {
            break;
          }
          if (now - retryStartedAt > timeoutMs) {
            break;
          }
          await wait(250);
        }
        const retryNewMatches = captureStore.matches.length > retryPreviousMatchCount
          ? captureStore.matches.slice(retryPreviousMatchCount)
          : [];
        const retryNewEvents = captureStore.events.slice(retryPreviousEventCount);
        captureNativeDialogSignals(previousDialogCount);
        matched = pickBestCapturedRequest(
          retryNewMatches.length > 0 ? retryNewMatches : retryNewEvents,
          capturePattern,
          { completionKind },
        ) || pickBestCapturedRequest(captureStore.matches, capturePattern, { completionKind });
        recordPhase('feedback_repair_retry_capture', retryStartedAt, {
          previousMatchCount: retryPreviousMatchCount,
          previousEventCount: retryPreviousEventCount,
          matchCount: Array.isArray(captureStore.matches) ? captureStore.matches.length : 0,
          eventCount: Array.isArray(captureStore.events) ? captureStore.events.length : 0,
          matched: Boolean(matched),
        });
      }
    }
  }
}
if (!matched) {
  if (triggerClicked) {
    recordPhase('synthetic_candidates', nowMs(), {
      syntheticCandidateCount: 0,
      skipped: true,
      reason: 'clicked_runtime_requires_real_candidate',
    });
    captureFailureReason = 'Clicked submit trigger did not yield a real terminal submit candidate';
  } else {
    const syntheticStartedAt = nowMs();
    const syntheticCandidates = createSyntheticSubmitCandidates(
      [...frameDocuments, ...rootDocuments].filter(Boolean),
      trigger,
      { completionKind },
    );
    matched = pickBestCapturedRequest(syntheticCandidates, capturePattern, { completionKind });
    recordPhase('synthetic_candidates', syntheticStartedAt, {
      syntheticCandidateCount: Array.isArray(syntheticCandidates) ? syntheticCandidates.length : 0,
    });
  }
}
const rankedCandidates = rankCapturedRequests(
  newMatches.length > 0 ? newMatches : newEvents,
  capturePattern,
  { completionKind },
);
const syntheticRankedCandidates = rankedCandidates.length === 0 && preTriggerRankedCandidates.length === 0 && !triggerClicked
  ? rankCapturedRequests(
      createSyntheticSubmitCandidates(
        [...frameDocuments, ...rootDocuments].filter(Boolean),
        trigger,
        { completionKind },
      ),
      capturePattern,
      { completionKind },
    )
  : [];
const finalRankedCandidates = rankedCandidates.length > 0
  ? rankedCandidates
  : preTriggerRankedCandidates.length > 0
    ? preTriggerRankedCandidates
    : syntheticRankedCandidates;
const serializedCandidates = finalRankedCandidates.slice(0, Number(options.capture?.maxCandidates || 12)).map((entry) => ({
  ...entry.record,
  score: entry.score,
  terminalLike: entry.terminalLike,
}));
for (const currentWindow of allWindows) {
  try {
    currentWindow.__uniflowNativeDialogRestore?.();
  } catch {
    // ignore restore failures
  }
}
captureStore.activeTriggerContext = null;
return {
  [csrfKey]: matched?.fields?.CSRFTOKEN ?? '',
  [captureKey]: matched,
  [captureCandidatesKey]: serializedCandidates,
  [captureEventsKey]: newEvents.slice(-Number(options.capture?.maxEvents || 20)),
  [captureFailureKey]: captureFailureReason,
  [fieldsKey]: matched?.fields || {},
  [filledFieldsKey]: filledFields,
  [captureEventCountKey]: Array.isArray(captureStore.events) ? captureStore.events.length : 0,
  [bodyModeKey]: matched?.bodyMode || 'form',
  [originKey]: matched?.origin || '',
  [attachmentFieldMapKey]: attachmentFieldMap,
  [headersKey]: matched?.headers || {},
  [rawBodyKey]: matched?.rawBody || '',
  [postActionSignalsKey]: postSubmitSignals.filter((signal) => signal.blocking === true || signal.required === true || signal.pending === true),
  [postSubmitSignalsKey]: postSubmitSignals,
  [resolvedFieldBindingsKey]: resolvedFieldBindings,
  [resolvedFieldMappingsKey]: resolvedFieldMappings,
  [branchObservationsKey]: branchObservations,
  [timingsKey]: {
    phases: phaseTimings,
    counters: phaseCounters,
    totalElapsedMs: Math.max(0, nowMs() - totalStartedAt),
  },
  feedbackRepair: feedbackRepairResult,
  reclickedAfterFeedbackRepair,
  pickerInteractions,
};
`.trim();

const VERIFY_BUSINESS_RECORD_READBACK_SCRIPT = String.raw`
const normalizeText = (value) => String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();
const options = context.step?.options || {};
const payload = context.payload || {};
const completionKind = normalizeText(options.completionKind || payload.completionKind || 'draft') || 'draft';
const rawIds = [
  payload.submissionId,
  payload.businessRecordId,
  ...(Array.isArray(payload.businessRecordIds) ? payload.businessRecordIds : []),
  ...(Array.isArray(options.recordIds) ? options.recordIds : []),
].map(normalizeText).filter(Boolean);
const recordIds = Array.from(new Set(rawIds.filter((value) => value && !/^\{\{.*\}\}$/.test(value))));
const expectedFields = Array.isArray(options.expectedFields)
  ? options.expectedFields
    .map((field) => {
      const values = Array.isArray(field?.value)
        ? field.value.map((item) => normalizeText(item)).filter(Boolean)
        : String(field?.value || '')
          .split(/[,\n，、;；]/g)
          .map((item) => normalizeText(item))
          .filter(Boolean);
      return {
        fieldKey: normalizeText(field?.fieldKey || field?.key || ''),
        label: normalizeText(field?.label || ''),
        value: values.join('、'),
        values,
        controlType: normalizeText(field?.controlType || field?.type || ''),
        multiple: field?.multiple === true,
        selector: normalizeText(field?.selector || ''),
        id: normalizeText(field?.id || ''),
        name: normalizeText(field?.name || ''),
        readbackPath: normalizeText(field?.readbackPath || ''),
        interactionProtocol: normalizeText(field?.interactionProtocol || ''),
        readbackProtocol: normalizeText(field?.readbackProtocol || ''),
      };
    })
    .filter((field) =>
      field.fieldKey
      && field.values.length > 0
      && field.values.every((value) => !/^\{\{.*\}\}$/.test(value)))
  : [];
const compactText = (value) => normalizeText(value).replace(/\s+/g, '');
const normalizeSelector = (value) => normalizeText(value);
const isComplexExpectedField = (field) => {
  const marker = [
    field.controlType,
    field.interactionProtocol,
    field.readbackProtocol,
  ].join(' ').toLowerCase();
  return field.multiple === true
    || /(checkbox|radio|select|choice|picker|file|upload|attachment)/i.test(marker);
};
const safeQueryAll = (doc, selector) => {
  const normalized = normalizeSelector(selector);
  if (!normalized || normalized === 'document.text') return [];
  try {
    return Array.from(doc.querySelectorAll(normalized)).filter(Boolean);
  } catch {
    return [];
  }
};
const readAssociatedLabels = (node) => {
  const labels = [];
  try {
    if (node?.labels) {
      labels.push(...Array.from(node.labels).map((item) => item?.innerText || item?.textContent || ''));
    }
    const id = normalizeText(node?.id || node?.getAttribute?.('id') || '');
    if (id) {
      const doc = node.ownerDocument;
      labels.push(...Array.from(doc?.querySelectorAll?.('label[for="' + id.replace(/"/g, '\\"') + '"]') || []).map((item) => item?.innerText || item?.textContent || ''));
    }
  } catch {
    // Ignore label lookup failures.
  }
  return labels.map(normalizeText).filter(Boolean).join(' ');
};
const readElementValueText = (node) => {
  if (!node) return '';
  const tag = normalizeText(node.tagName || '').toLowerCase();
  const type = normalizeText(node.type || node.getAttribute?.('type') || '').toLowerCase();
  const parts = [];
  if (tag === 'select') {
    parts.push(...Array.from(node.selectedOptions || []).map((option) => [option.textContent, option.value].map(normalizeText).filter(Boolean).join(' ')));
  } else if (tag === 'input' && type === 'file') {
    parts.push(...Array.from(node.files || []).map((file) => normalizeText(file?.name || '')));
    parts.push(normalizeText(String(node.value || '').split(/[\\/]/g).pop() || node.value || ''));
  } else if (tag === 'input' && (type === 'checkbox' || type === 'radio')) {
    if (node.checked) {
      parts.push(node.value, node.getAttribute?.('value') || '', readAssociatedLabels(node));
    }
  } else if ('value' in node) {
    parts.push(node.value, node.getAttribute?.('value') || '');
  }
  parts.push(
    node.getAttribute?.('data-value') || '',
    node.getAttribute?.('title') || '',
    node.getAttribute?.('aria-label') || '',
    node.textContent || '',
  );
  return parts.map(normalizeText).filter(Boolean).join(' ');
};
const findFieldScope = (node) => {
  if (!node) return null;
  try {
    return node.closest?.('[data-field], [data-field-key], [data-name], [role="group"], tr, li, section, article, form, .form-item, .field, .row, .cell, .item, .control, .attachment, .upload') || node.parentElement || node;
  } catch {
    return node.parentElement || node;
  }
};
const readFieldScopeText = (node) => {
  const scope = findFieldScope(node);
  return [
    readAssociatedLabels(node),
    readElementValueText(node),
    scope?.innerText || scope?.textContent || '',
  ].map(normalizeText).filter(Boolean).join(' ');
};
const cssEscape = (value) => {
  try {
    return window.CSS?.escape ? window.CSS.escape(value) : value.replace(/["\\]/g, '\\$&');
  } catch {
    return value;
  }
};
const collectTargetNodes = (doc, field) => {
  const nodes = [];
  const add = (items) => {
    for (const item of items || []) {
      if (item && !nodes.includes(item)) nodes.push(item);
    }
  };
  add(safeQueryAll(doc, field.readbackPath));
  add(safeQueryAll(doc, field.selector));
  if (field.id) add(safeQueryAll(doc, '#' + cssEscape(field.id)));
  if (field.name) add(safeQueryAll(doc, '[name="' + cssEscape(field.name) + '"]'));
  if (field.label) {
    const labelNodes = Array.from(doc.querySelectorAll('label, [aria-label], [title], th, td, dt, dd, div, span, li')).slice(0, 3000);
    for (const labelNode of labelNodes) {
      const labelText = normalizeText(labelNode.getAttribute?.('aria-label') || labelNode.getAttribute?.('title') || labelNode.innerText || labelNode.textContent || '');
      if (!labelText || !compactText(labelText).includes(compactText(field.label))) continue;
      const forId = normalizeText(labelNode.getAttribute?.('for') || '');
      if (forId) add(safeQueryAll(doc, '#' + cssEscape(forId)));
      add(Array.from(labelNode.querySelectorAll?.('input, textarea, select, [data-value], [contenteditable="true"]') || []));
      const scope = findFieldScope(labelNode);
      add(Array.from(scope?.querySelectorAll?.('input, textarea, select, [data-value], [contenteditable="true"]') || []));
      if (scope) add([scope]);
    }
  }
  return nodes.slice(0, 80);
};
const fieldValuesMatchText = (field, text) => {
  const normalized = normalizeText(text);
  const compact = compactText(normalized);
  return Boolean(normalized) && field.values.every((value) => {
    const expected = normalizeText(value);
    const expectedCompact = compactText(expected);
    return normalized.includes(expected) || (compact && expectedCompact && compact.includes(expectedCompact));
  });
};
const findNearLabelSnippet = (pageText, field) => {
  const label = normalizeText(field.label || '');
  if (!label) return null;
  const text = normalizeText(pageText);
  const labelIndex = compactText(text).indexOf(compactText(label));
  if (labelIndex < 0) return null;
  const directIndex = text.indexOf(label);
  const start = Math.max(0, (directIndex >= 0 ? directIndex : labelIndex) - 120);
  const end = Math.min(text.length, (directIndex >= 0 ? directIndex : labelIndex) + label.length + 520);
  const snippet = text.slice(start, end);
  return fieldValuesMatchText(field, snippet) ? snippet : null;
};
const documents = [];
const visitWindow = (targetWindow) => {
  try {
    const doc = targetWindow?.document;
    if (doc && !documents.includes(doc)) {
      documents.push(doc);
      const frames = Array.from(targetWindow.frames || []);
      for (const frame of frames) {
        visitWindow(frame);
      }
    }
  } catch {
    // Ignore cross-origin frames.
  }
};
visitWindow(window);
const evidence = [];
const seen = new Set();
const addEvidence = (source, value, url) => {
  const text = normalizeText(value);
  if (!text) return;
  for (const id of recordIds) {
    if (!id || !text.includes(id)) continue;
    const key = source + '|' + id + '|' + text.slice(0, 200);
    if (seen.has(key)) continue;
    seen.add(key);
    evidence.push({ source, recordId: id, text: text.slice(0, 240), url: normalizeText(url) || undefined });
  }
};
for (const doc of documents) {
  addEvidence('document.url', doc.location?.href || '');
  addEvidence('document.title', doc.title || '', doc.location?.href || '');
  addEvidence('document.text', doc.body?.innerText || doc.documentElement?.innerText || '', doc.location?.href || '');
  const nodes = Array.from(doc.querySelectorAll('a[href], form[action], input, textarea, select, [data-id], [data-key], [data-value], [title], [aria-label]')).slice(0, 5000);
  for (const node of nodes) {
    addEvidence('element.text', node.textContent || '', doc.location?.href || '');
    addEvidence('element.value', node.value || node.getAttribute?.('value') || '', doc.location?.href || '');
    addEvidence('element.href', node.href || node.getAttribute?.('href') || '', doc.location?.href || '');
    addEvidence('element.action', node.action || node.getAttribute?.('action') || '', doc.location?.href || '');
    addEvidence('element.title', node.getAttribute?.('title') || '', doc.location?.href || '');
    addEvidence('element.ariaLabel', node.getAttribute?.('aria-label') || '', doc.location?.href || '');
    addEvidence('element.dataset', JSON.stringify(node.dataset || {}), doc.location?.href || '');
  }
}
const matchedRecordIds = Array.from(new Set(evidence.map((item) => item.recordId).filter(Boolean)));
const exists = matchedRecordIds.length > 0;
const fieldReadbackEvidence = [];
const fieldReadbackPaths = {};
if (expectedFields.length > 0) {
  const seenFieldEvidence = new Set();
  for (const doc of documents) {
    const pageText = normalizeText(doc.body?.innerText || doc.documentElement?.innerText || '');
    for (const field of expectedFields) {
      const candidateNodes = collectTargetNodes(doc, field);
      let matched = false;
      for (const node of candidateNodes) {
        const text = readFieldScopeText(node);
        if (!fieldValuesMatchText(field, text)) continue;
        const source = node === doc.body || node === doc.documentElement
          ? 'document.target'
          : 'field.target';
        const path = field.readbackPath || field.selector || field.id || field.name || field.label || source;
        const key = field.fieldKey + '|' + source + '|' + path + '|' + field.value;
        if (seenFieldEvidence.has(key)) {
          matched = true;
          break;
        }
        seenFieldEvidence.add(key);
        fieldReadbackEvidence.push({
          fieldKey: field.fieldKey,
          label: field.label,
          value: field.value,
          values: field.values,
          source,
          path,
          controlType: field.controlType,
          text: text.slice(0, 600),
          url: normalizeText(doc.location?.href || ''),
        });
        fieldReadbackPaths[field.fieldKey] = path;
        matched = true;
        break;
      }
      if (matched || !pageText) continue;

      const nearLabelSnippet = findNearLabelSnippet(pageText, field);
      const fallbackSource = nearLabelSnippet
        ? 'document.text.near_label'
        : isComplexExpectedField(field)
          ? ''
          : 'document.text';
      const fallbackText = nearLabelSnippet || pageText;
      if (!fallbackSource || !fieldValuesMatchText(field, fallbackText)) continue;
      const firstValueIndex = pageText.indexOf(field.values[0] || field.value);
      const snippet = nearLabelSnippet || pageText.slice(
        Math.max(0, firstValueIndex - 80),
        Math.min(pageText.length, firstValueIndex + field.value.length + 80),
      );
      const key = field.fieldKey + '|' + fallbackSource + '|' + field.value;
      if (seenFieldEvidence.has(key)) continue;
      seenFieldEvidence.add(key);
      fieldReadbackEvidence.push({
        fieldKey: field.fieldKey,
        label: field.label,
        value: field.value,
        values: field.values,
        source: fallbackSource,
        path: fallbackSource,
        controlType: field.controlType,
        text: snippet.slice(0, 600),
        url: normalizeText(doc.location?.href || ''),
      });
      fieldReadbackPaths[field.fieldKey] = fallbackSource;
    }
  }
}
const status = exists ? (completionKind === 'submitted' ? 'submitted' : 'draft_saved') : 'not_found';
return {
  status,
  exists,
  found: exists,
  recordExists: exists,
  businessRecordExists: exists,
  businessRecordIds: matchedRecordIds,
  businessRecordId: matchedRecordIds[0] || '',
  submissionId: matchedRecordIds[0] || '',
  message: exists ? 'business record read back from business page' : 'business record id not found on current business page',
  readbackEvidence: evidence.slice(0, Number(options.maxEvidence || 20)),
  fieldReadbackEvidence: fieldReadbackEvidence.slice(0, Number(options.maxFieldEvidence || 50)),
  fieldReadbackPaths,
  readbackPageUrl: normalizeText(window.location?.href || ''),
};
`.trim();

export class BrowserEvaluateBuiltinRegistry {
  resolve(step: PageStepDefinition) {
    switch (step.builtin) {
      case 'capture_form_submit':
        return CAPTURE_FORM_SUBMIT_SCRIPT;
      case 'verify_business_record_readback':
        return VERIFY_BUSINESS_RECORD_READBACK_SCRIPT;
      default:
        throw new Error(`Unsupported browser evaluate builtin: ${String(step.builtin || '')}`);
    }
  }
}
