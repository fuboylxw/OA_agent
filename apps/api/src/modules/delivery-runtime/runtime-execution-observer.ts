export interface RuntimeExecutionObserver {
  readonly signal?: AbortSignal;
  readonly startedAtMs?: number;
  readonly deadlineAtMs?: number;
  stage(stage: string, details?: Record<string, any>): void;
}

export function notifyRuntimeStage(
  observer: RuntimeExecutionObserver | undefined,
  stage: string,
  details?: Record<string, any>,
) {
  observer?.stage(stage, details);
}

export function throwIfRuntimeAborted(observer: RuntimeExecutionObserver | undefined) {
  if (observer?.signal?.aborted) {
    throw new Error('runtime_execution_aborted');
  }
}

export function getRemainingRuntimeBudgetMs(
  observer: RuntimeExecutionObserver | undefined,
) {
  if (!observer || !Number.isFinite(observer.deadlineAtMs)) {
    return null;
  }
  return Math.max(0, Number(observer.deadlineAtMs) - Date.now());
}
