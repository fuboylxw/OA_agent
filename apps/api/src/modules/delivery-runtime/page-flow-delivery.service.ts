import axios, { AxiosInstance } from 'axios';
import { Injectable } from '@nestjs/common';
import { sanitizeStructuredData } from '@uniflow/agent-kernel';
import type { ArtifactReference, DeliveryPath, PageRuntimeDefinition } from '@uniflow/shared-types';
import type { StatusResult, SubmitResult } from '@uniflow/oa-adapters';
import { BrowserPageFlowExecutor } from '../adapter-runtime/browser-page-flow-executor';
import { LocalPageFlowExecutor } from '../adapter-runtime/local-page-flow-executor';
import type { DeliveryStatusExecutionResult, DeliverySubmitExecutionResult } from './delivery-agent.types';
import { isStubDeliveryAllowed } from './delivery-mode.util';
import type { UrlDeliveryExecutionContext } from './delivery-bootstrap.types';
import {
  notifyRuntimeStage,
  throwIfRuntimeAborted,
  type RuntimeExecutionObserver,
} from './runtime-execution-observer';
import { UrlNetworkExecutionError, UrlNetworkSubmitService } from './url-network-submit.service';

interface BasePageFlowExecutionInput {
  path: Extract<DeliveryPath, 'url'>;
  connectorId: string;
  processCode: string;
  processName: string;
  taskId: string;
  traceId?: string;
  runtimeObserver?: RuntimeExecutionObserver;
  context: UrlDeliveryExecutionContext;
}

interface PageFlowSubmitInput extends BasePageFlowExecutionInput {
  formData: Record<string, any>;
  attachments?: Array<{
    filename: string;
    content: Buffer;
    mimeType?: string;
    fieldKey?: string | null;
  }>;
  idempotencyKey: string;
}

interface PageFlowStatusInput extends BasePageFlowExecutionInput {
  submissionId: string;
}

@Injectable()
export class PageFlowDeliveryService {
  private readonly client: AxiosInstance;
  private readonly localExecutor = new LocalPageFlowExecutor();
  private readonly browserExecutor = new BrowserPageFlowExecutor();

  constructor(
    private readonly urlNetworkSubmitService: UrlNetworkSubmitService,
  ) {
    this.client = axios.create({
      timeout: 30000,
      headers: {
        'Content-Type': 'application/json',
      },
    });
  }

  async submit(input: PageFlowSubmitInput): Promise<DeliverySubmitExecutionResult> {
    const result = await this.executeAction('submit', input, {
      flowCode: input.processCode,
      formData: input.formData,
      idempotencyKey: input.idempotencyKey,
      attachments: input.attachments?.map((attachment) => ({
        filename: attachment.filename,
        mimeType: attachment.mimeType,
        fieldKey: attachment.fieldKey,
        content: attachment.content.toString('base64'),
      })),
    }) as {
      submitResult: SubmitResult;
      artifactRefs: ArtifactReference[];
      summary: string;
    };

    return {
      submitResult: result.submitResult,
      packet: {
        taskId: input.taskId,
        agentType: input.path,
        success: result.submitResult.success,
        output: result.submitResult.success
          ? {
              submissionId: result.submitResult.submissionId,
              externalSubmissionId: result.submitResult.submissionId,
              message: result.submitResult.metadata?.message as string | undefined,
            }
          : undefined,
        fallbackHint: result.submitResult.success
          ? undefined
          : {
              shouldFallback: true,
              nextPath: undefined,
              errorType: 'page_flow_submit_failed',
              reason: result.submitResult.errorMessage || 'page flow delivery failed',
            },
        evidence: {
          artifactRefs: result.artifactRefs,
          summary: result.summary,
        },
        statePatch: {
          lastExecutionPath: input.path,
          currentOaSubmissionId: result.submitResult.submissionId || null,
        },
      },
    };
  }

  async queryStatus(input: PageFlowStatusInput): Promise<DeliveryStatusExecutionResult> {
    const result = await this.executeAction('queryStatus', input, {
      submissionId: input.submissionId,
    }) as {
      statusResult: StatusResult;
      artifactRefs: ArtifactReference[];
      summary: string;
    };
    const statusOutput = result.statusResult.status === 'error'
      ? undefined
      : this.buildStatusPacketOutput(result.statusResult);

    return {
      statusResult: result.statusResult,
      packet: {
        taskId: input.taskId,
        agentType: input.path,
        success: result.statusResult.status !== 'error',
        output: statusOutput,
        fallbackHint: result.statusResult.status === 'error'
          ? {
              shouldFallback: true,
              nextPath: undefined,
              errorType: 'page_flow_status_failed',
              reason: String(result.statusResult.statusDetail?.error || 'page flow status failed'),
            }
          : undefined,
        evidence: {
          artifactRefs: result.artifactRefs,
          summary: result.summary,
        },
        statePatch: {
          lastExecutionPath: input.path,
          currentOaSubmissionId: input.submissionId,
        },
      },
    };
  }

