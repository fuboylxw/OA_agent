import { Injectable } from '@nestjs/common';
import {
  extractPreflightValuesFromExecutionPayload,
  resolveProcessRuntimeManifest,
  runtimeFieldIdentitiesMatch,
  type BrowserPageSnapshot,
  type BrowserSnapshotElement,
  type PageFlowDefinition,
  type PageStepDefinition,
  type RuntimeFieldOptionBinding,
} from '@uniflow/shared-types';
import { BrowserStepRepairEngine } from '@uniflow/compat-engine';
import { BootstrapRuntimeProberService } from './bootstrap-runtime-prober.service';
import type {
  BootstrapRuntimeFieldProbeResult,
  BootstrapRuntimeProbeAttempt,
  BootstrapRuntimeProbeExecutionResult,
} from './bootstrap-runtime-prober.types';
import {
  getRemainingRuntimeBudgetMs,
  throwIfRuntimeAborted,
  type RuntimeExecutionObserver,
} from '../delivery-runtime/runtime-execution-observer';

type FieldProbeQueueItem = {
  order: number;
  fieldKey: string;
  label: string | null;
  optionLabel?: string | null;
  optionValue?: string | null;
  parentFieldKey?: string | null;
  probeStatus: string;
  blockingReason: string | null;
  objective: string;
  needsLlm: boolean;
  requiredEvidence: string[];
  interactionProtocol?: string | null;
  readbackProtocol?: string | null;
  candidateHints: {
    selector: string | null;
    requestFieldName: string | null;
    elementRef: string | null;
    controlFamily: string | null;
    declaredControlType: string | null;
    exhaustedProtocols: string[];
    lastFailureKind: string | null;
    exhaustedTargets: Array<{
      protocol?: string | null;
      selector?: string | null;
      elementRef?: string | null;
    }>;
  };
  resolvedCandidates: FieldProbePageTruthCandidate[];
};

type FieldProbeExecutionEvidence = {
  observed: boolean;
  confirmed: boolean;
  outcomeState: string | null;
  uiReadbackVerified: boolean;
  readbackVerified: boolean;
  requestVerified: boolean;
  businessVerified: boolean;
  requestPath: string | null;
  readbackPath: string | null;
  requestValue: unknown;
  submitRequestObserved: boolean;
  probeRequestedValue: unknown;
  usedDifferentialProbe: boolean;
  optionBindings?: RuntimeFieldOptionBinding[];
};

type FieldProbePageTruthCandidate = {
  ref: string | null;
  selector: string | null;
  fieldKey: string | null;
  label: string | null;
  text: string | null;
  role: string | null;
  regionId: string | null;
  regionName: string | null;
  regionSummary: string | null;
  formId: string | null;
  formName: string | null;
  preferredFrameUrl: string | null;
  matchedBy: string[];
  score: number;
};

type FieldProbePageTruth = {
  snapshotId: string | null;
  snapshot: BrowserPageSnapshot | null;
  candidateMap: Record<string, FieldProbePageTruthCandidate[]>;
};

type FieldProbeStepCandidate = {
  source: 'page_truth' | 'generic' | 'react_fallback';
  ordinal: number;
  protocol: string | null;
  elementRef: string | null;
  selector: string | null;
  probeValueOverride?: unknown;
  optionLabel?: string | null;
  optionValue?: string | null;
  requiresTerminalCapture?: boolean;
  requiresFullFormContext?: boolean;
  preferredRole: string | null;
  preferredRegionId: string | null;
  preferredFrameUrl: string | null;
  locatorHintTexts: string[];
  summary: Record<string, any>;
};

export interface BootstrapRuntimeFieldProbeQueueExecutionRun {
  fieldKey: string;
  queueItem: FieldProbeQueueItem;
  candidate: FieldProbeStepCandidate;
  probeExecution: BootstrapRuntimeProbeExecutionResult;
  injectedSteps: PageStepDefinition[];
  probeFormData: Record<string, any>;
  evidence: FieldProbeExecutionEvidence;
}

export interface BootstrapRuntimeFieldProbeQueueExecutionResult {
  queue: FieldProbeQueueItem[];
  attempts: BootstrapRuntimeProbeAttempt[];
  runs: BootstrapRuntimeFieldProbeQueueExecutionRun[];
  finalProbeExecution: BootstrapRuntimeProbeExecutionResult | null;
  latestProbeExecution: BootstrapRuntimeProbeExecutionResult | null;
  finalUiHints: Record<string, any>;
  finalDefinition: Record<string, any>;
  finalProbeUiHints: Record<string, any>;
  finalProbeDefinition: Record<string, any>;
}

@Injectable()
export class BootstrapRuntimeFieldProbeExecutorService {
  private readonly minProbeExecutionBudgetMs = 8_000;
  private readonly minFinalConsolidationBudgetMs = 12_000;
  private readonly stepRepairEngine = new BrowserStepRepairEngine();

  constructor(
    private readonly runtimeProber: BootstrapRuntimeProberService,
  ) {}

  async executeQueue(input: {
    templateId?: string | null;
    connectorId: string;
    processCode: string;
    processName: string;
    uiHints: Record<string, any>;
    definition: Record<string, any>;
    tenantId: string;
    userId?: string;
    formData: Record<string, any>;
    attachments: Array<{
      filename: string;
      content: Buffer;
      mimeType?: string;
      fieldKey?: string | null;
    }>;
    queryPaths: Array<'api' | 'url' | 'vision'>;
    statusAvailable: boolean;
    fieldProbeResults: BootstrapRuntimeFieldProbeResult[];
    baselineSnapshot?: Record<string, any> | null;
    baselineExtractedValues?: Record<string, any> | null;
    runtimeObserver?: RuntimeExecutionObserver;
  }): Promise<BootstrapRuntimeFieldProbeQueueExecutionResult> {
    const pageTruth = this.buildPageTruth(
      input.fieldProbeResults,
      input.baselineSnapshot,
      input.baselineExtractedValues,
    );
    const queue = this.buildQueue(input.fieldProbeResults, pageTruth);
    if (queue.length === 0) {
      return {
        queue,
        attempts: [],
        runs: [],
        finalProbeExecution: null,
        latestProbeExecution: null,
        finalUiHints: input.uiHints,
        finalDefinition: input.definition,
        finalProbeUiHints: input.uiHints,
        finalProbeDefinition: input.definition,
      };
    }

    const attempts: BootstrapRuntimeProbeAttempt[] = [];
    const runs: BootstrapRuntimeFieldProbeQueueExecutionRun[] = [];
    const baseDefinition = this.cloneRecord(input.definition);
    const confirmedProbeSteps: PageStepDefinition[] = [];
    let latestProbeExecution: BootstrapRuntimeProbeExecutionResult | null = null;

    for (const queueItem of queue) {
      throwIfRuntimeAborted(input.runtimeObserver);
      const runsBeforeField = runs.length;
      const field = Array.isArray(baseDefinition.fields)
        ? baseDefinition.fields.find((item: any) => String(item?.key || '').trim() === queueItem.fieldKey)
        : null;
      const label = queueItem.label || String(field?.label || '').trim() || queueItem.fieldKey;
      const description = String(field?.description || '').trim() || label;
      let probeCandidates = await this.buildProbeCandidates(queueItem, field, label, description, pageTruth, input);
      if (probeCandidates.length === 0) {
        attempts.push(this.buildFieldProbeAttempt({
          queueItem,
          startedAt: new Date().toISOString(),
          success: false,
          confirmed: false,
          error: queueItem.candidateHints.exhaustedProtocols.length > 0
            ? 'deterministic_field_probe_protocol_exhausted'
            : 'unsupported_field_probe_control_family',
          details: {
            controlFamily: queueItem.candidateHints.controlFamily,
            declaredControlType: queueItem.candidateHints.declaredControlType,
            exhaustedProtocols: queueItem.candidateHints.exhaustedProtocols,
            exhaustedTargets: queueItem.candidateHints.exhaustedTargets,
            lastFailureKind: queueItem.candidateHints.lastFailureKind,
            nextAction: queueItem.needsLlm || queueItem.candidateHints.exhaustedProtocols.length > 0
              ? 'react_fallback_needed'
              : 'manual_probe_design_needed',
            pageTruthSnapshotId: pageTruth.snapshotId,
          },
        }));
        continue;
      }

      let fieldConfirmed = false;
      for (const candidate of probeCandidates) {
        const probeBudgetCheck = this.ensureProbeBudget(input.runtimeObserver, {
          minimumBudgetMs: this.minProbeExecutionBudgetMs,
          stage: 'field_probe_execution_budget_exhausted',
          queueItem,
          candidate,
        });
        if (!probeBudgetCheck.ok) {
          attempts.push(this.buildBudgetExhaustedAttempt({
            queueItem,
            startedAt: new Date().toISOString(),
            stage: 'field_probe_execution_budget_exhausted',
            minimumBudgetMs: this.minProbeExecutionBudgetMs,
            remainingBudgetMs: probeBudgetCheck.remainingBudgetMs,
            candidate,
          }));
          break;
        }
        const probeStep = this.buildProbeStep(queueItem, baseDefinition, candidate);
        if (!probeStep) {
          continue;
        }
        const probeFormData = this.buildProbeFormData(input.formData, queueItem, candidate);

        const startedAt = new Date().toISOString();
        const injectedSteps = [probeStep];
        const nextDefinition = this.injectProbeSteps(baseDefinition, injectedSteps, {
          isolatedFieldKey: candidate.requiresFullFormContext === true ? null : queueItem.fieldKey,
        });
        const nextProbeDefinition = candidate.requiresTerminalCapture === true
          ? nextDefinition
          : this.stripTerminalSubmitCapture(nextDefinition);
        const nextUiHints = this.mergeDefinitionIntoUiHints(input.uiHints, nextProbeDefinition);

        try {
          const probeExecution = await this.runtimeProber.probeExecution({
            accessMode: 'page_flow',
            templateId: input.templateId || undefined,
            connectorId: input.connectorId,
            processCode: input.processCode,
            processName: input.processName,
            uiHints: nextUiHints,
            tenantId: input.tenantId,
            userId: input.userId,
            formData: candidate.requiresFullFormContext === true
              ? {
                  ...input.formData,
                  ...probeFormData,
                }
              : probeFormData,
            attachments: input.attachments,
            queryPaths: input.queryPaths,
            statusAvailable: input.statusAvailable,
            runtimeObserver: input.runtimeObserver,
          });
          latestProbeExecution = probeExecution;
          const evidence = this.detectFieldProbeEvidence(queueItem, probeExecution);
          runs.push({
            fieldKey: queueItem.fieldKey,
            queueItem,
            candidate,
            probeExecution,
            injectedSteps,
            probeFormData,
            evidence,
          });
          attempts.push(this.buildFieldProbeAttempt({
            queueItem,
            startedAt,
            success: evidence.observed,
            confirmed: evidence.confirmed,
            candidate,
            details: {
              submitSuccess: probeExecution.execution.submitResult.success === true,
              queryPacketSuccess: probeExecution.queryResult?.packet?.success === true,
              observedState: evidence.outcomeState,
              readbackVerified: evidence.readbackVerified,
              uiReadbackVerified: evidence.uiReadbackVerified,
              requestVerified: evidence.requestVerified,
              businessVerified: evidence.businessVerified,
              requestPath: evidence.requestPath,
              readbackPath: evidence.readbackPath,
              submitRequestObserved: evidence.submitRequestObserved,
              probeRequestedValue: evidence.probeRequestedValue,
              usedDifferentialProbe: evidence.usedDifferentialProbe,
              injectedStepCount: injectedSteps.length,
              candidateCount: probeCandidates.length,
              writeContract: this.extractFieldOutcomeContract(probeExecution, queueItem, 'write'),
              readbackContract: this.extractFieldOutcomeContract(probeExecution, queueItem, 'readback'),
              choiceGroupDiagnostics: this.extractChoiceGroupDiagnostics(probeExecution),
              optionLabel: candidate.optionLabel || null,
              optionValue: candidate.optionValue || null,
            },
          }));
          if (evidence.confirmed && !candidate.optionLabel) {
            confirmedProbeSteps.push(probeStep);
            fieldConfirmed = true;
            break;
          }
        } catch (error: any) {
          attempts.push(this.buildFieldProbeAttempt({
            queueItem,
            startedAt,
            success: false,
            confirmed: false,
            candidate,
            error: String(error?.message || error || 'field_probe_failed'),
          }));
        }
      }

      const optionProbeSummary = this.summarizeOptionProbeBindings(
        queueItem,
        runs.slice(runsBeforeField),
      );
      if (optionProbeSummary.complete) {
        attempts.push(this.buildFieldProbeAttempt({
          queueItem,
          startedAt: new Date().toISOString(),
          success: true,
          confirmed: true,
          details: {
            requestVerified: true,
            businessVerified: optionProbeSummary.businessVerified,
            readbackVerified: false,
            submitSuccess: optionProbeSummary.submitSuccess,
            submitRequestObserved: true,
            optionBindings: optionProbeSummary.optionBindings,
            optionProbeRunCount: optionProbeSummary.runCount,
            requiredOptionCount: optionProbeSummary.requiredOptionCount,
            mappedOptionCount: optionProbeSummary.optionBindings.length,
          },
        }));
        fieldConfirmed = true;
      }

      if (!fieldConfirmed) {
        continue;
      }
    }

    const finalDefinition = confirmedProbeSteps.length > 0
      ? this.injectProbeSteps(baseDefinition, confirmedProbeSteps)
      : baseDefinition;
    const finalUiHints = this.mergeDefinitionIntoUiHints(input.uiHints, finalDefinition);
    const finalProbeDefinition = this.stripTerminalSubmitCapture(finalDefinition);
    const finalProbeUiHints = this.mergeDefinitionIntoUiHints(input.uiHints, finalProbeDefinition);

    return {
      queue,
      attempts,
      runs,
      finalProbeExecution: null,
      latestProbeExecution,
      finalUiHints,
      finalDefinition,
      finalProbeUiHints,
      finalProbeDefinition,
    };
  }

