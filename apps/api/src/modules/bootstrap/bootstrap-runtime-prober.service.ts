import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type {
  DeliveryStatusExecutionResult,
  DeliverySubmitExecutionResult,
} from '../delivery-runtime/delivery-agent.types';
import { DeliveryOrchestratorService } from '../delivery-runtime/delivery-orchestrator.service';
import {
  hasConfirmedStatusQueryBusinessTruth,
  resolveSubmissionQueryId,
} from '../common/submission-status.util';
import type {
  BootstrapRuntimeProbeAttempt,
  BootstrapRuntimeProbeExecutionInput,
  BootstrapRuntimeProbeExecutionResult,
} from './bootstrap-runtime-prober.types';
import { BootstrapRuntimeProbeExecutionError as RuntimeProbeExecutionError } from './bootstrap-runtime-prober.types';

@Injectable()
export class BootstrapRuntimeProberService {
  constructor(
    private readonly deliveryOrchestrator: DeliveryOrchestratorService,
  ) {}

  async probeExecution(
    input: BootstrapRuntimeProbeExecutionInput,
  ): Promise<BootstrapRuntimeProbeExecutionResult> {
    const probeAttempts: BootstrapRuntimeProbeAttempt[] = [];
    const submitStartedAt = new Date().toISOString();
    let execution: DeliverySubmitExecutionResult;
    try {
      execution = await this.deliveryOrchestrator.submit({
        templateId: input.templateId || undefined,
        connectorId: input.connectorId,
        processCode: input.processCode,
        processName: input.processName,
        uiHints: input.uiHints,
        tenantId: input.tenantId,
        userId: input.userId,
        formData: input.formData,
        attachments: input.attachments,
        ...(input.accessMode === 'api'
          ? {
              selectedPath: 'api' as const,
              fallbackPolicy: [],
            }
          : {}),
        idempotencyKey: `bootstrap-runtime-validation:${input.processCode}:${randomUUID()}`,
        runtimeObserver: input.runtimeObserver,
      });
    } catch (error: any) {
      probeAttempts.push({
        phase: 'submit',
        strategy: 'delivery_submit',
        accessPath: input.accessMode === 'api' ? 'api' : 'url',
        mode: 'deterministic',
        startedAt: submitStartedAt,
        finishedAt: new Date().toISOString(),
        success: false,
        confirmed: false,
        error: String(error?.message || error || 'submit_failed'),
      });
      throw new RuntimeProbeExecutionError(
        String(error?.message || error || 'submit_failed'),
        probeAttempts,
      );
    }
    probeAttempts.push({
      phase: 'submit',
      strategy: 'delivery_submit',
      accessPath: input.accessMode === 'api' ? 'api' : 'url',
      mode: 'deterministic',
      startedAt: submitStartedAt,
      finishedAt: new Date().toISOString(),
      success: execution.submitResult.success === true,
      confirmed: execution.submitResult.success === true,
      error: execution.submitResult.success === true
        ? null
        : String(execution.submitResult.errorMessage || '').trim() || null,
      details: {
        packetSuccess: execution.packet?.success === true,
        fallbackHint: execution.packet?.fallbackHint || null,
      },
    });

    let queryResult: DeliveryStatusExecutionResult | null = null;
    let statusAvailable = input.statusAvailable;
    let llmAssistUsed = false;

    if (execution.submitResult.success && input.queryPaths.length > 0) {
      const submissionId = String(resolveSubmissionQueryId(execution.submitResult) || '').trim();
      if (submissionId) {
        const queryStartedAt = new Date().toISOString();
        try {
          queryResult = await this.deliveryOrchestrator.queryStatus({
            templateId: input.templateId || undefined,
            connectorId: input.connectorId,
            processCode: input.processCode,
            processName: input.processName,
            uiHints: input.uiHints,
            tenantId: input.tenantId,
            userId: input.userId,
            submissionId,
            selectedPath: input.queryPaths[0] || null,
            fallbackPolicy: input.queryPaths.slice(1),
            traceId: `bootstrap-runtime-validation-query:${input.processCode}:${randomUUID()}`,
            runtimeObserver: input.runtimeObserver,
          });
          const confirmed = hasConfirmedStatusQueryBusinessTruth(queryResult as any);
          probeAttempts.push({
            phase: 'status_query',
            strategy: 'declared_query_status',
            accessPath: this.resolveQueryAttemptAccessPath(input.queryPaths[0] || null),
            mode: 'deterministic',
            startedAt: queryStartedAt,
            finishedAt: new Date().toISOString(),
            success: queryResult?.packet?.success === true,
            confirmed,
            details: {
              selectedPath: input.queryPaths[0] || null,
              fallbackPolicy: input.queryPaths.slice(1),
              packetSuccess: queryResult?.packet?.success === true,
              status: queryResult?.statusResult?.status || null,
            },
          });
          statusAvailable = true;
        } catch (error: any) {
          probeAttempts.push({
            phase: 'status_query',
            strategy: 'declared_query_status',
            accessPath: this.resolveQueryAttemptAccessPath(input.queryPaths[0] || null),
            mode: 'deterministic',
            startedAt: queryStartedAt,
            finishedAt: new Date().toISOString(),
            success: false,
            confirmed: false,
            error: String(error?.message || error || 'query_status_failed'),
            details: {
              selectedPath: input.queryPaths[0] || null,
              fallbackPolicy: input.queryPaths.slice(1),
            },
          });
          queryResult = null;
        }
      }
    }

    if (
      input.accessMode === 'page_flow'
      && execution.submitResult.success
      && input.attemptDynamicStatusDiscovery
      && !hasConfirmedStatusQueryBusinessTruth(queryResult as any)
    ) {
      const submissionId = String(resolveSubmissionQueryId(execution.submitResult) || '').trim();
      if (submissionId) {
        const outcome = await input.attemptDynamicStatusDiscovery({
          templateId: input.templateId,
          connectorId: input.connectorId,
          processCode: input.processCode,
          processName: input.processName,
          uiHints: input.uiHints,
          tenantId: input.tenantId,
          userId: input.userId,
          submissionId,
          formData: input.formData,
          execution,
          existingQueryResult: queryResult,
          runtimeObserver: input.runtimeObserver,
        });
        if (outcome) {
          probeAttempts.push(...outcome.attempts);
          llmAssistUsed = outcome.usedLlm === true;
          statusAvailable = statusAvailable || Boolean(outcome.queryResult) || outcome.candidateCount > 0;
          if (outcome.queryResult) {
            queryResult = outcome.queryResult;
          }
        }
      }
    }

    return {
      execution,
      queryResult,
      statusAvailable,
      probeAttempts,
      llmAssistUsed,
    };
  }

  private resolveQueryAttemptAccessPath(value: string | null | undefined) {
    const normalized = String(value || '').trim().toLowerCase();
    if (normalized === 'api') {
      return 'api' as const;
    }
    if (normalized === 'url') {
      return 'url' as const;
    }
    if (normalized === 'vision' || normalized === 'browser') {
      return 'browser' as const;
    }
    return 'unknown' as const;
  }
}
