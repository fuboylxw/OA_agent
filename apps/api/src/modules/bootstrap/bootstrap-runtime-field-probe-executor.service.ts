import { Injectable } from '@nestjs/common';
import {
  extractPreflightValuesFromExecutionPayload,
  resolveProcessRuntimeManifest,
  runtimeFieldIdentitiesMatch,
  type BrowserPageSnapshot,
  type BrowserSnapshotElement,
  type PageFlowDefinition,
  type PageStepDefinition,
} from '@uniflow/shared-types';
import { BrowserStepRepairEngine } from '@uniflow/compat-engine';
import { BootstrapRuntimeProberService } from './bootstrap-runtime-prober.service';
import type {
  BootstrapRuntimeFieldProbeResult,
  BootstrapRuntimeProbeAttempt,
  BootstrapRuntimeProbeExecutionResult,
} from './bootstrap-runtime-prober.types';
import type { RuntimeExecutionObserver } from '../delivery-runtime/runtime-execution-observer';

type FieldProbeQueueItem = {
  order: number;
  fieldKey: string;
  label: string | null;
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
  readbackVerified: boolean;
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
  evidence: FieldProbeExecutionEvidence;
}

export interface BootstrapRuntimeFieldProbeQueueExecutionResult {
  queue: FieldProbeQueueItem[];
  attempts: BootstrapRuntimeProbeAttempt[];
  runs: BootstrapRuntimeFieldProbeQueueExecutionRun[];
  finalProbeExecution: BootstrapRuntimeProbeExecutionResult | null;
  finalUiHints: Record<string, any>;
  finalDefinition: Record<string, any>;
}