  private async executeAction(
    action: 'submit' | 'queryStatus',
    input: BasePageFlowExecutionInput,
    payload: Record<string, any>,
  ): Promise<{
    submitResult?: SubmitResult;
    statusResult?: StatusResult;
    artifactRefs: ArtifactReference[];
    summary: string;
  }> {
    const pageFlow = input.context.pageFlow;
    if (!pageFlow) {
      throw new Error(`No page flow is available for ${input.processCode}`);
    }
    notifyRuntimeStage(input.runtimeObserver, `page_flow_${action}_entered`, {
      processCode: input.processCode,
      path: input.path,
    });
    throwIfRuntimeAborted(input.runtimeObserver);
    const definition = pageFlow.definition;
    const runtime = this.buildRuntime(input.context.runtime);
    const ticket = input.context.ticket;

    if (runtime.executorMode === 'stub' && isStubDeliveryAllowed()) {
      const metadata = sanitizeStructuredData({
        mode: 'stub',
        action,
        flowCode: pageFlow.processCode,
        connectorId: input.connectorId,
        jumpUrl: ticket.jumpUrl,
        ticketIssued: !!ticket.ticket,
        deliveryPath: input.path,
      });
      return action === 'submit'
        ? {
            submitResult: {
              success: true,
              submissionId: `RPA-${Date.now()}`,
              metadata,
            } satisfies SubmitResult,
            artifactRefs: [] as ArtifactReference[],
            summary: `${input.processName} submitted in stub ${input.path} mode`,
          }
        : {
            statusResult: {
              status: 'submitted',
              statusDetail: metadata,
              timeline: [],
            } satisfies StatusResult,
            artifactRefs: [] as ArtifactReference[],
            summary: `${input.processName} status queried in stub ${input.path} mode`,
      };
    }

    const endpoint = action === 'submit' ? runtime.submitEndpoint : runtime.statusEndpoint;
    if (endpoint) {
      try {
        notifyRuntimeStage(input.runtimeObserver, `page_flow_${action}_external_endpoint_started`, {
          endpoint,
        });
        throwIfRuntimeAborted(input.runtimeObserver);
        const response = await this.client.post(
          endpoint,
          {
            connectorId: input.connectorId,
            processCode: pageFlow.processCode,
            action,
            jumpUrl: ticket.jumpUrl,
            ticket: ticket.ticket,
            definition,
            payload,
          },
          {
            timeout: runtime.timeoutMs || 30000,
            headers: {
              ...(runtime.headers || {}),
              ...(ticket.headers || {}),
            },
          },
        );
        const body = (response.data || {}) as Record<string, any>;
        notifyRuntimeStage(input.runtimeObserver, `page_flow_${action}_external_endpoint_completed`, {
          status: response.status,
        });
        const metadata = sanitizeStructuredData({
          ...body,
          flowCode: pageFlow.processCode,
          connectorId: input.connectorId,
          deliveryPath: input.path,
        });
        return action === 'submit'
          ? {
              submitResult: {
                success: body.success !== false,
                submissionId: typeof body.submissionId === 'string' ? body.submissionId : undefined,
                errorMessage: typeof body.errorMessage === 'string' ? body.errorMessage : undefined,
                metadata,
              } satisfies SubmitResult,
              artifactRefs: [] as ArtifactReference[],
              summary: `${input.processName} submitted through ${input.path} endpoint`,
            }
          : {
              statusResult: {
                status: String(body.status || 'submitted'),
                statusDetail: metadata,
                timeline: Array.isArray(body.timeline) ? body.timeline : [],
              } satisfies StatusResult,
              artifactRefs: [] as ArtifactReference[],
              summary: `${input.processName} status queried through ${input.path} endpoint`,
            };
      } catch (error: any) {
        const message = error.message || `${input.path} endpoint execution failed`;
        notifyRuntimeStage(input.runtimeObserver, `page_flow_${action}_external_endpoint_failed`, {
          reason: message,
        });
        return action === 'submit'
          ? {
              submitResult: {
                success: false,
                errorMessage: message,
                metadata: {
                  connectorId: input.connectorId,
                  flowCode: pageFlow.processCode,
                  deliveryPath: input.path,
                  jumpUrl: ticket.jumpUrl,
                  ticketIssued: !!ticket.ticket,
                },
              } satisfies SubmitResult,
              artifactRefs: [] as ArtifactReference[],
              summary: message,
            }
          : {
              statusResult: {
                status: 'error',
                statusDetail: {
                  error: message,
                  connectorId: input.connectorId,
                  flowCode: pageFlow.processCode,
                  deliveryPath: input.path,
                },
                timeline: [],
              } satisfies StatusResult,
              artifactRefs: [] as ArtifactReference[],
              summary: message,
            };
      }
    }

    const internalNetworkDefinition = action === 'submit'
      ? runtime.networkSubmit
      : runtime.networkStatus;
    if (internalNetworkDefinition?.url) {
      try {
        notifyRuntimeStage(input.runtimeObserver, `page_flow_${action}_url_network_started`);
        throwIfRuntimeAborted(input.runtimeObserver);
        return await this.urlNetworkSubmitService.execute({
          action,
          connectorId: input.connectorId,
          processCode: pageFlow.processCode,
          processName: input.processName,
          context: input.context,
          payload,
          runtimeObserver: input.runtimeObserver,
        });
      } catch (error: any) {
        const message = error.message || `${input.path} internal network execution failed`;
        notifyRuntimeStage(input.runtimeObserver, `page_flow_${action}_url_network_failed`, {
          reason: message,
        });
        const diagnostics = error instanceof UrlNetworkExecutionError
          ? error.diagnostics
          : null;
        const artifactRefs = error instanceof UrlNetworkExecutionError
          ? error.artifactRefs as ArtifactReference[]
          : [] as ArtifactReference[];
        return action === 'submit'
          ? {
              submitResult: {
                success: false,
                errorMessage: message,
                metadata: diagnostics || {
                  connectorId: input.connectorId,
                  flowCode: pageFlow.processCode,
                  deliveryPath: input.path,
                  jumpUrl: ticket.jumpUrl,
                  ticketIssued: !!ticket.ticket,
                  mode: 'url-network',
                },
              } satisfies SubmitResult,
              artifactRefs,
              summary: message,
            }
          : {
              statusResult: {
                status: 'error',
                statusDetail: diagnostics
                  ? {
                      ...diagnostics,
                      error: message,
                    }
                  : {
                      error: message,
                      connectorId: input.connectorId,
                      flowCode: pageFlow.processCode,
                      deliveryPath: input.path,
                      mode: 'url-network',
                    },
                timeline: [],
              } satisfies StatusResult,
              artifactRefs,
              summary: message,
            };
      }
    }

    const executorMode = runtime.executorMode === 'browser' ? 'browser' : 'local';
    const executor = executorMode === 'browser'
      ? this.browserExecutor
      : this.localExecutor;
    notifyRuntimeStage(input.runtimeObserver, `page_flow_${action}_${executorMode}_executor_started`, {
      executorMode,
    });
    throwIfRuntimeAborted(input.runtimeObserver);
    const executionResult = await executor.execute({
      action,
      flow: definition,
      runtime,
      payload: {
        ...payload,
        auth: input.context.authConfig,
      },
      ticket,
      runtimeObserver: input.runtimeObserver,
    });
    notifyRuntimeStage(input.runtimeObserver, `page_flow_${action}_${executorMode}_executor_completed`, {
      success: executionResult.success,
      executedStepCount: executionResult.executedSteps?.length || 0,
      snapshotCount: executionResult.snapshots?.length || 0,
    });

    const metadata = {
      ...sanitizeStructuredData({
      ...executionResult,
      mode: executorMode,
      action,
      flowCode: pageFlow.processCode,
      connectorId: input.connectorId,
      deliveryPath: input.path,
      preflight: {
        extractedValues: executionResult.extractedValues || {},
      },
      }),
      ...(executionResult.finalSnapshot
        ? { finalSnapshot: this.cloneRuntimeSnapshot(executionResult.finalSnapshot) }
        : {}),
    };
    const artifactRefs = this.toArtifactRefs(executionResult.snapshots);
    const summary = executionResult.message
      || `${input.processName} ${action === 'submit' ? 'submitted' : 'status queried'} through ${input.path}`;

    return action === 'submit'
      ? {
          submitResult: {
            success: executionResult.success,
            submissionId: executionResult.submissionId,
            errorMessage: executionResult.success ? undefined : executionResult.message,
            metadata,
          } satisfies SubmitResult,
          artifactRefs,
          summary,
        }
      : {
          statusResult: {
            status: executionResult.success ? String(executionResult.status || 'submitted') : 'error',
            ...this.extractBusinessRecordStatusFields(executionResult),
            statusDetail: executionResult.success
              ? {
                  ...metadata,
                  ...this.extractBusinessRecordStatusFields(executionResult),
                }
              : {
                  error: executionResult.message,
                  ...metadata,
                },
            timeline: executionResult.timeline || [],
          } satisfies StatusResult,
          artifactRefs,
          summary,
        };
  }

