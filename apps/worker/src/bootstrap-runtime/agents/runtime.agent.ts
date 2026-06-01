import { Injectable } from '@nestjs/common';
import {
  buildNetworkFieldExecutionContractsFromRuntimeContracts,
  buildRuntimeFieldContractsFromPreflight,
  expandRuntimeFieldIdentityAliases,
  extractPreflightValuesFromExecutionPayload,
  inferLearnedQueryRuntimeFromStatusResult,
  normalizeRuntimeFieldContract,
  runtimeFieldIdentitiesMatch,
} from '@uniflow/shared-types';
import type {
  RuntimeFieldContract,
  RuntimeFieldInteractionProtocol,
  RuntimeFieldReadbackProtocol,
} from '@uniflow/shared-types';
import type {
  BootstrapFlowModelArtifact,
  BootstrapRuntimeFieldContractArtifact,
  BootstrapRuntimeEvidence,
  BootstrapRuntimePatchArtifact,
  BootstrapVerificationIssue,
} from '../contracts/bootstrap-runtime.types';
import { RuntimeToolsService } from '../tools/runtime-tools.service';

@Injectable()
export class RuntimeAgent {
  constructor(private readonly runtimeTools: RuntimeToolsService) {}

  getBootstrapRuntimeCapabilities() {
    return {
      mode: 'scoped_runtime_probe_loop',
      availableTools: this.runtimeTools.listAvailableTools(),
      note: 'runtime agent now emits normalized runtime_patch outputs and feeds completeness-aware publish gating.',
    };
  }

  buildRuntimePatches(input: {
    validationResults: Array<{
      processCode: string;
      overall: string;
      failureType?: string;
      reason?: string;
      submit?: unknown;
      query?: unknown;
      runtimeFieldContracts?: BootstrapRuntimeFieldContractArtifact[];
      declaredFieldCoverage?: Array<Record<string, any>>;
      fieldProbeResults?: Array<Record<string, any>>;
      fieldProbeSummary?: Record<string, any>;
      businessRecordEvidence?: Record<string, any>;
      probeAttempts?: Array<Record<string, any>>;
      probeSummary?: {
        totalAttempts: number;
        submitAttempts: number;
        fieldProbeAttempts: number;
        statusQueryAttempts: number;
        llmAssistUsed: boolean;
        confirmedBy?: 'declared_query_status' | 'dynamic_query_status' | 'field_probe' | null;
      };
      endpointChecks?: Array<{
        category?: string;
        status?: string;
        usable?: boolean;
      }>;
    }>;
    flowModels?: BootstrapFlowModelArtifact[];
  }): BootstrapRuntimePatchArtifact[] {
    const flowModelByCode = new Map((input.flowModels || []).map((flowModel) => [flowModel.processCode, flowModel]));

    return input.validationResults.map((result) => {
      const flowModel = flowModelByCode.get(result.processCode);
      const endpointChecks = Array.isArray(result.endpointChecks) ? result.endpointChecks : [];
      const observedRuntime = this.deriveObservedRuntimeResult(result);
      const submitEvidence = endpointChecks.some((endpoint) =>
        endpoint.category === 'submit' && (endpoint.status === 'passed' || endpoint.usable === true),
      );
      const queryEvidence = endpointChecks.some((endpoint) =>
        (endpoint.category === 'query' || endpoint.category === 'status_query' || endpoint.category === 'list')
        && (endpoint.status === 'passed' || endpoint.usable === true),
      ) || Boolean(result.query);
      const runtimeVerificationStrategy = flowModel?.runtimeModel?.resultVerificationStrategy || 'unknown';
      const learnedQueryRuntime = this.hasBusinessRecordEvidence(result.businessRecordEvidence, result.submit)
        ? inferLearnedQueryRuntimeFromStatusResult({
            queryStatusResult: result.query,
            submitResult: result.submit,
          })
        : null;
      const submitEvidenceAligned = submitEvidence && (
        runtimeVerificationStrategy === 'page_success_only'
        || runtimeVerificationStrategy === 'unknown'
      );
      const queryEvidenceAligned = queryEvidence && (
        runtimeVerificationStrategy === 'business_record_query'
        || runtimeVerificationStrategy === 'hybrid'
      );
      const baseVerification = flowModel?.verificationState;
      const baseRisk = baseVerification?.publishRisk || 'medium';
      const hasBusinessRecordEvidence = this.hasBusinessRecordEvidence(result.businessRecordEvidence, result.submit);
      const conflictingDomBindingFieldCount = this.resolveConflictingDomBindingFieldKeys(
        flowModel,
        this.extractRuntimeFieldContracts(result),
      ).size;
      const networkFieldContracts = buildNetworkFieldExecutionContractsFromRuntimeContracts(
        this.extractRuntimeFieldContracts(result),
      );
      const fieldPatches = this.buildFieldContractPatches(flowModel, result);
      const resolvedFieldKeys = new Set(
        fieldPatches
          .filter((patch) => patch.changes.contractStatus === 'runtime_verified')
          .map((patch) => patch.fieldKey),
      );
      const runtimeResolvedFieldKeys = this.collectRuntimeResolvedFieldKeys(
        flowModel,
        result.fieldProbeResults,
        resolvedFieldKeys,
      );
      const unverifiedFieldProbeResults = this.resolveUnverifiedFieldProbeResults(
        result.fieldProbeResults,
        runtimeResolvedFieldKeys,
      );
      const unfilledDeclaredFields = unverifiedFieldProbeResults.length > 0
        ? []
        : this.resolveUnfilledDeclaredFields(result.declaredFieldCoverage, runtimeResolvedFieldKeys);
      const remainingIssues = this.removeResolvedFieldContractIssues(
        this.removeTransientRuntimeIssues(flowModel?.verificationState.unresolvedItems || []),
        resolvedFieldKeys,
      );
      const relevantSemanticOnlyFieldCount = this.countRelevantSemanticOnlyFields(flowModel, resolvedFieldKeys);
      const semanticOnlyFieldCount = Math.max(
        0,
        relevantSemanticOnlyFieldCount,
      );
      const nextSubmitReliability = observedRuntime.overall === 'passed'
        ? 0.92
        : queryEvidenceAligned && submitEvidence
          ? 0.9
          : submitEvidenceAligned
            ? 0.84
            : observedRuntime.overall === 'partial'
              ? 0.6
              : 0.18;
      const nextBusinessTruth = hasBusinessRecordEvidence
        ? observedRuntime.overall === 'passed' || queryEvidenceAligned
          ? 0.88
          : submitEvidenceAligned
            ? 0.76
            : submitEvidence
              ? 0.58
              : 0.18
        : 0.18;
      const blockedByCompleteness = Boolean(
        baseVerification
        && (
          remainingIssues.some((issue) => issue.severity === 'high')
          || (baseVerification.completenessScore < 0.72 && semanticOnlyFieldCount > 0)
        ),
      );
      const blockedReasons = [
        ...remainingIssues
          .filter((issue) => issue.severity === 'high')
          .map((issue) => issue.message),
      ];
      if (!submitEvidence) {
        blockedReasons.push(result.reason || '当前未捕获到可用的提交证据');
      }
      if (submitEvidence && !hasBusinessRecordEvidence) {
        blockedReasons.push('初始化试跑缺少可验证的业务记录证据');
      }
      if (semanticOnlyFieldCount > 0) {
        blockedReasons.push(`仍有 ${semanticOnlyFieldCount} 个字段缺少真实字段契约验证`);
      }
      if (conflictingDomBindingFieldCount > 0) {
        blockedReasons.push(`仍有 ${conflictingDomBindingFieldCount} 个字段的 DOM 绑定不唯一，需要重新实测到稳定字段定位`);
      }
      if (unfilledDeclaredFields.length > 0) {
        blockedReasons.push(`仍有 ${unfilledDeclaredFields.length} 个声明字段未在初始化实测中确认填写成功`);
      }
      if (unverifiedFieldProbeResults.length > 0) {
        blockedReasons.push(`仍有 ${unverifiedFieldProbeResults.length} 个字段需要继续真实字段探测`);
      }
      if (observedRuntime.overall === 'passed' && blockedByCompleteness) {
        blockedReasons.push('运行期提交已通过，但初始化模型仍有高风险未解决项。');
      }
      const dedupedBlockedReasons = this.dedupeStrings(blockedReasons);
      return {
        processCode: result.processCode,
        processName: flowModel?.processName || result.processCode,
        probeSource: 'runtime_validation_bridge',
        fieldPatches,
        groupPatches: [],
        tablePatches: [],
        controlPatches: [],
        branchPatches: [],
        runtimePatches: [
          {
            patchType: 'validation_summary',
            overall: observedRuntime.overall,
            failureType: observedRuntime.failureType || null,
            reason: observedRuntime.reason || null,
            submitEvidence,
            queryEvidence,
            businessRecordEvidence: hasBusinessRecordEvidence,
            probeSummary: result.probeSummary || null,
            probeAttempts: Array.isArray(result.probeAttempts) ? result.probeAttempts : [],
            fieldProbeSummary: result.fieldProbeSummary || null,
            networkFieldContractCount: networkFieldContracts.length,
            interactionDigests: this.collectRuntimeInteractionDigests(fieldPatches),
          },
          ...(networkFieldContracts.length > 0
            ? [{
                patchType: 'network_field_contracts',
                fields: networkFieldContracts,
              }]
            : []),
          ...(this.collectRuntimeFieldProtocols(fieldPatches).length > 0
            ? [{
                patchType: 'field_interaction_protocols',
                fields: this.collectRuntimeFieldProtocols(fieldPatches),
              }]
            : []),
          ...(learnedQueryRuntime
            ? [{
                patchType: 'learned_query_runtime',
                deliveryPath: learnedQueryRuntime.deliveryPath,
                matchedRecordIds: learnedQueryRuntime.matchedRecordIds,
                networkStatus: learnedQueryRuntime.networkStatus,
              }]
            : []),
        ],
        ...(learnedQueryRuntime
          ? {
              runtimeModelPatch: {
                statusStrategy: 'network_status',
                learnedQueryRuntime,
              },
            }
          : {}),
        verificationUpdates: {
          submitReliabilityScore: nextSubmitReliability,
          businessTruthScore: nextBusinessTruth,
          publishRisk: observedRuntime.overall === 'failed'
            ? 'high'
            : blockedByCompleteness || dedupedBlockedReasons.length > 0
              ? 'high'
              : baseRisk === 'medium' || observedRuntime.overall === 'partial'
                ? 'medium'
                : 'low',
          unresolvedItems: this.mergeRuntimeIssues(
            remainingIssues,
            {
              processCode: result.processCode,
              overall: observedRuntime.overall,
              failureType: observedRuntime.failureType,
              reason: observedRuntime.reason,
            },
            dedupedBlockedReasons,
          ),
        },
      notes: [
          submitEvidence
            ? '已获取提交证据'
            : '未获取到提交证据',
          queryEvidence
            ? '已获取状态/结果查询证据'
            : '未获取状态/结果查询证据',
          learnedQueryRuntime
            ? '已从真实状态查询执行中学习到可复用的 queryStatus 链路'
            : '本次未学习到新的 queryStatus 运行时链路',
          semanticOnlyFieldCount > 0
            ? `仍有 ${semanticOnlyFieldCount} 个字段缺少真实字段契约，后续 runtime probe 应优先学习这些字段的 DOM/请求绑定`
            : '当前字段契约未再检测到 semantic-only 缺口',
          Array.isArray(result.fieldProbeResults) && result.fieldProbeResults.length > 0
            ? `字段级 Prober 已输出 ${result.fieldProbeResults.length} 条字段探测结论`
            : '字段级 Prober 未输出字段探测结论',
          blockedByCompleteness
            ? '运行期证据表明还不能绕过 draft IR 的高风险缺口'
            : '当前运行期证据未发现额外 completeness 阻断',
        ],
      };
    });
  }

