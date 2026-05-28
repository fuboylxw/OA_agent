export interface RuntimeExecutionObserver {
  readonly signal?: AbortSignal;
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
