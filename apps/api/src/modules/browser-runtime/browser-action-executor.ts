import type {
  BrowserSnapshotElement,
  PageStepDefinition,
  RuntimeFieldReadbackContract,
  RuntimeFieldWriteContract,
} from '@uniflow/shared-types';
import type { PageFlowExecutedStep } from '../adapter-runtime/page-flow-executor';
import { BrowserSecurityPolicy } from './browser-security-policy';
import { ElementRefCache } from './element-ref-cache';
import type { BrowserEngineAdapter } from './browser-engine-adapter';
import type { BrowserObservedFieldState } from './browser-runtime.types';
import type { BrowserSessionRecord, BrowserTabRecord } from './browser-runtime.types';
import { BrowserEvaluateBuiltinRegistry } from './browser-evaluate-builtin-registry';
import {
  detectAuthCredentialFieldKind,
  resolveAuthCredentialValue,
} from '../common/auth-field.util';

interface BrowserStepExecutionOptions {
  stepTimeoutMs?: number;
}

export class BrowserActionExecutor {
  private readonly evaluateBuiltins = new BrowserEvaluateBuiltinRegistry();

  constructor(
    private readonly engine: BrowserEngineAdapter,
    private readonly refCache: ElementRefCache,
    private readonly securityPolicy: BrowserSecurityPolicy,
  ) {}

  async executeStep(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
    step: PageStepDefinition,
    index: number,
    snapshotId: string | undefined,
    options: BrowserStepExecutionOptions = {},
  ): Promise<{
    stepResult: PageFlowExecutedStep;
    extractedValues?: Record<string, any>;
    refreshSnapshot: boolean;
  }> {
    const resolvedStep = this.interpolateStep(step, tab.payload);
    this.securityPolicy.assertStepAllowed(resolvedStep);
    const value = this.resolveValue(resolvedStep, tab.payload);
    if (this.shouldSkipFieldStep(resolvedStep, tab, value)) {
      return {
        stepResult: this.buildStepResult(resolvedStep, index, snapshotId, undefined, undefined, 'skipped'),
        refreshSnapshot: false,
      };
    }
    this.assertRequiredFieldValue(resolvedStep, tab, value);
    const element = this.requiresElement(resolvedStep.type)
      ? this.resolveElement(session.sessionId, tab.tabId, resolvedStep, tab)
      : undefined;
    const effectiveAction = this.resolveEffectiveAction(resolvedStep, element, value);
    let extractedValues: Record<string, any> | undefined;
    let fieldOutcome: NonNullable<PageFlowExecutedStep['fieldOutcome']> | undefined;

    try {
      switch (effectiveAction) {
        case 'goto':
          await this.engine.navigate(
            session,
            tab,
            this.resolveUrl(resolvedStep, tab),
            this.resolveStepTimeoutMs(resolvedStep, options.stepTimeoutMs),
          );
          break;
        case 'wait':
          await this.engine.stabilize(session, tab, resolvedStep.timeoutMs ?? options.stepTimeoutMs);
          break;
        case 'input':
          fieldOutcome = this.attachFieldOutcomeContext(
            await this.engine.input(session, tab, element, value) || undefined,
            resolvedStep,
            element,
          );
          break;
        case 'select':
          fieldOutcome = this.attachFieldOutcomeContext(
            await this.engine.select(session, tab, element, value) || undefined,
            resolvedStep,
            element,
          );
          break;
        case 'click':
          await this.engine.click(session, tab, element, resolvedStep.target);
          break;
        case 'upload':
          fieldOutcome = this.attachFieldOutcomeContext(
            await this.engine.upload(session, tab, element, value) || undefined,
            resolvedStep,
            element,
          );
          if (resolvedStep.fieldKey) {
            const filledFields = (
              tab.extractedValues.filledFields
              && typeof tab.extractedValues.filledFields === 'object'
              && !Array.isArray(tab.extractedValues.filledFields)
            )
              ? tab.extractedValues.filledFields as Record<string, any>
              : {};
            filledFields[resolvedStep.fieldKey] = true;
            if (element?.label) {
              filledFields[element.label] = true;
            }
            tab.extractedValues.filledFields = filledFields;
          }
          break;
        case 'extract': {
          const extracted = await this.engine.extract(session, tab, element);
          const key = resolvedStep.fieldKey || 'lastExtracted';
          extractedValues = {
            [key]: extracted,
          };
          break;
        }
        case 'evaluate': {
          const evaluationScript = resolvedStep.script?.trim()
            || this.evaluateBuiltins.resolve(resolvedStep);
          const evaluated = await this.engine.evaluate(
            session,
            tab,
            evaluationScript,
            this.buildEvaluateContext(tab, resolvedStep, value),
          );
          extractedValues = this.normalizeEvaluateOutput(
            resolvedStep,
            evaluated,
            tab.extractedValues,
          );
          break;
        }
        case 'download': {
          const downloaded = await this.engine.download(session, tab, element);
          tab.artifacts.lastDownload = downloaded;
          break;
        }
        case 'screenshot': {
          const screenshot = await this.engine.screenshot(session, tab);
          tab.artifacts.lastScreenshot = screenshot;
          break;
        }
        default:
          throw new Error(`Unsupported browser step type: ${resolvedStep.type}`);
      }
    } catch (error: any) {
      this.recordStepFailureEvidence(tab, resolvedStep, element, effectiveAction, error);
      throw error;
    }

    const postStepStabilizeTimeoutMs = this.resolvePostStepStabilizeTimeoutMs(resolvedStep, options.stepTimeoutMs);
    await this.engine.stabilize(session, tab, postStepStabilizeTimeoutMs);
    if (fieldOutcome) {
      fieldOutcome = await this.enrichFieldOutcomeWithReadback(
        session,
        tab,
        element,
        resolvedStep,
        value,
        fieldOutcome,
        effectiveAction,
      );
      this.recordResolvedFieldOutcome(tab, fieldOutcome);
    }
    if (extractedValues) {
      Object.assign(tab.extractedValues, extractedValues);
    }
    const stepResult = this.buildStepResult(resolvedStep, index, snapshotId, element, value, 'executed');
    if (fieldOutcome) {
      stepResult.fieldOutcome = fieldOutcome;
    }

    return {
      stepResult,
      extractedValues,
      refreshSnapshot: resolvedStep.type !== 'wait',
    };
  }

  private resolveStepTimeoutMs(step: Pick<PageStepDefinition, 'timeoutMs'>, fallbackTimeoutMs?: number) {
    const stepTimeout = Number(step.timeoutMs);
    if (Number.isFinite(stepTimeout) && stepTimeout > 0) {
      return Math.max(1000, Math.min(Math.round(stepTimeout), 120000));
    }
    const fallback = Number(fallbackTimeoutMs);
    if (Number.isFinite(fallback) && fallback > 0) {
      return Math.max(1000, Math.min(Math.round(fallback), 120000));
    }
    return 30000;
  }