  private ensureProbeBudget(
    observer: RuntimeExecutionObserver | undefined,
    details: Record<string, any> & {
      minimumBudgetMs: number;
      stage: string;
    },
  ) {
    const remainingBudgetMs = getRemainingRuntimeBudgetMs(observer);
    if (remainingBudgetMs === null || remainingBudgetMs >= details.minimumBudgetMs) {
      return {
        ok: true as const,
        remainingBudgetMs,
      };
    }
    observer?.stage(details.stage, {
      ...details,
      remainingBudgetMs,
    });
    return {
      ok: false as const,
      remainingBudgetMs,
    };
  }

  private buildBudgetExhaustedAttempt(input: {
    queueItem: FieldProbeQueueItem;
    startedAt: string;
    stage: string;
    minimumBudgetMs: number;
    remainingBudgetMs: number | null;
    candidate?: FieldProbeStepCandidate | null;
  }): BootstrapRuntimeProbeAttempt {
    return {
      phase: 'field_probe',
      strategy: 'field_evidence_evaluation',
      accessPath: 'browser',
      mode: 'deterministic',
      startedAt: input.startedAt,
      finishedAt: new Date().toISOString(),
      success: false,
      confirmed: false,
      candidateDescriptor: input.candidate
        ? {
            source: input.candidate.source,
            protocol: input.candidate.protocol,
            selector: input.candidate.selector,
            elementRef: input.candidate.elementRef,
          }
        : undefined,
      error: 'runtime_budget_exhausted_before_field_probe',
      details: {
        fieldKey: input.queueItem.fieldKey,
        label: input.queueItem.label,
        stage: input.stage,
        minimumBudgetMs: input.minimumBudgetMs,
        remainingBudgetMs: input.remainingBudgetMs,
      },
    };
  }

  private buildQueue(
    fieldProbeResults: BootstrapRuntimeFieldProbeResult[],
    pageTruth: FieldProbePageTruth,
  ) {
    const queue: FieldProbeQueueItem[] = [];
    for (const item of Array.isArray(fieldProbeResults) ? fieldProbeResults : []) {
      const fieldKey = String(item?.fieldKey || '').trim();
      const status = String(item?.probeStatus || '').trim();
      if (!fieldKey || (status !== 'needs_probe' && status !== 'blocked')) {
        continue;
      }
      const base = this.buildQueueItem(item, pageTruth, queue.length + 1);
      queue.push(base);
    }
    return queue;
  }

  private buildQueueItem(
    item: BootstrapRuntimeFieldProbeResult,
    pageTruth: FieldProbePageTruth,
    order: number,
  ): FieldProbeQueueItem {
    const plan = this.asRecord(item.nextProbePlan);
    const hints = this.asRecord(plan.candidateHints);
    const fieldKey = String(item.fieldKey || '').trim();
    return {
      order,
      fieldKey,
      label: String(item.label || '').trim() || null,
      probeStatus: String(item.probeStatus || '').trim(),
      blockingReason: String(item.blockingReason || '').trim() || null,
      objective: String(plan.objective || '').trim() || 'locate_and_write_field',
      needsLlm: plan.needsLlm === true,
      requiredEvidence: Array.isArray(plan.requiredEvidence)
        ? plan.requiredEvidence.map((value) => String(value || '').trim()).filter(Boolean)
        : [],
      interactionProtocol: String(plan.interactionProtocol || '').trim() || null,
      readbackProtocol: String(plan.readbackProtocol || '').trim() || null,
      candidateHints: {
        selector: String(hints.selector || '').trim() || null,
        requestFieldName: String(hints.requestFieldName || '').trim() || null,
        elementRef: String(hints.elementRef || item.runtimeLastAttempt?.elementRef || '').trim() || null,
        controlFamily: String(hints.controlFamily || '').trim() || null,
        declaredControlType: String(hints.declaredControlType || '').trim() || null,
        exhaustedProtocols: Array.isArray(hints.exhaustedProtocols)
          ? hints.exhaustedProtocols.map((value: unknown) => String(value || '').trim()).filter(Boolean)
          : [],
        lastFailureKind: String(hints.lastFailureKind || '').trim() || null,
        exhaustedTargets: Array.isArray(hints.exhaustedTargets)
          ? hints.exhaustedTargets
              .map((value: unknown) => this.asRecord(value))
              .map((value) => ({
                protocol: String(value.protocol || '').trim() || null,
                selector: String(value.selector || '').trim() || null,
                elementRef: String(value.elementRef || '').trim() || null,
              }))
              .filter((value) => value.protocol || value.selector || value.elementRef)
          : [],
      },
      resolvedCandidates: Array.isArray(pageTruth.candidateMap[fieldKey])
        ? pageTruth.candidateMap[fieldKey]
        : [],
    };
  }

  private normalizeDeclaredOptions(value: unknown): RuntimeFieldOptionBinding[] {
    const record = this.asRecord(value);
    const rawOptions = Array.isArray(value)
      ? value
      : Array.isArray(record.options)
        ? record.options
        : [];
    return rawOptions
      .map((option): RuntimeFieldOptionBinding | null => {
        if (typeof option === 'string') {
          const normalized = option.trim();
          return normalized ? { label: normalized, value: normalized } : null;
        }
        const next = this.asRecord(option);
        const label = String(next.label || next.name || next.text || next.value || '').trim();
        const optionValue = String(next.value || next.label || next.name || next.text || '').trim();
        return label || optionValue
          ? {
              label: label || optionValue,
              value: optionValue || label,
            }
          : null;
      })
      .filter((option): option is RuntimeFieldOptionBinding => Boolean(option));
  }

  private dedupeOptionBindings(options: RuntimeFieldOptionBinding[]) {
    const seen = new Set<string>();
    const result: RuntimeFieldOptionBinding[] = [];
    for (const option of options) {
      const key = [option.label || '', option.value || ''].join('::');
      if (!key.replace(/:/g, '') || seen.has(key)) {
        continue;
      }
      seen.add(key);
      result.push(option);
    }
    return result;
  }

  private buildProbeStep(
    queueItem: FieldProbeQueueItem,
    definition: Record<string, any>,
    candidate: FieldProbeStepCandidate,
  ) {
    const controlFamily = this.resolveControlFamily(queueItem);
    const stepType = this.resolveStepType(controlFamily);
    if (!stepType) {
      return null;
    }

    const field = Array.isArray(definition.fields)
      ? definition.fields.find((item: any) => String(item?.key || '').trim() === queueItem.fieldKey)
      : null;
    const label = queueItem.label || String(field?.label || '').trim() || queueItem.fieldKey;
    const description = String(field?.description || '').trim() || label;
    const selector = candidate.selector || queueItem.candidateHints.selector;
    const locatorHintTexts = candidate.locatorHintTexts;
    const runtimeOptions: Record<string, any> = {};
    if (locatorHintTexts.length > 0) {
      runtimeOptions.locatorHintTexts = locatorHintTexts;
    }
    if (candidate.preferredRegionId) {
      runtimeOptions.preferredRegionId = candidate.preferredRegionId;
    }
    if (candidate.preferredFrameUrl) {
      runtimeOptions.preferredFrameUrl = candidate.preferredFrameUrl;
    }
    if (candidate.preferredRole) {
      runtimeOptions.repairedElementRole = candidate.preferredRole;
    }
    if (candidate.elementRef) {
      runtimeOptions.repairedElementRef = candidate.elementRef;
    }
    if (queueItem.interactionProtocol) {
      runtimeOptions.interactionProtocol = queueItem.interactionProtocol;
    }
    if (candidate.protocol) {
      runtimeOptions.fieldProbeProtocol = candidate.protocol;
    }
    if (queueItem.readbackProtocol) {
      runtimeOptions.readbackProtocol = queueItem.readbackProtocol;
    }
    if (candidate.optionLabel || candidate.optionValue) {
      runtimeOptions.interactionDigest = {
        kind: 'choice_group',
        requestedChoices: [candidate.optionLabel || candidate.optionValue].filter(Boolean),
      };
    }
    const target = candidate.elementRef
      ? {
          kind: 'element_ref',
          value: candidate.elementRef,
          label,
          description,
        }
      : selector
      ? {
          kind: stepType === 'upload' ? 'upload' : 'selector',
          value: selector,
          label,
          description,
        }
      : {
          kind: 'text',
          value: label,
          label,
          description,
        };

    return {
      type: stepType,
      fieldKey: queueItem.fieldKey,
      selector: selector || undefined,
      description,
      target: target as any,
      stabilityKey: `field_probe:${queueItem.fieldKey}`,
      ...(Object.keys(runtimeOptions).length > 0
        ? {
          options: {
            __runtime: runtimeOptions,
          },
          }
        : {}),
    } satisfies PageStepDefinition;
  }

