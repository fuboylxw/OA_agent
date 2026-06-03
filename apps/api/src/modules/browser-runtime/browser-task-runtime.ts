import {
  resolveAssistantFieldPresentation,
  runtimeFieldIdentitiesMatch,
  type PageActionDefinition,
  type PageFlowDefinition,
  type PageStepDefinition,
} from '@uniflow/shared-types';
import {
  BrowserStepRepairEngine,
} from '@uniflow/compat-engine';
import { BrowserEngineFactory } from './browser-engine-adapter';
import { BrowserActionExecutor } from './browser-action-executor';
import { BrowserRecoveryManager } from './browser-recovery-manager';
import { BrowserSecurityPolicy } from './browser-security-policy';
import { BrowserSessionManager } from './browser-session-manager';
import { ElementRefCache } from './element-ref-cache';
import { PageSnapshotGenerator } from './page-snapshot-generator';
import type {
  BrowserFieldProbeAttemptRecord,
  BrowserFieldProbeAttemptPhase,
  BrowserFieldProbeControlFamily,
  BrowserFieldProbeFailureKind,
  BrowserSessionRecord,
  BrowserTabRecord,
  BrowserTaskRequest,
  BrowserTaskRunResult,
} from './browser-runtime.types';
import {
  getRemainingRuntimeBudgetMs,
  notifyRuntimeStage,
  throwIfRuntimeAborted,
} from '../delivery-runtime/runtime-execution-observer';

interface AdaptiveExecutionScope {
  regionId?: string;
  formId?: string;
  frameUrl?: string;
  anchorElementRef?: string;
}

class BrowserStepTimeoutError extends Error {
  readonly code = 'browser_step_timeout';

  constructor(
    readonly stepIndex: number,
    readonly stepType: string,
    readonly timeoutMs: number,
  ) {
    super(`Browser step timed out after ${timeoutMs}ms: index=${stepIndex}, type=${stepType}`);
    this.name = 'BrowserStepTimeoutError';
  }
}

export class BrowserTaskRuntime {
  private readonly initializeReserveMs = 4_000;
  private readonly sessionManager = new BrowserSessionManager();
  private readonly securityPolicy = new BrowserSecurityPolicy();
  private readonly refCache = new ElementRefCache();
  private readonly snapshotGenerator = new PageSnapshotGenerator(this.refCache, this.securityPolicy);
  private readonly recoveryManager = new BrowserRecoveryManager(this.snapshotGenerator, this.refCache);
  private readonly stepRepairEngine = new BrowserStepRepairEngine();
  private readonly engineFactory = new BrowserEngineFactory();

