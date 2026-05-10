import { Injectable } from '@nestjs/common';
import { LLMClientFactory, type BaseLLMClient, type LLMMessage } from '@uniflow/agent-kernel';
import { randomUUID } from 'crypto';
import {
  buildRuntimeFieldContractsFromPreflight,
  extractPreflightValuesFromExecutionPayload,
  hasPageFlowNetworkRequest,
  isRuntimeVerifiedPageField,
  isDirectLinkPageFlowDefinition,
  resolveProcessRuntimeManifest,
  shouldExposePageFieldToApplicant,
  type RuntimeFieldContract,
} from '@uniflow/shared-types';
import type {
  DeliveryStatusExecutionResult,
  DeliverySubmitExecutionResult,
} from '../delivery-runtime/delivery-agent.types';
import { AdapterRuntimeService } from '../adapter-runtime/adapter-runtime.service';
import { PrismaService } from '../common/prisma.service';
import { inferSubmissionCompletionKind } from '../common/submission-status.util';
import { DeliveryOrchestratorService } from '../delivery-runtime/delivery-orchestrator.service';

export type BootstrapRuntimeProbeStatus = 'passed' | 'blocked' | 'failed';
export type BootstrapRuntimeProbeOverall = 'passed' | 'partial' | 'failed';
export type BootstrapRuntimeProbeAccessMode = 'api' | 'url' | 'rpa' | 'page_flow';

export type BootstrapRuntimeProbeEndpointCheck = {
  endpointName: string;
  category: string;
  method: string;
  path: string;
  status: 'passed' | 'failed' | 'skipped';
  checkedWith: 'system_submit_probe' | 'system_preflight';
  reachable: boolean;
  usable: boolean;
  failureType?: string;
  reason?: string | null;
};

export type BootstrapRuntimeProbeResult = {
  status: BootstrapRuntimeProbeStatus;
  overall: BootstrapRuntimeProbeOverall;
  reason: string;
  checkedMode: 'system_preflight' | 'system_submit_probe';
  checkedAt: string;
  failureType?: string;
  repairable?: boolean;
  execution?: DeliverySubmitExecutionResult;
  queryResult?: DeliveryStatusExecutionResult | null;
  runtimeFieldContracts?: RuntimeFieldContract[];
  declaredFieldCoverage?: Array<{
    fieldKey: string;
    label?: string | null;
    required: boolean;
    role?: string | null;
    controlType?: string | null;
    generated: boolean;
    filled: boolean;
    evidence?: Array<string>;
  }>;
  businessRecordEvidence?: {
    hasBusinessRecord: boolean;
    recordIds: string[];
    queryConfirmed: boolean;
    completionKind: 'draft' | 'submitted' | 'unknown';
  };
  endpointChecks: BootstrapRuntimeProbeEndpointCheck[];
};

type BusinessRecordEvidence = NonNullable<BootstrapRuntimeProbeResult['businessRecordEvidence']>;

type BootstrapResolvedValidationAuth =
  | {
      ok: true;
      authConfig: Record<string, any> | null;
    }
  | {
      ok: false;
      result: BootstrapRuntimeProbeResult;
    };