  private buildProbeFormData(
    formData: Record<string, any>,
    queueItem: FieldProbeQueueItem,
    candidate: FieldProbeStepCandidate,
  ) {
    const next = this.cloneRecord(formData || {});
    const probeValue = candidate.probeValueOverride !== undefined
      ? candidate.probeValueOverride
      : this.buildDifferentialProbeValue(queueItem, candidate, next[queueItem.fieldKey]);
    if (probeValue === undefined) {
      return next;
    }
    next[queueItem.fieldKey] = probeValue;
    return next;
  }

  private buildDifferentialProbeValue(
    queueItem: FieldProbeQueueItem,
    candidate: FieldProbeStepCandidate,
    currentValue: unknown,
  ): unknown {
    const controlFamily = this.resolveControlFamily(queueItem);
    if (!['text', 'textarea', 'number'].includes(String(controlFamily || '').trim())) {
      return undefined;
    }
    const protocol = String(candidate.protocol || queueItem.interactionProtocol || '').trim().toLowerCase();
    if (protocol && protocol !== 'direct_input' && protocol !== 'table_cell') {
      return undefined;
    }
    const normalizedCurrent = this.normalizeProbeComparableValue(currentValue);
    if (!normalizedCurrent) {
      return undefined;
    }
    const suffix = `__probe__${queueItem.fieldKey}__${String(candidate.elementRef || candidate.selector || 'generic')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .slice(0, 40)}`;
    if (normalizedCurrent.includes(suffix)) {
      return normalizedCurrent;
    }
    return `${normalizedCurrent} ${suffix}`.trim();
  }

  private buildLocatorHintTexts(
    queueItem: FieldProbeQueueItem,
    field: Record<string, any> | null,
    label: string,
    description: string,
    preferredCandidate: FieldProbePageTruthCandidate | null,
  ) {
    const semantic = this.asRecord(field?.semantic);
    const uiHints = this.asRecord(field?.uiHints);
    return Array.from(new Set([
      label,
      description,
      String(field?.key || '').trim(),
      String(queueItem.candidateHints.requestFieldName || '').trim(),
      String(preferredCandidate?.label || '').trim(),
      String(preferredCandidate?.text || '').trim(),
      String(preferredCandidate?.fieldKey || '').trim(),
      String(preferredCandidate?.regionName || '').trim(),
      String(preferredCandidate?.regionSummary || '').trim(),
      String(preferredCandidate?.formName || '').trim(),
      ...(Array.isArray(semantic.aliases)
        ? semantic.aliases.map((item: unknown) => String(item || '').trim())
        : []),
      String(uiHints.groupId || '').trim(),
      String(uiHints.tableId || '').trim(),
    ].filter((value) => Boolean(value) && value.length <= 120)));
  }

  private async buildProbeCandidates(
    queueItem: FieldProbeQueueItem,
    field: Record<string, any> | null,
    label: string,
    description: string,
    pageTruth: FieldProbePageTruth,
    executionInput: {
      processCode: string;
      processName: string;
      formData: Record<string, any>;
      userId?: string;
      tenantId: string;
    },
  ) {
    const deterministic = this.buildDeterministicProbeCandidates(queueItem, field, label, description);
    if (deterministic.length > 0) {
      return this.expandChoiceProbeCandidates(queueItem, field, deterministic, executionInput.formData);
    }
    const reactCandidate = await this.buildReactFallbackCandidate(
      queueItem,
      field,
      label,
      description,
      pageTruth,
      executionInput,
    );
    return reactCandidate ? [reactCandidate] : [];
  }

  private expandChoiceProbeCandidates(
    queueItem: FieldProbeQueueItem,
    field: Record<string, any> | null,
    candidates: FieldProbeStepCandidate[],
    formData: Record<string, any>,
  ) {
    if (!this.isChoiceProbeQueueItem(queueItem, field)) {
      return candidates;
    }
    const options = this.resolveChoiceProbeOptions(field, formData[queueItem.fieldKey]);
    if (options.length <= 1) {
      return candidates;
    }
    const expanded: FieldProbeStepCandidate[] = [];
    for (const candidate of candidates) {
      if (String(candidate.protocol || queueItem.interactionProtocol || '').trim() !== 'choice_group') {
        expanded.push(candidate);
        continue;
      }
      for (const option of options) {
        const optionLabel = String(option.label || option.value || '').trim();
        const optionValue = String(option.value || option.label || '').trim();
        if (!optionLabel && !optionValue) {
          continue;
        }
        expanded.push({
          ...candidate,
          ordinal: expanded.length + 1,
          probeValueOverride: optionValue || optionLabel,
          optionLabel: optionLabel || optionValue,
          optionValue: optionValue || optionLabel,
          requiresTerminalCapture: true,
          requiresFullFormContext: true,
          locatorHintTexts: Array.from(new Set([
            ...candidate.locatorHintTexts,
            optionLabel,
            optionValue,
          ].filter(Boolean))),
          summary: {
            ...candidate.summary,
            optionProbe: true,
            optionLabel: optionLabel || optionValue,
            optionValue: optionValue || optionLabel,
          },
        });
      }
    }
    return expanded.length > 0 ? expanded : candidates;
  }

  private isChoiceProbeQueueItem(
    queueItem: FieldProbeQueueItem,
    field: Record<string, any> | null,
  ) {
    const family = String(
      queueItem.candidateHints.controlFamily
      || queueItem.candidateHints.declaredControlType
      || field?.type
      || '',
    ).toLowerCase();
    const protocol = String(queueItem.interactionProtocol || '').toLowerCase();
    return protocol === 'choice_group'
      || family.includes('checkbox')
      || family.includes('radio')
      || family.includes('select')
      || family.includes('option');
  }

  private resolveChoiceProbeOptions(
    field: Record<string, any> | null,
    currentValue: unknown,
  ) {
    const declared = this.dedupeOptionBindings(this.normalizeDeclaredOptions(field?.options));
    if (declared.length > 0) {
      return declared;
    }
    return this.normalizeChoiceProbeValues(currentValue).map((value) => ({
      label: value,
      value,
    }));
  }