  applyRuntimePatches(input: {
    flowModels?: BootstrapFlowModelArtifact[];
    runtimePatches: BootstrapRuntimePatchArtifact[];
  }): BootstrapFlowModelArtifact[] {
    const flowModelByCode = new Map((input.flowModels || []).map((flowModel) => [flowModel.processCode, flowModel]));

    return (input.flowModels || []).map((flowModel) => {
      const patch = input.runtimePatches.find((candidate) => candidate.processCode === flowModel.processCode);
      if (!patch?.verificationUpdates) {
        return flowModel;
      }

      const nextFieldSemantics = this.applyFieldPatches(
        flowModel.fieldSemantics,
        patch.fieldPatches || [],
      );
      const nextSemanticOnlyFieldCount = nextFieldSemantics
        .filter((field) => field.contractStatus === 'semantic_only')
        .length;
      const nextRuntimeVerifiedFieldCount = nextFieldSemantics
        .filter((field) => field.contractStatus === 'runtime_verified')
        .length;
      const nextFieldCoverageScore = this.roundScore(this.computeFieldCoverageScore(nextFieldSemantics));
      const nextSubmitReliability = typeof patch.verificationUpdates.submitReliabilityScore === 'number'
        ? patch.verificationUpdates.submitReliabilityScore
        : flowModel.verificationState.submitReliabilityScore;
      const nextBusinessTruth = typeof patch.verificationUpdates.businessTruthScore === 'number'
        ? patch.verificationUpdates.businessTruthScore
        : flowModel.verificationState.businessTruthScore;
      const nextUnresolved = Array.isArray(patch.verificationUpdates.unresolvedItems)
        ? patch.verificationUpdates.unresolvedItems
        : flowModel.verificationState.unresolvedItems;
      const nextCompleteness = this.roundScore(
        (nextFieldCoverageScore * 0.24)
        + (flowModel.verificationState.controlCoverageScore * 0.16)
        + (flowModel.verificationState.tableCoverageScore * 0.16)
        + (flowModel.verificationState.branchCoverageScore * 0.12)
        + (nextSubmitReliability * 0.18)
        + (nextBusinessTruth * 0.14),
      );
      const nextRisk = patch.verificationUpdates.publishRisk
        || (nextUnresolved.some((issue) => issue.severity === 'high') || nextCompleteness < 0.6
          ? 'high'
          : nextUnresolved.length > 0 || nextCompleteness < 0.78
            ? 'medium'
            : 'low');
      const runtimeModelPatch = patch.runtimeModelPatch && typeof patch.runtimeModelPatch === 'object'
        ? patch.runtimeModelPatch
        : {};

      const updated = flowModelByCode.get(flowModel.processCode) || flowModel;
      return {
        ...updated,
        fieldSemantics: nextFieldSemantics,
        runtimeModel: {
          ...updated.runtimeModel,
          ...(runtimeModelPatch as Record<string, any>),
        },
        verificationState: {
          ...updated.verificationState,
          fieldCoverageScore: nextFieldCoverageScore,
          submitReliabilityScore: this.roundScore(nextSubmitReliability),
          businessTruthScore: this.roundScore(nextBusinessTruth),
          completenessScore: nextCompleteness,
          semanticOnlyFieldCount: nextSemanticOnlyFieldCount,
          runtimeVerifiedFieldCount: nextRuntimeVerifiedFieldCount,
          publishRisk: nextRisk,
          unresolvedItems: nextUnresolved,
        },
      };
    });
  }