  private buildRuntime(runtime: PageRuntimeDefinition | undefined) {
    return runtime || {};
  }

  private extractBusinessRecordStatusFields(executionResult: {
    exists?: boolean | null;
    found?: boolean | null;
    recordExists?: boolean | null;
    businessRecordExists?: boolean | null;
    businessRecordId?: string | null;
    submissionId?: string | null;
    businessRecordIds?: string[];
  }) {
    const businessRecordIds = this.dedupeStrings(this.asStringArray(executionResult.businessRecordIds));
    const businessRecordId = this.normalizeString(executionResult.businessRecordId)
      || this.normalizeString(executionResult.submissionId)
      || businessRecordIds[0];
    const explicitExists = this.firstBoolean([
      executionResult.exists,
      executionResult.found,
      executionResult.recordExists,
      executionResult.businessRecordExists,
    ]);

    if (explicitExists !== true && businessRecordIds.length === 0 && !businessRecordId) {
      return explicitExists === false
        ? {
            exists: false,
            found: false,
            recordExists: false,
            businessRecordExists: false,
          }
        : {};
    }

    return {
      exists: true,
      found: true,
      recordExists: true,
      businessRecordExists: true,
      ...(businessRecordId ? {
        businessRecordId,
        submissionId: businessRecordId,
      } : {}),
      ...(businessRecordIds.length > 0 ? { businessRecordIds } : {}),
    };
  }