  private normalizeChoiceProbeValues(value: unknown): string[] {
    const values: string[] = [];
    const push = (entry: unknown) => {
      if (entry === undefined || entry === null) {
        return;
      }
      if (Array.isArray(entry)) {
        entry.forEach(push);
        return;
      }
      if (entry && typeof entry === 'object') {
        const record = this.asRecord(entry);
        push(record.value ?? record.label ?? record.name ?? record.text);
        return;
      }
      String(entry)
        .split(/[,\n，、;；|]/g)
        .map((item) => item.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .forEach((item) => values.push(item));
    };
    push(value);
    return Array.from(new Set(values));
  }

  private buildDeterministicProbeCandidates(
    queueItem: FieldProbeQueueItem,
    field: Record<string, any> | null,
    label: string,
    description: string,
  ) {
    const candidates: FieldProbeStepCandidate[] = [];
    const protocols = this.resolveCandidateProtocols(queueItem);
    const exhausted = new Set(queueItem.candidateHints.exhaustedProtocols);
    const remainingProtocols = protocols.filter((protocol) => !exhausted.has(protocol));

    const genericSelector = String(queueItem.candidateHints.selector || '').trim() || null;
    const genericElementRef = String(queueItem.candidateHints.elementRef || '').trim() || null;
    for (const protocol of remainingProtocols) {
      for (const resolvedCandidate of queueItem.resolvedCandidates) {
        if (this.isExhaustedTarget(queueItem, protocol, resolvedCandidate.selector, resolvedCandidate.ref)) {
          continue;
        }
        candidates.push({
          source: 'page_truth',
          ordinal: candidates.length + 1,
          protocol,
          elementRef: resolvedCandidate.ref,
          selector: resolvedCandidate.selector,
          preferredRole: resolvedCandidate.role,
          preferredRegionId: resolvedCandidate.regionId,
          preferredFrameUrl: resolvedCandidate.preferredFrameUrl,
          locatorHintTexts: this.buildLocatorHintTexts(
            queueItem,
            field,
            label,
            description,
            resolvedCandidate,
          ),
          summary: {
            ...(this.summarizeCandidate(resolvedCandidate) || {}),
            protocol,
          },
        });
      }

      const genericDuplicate = candidates.some((candidate) =>
        candidate.selector
        && genericSelector
        && candidate.selector === genericSelector
        && candidate.protocol === protocol,
      );
      if (
        genericElementRef
        && !candidates.some((candidate) => candidate.elementRef === genericElementRef && candidate.protocol === protocol)
        && !this.isExhaustedTarget(queueItem, protocol, null, genericElementRef)
      ) {
        candidates.push({
          source: 'generic',
          ordinal: candidates.length + 1,
          protocol,
          elementRef: genericElementRef,
          selector: genericSelector,
          preferredRole: this.resolvePreferredRoleFromQueueItem(queueItem),
          preferredRegionId: null,
          preferredFrameUrl: null,
          locatorHintTexts: this.buildLocatorHintTexts(
            queueItem,
            field,
            label,
            description,
            null,
          ),
          summary: {
            source: 'generic',
            elementRef: genericElementRef,
            selector: genericSelector,
            fieldKey: queueItem.fieldKey,
            label,
            protocol,
          },
        });
      }

      if ((!genericDuplicate && genericSelector) || (queueItem.resolvedCandidates.length === 0 && genericSelector)) {
        if (this.isExhaustedTarget(queueItem, protocol, genericSelector, null)) {
          continue;
        }
        candidates.push({
          source: 'generic',
          ordinal: candidates.length + 1,
          protocol,
          elementRef: null,
          selector: genericSelector,
          preferredRole: this.resolvePreferredRoleFromQueueItem(queueItem),
          preferredRegionId: null,
          preferredFrameUrl: null,
          locatorHintTexts: this.buildLocatorHintTexts(
            queueItem,
            field,
            label,
            description,
            null,
          ),
          summary: {
            source: 'generic',
            selector: genericSelector,
            fieldKey: queueItem.fieldKey,
            label,
            protocol,
          },
        });
      }
    }

    return candidates;
  }

  private isExhaustedTarget(
    queueItem: FieldProbeQueueItem,
    protocol: string | null,
    selector: string | null,
    elementRef: string | null,
  ) {
    const normalizedProtocol = String(protocol || '').trim();
    const normalizedSelector = String(selector || '').trim();
    const normalizedElementRef = String(elementRef || '').trim();
    return queueItem.candidateHints.exhaustedTargets.some((target) => {
      const targetProtocol = String(target.protocol || '').trim();
      const targetSelector = String(target.selector || '').trim();
      const targetElementRef = String(target.elementRef || '').trim();
      const protocolMatches = !targetProtocol || !normalizedProtocol || targetProtocol === normalizedProtocol;
      const selectorMatches = targetSelector && normalizedSelector && targetSelector === normalizedSelector;
      const elementRefMatches = targetElementRef && normalizedElementRef && targetElementRef === normalizedElementRef;
      return protocolMatches && (selectorMatches || elementRefMatches);
    });
  }

  private resolveCandidateProtocols(queueItem: FieldProbeQueueItem) {
    const direct = String(queueItem.interactionProtocol || '').trim();
    if (direct) {
      return [direct];
    }
    const family = String(
      queueItem.candidateHints.controlFamily
      || queueItem.candidateHints.declaredControlType
      || '',
    ).trim().toLowerCase();
    if (family.includes('file') || family.includes('upload')) return ['file_attachment', 'direct_input'];
    if (family.includes('date') || family.includes('time')) return ['date_with_format', 'direct_input', 'picker_dialog'];
    if (family.includes('checkbox') || family.includes('radio') || family.includes('select') || family.includes('option')) {
      return ['choice_group', 'picker_dialog', 'direct_input'];
    }
    if (family.includes('picker')) return ['picker_dialog', 'choice_group', 'direct_input'];
    if (family.includes('table')) return ['table_cell', 'direct_input'];
    if (family.includes('readonly')) return ['readonly'];
    return ['direct_input'];
  }

  private async buildReactFallbackCandidate(
    queueItem: FieldProbeQueueItem,
    field: Record<string, any> | null,
    label: string,
    description: string,
    pageTruth: FieldProbePageTruth,
    executionInput: {
      processCode: string;
      processName: string;
      formData: Record<string, any>;
      userId?: string;
      tenantId: string;
    },
  ): Promise<FieldProbeStepCandidate | null> {
    const noDeterministicCandidate = queueItem.resolvedCandidates.length === 0
      && !String(queueItem.candidateHints.selector || '').trim();
    if (
      !pageTruth.snapshot
      || (!queueItem.needsLlm && queueItem.candidateHints.exhaustedProtocols.length === 0 && !noDeterministicCandidate)
    ) {
      return null;
    }
    const fallbackProtocol = this.resolveReactFallbackProtocol(queueItem);
    const fallbackStep = this.buildReactFallbackStep(queueItem, field, label, description, fallbackProtocol);
    if (!fallbackStep) {
      return null;
    }

    const judgement = await this.stepRepairEngine.repair({
      step: fallbackStep,
      reason: queueItem.candidateHints.lastFailureKind || queueItem.blockingReason || 'field_probe_protocol_exhausted',
      snapshot: pageTruth.snapshot,
      processCode: executionInput.processCode,
      processName: executionInput.processName,
      fields: [field]
        .filter((item): item is Record<string, any> => Boolean(item))
        .map((item) => ({
          key: String(item.key || queueItem.fieldKey || '').trim(),
          label: String(item.label || queueItem.label || '').trim(),
          type: String(item.type || queueItem.candidateHints.controlFamily || queueItem.candidateHints.declaredControlType || '').trim(),
        })),
      formData: executionInput.formData,
      trace: {
        scope: 'bootstrap.field_probe.react_fallback',
        tenantId: executionInput.tenantId,
        userId: executionInput.userId,
        tags: ['bootstrap', 'field_probe', 'react_fallback'],
        metadata: {
          fieldKey: queueItem.fieldKey,
          exhaustedProtocols: queueItem.candidateHints.exhaustedProtocols,
          lastFailureKind: queueItem.candidateHints.lastFailureKind,
        },
      },
    });

    if (!judgement.canRepair || !judgement.repairedStep) {
      return null;
    }

    const repairedStep = judgement.repairedStep;
    const elementRef = repairedStep.target?.kind === 'element_ref'
      ? repairedStep.target.value
      : judgement.matchedElementRef || null;
    const selector = String(repairedStep.selector || judgement.matchedSelector || '').trim() || null;
    const matchedCandidate = this.findPageTruthCandidateByRefOrSelector(
      queueItem.resolvedCandidates,
      elementRef,
      selector,
    );
    if (this.isExhaustedTarget(queueItem, fallbackProtocol, selector, elementRef)) {
      return null;
    }

    return {
      source: 'react_fallback',
      ordinal: 1,
      protocol: fallbackProtocol,
      elementRef,
      selector,
      preferredRole: String((repairedStep.options as Record<string, any> | undefined)?.__runtime?.repairedElementRole || '').trim()
        || matchedCandidate?.role
        || null,
      preferredRegionId: String((repairedStep.options as Record<string, any> | undefined)?.__runtime?.preferredRegionId || '').trim()
        || matchedCandidate?.regionId
        || null,
      preferredFrameUrl: String((repairedStep.options as Record<string, any> | undefined)?.__runtime?.preferredFrameUrl || '').trim()
        || matchedCandidate?.preferredFrameUrl
        || null,
      locatorHintTexts: this.buildLocatorHintTexts(queueItem, field, label, description, matchedCandidate || null),
      summary: {
        source: 'react_fallback',
        fieldKey: queueItem.fieldKey,
        label,
        protocol: fallbackProtocol,
        selector,
        elementRef,
        confidence: judgement.confidence,
        repairSource: judgement.source,
        llmSucceeded: judgement.llmSucceeded,
        reasoning: judgement.reasoning.slice(0, 5),
      },
    };
  }

  private buildReactFallbackStep(
    queueItem: FieldProbeQueueItem,
    field: Record<string, any> | null,
    label: string,
    description: string,
    protocol: string,
  ): PageStepDefinition | null {
    const controlFamily = this.resolveControlFamily(queueItem) || this.resolveControlFamilyFromProtocol(protocol);
    const stepType = this.resolveStepType(controlFamily);
    if (!stepType) {
      return null;
    }
    return {
      type: stepType,
      fieldKey: queueItem.fieldKey,
      description,
      target: {
        kind: 'text',
        value: label,
        label,
        description,
      },
      options: {
        __runtime: {
          fieldProbeProtocol: protocol,
          interactionProtocol: queueItem.interactionProtocol || protocol,
          readbackProtocol: queueItem.readbackProtocol || null,
          locatorHintTexts: this.buildLocatorHintTexts(queueItem, field, label, description, null),
        },
      },
    } satisfies PageStepDefinition;
  }

  private resolveReactFallbackProtocol(queueItem: FieldProbeQueueItem) {
    const protocols = this.resolveCandidateProtocols({
      ...queueItem,
      interactionProtocol: null,
    });
    const exhausted = new Set(queueItem.candidateHints.exhaustedProtocols);
    return protocols.find((protocol) => !exhausted.has(protocol))
      || protocols[0]
      || 'direct_input';
  }

  private resolveControlFamilyFromProtocol(protocol: string) {
    switch (protocol) {
      case 'file_attachment':
        return 'file';
      case 'choice_group':
      case 'picker_dialog':
        return 'select';
      case 'date_with_format':
      case 'direct_input':
        return 'text';
      case 'table_cell':
        return 'text';
      case 'readonly':
        return null;
      default:
        return 'text';
    }
  }

  private findPageTruthCandidateByRefOrSelector(
    candidates: FieldProbePageTruthCandidate[],
    elementRef: string | null,
    selector: string | null,
  ) {
    return candidates.find((candidate) =>
      (elementRef && candidate.ref === elementRef)
      || (selector && candidate.selector === selector))
      || null;
  }

  private resolveControlFamily(queueItem: FieldProbeQueueItem) {
    const raw = String(
      queueItem.candidateHints.controlFamily
      || queueItem.candidateHints.declaredControlType
      || '',
    ).trim().toLowerCase();
    if (!raw) {
      return null;
    }
    if (raw.includes('textarea') || raw.includes('multi_line')) return 'textarea';
    if (raw.includes('file') || raw.includes('upload')) return 'file';
    if (raw.includes('checkbox')) return 'checkbox';
    if (raw.includes('radio')) return 'radio';
    if (raw.includes('select') || raw.includes('option') || raw.includes('dropdown')) return 'select';
    if (raw.includes('date') || raw.includes('time')) return 'date';
    if (raw.includes('number') || raw.includes('numeric')) return 'number';
    if (raw.includes('text') || raw.includes('input')) return 'text';
    return raw || null;
  }

  private resolveStepType(controlFamily: string | null) {
    switch (controlFamily) {
      case 'text':
      case 'textarea':
      case 'number':
      case 'date':
        return 'input' as const;
      case 'select':
      case 'radio':
      case 'checkbox':
        return 'select' as const;
      case 'file':
        return 'upload' as const;
      default:
        return null;
    }
  }

  private injectProbeSteps(
    definition: Record<string, any>,
    probeSteps: PageStepDefinition[],
    options?: {
      isolatedFieldKey?: string | null;
    },
  ) {
    const nextDefinition = this.cloneRecord(definition);
    const runtime = this.asRecord(nextDefinition.runtime);
    const preflight = this.asRecord(runtime.preflight);
    const preflightSteps = Array.isArray(preflight.steps) ? preflight.steps.map((item) => this.cloneRecord(item)) : [];
    if (preflightSteps.length > 0) {
      runtime.preflight = {
        ...preflight,
        steps: this.mergeProbeSteps(preflightSteps, probeSteps, options?.isolatedFieldKey || null),
      };
      nextDefinition.runtime = runtime;
      return nextDefinition;
    }

    const actions = this.asRecord(nextDefinition.actions);
    const submit = this.asRecord(actions.submit);
    const submitSteps = Array.isArray(submit.steps) ? submit.steps.map((item) => this.cloneRecord(item)) : [];
    if (submitSteps.length > 0) {
      actions.submit = {
        ...submit,
        steps: this.mergeProbeSteps(submitSteps, probeSteps, options?.isolatedFieldKey || null),
      };
      nextDefinition.actions = actions;
    }

    return nextDefinition;
  }

  private mergeProbeSteps(
    existingSteps: Record<string, any>[],
    probeSteps: PageStepDefinition[],
    isolatedFieldKey: string | null = null,
  ) {
    const preserved = existingSteps.filter((step) => !this.isSyntheticProbeStep(step));
    const probeByFieldKey = new Map<string, PageStepDefinition>();
    for (const probeStep of Array.isArray(probeSteps) ? probeSteps : []) {
      const fieldKey = String(probeStep?.fieldKey || '').trim();
      if (fieldKey) {
        probeByFieldKey.set(fieldKey, probeStep);
      }
    }

    const merged: Record<string, any>[] = [];
    for (const step of preserved) {
      const fieldKey = String(step?.fieldKey || '').trim();
      if (
        isolatedFieldKey
        && fieldKey
        && this.isFieldMutationStep(step)
        && fieldKey !== isolatedFieldKey
      ) {
        continue;
      }
      if (
        fieldKey
        && this.isFieldMutationStep(step)
        && probeByFieldKey.has(fieldKey)
      ) {
        merged.push(this.cloneRecord(probeByFieldKey.get(fieldKey)));
        probeByFieldKey.delete(fieldKey);
        continue;
      }
      merged.push(step);
    }

    const remainingProbeSteps = (Array.isArray(probeSteps) ? probeSteps : [])
      .filter((step) => {
        const fieldKey = String(step?.fieldKey || '').trim();
        return !fieldKey || probeByFieldKey.has(fieldKey);
      });
    if (remainingProbeSteps.length === 0) {
      return merged;
    }
    return this.insertProbeSteps(merged, remainingProbeSteps);
  }

  private stripTerminalSubmitCapture(definition: Record<string, any>) {
    const nextDefinition = this.cloneRecord(definition);
    const runtime = this.asRecord(nextDefinition.runtime);
    const preflight = this.asRecord(runtime.preflight);
    const preflightSteps = Array.isArray(preflight.steps)
      ? preflight.steps.map((item) => this.cloneRecord(item))
      : [];
    if (preflightSteps.length > 0) {
      runtime.preflight = {
        ...preflight,
        steps: preflightSteps.filter((step) => !this.isTerminalCaptureSubmitStep(step)),
      };
      nextDefinition.runtime = runtime;
    }

    const actions = this.asRecord(nextDefinition.actions);
    const submit = this.asRecord(actions.submit);
    const submitSteps = Array.isArray(submit.steps)
      ? submit.steps.map((item) => this.cloneRecord(item))
      : [];
    if (submitSteps.length > 0) {
      actions.submit = {
        ...submit,
        steps: submitSteps.filter((step) => !this.isTerminalCaptureSubmitStep(step)),
      };
      nextDefinition.actions = actions;
    }

    const nextRuntime = this.asRecord(nextDefinition.runtime);
    if (nextRuntime.networkSubmit) {
      delete nextRuntime.networkSubmit;
      nextDefinition.runtime = nextRuntime;
    }

    return nextDefinition;
  }

  private isTerminalCaptureSubmitStep(step: Record<string, any>) {
    return String(step?.type || '').trim().toLowerCase() === 'evaluate'
      && String(step?.builtin || '').trim() === 'capture_form_submit';
  }

  private insertProbeSteps(existingSteps: Record<string, any>[], probeSteps: PageStepDefinition[]) {
    const preserved = existingSteps.filter((step) => !this.isSyntheticProbeStep(step));
    const insertIndex = this.findProbeInsertIndex(preserved);
    return [
      ...preserved.slice(0, insertIndex),
      ...probeSteps.map((step) => this.cloneRecord(step)),
      ...preserved.slice(insertIndex),
    ];
  }

  private isSyntheticProbeStep(step: Record<string, any>) {
    const stabilityKey = String(step?.stabilityKey || '').trim();
    return stabilityKey.startsWith('field_probe:');
  }

  private isFieldMutationStep(step: Record<string, any>) {
    const type = String(step?.type || '').trim().toLowerCase();
    if (['input', 'select', 'upload', 'extract'].includes(type)) {
      return true;
    }
    if (type !== 'click') {
      return false;
    }
    return Boolean(String(step?.fieldKey || '').trim());
  }

  private findProbeInsertIndex(steps: Record<string, any>[]) {
    const captureIndex = steps.findIndex((step) =>
      String(step?.type || '').trim().toLowerCase() === 'evaluate'
      && String(step?.builtin || '').trim() === 'capture_form_submit');
    if (captureIndex >= 0) {
      return captureIndex;
    }
    return steps.length;
  }

  private detectFieldProbeEvidence(
    queueItem: FieldProbeQueueItem,
    probeExecution: BootstrapRuntimeProbeExecutionResult,
  ): FieldProbeExecutionEvidence {
    const extractedValues = extractPreflightValuesFromExecutionPayload(probeExecution.execution.submitResult)
      || extractPreflightValuesFromExecutionPayload(probeExecution.execution.packet)
      || {};
    const fieldOutcomes = this.asRecord(extractedValues.fieldOutcomes);
    const matchingOutcome = Object.entries(fieldOutcomes)
      .find(([identity]) => this.fieldMatchesQueueItem(identity, queueItem))?.[1];
    const requestEvidence = this.findFieldValueEvidenceInProbeSubmitRequest(queueItem, matchingOutcome, probeExecution);
    const readbackEvidence = this.findFieldValueEvidenceInProbeStatusReadback(queueItem, matchingOutcome, probeExecution);
    const probeRequestedValue = this.resolveProbeRequestedValue(queueItem, matchingOutcome, probeExecution);
    const uiReadbackVerified = Boolean(
      matchingOutcome
      && typeof matchingOutcome === 'object'
      && !Array.isArray(matchingOutcome)
      && (matchingOutcome as Record<string, any>).readbackVerified === true,
    );
    if (matchingOutcome && typeof matchingOutcome === 'object' && !Array.isArray(matchingOutcome)) {
      const outcome = matchingOutcome as Record<string, any>;
      const outcomeState = String(outcome.state || '').trim();
      const readbackVerified = readbackEvidence.verified;
      const requestVerified = requestEvidence.verified;
      const submitRequestObserved = requestEvidence.observed;
      const businessVerified = readbackEvidence.verified;
      const confirmed = outcomeState === 'system_derived'
        || outcomeState === 'readonly'
        || businessVerified
        || requestVerified;
      return {
        observed: ['filled', 'choice_selected', 'upload_attached', 'system_derived', 'readonly']
          .includes(outcomeState),
        confirmed,
        outcomeState: outcomeState || null,
        uiReadbackVerified,
        readbackVerified,
        requestVerified,
        businessVerified,
        requestPath: requestEvidence.path,
        readbackPath: readbackEvidence.path,
        requestValue: requestEvidence.value,
        submitRequestObserved,
        probeRequestedValue,
        usedDifferentialProbe: this.isDifferentialProbeValue(probeRequestedValue, queueItem.fieldKey),
      };
    }

    const filledFields = this.asRecord(extractedValues.filledFields);
    const filled = Object.keys(filledFields).some((identity) =>
      filledFields[identity] === true && this.fieldMatchesQueueItem(identity, queueItem));
    return {
      observed: filled,
      confirmed: false,
      outcomeState: null,
      uiReadbackVerified: false,
      readbackVerified: false,
      requestVerified: requestEvidence.verified,
      businessVerified: readbackEvidence.verified,
      requestPath: requestEvidence.path,
      readbackPath: readbackEvidence.path,
      requestValue: requestEvidence.value,
      submitRequestObserved: requestEvidence.observed,
      probeRequestedValue,
      usedDifferentialProbe: this.isDifferentialProbeValue(probeRequestedValue, queueItem.fieldKey),
    };
  }

  private summarizeOptionProbeBindings(
    queueItem: FieldProbeQueueItem,
    runs: BootstrapRuntimeFieldProbeQueueExecutionRun[],
  ) {
    const optionRuns = runs.filter((run) =>
      run.queueItem.fieldKey === queueItem.fieldKey
      && Boolean(run.candidate.optionLabel || run.candidate.optionValue));
    const requiredOptions = this.dedupeRuntimeStrings(optionRuns
      .map((run) => String(run.candidate.optionLabel || run.candidate.optionValue || '').trim())
      .filter(Boolean));
    const optionBindings: RuntimeFieldOptionBinding[] = [];
    for (const run of optionRuns) {
      const optionLabel = String(run.candidate.optionLabel || run.candidate.optionValue || '').trim();
      const optionValue = String(run.candidate.optionValue || run.candidate.optionLabel || '').trim();
      if (!optionLabel && !optionValue) {
        continue;
      }
      const diff = this.findChoiceOptionRequestDiff(run, optionBindings);
      if (!diff) {
        continue;
      }
      optionBindings.push({
        label: optionLabel || optionValue,
        value: optionValue || optionLabel,
        requestPath: diff.path,
        requestScope: diff.scope,
        requestValue: String(diff.selectedValue ?? '').trim(),
        selectedValue: String(diff.selectedValue ?? '').trim(),
        unselectedValue: diff.unselectedValue === undefined || diff.unselectedValue === null
          ? null
          : String(diff.unselectedValue).trim(),
        verified: true,
        evidence: ['option_binding', 'request_binding'],
      });
    }
    const mappedLabels = new Set(optionBindings.map((binding) =>
      String(binding.label || binding.value || '').trim()));
    const complete = requiredOptions.length > 0
      && requiredOptions.every((option) => mappedLabels.has(option));
    return {
      complete,
      submitSuccess: optionRuns.some((run) => run.probeExecution.execution.submitResult.success === true),
      businessVerified: optionRuns.some((run) => run.probeExecution.execution.submitResult.success === true),
      runCount: optionRuns.length,
      requiredOptionCount: requiredOptions.length,
      optionBindings,
    };
  }

  private findChoiceOptionRequestDiff(
    run: BootstrapRuntimeFieldProbeQueueExecutionRun,
    existingBindings: RuntimeFieldOptionBinding[],
  ) {
    const targets = this.buildProbeSubmitRequestEvidenceTargets(run.probeExecution)
      .filter((target) => /captureEvents\.\d+\.fields$/.test(target.scope));
    if (targets.length === 0) {
      return null;
    }
    const optionValue = String(run.candidate.optionValue || run.candidate.optionLabel || '').trim();
    const requestedValue = this.normalizeProbeComparableValue(optionValue || run.evidence.probeRequestedValue);
    const flattened = targets.flatMap((target) =>
      this.flattenProbeRequestValues(target.value)
        .map((entry) => ({
          evidencePath: entry.path ? `${target.scope}.${entry.path}` : target.scope,
          path: entry.path,
          scope: this.resolveChoiceProbeRequestScope(target.scope),
          value: entry.value,
        })))
      .filter((entry) => String(entry.path || '').trim());
    const usedPaths = new Set(existingBindings
      .map((binding) => [
        String((binding as any).requestScope || 'body').trim() || 'body',
        String(binding.requestPath || '').trim(),
      ].join(':'))
      .filter((value) => !value.endsWith(':')));
    const positive = flattened
      .filter((entry) => !usedPaths.has([entry.scope, entry.path].join(':')))
      .filter((entry) => this.isLikelySelectedChoiceRequestValue(entry.value))
      .filter((entry) => !this.pathLooksUnrelatedToChoiceProbe(entry.evidencePath))
      .sort((left, right) => this.scoreChoiceDiffPath(right.evidencePath, requestedValue) - this.scoreChoiceDiffPath(left.evidencePath, requestedValue))[0];
    if (!positive) {
      return null;
    }
    const siblingValues = flattened.filter((entry) =>
      this.choiceDiffPathsLookRelated(entry.evidencePath, positive.evidencePath)
      && entry.evidencePath !== positive.evidencePath);
    const unselected = siblingValues.find((entry) => this.isLikelyUnselectedChoiceRequestValue(entry.value));
    return {
      path: positive.path,
      scope: positive.scope,
      selectedValue: positive.value,
      unselectedValue: unselected?.value ?? null,
    };
  }

  private dedupeRuntimeStrings(values: unknown[]) {
    return Array.from(new Set(values.map((value) => String(value || '').trim()).filter(Boolean)));
  }

  private resolveChoiceProbeRequestScope(scope: string): 'body' | 'query' | 'headers' {
    const normalized = String(scope || '').trim();
    if (normalized === 'query' || /\.query$/.test(normalized)) {
      return 'query';
    }
    if (normalized === 'headers' || /\.headers$/.test(normalized)) {
      return 'headers';
    }
    return 'body';
  }

  private flattenProbeRequestValues(value: unknown, prefix = '', depth = 0): Array<{ path: string; value: unknown }> {
    if (depth > 12) {
      return [];
    }
    const current = typeof value === 'string'
      ? this.tryParseProbeJson(value) ?? value
      : value;
    if (!current || typeof current !== 'object') {
      return prefix ? [{ path: prefix, value: current }] : [];
    }
    if (Array.isArray(current)) {
      return current.flatMap((item, index) =>
        this.flattenProbeRequestValues(item, prefix ? `${prefix}.${index}` : String(index), depth + 1));
    }
    return Object.entries(current).flatMap(([key, child]) =>
      this.flattenProbeRequestValues(child, prefix ? `${prefix}.${key}` : key, depth + 1));
  }

  private isLikelySelectedChoiceRequestValue(value: unknown) {
    const normalized = String(value ?? '').trim().toLowerCase();
    return normalized === '1'
      || normalized === 'true'
      || normalized === 'yes'
      || normalized === 'on'
      || normalized === '是'
      || normalized === 'checked'
      || normalized === 'selected';
  }

  private isLikelyUnselectedChoiceRequestValue(value: unknown) {
    const normalized = String(value ?? '').trim().toLowerCase();
    return normalized === '0'
      || normalized === 'false'
      || normalized === 'no'
      || normalized === 'off'
      || normalized === '否'
      || normalized === ''
      || normalized === 'unchecked'
      || normalized === 'unselected';
  }

  private pathLooksUnrelatedToChoiceProbe(path: string) {
    const normalized = String(path || '').toLowerCase();
    return /\.(filename|fileurl|mimetype|createdate|content|title|subject|token|csrf|id|date|time)$/.test(normalized)
      || /attachments\.\d+\./i.test(normalized);
  }

  private choiceDiffPathsLookRelated(left: string, right: string) {
    const leftParent = left.split('.').slice(0, -1).join('.');
    const rightParent = right.split('.').slice(0, -1).join('.');
    return Boolean(leftParent && rightParent && leftParent === rightParent);
  }

  private scoreChoiceDiffPath(path: string, requestedValue: string) {
    let score = 0;
    if (/\.fields\./.test(path)) score += 8;
    if (/\.form[^.]*\./i.test(path)) score += 8;
    if (/\.field\d+$/i.test(path)) score += 6;
    if (requestedValue && path.includes(requestedValue)) score += 3;
    return score;
  }

  private findFieldValueEvidenceInProbeSubmitRequest(
    queueItem: FieldProbeQueueItem,
    matchingOutcome: unknown,
    probeExecution: BootstrapRuntimeProbeExecutionResult,
  ) {
    const targets = this.buildProbeSubmitRequestEvidenceTargets(probeExecution);
    const requestedValue = this.resolveProbeRequestedValue(queueItem, matchingOutcome, probeExecution);
    if (targets.length === 0 || this.isEmptyProbeComparableValue(requestedValue)) {
      return {
        observed: targets.length > 0,
        verified: false,
        path: null,
        value: null,
      };
    }

    const expectedPaths = this.collectProbeRequestEvidencePaths(queueItem, matchingOutcome);
    for (const target of targets) {
      for (const path of expectedPaths) {
        const actual = this.readProbePath(target.value, path);
        if (this.probeValuesMatch(actual, requestedValue)) {
          return {
            observed: true,
            verified: true,
            path: path ? `${target.scope}.${path}` : target.scope,
            value: actual,
          };
        }
      }
    }

    for (const target of targets) {
      const found = this.findProbeValuePath(target.value, requestedValue);
      if (found) {
        return {
          observed: true,
          verified: true,
          path: `${target.scope}.${found.path}`,
          value: found.value,
        };
      }
    }

    return {
      observed: true,
      verified: false,
      path: null,
      value: null,
    };
  }

  private findFieldValueEvidenceInProbeStatusReadback(
    queueItem: FieldProbeQueueItem,
    matchingOutcome: unknown,
    probeExecution: BootstrapRuntimeProbeExecutionResult,
  ) {
    const requestedValue = this.resolveProbeRequestedValue(queueItem, matchingOutcome, probeExecution);
    if (!probeExecution.queryResult || this.isEmptyProbeComparableValue(requestedValue)) {
      return {
        verified: false,
        path: null,
        value: null,
      };
    }
    const statusResult = this.asRecord(probeExecution.queryResult.statusResult);
    const packet = this.asRecord(probeExecution.queryResult.packet);
    const packetOutput = this.asRecord(packet.output);
    const statusDetail = this.asRecord(statusResult.statusDetail);
    const candidates = [
      { scope: 'statusResult', value: statusResult },
      { scope: 'statusDetail', value: statusDetail },
      { scope: 'packetOutput', value: packetOutput },
    ].filter((item) => !this.isEmptyRequestEvidenceValue(item.value));
    for (const candidate of candidates) {
      const found = this.findProbeValuePath(candidate.value, requestedValue);
      if (found) {
        return {
          verified: true,
          path: `${candidate.scope}.${found.path}`,
          value: found.value,
        };
      }
    }
    return {
      verified: false,
      path: null,
      value: null,
    };
  }

  private buildProbeSubmitRequestEvidenceTargets(probeExecution: BootstrapRuntimeProbeExecutionResult) {
    const metadata = this.asRecord(probeExecution.execution.submitResult?.metadata);
    const request = this.asRecord(metadata.request);
    const targets: Array<{ scope: string; value: unknown }> = [];
    const pushTarget = (scope: string, value: unknown) => {
      const normalizedScope = String(scope || '').trim();
      if (!normalizedScope || this.isEmptyRequestEvidenceValue(value)) {
        return;
      }
      targets.push({ scope: normalizedScope, value });
    };

    pushTarget('body', this.restoreMaskedBodyShape(request.body));
    pushTarget('query', request.query);
    pushTarget('headers', request.headers);

    const preflight = this.asRecord(metadata.preflight);
    const extractedValues = this.asRecord(preflight.extractedValues);
    this.appendCapturedProbeSubmitRequestTargets(targets, extractedValues.submitCaptureEvents, 'captureEvents');
    this.appendCapturedProbeSubmitRequestTargets(targets, extractedValues.submitCaptureCandidates, 'captureCandidates');
    this.appendCapturedProbeSubmitRequestTargets(targets, this.asRecord(metadata.extractedValues).submitCaptureEvents, 'metadataCaptureEvents');
    this.appendCapturedProbeSubmitRequestTargets(targets, this.asRecord(metadata.extractedValues).submitCaptureCandidates, 'metadataCaptureCandidates');
    return targets;
  }

  private appendCapturedProbeSubmitRequestTargets(
    targets: Array<{ scope: string; value: unknown }>,
    value: unknown,
    prefix: string,
  ) {
    if (!Array.isArray(value)) {
      return;
    }
    value.forEach((item, index) => {
      const event = this.asRecord(item);
      if (Object.keys(event).length === 0) {
        return;
      }
      const baseScope = `${prefix}.${index}`;
      const fields = this.restoreMaskedBodyShape(event.fields);
      if (!this.isEmptyRequestEvidenceValue(fields)) {
        targets.push({ scope: `${baseScope}.fields`, value: fields });
      }
      const parsedRawBody = this.parseSubmitRequestRawBody(event.rawBody, event.bodyMode);
      if (!this.isEmptyRequestEvidenceValue(parsedRawBody)) {
        targets.push({ scope: `${baseScope}.rawBody`, value: parsedRawBody });
      }
      const query = this.extractSubmitRequestQuery(event);
      if (!this.isEmptyRequestEvidenceValue(query)) {
        targets.push({ scope: `${baseScope}.query`, value: query });
      }
      if (!this.isEmptyRequestEvidenceValue(event.headers)) {
        targets.push({ scope: `${baseScope}.headers`, value: event.headers });
      }
    });
  }

  private collectProbeRequestEvidencePaths(queueItem: FieldProbeQueueItem, matchingOutcome: unknown) {
    const outcome = this.asRecord(matchingOutcome);
    return Array.from(new Set([
      String(queueItem.candidateHints.requestFieldName || '').trim(),
      String(outcome.requestFieldName || '').trim(),
      String(outcome.actualFieldName || '').trim(),
      String(outcome.fieldName || '').trim(),
      queueItem.fieldKey,
      String(queueItem.label || '').trim(),
    ].filter(Boolean)));
  }

  private resolveProbeRequestedValue(
    queueItem: FieldProbeQueueItem,
    matchingOutcome: unknown,
    probeExecution: BootstrapRuntimeProbeExecutionResult,
  ) {
    const outcome = this.asRecord(matchingOutcome);
    if (!this.isEmptyProbeComparableValue(outcome.requestedValue)) {
      return outcome.requestedValue;
    }
    const metadata = this.asRecord(probeExecution.execution.submitResult?.metadata);
    const preflight = this.asRecord(metadata.preflight);
    const extractedValues = this.asRecord(preflight.extractedValues);
    const fieldProbeAttempts = Array.isArray(extractedValues.fieldProbeAttempts)
      ? extractedValues.fieldProbeAttempts
      : [];
    const matchingAttempt = fieldProbeAttempts
      .map((item) => this.asRecord(item))
      .reverse()
      .find((item) =>
        this.fieldMatchesQueueItem(String(item.fieldKey || '').trim(), queueItem)
        || (item.label ? this.fieldMatchesQueueItem(String(item.label || '').trim(), queueItem) : false));
    return matchingAttempt && !this.isEmptyProbeComparableValue(matchingAttempt.requestedValue)
      ? matchingAttempt.requestedValue
      : undefined;
  }

  private isDifferentialProbeValue(value: unknown, fieldKey: string) {
    const normalized = this.normalizeProbeComparableValue(value);
    if (!normalized) {
      return false;
    }
    return normalized.includes(`__probe__${String(fieldKey || '').trim()}__`);
  }

  private parseSubmitRequestRawBody(rawBody: unknown, bodyMode: unknown) {
    if (rawBody === undefined || rawBody === null) {
      return null;
    }
    if (rawBody && typeof rawBody === 'object') {
      return rawBody;
    }
    const text = String(rawBody || '').trim();
    if (!text) {
      return null;
    }
    const parsedJson = this.tryParseProbeJson(text);
    if (parsedJson) {
      return parsedJson;
    }
    const mode = String(bodyMode || '').trim().toLowerCase();
    if (mode === 'form' || text.includes('=')) {
      const params = new URLSearchParams(text);
      const result: Record<string, unknown> = {};
      for (const [key, value] of params.entries()) {
        const parsedValue = this.tryParseProbeJson(value) ?? value;
        if (result[key] === undefined) {
          result[key] = parsedValue;
        } else if (Array.isArray(result[key])) {
          (result[key] as unknown[]).push(parsedValue);
        } else {
          result[key] = [result[key], parsedValue];
        }
      }
      return Object.keys(result).length > 0 ? result : null;
    }
    return text;
  }

  private extractSubmitRequestQuery(event: Record<string, any>) {
    const explicit = event.query;
    if (!this.isEmptyRequestEvidenceValue(explicit)) {
      return explicit;
    }
    const url = String(event.action || event.url || '').trim();
    if (!url) {
      return null;
    }
    try {
      const parsed = new URL(url);
      const result: Record<string, unknown> = {};
      parsed.searchParams.forEach((value, key) => {
        if (result[key] === undefined) {
          result[key] = value;
        } else if (Array.isArray(result[key])) {
          (result[key] as unknown[]).push(value);
        } else {
          result[key] = [result[key], value];
        }
      });
      return Object.keys(result).length > 0 ? result : null;
    } catch {
      return null;
    }
  }

  private restoreMaskedBodyShape(value: unknown) {
    if (typeof value === 'string') {
      const parsed = this.tryParseProbeJson(value);
      return parsed ?? value;
    }
    return value;
  }

  private readProbePath(value: unknown, path: string) {
    const normalizedPath = String(path || '').trim();
    if (!normalizedPath) {
      return value;
    }
    const segments = normalizedPath.split('.').filter(Boolean);
    let current: any = value;
    for (const segment of segments) {
      if (typeof current === 'string') {
        const parsed = this.tryParseProbeJson(current);
        if (parsed === null) {
          return undefined;
        }
        current = parsed;
      }
      if (current === null || current === undefined || typeof current !== 'object') {
        return undefined;
      }
      current = Array.isArray(current) && /^\d+$/.test(segment)
        ? current[Number(segment)]
        : current[segment];
    }
    return current;
  }

  private findProbeValuePath(
    value: unknown,
    expected: unknown,
    prefix = '',
    depth = 0,
  ): { path: string; value: unknown } | null {
    if (this.isEmptyProbeComparableValue(expected) || depth > 12) {
      return null;
    }
    const current = typeof value === 'string'
      ? this.tryParseProbeJson(value) ?? value
      : value;
    if (!current || typeof current !== 'object') {
      return this.probeValuesMatch(current, expected)
        ? { path: prefix || '$', value: current }
        : null;
    }
    if (Array.isArray(current)) {
      for (let index = 0; index < current.length; index += 1) {
        const result = this.findProbeValuePath(
          current[index],
          expected,
          prefix ? `${prefix}.${index}` : String(index),
          depth + 1,
        );
        if (result) {
          return result;
        }
      }
      return this.probeValuesMatch(current, expected)
        ? { path: prefix || '$', value: current }
        : null;
    }
    for (const [key, child] of Object.entries(current)) {
      const result = this.findProbeValuePath(
        child,
        expected,
        prefix ? `${prefix}.${key}` : key,
        depth + 1,
      );
      if (result) {
        return result;
      }
    }
    return typeof value === 'string' && this.probeValuesMatch(value, expected)
      ? { path: prefix || '$', value }
      : null;
  }

  private probeValuesMatch(actual: unknown, expected: unknown) {
    if (this.isEmptyProbeComparableValue(actual) || this.isEmptyProbeComparableValue(expected)) {
      return false;
    }
    const expectedValues = Array.isArray(expected) ? expected : [expected];
    const actualText = this.normalizeProbeComparableValue(actual);
    const actualCompact = this.compactProbeComparableValue(actualText);
    return expectedValues.some((item) => {
      const expectedText = this.normalizeProbeComparableValue(item);
      if (!expectedText) {
        return false;
      }
      const expectedCompact = this.compactProbeComparableValue(expectedText);
      return actualText === expectedText
        || (actualCompact && expectedCompact && actualCompact === expectedCompact)
        || (
          actualCompact.length >= Math.max(expectedCompact.length, 4)
          && expectedCompact.length >= 4
          && actualCompact.includes(expectedCompact)
        );
    });
  }

  private normalizeProbeComparableValue(value: unknown) {
    if (Array.isArray(value)) {
      return value.map((item) => this.normalizeProbeComparableValue(item)).filter(Boolean).join('、');
    }
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      const preferred = record.filename ?? record.name ?? record.label ?? record.value ?? record.text;
      if (preferred !== undefined && preferred !== null) {
        return this.normalizeProbeComparableValue(preferred);
      }
      try {
        return JSON.stringify(value);
      } catch {
        return String(value);
      }
    }
    return String(value ?? '').replace(/\s+/g, ' ').trim();
  }

