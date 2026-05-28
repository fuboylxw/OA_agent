import type { PageActionDefinition, PageFlowDefinition } from '@uniflow/shared-types';
import { BrowserTaskRuntime } from '../browser-runtime/browser-task-runtime';
import { confirmPageFlowSubmitIntelligently } from '../delivery-runtime/page-flow-submit-confirmation.util';
import type { PageFlowExecutionInput, PageFlowExecutionResult, PageFlowExecutor } from './page-flow-executor';

export class BrowserPageFlowExecutor implements PageFlowExecutor {
  constructor(
    private readonly browserTaskRuntime = new BrowserTaskRuntime(),
  ) {}

  async execute(input: PageFlowExecutionInput): Promise<PageFlowExecutionResult> {
    const actionDefinition = this.getActionDefinition(input.flow, input.action);
    const taskResult = await this.browserTaskRuntime.run({
      action: input.action,
      flow: input.flow,
      runtime: input.runtime,
      payload: input.payload,
      ticket: input.ticket,
      runtimeObserver: input.runtimeObserver,
    });
    const provider = taskResult.provider;
    const session = {
      executor: 'browser' as const,
      provider,
      requestedProvider: taskResult.requestedProvider,
      sessionId: taskResult.sessionId,
      entryUrl: input.flow.platform?.entryUrl,
      jumpUrl: input.ticket.jumpUrl,
      headless: input.runtime.headless !== false,
    };

    if (!taskResult.success) {
      return {
        success: false,
        status: input.action === 'queryStatus' ? 'error' : undefined,
        message: taskResult.errorMessage || `${input.flow.processName} failed in browser runtime`,
        executedSteps: taskResult.executedSteps,
        extractedValues: taskResult.extractedValues,
        jumpUrl: input.ticket.jumpUrl,
        ticketIssued: !!input.ticket.ticket,
        ticketMetadata: input.ticket.metadata,
        snapshots: taskResult.snapshots,
        finalSnapshot: taskResult.finalSnapshot,
        recoveryAttempts: taskResult.recoveryAttempts,
        fieldProbeAttempts: taskResult.fieldProbeAttempts,
        session,
      };
    }

    if (input.action === 'submit') {
      const message = this.resolveMessage(actionDefinition, taskResult.extractedValues)
        || `${input.flow.processName} submitted through browser runtime`;
      const confirmation = await confirmPageFlowSubmitIntelligently({
        actionDefinition,
        extractedValues: taskResult.extractedValues,
        finalSnapshot: taskResult.finalSnapshot,
        fallbackMessage: message,
      });
      const status = confirmation.confirmed
        ? (this.resolveStatus(actionDefinition, input.payload.submissionId, taskResult.extractedValues) || 'submitted')
        : undefined;
      return {
        success: confirmation.confirmed,
        submissionId: confirmation.submissionId,
        status,
        message: confirmation.confirmed ? message : (confirmation.failureReason || message),
        executedSteps: taskResult.executedSteps,
        extractedValues: taskResult.extractedValues,
        jumpUrl: input.ticket.jumpUrl,
        ticketIssued: !!input.ticket.ticket,
        ticketMetadata: input.ticket.metadata,
        snapshots: taskResult.snapshots,
        finalSnapshot: taskResult.finalSnapshot,
        recoveryAttempts: taskResult.recoveryAttempts,
        fieldProbeAttempts: taskResult.fieldProbeAttempts,
        session,
      };
    }

    const status = this.resolveStatus(actionDefinition, input.payload.submissionId, taskResult.extractedValues)
      || this.deriveStatus(input.payload.submissionId);
    const message = this.resolveMessage(actionDefinition, taskResult.extractedValues)
      || `${input.flow.processName} status queried through browser runtime`;
    const businessRecordEvidence = this.resolveBusinessRecordEvidence(taskResult.extractedValues);
    return {
      success: true,
      status,
      ...businessRecordEvidence,
      message,
      timeline: [{
        timestamp: new Date().toISOString(),
        status,
        operator: 'browser_rpa_runtime',
        comment: `Browser session ${taskResult.sessionId} executed for ${input.payload.submissionId || 'unknown submission'}`,
      }],
      executedSteps: taskResult.executedSteps,
      extractedValues: taskResult.extractedValues,
      jumpUrl: input.ticket.jumpUrl,
      ticketIssued: !!input.ticket.ticket,
      ticketMetadata: input.ticket.metadata,
      snapshots: taskResult.snapshots,
      finalSnapshot: taskResult.finalSnapshot,
      recoveryAttempts: taskResult.recoveryAttempts,
      fieldProbeAttempts: taskResult.fieldProbeAttempts,
      session,
    };
  }

  private getActionDefinition(flow: PageFlowDefinition, action: 'submit' | 'queryStatus'): PageActionDefinition | undefined {
    if (action === 'submit') {
      return flow.actions?.submit;
    }
    return flow.actions?.queryStatus;
  }