  async run(request: BrowserTaskRequest): Promise<BrowserTaskRunResult> {
    const requestedProvider = request.runtime.browserProvider || 'stub';
    notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_started`, {
      provider: requestedProvider,
    });
    throwIfRuntimeAborted(request.runtimeObserver);
    const engineSelection = this.engineFactory.create(requestedProvider);
    const session = this.sessionManager.createSession(
      request,
      engineSelection.adapter.provider,
      requestedProvider,
      engineSelection.warnings,
    );
    const tab = this.sessionManager.getActiveTab(session);
    tab.fieldProbeAttempts = tab.fieldProbeAttempts || [];
    const actionExecutor = new BrowserActionExecutor(engineSelection.adapter, this.refCache, this.securityPolicy);
    const executedSteps: BrowserTaskRunResult['executedSteps'] = [];
    const recoveryAttempts: BrowserTaskRunResult['recoveryAttempts'] = [];
    const snapshots: BrowserTaskRunResult['snapshots'] = [];
    const adaptiveStepPlans = new Map<string, PageStepDefinition>();
    const runStartedAtMs = Date.now();
    const runtimeBudgetMs = this.resolveRuntimeBudgetMs(request.runtime, request.runtimeObserver);
    let activeScope: AdaptiveExecutionScope | null = null;
    let currentSnapshot = undefined as BrowserTaskRunResult['finalSnapshot'];
    let success = true;
    let errorMessage: string | undefined;

    try {
      const initializeBudgetMs = this.resolveInitializeTimeoutMs(request.runtimeObserver);
      this.assertOperationBudget(initializeBudgetMs, -1, `${request.action}:initialize`);
      notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_initialize_started`, {
        provider: engineSelection.adapter.provider,
      });
      await this.withOperationDeadline(
        engineSelection.adapter.initialize(session, tab),
        initializeBudgetMs,
        () => new BrowserStepTimeoutError(-1, `${request.action}:initialize`, initializeBudgetMs),
      );
      notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_initialize_completed`, {
        provider: engineSelection.adapter.provider,
      });
      throwIfRuntimeAborted(request.runtimeObserver);
      notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_initial_snapshot_started`);
      currentSnapshot = await this.captureSnapshot(engineSelection.adapter, session, tab);
      snapshots.push(currentSnapshot);
      activeScope = this.refineActiveScopeFromSnapshot(currentSnapshot, activeScope);
      notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_initial_snapshot_completed`, {
        snapshotId: currentSnapshot.snapshotId,
      });

      const actionDefinition = this.getActionDefinition(request.flow, request.action);
      const steps = (actionDefinition?.steps || []).slice(0, request.runtime.maxSteps || 50);
      notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_steps_prepared`, {
        stepCount: steps.length,
      });

      for (let index = 0; index < steps.length; index += 1) {
        throwIfRuntimeAborted(request.runtimeObserver);
        const step = steps[index];
        const executableStep = await this.planExecutableStep(
          step,
          adaptiveStepPlans,
          activeScope,
          currentSnapshot,
          request,
          runStartedAtMs,
          runtimeBudgetMs,
        );
        const fieldAttemptSignature = this.buildFieldAttemptSignature(executableStep, request, tab, 'initial');
        const repeatedBlockedAttempt = this.hasFailedFieldAttempt(tab, fieldAttemptSignature);
        if (repeatedBlockedAttempt) {
          const reason = `field_probe_attempt_already_failed:${fieldAttemptSignature.fieldKey}:${fieldAttemptSignature.protocol}`;
          this.recordFieldProbeAttempt(tab, executableStep, request, {
            phase: 'initial',
            success: false,
            failureKind: 'protocol_failed',
            reason,
          });
          executedSteps.push({
            index,
            type: executableStep.type,
            selector: executableStep.selector,
            fieldKey: executableStep.fieldKey,
            status: 'failed',
            value: executableStep.value,
            description: executableStep.description,
            targetKind: executableStep.target?.kind || (executableStep.selector ? 'selector' : undefined),
            snapshotId: currentSnapshot?.snapshotId,
            errorMessage: reason,
          });
          success = false;
          break;
        }

        try {
          notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_step_started`, {
            index,
            type: executableStep.type,
            targetKind: executableStep.target?.kind || (executableStep.selector ? 'selector' : undefined),
            hasFieldKey: Boolean(executableStep.fieldKey),
          });
          const stepTimeoutMs = this.resolveOperationTimeoutMs(
            executableStep,
            request.runtime,
            this.resolveRemainingRuntimeBudgetMs(runStartedAtMs, runtimeBudgetMs),
            'initial',
          );
          this.assertOperationBudget(stepTimeoutMs, index, executableStep.type);
          const execution = await this.withOperationDeadline(
            actionExecutor.executeStep(
              session,
              tab,
              executableStep,
              index,
              currentSnapshot.snapshotId,
              { stepTimeoutMs },
            ),
            stepTimeoutMs,
            () => new BrowserStepTimeoutError(index, executableStep.type, stepTimeoutMs),
          );
          executedSteps.push(execution.stepResult);
          this.recordFieldProbeAttempt(tab, executableStep, request, {
            phase: 'initial',
            success: true,
            reason: execution.stepResult.fieldOutcome?.readbackReason,
            readbackValue: execution.stepResult.fieldOutcome?.readbackValue,
          });
          notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_step_completed`, {
            index,
            type: executableStep.type,
            status: execution.stepResult.status,
            refreshSnapshot: execution.refreshSnapshot,
          });
          activeScope = this.deriveExecutionScope(execution.stepResult, currentSnapshot) || activeScope;

          if (execution.extractedValues) {
            Object.assign(tab.extractedValues, execution.extractedValues);
          }

          if (execution.refreshSnapshot) {
            throwIfRuntimeAborted(request.runtimeObserver);
            notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_step_snapshot_started`, {
              index,
            });
            currentSnapshot = await this.captureSnapshot(engineSelection.adapter, session, tab);
            snapshots.push(currentSnapshot);
            activeScope = this.refineActiveScopeFromSnapshot(currentSnapshot, activeScope);
            notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_step_snapshot_completed`, {
              index,
              snapshotId: currentSnapshot.snapshotId,
            });
          }
        } catch (error: any) {
          notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_step_failed`, {
            index,
            type: executableStep.type,
            reason: error.message || 'unknown_browser_error',
          });
          let stepErrorMessage = error.message || 'unknown_browser_error';
          this.recordFieldProbeAttempt(tab, executableStep, request, {
            phase: 'initial',
            success: false,
            failureKind: this.classifyFieldProbeFailure(error, executableStep),
            reason: stepErrorMessage,
          });
          if (this.isBrowserStepTimeoutError(error)) {
            errorMessage = stepErrorMessage;
            executedSteps.push({
              index,
              type: executableStep.type,
              selector: executableStep.selector,
              fieldKey: executableStep.fieldKey,
              status: 'failed',
              value: executableStep.value,
              description: executableStep.description,
              targetKind: executableStep.target?.kind || (executableStep.selector ? 'selector' : undefined),
              snapshotId: currentSnapshot?.snapshotId,
              errorMessage: stepErrorMessage,
            });
            success = false;
            break;
          }

          const lastObservedSnapshot = currentSnapshot;
          const recovery = this.recoveryManager.attemptRecovery(
            session,
            tab,
            index,
            executableStep,
            error.message || 'unknown_browser_error',
          );
          recoveryAttempts.push(recovery.attempt);
          currentSnapshot = await this.captureRecoverySnapshot(
            engineSelection.adapter,
            session,
            tab,
            recovery.snapshot,
          );
          snapshots.push(currentSnapshot);
          const reasoningSnapshot = this.selectRecoveryReasoningSnapshot(
            lastObservedSnapshot,
            currentSnapshot,
            recovery.snapshot,
          );

          if (this.canSkipFailedTextNavigationStep(executableStep, reasoningSnapshot, request)) {
            executedSteps.push({
              index,
              type: executableStep.type,
              selector: executableStep.selector,
              fieldKey: executableStep.fieldKey,
              status: 'recovered',
              value: executableStep.value,
              description: executableStep.description,
              targetKind: executableStep.target?.kind || (executableStep.selector ? 'selector' : undefined),
              snapshotId: reasoningSnapshot?.snapshotId || currentSnapshot.snapshotId,
            });
            continue;
          }

          if (
            recovery.attempt.recovered
            && this.canRetryFailedStep(executableStep, reasoningSnapshot)
            && !this.hasFailedFieldAttempt(tab, this.buildFieldAttemptSignature(executableStep, request, tab, 'retry'))
          ) {
            try {
              const retryTimeoutMs = this.resolveOperationTimeoutMs(
                executableStep,
                request.runtime,
                this.resolveRemainingRuntimeBudgetMs(runStartedAtMs, runtimeBudgetMs),
                'retry',
              );
              this.assertOperationBudget(retryTimeoutMs, index, executableStep.type);
              const retried = await this.withOperationDeadline(
                actionExecutor.executeStep(
                  session,
                  tab,
                  executableStep,
                  index,
                  reasoningSnapshot?.snapshotId || currentSnapshot.snapshotId,
                  { stepTimeoutMs: retryTimeoutMs },
                ),
                retryTimeoutMs,
                () => new BrowserStepTimeoutError(index, executableStep.type, retryTimeoutMs),
              );
              executedSteps.push({
                ...retried.stepResult,
                status: 'recovered',
              });
              this.recordFieldProbeAttempt(tab, executableStep, request, {
                phase: 'retry',
                success: true,
                reason: retried.stepResult.fieldOutcome?.readbackReason,
                readbackValue: retried.stepResult.fieldOutcome?.readbackValue,
              });
              activeScope = this.deriveExecutionScope(retried.stepResult, reasoningSnapshot) || activeScope;

              if (retried.refreshSnapshot) {
                currentSnapshot = await this.captureSnapshot(engineSelection.adapter, session, tab);
                snapshots.push(currentSnapshot);
                activeScope = this.refineActiveScopeFromSnapshot(currentSnapshot, activeScope);
              }
              continue;
            } catch (retryError: any) {
              stepErrorMessage = retryError.message || stepErrorMessage;
              this.recordFieldProbeAttempt(tab, executableStep, request, {
                phase: 'retry',
                success: false,
                failureKind: this.classifyFieldProbeFailure(retryError, executableStep),
                reason: stepErrorMessage,
              });
              if (this.isBrowserStepTimeoutError(retryError)) {
                recovery.attempt.recovered = false;
              }
            }
          }

          const repairOutcome = reasoningSnapshot
            ? await this.attemptStepRepairLoop({
                actionExecutor,
                engine: engineSelection.adapter,
                session,
                tab,
                index,
                step,
                effectiveStep: executableStep,
                request,
                initialSnapshot: reasoningSnapshot,
                recoveryAttempts,
                executedSteps,
                snapshots,
                adaptiveStepPlans,
                initialErrorMessage: stepErrorMessage,
                maxRepairRounds: Math.max(1, Math.min(request.runtime.maxRetries || 2, 2)),
                runStartedAtMs,
                runtimeBudgetMs,
              })
            : null;

          if (repairOutcome?.recovered) {
            notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_step_repaired`, {
              index,
            });
            currentSnapshot = repairOutcome.currentSnapshot || currentSnapshot;
            activeScope = this.refineActiveScopeFromSnapshot(
              currentSnapshot,
              repairOutcome.activatedScope || activeScope,
            );
            continue;
          }

          if (repairOutcome?.currentSnapshot) {
            currentSnapshot = repairOutcome.currentSnapshot;
          }

          if (repairOutcome?.errorMessage) {
            stepErrorMessage = repairOutcome.errorMessage;
          }

          errorMessage = stepErrorMessage;

          executedSteps.push({
            index,
            type: executableStep.type,
            selector: executableStep.selector,
            fieldKey: executableStep.fieldKey,
            status: 'failed',
            value: executableStep.value,
            description: executableStep.description,
            targetKind: executableStep.target?.kind || (executableStep.selector ? 'selector' : undefined),
            snapshotId: reasoningSnapshot?.snapshotId || currentSnapshot.snapshotId,
            errorMessage: stepErrorMessage,
          });

          if (!executableStep.continueOnError) {
            success = false;
            break;
          }
        }
      }
    } catch (error: any) {
      if (this.isBrowserStepTimeoutError(error)) {
        success = false;
        errorMessage = error.message || 'browser_step_timeout';
      } else {
        throw error;
      }
    } finally {
      notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_dispose_started`);
      await engineSelection.adapter.dispose(session);
      notifyRuntimeStage(request.runtimeObserver, `browser_task_${request.action}_dispose_completed`);
    }

    return {
      success,
      errorMessage,
      sessionId: session.sessionId,
      provider: session.provider,
      requestedProvider: session.requestedProvider,
      headless: session.headless,
      snapshots,
      finalSnapshot: this.cloneSnapshot(snapshots[snapshots.length - 1]),
      executedSteps,
      recoveryAttempts,
      warnings: session.warnings,
      extractedValues: tab.extractedValues,
      fieldProbeAttempts: tab.fieldProbeAttempts || [],
    };
  }

  private canSkipFailedTextNavigationStep(
    step: PageStepDefinition,
    snapshot: BrowserTaskRunResult['finalSnapshot'],
    request: BrowserTaskRequest,
  ) {
    if (!snapshot || step.type !== 'click' || step.target?.kind !== 'text') {
      return false;
    }

    const formDataKeys = Object.keys(request.payload.formData || {});
    if (formDataKeys.length === 0) {
      return false;
    }

    const requestedFields = this.collectRequestedFieldDescriptors(request, formDataKeys);
    const snapshotFields = this.collectSnapshotFieldDescriptors(snapshot, request.flow.processCode);
    const hasAllFormFields = requestedFields.length > 0
      && requestedFields.every((field) =>
        snapshotFields.some((candidate) => this.matchesFieldDescriptor(field, candidate)),
      );
    if (!hasAllFormFields) {
      return false;
    }

    const pageTexts = this.collectSnapshotTexts(snapshot);
    return pageTexts.some((value) =>
      this.matchesSnapshotText(value, request.flow.processName)
      || this.matchesSnapshotText(value, step.target?.value),
    );
  }

  private getActionDefinition(flow: PageFlowDefinition, action: 'submit' | 'queryStatus'): PageActionDefinition | undefined {
    return action === 'submit'
      ? flow.actions?.submit
      : flow.actions?.queryStatus;
  }

  private async captureSnapshot(
    engine: ReturnType<BrowserEngineFactory['create']>['adapter'],
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
  ) {
    const pageCapture = await engine.capturePage(session, tab);
    tab.artifacts.lastPageCapture = pageCapture;
    return this.snapshotGenerator.generate(session, tab, pageCapture);
  }

  private cloneSnapshot(snapshot: BrowserTaskRunResult['finalSnapshot']) {
    if (!snapshot) {
      return undefined;
    }

    return JSON.parse(JSON.stringify(snapshot));
  }

  private selectRecoveryReasoningSnapshot(
    lastObservedSnapshot: BrowserTaskRunResult['finalSnapshot'],
    recoverySnapshot: BrowserTaskRunResult['finalSnapshot'],
    syntheticRecoverySnapshot: BrowserTaskRunResult['finalSnapshot'],
  ) {
    if (
      recoverySnapshot
      && syntheticRecoverySnapshot
      && recoverySnapshot.snapshotId !== syntheticRecoverySnapshot.snapshotId
    ) {
      return recoverySnapshot;
    }

    return lastObservedSnapshot || recoverySnapshot;
  }

  private async attemptStepRepairLoop(input: {
    actionExecutor: BrowserActionExecutor;
    engine: ReturnType<BrowserEngineFactory['create']>['adapter'];
    session: BrowserSessionRecord;
    tab: BrowserTabRecord;
    index: number;
    step: PageStepDefinition;
    effectiveStep: PageStepDefinition;
    request: BrowserTaskRequest;
    initialSnapshot: BrowserTaskRunResult['finalSnapshot'];
    recoveryAttempts: BrowserTaskRunResult['recoveryAttempts'];
    executedSteps: BrowserTaskRunResult['executedSteps'];
    snapshots: BrowserTaskRunResult['snapshots'];
    adaptiveStepPlans: Map<string, PageStepDefinition>;
    initialErrorMessage: string;
    maxRepairRounds: number;
    runStartedAtMs: number;
    runtimeBudgetMs: number | null;
  }) {
    if (input.effectiveStep.type === 'upload') {
      return null;
    }

    let reasoningSnapshot = input.initialSnapshot;
    let currentSnapshot = input.initialSnapshot;
    let latestErrorMessage = input.initialErrorMessage;
    const attemptedRepairs = new Set<string>();

    for (let round = 0; round < input.maxRepairRounds; round += 1) {
      if (!reasoningSnapshot) {
        break;
      }

      const repairPlanningTimeoutMs = this.resolveRepairPlanningTimeoutMs(
        this.resolveRemainingRuntimeBudgetMs(input.runStartedAtMs, input.runtimeBudgetMs),
        'repair_planning',
      );
      if (repairPlanningTimeoutMs <= 0) {
        break;
      }

      let repairJudgement;
      try {
        repairJudgement = await this.withOperationDeadline(
          this.stepRepairEngine.repair({
            step: input.effectiveStep,
            reason: latestErrorMessage,
            snapshot: reasoningSnapshot,
            processCode: input.request.flow.processCode,
            processName: input.request.flow.processName,
            fields: input.request.flow.fields || [],
            formData: input.request.payload.formData || {},
            preferredRegionId: this.readRuntimeHint(input.effectiveStep, 'preferredRegionId'),
            preferredFormId: this.readRuntimeHint(input.effectiveStep, 'preferredFormId'),
            preferredFrameUrl: this.readRuntimeHint(input.effectiveStep, 'preferredFrameUrl'),
            anchorElementRef: this.readRuntimeHint(input.effectiveStep, 'anchorElementRef'),
          }),
          repairPlanningTimeoutMs,
          () => new BrowserStepTimeoutError(input.index, `${input.effectiveStep.type}:repair_plan`, repairPlanningTimeoutMs),
        );
      } catch (repairPlanningError: any) {
        latestErrorMessage = repairPlanningError?.message || latestErrorMessage;
        break;
      }

      if (
        !repairJudgement.canRepair
        || !repairJudgement.repairedStep
        || !this.hasMeaningfulRepair(input.effectiveStep, repairJudgement.repairedStep)
      ) {
        break;
      }

      const repairSignature = this.buildRepairSignature(repairJudgement.repairedStep);
      if (
        attemptedRepairs.has(repairSignature)
        || this.hasFailedFieldAttempt(
          input.tab,
          this.buildFieldAttemptSignature(repairJudgement.repairedStep, input.request, input.tab, 'repair'),
        )
      ) {
        break;
      }
      attemptedRepairs.add(repairSignature);

      const repairReason = `step_repair_round_${round + 1}:${repairJudgement.reasoning[0] || 'semantic_retarget'}`;
      try {
        const repairTimeoutMs = this.resolveOperationTimeoutMs(
          repairJudgement.repairedStep,
          input.request.runtime,
          this.resolveRemainingRuntimeBudgetMs(input.runStartedAtMs, input.runtimeBudgetMs),
          'repair',
        );
        this.assertOperationBudget(repairTimeoutMs, input.index, repairJudgement.repairedStep.type);
        const repaired = await this.withOperationDeadline(
          input.actionExecutor.executeStep(
            input.session,
            input.tab,
            repairJudgement.repairedStep,
            input.index,
            reasoningSnapshot.snapshotId,
            { stepTimeoutMs: repairTimeoutMs },
          ),
          repairTimeoutMs,
          () => new BrowserStepTimeoutError(input.index, repairJudgement.repairedStep.type, repairTimeoutMs),
        );
        input.recoveryAttempts.push({
          stepIndex: input.index,
          reason: repairReason,
          recovered: true,
          snapshotId: reasoningSnapshot.snapshotId,
        });
        input.executedSteps.push({
          ...repaired.stepResult,
          status: 'recovered',
        });
        this.recordFieldProbeAttempt(input.tab, repairJudgement.repairedStep, input.request, {
          phase: 'repair',
          success: true,
          reason: repaired.stepResult.fieldOutcome?.readbackReason,
          readbackValue: repaired.stepResult.fieldOutcome?.readbackValue,
        });
        this.registerAdaptiveStepPlan(
          input.step,
          input.effectiveStep,
          repairJudgement.repairedStep,
          input.adaptiveStepPlans,
        );

        if (repaired.refreshSnapshot) {
          currentSnapshot = await this.captureSnapshot(input.engine, input.session, input.tab);
          input.snapshots.push(currentSnapshot);
        }

        return {
          recovered: true,
          currentSnapshot,
          activatedScope: this.deriveExecutionScope(repaired.stepResult, reasoningSnapshot),
          errorMessage: latestErrorMessage,
        };
      } catch (repairError: any) {
        latestErrorMessage = repairError.message || latestErrorMessage;
        this.recordFieldProbeAttempt(input.tab, repairJudgement.repairedStep, input.request, {
          phase: 'repair',
          success: false,
          failureKind: this.classifyFieldProbeFailure(repairError, repairJudgement.repairedStep),
          reason: latestErrorMessage,
        });
        input.recoveryAttempts.push({
          stepIndex: input.index,
          reason: repairReason,
          recovered: false,
          snapshotId: reasoningSnapshot.snapshotId,
        });

        const nextSnapshot = await this.captureRecoverySnapshot(
          input.engine,
          input.session,
          input.tab,
          reasoningSnapshot,
        );
        if (
          nextSnapshot
          && input.snapshots[input.snapshots.length - 1]?.snapshotId !== nextSnapshot.snapshotId
        ) {
          input.snapshots.push(nextSnapshot);
        }
        currentSnapshot = nextSnapshot || currentSnapshot;
        reasoningSnapshot = nextSnapshot || reasoningSnapshot;
      }
    }

    return {
      recovered: false,
      currentSnapshot,
      activatedScope: undefined,
      errorMessage: latestErrorMessage,
    };
  }

  private buildRepairSignature(step: PageStepDefinition) {
    return [
      step.type,
      step.selector || '',
      step.fieldKey || '',
      step.target?.kind || '',
      step.target?.value || '',
    ].join('|');
  }

  private buildFieldAttemptSignature(
    step: PageStepDefinition,
    request: BrowserTaskRequest,
    tab: BrowserTabRecord,
    phase: BrowserFieldProbeAttemptPhase,
  ) {
    const fieldKey = this.resolveAttemptFieldKey(step);
    const selector = this.resolveAttemptSelector(step);
    const elementRef = step.target?.kind === 'element_ref' ? step.target.value : undefined;
    const controlFamily = this.resolveStepControlFamily(step, request);
    const protocol = this.resolveStepInteractionProtocol(step, controlFamily);
    const requestedValue = this.stringifyAttemptValue(this.resolveAttemptValue(step, tab));
    return {
      fieldKey,
      selector,
      elementRef,
      controlFamily,
      protocol,
      phase,
      requestedValue,
    };
  }

  private hasFailedFieldAttempt(
    tab: BrowserTabRecord,
    signature: ReturnType<BrowserTaskRuntime['buildFieldAttemptSignature']>,
  ) {
    if (!signature.fieldKey) {
      return false;
    }
    return (tab.fieldProbeAttempts || []).some((attempt) =>
      !attempt.success
      && attempt.fieldKey === signature.fieldKey
      && attempt.selector === signature.selector
      && attempt.elementRef === signature.elementRef
      && attempt.protocol === signature.protocol
      && attempt.controlFamily === signature.controlFamily);
  }

  private recordFieldProbeAttempt(
    tab: BrowserTabRecord,
    step: PageStepDefinition,
    request: BrowserTaskRequest,
    result: {
      phase: BrowserFieldProbeAttemptPhase;
      success: boolean;
      failureKind?: BrowserFieldProbeFailureKind;
      reason?: string;
      readbackValue?: string;
    },
  ) {
    if (!this.isFieldProbeStep(step)) {
      return;
    }
    const signature = this.buildFieldAttemptSignature(step, request, tab, result.phase);
    if (!signature.fieldKey) {
      return;
    }
    const record: BrowserFieldProbeAttemptRecord = {
      fieldKey: signature.fieldKey,
      label: this.resolveAttemptFieldLabel(step, request),
      selector: signature.selector,
      elementRef: signature.elementRef,
      controlFamily: signature.controlFamily,
      protocol: signature.protocol,
      phase: result.phase,
      failureKind: result.failureKind,
      success: result.success,
      reason: result.reason,
      requestedValue: signature.requestedValue,
      readbackValue: result.readbackValue,
      at: new Date().toISOString(),
    };
    tab.fieldProbeAttempts = [...(tab.fieldProbeAttempts || []), record];
    tab.extractedValues.fieldProbeAttempts = tab.fieldProbeAttempts;
  }

  private resolveAttemptFieldKey(step: PageStepDefinition) {
    if (!this.isFieldProbeStep(step)) {
      return '';
    }
    return String(step.fieldKey || step.target?.label || step.target?.value || step.selector || '').trim();
  }

  private isFieldProbeStep(step: PageStepDefinition) {
    return Boolean(step.fieldKey) || ['input', 'select', 'upload', 'extract'].includes(step.type);
  }

  private resolveAttemptFieldLabel(step: PageStepDefinition, request: BrowserTaskRequest) {
    const field = (request.flow.fields || []).find((item) => item.key === step.fieldKey);
    return String(field?.label || step.target?.label || step.description || '').trim() || undefined;
  }

  private resolveAttemptSelector(step: PageStepDefinition) {
    if (step.selector) {
      return step.selector;
    }
    if (step.target?.kind === 'selector') {
      return step.target.value;
    }
    return undefined;
  }

  private resolveAttemptValue(step: PageStepDefinition, tab: BrowserTabRecord) {
    if (step.fieldKey && tab.payload?.formData && Object.prototype.hasOwnProperty.call(tab.payload.formData, step.fieldKey)) {
      return tab.payload.formData[step.fieldKey];
    }
    return step.value;
  }

  private stringifyAttemptValue(value: unknown) {
    if (value === undefined || value === null) {
      return undefined;
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.stringifyAttemptValue(item)).filter(Boolean).join(', ');
    }
    if (typeof value === 'object') {
      try {
        return JSON.stringify(value);
      } catch {
        return String(value);
      }
    }
    return String(value);
  }

  private resolveStepControlFamily(
    step: PageStepDefinition,
    request: BrowserTaskRequest,
  ): BrowserFieldProbeControlFamily {
    const runtimeFamily = String((step.options as Record<string, any> | undefined)?.__runtime?.controlFamily || '').trim();
    if (runtimeFamily) {
      return this.normalizeControlFamily(runtimeFamily);
    }
    const field = (request.flow.fields || []).find((item) => item.key === step.fieldKey);
    const fieldType = String((field as any)?.type || '').trim();
    const stepType = String(step.type || '').trim();
    const roleHint = String((step.options as Record<string, any> | undefined)?.__runtime?.repairedElementRole || '').trim();
    return this.normalizeControlFamily(fieldType || roleHint || stepType);
  }

  private normalizeControlFamily(value: string): BrowserFieldProbeControlFamily {
    const normalized = value.trim().toLowerCase();
    if (['textarea', 'multi_line_text'].includes(normalized)) {
      return 'textarea';
    }
    if (normalized.includes('date') || normalized.includes('time')) {
      return 'date_family';
    }
    if (normalized.includes('radio')) {
      return 'single_choice_family';
    }
    if (normalized.includes('checkbox') || normalized.includes('multi')) {
      return 'multi_choice_family';
    }
    if (normalized.includes('select')) {
      return 'select_panel_family';
    }
    if (normalized.includes('file') || normalized.includes('upload')) {
      return 'file_upload_family';
    }
    if (normalized.includes('picker')) {
      return 'picker_dialog_family';
    }
    if (normalized.includes('table')) {
      return 'subtable_family';
    }
    if (normalized.includes('readonly')) {
      return 'readonly_family';
    }
    if (normalized.includes('input') || normalized.includes('text')) {
      return 'plain_input';
    }
    return 'unknown';
  }

  private resolveStepInteractionProtocol(
    step: PageStepDefinition,
    controlFamily: BrowserFieldProbeControlFamily,
  ) {
    const fieldProbeProtocol = String((step.options as Record<string, any> | undefined)?.__runtime?.fieldProbeProtocol || '').trim();
    if (fieldProbeProtocol) {
      return fieldProbeProtocol;
    }
    const runtimeProtocol = String((step.options as Record<string, any> | undefined)?.__runtime?.interactionProtocol || '').trim();
    if (runtimeProtocol) {
      return runtimeProtocol;
    }
    switch (controlFamily) {
      case 'date_family':
        return 'date_input';
      case 'single_choice_family':
      case 'multi_choice_family':
      case 'select_panel_family':
        return 'choice_click';
      case 'file_upload_family':
        return 'upload_attach';
      case 'picker_dialog_family':
        return 'picker_select';
      case 'subtable_family':
        return 'subtable_row';
      case 'readonly_family':
        return 'readonly';
      default:
        return step.type || 'unknown';
    }
  }

  private classifyFieldProbeFailure(
    error: unknown,
    step: PageStepDefinition,
  ): BrowserFieldProbeFailureKind {
    if (this.isBrowserStepTimeoutError(error)) {
      return 'timeout';
    }
    const message = String((error as any)?.message || error || '').toLowerCase();
    if (message.includes('readback') || message.includes('verify') || message.includes('mismatch')) {
      return 'readback_failed';
    }
    if (
      message.includes('unable to resolve')
      || message.includes('not found')
      || message.includes('missing')
      || message.includes('selector')
      || message.includes('locator')
    ) {
      return 'locator_failed';
    }
    if (['input', 'select', 'upload'].includes(step.type)) {
      return 'protocol_failed';
    }
    return 'unknown';
  }

  private async planExecutableStep(
    step: PageStepDefinition,
    adaptiveStepPlans: Map<string, PageStepDefinition>,
    activeScope: AdaptiveExecutionScope | null,
    currentSnapshot: BrowserTaskRunResult['finalSnapshot'],
    request: BrowserTaskRequest,
    runStartedAtMs: number,
    runtimeBudgetMs: number | null,
  ) {
    const planned = this.applyAdaptiveStepPlan(step, adaptiveStepPlans);
    const scoped = this.injectAdaptiveScope(planned, activeScope);
    const usedAdaptivePlan = planned !== step;

    if (usedAdaptivePlan || !currentSnapshot || !activeScope || !this.isScopeSensitiveStep(scoped)) {
      return scoped;
    }

    const structurallyAlignedStep = this.alignStepWithObservedScope(scoped, activeScope, currentSnapshot, request);
    if (structurallyAlignedStep) {
      return structurallyAlignedStep;
    }

    const scopedPlanTimeoutMs = this.resolveRepairPlanningTimeoutMs(
      this.resolveRemainingRuntimeBudgetMs(runStartedAtMs, runtimeBudgetMs),
      'scope_alignment',
    );
    if (scopedPlanTimeoutMs <= 0) {
      return scoped;
    }

    let scopedPlan;
    try {
      scopedPlan = await this.withOperationDeadline(
        this.stepRepairEngine.repair({
          step: scoped,
          reason: 'pre_execution_scope_alignment',
          snapshot: currentSnapshot,
          processCode: request.flow.processCode,
          processName: request.flow.processName,
          fields: request.flow.fields || [],
          formData: request.payload.formData || {},
          preferredRegionId: activeScope.regionId,
          preferredFormId: activeScope.formId,
          preferredFrameUrl: activeScope.frameUrl,
          anchorElementRef: activeScope.anchorElementRef,
        }),
        scopedPlanTimeoutMs,
        () => new BrowserStepTimeoutError(-1, `${scoped.type}:scope_alignment`, scopedPlanTimeoutMs),
      );
    } catch {
      return scoped;
    }

    if (
      scopedPlan.canRepair
      && scopedPlan.repairedStep
      && this.hasMeaningfulRepair(scoped, scopedPlan.repairedStep)
      && this.preservesStepIdentity(scoped, scopedPlan.repairedStep)
    ) {
      return scopedPlan.repairedStep;
    }

    return scoped;
  }

  private applyAdaptiveStepPlan(
    step: PageStepDefinition,
    adaptiveStepPlans: Map<string, PageStepDefinition>,
  ) {
    const planned = this.resolveAdaptiveStepPlan(step, adaptiveStepPlans);
    if (!planned) {
      return step;
    }

    return {
      ...step,
      selector: planned.selector || step.selector,
      fieldKey: step.fieldKey || planned.fieldKey,
      target: planned.target || step.target,
      options: {
        ...(step.options || {}),
        ...(planned.options || {}),
      },
      stabilityKey: step.stabilityKey || planned.stabilityKey,
    };
  }

  private injectAdaptiveScope(
    step: PageStepDefinition,
    activeScope: AdaptiveExecutionScope | null,
  ) {
    if (!activeScope) {
      return step;
    }

    return {
      ...step,
      options: {
        ...(step.options || {}),
        __runtime: {
          ...((((step.options || {}) as Record<string, any>).__runtime || {}) as Record<string, any>),
          ...(activeScope.regionId ? { preferredRegionId: activeScope.regionId } : {}),
          ...(activeScope.formId ? { preferredFormId: activeScope.formId } : {}),
          ...(activeScope.frameUrl ? { preferredFrameUrl: activeScope.frameUrl } : {}),
          ...(activeScope.anchorElementRef ? { anchorElementRef: activeScope.anchorElementRef } : {}),
        },
      },
    };
  }

  private alignStepWithObservedScope(
    step: PageStepDefinition,
    activeScope: AdaptiveExecutionScope,
    snapshot: NonNullable<BrowserTaskRunResult['finalSnapshot']>,
    request: BrowserTaskRequest,
  ) {
    const candidates = (snapshot.interactiveElements || [])
      .filter((element) => this.isElementCompatibleWithStep(step, element.role))
      .filter((element) => this.isElementInsideActiveScope(element, activeScope, snapshot))
      .map((element) => ({
        element,
        score: this.scoreObservedScopedElement(step, element, snapshot, request),
        anchored: this.hasObservedElementAnchor(step, element, request),
      }))
      .filter((candidate) => candidate.score > 0 && candidate.anchored)
      .sort((left, right) => right.score - left.score);

    const best = candidates[0];
    if (!best) {
      return null;
    }

    return this.buildObservedElementStep(step, best.element, activeScope, snapshot);
  }

  private scoreObservedScopedElement(
    step: PageStepDefinition,
    element: NonNullable<BrowserTaskRunResult['finalSnapshot']>['interactiveElements'][number],
    snapshot: NonNullable<BrowserTaskRunResult['finalSnapshot']>,
    request: BrowserTaskRequest,
  ) {
    let score = 0;

    if (step.selector && element.selector && this.matchesSnapshotText(step.selector, element.selector)) {
      score += 0.9;
    }

    if (step.fieldKey && element.fieldKey && this.matchesSnapshotText(step.fieldKey, element.fieldKey)) {
      score += 0.9;
    }

    const requestedField = this.describeRequestedStepField(step, request);
    const candidateField = this.describeField(
      {
        key: element.fieldKey,
        label: element.label || element.text,
        type: element.role,
      },
      request.flow.processCode,
    );
    if (this.matchesFieldDescriptor(requestedField, candidateField)) {
      score += 0.82;
    }
    if (step.type === 'upload' && element.role === 'upload' && element.fieldKey) {
      score += 0.45;
    }
    if (step.type === 'input' && ['input', 'textarea'].includes(element.role) && element.fieldKey) {
      score += 0.25;
    }
    if (step.type === 'select' && ['select', 'checkbox', 'radio'].includes(element.role) && element.fieldKey) {
      score += 0.25;
    }

    const semanticHints = (element.targetHints || [])
      .flatMap((hint) => [hint.label, hint.value, hint.description])
      .map((value) => String(value || '').trim())
      .filter(Boolean);
    const requestedTargetLabel = String(step.target?.label || step.target?.value || step.description || '').trim();
    if (
      semanticHints.length > 0
      && (
        semanticHints.some((value) => this.matchesSnapshotText(value, requestedTargetLabel))
        || semanticHints.some((value) => requestedField.aliases.some((alias) => this.matchesSnapshotText(value, alias)))
      )
    ) {
      score += 0.3;
    }

    const candidateFormId = this.resolveElementFormId(snapshot, element);
    const candidateFrameUrl = this.extractFrameScopeUrl(element);
    if (candidateFormId) {
      score += 0.04;
    }
    if (candidateFrameUrl) {
      score += 0.04;
    }

    return score;
  }

  private hasObservedElementAnchor(
    step: PageStepDefinition,
    element: NonNullable<BrowserTaskRunResult['finalSnapshot']>['interactiveElements'][number],
    request: BrowserTaskRequest,
  ) {
    if (
      step.target?.kind === 'element_ref'
      && step.target.value
      && this.matchesSnapshotText(step.target.value, element.ref)
    ) {
      return true;
    }

    if (
      step.selector
      && element.selector
      && this.matchesSnapshotText(step.selector, element.selector)
    ) {
      return true;
    }

    if (
      step.fieldKey
      && element.fieldKey
      && runtimeFieldIdentitiesMatch(step.fieldKey, element.fieldKey)
    ) {
      return true;
    }

    const requestedField = this.describeRequestedStepField(step, request);
    const candidateField = this.describeField(
      {
        key: element.fieldKey,
        label: element.label || element.text,
        type: element.role,
      },
      request.flow.processCode,
    );
    if (this.matchesFieldDescriptor(requestedField, candidateField)) {
      return true;
    }

    const requestedTargetLabel = String(step.target?.label || step.target?.value || '').trim();
    const candidateTargetLabel = String(element.label || element.text || '').trim();
    const targetHintLabels = (element.targetHints || [])
      .flatMap((hint) => [hint.label, hint.value, hint.description])
      .map((value) => String(value || '').trim())
      .filter(Boolean);
    return Boolean(
      requestedTargetLabel
      && (
        (candidateTargetLabel && runtimeFieldIdentitiesMatch(requestedTargetLabel, candidateTargetLabel))
        || targetHintLabels.some((value) => runtimeFieldIdentitiesMatch(requestedTargetLabel, value))
      )
    );
  }

  private describeRequestedStepField(
    step: PageStepDefinition,
    request: BrowserTaskRequest,
  ) {
    const field = step.fieldKey
      ? (request.flow.fields || []).find((candidate) => candidate.key === step.fieldKey)
      : undefined;
    return this.describeField(
      {
        key: field?.key || step.fieldKey,
        label: field?.label || step.target?.label || step.target?.value || step.description,
        type: field?.type || step.type,
      },
      request.flow.processCode,
    );
  }

  private isElementCompatibleWithStep(
    step: PageStepDefinition,
    role: string,
  ) {
    const normalizedRole = String(role || '').trim();
    if (!normalizedRole || normalizedRole === 'unknown') {
      return true;
    }

    switch (step.type) {
      case 'input':
        return ['input', 'textarea'].includes(normalizedRole);
      case 'select':
        return ['select', 'radio', 'checkbox', 'button', 'link', 'input'].includes(normalizedRole);
      case 'upload':
        return ['upload', 'input'].includes(normalizedRole);
      case 'click':
        return ['button', 'link', 'checkbox', 'radio', 'upload'].includes(normalizedRole);
      case 'extract':
        return ['text', 'status', 'input', 'select', 'textarea', 'link'].includes(normalizedRole);
      default:
        return true;
    }
  }

  private isElementInsideActiveScope(
    element: NonNullable<BrowserTaskRunResult['finalSnapshot']>['interactiveElements'][number],
    activeScope: AdaptiveExecutionScope,
    snapshot: NonNullable<BrowserTaskRunResult['finalSnapshot']>,
  ) {
    if (activeScope.frameUrl) {
      return this.matchesSnapshotText(this.extractFrameScopeUrl(element), activeScope.frameUrl);
    }

    if (activeScope.formId) {
      const formId = this.resolveElementFormId(snapshot, element);
      return this.matchesSnapshotText(formId, activeScope.formId);
    }

    if (activeScope.regionId) {
      const regionContainsElement = snapshot.regions.some((region) =>
        this.matchesSnapshotText(region.id, activeScope.regionId)
        && (region.elementRefs || []).includes(element.ref),
      );
      return this.matchesSnapshotText(element.regionId, activeScope.regionId) || regionContainsElement;
    }

    return false;
  }

  private buildObservedElementStep(
    step: PageStepDefinition,
    element: NonNullable<BrowserTaskRunResult['finalSnapshot']>['interactiveElements'][number],
    activeScope: AdaptiveExecutionScope,
    snapshot: NonNullable<BrowserTaskRunResult['finalSnapshot']>,
  ): PageStepDefinition {
    const preferredFormId = this.resolveElementFormId(snapshot, element) || activeScope.formId;
    const preferredFrameUrl = this.extractFrameScopeUrl(element) || activeScope.frameUrl;
    return {
      ...step,
      selector: step.selector,
      target: {
        kind: 'element_ref',
        value: element.ref,
        label: step.target?.label || step.target?.value || step.description || element.label || element.text,
        description: step.target?.description || step.description,
      },
      options: {
        ...(step.options || {}),
        __runtime: {
          ...((((step.options || {}) as Record<string, any>).__runtime || {}) as Record<string, any>),
          repairedElementRole: element.role,
          repairedElementRef: element.ref,
          repairedElementFieldKey: element.fieldKey || '',
          repairedElementSelector: element.selector || '',
          repairedElementLabel: element.label || element.text || '',
          preferredRegionId: element.regionId || activeScope.regionId,
          preferredFormId,
          preferredFrameUrl,
          anchorElementRef: element.ref || activeScope.anchorElementRef,
        },
      },
    };
  }

  private preservesStepIdentity(
    originalStep: PageStepDefinition,
    repairedStep: PageStepDefinition,
  ) {
    if (
      originalStep.fieldKey
      && repairedStep.fieldKey
      && originalStep.fieldKey !== repairedStep.fieldKey
    ) {
      return false;
    }

    if (
      originalStep.stabilityKey
      && repairedStep.stabilityKey
      && originalStep.stabilityKey !== repairedStep.stabilityKey
    ) {
      return false;
    }

    return true;
  }

  private resolveAdaptiveStepPlan(
    step: PageStepDefinition,
    adaptiveStepPlans: Map<string, PageStepDefinition>,
  ) {
    for (const key of this.buildAdaptiveStepPlanKeys(step)) {
      const planned = adaptiveStepPlans.get(key);
      if (planned) {
        return planned;
      }
    }

    return null;
  }

  private registerAdaptiveStepPlan(
    originalStep: PageStepDefinition,
    effectiveStep: PageStepDefinition,
    repairedStep: PageStepDefinition,
    adaptiveStepPlans: Map<string, PageStepDefinition>,
  ) {
    const keys = new Set([
      ...this.buildAdaptiveStepPlanKeys(originalStep),
      ...this.buildAdaptiveStepPlanKeys(effectiveStep),
      ...this.buildAdaptiveStepPlanKeys(repairedStep),
    ]);

    for (const key of keys) {
      adaptiveStepPlans.set(key, repairedStep);
    }
  }

  private deriveExecutionScope(
    stepResult: BrowserTaskRunResult['executedSteps'][number],
    snapshot: BrowserTaskRunResult['finalSnapshot'],
  ): AdaptiveExecutionScope | null {
    if (!snapshot) {
      return null;
    }

    const element = this.resolveExecutedElement(snapshot, stepResult);
    if (!element) {
      return null;
    }

    const regionId = element.regionId
      || snapshot.regions.find((region) => (region.elementRefs || []).includes(element.ref))?.id;
    const formId = snapshot.forms.find((form) => (form.fieldRefs || []).includes(element.ref))?.id;
    const frameUrl = this.extractFrameScopeUrl(element);
    if (!regionId && !formId && !frameUrl && !element.ref) {
      return null;
    }

    return {
      regionId,
      formId,
      frameUrl,
      anchorElementRef: element.ref,
    };
  }

  private refineActiveScopeFromSnapshot(
    snapshot: BrowserTaskRunResult['finalSnapshot'],
    activeScope: AdaptiveExecutionScope | null,
  ) {
    const dialogScope = this.deriveDialogScopeFromSnapshot(snapshot);
    if (!dialogScope) {
      return activeScope;
    }

    return {
      ...(activeScope || {}),
      ...dialogScope,
    };
  }

  private deriveDialogScopeFromSnapshot(
    snapshot: BrowserTaskRunResult['finalSnapshot'],
  ): AdaptiveExecutionScope | null {
    if (!snapshot) {
      return null;
    }

    const dialogRegion = this.selectDialogRegion(snapshot);
    if (!dialogRegion) {
      return null;
    }

    const anchorElement = snapshot.interactiveElements.find((element) =>
      (dialogRegion.elementRefs || []).includes(element.ref),
    );
    const formId = snapshot.forms.find((form) =>
      (form.fieldRefs || []).some((ref) => (dialogRegion.elementRefs || []).includes(ref)),
    )?.id;

    return {
      regionId: dialogRegion.id,
      formId,
      frameUrl: anchorElement ? this.extractFrameScopeUrl(anchorElement) : undefined,
      anchorElementRef: anchorElement?.ref,
    };
  }

  private selectDialogRegion(
    snapshot: NonNullable<BrowserTaskRunResult['finalSnapshot']>,
  ) {
    const dialogRegions = snapshot.regions
      .filter((region) => region.role === 'dialog' && (region.elementRefs || []).length > 0);
    const dialogTitle = this.normalizeScopeText(snapshot.dialogs[0]?.title);

    if (dialogTitle) {
      const titledDialogRegion = [...dialogRegions, ...snapshot.regions].find((region) => {
        const normalizedName = this.normalizeScopeText(region.name);
        const normalizedSummary = this.normalizeScopeText(region.summary);
        return normalizedName === dialogTitle
          || normalizedSummary === dialogTitle;
      });
      if (titledDialogRegion && (titledDialogRegion.elementRefs || []).length > 0) {
        return titledDialogRegion;
      }
    }

    if (dialogRegions.length === 0) {
      return null;
    }

    return [...dialogRegions]
      .sort((left, right) => (right.elementRefs?.length || 0) - (left.elementRefs?.length || 0))[0] || null;
  }

  private resolveExecutedElement(
    snapshot: NonNullable<BrowserTaskRunResult['finalSnapshot']>,
    stepResult: BrowserTaskRunResult['executedSteps'][number],
  ) {
    if (stepResult.elementRef) {
      const matchedByRef = snapshot.interactiveElements.find((candidate) => candidate.ref === stepResult.elementRef);
      if (matchedByRef) {
        return matchedByRef;
      }
    }

    if (stepResult.selector) {
      const matchedBySelector = snapshot.interactiveElements.find((candidate) => candidate.selector === stepResult.selector);
      if (matchedBySelector) {
        return matchedBySelector;
      }
    }

    if (stepResult.fieldKey) {
      return snapshot.interactiveElements.find((candidate) => candidate.fieldKey === stepResult.fieldKey) || null;
    }

    return null;
  }

  private buildAdaptiveStepPlanKeys(step: PageStepDefinition) {
    const keys = new Set<string>();
    const add = (prefix: string, value?: string | null) => {
      const normalized = this.normalizeAdaptiveStepKey(value);
      if (normalized) {
        keys.add(`${prefix}:${normalized}`);
      }
    };

    add('stability', step.stabilityKey);
    add('field', step.fieldKey);
    add('selector', step.selector);
    if (step.target) {
      add(`target_${step.target.kind}`, step.target.value);
      add(`target_label_${step.target.kind}`, step.target.label);
    }

    if (keys.size === 0) {
      add('description', step.description);
    }

    return [...keys];
  }

  private isScopeSensitiveStep(step: PageStepDefinition) {
    return ['input', 'select', 'extract', 'click'].includes(step.type);
  }

  private readRuntimeHint(step: PageStepDefinition, key: string) {
    const runtime = (step.options as Record<string, any> | undefined)?.__runtime;
    return typeof runtime?.[key] === 'string' ? runtime[key] : undefined;
  }

  private extractFrameScopeUrl(
    element: NonNullable<BrowserTaskRunResult['finalSnapshot']>['interactiveElements'][number],
  ) {
    return (element.targetHints || []).find((hint) =>
      hint.kind === 'url' && hint.label === 'scope:frame',
    )?.value;
  }

  private resolveElementFormId(
    snapshot: NonNullable<BrowserTaskRunResult['finalSnapshot']>,
    element: NonNullable<BrowserTaskRunResult['finalSnapshot']>['interactiveElements'][number],
  ) {
    return snapshot.forms.find((form) => (form.fieldRefs || []).includes(element.ref))?.id;
  }

  private normalizeAdaptiveStepKey(value?: string | null) {
    return String(value || '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  private normalizeScopeText(value?: string | null) {
    return String(value || '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  private hasMeaningfulRepair(
    originalStep: PageStepDefinition,
    repairedStep: PageStepDefinition,
  ) {
    const originalTarget = `${originalStep.target?.kind || ''}:${originalStep.target?.value || ''}`;
    const repairedTarget = `${repairedStep.target?.kind || ''}:${repairedStep.target?.value || ''}`;
    return originalStep.selector !== repairedStep.selector
      || originalStep.fieldKey !== repairedStep.fieldKey
      || originalTarget !== repairedTarget;
  }

  private canRetryFailedStep(
    step: PageStepDefinition,
    snapshot: BrowserTaskRunResult['finalSnapshot'],
  ) {
    if (!snapshot) {
      return false;
    }

    const elements = snapshot.interactiveElements || [];
    if (step.selector && elements.some((element) => element.selector === step.selector)) {
      return true;
    }

    if (step.fieldKey && elements.some((element) => element.fieldKey === step.fieldKey)) {
      return true;
    }

    const textTarget = step.target?.kind === 'text'
      ? step.target.value
      : undefined;
    if (textTarget) {
      return elements.some((element) =>
        this.matchesSnapshotText(element.text, textTarget) || this.matchesSnapshotText(element.label, textTarget),
      );
    }

    return false;
  }

  private resolveBrowserStepTimeoutMs(
    step: PageStepDefinition,
    runtime: BrowserTaskRequest['runtime'],
  ) {
    const explicitStepTimeout = Number(step.timeoutMs);
    if (Number.isFinite(explicitStepTimeout) && explicitStepTimeout > 0) {
      return Math.max(1000, Math.min(Math.round(explicitStepTimeout), 120000));
    }

    const runtimeTimeout = Number(runtime.timeoutMs);
    if (Number.isFinite(runtimeTimeout) && runtimeTimeout > 0) {
      return Math.max(1000, Math.min(Math.round(runtimeTimeout), 120000));
    }

    return 30000;
  }

  private resolveRuntimeBudgetMs(
    runtime: BrowserTaskRequest['runtime'],
    observer?: BrowserTaskRequest['runtimeObserver'],
  ) {
    const globalBudgetMs = getRemainingRuntimeBudgetMs(observer);
    if (globalBudgetMs !== null) {
      return Math.max(0, globalBudgetMs);
    }
    const runtimeTimeout = Number(runtime.timeoutMs);
    if (!Number.isFinite(runtimeTimeout) || runtimeTimeout <= 0) {
      return null;
    }
    return Math.max(1000, Math.min(Math.round(runtimeTimeout), 120000));
  }

  private resolveInitializeTimeoutMs(
    observer: BrowserTaskRequest['runtimeObserver'],
  ) {
    const remainingBudgetMs = getRemainingRuntimeBudgetMs(observer);
    if (remainingBudgetMs === null) {
      return 15_000;
    }
    const usableBudgetMs = remainingBudgetMs - this.initializeReserveMs;
    if (usableBudgetMs <= 0) {
      return 0;
    }
    return Math.max(1_000, Math.min(15_000, usableBudgetMs));
  }

  private resolveRemainingRuntimeBudgetMs(
    runStartedAtMs: number,
    runtimeBudgetMs: number | null,
  ) {
    if (runtimeBudgetMs === null) {
      return null;
    }
    return Math.max(0, runtimeBudgetMs - (Date.now() - runStartedAtMs));
  }

  private resolveOperationTimeoutMs(
    step: PageStepDefinition,
    runtime: BrowserTaskRequest['runtime'],
    remainingBudgetMs: number | null,
    phase: 'initial' | 'retry' | 'repair',
  ) {
    const baseTimeoutMs = this.resolveBrowserStepTimeoutMs(step, runtime);
    const phaseCapMs = phase === 'initial'
      ? baseTimeoutMs
      : phase === 'retry'
        ? Math.min(baseTimeoutMs, 12000)
        : Math.min(baseTimeoutMs, 10000);
    if (remainingBudgetMs === null) {
      return phaseCapMs;
    }
    const reserveMs = phase === 'initial' ? 2000 : 1500;
    const usableBudgetMs = remainingBudgetMs - reserveMs;
    if (usableBudgetMs <= 0) {
      return 0;
    }
    return Math.max(1000, Math.min(phaseCapMs, usableBudgetMs));
  }

  private resolveRepairPlanningTimeoutMs(
    remainingBudgetMs: number | null,
    phase: 'scope_alignment' | 'repair_planning',
  ) {
    const phaseCapMs = phase === 'scope_alignment' ? 4000 : 5000;
    if (remainingBudgetMs === null) {
      return phaseCapMs;
    }
    const usableBudgetMs = remainingBudgetMs - 1500;
    if (usableBudgetMs <= 0) {
      return 0;
    }
    return Math.max(1000, Math.min(phaseCapMs, usableBudgetMs));
  }

  private assertOperationBudget(
    timeoutMs: number,
    stepIndex: number,
    stepType: string,
  ) {
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      return;
    }
    throw new BrowserStepTimeoutError(stepIndex, stepType, 0);
  }

  private async withOperationDeadline<T>(
    operation: Promise<T>,
    timeoutMs: number,
    buildTimeoutError: () => Error,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<T>((_resolve, reject) => {
      timer = setTimeout(() => reject(buildTimeoutError()), timeoutMs);
    });

    operation.catch(() => undefined);
    try {
      return await Promise.race([operation, timeout]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  private isBrowserStepTimeoutError(error: unknown) {
    return error instanceof BrowserStepTimeoutError
      || String((error as any)?.code || '') === 'browser_step_timeout';
  }

  private matchesSnapshotText(left?: string, right?: string) {
    const normalizedLeft = String(left || '').trim().toLowerCase();
    const normalizedRight = String(right || '').trim().toLowerCase();
    return normalizedLeft.length > 0
      && normalizedRight.length > 0
      && normalizedLeft === normalizedRight;
  }

  private collectRequestedFieldDescriptors(request: BrowserTaskRequest, formDataKeys: string[]) {
    const keyedFields = (request.flow.fields || []).filter((field) => formDataKeys.includes(field.key));
    const candidates = keyedFields.length > 0
      ? keyedFields.map((field) => ({
          key: field.key,
          label: field.label,
          type: field.type,
        }))
      : formDataKeys.map((key) => ({ key }));

    return candidates.map((field) => this.describeField(field, request.flow.processCode));
  }

  private collectSnapshotFieldDescriptors(
    snapshot: BrowserTaskRunResult['finalSnapshot'],
    processCode?: string,
  ) {
    const formFields = (snapshot?.forms || []).flatMap((form) =>
      (form.fields || []).map((field) =>
        this.describeField(
          {
            key: field.fieldKey,
            label: field.label,
            type: 'input',
          },
          processCode,
        ),
      ),
    );
    const interactiveFields = (snapshot?.interactiveElements || []).map((element) =>
      this.describeField(
        {
          key: element.fieldKey,
          label: element.label,
          type: element.role,
        },
        processCode,
      ),
    );

    return [...formFields, ...interactiveFields];
  }

  private describeField(
    field: {
      key?: string | null;
      label?: string | null;
      type?: string | null;
    },
    processCode?: string,
  ) {
    const presentation = resolveAssistantFieldPresentation({
      key: field.key,
      label: field.label,
      type: field.type,
      processCode,
    });

    return {
      key: String(field.key || '').trim().toLowerCase(),
      aliases: presentation.aliases.map((alias) => String(alias || '').trim()).filter(Boolean),
    };
  }

  private matchesFieldDescriptor(
    requested: ReturnType<BrowserTaskRuntime['describeField']>,
    candidate: ReturnType<BrowserTaskRuntime['describeField']>,
  ) {
    if (requested.key && candidate.key && requested.key === candidate.key) {
      return true;
    }

    return requested.aliases.some((left) =>
      candidate.aliases.some((right) => runtimeFieldIdentitiesMatch(left, right)),
    );
  }

  private collectSnapshotTexts(snapshot: BrowserTaskRunResult['finalSnapshot']) {
    return [
      snapshot?.title,
      snapshot?.structuredText,
      ...(snapshot?.importantTexts || []),
      ...((snapshot?.forms || []).flatMap((form) => [
        form.name,
        ...(form.fields || []).flatMap((field) => [field.label, field.fieldKey]),
      ])),
      ...((snapshot?.interactiveElements || []).flatMap((element) => [
        element.text,
        element.label,
        element.fieldKey,
      ])),
    ].filter(Boolean) as string[];
  }

  private async captureRecoverySnapshot(
    engine: ReturnType<BrowserEngineFactory['create']>['adapter'],
    session: BrowserSessionRecord,
    tab: BrowserTabRecord,
    fallbackSnapshot: BrowserTaskRunResult['finalSnapshot'],
  ) {
    try {
      return await this.captureSnapshot(engine, session, tab);
    } catch {
      return fallbackSnapshot;
    }
  }
}