  private compactProbeComparableValue(value: unknown) {
    return this.normalizeProbeComparableValue(value)
      .replace(/\s+/g, '')
      .toLowerCase();
  }

  private isEmptyProbeComparableValue(value: unknown) {
    if (value === undefined || value === null) {
      return true;
    }
    if (Array.isArray(value)) {
      return value.length === 0 || value.every((item) => this.isEmptyProbeComparableValue(item));
    }
    if (typeof value === 'object') {
      return Object.keys(value as Record<string, unknown>).length === 0;
    }
    return String(value).trim() === '';
  }

  private tryParseProbeJson(value: string) {
    const normalized = String(value || '').trim();
    if (!normalized || !((normalized.startsWith('{') && normalized.endsWith('}')) || (normalized.startsWith('[') && normalized.endsWith(']')))) {
      return null;
    }
    try {
      const parsed = JSON.parse(normalized);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  private isEmptyRequestEvidenceValue(value: unknown) {
    if (value === undefined || value === null) {
      return true;
    }
    if (typeof value === 'string') {
      return value.trim() === '';
    }
    if (Array.isArray(value)) {
      return value.length === 0;
    }
    if (typeof value === 'object') {
      return Object.keys(value as Record<string, unknown>).length === 0;
    }
    return false;
  }

  private fieldMatchesQueueItem(identity: string, queueItem: FieldProbeQueueItem) {
    return runtimeFieldIdentitiesMatch(identity, queueItem.fieldKey)
      || (queueItem.label ? runtimeFieldIdentitiesMatch(identity, queueItem.label) : false);
  }

  private extractChoiceGroupDiagnostics(
    probeExecution: BootstrapRuntimeProbeExecutionResult | null | undefined,
  ) {
    const extractedValues = extractPreflightValuesFromExecutionPayload(probeExecution?.execution?.submitResult)
      || extractPreflightValuesFromExecutionPayload(probeExecution?.execution?.packet)
      || {};
    const artifacts = this.asRecord(extractedValues.artifacts);
    const diagnostics = artifacts.lastChoiceGroupDiagnostics;
    return Array.isArray(diagnostics) ? diagnostics : [];
  }

  private extractFieldOutcomeContract(
    probeExecution: BootstrapRuntimeProbeExecutionResult | null | undefined,
    queueItem: FieldProbeQueueItem,
    kind: 'write' | 'readback',
  ) {
    const extractedValues = extractPreflightValuesFromExecutionPayload(probeExecution?.execution?.submitResult)
      || extractPreflightValuesFromExecutionPayload(probeExecution?.execution?.packet)
      || {};
    const fieldOutcomes = this.asRecord(extractedValues.fieldOutcomes);
    const matchingOutcome = Object.entries(fieldOutcomes)
      .find(([identity]) => this.fieldMatchesQueueItem(identity, queueItem))?.[1];
    if (!matchingOutcome || typeof matchingOutcome !== 'object' || Array.isArray(matchingOutcome)) {
      return null;
    }
    const outcome = matchingOutcome as Record<string, any>;
    return kind === 'write'
      ? this.asRecord(outcome.writeContract)
      : this.asRecord(outcome.readbackContract);
  }

  private mergeDefinitionIntoUiHints(uiHints: Record<string, any>, definition: Record<string, any>) {
    const resolvedManifest = resolveProcessRuntimeManifest(uiHints).manifest;
    const submitPaths = Array.isArray(resolvedManifest?.capabilities?.submit)
      ? resolvedManifest.capabilities.submit
      : ['url'];
    const queryStatusPaths = Array.isArray(resolvedManifest?.capabilities?.queryStatus)
      ? resolvedManifest.capabilities.queryStatus
      : [];
    return {
      ...uiHints,
      pageFlowDefinition: definition,
      runtimeManifest: {
        ...(resolvedManifest || {}),
        version: 1,
        capabilities: {
          submit: [...submitPaths] as Array<'api' | 'url' | 'vision'>,
          queryStatus: [...queryStatusPaths] as Array<'api' | 'url' | 'vision'>,
        },
        ...(resolvedManifest?.endpoints ? { endpoints: resolvedManifest.endpoints } : {}),
        definition: definition as PageFlowDefinition,
      },
      executionModes: {
        ...(this.asRecord((uiHints as Record<string, any>).executionModes)),
        submit: [...submitPaths],
        queryStatus: [...queryStatusPaths],
      },
    };
  }

  private buildFieldProbeAttempt(input: {
    queueItem: FieldProbeQueueItem;
    startedAt: string;
    success: boolean;
    confirmed: boolean;
    candidate?: FieldProbeStepCandidate;
    error?: string;
    details?: Record<string, any>;
  }): BootstrapRuntimeProbeAttempt {
    return {
      phase: 'field_probe',
      strategy: 'field_evidence_evaluation',
      accessPath: 'browser',
      mode: 'deterministic',
      startedAt: input.startedAt,
      finishedAt: new Date().toISOString(),
      success: input.success,
      confirmed: input.confirmed,
      candidateIndex: input.candidate?.ordinal,
      candidateDescriptor: input.candidate?.summary || null,
      error: input.error || null,
      details: {
        fieldKey: input.queueItem.fieldKey,
        label: input.queueItem.label,
        objective: input.queueItem.objective,
        probeStatus: input.queueItem.probeStatus,
        blockingReason: input.queueItem.blockingReason,
        candidateCount: input.queueItem.resolvedCandidates.length,
        selectedCandidate: input.candidate?.summary || this.summarizeCandidate(input.queueItem.resolvedCandidates[0]),
        ...this.asRecord(input.details),
      },
    };
  }

  private buildPageTruth(
    fieldProbeResults: BootstrapRuntimeFieldProbeResult[],
    baselineSnapshot: Record<string, any> | null | undefined,
    baselineExtractedValues: Record<string, any> | null | undefined,
  ): FieldProbePageTruth {
    const snapshot = this.normalizeSnapshot(baselineSnapshot);
    if (!snapshot) {
      return {
        snapshotId: null,
        snapshot: null,
        candidateMap: {},
      };
    }

    const fieldOutcomes = this.asRecord(baselineExtractedValues?.fieldOutcomes);
    const formByRef = new Map<string, { formId: string | null; formName: string | null }>();
    for (const form of Array.isArray(snapshot.forms) ? snapshot.forms : []) {
      if (!form || typeof form !== 'object') {
        continue;
      }
      const formRecord = form as Record<string, any>;
      const formId = String(formRecord.id || '').trim();
      const formName = String(formRecord.name || '').trim() || null;
      const fieldRefs = Array.isArray(formRecord.fieldRefs) ? formRecord.fieldRefs : [];
      for (const ref of fieldRefs) {
        const normalizedRef = String(ref || '').trim();
        if (normalizedRef) {
          formByRef.set(normalizedRef, {
            formId: formId || null,
            formName,
          });
        }
      }
    }

    const regionById = new Map<string, { regionName: string | null; regionSummary: string | null }>();
    for (const region of Array.isArray(snapshot.regions) ? snapshot.regions : []) {
      if (!region || typeof region !== 'object') {
        continue;
      }
      const regionRecord = region as Record<string, any>;
      const regionId = String(regionRecord.id || '').trim();
      if (!regionId) {
        continue;
      }
      regionById.set(regionId, {
        regionName: String(regionRecord.name || '').trim() || null,
        regionSummary: String(regionRecord.summary || '').trim() || null,
      });
    }

    const candidateMap: Record<string, FieldProbePageTruthCandidate[]> = {};
    for (const fieldProbe of Array.isArray(fieldProbeResults) ? fieldProbeResults : []) {
      const fieldKey = String(fieldProbe?.fieldKey || '').trim();
      if (!fieldKey) {
        continue;
      }
      candidateMap[fieldKey] = this.rankSnapshotCandidates({
        snapshot,
        formByRef,
        regionById,
        fieldProbe,
        fieldOutcomes,
      });
    }

    return {
      snapshotId: String(snapshot.snapshotId || '').trim() || null,
      snapshot,
      candidateMap,
    };
  }

  private normalizeSnapshot(value: Record<string, any> | null | undefined) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    const interactiveElements = Array.isArray(value.interactiveElements)
      ? value.interactiveElements
      : [];
    if (interactiveElements.length === 0) {
      return null;
    }
    return value as BrowserPageSnapshot;
  }

  private rankSnapshotCandidates(input: {
    snapshot: BrowserPageSnapshot;
    formByRef: Map<string, { formId: string | null; formName: string | null }>;
    regionById: Map<string, { regionName: string | null; regionSummary: string | null }>;
    fieldProbe: BootstrapRuntimeFieldProbeResult;
    fieldOutcomes: Record<string, any>;
  }) {
    const expectedRole = this.resolveExpectedSnapshotRole(input.fieldProbe);
    const identities = this.buildCandidateIdentitySet(input.fieldProbe);
    const matchedOutcome = this.resolveMatchingFieldOutcome(input.fieldProbe, input.fieldOutcomes);
    const expectedSelector = String(
      matchedOutcome?.actualFieldSelector
      || matchedOutcome?.selector
      || matchedOutcome?.fieldSelector
      || '',
    ).trim();
    const expectedActualFieldKey = String(
      matchedOutcome?.actualFieldKey
      || matchedOutcome?.requestFieldKey
      || '',
    ).trim();
    return (Array.isArray(input.snapshot.interactiveElements) ? input.snapshot.interactiveElements : [])
      .map((element) => this.scoreSnapshotCandidate({
        element,
        formInfo: input.formByRef.get(String(element?.ref || '').trim()) || null,
        regionInfo: input.regionById.get(String(element?.regionId || '').trim()) || null,
        expectedRole,
        identities,
        expectedSelector,
        expectedActualFieldKey,
      }))
      .filter((candidate): candidate is FieldProbePageTruthCandidate => Boolean(candidate))
      .sort((left, right) => right.score - left.score)
      .slice(0, 5);
  }

  private scoreSnapshotCandidate(input: {
    element: BrowserSnapshotElement;
    formInfo: { formId: string | null; formName: string | null } | null;
    regionInfo: { regionName: string | null; regionSummary: string | null } | null;
    expectedRole: string | null;
    identities: string[];
    expectedSelector: string;
    expectedActualFieldKey: string;
  }) {
    const element = input.element;
    const matches: string[] = [];
    let score = 0;
    let strongSignalCount = 0;
    const normalizedFieldKey = String(element.fieldKey || '').trim();
    const normalizedLabel = String(element.label || '').trim();
    const normalizedText = String(element.text || '').trim();
    const normalizedSelector = String(element.selector || '').trim();
    const targetHintValues = (Array.isArray(element.targetHints) ? element.targetHints : [])
      .map((hint) => String((hint as Record<string, any>)?.value || '').trim())
      .filter(Boolean);

    for (const identity of input.identities) {
      if (runtimeFieldIdentitiesMatch(identity, normalizedFieldKey)) {
        score += identity === normalizedFieldKey ? 140 : 110;
        matches.push(`fieldKey:${identity}`);
        strongSignalCount += 1;
      }
      if (runtimeFieldIdentitiesMatch(identity, normalizedLabel)) {
        score += identity === normalizedLabel ? 120 : 90;
        matches.push(`label:${identity}`);
        strongSignalCount += 1;
      }
      if (runtimeFieldIdentitiesMatch(identity, normalizedText)) {
        score += 70;
        matches.push(`text:${identity}`);
        strongSignalCount += 1;
      }
      if (targetHintValues.some((value) => runtimeFieldIdentitiesMatch(identity, value))) {
        score += 50;
        matches.push(`hint:${identity}`);
        strongSignalCount += 1;
      }
      if (normalizedSelector && normalizedSelector.toLowerCase().includes(identity.toLowerCase())) {
        score += 25;
        matches.push(`selector:${identity}`);
        strongSignalCount += 1;
      }
    }

    if (input.expectedSelector && normalizedSelector === input.expectedSelector) {
      score += 160;
      matches.push('outcome_selector');
      strongSignalCount += 1;
    }
    if (input.expectedActualFieldKey && runtimeFieldIdentitiesMatch(input.expectedActualFieldKey, normalizedFieldKey)) {
      score += 130;
      matches.push('outcome_field_key');
      strongSignalCount += 1;
    }
    if (input.expectedRole && String(element.role || '').trim() === input.expectedRole) {
      score += 35;
      matches.push(`role:${input.expectedRole}`);
    }
    if (strongSignalCount === 0) {
      return null;
    }
    if (normalizedSelector) {
      score += 4;
    }
    if (String(element.ref || '').trim()) {
      score += 2;
    }

    if (score <= 0) {
      return null;
    }

    const preferredFrameUrl = this.extractPreferredFrameUrl(element);
    return {
      ref: String(element.ref || '').trim() || null,
      selector: normalizedSelector || null,
      fieldKey: normalizedFieldKey || null,
      label: normalizedLabel || null,
      text: normalizedText || null,
      role: String(element.role || '').trim() || null,
      regionId: String(element.regionId || '').trim() || null,
      regionName: input.regionInfo?.regionName || null,
      regionSummary: input.regionInfo?.regionSummary || null,
      formId: input.formInfo?.formId || null,
      formName: input.formInfo?.formName || null,
      preferredFrameUrl,
      matchedBy: Array.from(new Set(matches)),
      score,
    } satisfies FieldProbePageTruthCandidate;
  }

  private resolveMatchingFieldOutcome(
    fieldProbe: BootstrapRuntimeFieldProbeResult,
    fieldOutcomes: Record<string, any>,
  ) {
    for (const [identity, value] of Object.entries(fieldOutcomes)) {
      if (!this.fieldMatchesProbeResult(identity, fieldProbe)) {
        continue;
      }
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value as Record<string, any>;
      }
    }
    return null;
  }