  buildRuntimeValidationEvidence(input: {
    validationResults: Array<{
      processCode: string;
      overall: string;
      failureType?: string;
      reason?: string;
      submit?: unknown;
      query?: unknown;
      runtimeFieldContracts?: BootstrapRuntimeFieldContractArtifact[];
      declaredFieldCoverage?: Array<Record<string, any>>;
      fieldProbeResults?: Array<Record<string, any>>;
      fieldProbeSummary?: Record<string, any>;
      businessRecordEvidence?: Record<string, any>;
      probeAttempts?: Array<Record<string, any>>;
      probeSummary?: {
        totalAttempts: number;
        submitAttempts: number;
        fieldProbeAttempts: number;
        statusQueryAttempts: number;
        llmAssistUsed: boolean;
        confirmedBy?: 'declared_query_status' | 'dynamic_query_status' | 'field_probe' | null;
      };
      endpointChecks?: Array<{
        category?: string;
        status?: string;
        usable?: boolean;
      }>;
    }>;
    flowModels?: BootstrapFlowModelArtifact[];
  }): BootstrapRuntimeEvidence {
    const runtimePatches = this.buildRuntimePatches(input);
    const updatedFlowModels = this.applyRuntimePatches({
      flowModels: input.flowModels,
      runtimePatches,
    });
    const flowModelByCode = new Map(updatedFlowModels.map((flowModel) => [flowModel.processCode, flowModel]));

    const passedFlowCodes: string[] = [];
    const partialFlowCodes: string[] = [];
    const failedFlowCodes: string[] = [];

    const processFindings = input.validationResults.map((result) => {
      const endpointChecks = Array.isArray(result.endpointChecks) ? result.endpointChecks : [];
      const observedRuntime = this.deriveObservedRuntimeResult(result);
      const submitEvidence = endpointChecks.some((endpoint) =>
        endpoint.category === 'submit' && (endpoint.status === 'passed' || endpoint.usable === true),
      );
      const queryEvidence = endpointChecks.some((endpoint) =>
        (endpoint.category === 'query' || endpoint.category === 'status_query' || endpoint.category === 'list')
        && (endpoint.status === 'passed' || endpoint.usable === true),
      ) || Boolean(result.query);
      const runtimeVerificationStrategy = flowModelByCode.get(result.processCode)?.runtimeModel?.resultVerificationStrategy || 'unknown';
      const submitEvidenceAligned = submitEvidence && (
        runtimeVerificationStrategy === 'page_success_only'
        || runtimeVerificationStrategy === 'unknown'
      );
      const queryEvidenceAligned = queryEvidence && (
        runtimeVerificationStrategy === 'business_record_query'
        || runtimeVerificationStrategy === 'hybrid'
      );
      const usableEndpointCount = endpointChecks.filter((endpoint) => endpoint.usable === true || endpoint.status === 'passed').length;
      const flowModel = flowModelByCode.get(result.processCode);
      const runtimeResolvedFieldKeys = this.collectRuntimeResolvedFieldKeys(
        flowModel,
        result.fieldProbeResults,
      );
      const unverifiedFieldProbeResults = this.resolveUnverifiedFieldProbeResults(
        result.fieldProbeResults,
        runtimeResolvedFieldKeys,
      );
      const unfilledDeclaredFields = unverifiedFieldProbeResults.length > 0
        ? []
        : this.resolveUnfilledDeclaredFields(result.declaredFieldCoverage, runtimeResolvedFieldKeys);
      const hasBusinessRecordEvidence = this.hasBusinessRecordEvidence(result.businessRecordEvidence, result.submit);
      const blockedReasons = [
        ...((flowModel?.verificationState.unresolvedItems || [])
          .filter((issue) => issue.severity === 'high')
          .map((issue) => issue.message)),
      ];
      if (String(result.failureType || '').trim() === 'truth_missing') {
        blockedReasons.push('初始化试跑缺少可验证的业务记录证据');
      }
      if (submitEvidence && !hasBusinessRecordEvidence) {
        blockedReasons.push('初始化试跑缺少可验证的业务记录证据');
      }
      const dedupedBlockedReasons = this.dedupeStrings(blockedReasons);
      if (unfilledDeclaredFields.length > 0) {
        dedupedBlockedReasons.push(`仍有 ${unfilledDeclaredFields.length} 个声明字段未在初始化实测中确认填写成功`);
      }
      if (unverifiedFieldProbeResults.length > 0) {
        dedupedBlockedReasons.push(`仍有 ${unverifiedFieldProbeResults.length} 个字段需要继续真实字段探测`);
      }

      const effectiveOverall = observedRuntime.overall === 'passed'
        ? dedupedBlockedReasons.length > 0 || (flowModel && flowModel.verificationState.completenessScore < 0.72)
          ? 'partial'
          : 'passed'
        : observedRuntime.overall === 'partial'
          ? flowModel
            && dedupedBlockedReasons.length === 0
            && flowModel.verificationState.completenessScore >= 0.72
            && (
              submitEvidenceAligned
              || queryEvidenceAligned
              || submitEvidence
              || queryEvidence
            )
          && hasBusinessRecordEvidence
              ? 'passed'
              : 'partial'
          : 'failed';
      const runtimeReachable = observedRuntime.overall === 'passed';
      const contractComplete = effectiveOverall === 'passed';

      if (effectiveOverall === 'passed') {
        passedFlowCodes.push(result.processCode);
      } else if (effectiveOverall === 'partial') {
        partialFlowCodes.push(result.processCode);
      } else {
        failedFlowCodes.push(result.processCode);
      }

      return {
        processCode: result.processCode,
        overall: effectiveOverall,
        runtimeReachable,
        contractComplete,
        failureType: effectiveOverall === 'passed'
          ? null
          : observedRuntime.failureType || null,
        reason: effectiveOverall === 'partial' && observedRuntime.overall === 'passed' && dedupedBlockedReasons.length > 0
          ? `${observedRuntime.reason || '系统已获取真实运行成功证据。'} 但 completeness gate 仍阻断发布：${dedupedBlockedReasons.join('；')}`
          : observedRuntime.reason || result.reason || null,
        submitEvidence,
        queryEvidence,
        businessRecordEvidence: hasBusinessRecordEvidence,
        usableEndpointCount,
        checkedEndpointCount: endpointChecks.length,
        completenessScore: flowModel?.verificationState.completenessScore || null,
        publishRisk: flowModel?.verificationState.publishRisk || null,
        blockedReasons: dedupedBlockedReasons,
        probeSummary: result.probeSummary || null,
        probeAttempts: Array.isArray(result.probeAttempts) ? result.probeAttempts : [],
        fieldProbeSummary: result.fieldProbeSummary || null,
        fieldProbeResults: Array.isArray(result.fieldProbeResults) ? result.fieldProbeResults : [],
      };
    });

    return {
      evidenceSource: 'runtime_validation_summary_with_flow_model_gate',
      candidateFlowCount: input.validationResults.length,
      passedFlowCodes,
      partialFlowCodes,
      failedFlowCodes,
      processFindings,
      notes: [
        passedFlowCodes.length > 0
          ? `已有 ${passedFlowCodes.length} 个流程同时通过运行验证与 completeness gate。`
          : '当前没有流程同时通过运行验证与 completeness gate。',
        partialFlowCodes.length > 0
          ? `仍有 ${partialFlowCodes.length} 个流程只有部分证据，或仍被 completeness gate 阻断。`
          : '没有处于部分证据状态的流程。',
      ],
    };
  }

  private mergeRuntimeIssues(
    existing: BootstrapVerificationIssue[],
    result: {
      processCode: string;
      overall: string;
      failureType?: string;
      reason?: string;
    },
    blockedReasons: string[],
  ) {
    const next = [...existing];
    if (result.overall === 'passed') {
      for (const reason of blockedReasons) {
        next.push({
          issueId: `runtime:${result.processCode}:blocked:${reason}`,
          severity: 'high',
          category: 'runtime',
          message: reason,
        });
      }
      return this.dedupeIssues(next);
    }
    next.push({
      issueId: `runtime:${result.processCode}:${result.failureType || result.overall}`,
      severity: result.overall === 'failed' ? 'high' : 'medium',
      category: 'runtime',
      message: result.reason || (result.overall === 'failed' ? '运行期验证失败' : '运行期只有部分证据'),
    });
    for (const reason of blockedReasons) {
      next.push({
        issueId: `runtime:${result.processCode}:blocked:${reason}`,
        severity: 'high',
        category: 'runtime',
        message: reason,
      });
    }
    return this.dedupeIssues(next);
  }