  private resolvePostStepStabilizeTimeoutMs(
    step: PageStepDefinition,
    fallbackTimeoutMs?: number,
  ) {
    if (step.type === 'evaluate') {
      const optionTimeout = Number((step.options as Record<string, any> | undefined)?.postEvaluateStabilizeMs);
      if (Number.isFinite(optionTimeout) && optionTimeout >= 0) {
        return Math.max(0, Math.min(Math.round(optionTimeout), 10000));
      }

      return 1000;
    }

    const stepTimeout = Number(step.timeoutMs);
    if (Number.isFinite(stepTimeout) && stepTimeout > 0) {
      return Math.max(1000, Math.min(Math.round(stepTimeout), 120000));
    }

    return undefined;
  }

  private resolveElement(
    sessionId: string,
    tabId: string,
    step: PageStepDefinition,
    tab: BrowserTabRecord,
  ) {
    const element = this.refCache.resolveElement(sessionId, tabId, step);
    if (!element) {
      if (
        step.selector
        || step.target?.kind === 'selector'
        || step.target?.kind === 'text'
        || step.target?.kind === 'upload'
      ) {
        return this.buildAdHocElement(step, tab);
      }
      throw new Error(`Unable to resolve target for step ${step.type}`);
    }
    if (this.shouldFallbackToAdHocElement(step, element)) {
      return this.buildAdHocElement(step, tab);
    }
    return element;
  }

  private shouldFallbackToAdHocElement(step: PageStepDefinition, element: BrowserSnapshotElement) {
    switch (step.type) {
      case 'input':
        return !['input', 'textarea'].includes(element.role);
      case 'select':
        return !['select', 'radio', 'checkbox'].includes(element.role);
      case 'upload':
        return !['upload', 'button', 'input'].includes(element.role);
      default:
        return false;
    }
  }

  private resolveValue(step: PageStepDefinition, payload: Record<string, any>) {
    if (step.fieldKey) {
      const authKind = detectAuthCredentialFieldKind({
        key: step.fieldKey,
        label: step.target?.label,
        description: step.description,
      });
      const authValue = authKind
        ? resolveAuthCredentialValue(authKind, payload.auth)
        : undefined;
      return payload.formData?.[step.fieldKey]
        ?? authValue
        ?? payload[step.fieldKey]
        ?? payload.attachments?.find((attachment: any) =>
          attachment.fieldKey === step.fieldKey || attachment.filename === step.value,
        );
    }
    return step.value;
  }

  private hasUploadPayload(value: any): boolean {
    if (value === null || value === undefined || value === '') {
      return false;
    }
    if (Array.isArray(value)) {
      return value.some((item) => this.hasUploadPayload(item));
    }
    if (Buffer.isBuffer(value) || value instanceof Uint8Array || value instanceof ArrayBuffer) {
      return true;
    }
    if (typeof value === 'string') {
      return value.trim().length > 0 && /^(\/|[A-Za-z]:[\\/]|\.{1,2}[\\/])/.test(value.trim());
    }
    if (typeof value !== 'object') {
      return false;
    }
    return Boolean(
      value.buffer
      || value.content
      || value.contentBase64
      || value.path
      || value.filePath,
    );
  }

  private isRequiredUploadStep(step: PageStepDefinition, tab: BrowserTabRecord) {
    return this.isRequiredFieldStep(step, tab);
  }

  private isRequiredFieldStep(step: PageStepDefinition, tab: BrowserTabRecord) {
    const fieldKey = String(step.fieldKey || '').trim();
    if (!fieldKey) {
      return false;
    }
    const fields = Array.isArray(tab.flow?.fields) ? tab.flow.fields : [];
    const field = fields.find((item: any) => String(item?.key || '').trim() === fieldKey);
    return field?.required === true;
  }

  private resolveUploadFieldLabel(step: PageStepDefinition) {
    return String(step.target?.label || step.target?.value || step.description || step.fieldKey || '附件').trim();
  }

  private resolveFieldLabel(step: PageStepDefinition, tab: BrowserTabRecord) {
    const fieldKey = String(step.fieldKey || '').trim();
    if (!fieldKey) {
      return String(step.target?.label || step.target?.value || step.description || '字段').trim();
    }
    const fields = Array.isArray(tab.flow?.fields) ? tab.flow.fields : [];
    const field = fields.find((item: any) => String(item?.key || '').trim() === fieldKey);
    return String(
      field?.label
      || step.target?.label
      || step.target?.value
      || step.description
      || fieldKey
      || '字段',
    ).trim();
  }

  private shouldSkipFieldStep(
    step: PageStepDefinition,
    tab: BrowserTabRecord,
    value: any,
  ) {
    if (!step.fieldKey || !['input', 'select', 'upload'].includes(step.type)) {
      return false;
    }
    if (step.type === 'upload') {
      return !this.hasUploadPayload(value) && !this.isRequiredUploadStep(step, tab);
    }
    return this.isEmptyFieldRuntimeValue(value) && !this.isRequiredFieldStep(step, tab);
  }

  private assertRequiredFieldValue(
    step: PageStepDefinition,
    tab: BrowserTabRecord,
    value: any,
  ) {
    if (!step.fieldKey || !['input', 'select', 'upload'].includes(step.type)) {
      return;
    }
    if (step.type === 'upload') {
      if (!this.hasUploadPayload(value) && this.isRequiredUploadStep(step, tab)) {
        throw new Error(`缺少必传附件：${this.resolveUploadFieldLabel(step)}`);
      }
      return;
    }
    if (this.isEmptyFieldRuntimeValue(value) && this.isRequiredFieldStep(step, tab)) {
      throw new Error(`缺少必填字段：${this.resolveFieldLabel(step, tab)}`);
    }
  }

  private isEmptyFieldRuntimeValue(value: any) {
    if (value === undefined || value === null) {
      return true;
    }
    if (Array.isArray(value)) {
      return value.length === 0 || value.every((item) => this.isEmptyFieldRuntimeValue(item));
    }
    if (typeof value === 'string') {
      return value.trim().length === 0;
    }
    return false;
  }

  private resolveUrl(step: PageStepDefinition, tab: BrowserTabRecord) {
    const candidate = step.target?.kind === 'url'
      ? step.target.value
      : step.value || step.selector || tab.ticket.jumpUrl || tab.flow.platform?.entryUrl || tab.url;
    return this.securityPolicy.sanitizeUrl(candidate);
  }

  private interpolateStep(step: PageStepDefinition, payload: Record<string, any>): PageStepDefinition {
    return {
      ...step,
      selector: this.interpolateTemplate(step.selector, payload),
      value: this.interpolateTemplate(step.value, payload),
      script: this.interpolateTemplate(step.script, payload),
      options: this.interpolateValue(step.options, payload),
      target: step.target
        ? {
            ...step.target,
            value: this.interpolateTemplate(step.target.value, payload) || step.target.value,
            label: this.interpolateTemplate(step.target.label, payload) || step.target.label,
          }
        : undefined,
    };
  }