  private buildStatusPacketOutput(statusResult: StatusResult): NonNullable<DeliveryStatusExecutionResult['packet']['output']> {
    const statusDetail = this.asRecord(statusResult.statusDetail);
    const businessRecordIds = this.dedupeStrings([
      ...this.asStringArray((statusResult as Record<string, any>).businessRecordIds),
      ...this.asStringArray(statusDetail.businessRecordIds),
    ]);
    const businessRecordId = this.normalizeString((statusResult as Record<string, any>).businessRecordId)
      || this.normalizeString((statusResult as Record<string, any>).submissionId)
      || this.normalizeString(statusDetail.businessRecordId)
      || this.normalizeString(statusDetail.submissionId)
      || this.normalizeString(statusDetail.applicationId)
      || this.normalizeString(statusDetail.businessId)
      || this.normalizeString(statusDetail.workId)
      || this.normalizeString(statusDetail.instanceId)
      || this.normalizeString(statusDetail.processInstanceId)
      || businessRecordIds[0];
    const explicitExists = this.firstBoolean([
      (statusResult as Record<string, any>).exists,
      (statusResult as Record<string, any>).found,
      (statusResult as Record<string, any>).recordExists,
      (statusResult as Record<string, any>).businessRecordExists,
      statusDetail.exists,
      statusDetail.found,
      statusDetail.recordExists,
      statusDetail.businessRecordExists,
    ]);
    const businessRecordExists = explicitExists === true
      || Boolean(businessRecordId)
      || businessRecordIds.length > 0;

    return {
      status: statusResult.status,
      message: this.normalizeString(statusDetail.message) || undefined,
      ...(businessRecordExists ? {
        exists: true,
        found: true,
        recordExists: true,
        businessRecordExists: true,
      } : {}),
      ...(businessRecordId ? {
        submissionId: businessRecordId,
        businessRecordId,
      } : {}),
      ...(businessRecordIds.length > 0 ? {
        businessRecordIds,
      } : {}),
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
      .map((item) => this.normalizeString(item))
      .filter((item): item is string => Boolean(item));
  }

  private dedupeStrings(values: string[]) {
    return [...new Set(values.map((value) => this.normalizeString(value)).filter((value): value is string => Boolean(value)))];
  }

  private normalizeString(value: unknown) {
    if (value === null || value === undefined) {
      return undefined;
    }
    const normalized = String(value).trim();
    return normalized || undefined;
  }

  private cloneRuntimeSnapshot<T>(snapshot: T): T | undefined {
    if (!snapshot || typeof snapshot !== 'object') {
      return undefined;
    }
    return JSON.parse(JSON.stringify(snapshot));
  }

  private toArtifactRefs(snapshots: Array<{ snapshotId: string; title?: string; url?: string }> | undefined) {
    return (snapshots || []).map<ArtifactReference>((snapshot) => ({
      id: snapshot.snapshotId,
      kind: 'page_snapshot',
      summary: `${snapshot.title || 'Snapshot'} @ ${snapshot.url || 'unknown'}`,
    }));
  }
}
