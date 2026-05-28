import type { StatusResult, SubmitResult } from '@uniflow/oa-adapters';
import type { AgentResultPacket, DeliveryPath } from '@uniflow/shared-types';
import type { RuntimeExecutionObserver } from './runtime-execution-observer';

export interface DeliverySubmitRequest {
  templateId?: string;
  connectorId: string;
  processCode: string;
  processName?: string;
  uiHints?: Record<string, any>;
  tenantId?: string;
  userId?: string;
  formData: Record<string, any>;
  attachments?: Array<{
    filename: string;
    content: Buffer;
    mimeType?: string;
    fieldKey?: string | null;
  }>;
  idempotencyKey: string;
  selectedPath?: DeliveryPath | null;
  fallbackPolicy?: DeliveryPath[];
  traceId?: string;
  runtimeObserver?: RuntimeExecutionObserver;
}

export interface DeliveryStatusRequest {
  templateId?: string;
  connectorId: string;
  processCode: string;
  processName?: string;
  uiHints?: Record<string, any>;
  tenantId?: string;
  userId?: string;
  submissionId: string;
  selectedPath?: DeliveryPath | null;
  fallbackPolicy?: DeliveryPath[];
  traceId?: string;
  runtimeObserver?: RuntimeExecutionObserver;
}

export interface DeliveryResolvedContext {
  taskId: string;
  templateId: string;
  processName: string;
  uiHints: Record<string, any>;
}

export interface ResolvedDeliverySubmitRequest
  extends Omit<DeliverySubmitRequest, 'processName' | 'templateId' | 'uiHints'>, DeliveryResolvedContext {}

export interface ResolvedDeliveryStatusRequest
  extends Omit<DeliveryStatusRequest, 'processName' | 'templateId' | 'uiHints'>, DeliveryResolvedContext {}

export interface DeliverySubmitExecutionResult {
  packet: AgentResultPacket;
  submitResult: SubmitResult;
}

export interface DeliveryStatusExecutionResult {
  packet: AgentResultPacket;
  statusResult: StatusResult;
}

export interface DeliveryAgent {
  readonly path: DeliveryPath;
  submit(input: ResolvedDeliverySubmitRequest): Promise<DeliverySubmitExecutionResult>;
  queryStatus(input: ResolvedDeliveryStatusRequest): Promise<DeliveryStatusExecutionResult>;
}