  private interpolateTemplate(value: string | undefined, payload: Record<string, any>) {
    if (!value || !value.includes('{{')) {
      return value;
    }

    return value.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, rawPath) => {
      const path = String(rawPath || '').trim();
      const resolved = this.getPayloadValue(payload, path);
      return resolved === undefined || resolved === null ? '' : String(resolved);
    });
  }

  private interpolateValue(value: any, payload: Record<string, any>): any {
    if (typeof value === 'string') {
      return this.interpolateTemplate(value, payload);
    }

    if (!value || typeof value !== 'object') {
      return value;
    }

    if (Array.isArray(value)) {
      return value.map((item) => this.interpolateValue(item, payload));
    }

    return Object.fromEntries(
      Object.entries(value).map(([key, current]) => [key, this.interpolateValue(current, payload)]),
    );
  }

  private getPayloadValue(payload: Record<string, any>, path: string) {
    return this.getNestedValue(payload, path) ?? this.getNestedValue(payload.formData || {}, path);
  }

  private getNestedValue(value: Record<string, any>, path: string) {
    return path.split('.').reduce<any>((current, key) => current?.[key], value);
  }

  private buildAdHocElement(step: PageStepDefinition, tab: BrowserTabRecord): BrowserSnapshotElement {
    const runtimeRegionId = this.readRuntimeString(step, 'preferredRegionId');
    const preferredFrameUrl = this.readRuntimeString(step, 'preferredFrameUrl');
    const runtimeLocatorHints = this.readRuntimeStringArray(step, 'locatorHintTexts');
    const interactionProtocol = this.readRuntimeString(step, 'interactionProtocol');
    const readbackProtocol = this.readRuntimeString(step, 'readbackProtocol');
    const interactionDigest = this.readRuntimeRecord(step, 'interactionDigest');
    const flowFields = Array.isArray(tab.flow?.fields) ? tab.flow.fields : [];
    const flowField = step.fieldKey
      ? flowFields.find((item: any) => String(item?.key || '').trim() === String(step.fieldKey || '').trim())
      : null;
    const semanticHints = Array.from(new Set([
      String(flowField?.label || '').trim(),
      String(flowField?.description || '').trim(),
      String(step.target?.description || '').trim(),
      ...runtimeLocatorHints,
    ].filter(Boolean)));
    const targetHints = [
      ...(step.target ? [step.target] : []),
      ...(interactionProtocol
        ? [{
            kind: 'text' as const,
            value: interactionProtocol,
            label: interactionProtocol,
            description: 'runtime_interaction_protocol',
          }]
        : []),
      ...(readbackProtocol
        ? [{
            kind: 'text' as const,
            value: readbackProtocol,
            label: readbackProtocol,
            description: 'runtime_readback_protocol',
          }]
        : []),
      ...(Array.isArray(interactionDigest?.requestedChoices)
        ? interactionDigest.requestedChoices
            .map((value: unknown) => String(value || '').trim())
            .filter(Boolean)
            .map((value: string) => ({
              kind: 'text' as const,
              value,
              label: value,
              description: 'runtime_digest_choice',
            }))
        : []),
      ...(Array.isArray(interactionDigest?.inputFiles)
        ? interactionDigest.inputFiles
            .map((value: unknown) => String(value || '').trim())
            .filter(Boolean)
            .map((value: string) => ({
              kind: 'text' as const,
              value,
              label: value,
              description: 'runtime_digest_upload',
            }))
        : []),
      ...(String(interactionDigest?.requestFieldName || '').trim()
        ? [{
            kind: 'text' as const,
            value: String(interactionDigest?.requestFieldName || '').trim(),
            label: String(interactionDigest?.requestFieldName || '').trim(),
            description: 'runtime_digest_request_field',
          }]
        : []),
      ...semanticHints
        .filter((value) => value !== step.target?.label && value !== step.target?.value)
        .map((value) => ({
          kind: 'text' as const,
          value,
          label: value,
          description: runtimeLocatorHints.includes(value)
            ? 'runtime_locator_hint'
            : 'semantic_field_hint',
        })),
      ...(preferredFrameUrl
        ? [{
            kind: 'url',
            value: preferredFrameUrl,
            label: 'scope:frame',
          } as const]
        : []),
    ];

    return {
      ref: `adhoc-${step.fieldKey || step.type}`,
      role: this.resolvePreferredElementRole(step) || this.mapStepRole(step),
      selector: step.target?.kind === 'selector'
        ? step.target.value
        : (step.target?.kind === 'upload' ? step.target.value : step.selector),
      fieldKey: step.fieldKey,
      label: step.target?.label || String(flowField?.label || '').trim() || step.target?.value || step.description,
      text: step.target?.kind === 'text' || step.target?.kind === 'upload'
        ? step.target.value
        : undefined,
      regionId: runtimeRegionId,
      targetHints: targetHints.length > 0 ? targetHints : undefined,
    };
  }

  private mapStepRole(step: PageStepDefinition): BrowserSnapshotElement['role'] {
    switch (step.type) {
      case 'click':
        return 'button';
      case 'input':
        return 'input';
      case 'select':
        return 'select';
      case 'upload':
        return 'upload';
      case 'extract':
        return step.fieldKey === 'status' ? 'status' : 'text';
      default:
        return 'unknown';
    }
  }

  private resolveEffectiveAction(
    step: PageStepDefinition,
    element: BrowserSnapshotElement | undefined,
    value: any,
  ): PageStepDefinition['type'] {
    const interactionProtocol = this.readRuntimeString(step, 'interactionProtocol');
    const interactionDigest = this.readRuntimeRecord(step, 'interactionDigest');
    if (interactionProtocol === 'file_attachment') {
      return 'upload';
    }
    if (interactionProtocol === 'choice_group' || interactionProtocol === 'picker_dialog') {
      return 'select';
    }
    if (interactionProtocol === 'date_with_format') {
      return 'input';
    }
    if (interactionProtocol === 'table_cell') {
      return step.type === 'click' ? 'click' : 'input';
    }
    if (interactionProtocol === 'readonly' || interactionProtocol === 'system_derived') {
      return 'extract';
    }
    const digestKind = String(interactionDigest?.kind || '').trim().toLowerCase();
    if (digestKind === 'upload') {
      return 'upload';
    }
    if (digestKind === 'choice_group') {
      return 'select';
    }
    if (!element) {
      return step.type;
    }

    if (step.type === 'select') {
      if (element.role === 'select') {
        return 'select';
      }

      if (
        ['checkbox', 'radio'].includes(element.role)
        && this.shouldRetainSelectForChoiceRole(value)
      ) {
        return 'select';
      }

      if (element.role === 'input' || element.role === 'textarea') {
        return 'input';
      }

      if (['checkbox', 'radio', 'button', 'link'].includes(element.role) && this.hasMeaningfulSelectionValue(value)) {
        return 'click';
      }
    }

    if (step.type === 'click' && element.role === 'select' && this.hasMeaningfulSelectionValue(value)) {
      return 'select';
    }

    if (
      step.type === 'input'
      && element.role === 'select'
      && this.hasMeaningfulSelectionValue(value)
    ) {
      return 'select';
    }

    return step.type;
  }

  private async enrichFieldOutcomeWithReadback(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
    step: PageStepDefinition,
    value: any,
    outcome: NonNullable<PageFlowExecutedStep['fieldOutcome']>,
    effectiveAction: string,
  ): Promise<NonNullable<PageFlowExecutedStep['fieldOutcome']>> {
    if (!['input', 'select', 'upload'].includes(effectiveAction)) {
      return outcome;
    }

    const interactionDigest = this.readRuntimeRecord(step, 'interactionDigest');
    const readbackElement = this.buildReadbackElement(element, outcome, interactionDigest);
    const observedState = await this.observeFieldReadbackState(
      session,
      tab,
      readbackElement,
    );

    const requestedValue = this.stringifyReadbackValue(value);
    const interactionProtocol = this.readRuntimeString(step, 'interactionProtocol');
    const readbackProtocol = this.readRuntimeString(step, 'readbackProtocol');
    if (effectiveAction === 'upload') {
      const uploadedFilenames = this.resolveUploadedFilenames(tab, readbackElement, value, observedState, interactionDigest);
      const readbackValue = uploadedFilenames.join(', ');
      const verified = uploadedFilenames.length > 0 && this.expectedUploadFilenames(value, interactionDigest)
        .every((filename) => uploadedFilenames.some((uploaded) => this.valuesLooselyMatch(uploaded, filename)));
      return {
        ...outcome,
        requestedValue,
        readbackValue,
        readbackVerified: verified,
        readbackObservedKind: observedState?.kind || 'value',
        readbackObservedValues: uploadedFilenames,
        readbackReason: verified
          ? (
              observedState && uploadedFilenames.length > 0
                ? 'uploaded file list was confirmed from business page readback after the file input was accepted'
                : 'uploaded file list was recorded after the business page accepted the file input'
            )
          : 'uploaded file list did not contain all requested files',
      };
    }

    let readbackValue = this.stringifyReadbackValue(observedState?.value);
    let structuredReadbackError: string | undefined;
    if (!readbackValue) {
      try {
        readbackValue = this.stringifyReadbackValue(await this.engine.extract(session, tab, readbackElement));
      } catch (error: any) {
        structuredReadbackError = String(error?.message || error || 'unknown_error');
      }
    }

    const structuredVerified = Boolean(readbackValue)
      && this.isReadbackConsistentWithRequest(
        value,
        readbackValue,
        outcome,
        observedState,
        interactionProtocol,
        readbackProtocol,
        interactionDigest,
      );
    const verified = structuredVerified;
    return {
      ...outcome,
      requestedValue,
      readbackValue,
      readbackVerified: verified,
      readbackObservedKind: observedState?.kind,
      readbackObservedValues: observedState?.values || [],
      readbackSource: 'structured',
      readbackReason: this.buildReadbackReason({
        verified,
        structuredReadbackError,
      }),
    };
  }

  private buildReadbackElement(
    element: BrowserSnapshotElement | undefined,
    outcome: NonNullable<PageFlowExecutedStep['fieldOutcome']>,
    interactionDigest?: Record<string, any> | null,
  ): BrowserSnapshotElement | undefined {
    if (!element) {
      return element;
    }

    const actualSelector = String(outcome.actualFieldSelector || outcome.selector || '').trim();
    const actualId = String(outcome.actualFieldId || '').trim();
    const actualName = String(outcome.actualFieldName || '').trim();
    const actualLabel = String(outcome.actualFieldLabel || element.label || element.text || '').trim();
    const requestFieldKey = String(outcome.requestFieldKey || element.fieldKey || '').trim();
    const digestRequestFieldName = String(interactionDigest?.requestFieldName || '').trim();
    const selector = actualSelector
      || (actualId ? `#${actualId}` : '')
      || (actualName ? `[name="${actualName.replace(/"/g, '\\"')}"]` : '')
      || element.selector
      || '';
    const targetHints = [
      ...(selector
        ? [{
            kind: 'selector' as const,
            value: selector,
            label: actualLabel || requestFieldKey || 'runtime_readback_selector',
          }]
        : []),
      ...(actualLabel
        ? [{
            kind: 'text' as const,
            value: actualLabel,
            label: actualLabel,
            description: 'runtime_readback_label',
          }]
        : []),
      ...(actualId
        ? [{
            kind: 'selector' as const,
            value: `#${actualId}`,
            label: actualLabel || actualId,
            description: 'runtime_readback_id',
          }]
        : []),
      ...(actualName
        ? [{
            kind: 'selector' as const,
            value: `[name="${actualName.replace(/"/g, '\\"')}"]`,
            label: actualLabel || actualName,
            description: 'runtime_readback_name',
          }]
        : []),
      ...(digestRequestFieldName
        ? [{
            kind: 'text' as const,
            value: digestRequestFieldName,
            label: digestRequestFieldName,
            description: 'runtime_digest_request_field',
          }]
        : []),
      ...(Array.isArray(element.targetHints) ? element.targetHints : []),
    ];

    return {
      ...element,
      fieldKey: requestFieldKey || element.fieldKey,
      label: actualLabel || element.label,
      text: actualLabel || element.text,
      selector: selector || element.selector,
      targetHints,
    };
  }

  private stringifyReadbackValue(value: unknown): string {
    if (value === undefined || value === null) {
      return '';
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.stringifyReadbackValue(item)).filter(Boolean).join(', ');
    }
    if (Buffer.isBuffer(value)) {
      return '<buffer>';
    }
    if (typeof value === 'object') {
      const record = value as Record<string, any>;
      const preferred = record.filename ?? record.name ?? record.label ?? record.value ?? record.text;
      if (preferred !== undefined && preferred !== null) {
        return this.stringifyReadbackValue(preferred);
      }
      return JSON.stringify(value);
    }
    return String(value).replace(/\s+/g, ' ').trim();
  }

  private async observeFieldReadbackState(
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
  ): Promise<BrowserObservedFieldState | null> {
    const observer = (this.engine as any).observeFieldState;
    if (typeof observer !== 'function') {
      return null;
    }

    try {
      const observed = await observer.call(this.engine, session, tab, element);
      if (!observed || typeof observed !== 'object') {
        return null;
      }
      return observed as BrowserObservedFieldState;
    } catch {
      return null;
    }
  }

  private buildReadbackReason(input: {
    verified: boolean;
    structuredReadbackError?: string;
  }) {
    if (input.verified) {
      return 'structured business readback matched the requested field value or selected state';
    }
    if (input.structuredReadbackError) {
      return `structured readback failed: ${input.structuredReadbackError}`;
    }
    return 'structured business readback did not match the requested field value';
  }

  private isReadbackConsistentWithRequest(
    requestedValue: unknown,
    readbackValue: string,
    outcome: NonNullable<PageFlowExecutedStep['fieldOutcome']>,
    observedState?: BrowserObservedFieldState | null,
    interactionProtocol?: string | undefined,
    readbackProtocol?: string | undefined,
    interactionDigest?: Record<string, any> | null,
  ) {
    const requestedCandidates = this.collectComparableRequestedValues(
      this.resolveDigestAwareRequestedValue(requestedValue, interactionDigest, interactionProtocol),
    )
      .map((item) => this.normalizeComparableValue(item))
      .filter(Boolean);
    const observedCandidates = this.collectComparableObservedValues(readbackValue, observedState);

    if (interactionProtocol === 'date_with_format') {
      return this.isDateReadbackConsistentWithRequest(requestedValue, readbackValue, observedState);
    }

    if (interactionProtocol === 'picker_dialog' || readbackProtocol === 'business_query') {
      return this.isPickerReadbackConsistentWithRequest(requestedValue, readbackValue, observedState);
    }

    if (interactionProtocol === 'table_cell') {
      return this.isTableCellReadbackConsistentWithRequest(requestedValue, readbackValue, observedState);
    }

    if (interactionProtocol === 'choice_group' || readbackProtocol === 'structured_choice' || outcome.state === 'choice_selected') {
      if (
        observedState?.checked === true
        || ['true', 'checked', 'selected', 'on', 'yes', '是'].includes(this.normalizeComparableValue(readbackValue))
      ) {
        return requestedCandidates.length === 0 || !this.looksExplicitlyNegativeRequest(requestedValue);
      }
      if (requestedCandidates.length === 0 || observedCandidates.length === 0) {
        return false;
      }
      return requestedCandidates.every((candidate) =>
        observedCandidates.some((observed) => this.valuesLooselyMatch(observed, candidate)),
      );
    }

    if (requestedCandidates.length === 0 || observedCandidates.length === 0) {
      return false;
    }

    const requireEveryRequested = requestedCandidates.length > 1;
    if (requireEveryRequested) {
      return requestedCandidates.every((candidate) =>
        observedCandidates.some((observed) => this.valuesLooselyMatch(observed, candidate)),
      );
    }

    return requestedCandidates.some((candidate) =>
      observedCandidates.some((observed) => this.valuesLooselyMatch(observed, candidate)),
    );
  }

  private isDateReadbackConsistentWithRequest(
    requestedValue: unknown,
    readbackValue: string,
    observedState?: BrowserObservedFieldState | null,
  ) {
    const requestedCandidates = this.collectComparableRequestedValues(requestedValue)
      .flatMap((item) => this.expandDateComparableValues(item));
    const observedCandidates = Array.from(new Set([
      readbackValue,
      observedState?.value,
      ...(Array.isArray(observedState?.values) ? observedState.values : []),
      ...(Array.isArray(observedState?.hiddenValues) ? observedState.hiddenValues : []),
    ].flatMap((item) => this.expandDateComparableValues(item))));

    if (requestedCandidates.length === 0 || observedCandidates.length === 0) {
      return false;
    }

    return requestedCandidates.every((candidate) =>
      observedCandidates.some((observed) => this.valuesLooselyMatch(observed, candidate)),
    );
  }

  private isTableCellReadbackConsistentWithRequest(
    requestedValue: unknown,
    readbackValue: string,
    observedState?: BrowserObservedFieldState | null,
  ) {
    const requestedCandidates = this.collectComparableRequestedValues(requestedValue)
      .map((item) => this.normalizeComparableValue(item))
      .filter(Boolean);
    const observedCandidates = Array.from(new Set([
      readbackValue,
      observedState?.value,
      ...(Array.isArray(observedState?.values) ? observedState.values : []),
      ...(Array.isArray(observedState?.hiddenValues) ? observedState.hiddenValues : []),
    ].flatMap((item) => this.collectComparableRequestedValues(item))))
      .map((item) => this.normalizeComparableValue(item))
      .filter(Boolean);

    if (requestedCandidates.length === 0 || observedCandidates.length === 0) {
      return false;
    }

    return requestedCandidates.every((candidate) =>
      observedCandidates.some((observed) => this.valuesLooselyMatch(observed, candidate)),
    );
  }

  private isPickerReadbackConsistentWithRequest(
    requestedValue: unknown,
    readbackValue: string,
    observedState?: BrowserObservedFieldState | null,
  ) {
    const requestedCandidates = this.collectComparableRequestedValues(requestedValue)
      .map((item) => this.normalizeComparableValue(item))
      .filter(Boolean);
    const observedCandidates = Array.from(new Set([
      readbackValue,
      observedState?.value,
      ...(Array.isArray(observedState?.values) ? observedState.values : []),
      ...(Array.isArray(observedState?.selectedTexts) ? observedState.selectedTexts : []),
      ...(Array.isArray(observedState?.selectedValues) ? observedState.selectedValues : []),
      ...(Array.isArray(observedState?.hiddenValues) ? observedState.hiddenValues : []),
    ].flatMap((item) => this.collectComparableRequestedValues(item))))
      .map((item) => this.normalizeComparableValue(item))
      .filter(Boolean);

    if (requestedCandidates.length === 0 || observedCandidates.length === 0) {
      return false;
    }

    return requestedCandidates.every((candidate) =>
      observedCandidates.some((observed) => this.valuesLooselyMatch(observed, candidate)),
    );
  }

  private collectComparableRequestedValues(value: unknown): string[] {
    if (value === undefined || value === null) {
      return [];
    }
    if (Array.isArray(value)) {
      return value.flatMap((item) => this.collectComparableRequestedValues(item));
    }
    if (typeof value === 'object') {
      const record = value as Record<string, any>;
      return [record.label, record.value, record.name, record.filename, record.text]
        .flatMap((item) => this.collectComparableRequestedValues(item));
    }
    return String(value)
      .split(/[,\n，、;；]/g)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  private collectComparableObservedValues(
    readbackValue: string,
    observedState?: BrowserObservedFieldState | null,
  ): string[] {
    const observedValues = Array.from(new Set([
      readbackValue,
      observedState?.value,
      ...(Array.isArray(observedState?.values) ? observedState!.values : []),
      ...(Array.isArray(observedState?.selectedTexts) ? observedState!.selectedTexts : []),
      ...(Array.isArray(observedState?.selectedValues) ? observedState!.selectedValues : []),
      ...(Array.isArray(observedState?.hiddenValues) ? observedState!.hiddenValues : []),
      ...(observedState?.checked === true ? ['checked', 'true', 'selected', '是'] : []),
      ...(observedState?.checked === false ? ['unchecked', 'false', '未选', '否'] : []),
      ...(typeof observedState?.ariaChecked === 'string' ? [observedState.ariaChecked] : []),
    ].flatMap((item) => this.collectComparableRequestedValues(item))));

    return observedValues
      .map((item) => this.normalizeComparableValue(item))
      .filter(Boolean);
  }

  private expandDateComparableValues(value: unknown): string[] {
    const raw = String(value ?? '').trim();
    if (!raw) {
      return [];
    }

    const candidates = new Set<string>();
    const push = (entry: unknown) => {
      const normalized = this.normalizeComparableValue(entry);
      if (normalized) {
        candidates.add(normalized);
      }
    };

    push(raw);

    const directDateMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[tT\s]\d{2}:\d{2}(?::\d{2})?)?$/);
    if (directDateMatch) {
      const [, year, month, day] = directDateMatch;
      push(`${year}-${month}-${day}`);
      push(`${year}${month}${day}`);
    }

    const compactMatch = raw.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (compactMatch) {
      const [, year, month, day] = compactMatch;
      push(`${year}-${month}-${day}`);
      push(`${year}${month}${day}`);
    }

    if (/^\d{10,13}$/.test(raw)) {
      const epoch = Number(raw.length === 13 ? raw : `${raw}000`);
      if (Number.isFinite(epoch) && epoch > 0) {
        const date = new Date(epoch);
        if (!Number.isNaN(date.getTime())) {
          const year = String(date.getUTCFullYear()).padStart(4, '0');
          const month = String(date.getUTCMonth() + 1).padStart(2, '0');
          const day = String(date.getUTCDate()).padStart(2, '0');
          push(`${year}-${month}-${day}`);
          push(`${year}${month}${day}`);
        }
      }
    }

    return Array.from(candidates);
  }

  private inferInteractionProtocolFromOutcome(outcome: NonNullable<PageFlowExecutedStep['fieldOutcome']>) {
    const controlType = String(outcome.actualControlType || outcome.controlType || '').trim().toLowerCase();
    const controlRole = String(outcome.actualControlRole || outcome.controlRole || '').trim().toLowerCase();
    if (controlType.includes('file') || controlRole.includes('upload')) {
      return 'file_attachment';
    }
    if (controlType.includes('picker') || controlRole.includes('picker')) {
      return 'picker_dialog';
    }
    if (controlType.includes('date') || controlType.includes('time')) {
      return 'date_with_format';
    }
    if (controlType.includes('select') || controlRole.includes('radio') || controlRole.includes('checkbox')) {
      return 'choice_group';
    }
    if (controlType.includes('table') || controlRole.includes('subtable')) {
      return 'table_cell';
    }
    if (outcome.state === 'system_derived') {
      return 'system_derived';
    }
    if (outcome.state === 'readonly') {
      return 'readonly';
    }
    return 'direct_input';
  }

  private inferReadbackProtocolFromOutcome(
    outcome: NonNullable<PageFlowExecutedStep['fieldOutcome']>,
    observedState?: BrowserObservedFieldState | null,
  ) {
    const controlType = String(outcome.actualControlType || outcome.controlType || '').trim().toLowerCase();
    const controlRole = String(outcome.actualControlRole || outcome.controlRole || '').trim().toLowerCase();
    if (outcome.state === 'system_derived') {
      return 'system_state';
    }
    if (outcome.state === 'readonly') {
      return 'none';
    }
    if (controlType.includes('file') || controlRole.includes('upload')) {
      return 'structured_value';
    }
    if (controlType.includes('picker') || controlRole.includes('picker')) {
      return 'business_query';
    }
    if (controlType.includes('date') || controlType.includes('time')) {
      return 'structured_value';
    }
    if (observedState?.checked !== undefined || controlRole.includes('radio') || controlRole.includes('checkbox')) {
      return 'structured_choice';
    }
    return 'structured_value';
  }

  private normalizeComparableValue(value: unknown) {
    return String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  private compactComparableValue(value: unknown) {
    return this.normalizeComparableValue(value)
      .replace(/[\s\/\-_.:：,，;；()（）\[\]【】]+/g, '');
  }

  private looksExplicitlyNegativeRequest(value: unknown) {
    const candidates = this.collectComparableRequestedValues(value)
      .map((item) => this.normalizeComparableValue(item))
      .filter(Boolean);
    return candidates.length > 0
      && candidates.every((candidate) =>
        ['false', '0', 'off', 'no', '否', '未选', 'unchecked'].includes(candidate));
  }

  private resolveUploadedFilenames(
    tab: BrowserTabRecord,
    element: BrowserSnapshotElement | undefined,
    requestedValue: unknown,
    observedState?: BrowserObservedFieldState | null,
    interactionDigest?: Record<string, any> | null,
  ) {
    const expected = this.expectedUploadFilenames(requestedValue, interactionDigest);
    const observed = Array.from(new Set([
      ...(Array.isArray(observedState?.values) ? observedState.values : []),
      ...(Array.isArray(observedState?.hiddenValues) ? observedState.hiddenValues : []),
      observedState?.value,
    ].flatMap((item) => this.collectComparableRequestedValues(item))))
      .map((item) => String(item || '').split(/[\/]/g).pop() || '')
      .map((item) => item.trim())
      .filter(Boolean);
    if (observed.length > 0) {
      return Array.from(new Set(observed));
    }
    const fieldKey = String(element?.fieldKey || '').trim();
    const uploaded = (tab.uploads || [])
      .filter((item) => !fieldKey || item.fieldKey === fieldKey)
      .map((item) => String(item.filename || '').trim())
      .filter(Boolean);
    if (uploaded.length > 0) {
      return Array.from(new Set(uploaded));
    }
    return expected;
  }

  private expectedUploadFilenames(value: unknown, interactionDigest?: Record<string, any> | null): string[] {
    return this.collectComparableRequestedValues(
      this.resolveDigestAwareRequestedValue(value, interactionDigest, 'file_attachment'),
    )
      .map((item) => String(item || '').split(/[\/]/g).pop() || '')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  private resolveDigestAwareRequestedValue(
    value: unknown,
    interactionDigest?: Record<string, any> | null,
    interactionProtocol?: string | undefined,
  ) {
    const digest = interactionDigest && typeof interactionDigest === 'object' && !Array.isArray(interactionDigest)
      ? interactionDigest
      : null;
    if (!digest) {
      return value;
    }
    const kind = String(digest.kind || '').trim().toLowerCase();
    const protocol = String(interactionProtocol || '').trim().toLowerCase();
    if (
      (kind === 'choice_group' || protocol === 'choice_group')
      && Array.isArray(digest.requestedChoices)
      && digest.requestedChoices.length > 0
    ) {
      return digest.requestedChoices;
    }
    if (
      (kind === 'upload' || protocol === 'file_attachment')
      && Array.isArray(digest.inputFiles)
      && digest.inputFiles.length > 0
    ) {
      return digest.inputFiles;
    }
    return value;
  }

  private valuesLooselyMatch(left: unknown, right: unknown) {
    const normalizedLeft = this.compactComparableValue(left);
    const normalizedRight = this.compactComparableValue(right);
    return Boolean(normalizedLeft && normalizedRight)
      && (normalizedLeft === normalizedRight || normalizedLeft.includes(normalizedRight) || normalizedRight.includes(normalizedLeft));
  }

  private attachFieldOutcomeContext(
    outcome: NonNullable<PageFlowExecutedStep['fieldOutcome']> | void,
    step: PageStepDefinition,
    element: BrowserSnapshotElement | undefined,
  ): NonNullable<PageFlowExecutedStep['fieldOutcome']> | undefined {
    if (!outcome) {
      return undefined;
    }

    const protocolHints = this.resolveFieldOutcomeProtocols(step, outcome);

    return {
      ...outcome,
      ...protocolHints,
      requestFieldKey: step.fieldKey || undefined,
      requestFieldSelector: step.selector || step.target?.value || undefined,
      requestFieldLabel: step.target?.label || step.target?.value || step.description || undefined,
      actualFieldKey: outcome.actualFieldKey || element?.fieldKey || undefined,
      actualFieldLabel: outcome.actualFieldLabel || element?.label || element?.text || undefined,
      actualFieldSelector: outcome.actualFieldSelector || element?.selector || undefined,
      actualFieldId: outcome.actualFieldId || undefined,
      actualFieldName: outcome.actualFieldName || undefined,
      writeContract: this.buildOutcomeWriteContract(step, outcome, element, protocolHints.interactionProtocol),
      readbackContract: this.buildOutcomeReadbackContract(step, outcome, element, protocolHints.readbackProtocol),
    };
  }

  private resolveFieldOutcomeProtocols(
    step: PageStepDefinition,
    outcome: NonNullable<PageFlowExecutedStep['fieldOutcome']>,
  ) {
    const interactionDigest = this.readRuntimeRecord(step, 'interactionDigest');
    const interactionProtocol = this.readRuntimeString(step, 'interactionProtocol')
      || outcome.interactionProtocol
      || this.inferInteractionProtocolFromOutcome(outcome);
    const readbackProtocol = this.readRuntimeString(step, 'readbackProtocol')
      || outcome.readbackProtocol
      || this.inferReadbackProtocolFromOutcome(outcome);

    return {
      interactionProtocol,
      readbackProtocol,
      ...(interactionDigest ? { interactionDigest } : {}),
    };
  }

  private buildOutcomeWriteContract(
    step: PageStepDefinition,
    outcome: NonNullable<PageFlowExecutedStep['fieldOutcome']>,
    element: BrowserSnapshotElement | undefined,
    interactionProtocol: string | undefined,
  ): RuntimeFieldWriteContract {
    const requestFieldName = String(
      outcome.actualFieldName
      || outcome.fieldName
      || step.fieldKey
      || '',
    ).trim();
    const normalizedInteractionProtocol = String(interactionProtocol || outcome.interactionProtocol || '').trim().toLowerCase();
    return {
      mode: outcome.state === 'upload_attached'
        ? 'upload'
        : outcome.state === 'system_derived'
          ? 'system_derived'
          : outcome.state === 'readonly'
            ? 'readonly'
            : normalizedInteractionProtocol === 'choice_group'
              ? 'dom'
              : normalizedInteractionProtocol === 'date_with_format'
                ? 'dom'
                : 'dom',
      target: {
        selector: String(outcome.actualFieldSelector || element?.selector || step.selector || '').trim() || null,
        id: String(outcome.actualFieldId || outcome.fieldId || '').trim() || null,
        name: String(outcome.actualFieldName || outcome.fieldName || '').trim() || null,
        requestFieldName: requestFieldName || null,
      },
      interactionProtocol: (interactionProtocol || outcome.interactionProtocol || this.inferInteractionProtocolFromOutcome(outcome) || 'direct_input') as any,
      requestPatches: undefined,
      interactionDiagnostics: outcome.interactionDiagnostics && typeof outcome.interactionDiagnostics === 'object'
        ? outcome.interactionDiagnostics
        : undefined,
      valueSource: outcome.state === 'system_derived' ? 'system_value' : 'declared_input',
      verified: ['filled', 'choice_selected', 'upload_attached', 'system_derived', 'readonly'].includes(String(outcome.state || '').trim()) || undefined,
      verifiedBy: ['filled', 'choice_selected', 'upload_attached'].includes(String(outcome.state || '').trim())
        ? 'runtime_outcome'
        : outcome.state === 'system_derived' || outcome.state === 'readonly'
          ? 'runtime_outcome'
          : 'unknown',
    };
  }

  private buildOutcomeReadbackContract(
    step: PageStepDefinition,
    outcome: NonNullable<PageFlowExecutedStep['fieldOutcome']>,
    element: BrowserSnapshotElement | undefined,
    readbackProtocol: string | undefined,
  ): RuntimeFieldReadbackContract {
    const normalizedReadbackProtocol = String(readbackProtocol || outcome.readbackProtocol || '').trim().toLowerCase();
    const verifyStrategy = outcome.readbackVerified === true
      ? (
          normalizedReadbackProtocol === 'structured_choice'
            ? 'choice_state'
            : outcome.state === 'upload_attached'
              ? 'uploaded_listing'
              : outcome.state === 'system_derived' || outcome.state === 'readonly'
                ? 'system_state'
                : 'dom_readback'
        )
      : undefined;
    return {
      mode: outcome.state === 'system_derived' || outcome.state === 'readonly'
        ? 'system_state'
        : outcome.state === 'upload_attached'
          ? 'uploaded_listing'
          : normalizedReadbackProtocol === 'structured_choice'
            ? 'structured_choice'
            : normalizedReadbackProtocol === 'hidden_value'
              ? 'hidden_value'
              : 'structured_value',
      target: {
        selector: String(outcome.actualFieldSelector || element?.selector || step.selector || '').trim() || null,
        id: String(outcome.actualFieldId || outcome.fieldId || '').trim() || null,
        name: String(outcome.actualFieldName || outcome.fieldName || '').trim() || null,
        readbackPath: String((outcome as any).readbackPath || '').trim() || null,
      },
      readbackProtocol: (readbackProtocol || outcome.readbackProtocol || this.inferReadbackProtocolFromOutcome(outcome) || 'structured_value') as any,
      verifyStrategy,
      interactionDiagnostics: outcome.interactionDiagnostics && typeof outcome.interactionDiagnostics === 'object'
        ? outcome.interactionDiagnostics
        : undefined,
      verified: typeof outcome.readbackVerified === 'boolean' ? outcome.readbackVerified : undefined,
      verifiedBy: outcome.readbackVerified === true
        ? (
            outcome.state === 'system_derived' || outcome.state === 'readonly'
              ? 'system_state'
              : 'runtime_outcome'
          )
        : 'unknown',
    };
  }

  private recordResolvedFieldOutcome(
    tab: BrowserTabRecord,
    outcome: NonNullable<PageFlowExecutedStep['fieldOutcome']>,
  ) {
    if (!tab.extractedValues || typeof tab.extractedValues !== 'object' || Array.isArray(tab.extractedValues)) {
      tab.extractedValues = {};
    }

    const identities = Array.from(new Set([
      outcome.requestFieldKey,
      outcome.requestFieldLabel,
      outcome.requestFieldSelector,
      outcome.actualFieldKey,
      outcome.actualFieldLabel,
      outcome.actualFieldSelector,
      outcome.actualFieldId,
      outcome.actualFieldName,
      outcome.fieldName,
      outcome.fieldId,
      outcome.fieldLabel,
      outcome.fieldSelector,
      outcome.selector,
    ].map((value) => String(value || '').trim()).filter(Boolean)));
    if (identities.length === 0) {
      return;
    }

    const fieldOutcomes = (
      tab.extractedValues.fieldOutcomes
      && typeof tab.extractedValues.fieldOutcomes === 'object'
      && !Array.isArray(tab.extractedValues.fieldOutcomes)
    )
      ? tab.extractedValues.fieldOutcomes as Record<string, any>
      : {};
    for (const identity of identities) {
      fieldOutcomes[identity] = {
        ...(fieldOutcomes[identity] && typeof fieldOutcomes[identity] === 'object' && !Array.isArray(fieldOutcomes[identity])
          ? fieldOutcomes[identity]
          : {}),
        ...outcome,
      };
    }
    tab.extractedValues.fieldOutcomes = fieldOutcomes;

    if (['filled', 'choice_selected', 'upload_attached'].includes(String(outcome.state || '').trim())) {
      const filledFields = (
        tab.extractedValues.filledFields
        && typeof tab.extractedValues.filledFields === 'object'
        && !Array.isArray(tab.extractedValues.filledFields)
      )
        ? tab.extractedValues.filledFields as Record<string, any>
        : {};
      for (const identity of identities) {
        filledFields[identity] = true;
      }
      tab.extractedValues.filledFields = filledFields;
    }
  }

  private hasMeaningfulSelectionValue(value: any) {
    if (value === undefined || value === null) {
      return false;
    }

    if (typeof value === 'boolean') {
      return value;
    }

    if (Array.isArray(value)) {
      return value.length > 0;
    }

    if (typeof value === 'object') {
      return Boolean(value.label || value.value || value.name || value.filename);
    }

    const normalized = String(value || '').trim().toLowerCase();
    if (!normalized) {
      return false;
    }

    return !['false', '0', 'off', 'no', '否', '未选', 'unchecked', 'none', 'null', 'undefined'].includes(normalized);
  }

  private shouldRetainSelectForChoiceRole(value: any) {
    if (Array.isArray(value)) {
      return value.length > 0;
    }

    if (value && typeof value === 'object') {
      const candidate = String(value.value ?? value.label ?? value.name ?? '').trim();
      return /[\n,，、;；]/.test(candidate);
    }

    if (typeof value !== 'string') {
      return false;
    }

    return /[\n,，、;；]/.test(value);
  }

  private resolvePreferredElementRole(step: PageStepDefinition): BrowserSnapshotElement['role'] | undefined {
    const runtimeRole = this.readRuntimeString(step, 'repairedElementRole');
    if (typeof runtimeRole !== 'string') {
      return undefined;
    }

    const allowedRoles = new Set<BrowserSnapshotElement['role']>([
      'button',
      'input',
      'select',
      'checkbox',
      'radio',
      'upload',
      'link',
      'textarea',
      'table',
      'dialog',
      'text',
      'status',
      'unknown',
    ]);
    return allowedRoles.has(runtimeRole as BrowserSnapshotElement['role'])
      ? runtimeRole as BrowserSnapshotElement['role']
      : undefined;
  }

  private readRuntimeString(step: PageStepDefinition, key: string) {
    const runtime = (step.options as Record<string, any> | undefined)?.__runtime;
    return typeof runtime?.[key] === 'string' ? runtime[key] : undefined;
  }

  private readRuntimeRecord(step: PageStepDefinition, key: string) {
    const runtime = (step.options as Record<string, any> | undefined)?.__runtime;
    const value = runtime?.[key];
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    return value as Record<string, any>;
  }

  private readRuntimeStringArray(step: PageStepDefinition, key: string) {
    const runtime = (step.options as Record<string, any> | undefined)?.__runtime;
    if (!Array.isArray(runtime?.[key])) {
      return [] as string[];
    }
    return runtime[key]
      .map((value: unknown) => String(value || '').trim())
      .filter(Boolean);
  }

  private buildEvaluateContext(
    tab: BrowserTabRecord,
    step: PageStepDefinition,
    value: any,
  ) {
    return {
      payload: tab.payload || {},
      formData: tab.payload?.formData || {},
      auth: tab.payload?.auth || {},
      extractedValues: tab.extractedValues || {},
      ticket: tab.ticket || {},
      tab: {
        url: tab.url,
        title: tab.title,
        history: tab.history,
        action: tab.action,
        pageVersion: tab.pageVersion,
      },
      step: {
        type: step.type,
        selector: step.selector,
        fieldKey: step.fieldKey,
        value,
        description: step.description,
        timeoutMs: step.timeoutMs,
        builtin: step.builtin,
        options: step.options,
        target: step.target,
      },
    };
  }

  private normalizeEvaluateOutput(
    step: PageStepDefinition,
    value: any,
    currentExtractedValues: Record<string, any> = {},
  ) {
    if (step.fieldKey) {
      return {
        [step.fieldKey]: value,
      };
    }

    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return this.mergeEvaluateObjectOutput(currentExtractedValues, value as Record<string, any>);
    }

    if (value === undefined) {
      return undefined;
    }

    return {
      lastEvaluated: value,
    };
  }

  private mergeEvaluateObjectOutput(
    currentExtractedValues: Record<string, any>,
    nextValue: Record<string, any>,
  ) {
    const merged: Record<string, any> = {
      ...(currentExtractedValues || {}),
      ...nextValue,
    };

    for (const [key, value] of Object.entries(nextValue || {})) {
      const currentValue = currentExtractedValues?.[key];
      if (
        value
        && typeof value === 'object'
        && !Array.isArray(value)
        && currentValue
        && typeof currentValue === 'object'
        && !Array.isArray(currentValue)
      ) {
        merged[key] = {
          ...currentValue,
          ...value,
        };
        if (key === 'filledFields') {
          for (const [fieldKey, currentFieldValue] of Object.entries(currentValue)) {
            if (currentFieldValue === true) {
              merged[key][fieldKey] = true;
            }
          }
        }
      }
    }

    return merged;
  }

  private recordStepFailureEvidence(
    tab: BrowserTabRecord,
    step: PageStepDefinition,
    element: BrowserSnapshotElement | undefined,
    effectiveAction: string,
    error: unknown,
  ) {
    if (!this.requiresElement(step.type)) {
      return;
    }
    if (!tab.extractedValues || typeof tab.extractedValues !== 'object' || Array.isArray(tab.extractedValues)) {
      tab.extractedValues = {};
    }

    const failures = (
      tab.extractedValues.fieldFailures
      && typeof tab.extractedValues.fieldFailures === 'object'
      && !Array.isArray(tab.extractedValues.fieldFailures)
    )
      ? tab.extractedValues.fieldFailures as Record<string, any>
      : {};
    const fieldKey = String(step.fieldKey || element?.fieldKey || element?.label || element?.text || element?.ref || step.type).trim();
    const message = String((error as any)?.message || error || '').trim();
    failures[fieldKey] = {
      fieldKey: String(step.fieldKey || element?.fieldKey || '').trim() || undefined,
      stepType: step.type,
      effectiveAction,
      target: step.target || undefined,
      selector: step.selector || element?.selector || undefined,
      label: element?.label || step.target?.label || step.description || undefined,
      text: element?.text || step.target?.value || undefined,
      elementRef: element?.ref,
      elementRole: element?.role,
      failureType: this.classifyStepFailure(message),
      reason: message || 'browser step failed',
    };
    tab.extractedValues.fieldFailures = failures;
  }

  private classifyStepFailure(message: string) {
    if (/unable to build locator|locator .*missing|browser element .*required|无法.*定位|定位.*失败/i.test(message)) {
      return 'locator_missing';
    }
    if (/timeout of \d+ms exceeded|timed out|timeout/i.test(message)) {
      return 'probe_timeout';
    }
    return 'unknown';
  }

  private buildStepResult(
    step: PageStepDefinition,
    index: number,
    snapshotId: string | undefined,
    element: BrowserSnapshotElement | undefined,
    value: any,
    status: PageFlowExecutedStep['status'],
  ): PageFlowExecutedStep {
    return {
      index,
      type: step.type,
      selector: step.selector,
      fieldKey: step.fieldKey,
      status,
      value,
      description: step.description,
      elementRef: element?.ref,
      targetKind: step.target?.kind || (step.selector ? 'selector' : undefined),
      snapshotId,
    };
  }

  private requiresElement(type: PageStepDefinition['type']) {
    return type !== 'goto' && type !== 'wait' && type !== 'screenshot' && type !== 'evaluate';
  }
}