  private resolveSubmissionId(
    actionDefinition: PageActionDefinition | undefined,
    processCode: string,
    payload: Record<string, any>,
    extractedValues: Record<string, any>,
  ) {
    return this.coerceString(
      this.readMappedValue(extractedValues, actionDefinition?.resultMapping?.submissionIdPath)
      ?? this.readFirstDefined(extractedValues, [
        'submissionId',
        'submission_id',
        'billNo',
        'applyNo',
        'apply_no',
      ]),
    ) || this.deriveSubmissionId(processCode, payload);
  }

  private resolveStatus(
    actionDefinition: PageActionDefinition | undefined,
    submissionId: string | undefined,
    extractedValues: Record<string, any>,
  ) {
    return this.coerceString(
      this.readMappedValue(extractedValues, actionDefinition?.resultMapping?.statusPath)
      ?? this.readFirstDefined(extractedValues, [
        'status',
        'statusText',
        'currentStatus',
      ]),
    ) || this.deriveStatus(submissionId);
  }

  private resolveMessage(
    actionDefinition: PageActionDefinition | undefined,
    extractedValues: Record<string, any>,
  ) {
    return this.coerceString(
      this.readMappedValue(extractedValues, actionDefinition?.resultMapping?.messagePath)
      ?? this.readFirstDefined(extractedValues, [
        'message',
        'tip',
        'notice',
      ]),
    );
  }

  private readMappedValue(values: Record<string, any>, path: string | undefined) {
    if (!path) {
      return undefined;
    }

    if (Object.prototype.hasOwnProperty.call(values, path)) {
      return values[path];
    }

    return this.readByPath(values, path);
  }

  private readFirstDefined(values: Record<string, any>, keys: string[]) {
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(values, key) && values[key] !== undefined && values[key] !== null) {
        return values[key];
      }
    }
    return undefined;
  }

  private readByPath(values: Record<string, any>, path: string) {
    return path.split('.').reduce<any>((current, key) => current?.[key], values);
  }

  private resolveBusinessRecordEvidence(extractedValues: Record<string, any> | undefined) {
    if (!extractedValues || typeof extractedValues !== 'object' || Array.isArray(extractedValues)) {
      return {};
    }

    const explicitExists = this.firstBoolean([
      extractedValues.exists,
      extractedValues.found,
      extractedValues.recordExists,
      extractedValues.businessRecordExists,
    ]);
    const readbackEvidence = Array.isArray(extractedValues.readbackEvidence)
      ? extractedValues.readbackEvidence
      : [];
    const recordIds = this.dedupeStrings([
      ...this.asStringArray(extractedValues.businessRecordIds),
      ...readbackEvidence
        .map((item) => this.asRecord(item).recordId)
        .map((value) => this.coerceString(value))
        .filter((value): value is string => Boolean(value)),
    ]);
    const hasPositiveReadback = explicitExists === true || readbackEvidence.length > 0;

    if (!hasPositiveReadback) {
      if (explicitExists === false) {
        return {
          exists: false,
          found: false,
          recordExists: false,
          businessRecordExists: false,
        };
      }
      return {};
    }

    const businessRecordId = this.coerceString(extractedValues.businessRecordId)
      || this.coerceString(extractedValues.submissionId)
      || recordIds[0];

    return {
      exists: true,
      found: true,
      recordExists: true,
      businessRecordExists: true,
      ...(businessRecordId ? {
        businessRecordId,
        submissionId: businessRecordId,
      } : {}),
      ...(recordIds.length > 0 ? { businessRecordIds: recordIds } : {}),
    };
  }

  private firstBoolean(values: unknown[]) {
    for (const value of values) {
      if (value === true || value === false) {
        return value;
      }
    }
    return undefined;
  }

  private asRecord(value: unknown): Record<string, any> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, any>
      : {};
  }

  private asStringArray(value: unknown) {
    if (!Array.isArray(value)) {
      return [];
    }
    return value
      .map((item) => this.coerceString(item))
      .filter((item): item is string => Boolean(item));
  }

  private dedupeStrings(values: string[]) {
    return [...new Set(values.map((value) => this.coerceString(value)).filter((value): value is string => Boolean(value)))];
  }

  private coerceString(value: unknown) {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }
    return typeof value === 'string' ? value : String(value);
  }

  private deriveSubmissionId(processCode: string, payload: Record<string, any>) {
    const idempotencyKey = payload.idempotencyKey || 'browser';
    const suffix = String(idempotencyKey).replace(/[^a-zA-Z0-9]/g, '').slice(-10) || Date.now().toString();
    return `RPA-BROWSER-${processCode.toUpperCase()}-${suffix}`;
  }

  private deriveStatus(submissionId: string | undefined) {
    return 'submitted';
  }
}