  private fieldMatchesProbeResult(identity: string, fieldProbe: BootstrapRuntimeFieldProbeResult) {
    return runtimeFieldIdentitiesMatch(identity, fieldProbe.fieldKey)
      || (fieldProbe.label ? runtimeFieldIdentitiesMatch(identity, fieldProbe.label) : false);
  }

  private resolveExpectedSnapshotRole(fieldProbe: BootstrapRuntimeFieldProbeResult) {
    const controlFamily = this.resolveControlFamily({
      order: 0,
      fieldKey: fieldProbe.fieldKey,
      label: String(fieldProbe.label || '').trim() || null,
      probeStatus: fieldProbe.probeStatus,
      blockingReason: String(fieldProbe.blockingReason || '').trim() || null,
      objective: 'locate_and_write_field',
      needsLlm: false,
      requiredEvidence: [],
      candidateHints: {
        selector: null,
        requestFieldName: null,
        elementRef: null,
        controlFamily: String(fieldProbe.controlFamily || '').trim() || null,
        declaredControlType: String(fieldProbe.declaredControlType || '').trim() || null,
        exhaustedProtocols: [],
        exhaustedTargets: [],
        lastFailureKind: null,
      },
      resolvedCandidates: [],
    });
    switch (controlFamily) {
      case 'text':
      case 'number':
      case 'date':
        return 'input';
      case 'textarea':
        return 'textarea';
      case 'file':
        return 'upload';
      case 'checkbox':
        return 'checkbox';
      case 'radio':
        return 'radio';
      case 'select':
        return 'select';
      default:
        return null;
    }
  }