@Injectable()
export class BootstrapRuntimeFieldProbeExecutorService {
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
        finalUiHints: input.uiHints,
        finalDefinition: input.definition,
      };
    }

    const attempts: BootstrapRuntimeProbeAttempt[] = [];
    const runs: BootstrapRuntimeFieldProbeQueueExecutionRun[] = [];
    let accumulatedProbeSteps: PageStepDefinition[] = [];
    let currentDefinition = this.cloneRecord(input.definition);
    let currentUiHints = this.mergeDefinitionIntoUiHints(input.uiHints, currentDefinition);

    for (const queueItem of queue) {
      const field = Array.isArray(currentDefinition.fields)
        ? currentDefinition.fields.find((item: any) => String(item?.key || '').trim() === queueItem.fieldKey)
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
        const probeStep = this.buildProbeStep(queueItem, currentDefinition, candidate);
        if (!probeStep) {
          continue;
        }

        const startedAt = new Date().toISOString();
        const injectedSteps = [...accumulatedProbeSteps, probeStep];
        const nextDefinition = this.injectProbeSteps(currentDefinition, injectedSteps);
        const nextUiHints = this.mergeDefinitionIntoUiHints(currentUiHints, nextDefinition);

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
            formData: input.formData,
            attachments: input.attachments,
            queryPaths: input.queryPaths,
            statusAvailable: input.statusAvailable,
            runtimeObserver: input.runtimeObserver,
          });
          const evidence = this.detectFieldProbeEvidence(queueItem, probeExecution);
          runs.push({
            fieldKey: queueItem.fieldKey,
            queueItem,
            candidate,
            probeExecution,
            injectedSteps,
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
              injectedStepCount: injectedSteps.length,
              candidateCount: probeCandidates.length,
            },
          }));
          if (evidence.confirmed) {
            accumulatedProbeSteps = injectedSteps;
            currentDefinition = nextDefinition;
            currentUiHints = nextUiHints;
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

      if (!fieldConfirmed) {
        continue;
      }
    }

    let finalProbeExecution: BootstrapRuntimeProbeExecutionResult | null = null;
    if (accumulatedProbeSteps.length > 0) {
      const startedAt = new Date().toISOString();
      try {
        finalProbeExecution = await this.runtimeProber.probeExecution({
          accessMode: 'page_flow',
          templateId: input.templateId || undefined,
          connectorId: input.connectorId,
          processCode: input.processCode,
          processName: input.processName,
          uiHints: currentUiHints,
          tenantId: input.tenantId,
          userId: input.userId,
          formData: input.formData,
          attachments: input.attachments,
          queryPaths: input.queryPaths,
          statusAvailable: input.statusAvailable,
          runtimeObserver: input.runtimeObserver,
        });
        attempts.push({
          phase: 'field_probe',
          strategy: 'field_evidence_evaluation',
          accessPath: 'browser',
          mode: 'deterministic',
          startedAt,
          finishedAt: new Date().toISOString(),
          success: finalProbeExecution.execution.submitResult.success === true,
          confirmed: finalProbeExecution.execution.submitResult.success === true,
          details: {
            stage: 'final_consolidation',
            injectedStepCount: accumulatedProbeSteps.length,
            queryPacketSuccess: finalProbeExecution.queryResult?.packet?.success === true,
          },
        });
      } catch (error: any) {
        attempts.push({
          phase: 'field_probe',
          strategy: 'field_evidence_evaluation',
          accessPath: 'browser',
          mode: 'deterministic',
          startedAt,
          finishedAt: new Date().toISOString(),
          success: false,
          confirmed: false,
          error: String(error?.message || error || 'field_probe_final_consolidation_failed'),
          details: {
            stage: 'final_consolidation',
            injectedStepCount: accumulatedProbeSteps.length,
          },
        });
      }
    }

    return {
      queue,
      attempts,
      runs,
      finalProbeExecution,
      finalUiHints: currentUiHints,
      finalDefinition: currentDefinition,
    };
  }

  private buildQueue(
    fieldProbeResults: BootstrapRuntimeFieldProbeResult[],
    pageTruth: FieldProbePageTruth,
  ) {
    return (Array.isArray(fieldProbeResults) ? fieldProbeResults : [])
      .filter((item) => {
        const fieldKey = String(item?.fieldKey || '').trim();
        const status = String(item?.probeStatus || '').trim();
        return Boolean(fieldKey) && (status === 'needs_probe' || status === 'blocked');
      })
      .map((item, index) => {
        const plan = this.asRecord(item.nextProbePlan);
        const hints = this.asRecord(plan.candidateHints);
        return {
          order: index + 1,
          fieldKey: String(item.fieldKey || '').trim(),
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
          resolvedCandidates: Array.isArray(pageTruth.candidateMap[String(item.fieldKey || '').trim()])
            ? pageTruth.candidateMap[String(item.fieldKey || '').trim()]
            : [],
        } satisfies FieldProbeQueueItem;
      });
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
      return deterministic;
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
    if (!pageTruth.snapshot || (!queueItem.needsLlm && queueItem.candidateHints.exhaustedProtocols.length === 0)) {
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

  private injectProbeSteps(definition: Record<string, any>, probeSteps: PageStepDefinition[]) {
    const nextDefinition = this.cloneRecord(definition);
    const runtime = this.asRecord(nextDefinition.runtime);
    const preflight = this.asRecord(runtime.preflight);
    const preflightSteps = Array.isArray(preflight.steps) ? preflight.steps.map((item) => this.cloneRecord(item)) : [];
    if (preflightSteps.length > 0) {
      runtime.preflight = {
        ...preflight,
        steps: this.insertProbeSteps(preflightSteps, probeSteps),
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
        steps: this.insertProbeSteps(submitSteps, probeSteps),
      };
      nextDefinition.actions = actions;
    }

    return nextDefinition;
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
    if (matchingOutcome && typeof matchingOutcome === 'object' && !Array.isArray(matchingOutcome)) {
      const outcome = matchingOutcome as Record<string, any>;
      const outcomeState = String(outcome.state || '').trim();
      const readbackVerified = outcome.readbackVerified === true;
      const confirmed = outcomeState === 'system_derived'
        || outcomeState === 'readonly'
        || readbackVerified;
      return {
        observed: ['filled', 'choice_selected', 'upload_attached', 'system_derived', 'readonly']
          .includes(outcomeState),
        confirmed,
        outcomeState: outcomeState || null,
        readbackVerified,
      };
    }

    const filledFields = this.asRecord(extractedValues.filledFields);
    const filled = Object.keys(filledFields).some((identity) =>
      filledFields[identity] === true && this.fieldMatchesQueueItem(identity, queueItem));
    return {
      observed: filled,
      confirmed: false,
      outcomeState: null,
      readbackVerified: false,
    };
  }

  private fieldMatchesQueueItem(identity: string, queueItem: FieldProbeQueueItem) {
    return runtimeFieldIdentitiesMatch(identity, queueItem.fieldKey)
      || (queueItem.label ? runtimeFieldIdentitiesMatch(identity, queueItem.label) : false);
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