@Injectable()
export class BootstrapRuntimeProbeValidationService {
  private llmClient: BaseLLMClient | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly adapterRuntimeService: AdapterRuntimeService,
    private readonly deliveryOrchestrator: DeliveryOrchestratorService,
  ) {}

  async validateRuntime(input: {
    tenantId: string;
    templateId?: string | null;
    connectorId?: string | null;
    connectorSeed?: {
      name?: string | null;
      identityScope?: string | null;
      baseUrl: string;
      authType?: string | null;
      authConfig?: Record<string, any> | null;
      oaType?: string | null;
    } | null;
    processCode: string;
    processName: string;
    uiHints: Record<string, any>;
    userId?: string;
    accessMode?: BootstrapRuntimeProbeAccessMode | null;
  }): Promise<BootstrapRuntimeProbeResult> {
    const checkedAt = new Date().toISOString();
    const definition = this.resolveDefinition(input.uiHints);
    if (!definition) {
      return {
        status: 'failed',
        overall: 'failed',
        reason: '系统自动校验失败：未加载到可执行的流程定义',
        checkedMode: 'system_preflight',
        checkedAt,
        failureType: 'missing_submit',
        repairable: false,
        endpointChecks: [],
      };
    }

    const accessMode = this.resolveProbeAccessMode(input.accessMode, input.uiHints, definition);
    const submitAvailable = accessMode === 'api'
      ? this.hasApiSubmitCapability(input.uiHints, definition)
      : this.hasPageFlowSubmitCapability(definition);
    const statusAvailable = accessMode === 'api'
      ? this.hasApiStatusCapability(input.uiHints, definition)
      : this.hasPageFlowStatusCapability(definition);
    const endpointChecks = this.buildBaseEndpointChecks({
      processCode: input.processCode,
      processName: input.processName,
      accessMode,
      submitAvailable,
      statusAvailable,
      uiHints: input.uiHints,
      definition,
    });

    if (!submitAvailable) {
      return {
        status: 'failed',
        overall: 'failed',
        reason: '系统自动校验失败：当前流程未定义可执行的提交链路',
        checkedMode: 'system_preflight',
        checkedAt,
        failureType: 'missing_submit',
        repairable: false,
        endpointChecks: endpointChecks.map((item) => ({
          ...item,
          status: item.category === 'submit' ? 'failed' : 'skipped',
          reachable: false,
          usable: false,
          failureType: item.category === 'submit' ? 'missing_submit' : 'missing_submit',
          reason: item.category === 'submit' ? '未检测到可执行提交链路' : '提交链路未就绪，未执行状态查询',
        })),
      };
    }

    try {
      const connector = await this.resolveValidationConnector(input);
      try {
        const resolvedAuth = await this.resolveValidationAuth({
          checkedAt,
          connector,
          tenantId: input.tenantId,
          userId: input.userId,
          processCode: input.processCode,
          processName: input.processName,
          accessMode,
          endpointChecks,
          definition,
        });
        if (!resolvedAuth.ok) {
          return (resolvedAuth as Extract<BootstrapResolvedValidationAuth, { ok: false }>).result;
        }

        const authReadiness = this.evaluateAuthReadiness(resolvedAuth.authConfig, definition);
        if (!authReadiness.ready) {
          return {
            status: 'blocked',
            overall: 'partial',
            reason: authReadiness.reason,
            checkedMode: 'system_preflight',
            checkedAt,
            failureType: 'auth_failed',
            repairable: false,
            endpointChecks: endpointChecks.map((item) => ({
              ...item,
              status: 'skipped',
              reachable: false,
              usable: false,
              failureType: 'auth_failed',
              reason: authReadiness.reason,
            })),
          };
        }

        const safeCompletionKind = this.inferSafeCompletionKind(definition);
        if (safeCompletionKind !== 'draft') {
          return {
            status: 'blocked',
            overall: 'partial',
            reason: '系统已完成接入校验，但当前流程未明确标记为草稿/保存待发安全终态，未自动发起真实提交验证。',
            checkedMode: 'system_preflight',
            checkedAt,
            failureType: 'purpose_mismatch',
            repairable: false,
            endpointChecks: endpointChecks.map((item) => ({
              ...item,
              status: 'skipped',
              reachable: item.category === 'submit',
              usable: false,
              failureType: 'purpose_mismatch',
              reason: '当前流程未明确标记为草稿/保存待发安全终态',
            })),
          };
        }

        const preparedPayload = await this.augmentAutoValidationFormDataWithLlm(
          definition,
          this.resolveAutoValidationFormData(definition),
        );
        if (preparedPayload.missingRequiredFields.length > 0) {
          return {
            status: 'blocked',
            overall: 'partial',
            reason: `系统已完成接入校验，但存在无法生成初始化试跑值的声明字段：${preparedPayload.missingRequiredFields.join('、')}`,
            checkedMode: 'system_preflight',
            checkedAt,
            failureType: 'param_error',
            repairable: true,
            declaredFieldCoverage: preparedPayload.declaredFieldCoverage,
            endpointChecks: endpointChecks.map((item) => ({
              ...item,
              status: 'skipped',
              reachable: item.category === 'submit',
              usable: false,
              failureType: 'param_error',
              reason: '声明字段缺少初始化试跑值',
            })),
          };
        }

        if (accessMode === 'api') {
          return await this.validateApiRuntime({
            input,
            checkedAt,
            connector,
            definition,
            endpointChecks,
            statusAvailable,
            formData: preparedPayload.formData,
            attachments: preparedPayload.attachments,
            declaredFieldCoverage: preparedPayload.declaredFieldCoverage,
            safeCompletionKind,
          });
        }

        return await this.validatePageFlowRuntime({
          input,
          checkedAt,
          connector,
          definition,
          endpointChecks,
          statusAvailable,
          formData: preparedPayload.formData,
          attachments: preparedPayload.attachments,
          declaredFieldCoverage: preparedPayload.declaredFieldCoverage,
          safeCompletionKind,
        });
      } finally {
        if (connector.temporary) {
          await this.prisma.connector.delete({
            where: { id: connector.id },
          }).catch(() => undefined);
        }
      }
    } catch (error: any) {
      return this.buildUnexpectedProbeFailureResult({
        checkedAt,
        processCode: input.processCode,
        processName: input.processName,
        accessMode,
        definition,
        reason: error?.message || 'unknown error',
        failureType: this.mapUnexpectedProbeFailureType(error),
      });
    }
  }

  private async validateApiRuntime(input: {
    input: {
      tenantId: string;
      templateId?: string | null;
      processCode: string;
      processName: string;
      uiHints: Record<string, any>;
      userId?: string;
    };
    checkedAt: string;
    connector: {
      id: string;
    };
    definition: Record<string, any>;
    endpointChecks: BootstrapRuntimeProbeEndpointCheck[];
    statusAvailable: boolean;
    formData: Record<string, any>;
    attachments: Array<{
      filename: string;
      content: Buffer;
      mimeType?: string;
      fieldKey?: string | null;
    }>;
    declaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']>;
    safeCompletionKind: 'draft' | 'submitted';
  }): Promise<BootstrapRuntimeProbeResult> {
    const requestedFlow = [{
      flowCode: input.input.processCode,
      flowName: input.input.processName,
    }];
    const adapter = await this.adapterRuntimeService.createApiAdapterForConnector(
      input.connector.id,
      requestedFlow,
      {
        tenantId: input.input.tenantId,
        userId: input.input.userId,
      },
      input.input.templateId || undefined,
    );

    if (!adapter) {
      return {
        status: 'failed',
        overall: 'failed',
        reason: '系统自动校验失败：未找到可用的 API 适配器',
        checkedMode: 'system_preflight',
        checkedAt: input.checkedAt,
        failureType: 'missing_submit',
        repairable: true,
        endpointChecks: input.endpointChecks.map((item) => ({
          ...item,
          status: item.category === 'submit' ? 'failed' : 'skipped',
          reachable: false,
          usable: false,
          failureType: 'missing_submit',
          reason: item.category === 'submit' ? '未找到可用的 API 适配器' : '提交链路未就绪，未执行状态查询',
        })),
      };
    }

    try {
      const health = await adapter.healthCheck();
      if (!health.healthy) {
        return {
          status: 'failed',
          overall: 'failed',
          reason: `系统自动校验失败：${health.message || '接口健康检查未通过'}`,
          checkedMode: 'system_preflight',
          checkedAt: input.checkedAt,
          failureType: 'network_unreachable',
          repairable: false,
          endpointChecks: input.endpointChecks.map((item) => ({
            ...item,
            status: item.category === 'submit' ? 'failed' : 'skipped',
            reachable: false,
            usable: false,
            failureType: 'network_unreachable',
            reason: health.message || '接口健康检查未通过',
          })),
        };
      }

      const execution = await this.deliveryOrchestrator.submit({
        templateId: input.input.templateId || undefined,
        connectorId: input.connector.id,
        processCode: input.input.processCode,
        processName: input.input.processName,
        uiHints: input.input.uiHints,
        tenantId: input.input.tenantId,
        userId: input.input.userId,
        formData: input.formData,
        attachments: input.attachments,
        selectedPath: 'api',
        fallbackPolicy: [],
        idempotencyKey: `bootstrap-runtime-validation:${input.input.processCode}:${randomUUID()}`,
      });

      let queryResult: DeliveryStatusExecutionResult | null = null;
      const queryPaths = this.getProcessRuntimeQueryPaths(input.input.uiHints, input.definition);
      if (execution.submitResult.success && queryPaths.length > 0) {
        const submissionId = String(execution.submitResult.submissionId || '').trim();
        if (submissionId) {
          try {
            queryResult = await this.deliveryOrchestrator.queryStatus({
              templateId: input.input.templateId || undefined,
              connectorId: input.connector.id,
              processCode: input.input.processCode,
              processName: input.input.processName,
              uiHints: input.input.uiHints,
              tenantId: input.input.tenantId,
              userId: input.input.userId,
              submissionId,
              selectedPath: queryPaths[0] || null,
              fallbackPolicy: queryPaths.slice(1),
              traceId: `bootstrap-runtime-validation-query:${input.input.processCode}:${randomUUID()}`,
            });
          } catch {
            queryResult = null;
          }
        }
      }

      return this.buildExecutionResult({
        checkedAt: input.checkedAt,
        endpointChecks: input.endpointChecks,
        execution,
        queryResult,
        statusAvailable: input.statusAvailable,
        safeCompletionKind: input.safeCompletionKind,
        declaredFieldCoverage: input.declaredFieldCoverage,
      });
    } finally {
      await this.adapterRuntimeService.destroyAdapter(adapter).catch(() => undefined);
    }
  }

  private async validatePageFlowRuntime(input: {
    input: {
      tenantId: string;
      templateId?: string | null;
      processCode: string;
      processName: string;
      uiHints: Record<string, any>;
      userId?: string;
    };
    checkedAt: string;
    connector: {
      id: string;
    };
    definition: Record<string, any>;
    endpointChecks: BootstrapRuntimeProbeEndpointCheck[];
    statusAvailable: boolean;
    formData: Record<string, any>;
    attachments: Array<{
      filename: string;
      content: Buffer;
      mimeType?: string;
      fieldKey?: string | null;
    }>;
    declaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']>;
    safeCompletionKind: 'draft' | 'submitted';
  }): Promise<BootstrapRuntimeProbeResult> {
    const execution = await this.deliveryOrchestrator.submit({
      templateId: input.input.templateId || undefined,
      connectorId: input.connector.id,
      processCode: input.input.processCode,
      processName: input.input.processName,
      uiHints: input.input.uiHints,
      tenantId: input.input.tenantId,
      userId: input.input.userId,
      formData: input.formData,
      attachments: input.attachments,
      idempotencyKey: `bootstrap-runtime-validation:${input.input.processCode}:${randomUUID()}`,
    });

    let queryResult: DeliveryStatusExecutionResult | null = null;
    const queryPaths = this.getProcessRuntimeQueryPaths(input.input.uiHints, input.definition);
    if (execution.submitResult.success && queryPaths.length > 0) {
      const submissionId = String(execution.submitResult.submissionId || '').trim();
      if (submissionId) {
        try {
          queryResult = await this.deliveryOrchestrator.queryStatus({
            templateId: input.input.templateId || undefined,
            connectorId: input.connector.id,
            processCode: input.input.processCode,
            processName: input.input.processName,
            uiHints: input.input.uiHints,
            tenantId: input.input.tenantId,
            userId: input.input.userId,
            submissionId,
            selectedPath: queryPaths[0] || null,
            fallbackPolicy: queryPaths.slice(1),
            traceId: `bootstrap-runtime-validation-query:${input.input.processCode}:${randomUUID()}`,
          });
        } catch {
          queryResult = null;
        }
      }
    }

    return this.buildExecutionResult({
      checkedAt: input.checkedAt,
      endpointChecks: input.endpointChecks,
      execution,
      queryResult,
      statusAvailable: input.statusAvailable,
      safeCompletionKind: input.safeCompletionKind,
      declaredFieldCoverage: input.declaredFieldCoverage,
    });
  }

  private buildExecutionResult(input: {
    checkedAt: string;
    endpointChecks: BootstrapRuntimeProbeEndpointCheck[];
    execution: DeliverySubmitExecutionResult;
    queryResult: DeliveryStatusExecutionResult | null;
    statusAvailable: boolean;
    safeCompletionKind: 'draft' | 'submitted';
    declaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']>;
  }): BootstrapRuntimeProbeResult {
    const completionKind = inferSubmissionCompletionKind(input.execution.submitResult) || input.safeCompletionKind;
    const extractedValues = extractPreflightValuesFromExecutionPayload(input.execution.submitResult)
      || extractPreflightValuesFromExecutionPayload(input.execution.packet);
    const runtimeFieldContracts = extractedValues
      ? buildRuntimeFieldContractsFromPreflight(extractedValues)
      : [];
    const declaredFieldCoverage = this.mergeDeclaredFieldCoverageWithRuntimeEvidence(
      input.declaredFieldCoverage,
      extractedValues,
      runtimeFieldContracts,
    );
    const businessRecordEvidence = this.collectBusinessRecordEvidence(
      input.execution.submitResult,
      input.queryResult,
      extractedValues,
      completionKind,
    );
    const hasBusinessRecord = businessRecordEvidence.hasBusinessRecord;
    const hasFieldCoverageGap = declaredFieldCoverage.some((item) => item.filled !== true);
    const probePassed = input.execution.submitResult.success && hasBusinessRecord && !hasFieldCoverageGap;
    const missingBusinessTruth = input.execution.submitResult.success && !hasBusinessRecord;
    const successReason = completionKind === 'draft'
      ? `系统已自动实测通过，并成功到达保存待发/草稿态${businessRecordEvidence.recordIds.length > 0 ? `（业务编号：${businessRecordEvidence.recordIds[0]}）` : ''}。`
      : `系统已自动实测通过，并成功完成提交流程${businessRecordEvidence.recordIds.length > 0 ? `（业务编号：${businessRecordEvidence.recordIds[0]}）` : ''}。`;
    const partialReason = missingBusinessTruth
      ? '系统已自动试跑，但未捕获到可验证的业务系统记录，不能判定为真实保存成功。'
      : '系统已自动试跑，但仍有声明字段未被真实覆盖。';

    return {
      status: probePassed ? 'passed' : input.execution.submitResult.success ? 'blocked' : 'failed',
      overall: probePassed ? 'passed' : input.execution.submitResult.success ? 'partial' : 'failed',
      reason: input.execution.submitResult.success
        ? (probePassed ? successReason : partialReason)
        : `系统自动试跑失败：${input.execution.submitResult.errorMessage || '提交未成功'}`,
      checkedMode: 'system_submit_probe',
      checkedAt: input.checkedAt,
      failureType: input.execution.submitResult.success
        ? (probePassed ? undefined : missingBusinessTruth ? 'truth_missing' : 'param_error')
        : (this.resolveExecutionFailureType(input.execution) || 'unknown'),
      repairable: input.execution.submitResult.success
        ? false
        : this.resolveExecutionRepairable(input.execution),
      execution: input.execution,
      queryResult: input.queryResult,
      runtimeFieldContracts,
      declaredFieldCoverage,
      businessRecordEvidence,
      endpointChecks: input.endpointChecks.map((item) => {
        if (item.category === 'submit') {
          const submitFailureType = input.execution.submitResult.success
            ? (probePassed ? undefined : missingBusinessTruth ? 'truth_missing' : 'param_error')
            : (this.resolveExecutionFailureType(input.execution) || 'unknown');
          return {
            ...item,
            status: probePassed ? 'passed' : 'failed',
            reachable: true,
            usable: probePassed,
            failureType: submitFailureType,
            reason: input.execution.submitResult.success
              ? (probePassed ? successReason : partialReason)
              : (input.execution.submitResult.errorMessage || '提交未成功'),
          };
        }
        if (!input.statusAvailable) {
          return {
            ...item,
            status: 'skipped',
            reachable: false,
            usable: false,
            reason: '当前流程未定义状态查询链路',
          };
        }
        if (!input.execution.submitResult.success) {
          return {
            ...item,
            status: 'skipped',
            reachable: false,
            usable: false,
            reason: '提交未成功，未执行状态查询',
          };
        }
        return {
          ...item,
          status: input.queryResult?.packet.success && hasBusinessRecord ? 'passed' : 'skipped',
          reachable: true,
          usable: Boolean(input.queryResult?.packet.success && hasBusinessRecord),
          reason: input.queryResult?.packet.success
            ? (hasBusinessRecord ? '状态查询已执行并确认业务记录存在' : '状态查询已执行，但未确认业务记录存在')
            : '未获取到状态查询结果',
        };
      }),
    };
  }

  private resolveExecutionFailureType(
    execution: DeliverySubmitExecutionResult,
  ): string | undefined {
    const fallbackErrorType = String(execution.packet?.fallbackHint?.errorType || '').trim();
    const classifiedRuntimeError = this.classifyRuntimeProbeFailureMessage([
      execution.submitResult.errorMessage,
      execution.packet?.fallbackHint?.reason,
      execution.packet?.evidence?.summary,
    ].filter(Boolean).join(' '));
    if (classifiedRuntimeError) {
      return classifiedRuntimeError;
    }
    switch (fallbackErrorType) {
      case 'api_not_configured':
      case 'url_not_configured':
      case 'vision_not_configured':
        return 'missing_submit';
      case 'delivery_failed':
      case 'api_submit_failed':
      case 'page_flow_submit_failed':
      case 'vision_submit_failed':
        return 'unknown';
      default:
        return undefined;
    }
  }

  private resolveExecutionRepairable(
    execution: DeliverySubmitExecutionResult,
  ): boolean {
    const failureType = this.resolveExecutionFailureType(execution);
    return failureType === 'missing_submit'
      || failureType === 'param_error'
      || failureType === 'locator_missing'
      || failureType === 'probe_timeout';
  }

  private resolveProbeAccessMode(
    accessMode: BootstrapRuntimeProbeAccessMode | null | undefined,
    uiHints: Record<string, any>,
    definition: Record<string, any>,
  ) {
    const normalized = String(accessMode || '').trim().toLowerCase();
    if (normalized === 'api') {
      return 'api' as const;
    }
    if (normalized === 'url' || normalized === 'rpa' || normalized === 'page_flow') {
      return 'page_flow' as const;
    }

    const runtimeManifest = resolveProcessRuntimeManifest(uiHints).manifest;
    if (Array.isArray(runtimeManifest?.capabilities?.submit) && runtimeManifest.capabilities.submit.includes('api')) {
      return 'api' as const;
    }

    const manualApiTools = Array.isArray(definition?.metadata?.manualApi?.tools)
      ? definition.metadata.manualApi.tools as Array<Record<string, any>>
      : [];
    if (manualApiTools.some((tool) => String(tool?.category || '').trim().toLowerCase() === 'submit')) {
      return 'api' as const;
    }

    return 'page_flow' as const;
  }

  private resolveDefinition(uiHints: Record<string, any>) {
    const runtimeManifest = resolveProcessRuntimeManifest(uiHints).manifest;
    const definition = runtimeManifest?.definition
      || (uiHints.pageFlowDefinition && typeof uiHints.pageFlowDefinition === 'object' && !Array.isArray(uiHints.pageFlowDefinition)
        ? uiHints.pageFlowDefinition
        : null);
    return definition && typeof definition === 'object' && !Array.isArray(definition)
      ? definition as Record<string, any>
      : null;
  }

  private async resolveValidationConnector(input: {
    tenantId: string;
    connectorId?: string | null;
    connectorSeed?: {
      name?: string | null;
      identityScope?: string | null;
      baseUrl: string;
      authType?: string | null;
      authConfig?: Record<string, any> | null;
      oaType?: string | null;
    } | null;
  }) {
    const connectorId = String(input.connectorId || '').trim();
    if (connectorId) {
      const connector = await this.prisma.connector.findUnique({
        where: { id: connectorId },
        select: {
          id: true,
          authType: true,
          authConfig: true,
          secretRef: {
            select: {
              secretProvider: true,
              secretPath: true,
              secretVersion: true,
            },
          },
        },
      });
      if (!connector) {
        throw new Error(`Connector ${connectorId} not found for runtime validation`);
      }
      return {
        id: connector.id,
        authType: connector.authType,
        authConfig: (connector.authConfig as Record<string, any> | null) || {},
        secretRef: connector.secretRef || null,
        temporary: false,
      };
    }

    const connectorSeed = input.connectorSeed;
    if (!connectorSeed?.baseUrl) {
      throw new Error('Missing connector seed for runtime validation');
    }

    const created = await this.prisma.connector.create({
      data: {
        tenantId: input.tenantId,
        name: String(connectorSeed.name || `bootstrap_probe_${randomUUID().slice(0, 8)}`),
        identityScope: String(connectorSeed.identityScope || 'both'),
        oaType: String(connectorSeed.oaType || 'form-page'),
        baseUrl: String(connectorSeed.baseUrl).trim(),
        authType: String(connectorSeed.authType || 'cookie'),
        authConfig: ((connectorSeed.authConfig as Record<string, any> | null) || {}) as any,
        oclLevel: 'OCL0',
        status: 'inactive',
      },
      select: {
        id: true,
        authType: true,
        authConfig: true,
      },
    });

    return {
      id: created.id,
      authType: created.authType,
      authConfig: (created.authConfig as Record<string, any> | null) || {},
      secretRef: null,
      temporary: true,
    };
  }

  private evaluateAuthReadiness(
    authConfig: Record<string, any> | null | undefined,
    definition: Record<string, any>,
  ) {
    const config = authConfig && typeof authConfig === 'object' && !Array.isArray(authConfig)
      ? authConfig
      : {};
    const platformConfig = config.platformConfig && typeof config.platformConfig === 'object' && !Array.isArray(config.platformConfig)
      ? config.platformConfig as Record<string, any>
      : {};
    const storageState = platformConfig.storageState && typeof platformConfig.storageState === 'object' && !Array.isArray(platformConfig.storageState)
      ? platformConfig.storageState as Record<string, any>
      : {};
    const authType = String(config.authType || '').trim().toLowerCase();

    if (authType === 'none') {
      return { ready: true as const };
    }

    const hasCookie = Boolean(
      (typeof config.cookie === 'string' && config.cookie.trim())
      || (typeof config.sessionCookie === 'string' && config.sessionCookie.trim())
      || Array.isArray(storageState.cookies)
      || Array.isArray(platformConfig.cookies),
    );
    const hasToken = Boolean(
      config.token
      || config.accessToken
      || config.authorization
      || config.apikey,
    );
    const hasBasic = Boolean(config.username && config.password);
    const hasLoginSeed = Boolean(
      hasCookie
      || hasToken
      || hasBasic
      || platformConfig.oaBackendLogin
      || platformConfig.backendLogin
      || platformConfig.whiteListLogin
      || platformConfig.whitelistLogin,
    );

    if (!hasLoginSeed) {
      return {
        ready: false as const,
        reason: '系统已完成流程解析，但当前连接器缺少可复用登录态或后端登录配置，无法自动实测。请先完成该业务系统的认证绑定或配置可复用登录能力后再试。',
      };
    }

    const runtime = definition.runtime && typeof definition.runtime === 'object' && !Array.isArray(definition.runtime)
      ? definition.runtime as Record<string, any>
      : {};
    const needsPortalSession = Boolean(
      isDirectLinkPageFlowDefinition(definition)
      && (
        hasPageFlowNetworkRequest(runtime.networkSubmit)
        || hasPageFlowNetworkRequest(runtime.networkStatus)
        || runtime.preflight
      ),
    );

    if (needsPortalSession && !hasLoginSeed) {
      return {
        ready: false as const,
        reason: '当前 URL 页面流程需要登录态桥接，但连接器尚未配置可用会话信息。',
      };
    }

    return { ready: true as const };
  }

  private async resolveValidationAuth(input: {
    checkedAt: string;
    connector: {
      id: string;
      authType?: string | null;
      authConfig?: Record<string, any> | null;
      secretRef?: {
        secretProvider: string;
        secretPath: string;
        secretVersion?: string;
      } | null;
    };
    tenantId: string;
    userId?: string;
    processCode: string;
    processName: string;
    accessMode: 'api' | 'page_flow';
    endpointChecks: BootstrapRuntimeProbeEndpointCheck[];
    definition: Record<string, any>;
  }): Promise<BootstrapResolvedValidationAuth> {
    try {
      const resolvedAuthConfig = await this.adapterRuntimeService.resolveAuthConfigForExecution({
        id: input.connector.id,
        authType: input.connector.authType,
        authConfig: input.connector.authConfig,
        secretRef: input.connector.secretRef || null,
      }, {
        tenantId: input.tenantId,
        userId: input.userId,
      });

      return {
        ok: true,
        authConfig: resolvedAuthConfig,
      };
    } catch (error: any) {
      const reason = String(error?.message || '').trim() || '认证配置解析失败';
      return {
        ok: false,
        result: {
          status: 'failed',
          overall: 'failed',
          reason: `系统自动校验失败：认证绑定可见，但运行时认证解析未通过：${reason}`,
          checkedMode: 'system_preflight',
          checkedAt: input.checkedAt,
          failureType: 'auth_failed',
          repairable: false,
          endpointChecks: input.endpointChecks.map((item) => ({
            ...item,
            status: 'failed',
            reachable: false,
            usable: false,
            failureType: 'auth_failed',
            reason,
          })),
        },
      };
    }
  }

  private inferSafeCompletionKind(definition: Record<string, any>) {
    const metadata = definition?.metadata && typeof definition.metadata === 'object'
      ? definition.metadata as Record<string, any>
      : {};
    const runtime = definition?.runtime && typeof definition.runtime === 'object'
      ? definition.runtime as Record<string, any>
      : {};
    const networkSubmit = runtime.networkSubmit && typeof runtime.networkSubmit === 'object'
      ? runtime.networkSubmit as Record<string, any>
      : {};
    const explicitKind = String(networkSubmit.completionKind || '').trim().toLowerCase();
    if (explicitKind === 'draft' || explicitKind === 'submitted') {
      return explicitKind as 'draft' | 'submitted';
    }

    const clickLabels = Array.isArray(definition?.actions?.submit?.steps)
      ? (definition.actions.submit.steps as Array<Record<string, any>>)
        .filter((step) => String(step?.type || '').trim().toLowerCase() === 'click')
        .map((step) => String(step?.target?.label || step?.target?.value || step?.value || '').trim())
        .filter(Boolean)
      : [];
    const lastClickLabel = clickLabels[clickLabels.length - 1] || '';
    if (/保存|草稿|待发/u.test(lastClickLabel)) {
      return 'draft';
    }

    const manualApiTools = Array.isArray(metadata.manualApi?.tools)
      ? metadata.manualApi.tools as Array<Record<string, any>>
      : [];
    const submitApiTool = manualApiTools.find((tool) => String(tool?.category || '').trim().toLowerCase() === 'submit');
    const submitUrl = String(networkSubmit.url || submitApiTool?.apiEndpoint || '').trim();
    const inferredFromRequest = inferSubmissionCompletionKind({
      metadata: {
        request: {
          url: submitUrl,
        },
      },
    });
    return inferredFromRequest === 'draft' ? 'draft' : 'submitted';
  }

  private resolveAutoValidationFormData(definition: Record<string, any>) {
    const allFields = Array.isArray(definition?.fields)
      ? definition.fields as Array<Record<string, any>>
      : [];
    const fields = allFields.filter((field) => shouldExposePageFieldToApplicant(field as any));
    const metadata = definition?.metadata && typeof definition.metadata === 'object'
      ? definition.metadata as Record<string, any>
      : {};
    const textTemplate = metadata.textTemplate && typeof metadata.textTemplate === 'object'
      ? metadata.textTemplate as Record<string, any>
      : {};
    const sampleData = textTemplate.sampleData && typeof textTemplate.sampleData === 'object'
      ? textTemplate.sampleData as Record<string, any>
      : {};

    const formData: Record<string, any> = {};
    const attachments: Array<{
      filename: string;
      content: Buffer;
      mimeType?: string;
      fieldKey?: string | null;
    }> = [];
    const missingRequiredFields: string[] = [];
    const declaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']> = [];

    for (const field of fields) {
      const fieldKey = String(field?.key || '').trim();
      const label = String(field?.label || fieldKey || '').trim();
      const type = String(field?.type || 'text').trim().toLowerCase();
      const required = field?.required !== false;
      const coverageItem = {
        fieldKey,
        label: label || null,
        required,
        role: String(field?.role || field?.uiHints?.role || '').trim() || null,
        controlType: type || null,
        generated: false,
        filled: false,
        evidence: [] as string[],
      };
      if (fieldKey) {
        declaredFieldCoverage.push(coverageItem);
      }
      const candidate = sampleData[fieldKey]
        ?? sampleData[label]
        ?? field?.example
        ?? field?.defaultValue
        ?? null;

      if (type === 'file') {
        if (!fieldKey) {
          continue;
        }
        const filename = String(candidate || `${fieldKey}.txt`).trim() || `${fieldKey}.txt`;
        attachments.push({
          filename,
          fieldKey,
          mimeType: this.inferAutoValidationMimeType(filename),
          content: Buffer.from(`Auto validation attachment for ${label || fieldKey}`, 'utf-8'),
        });
        coverageItem.generated = true;
        coverageItem.evidence.push('generated_attachment');
        continue;
      }

      let resolvedValue = candidate;
      if ((resolvedValue === null || resolvedValue === undefined || resolvedValue === '') && Array.isArray(field?.options) && field.options.length > 0) {
        const firstOption = field.options[0];
        resolvedValue = String(firstOption?.value || firstOption?.label || '').trim();
      }

      if (resolvedValue === null || resolvedValue === undefined || resolvedValue === '') {
        if (required) {
          missingRequiredFields.push(label || fieldKey || '未命名字段');
        }
        continue;
      }

      if (field?.multiple === true && typeof resolvedValue === 'string') {
        const parts = resolvedValue
          .split(/[、,，\n]/)
          .map((item) => item.trim())
          .filter(Boolean);
        formData[fieldKey] = parts.length > 1 ? parts : resolvedValue;
        continue;
      }

      if (fieldKey) {
        formData[fieldKey] = resolvedValue;
        coverageItem.generated = true;
        coverageItem.evidence.push('generated_form_value');
      }
    }

    return {
      formData,
      attachments,
      missingRequiredFields,
      declaredFieldCoverage,
    };
  }

  private async augmentAutoValidationFormDataWithLlm(
    definition: Record<string, any>,
    preparedPayload: ReturnType<typeof this.resolveAutoValidationFormData>,
  ) {
    const pendingFields = preparedPayload.declaredFieldCoverage.filter((item) =>
      item.generated !== true
      && Boolean(String(item.fieldKey || '').trim()),
    );
    if (pendingFields.length === 0) {
      return preparedPayload;
    }

    const llmClient = this.getConfiguredLlmClient();
    if (!llmClient) {
      return preparedPayload;
    }

    const sourceFields = Array.isArray(definition?.fields)
      ? definition.fields as Array<Record<string, any>>
      : [];
    const fieldPlans = pendingFields.map((item) => {
      const field = sourceFields.find((candidate) => String(candidate?.key || '').trim() === item.fieldKey);
      return {
        fieldKey: item.fieldKey,
        label: item.label || item.fieldKey,
        type: item.controlType || String(field?.type || 'text').trim().toLowerCase(),
        required: item.required,
        multiple: Boolean(field?.multiple),
        role: item.role || null,
        description: String(field?.description || '').trim() || null,
        example: String(field?.example || '').trim() || null,
        options: Array.isArray(field?.options)
          ? field.options.map((option: any) => ({
            label: String(option?.label || option?.value || '').trim(),
            value: String(option?.value || option?.label || '').trim(),
          })).filter((option: { label: string; value: string }) => Boolean(option.label || option.value))
          : [],
        semanticHints: Array.isArray(field?.semantic?.userExpressionHints)
          ? field.semantic.userExpressionHints.map((hint: any) => String(hint || '').trim()).filter(Boolean)
          : [],
      };
    });

    try {
      const suggestedValues = await this.requestAutoValidationFieldValues({
        definition,
        fieldPlans,
      });
      if (!suggestedValues) {
        return preparedPayload;
      }

      const nextFormData = { ...preparedPayload.formData };
      const nextAttachments = [...preparedPayload.attachments];
      const nextCoverage = preparedPayload.declaredFieldCoverage.map((item) => ({
        ...item,
        evidence: [...(item.evidence || [])],
      }));

      for (const [fieldKey, suggestion] of Object.entries(suggestedValues)) {
        const field = sourceFields.find((candidate) => String(candidate?.key || '').trim() === fieldKey);
        if (!field || suggestion === undefined || suggestion === null || suggestion === '') {
          continue;
        }

        const fieldType = String(field?.type || 'text').trim().toLowerCase();
        if (fieldType === 'file') {
          const attachmentNames = this.normalizeAutoValidationAttachmentNames(suggestion);
          if (attachmentNames.length === 0) {
            continue;
          }
          for (const filename of attachmentNames) {
            nextAttachments.push({
              filename,
              fieldKey,
              mimeType: this.inferAutoValidationMimeType(filename),
              content: Buffer.from(`Auto validation attachment synthesized for ${field.label || fieldKey}`, 'utf-8'),
            });
          }
        } else {
          nextFormData[fieldKey] = suggestion;
        }

        const coverage = nextCoverage.find((item) => item.fieldKey === fieldKey);
        if (coverage) {
          coverage.generated = true;
          coverage.evidence = Array.from(new Set([
            ...(coverage.evidence || []),
            'llm_generated_value',
          ]));
        }
      }

      return {
        formData: nextFormData,
        attachments: nextAttachments,
        missingRequiredFields: nextCoverage
          .filter((item) => item.required && item.generated !== true)
          .map((item) => item.label || item.fieldKey)
          .filter(Boolean) as string[],
        declaredFieldCoverage: nextCoverage,
      };
    } catch {
      return preparedPayload;
    }
  }

  private async requestAutoValidationFieldValues(input: {
    definition: Record<string, any>;
    fieldPlans: Array<Record<string, any>>;
  }): Promise<Record<string, any> | null> {
    const llmClient = this.getConfiguredLlmClient();
    if (!llmClient || input.fieldPlans.length === 0) {
      return null;
    }

    const messages: LLMMessage[] = [
      {
        role: 'system',
        content: [
          '你是初始化试跑值生成器。',
          '根据字段契约、说明、示例、选项，生成能用于真实业务系统初始化实测的字段值。',
          '只输出 JSON，不要解释，不要 Markdown。',
          '不要新增字段，不要改字段 key。',
          '如果字段已经有明确 example，应优先使用 example；如果只有 description，应根据 description 生成合理测试值。',
          '文件字段输出文件名或文件名数组；多选/多文件可输出数组。',
        ].join('\n'),
      },
      {
        role: 'user',
        content: JSON.stringify({
          processCode: String(input.definition?.processCode || '').trim() || null,
          processName: String(input.definition?.processName || '').trim() || null,
          fields: input.fieldPlans,
          expectedShape: {
            fieldValues: {
              fieldKey: 'string | string[] | number | boolean',
            },
          },
        }),
      },
    ];

    const response = await llmClient.chat(messages, {
      maxTokens: 2500,
      temperature: 0.2,
      trace: {
        scope: 'api.bootstrap.runtime_value_synthesis',
        metadata: {
          processCode: String(input.definition?.processCode || '').trim() || null,
          processName: String(input.definition?.processName || '').trim() || null,
          pendingFieldCount: input.fieldPlans.length,
        },
      },
    });
    if (response.finishReason === 'length') {
      throw new Error('runtime_value_synthesis_truncated');
    }

    const payload = this.parseJsonObjectFromContent(response.content);
    const fieldValues = this.asRecord(payload.fieldValues || payload.values || payload.formData);
    if (Object.keys(fieldValues).length === 0) {
      return null;
    }

    const allowed = new Set(input.fieldPlans.map((item) => String(item.fieldKey || '').trim()).filter(Boolean));
    return Object.fromEntries(
      Object.entries(fieldValues)
        .map(([key, value]) => [String(key || '').trim(), value] as const)
        .filter(([key]) => allowed.has(key)),
    );
  }

  private normalizeAutoValidationAttachmentNames(value: any): string[] {
    if (Array.isArray(value)) {
      return value.map((item) => String(item || '').trim()).filter(Boolean);
    }
    const normalized = String(value || '').trim();
    if (!normalized) {
      return [];
    }
    return normalized
      .split(/[、,，;\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  private parseJsonObjectFromContent(contentValue: unknown): Record<string, any> {
    let content = typeof contentValue === 'string' ? contentValue.trim() : '';
    if (!content) {
      return {};
    }
    if (content.startsWith('```')) {
      content = content.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    }
    const firstBrace = content.indexOf('{');
    const lastBrace = content.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      content = content.slice(firstBrace, lastBrace + 1);
    }
    try {
      const parsed = JSON.parse(content);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, any> : {};
    } catch {
      return {};
    }
  }

  private getConfiguredLlmClient() {
    if (this.llmClient) {
      return this.llmClient;
    }

    const provider = String(process.env.LLM_PROVIDER || 'openai').trim().toLowerCase();
    const apiKey = String(process.env.LLM_API_KEY || process.env.OPENAI_API_KEY || '').trim();
    const baseURL = String(process.env.LLM_BASE_URL || process.env.OPENAI_BASE_URL || '').trim();
    const enabled = String(process.env.BOOTSTRAP_RUNTIME_VALUE_LLM_ENABLED || 'true').trim().toLowerCase();
    if (enabled === 'false') {
      return null;
    }
    if (provider === 'custom' && !baseURL) {
      return null;
    }
    if (provider !== 'custom' && provider !== 'ollama' && !apiKey) {
      return null;
    }

    try {
      this.llmClient = LLMClientFactory.createFromEnv();
      return this.llmClient;
    } catch {
      return null;
    }
  }

  private mergeDeclaredFieldCoverageWithRuntimeEvidence(
    declaredFieldCoverage: NonNullable<BootstrapRuntimeProbeResult['declaredFieldCoverage']>,
    extractedValues: Record<string, any> | null,
    runtimeFieldContracts: RuntimeFieldContract[],
  ) {
    const filledFields = extractedValues && typeof extractedValues.filledFields === 'object' && !Array.isArray(extractedValues.filledFields)
      ? extractedValues.filledFields as Record<string, any>
      : {};
    const fieldOutcomes = extractedValues && typeof extractedValues.fieldOutcomes === 'object' && !Array.isArray(extractedValues.fieldOutcomes)
      ? extractedValues.fieldOutcomes as Record<string, any>
      : {};
    const contractByFieldKey = new Map(
      runtimeFieldContracts.map((contract) => [String(contract.fieldKey || '').trim(), contract] as const),
    );

    return declaredFieldCoverage.map((item) => {
      const contract = contractByFieldKey.get(item.fieldKey);
      const outcome = this.resolveFieldOutcome(fieldOutcomes, item);
      const outcomeState = String(outcome?.state || '').trim();
      const outcomeFilled = outcomeState === 'filled'
        || outcomeState === 'choice_selected'
        || outcomeState === 'upload_attached';
      const outcomeRuntimeResolved = outcomeFilled
        || outcomeState === 'system_derived'
        || outcomeState === 'readonly';
      const filled = filledFields[item.fieldKey] === true
        || Boolean(contract && Array.isArray(contract.evidence) && contract.evidence.length > 0)
        || outcomeRuntimeResolved;
      const evidence = [
        ...(Array.isArray(item.evidence) ? item.evidence : []),
        ...(filledFields[item.fieldKey] === true ? ['runtime_filled_field'] : []),
        ...(outcomeFilled ? [`runtime_${outcomeState}`] : []),
        ...(outcomeState === 'system_derived' ? ['runtime_system_derived'] : []),
        ...(outcomeState === 'readonly' ? ['runtime_readonly'] : []),
        ...(contract?.evidence || []),
      ];
      return {
        ...item,
        filled,
        evidence: Array.from(new Set(evidence)),
      };
    });
  }

  private collectBusinessRecordEvidence(
    submitResult: unknown,
    queryResult: DeliveryStatusExecutionResult | null,
    extractedValues: Record<string, any> | null,
    completionKind: 'draft' | 'submitted' | null,
  ): BusinessRecordEvidence {
    const submitRecord = this.asRecord(submitResult);
    const submitMetadata = this.asRecord(submitRecord.metadata);
    const submitResponse = this.asRecord(submitMetadata.response);
    const submitResponseData = this.asRecord(submitResponse.data);
    const submitStatusDetail = this.asRecord(submitRecord.statusDetail);
    const queryRecord = this.asRecord(queryResult?.statusResult);
    const queryStatusDetail = this.asRecord(queryRecord.statusDetail);
    const queryPacketOutput = this.asRecord(queryResult?.packet?.output);
    const extracted = this.asRecord(extractedValues);
    const extractedBusinessRecordIds = Array.isArray(extracted.businessRecordIds)
      ? extracted.businessRecordIds
      : [];
    const metadataBusinessRecordIds = Array.isArray(submitMetadata.businessRecordIds)
      ? submitMetadata.businessRecordIds
      : [];
    const recordIds = this.dedupeStrings([
      ...extractedBusinessRecordIds,
      ...metadataBusinessRecordIds,
      String(submitRecord.submissionId || '').trim(),
      String(submitRecord.businessRecordId || '').trim(),
      String(submitRecord.recordId || '').trim(),
      String(submitMetadata.submissionId || '').trim(),
      String(submitMetadata.businessRecordId || '').trim(),
      String(submitResponse.submissionId || '').trim(),
      String(submitResponse.businessRecordId || '').trim(),
      String(submitResponseData.submissionId || '').trim(),
      String(submitResponseData.businessRecordId || '').trim(),
      String(submitResponseData.recordId || '').trim(),
      String(submitStatusDetail.submissionId || '').trim(),
      String(submitStatusDetail.businessRecordId || '').trim(),
      String(queryRecord.submissionId || '').trim(),
      String(queryRecord.businessRecordId || '').trim(),
      String(queryRecord.recordId || '').trim(),
      String(queryStatusDetail.submissionId || '').trim(),
      String(queryStatusDetail.businessRecordId || '').trim(),
      String(queryPacketOutput.submissionId || '').trim(),
      String(queryPacketOutput.businessRecordId || '').trim(),
    ]);
    const metadataBusinessSignals = Array.isArray(submitMetadata.businessRecordSignals)
      ? submitMetadata.businessRecordSignals
      : [];
    const queryConfirmed = Boolean(
      queryResult?.packet?.success === true
      && String(queryRecord.status || '').trim().toLowerCase() !== 'error'
      && this.hasExplicitBusinessRecordSignal(queryRecord, queryStatusDetail, queryPacketOutput)
    );
    return {
      hasBusinessRecord: recordIds.length > 0 || metadataBusinessSignals.length > 0 || queryConfirmed,
      recordIds,
      queryConfirmed,
      completionKind: completionKind || 'unknown',
    };
  }

  private hasExplicitBusinessRecordSignal(
    queryRecord: Record<string, any>,
    queryStatusDetail: Record<string, any>,
    queryPacketOutput: Record<string, any>,
  ) {
    if (Object.keys(queryRecord).length === 0 && Object.keys(queryStatusDetail).length === 0 && Object.keys(queryPacketOutput).length === 0) {
      return false;
    }

    const explicitFlags = [
      queryRecord.exists,
      queryRecord.found,
      queryRecord.recordExists,
      queryRecord.businessRecordExists,
      queryStatusDetail.exists,
      queryStatusDetail.found,
      queryStatusDetail.recordExists,
      queryStatusDetail.businessRecordExists,
      queryPacketOutput.exists,
      queryPacketOutput.found,
      queryPacketOutput.recordExists,
      queryPacketOutput.businessRecordExists,
    ];
    if (explicitFlags.some((value) => value === true)) {
      return true;
    }

    const explicitObjects = [
      queryStatusDetail.applicationId,
      queryStatusDetail.businessId,
      queryStatusDetail.workId,
      queryStatusDetail.instanceId,
      queryStatusDetail.processInstanceId,
      queryStatusDetail.rawResponse,
      queryPacketOutput.applicationId,
      queryPacketOutput.businessId,
      queryPacketOutput.workId,
      queryPacketOutput.instanceId,
      queryPacketOutput.processInstanceId,
    ];
    return explicitObjects.some((value) => String(value || '').trim().length > 0);
  }

  private dedupeStrings(values: unknown[]) {
    return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
  }

  private asRecord(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, any>;
  }

  private resolveFieldOutcome(fieldOutcomes: Record<string, any>, item: {
    fieldKey: string;
    label?: string | null;
  }) {
    const candidateKeys = [
      item.fieldKey,
      item.label,
    ]
      .map((value) => String(value || '').trim())
      .filter(Boolean);
    for (const key of candidateKeys) {
      const value = fieldOutcomes[key];
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value as Record<string, any>;
      }
    }
    return null;
  }

  private inferAutoValidationMimeType(filename: string) {
    const normalized = filename.trim().toLowerCase();
    if (normalized.endsWith('.pdf')) return 'application/pdf';
    if (normalized.endsWith('.png')) return 'image/png';
    if (normalized.endsWith('.jpg') || normalized.endsWith('.jpeg')) return 'image/jpeg';
    if (normalized.endsWith('.doc')) return 'application/msword';
    if (normalized.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (normalized.endsWith('.xls')) return 'application/vnd.ms-excel';
    if (normalized.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    return 'text/plain';
  }

  private getProcessRuntimeQueryPaths(uiHints: Record<string, any>, definition: Record<string, any>) {
    const runtimeManifest = uiHints?.runtimeManifest && typeof uiHints.runtimeManifest === 'object'
      ? uiHints.runtimeManifest as Record<string, any>
      : null;
    const runtime = definition?.runtime && typeof definition.runtime === 'object'
      ? definition.runtime as Record<string, any>
      : null;
    const queryStatusPaths = Array.isArray(runtimeManifest?.capabilities?.queryStatus)
      ? runtimeManifest.capabilities.queryStatus
      : Array.isArray(definition?.executionModes?.queryStatus)
        ? definition.executionModes.queryStatus
        : Array.isArray(runtime?.networkStatus?.paths)
          ? runtime.networkStatus.paths
          : [];
    return queryStatusPaths
      .map((item: any) => String(item || '').trim())
      .filter(Boolean);
  }

  private hasApiSubmitCapability(uiHints: Record<string, any>, definition: Record<string, any>) {
    const runtimeManifest = resolveProcessRuntimeManifest(uiHints).manifest;
    const submitCapabilities = Array.isArray(runtimeManifest?.capabilities?.submit)
      ? runtimeManifest.capabilities.submit
      : [];
    if (submitCapabilities.includes('api')) {
      return true;
    }
    const manualApiTools = Array.isArray(definition?.metadata?.manualApi?.tools)
      ? definition.metadata.manualApi.tools as Array<Record<string, any>>
      : [];
    return manualApiTools.some((tool) =>
      String(tool?.category || '').trim().toLowerCase() === 'submit'
      && String(tool?.apiEndpoint || tool?.url || '').trim(),
    );
  }

  private hasApiStatusCapability(uiHints: Record<string, any>, definition: Record<string, any>) {
    const runtimeManifest = resolveProcessRuntimeManifest(uiHints).manifest;
    const queryCapabilities = Array.isArray(runtimeManifest?.capabilities?.queryStatus)
      ? runtimeManifest.capabilities.queryStatus
      : [];
    if (queryCapabilities.includes('api')) {
      return true;
    }
    const manualApiTools = Array.isArray(definition?.metadata?.manualApi?.tools)
      ? definition.metadata.manualApi.tools as Array<Record<string, any>>
      : [];
    return manualApiTools.some((tool) =>
      String(tool?.category || '').trim().toLowerCase() === 'query'
      && String(tool?.apiEndpoint || tool?.url || '').trim(),
    );
  }

  private hasPageFlowSubmitCapability(definition: Record<string, any>) {
    if (isDirectLinkPageFlowDefinition(definition)) {
      return hasPageFlowNetworkRequest(definition.runtime?.networkSubmit)
        || Array.isArray(definition.runtime?.preflight?.steps);
    }
    return Array.isArray(definition.actions?.submit?.steps) && definition.actions.submit.steps.length > 0;
  }

  private hasPageFlowStatusCapability(definition: Record<string, any>) {
    if (isDirectLinkPageFlowDefinition(definition)) {
      return hasPageFlowNetworkRequest(definition.runtime?.networkStatus);
    }
    return Array.isArray(definition.actions?.queryStatus?.steps) && definition.actions.queryStatus.steps.length > 0;
  }

  private buildBaseEndpointChecks(input: {
    processCode: string;
    processName: string;
    accessMode: 'api' | 'page_flow';
    submitAvailable: boolean;
    statusAvailable: boolean;
    uiHints: Record<string, any>;
    definition: Record<string, any>;
  }): BootstrapRuntimeProbeEndpointCheck[] {
    if (input.accessMode === 'api') {
      const endpoints = this.resolveApiEndpointDescriptors(input.uiHints, input.definition);
      const submitEndpoint = endpoints.find((item) => item.category === 'submit');
      const queryEndpoint = endpoints.find((item) => item.category === 'query');
      return [
        {
          endpointName: submitEndpoint?.name || `${input.processName} submit`,
          category: 'submit',
          method: submitEndpoint?.method || 'API',
          path: submitEndpoint?.path || `inline://${input.processCode}/submit`,
          status: input.submitAvailable ? 'skipped' : 'failed',
          checkedWith: 'system_preflight',
          reachable: input.submitAvailable,
          usable: false,
        },
        {
          endpointName: queryEndpoint?.name || `${input.processName} status query`,
          category: 'status_query',
          method: queryEndpoint?.method || 'API',
          path: queryEndpoint?.path || `inline://${input.processCode}/status`,
          status: input.statusAvailable ? 'skipped' : 'failed',
          checkedWith: 'system_preflight',
          reachable: input.statusAvailable,
          usable: false,
        },
      ];
    }

    const pageFlowMethodLabel = isDirectLinkPageFlowDefinition(input.definition) ? 'URL' : 'RPA';
    return [
      {
        endpointName: `${input.processName} submit`,
        category: 'submit',
        method: pageFlowMethodLabel,
        path: `inline://${input.processCode}/submit`,
        status: input.submitAvailable ? 'skipped' : 'failed',
        checkedWith: 'system_preflight',
        reachable: input.submitAvailable,
        usable: false,
      },
      {
        endpointName: `${input.processName} status query`,
        category: 'status_query',
        method: pageFlowMethodLabel,
        path: `inline://${input.processCode}/status`,
        status: input.statusAvailable ? 'skipped' : 'failed',
        checkedWith: 'system_preflight',
        reachable: input.statusAvailable,
        usable: false,
      },
    ];
  }

  private resolveApiEndpointDescriptors(uiHints: Record<string, any>, definition: Record<string, any>) {
    const runtimeManifest = resolveProcessRuntimeManifest(uiHints).manifest;
    const manifestEndpoints = Array.isArray(runtimeManifest?.endpoints)
      ? runtimeManifest.endpoints as Array<Record<string, any>>
      : [];
    const normalizedManifestEndpoints = manifestEndpoints
      .map((endpoint) => ({
        name: String(endpoint.name || '').trim(),
        category: String(endpoint.category || '').trim().toLowerCase(),
        method: String(endpoint.method || 'POST').trim().toUpperCase(),
        path: String(endpoint.path || endpoint.url || '').trim(),
      }))
      .filter((endpoint) => endpoint.category && endpoint.path);
    if (normalizedManifestEndpoints.length > 0) {
      return normalizedManifestEndpoints;
    }

    const manualApiTools = Array.isArray(definition?.metadata?.manualApi?.tools)
      ? definition.metadata.manualApi.tools as Array<Record<string, any>>
      : [];
    return manualApiTools
      .map((tool) => {
        const category = String(tool?.category || '').trim().toLowerCase();
        if (category !== 'submit' && category !== 'query') {
          return null;
        }
        return {
          name: String(tool?.toolDescription || '').trim(),
          category,
          method: String(tool?.httpMethod || tool?.method || 'POST').trim().toUpperCase(),
          path: String(tool?.apiEndpoint || tool?.url || '').trim(),
        };
      })
      .filter(Boolean) as Array<{
        name: string;
        category: string;
        method: string;
        path: string;
      }>;
  }

  private mapUnexpectedProbeFailureType(error: unknown): string {
    const message = String((error as any)?.message || '').trim();
    const classifiedRuntimeError = this.classifyRuntimeProbeFailureMessage(message);
    if (classifiedRuntimeError) {
      return classifiedRuntimeError;
    }
    if (/connector .* not found|missing connector seed|未加载到可执行的流程定义|未定义可执行的提交链路/i.test(message)) {
      return 'missing_submit';
    }
    if (/auth|登录态|认证|cookie|token|401|403|forbidden|unauthori/i.test(message)) {
      return 'auth_failed';
    }
    if (/payload|parameter|param|required|字段|样例/i.test(message)) {
      return 'param_error';
    }
    if (/network|connect|econn|timeout|timed out/i.test(message)) {
      return 'network_unreachable';
    }
    if (/404|not found/i.test(message)) {
      return 'endpoint_not_found';
    }
    if (/500|502|503|server|服务端/i.test(message)) {
      return 'server_error';
    }
    return 'unknown';
  }

  private classifyRuntimeProbeFailureMessage(message: string): string | null {
    const normalized = String(message || '').trim();
    if (!normalized) {
      return null;
    }
    if (/unable to build locator|locator .*missing|browser element .*required|无法.*定位|定位.*失败/i.test(normalized)) {
      return 'locator_missing';
    }
    if (/timeout of \d+ms exceeded|probe.*timeout|runtime.*timeout|timed out/i.test(normalized)) {
      return 'probe_timeout';
    }
    return null;
  }

  private buildUnexpectedProbeFailureResult(input: {
    checkedAt: string;
    processCode: string;
    processName: string;
    accessMode: 'api' | 'page_flow';
    definition?: Record<string, any>;
    reason: string;
    failureType: string;
  }): BootstrapRuntimeProbeResult {
    const pageFlowMethodLabel = input.accessMode === 'page_flow' && input.definition && isDirectLinkPageFlowDefinition(input.definition)
      ? 'URL'
      : 'RPA';
    const endpointChecks = input.accessMode === 'api'
      ? [
          {
            endpointName: `${input.processName} submit`,
            category: 'submit',
            method: 'API',
            path: `inline://${input.processCode}/submit`,
            status: 'failed' as const,
            checkedWith: 'system_submit_probe' as const,
            reachable: false,
            usable: false,
            failureType: input.failureType,
            reason: input.reason,
          },
          {
            endpointName: `${input.processName} status query`,
            category: 'status_query',
            method: 'API',
            path: `inline://${input.processCode}/status`,
            status: 'skipped' as const,
            checkedWith: 'system_submit_probe' as const,
            reachable: false,
            usable: false,
            reason: '提交未成功，未执行状态查询',
          },
        ]
      : [
          {
            endpointName: `${input.processName} submit`,
            category: 'submit',
            method: pageFlowMethodLabel,
            path: `inline://${input.processCode}/submit`,
            status: 'failed' as const,
            checkedWith: 'system_submit_probe' as const,
            reachable: false,
            usable: false,
            failureType: input.failureType,
            reason: input.reason,
          },
          {
            endpointName: `${input.processName} status query`,
            category: 'status_query',
            method: pageFlowMethodLabel,
            path: `inline://${input.processCode}/status`,
            status: 'skipped' as const,
            checkedWith: 'system_submit_probe' as const,
            reachable: false,
            usable: false,
            reason: '提交未成功，未执行状态查询',
          },
        ];

    return {
      status: 'failed',
      overall: 'failed',
      reason: `系统自动试跑失败：${input.reason}`,
      checkedMode: 'system_submit_probe',
      checkedAt: input.checkedAt,
      failureType: input.failureType,
      repairable: input.failureType === 'missing_submit'
        || input.failureType === 'param_error'
        || input.failureType === 'locator_missing'
        || input.failureType === 'probe_timeout',
      endpointChecks,
    };
  }
}
