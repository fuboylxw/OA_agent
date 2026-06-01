import * as vm from 'vm';
import { BrowserEvaluateBuiltinRegistry } from './browser-evaluate-builtin-registry';

describe('BrowserEvaluateBuiltinRegistry', () => {
  it('returns a syntactically valid capture_form_submit script without component-library hardcoded selectors', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'capture_form_submit',
    } as any);

    expect(() => new vm.Script(`(async function () {\n${script}\n})`)).not.toThrow();
    expect(script).not.toContain('cap4-');
    expect(script).not.toContain('.cap-field');
    expect(script).toContain('isAttachmentLikeElement');
    expect(script).toContain('isChoiceLikeElement');
    expect(script).toContain('findSemanticFieldRoot');
    expect(script).toContain('resolveRangeFieldAlternativeTarget');
    expect(script).toContain('looksLikeDateBoundaryLabel');
    expect(script).toContain('collectTargetSemanticHints');
    expect(script).toContain('normalizeTemporalFamilyLabel');
    expect(script).toContain('withResolutionTargetHints');
    expect(script).toContain('normalizeComparableLabel');
    expect(script).toContain('labelsRoughlyMatch');
    expect(script).toContain('findBindingContainer');
    expect(script).toContain('pickBestResolvedElementCandidate');
    expect(script).toContain('pickBestCapturedRequest');
    expect(script).toContain('submitCaptureCandidates');
    expect(script).toContain('submitCaptureEvents');
    expect(script).toContain('createSyntheticSubmitCandidates');
    expect(script).toContain('postActionSignals');
    expect(script).toContain('postSubmitSignals');
    expect(script).toContain('snapshotPostSubmitSignalCandidates');
    expect(script).toContain('snapshotFeedbackSignals');
    expect(script).toContain('isLikelyFeedbackText');
    expect(script).toContain('feedback_signal_scan');
    expect(script).toContain('nonTerminalGraceMs');
    expect(script).toContain('priorFilledFields');
    expect(script).toContain('priorFieldOutcomes');
    expect(script).toContain('priorFieldOutcomeEntries');
    expect(script).toContain('isFieldAlreadySatisfied');
    expect(script).toContain('revertSupersededFieldTargets');
    expect(script).toContain('restoreElementValue');
    expect(script).toContain('runtimeLimits');
    expect(script).toContain('collectLimitedMatches');
    expect(script).toContain('fillBudgetExceeded');
    expect(script).toContain('pre_trigger_synthetic_candidates');
    expect(script).toContain('triggerPolicy');
    expect(script).toContain('pre_trigger_synthetic_candidate');
    expect(script).toContain('normalizeCompletionKind');
    expect(script).toContain('isCompletionIntentCompatible');
    expect(script).toContain('completionIntentMismatch');
    expect(script).toContain('activeTriggerContext');
    expect(script).toContain('triggerCompletionKind');
    expect(script).toContain('triggerIntentText');
    expect(script).toContain('readTriggerCandidateIntentText');
    expect(script).toContain('scoreTriggerElementCandidate');
    expect(script).toContain('isInteractiveTrigger');
    expect(script).toContain('descendantTriggerControls');
    expect(script).toContain('rootDocumentTriggerScoreBoost');
    expect(script).toContain('isTriggerCandidateCompletionCompatible');
    expect(script).toContain('inferFeedbackRepairHints');
    expect(script).toContain('feedback_driven_repair');
    expect(script).toContain('feedback_repair_retry_capture');
    expect(script).toContain('formatTemporalRepairValue');
    expect(script).toContain('resolveFeedbackRepairTarget');
    expect(script).toContain('findPriorFieldOutcomeForHint');
    expect(script).toContain('prior_field_outcome');
    expect(script).toContain('readTemporalFormatHint');
    expect(script).toContain('recordNativeDialog');
    expect(script).toContain('captureNativeDialogSignals');
    expect(script).toContain('currentWindow.alert = function');
    expect(script).toContain('__uniflowNativeDialogRestore');
    expect(script).toContain('stubNonTerminalNetwork');
    expect(script).toContain('allowRealNonTerminalNetwork');
    expect(script).toContain('shouldPassThroughNonTerminalByDefault');
    expect(script).toContain("addEventListener?.('submit'");
    expect(script).toContain('form.submit_event');
    expect(script).toContain('preventDefault?.()');
    expect(script).not.toMatch(/Array\.from\([^)]*querySelectorAll/u);
  });

  it('returns a syntactically valid verify_business_record_readback script', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'verify_business_record_readback',
    } as any);

    expect(() => new vm.Script(`(async function () {\n${script}\n})`)).not.toThrow();
  });

  it('guards against unsafe pseudo submit targets when ranking captured requests', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'capture_form_submit',
    } as any);

    expect(script).toContain('isUnsafeCapturedAction');
    expect(script).toContain("normalized.startsWith('javascript:')");
    expect(script).toContain("normalized === '#'");
    expect(script).toContain('rankCapturedRequests');
  });

  it('keeps capture timeout below the outer browser step timeout', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'capture_form_submit',
    } as any);

    expect(script).toContain('configuredCaptureTimeoutMs');
    expect(script).toContain('stepTimeoutBudgetMs');
    expect(script).toContain('timeoutSafetyMarginMs');
    expect(script).toContain('outerSafeTimeoutMs');
    expect(script).not.toContain("options.capture?.timeoutMs || context.step?.timeoutMs || 10000");
  });

  it('defaults capture_form_submit to click-first instead of snapshot-first', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'capture_form_submit',
    } as any);

    expect(script).toContain("options.capture?.triggerPolicy || 'click_first'");
    expect(script).not.toContain("options.capture?.triggerPolicy || 'snapshot_first'");
  });

  it('does not fall back to synthetic candidates after a clicked trigger without a real captured request', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'capture_form_submit',
    } as any);

    expect(script).toContain('clicked_runtime_requires_real_candidate');
    expect(script).toContain('Clicked submit trigger did not yield a real terminal submit candidate');
    expect(script).toContain('submitCaptureFailure');
    expect(script).not.toContain("throw new Error('Clicked submit trigger did not yield a real terminal submit candidate')");
  });

  it('does not force completion-incompatible trigger attribute candidates to terminal', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'capture_form_submit',
    } as any);

    expect(script).toContain('completionIntentMismatch');
    expect(script).toContain('terminalLike,');
    expect(script).not.toContain('terminalLike: terminalLike || true');
  });

  it('lets non-terminal programmatic form submissions continue in click-first capture mode', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'capture_form_submit',
    } as any);

    expect(script).toContain("const matched = recordSubmission(this, 'form.submit');");
    expect(script).toContain('if (matched || stubNonTerminalNetwork)');
    expect(script).toContain('return originalSubmit.call(this);');
  });

  it('treats explicit non-terminal save/update actions as non-terminal without raw body keyword guessing', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'capture_form_submit',
    } as any);

    const terminalFunctionStart = script.indexOf('const isLikelyTerminalSubmitRecord =');
    const saveOrUpdateIndex = script.indexOf("if (/saveorupdate/i.test(action))", terminalFunctionStart);
    const actionIntentIndex = script.indexOf('readRequestActionIntentText(record)', saveOrUpdateIndex);
    expect(saveOrUpdateIndex).toBeGreaterThan(0);
    expect(actionIntentIndex).toBeGreaterThan(0);
    expect(saveOrUpdateIndex).toBeLessThan(actionIntentIndex);
    expect(script).not.toContain("if (/(savedraft|submit|send|approve|apply|startworkflow|startprocess)/i.test(rawBody))");
  });

  it('does not let trigger text promote pre-terminal validation requests into terminal candidates', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'capture_form_submit',
    } as any);

    expect(script).toContain('isPreTerminalRequestIntent');
    expect(script).toContain('record?.triggerLabel');
    expect(script).toContain('readRequestActionIntentText');
    const requestIntentFunction = script.slice(
      script.indexOf('const readRequestActionIntentText ='),
      script.indexOf('const isPreTerminalRequestIntent ='),
    );
    expect(requestIntentFunction).not.toContain('triggerLabel');
    expect(requestIntentFunction).not.toContain('triggerIntentText');
    expect(script).toContain('check|validate|verify|preview|precheck|before|lock|canuse');
    expect(script).toContain('pickBestTerminalCapturedRequest');
  });

  it('penalizes non-leaf trigger containers when exact trigger text belongs to a descendant control', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'capture_form_submit',
    } as any);

    expect(script).toContain('ownExactMatch');
    expect(script).toContain('descendantTriggerControls > 0 && !ownExactMatch');
    expect(script).toContain('score -= 180');
  });

  it('prefers a trigger control own visible text before semantic field labels', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'capture_form_submit',
    } as any);

    expect(script).toContain('readOwnActionElementLabel');
    expect(script).toContain("tagName === 'button'");
    expect(script).toContain("tagName === 'a'");
    expect(script).toContain('ownActionLabel');
    expect(script.indexOf('const ownActionLabel = readOwnActionElementLabel(element);')).toBeLessThan(
      script.indexOf('const fieldRoot = findSemanticFieldRoot(element);'),
    );
  });

  it('keeps verify_business_record_readback able to validate multi-value expected fields', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'verify_business_record_readback',
    } as any);

    expect(script).toContain("Array.isArray(field?.value)");
    expect(script).toContain(".split(/[ ,\\n，、;；]/g".replace(' ', ''));
    expect(script).toContain('collectTargetNodes(doc, field)');
    expect(script).toContain('fieldValuesMatchText(field, text)');
    expect(script).toContain('document.text.near_label');
    expect(script).toContain('isComplexExpectedField(field)');
    expect(script).toContain("'field.target'");
  });

  it('keeps range field fallback constrained to matching boundary labels', () => {
    const registry = new BrowserEvaluateBuiltinRegistry();
    const script = registry.resolve({
      type: 'evaluate',
      builtin: 'capture_form_submit',
    } as any);

    expect(script).toContain('boundaryMatches.length === 0');
    expect(script).toContain('hasFamilyContextMatch && siblings.length >= 2');
    expect(script).toContain('boundaryMatches.length === 0 && !hasFamilyContextMatch');
    expect(script).toContain('looksLikeDateBoundaryLabel');
    expect(script).toContain('collectTargetSemanticHints');
    expect(script).toContain('normalizeTemporalFamilyLabel');
    const resolveNamedElementStart = script.indexOf('const resolveNamedElement =');
    expect(script.indexOf('resolveRangeFieldAlternativeTarget(documents, target)', resolveNamedElementStart)).toBeLessThan(
      script.indexOf('pickBestResolvedElementCandidate(documents, target', resolveNamedElementStart),
    );
  });
});