  private dedupeIssues(issues: BootstrapVerificationIssue[]) {
    const seen = new Set<string>();
    const deduped: BootstrapVerificationIssue[] = [];
    for (const issue of issues) {
      const key = `${issue.issueId}::${issue.message}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      deduped.push(issue);
    }
    return deduped;
  }

  private roundScore(value: number) {
    return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
  }

  private buildFieldContractPatches(
    flowModel: BootstrapFlowModelArtifact | undefined,
    result: {
      submit?: unknown;
      query?: unknown;
      runtimeFieldContracts?: BootstrapRuntimeFieldContractArtifact[];
      declaredFieldCoverage?: Array<Record<string, any>>;
      fieldProbeResults?: Array<Record<string, any>>;
    },
  ): BootstrapRuntimePatchArtifact['fieldPatches'] {
    if (!flowModel) {
      return [];
    }

    const runtimeContracts = this.extractRuntimeFieldContracts(result);
    const runtimeContractByIdentity = this.buildRuntimeContractIdentityIndex(runtimeContracts);
    const conflictingDomBindingFieldKeys = this.resolveConflictingDomBindingFieldKeys(flowModel, runtimeContracts);
    const filledCoverageKeys = new Set(
      (Array.isArray(result.declaredFieldCoverage) ? result.declaredFieldCoverage : [])
        .filter((item) => item?.runtimeCandidateOnly !== true && item?.filled === true)
        .map((item) => String(item?.fieldKey || '').trim())
        .filter(Boolean),
    );
    const fieldProbeByFieldKey = this.buildFieldProbeResultIndex(result.fieldProbeResults);

    return flowModel.fieldSemantics
      .filter((field) => this.requiresRuntimeFieldContract(field.role) && field.contractStatus === 'semantic_only')
      .map((field) => {
        const fieldProbe = fieldProbeByFieldKey.get(field.fieldKey);
        if (fieldProbe && !this.isFieldProbeResultStronglyVerified(fieldProbe)) {
          return null;
        }
        const matchedRuntimeBinding = this.findRuntimeContractForField(runtimeContractByIdentity, field)
          || this.extractRuntimeContractFromFieldProbe(fieldProbe, field.fieldKey);
        const hasDomBindingConflict = conflictingDomBindingFieldKeys.has(field.fieldKey);
        const runtimeBinding = this.removeConflictingDomEvidence(
          matchedRuntimeBinding,
          hasDomBindingConflict,
        );
        const coverageFilled = filledCoverageKeys.has(field.fieldKey) && !hasDomBindingConflict;

        const coverage = Array.isArray(result.declaredFieldCoverage)
          ? result.declaredFieldCoverage.find((item) => String(item?.fieldKey || '').trim() === field.fieldKey)
          : undefined;
        const coverageEvidence = Array.isArray(coverage?.evidence)
          ? coverage?.evidence
              .map((item) => String(item || '').trim())
              .filter(Boolean)
          : [];
        const runtimeSystemDerived = coverageEvidence.includes('runtime_system_derived');
        const runtimeReadonly = coverageEvidence.includes('runtime_readonly');
        const fallbackContractEvidence = [
          ...(coverageEvidence.includes('runtime_filled_field') ? ['dom_binding' as const] : []),
          ...(runtimeSystemDerived ? ['system_derived' as const] : []),
          ...(runtimeReadonly ? ['readonly' as const] : []),
        ];
        const coverageRuntimeBinding = coverageFilled && fallbackContractEvidence.length > 0
          ? {
              fieldKey: field.fieldKey,
              source: 'filled_fields' as const,
              evidence: fallbackContractEvidence,
              filled: true,
            }
          : null;
      const runtimeBindingPublishable = this.isRuntimeFieldContractPublishable(runtimeBinding);
      const coveragePublishable = Boolean(
        coverageRuntimeBinding
        && (fallbackContractEvidence.includes('system_derived') || fallbackContractEvidence.includes('readonly')),
      );
        if (!runtimeBindingPublishable && !coveragePublishable) {
          return null;
        }

        return {
          fieldKey: field.fieldKey,
          action: 'reclassify' as const,
          changes: {
            contractStatus: 'runtime_verified' as const,
            contractEvidence: runtimeBindingPublishable && runtimeBinding?.evidence?.length
              ? runtimeBinding.evidence
              : fallbackContractEvidence,
            runtimeBinding: runtimeBindingPublishable ? runtimeBinding : coverageRuntimeBinding,
            interactionProtocol: this.resolveRuntimeFieldInteractionProtocol(runtimeBinding, coverage, fieldProbe),
            readbackProtocol: this.resolveRuntimeFieldReadbackProtocol(runtimeBinding, coverage, fieldProbe),
            interactionDigest: this.extractInteractionDigest(runtimeBinding),
            role: runtimeSystemDerived
              ? 'system_derived'
              : runtimeReadonly
                ? 'readonly'
                : undefined,
            editable: runtimeSystemDerived || runtimeReadonly ? false : undefined,
            expectedRuntimeLearning: [],
            sourceEvidenceRefs: [
              ...(field.sourceEvidenceRefs || []),
              runtimeBinding ? `runtime_patch:${runtimeBinding.source}` : 'runtime_patch:declared_field_coverage',
              ...(runtimeSystemDerived ? ['runtime_patch:runtime_system_derived'] : []),
              ...(runtimeReadonly ? ['runtime_patch:runtime_readonly'] : []),
            ],
          },
        };
      })
      .filter((patch): patch is NonNullable<typeof patch> => Boolean(patch));
  }

  private resolveConflictingDomBindingFieldKeys(
    flowModel: BootstrapFlowModelArtifact | undefined,
    runtimeContracts: RuntimeFieldContract[],
  ) {
    if (!flowModel || runtimeContracts.length === 0) {
      return new Set<string>();
    }

    const declaredFields = (flowModel.fieldSemantics || [])
      .filter((field) => this.requiresRuntimeFieldContract(field.role))
      .map((field) => ({
        fieldKey: String(field.fieldKey || '').trim(),
        identities: this.getDeclaredFieldIdentities(field),
      }))
      .filter((field) => field.fieldKey && field.identities.length > 0);
    if (declaredFields.length === 0) {
      return new Set<string>();
    }

    const ownersByBinding = new Map<string, Set<string>>();
    for (const contract of runtimeContracts) {
      if (this.hasStrongRuntimeContractEvidence(contract)) {
        continue;
      }
      if (!Array.isArray(contract.evidence) || !contract.evidence.includes('dom_binding')) {
        continue;
      }
      const bindingKey = this.normalizeDomBindingKey(contract);
      if (!bindingKey) {
        continue;
      }
      const contractIdentities = this.getRuntimeContractIdentities(contract);
      const matchedFieldKeys = declaredFields
        .filter((field) => this.identitiesIntersect(field.identities, contractIdentities))
        .map((field) => field.fieldKey);
      if (matchedFieldKeys.length === 0) {
        continue;
      }
      const owners = ownersByBinding.get(bindingKey) || new Set<string>();
      for (const fieldKey of matchedFieldKeys) {
        owners.add(fieldKey);
      }
      ownersByBinding.set(bindingKey, owners);
    }

    const conflicts = new Set<string>();
    for (const owners of ownersByBinding.values()) {
      if (owners.size <= 1) {
        continue;
      }
      for (const fieldKey of owners) {
        conflicts.add(fieldKey);
      }
    }
    return conflicts;
  }

  private buildRuntimeContractIdentityIndex(
    runtimeContracts: RuntimeFieldContract[],
  ) {
    const index = new Map<string, RuntimeFieldContract[]>();
    for (const contract of runtimeContracts) {
      for (const identity of this.getRuntimeContractIdentities(contract)) {
        const existing = index.get(identity) || [];
        existing.push(contract);
        index.set(identity, existing);
      }
    }
    return index;
  }

  private findRuntimeContractForField(
    runtimeContractByIdentity: Map<string, RuntimeFieldContract[]>,
    field: BootstrapFlowModelArtifact['fieldSemantics'][number],
  ) {
    const identities = this.getDeclaredFieldIdentities(field);
    const candidates = identities.flatMap((identity) => runtimeContractByIdentity.get(identity) || []);
    if (candidates.length > 0) {
      return this.selectBestRuntimeContract(candidates);
    }

    const fuzzyCandidates: RuntimeFieldContract[] = [];
    for (const [identity, contracts] of runtimeContractByIdentity.entries()) {
      if (identities.some((candidate) => runtimeFieldIdentitiesMatch(candidate, identity))) {
        fuzzyCandidates.push(...contracts);
      }
    }
    return this.selectBestRuntimeContract(fuzzyCandidates);
  }

  private selectBestRuntimeContract(
    contracts: RuntimeFieldContract[],
  ): RuntimeFieldContract | undefined {
    const deduped = this.dedupeRuntimeContracts(contracts);
    return deduped.find((contract) => this.isRuntimeFieldContractPublishable(contract))
      || deduped[0];
  }

  private dedupeRuntimeContracts(
    contracts: RuntimeFieldContract[],
  ) {
    const seen = new Set<string>();
    const deduped: RuntimeFieldContract[] = [];
    for (const contract of contracts) {
      const key = [
        String(contract.fieldKey || '').trim(),
        String(contract.selector || '').trim(),
        String(contract.id || '').trim(),
        String(contract.name || '').trim(),
        String(contract.requestFieldName || '').trim(),
      ].join('::');
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      deduped.push(contract);
    }
    return deduped;
  }

  private getDeclaredFieldIdentities(
    field: BootstrapFlowModelArtifact['fieldSemantics'][number],
  ) {
    return [
      field.fieldKey,
      field.label,
    ]
      .flatMap((value) => this.expandFieldIdentities(value))
      .filter(Boolean);
  }

  private getRuntimeContractIdentities(contract: BootstrapRuntimeFieldContractArtifact) {
    return [
      contract.fieldKey,
      contract.label,
      contract.id,
      contract.name,
      contract.selector,
      contract.requestFieldName,
      contract.placeholder,
    ]
      .flatMap((value) => this.expandFieldIdentities(value))
      .filter(Boolean);
  }

  private identitiesIntersect(left: string[], right: string[]) {
    return left.some((leftIdentity) =>
      right.some((rightIdentity) => runtimeFieldIdentitiesMatch(leftIdentity, rightIdentity)));
  }

  private expandFieldIdentities(value: unknown) {
    return expandRuntimeFieldIdentityAliases(value);
  }

  private normalizeDomBindingKey(contract: BootstrapRuntimeFieldContractArtifact) {
    const selector = String(contract.selector || '').replace(/\s+/g, ' ').trim();
    if (selector) {
      return `selector:${selector}`;
    }
    const id = String(contract.id || '').trim();
    if (id) {
      return `id:${id}`;
    }
    const name = String(contract.name || '').trim();
    if (name) {
      return `name:${name}`;
    }
    return '';
  }

  private removeConflictingDomEvidence(
    contract: RuntimeFieldContract | undefined,
    hasConflict: boolean,
  ): RuntimeFieldContract | undefined {
    if (!contract || !hasConflict) {
      return contract;
    }

    const evidence = (contract.evidence || []).filter((item) => item !== 'dom_binding');
    return {
      ...contract,
      selector: undefined,
      id: undefined,
      name: undefined,
      placeholder: undefined,
      evidence,
    };
  }

  private applyFieldPatches(
    fields: BootstrapFlowModelArtifact['fieldSemantics'],
    fieldPatches: BootstrapRuntimePatchArtifact['fieldPatches'],
  ): BootstrapFlowModelArtifact['fieldSemantics'] {
    const patchByFieldKey = new Map(fieldPatches.map((patch) => [patch.fieldKey, patch]));

    return fields.map((field) => {
      const patch = patchByFieldKey.get(field.fieldKey);
      if (!patch) {
        return field;
      }

      const nextEvidence = Array.isArray(patch.changes.contractEvidence)
        ? this.dedupeEvidence([
          ...(field.contractEvidence || []),
          ...patch.changes.contractEvidence,
        ])
        : field.contractEvidence;

      return {
        ...field,
        role: patch.changes.role || field.role,
        editable: typeof patch.changes.editable === 'boolean'
          ? patch.changes.editable
          : field.editable,
        contractStatus: patch.changes.contractStatus || field.contractStatus,
        contractEvidence: nextEvidence,
        interactionProtocol: patch.changes.interactionProtocol || field.interactionProtocol,
        readbackProtocol: patch.changes.readbackProtocol || field.readbackProtocol,
        interactionDigest: patch.changes.interactionDigest === undefined
          ? field.interactionDigest
          : patch.changes.interactionDigest,
        expectedRuntimeLearning: Array.isArray(patch.changes.expectedRuntimeLearning)
          ? patch.changes.expectedRuntimeLearning
          : field.expectedRuntimeLearning,
        runtimeBinding: patch.changes.runtimeBinding === undefined
          ? field.runtimeBinding
          : patch.changes.runtimeBinding,
        sourceEvidenceRefs: Array.isArray(patch.changes.sourceEvidenceRefs)
          ? this.dedupeStrings([
            ...(field.sourceEvidenceRefs || []),
            ...patch.changes.sourceEvidenceRefs,
          ])
          : field.sourceEvidenceRefs,
      };
    });
  }

  private isRuntimeFieldContractPublishable(contract?: RuntimeFieldContract | null) {
    if (!contract) {
      return false;
    }
    const evidence = Array.isArray(contract.evidence)
      ? contract.evidence.map((item) => String(item || '').trim()).filter(Boolean)
      : [];
    const status = String(contract.verificationStatus || '').trim();
    const truthLevel = String(contract.truthLevel || '').trim();
    return contract.readbackVerified === true
      || status === 'readback_verified'
      || status === 'business_verified'
      || status === 'system_resolved'
      || truthLevel === 'readback_verified'
      || truthLevel === 'business_verified'
      || evidence.includes('readback_verified')
      || evidence.includes('system_derived')
      || evidence.includes('readonly');
  }

  private requiresRuntimeFieldContract(role: unknown) {
    const normalized = String(role || '').trim().toLowerCase();
    if (!normalized) {
      return true;
    }
    return normalized === 'applicant_input'
      || normalized === 'attachment'
      || normalized === 'picker'
      || normalized === 'subtable_input'
      || normalized === 'user_input';
  }

  private buildRuntimeFieldProtocolIndex(runtimeContracts: RuntimeFieldContract[]) {
    return runtimeContracts
      .map((contract) => {
        const fieldKey = String(contract.fieldKey || '').trim();
        if (!fieldKey) {
          return null;
        }
        return {
          fieldKey,
          interactionProtocol: this.resolveRuntimeFieldInteractionProtocol(contract, undefined, undefined),
          readbackProtocol: this.resolveRuntimeFieldReadbackProtocol(contract, undefined, undefined),
        };
      })
      .filter((item): item is {
        fieldKey: string;
        interactionProtocol: RuntimeFieldInteractionProtocol;
        readbackProtocol: RuntimeFieldReadbackProtocol;
      } => Boolean(item));
  }

  private collectRuntimeFieldProtocols(fieldPatches: BootstrapRuntimePatchArtifact['fieldPatches']) {
    return (fieldPatches || [])
      .map((patch) => ({
        fieldKey: patch.fieldKey,
        interactionProtocol: patch.changes.interactionProtocol || null,
        readbackProtocol: patch.changes.readbackProtocol || null,
      }))
      .filter((item) => Boolean(item.interactionProtocol || item.readbackProtocol));
  }

  private collectRuntimeInteractionDigests(fieldPatches: BootstrapRuntimePatchArtifact['fieldPatches']) {
    return (fieldPatches || [])
      .map((patch) => {
        const fieldKey = String(patch.fieldKey || '').trim();
        const digest = this.asRecord(patch.changes.interactionDigest);
        if (!fieldKey || !digest || Object.keys(digest).length === 0) {
          return null;
        }
        return {
          fieldKey,
          digest,
        };
      })
      .filter((item): item is {
        fieldKey: string;
        digest: Record<string, any>;
      } => Boolean(item));
  }

  private resolveRuntimeFieldInteractionProtocol(
    runtimeBinding: RuntimeFieldContract | undefined,
    coverage: Record<string, any> | undefined,
    fieldProbe: Record<string, any> | undefined,
  ): RuntimeFieldInteractionProtocol {
    const explicit = String(runtimeBinding?.interactionProtocol || '').trim();
    if (this.isRuntimeFieldInteractionProtocol(explicit)) {
      return explicit as RuntimeFieldInteractionProtocol;
    }
    const fromProbe = String(fieldProbe?.interactionProtocol || '').trim();
    if (this.isRuntimeFieldInteractionProtocol(fromProbe)) {
      return fromProbe as RuntimeFieldInteractionProtocol;
    }
    const fromCoverage = String(coverage?.interactionProtocol || '').trim();
    if (this.isRuntimeFieldInteractionProtocol(fromCoverage)) {
      return fromCoverage as RuntimeFieldInteractionProtocol;
    }
    const evidence = Array.isArray(runtimeBinding?.evidence)
      ? runtimeBinding.evidence
      : [];
    const controlFamily = String(runtimeBinding?.controlFamily || fieldProbe?.controlFamily || coverage?.controlFamily || '').trim();
    const probeStrategy = String(runtimeBinding?.probeStrategy || fieldProbe?.strategyTried || coverage?.probeStrategy || '').trim();
    const role = String(coverage?.role || fieldProbe?.role || '').trim();
    const pickerType = String(coverage?.pickerType || '').trim();
    if (evidence.includes('system_derived') || controlFamily === 'system_derived' || role === 'system_derived') {
      return 'system_derived';
    }
    if (evidence.includes('readonly') || controlFamily === 'readonly' || role === 'readonly') {
      return 'readonly';
    }
    if (evidence.includes('upload_binding') || controlFamily === 'file' || probeStrategy === 'upload_attach') {
      return 'file_attachment';
    }
    if (controlFamily === 'picker' || pickerType || probeStrategy === 'picker_select' || role === 'picker') {
      return 'picker_dialog';
    }
    if (controlFamily === 'date' || probeStrategy === 'date_input' || probeStrategy === 'date_pick') {
      return 'date_with_format';
    }
    if (controlFamily === 'select' || controlFamily === 'radio' || controlFamily === 'checkbox' || probeStrategy === 'choice_click') {
      return 'choice_group';
    }
    if (controlFamily === 'table_cell' || role === 'subtable_input' || probeStrategy === 'subtable_row') {
      return 'table_cell';
    }
    return 'direct_input';
  }

  private resolveRuntimeFieldReadbackProtocol(
    runtimeBinding: RuntimeFieldContract | undefined,
    coverage: Record<string, any> | undefined,
    fieldProbe: Record<string, any> | undefined,
  ): RuntimeFieldReadbackProtocol {
    const explicit = String(runtimeBinding?.readbackProtocol || '').trim();
    if (this.isRuntimeFieldReadbackProtocol(explicit)) {
      return explicit as RuntimeFieldReadbackProtocol;
    }
    const fromProbe = String(fieldProbe?.readbackProtocol || '').trim();
    if (this.isRuntimeFieldReadbackProtocol(fromProbe)) {
      return fromProbe as RuntimeFieldReadbackProtocol;
    }
    const fromCoverage = String(coverage?.readbackProtocol || '').trim();
    if (this.isRuntimeFieldReadbackProtocol(fromCoverage)) {
      return fromCoverage as RuntimeFieldReadbackProtocol;
    }
    const evidence = Array.isArray(runtimeBinding?.evidence)
      ? runtimeBinding.evidence
      : [];
    const controlFamily = String(runtimeBinding?.controlFamily || fieldProbe?.controlFamily || coverage?.controlFamily || '').trim();
    const verifyStrategy = String(runtimeBinding?.verifyStrategy || fieldProbe?.verifyStrategy || '').trim();
    if (evidence.includes('system_derived') || controlFamily === 'system_derived' || verifyStrategy === 'system_state') {
      return 'system_state';
    }
    if (evidence.includes('readonly') || controlFamily === 'readonly' || verifyStrategy === 'none') {
      return 'none';
    }
    if (evidence.includes('upload_binding') || controlFamily === 'file' || verifyStrategy === 'uploaded_listing') {
      return 'structured_value';
    }
    if (controlFamily === 'select' || controlFamily === 'radio' || controlFamily === 'checkbox' || verifyStrategy === 'choice_state') {
      return 'structured_choice';
    }
    if (controlFamily === 'date') {
      return 'structured_value';
    }
    if (verifyStrategy === 'hidden_value') {
      return 'hidden_value';
    }
    if (verifyStrategy === 'business_query') {
      return 'business_query';
    }
    return 'structured_value';
  }

  private isRuntimeFieldInteractionProtocol(value: string) {
    return [
      'direct_input',
      'date_with_format',
      'picker_dialog',
      'choice_group',
      'table_cell',
      'file_attachment',
      'readonly',
      'system_derived',
      'unknown',
    ].includes(value);
  }

  private isRuntimeFieldReadbackProtocol(value: string) {
    return [
      'structured_value',
      'structured_choice',
      'structured_toggle',
      'hidden_value',
      'business_query',
      'system_state',
      'none',
    ].includes(value);
  }

  private countRelevantSemanticOnlyFields(
    flowModel: BootstrapFlowModelArtifact | undefined,
    resolvedFieldKeys: Set<string>,
  ) {
    if (!flowModel) {
      return 0;
    }
    return flowModel.fieldSemantics.filter((field) =>
      this.requiresRuntimeFieldContract(field.role)
      && field.contractStatus === 'semantic_only'
      && !resolvedFieldKeys.has(field.fieldKey),
    ).length;
  }

  private resolveUnfilledDeclaredFields(
    declaredFieldCoverage: Array<Record<string, any>> | undefined,
    resolvedFieldKeys?: Set<string>,
  ) {
    if (!Array.isArray(declaredFieldCoverage) || declaredFieldCoverage.length === 0) {
      return [];
    }
    return declaredFieldCoverage.filter((item) =>
      String(item?.fieldKey || '').trim()
      && !(resolvedFieldKeys?.has(String(item?.fieldKey || '').trim()) || false)
      && item?.runtimeCandidateOnly !== true
      && item?.generated === true
      && item?.filled !== true,
    );
  }

  private collectRuntimeResolvedFieldKeys(
    flowModel: BootstrapFlowModelArtifact | undefined,
    fieldProbeResults: Array<Record<string, any>> | undefined,
    explicitResolvedFieldKeys?: Set<string>,
  ) {
    const resolved = new Set<string>(explicitResolvedFieldKeys || []);

    for (const field of flowModel?.fieldSemantics || []) {
      const fieldKey = String(field?.fieldKey || '').trim();
      if (!fieldKey) {
        continue;
      }
      if (!this.hasStrongResolvedFlowFieldEvidence(field)) {
        continue;
      }
      resolved.add(fieldKey);
    }

    for (const fieldProbe of fieldProbeResults || []) {
      const fieldKey = String(fieldProbe?.fieldKey || '').trim();
      if (!fieldKey) {
        continue;
      }
      if (this.isFieldProbeResultStronglyVerified(fieldProbe)) {
        resolved.add(fieldKey);
      }
    }

    return resolved;
  }

  private resolveUnverifiedFieldProbeResults(
    fieldProbeResults: Array<Record<string, any>> | undefined,
    resolvedFieldKeys?: Set<string>,
  ) {
    if (!Array.isArray(fieldProbeResults) || fieldProbeResults.length === 0) {
      return [];
    }
    return fieldProbeResults.filter((item) => {
      const fieldKey = String(item?.fieldKey || '').trim();
      if (!fieldKey) {
        return false;
      }
      if (resolvedFieldKeys?.has(fieldKey)) {
        return false;
      }
      return !this.isFieldProbeResultStronglyVerified(item);
    });
  }

  private hasStrongResolvedFlowFieldEvidence(
    field: BootstrapFlowModelArtifact['fieldSemantics'][number] | undefined,
  ) {
    if (!field || String(field.contractStatus || '').trim() !== 'runtime_verified') {
      return false;
    }

    const contractEvidence = this.normalizeEvidence(Array.isArray(field.contractEvidence) ? field.contractEvidence : []);
    const runtimeBinding = this.asRecord(field.runtimeBinding);
    const runtimeBindingEvidence = this.normalizeEvidence(Array.isArray(runtimeBinding.evidence) ? runtimeBinding.evidence : []);
    const verificationStatus = String(runtimeBinding.verificationStatus || '').trim();
    const truthLevel = String(runtimeBinding.truthLevel || '').trim();

    const readbackVerified = runtimeBinding.readbackVerified === true
      || verificationStatus === 'readback_verified'
      || verificationStatus === 'business_verified'
      || truthLevel === 'readback_verified'
      || truthLevel === 'business_verified'
      || contractEvidence.includes('readback_verified')
      || runtimeBindingEvidence.includes('readback_verified');
    const businessVerified = verificationStatus === 'business_verified'
      || truthLevel === 'business_verified';
    const systemResolved = verificationStatus === 'system_resolved'
      || contractEvidence.includes('system_derived')
      || runtimeBindingEvidence.includes('system_derived');
    const readonlyResolved = contractEvidence.includes('readonly')
      || runtimeBindingEvidence.includes('readonly');

    return Boolean(
      readbackVerified
      || businessVerified
      || systemResolved
      || readonlyResolved,
    );
  }

  private isFieldProbeResultStronglyVerified(fieldProbe: Record<string, any> | undefined) {
    if (!fieldProbe || typeof fieldProbe !== 'object') {
      return false;
    }
    const status = String(fieldProbe.probeStatus || '').trim();
    if (status === 'verified') {
      return true;
    }

    const contract = this.asRecord(fieldProbe.contract);
    const writeContract = this.asRecord(fieldProbe.writeContract);
    const readbackContract = this.asRecord(fieldProbe.readbackContract);
    const evidence = this.normalizeEvidence([
      ...(Array.isArray(fieldProbe.evidence) ? fieldProbe.evidence : []),
      ...(Array.isArray(contract.evidence) ? contract.evidence : []),
    ]);

    const contractReadbackVerified = contract.readbackVerified === true
      || String(contract.verificationStatus || '').trim() === 'readback_verified'
      || String(contract.verificationStatus || '').trim() === 'business_verified'
      || String(contract.truthLevel || '').trim() === 'readback_verified'
      || String(contract.truthLevel || '').trim() === 'business_verified'
      || evidence.includes('readback_verified');
    const businessVerified = fieldProbe.businessVerified === true
      || String(contract.verificationStatus || '').trim() === 'business_verified'
      || String(contract.truthLevel || '').trim() === 'business_verified';
    const requestVerified = fieldProbe.requestVerified === true
      || evidence.includes('request_binding');
    const systemResolved = fieldProbe.systemResolved === true
      || evidence.includes('system_derived')
      || String(contract.verificationStatus || '').trim() === 'system_resolved';
    const readonlyResolved = fieldProbe.readonlyResolved === true
      || evidence.includes('readonly');

    return Boolean(
      contractReadbackVerified
      || businessVerified
      || systemResolved
      || readonlyResolved
      || (requestVerified && businessVerified)
    );
  }

  private hasStrongRuntimeContractEvidence(contract: RuntimeFieldContract | undefined) {
    if (!contract) {
      return false;
    }
    const evidence = this.normalizeEvidence(contract.evidence || []);
    const verificationStatus = String(contract.verificationStatus || '').trim();
    const truthLevel = String(contract.truthLevel || '').trim();
    return contract.readbackVerified === true
      || verificationStatus === 'readback_verified'
      || verificationStatus === 'business_verified'
      || verificationStatus === 'system_resolved'
      || truthLevel === 'readback_verified'
      || truthLevel === 'business_verified'
      || evidence.includes('readback_verified')
      || evidence.includes('system_derived')
      || evidence.includes('readonly');
  }

  private normalizeEvidence(values: unknown[]) {
    return values
      .map((value) => String(value || '').trim())
      .filter(Boolean);
  }

  private buildFieldProbeResultIndex(fieldProbeResults: Array<Record<string, any>> | undefined) {
    const index = new Map<string, Record<string, any>>();
    if (!Array.isArray(fieldProbeResults)) {
      return index;
    }
    for (const result of fieldProbeResults) {
      const fieldKey = String(result?.fieldKey || '').trim();
      if (fieldKey) {
        index.set(fieldKey, result);
      }
    }
    return index;
  }

  private extractRuntimeContractFromFieldProbe(
    fieldProbe: Record<string, any> | undefined,
    fallbackFieldKey: string,
  ): RuntimeFieldContract | undefined {
    if (!this.isFieldProbeResultStronglyVerified(fieldProbe)) {
      return undefined;
    }

    const contract = this.asRecord(fieldProbe?.contract);
    const evidence = this.dedupeStrings([
      ...(Array.isArray(contract.evidence) ? contract.evidence : []),
      ...(Array.isArray(fieldProbe?.evidence) ? fieldProbe.evidence : []),
      ...(fieldProbe?.requestVerified === true || fieldProbe?.requestBound === true ? ['request_binding'] : []),
      ...(Array.isArray(fieldProbe?.optionBindings) && fieldProbe.optionBindings.length > 0 ? ['option_binding', 'request_binding'] : []),
      ...(fieldProbe?.readbackVerified === true || fieldProbe?.businessVerified === true ? ['readback_verified'] : []),
      ...(String(fieldProbe?.controlFamily || '').trim() === 'file' ? ['upload_binding'] : []),
    ]) as RuntimeFieldContract['evidence'];
    const verificationStatus = String(contract.verificationStatus || '').trim()
      || (fieldProbe?.businessVerified === true
        ? 'business_verified'
        : fieldProbe?.readbackVerified === true
          ? 'readback_verified'
          : fieldProbe?.requestVerified === true || fieldProbe?.requestBound === true
            ? 'request_verified'
            : '');
    const truthLevel = String(contract.truthLevel || '').trim()
      || (fieldProbe?.businessVerified === true
        ? 'business_verified'
        : fieldProbe?.readbackVerified === true
          ? 'readback_verified'
          : '');

    const candidate = normalizeRuntimeFieldContract({
      ...contract,
      fieldKey: String(contract.fieldKey || fieldProbe?.fieldKey || fallbackFieldKey || '').trim(),
      label: String(contract.label || fieldProbe?.label || '').trim() || undefined,
      controlFamily: String(contract.controlFamily || fieldProbe?.controlFamily || '').trim() || undefined,
      selector: String(contract.selector || fieldProbe?.selector || '').trim() || undefined,
      requestFieldName: String(contract.requestFieldName || fieldProbe?.requestFieldName || '').trim() || undefined,
      requestedValue: contract.requestedValue ?? fieldProbe?.requestedValue,
      readbackValue: contract.readbackValue ?? fieldProbe?.readbackValue,
      readbackVerified: contract.readbackVerified ?? fieldProbe?.readbackVerified ?? fieldProbe?.businessVerified ?? undefined,
      options: Array.isArray(contract.options)
        ? contract.options
        : Array.isArray(fieldProbe?.optionBindings)
          ? fieldProbe.optionBindings
          : undefined,
      verificationStatus: verificationStatus || undefined,
      truthLevel: truthLevel || undefined,
      interactionProtocol: String(contract.interactionProtocol || fieldProbe?.interactionProtocol || '').trim() || undefined,
      readbackProtocol: String(contract.readbackProtocol || fieldProbe?.readbackProtocol || '').trim() || undefined,
      probeStrategy: String(contract.probeStrategy || fieldProbe?.strategyTried || '').trim() || undefined,
      verifyStrategy: String(contract.verifyStrategy || fieldProbe?.verifyStrategy || '').trim() || undefined,
      source: String(contract.source || '').trim() || 'field_outcomes',
      filled: contract.filled ?? (fieldProbe?.outcomeState === 'filled' || fieldProbe?.outcomeState === 'upload_attached' ? true : undefined),
      evidence,
    });

    return candidate && this.isRuntimeFieldContractPublishable(candidate)
      ? candidate
      : undefined;
  }

  private computeFieldCoverageScore(fields: BootstrapFlowModelArtifact['fieldSemantics']) {
    const relevantFields = fields.filter((field) => this.requiresRuntimeFieldContract(field.role));
    if (relevantFields.length === 0) {
      return 0.42;
    }

    const total = relevantFields.reduce((sum, field) => {
      const base = field.controlType === 'unknown' ? 0.45 : field.confidence;
      const contractBoost = field.contractStatus === 'runtime_verified' ? 0.12 : 0;
      return sum + Math.min(1, base + contractBoost);
    }, 0);

    return Math.min(1, Math.max(0.42, total / relevantFields.length));
  }

  private dedupeEvidence(
    evidence: Array<'dom_binding' | 'request_binding' | 'readback_verified' | 'format_verified' | 'option_binding' | 'upload_binding' | 'system_derived' | 'readonly'>,
  ) {
    return [...new Set(evidence)];
  }

  private dedupeStrings(values: string[]) {
    return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
  }

  private removeResolvedFieldContractIssues(
    issues: BootstrapVerificationIssue[],
    resolvedFieldKeys: Set<string>,
  ) {
    if (resolvedFieldKeys.size === 0) {
      return [...issues];
    }

    return issues.filter((issue) => {
      if (!issue.issueId.startsWith('field_contract:')) {
        return true;
      }
      const fieldKey = String(issue.fieldKey || issue.issueId.split(':')[1] || '').trim();
      return !resolvedFieldKeys.has(fieldKey);
    });
  }

  private removeTransientRuntimeIssues(
    issues: BootstrapVerificationIssue[],
  ) {
    return issues.filter((issue) =>
      issue.category !== 'runtime'
      && !String(issue.issueId || '').startsWith('runtime:'),
    );
  }

  private deriveObservedRuntimeResult(input: {
    overall: string;
    failureType?: string;
    reason?: string;
    submit?: unknown;
    businessRecordEvidence?: unknown;
  }) {
    if (input.overall === 'passed' && this.hasSuccessfulSubmit(input.submit)) {
      return {
        overall: 'passed' as const,
        failureType: undefined,
        reason: this.buildSuccessfulSubmitReason(input.submit),
      };
    }

    if (input.overall === 'failed') {
      return {
        overall: 'failed' as const,
        failureType: input.failureType,
        reason: input.reason,
      };
    }

    if (
      input.overall === 'partial'
      && this.hasSuccessfulSubmit(input.submit)
      && this.hasBusinessRecordEvidence(input.businessRecordEvidence, input.submit)
    ) {
      return {
        overall: 'passed' as const,
        failureType: undefined,
        reason: this.buildSuccessfulSubmitReason(input.submit),
      };
    }

    if (input.overall === 'passed') {
      return {
        overall: 'passed' as const,
        failureType: undefined,
        reason: input.reason,
      };
    }

    return {
      overall: 'partial' as const,
      failureType: input.failureType,
      reason: input.reason,
    };
  }

  private buildSuccessfulSubmitReason(submitResult: unknown) {
    const record = this.asRecord(submitResult);
    const submissionId = String(record.submissionId || '').trim();
    return submissionId
      ? `系统已自动实测通过，并捕获到真实提交成功证据（业务编号：${submissionId}）。`
      : '系统已自动实测通过，并捕获到真实提交成功证据。';
  }

  private hasBusinessRecordEvidence(evidence: unknown, submitResult: unknown) {
    const evidenceRecord = this.asRecord(evidence);
    return evidenceRecord.queryConfirmed === true
      || evidenceRecord.submitConfirmed === true;
  }

  private hasSuccessfulSubmit(submitResult: unknown) {
    const record = this.asRecord(submitResult);
    return record.success === true;
  }

  private extractInteractionDigest(contract: RuntimeFieldContract | Record<string, any> | null | undefined) {
    const record = this.asRecord(contract);
    const writeDiagnostics = this.asRecord(record.writeContract)?.interactionDiagnostics;
    const readbackDiagnostics = this.asRecord(record.readbackContract)?.interactionDiagnostics;
    const diagnostics = this.asRecord(writeDiagnostics) || this.asRecord(readbackDiagnostics);
    if (!diagnostics || Object.keys(diagnostics).length === 0) {
      return null;
    }

    const kind = String(diagnostics.kind || '').trim() || null;
    const strategy = String(diagnostics.strategy || '').trim() || null;
    const requestedChoices = Array.isArray(diagnostics.requestedChoices)
      ? diagnostics.requestedChoices.map((item) => String(item || '').trim()).filter(Boolean)
      : [];
    const inputFiles = Array.isArray(diagnostics.inputFiles)
      ? diagnostics.inputFiles.map((item) => String(item || '').trim()).filter(Boolean)
      : [];
    const choiceGroup = Array.isArray(diagnostics.choiceGroup)
      ? diagnostics.choiceGroup.slice(0, 10)
      : undefined;

    const digest = {
      kind,
      strategy,
      requestedChoices: requestedChoices.length > 0 ? requestedChoices : undefined,
      inputFiles: inputFiles.length > 0 ? inputFiles : undefined,
      requestFieldName: String(diagnostics.requestFieldName || '').trim() || undefined,
      postSetInputFiles: typeof diagnostics.postSetInputFiles === 'boolean'
        ? diagnostics.postSetInputFiles
        : undefined,
      choiceGroup,
    };

    return Object.values(digest).some((value) => value !== undefined && value !== null)
      ? digest
      : null;
  }

  private extractRuntimeFieldContracts(input: {
    submit?: unknown;
    query?: unknown;
    runtimeFieldContracts?: BootstrapRuntimeFieldContractArtifact[];
  }): RuntimeFieldContract[] {
    const directContracts = Array.isArray(input.runtimeFieldContracts)
      ? input.runtimeFieldContracts
      : [];
    if (directContracts.length > 0) {
      return directContracts
        .map((contract) => normalizeRuntimeFieldContract(contract))
        .filter((contract): contract is RuntimeFieldContract => Boolean(contract));
    }

    const extracted = extractPreflightValuesFromExecutionPayload(input.submit)
      || extractPreflightValuesFromExecutionPayload(input.query);
    if (!extracted) {
      return [];
    }

    return buildRuntimeFieldContractsFromPreflight(extracted)
      .filter((contract): contract is RuntimeFieldContract => Boolean(contract));
  }

  private asRecord(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, any>;
  }
}