  private resolvePreferredRoleFromQueueItem(queueItem: FieldProbeQueueItem) {
    const controlFamily = this.resolveControlFamily(queueItem);
    switch (controlFamily) {
      case 'text':
      case 'number':
      case 'date':
        return 'input';
      case 'textarea':
        return 'textarea';
      case 'file':
        return 'upload';
      case 'checkbox':
        return 'checkbox';
      case 'radio':
        return 'radio';
      case 'select':
        return 'select';
      default:
        return null;
    }
  }

  private buildCandidateIdentitySet(fieldProbe: BootstrapRuntimeFieldProbeResult) {
    const plan = this.asRecord(fieldProbe.nextProbePlan);
    const hints = this.asRecord(plan.candidateHints);
    return Array.from(new Set([
      String(fieldProbe.fieldKey || '').trim(),
      String(fieldProbe.label || '').trim(),
      String(hints.requestFieldName || '').trim(),
    ].filter(Boolean)));
  }

  private extractPreferredFrameUrl(element: BrowserSnapshotElement) {
    const targetHint = (Array.isArray(element.targetHints) ? element.targetHints : [])
      .find((hint) =>
        String((hint as Record<string, any>)?.kind || '').trim() === 'url'
        && String((hint as Record<string, any>)?.label || '').trim() === 'scope:frame');
    const value = String((targetHint as Record<string, any>)?.value || '').trim();
    return value || null;
  }

  private summarizeCandidate(candidate: FieldProbePageTruthCandidate | undefined) {
    if (!candidate) {
      return null;
    }
    return {
      ref: candidate.ref,
      selector: candidate.selector,
      fieldKey: candidate.fieldKey,
      label: candidate.label,
      role: candidate.role,
      regionId: candidate.regionId,
      regionName: candidate.regionName,
      regionSummary: candidate.regionSummary,
      formId: candidate.formId,
      formName: candidate.formName,
      preferredFrameUrl: candidate.preferredFrameUrl,
      matchedBy: candidate.matchedBy,
      score: candidate.score,
    };
  }

  private asRecord(value: unknown) {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, any>
      : {};
  }

  private cloneRecord<T>(value: T): T {
    return JSON.parse(JSON.stringify(value ?? {}));
  }
}
