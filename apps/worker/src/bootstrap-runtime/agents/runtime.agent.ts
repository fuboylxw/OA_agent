import { Injectable } from '@nestjs/common';
import {
  buildRuntimeFieldContractsFromPreflight,
  extractPreflightValuesFromExecutionPayload,
  normalizeRuntimeFieldContract,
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
      businessRecordEvidence?: Record<string, any>;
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
      const unfilledDeclaredFields = this.resolveUnfilledDeclaredFields(result.declaredFieldCoverage);
      const hasBusinessRecordEvidence = this.hasBusinessRecordEvidence(result.businessRecordEvidence, result.submit);
      const fieldPatches = this.buildFieldContractPatches(flowModel, result);
      const resolvedFieldKeys = new Set(
        fieldPatches
          .filter((patch) => patch.changes.contractStatus === 'runtime_verified')
          .map((patch) => patch.fieldKey),
      );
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
      if (unfilledDeclaredFields.length > 0) {
        blockedReasons.push(`仍有 ${unfilledDeclaredFields.length} 个声明字段未在初始化实测中确认填写成功`);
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
          },
        ],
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
          semanticOnlyFieldCount > 0
            ? `仍有 ${semanticOnlyFieldCount} 个字段缺少真实字段契约，后续 runtime probe 应优先学习这些字段的 DOM/请求绑定`
            : '当前字段契约未再检测到 semantic-only 缺口',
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

      const updated = flowModelByCode.get(flowModel.processCode) || flowModel;
      return {
        ...updated,
        fieldSemantics: nextFieldSemantics,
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
      businessRecordEvidence?: Record<string, any>;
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
      const unfilledDeclaredFields = this.resolveUnfilledDeclaredFields(result.declaredFieldCoverage);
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
      return next;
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
    },
  ): BootstrapRuntimePatchArtifact['fieldPatches'] {
    if (!flowModel) {
      return [];
    }

    const runtimeContracts = this.extractRuntimeFieldContracts(result);
    const runtimeContractByFieldKey = new Map(
      runtimeContracts.map((contract) => [contract.fieldKey, contract]),
    );
    const filledCoverageKeys = new Set(
      (Array.isArray(result.declaredFieldCoverage) ? result.declaredFieldCoverage : [])
        .filter((item) => item?.filled === true)
        .map((item) => String(item?.fieldKey || '').trim())
        .filter(Boolean),
    );

    return flowModel.fieldSemantics
      .filter((field) => this.requiresRuntimeFieldContract(field.role) && field.contractStatus === 'semantic_only')
      .map((field) => {
        const runtimeBinding = runtimeContractByFieldKey.get(field.fieldKey);
        const coverageFilled = filledCoverageKeys.has(field.fieldKey);
        if ((!runtimeBinding || runtimeBinding.evidence.length === 0) && !coverageFilled) {
          return null;
        }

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

        return {
          fieldKey: field.fieldKey,
          action: 'reclassify' as const,
          changes: {
            contractStatus: 'runtime_verified' as const,
            contractEvidence: runtimeBinding?.evidence?.length
              ? runtimeBinding.evidence
              : fallbackContractEvidence,
            runtimeBinding: runtimeBinding || coverageRuntimeBinding,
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

  private resolveUnfilledDeclaredFields(declaredFieldCoverage: Array<Record<string, any>> | undefined) {
    if (!Array.isArray(declaredFieldCoverage) || declaredFieldCoverage.length === 0) {
      return [];
    }
    return declaredFieldCoverage.filter((item) =>
      String(item?.fieldKey || '').trim()
      && item?.generated === true
      && item?.filled !== true,
    );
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
    evidence: Array<'dom_binding' | 'request_binding' | 'format_verified' | 'option_binding' | 'upload_binding' | 'system_derived' | 'readonly'>,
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
    if (evidenceRecord.hasBusinessRecord === true) {
      return true;
    }
    const recordIds = Array.isArray(evidenceRecord.recordIds)
      ? evidenceRecord.recordIds
      : [];
    if (recordIds.some((value) => String(value || '').trim())) {
      return true;
    }
    const submitRecord = this.asRecord(submitResult);
    const metadata = this.asRecord(submitRecord.metadata);
    return Boolean(
      String(submitRecord.submissionId || '').trim()
      || String(submitRecord.businessRecordId || '').trim()
      || String(submitRecord.recordId || '').trim()
      || String(metadata.submissionId || '').trim()
      || String(metadata.businessRecordId || '').trim()
      || String(metadata.recordId || '').trim()
    );
  }

  private hasSuccessfulSubmit(submitResult: unknown) {
    const record = this.asRecord(submitResult);
    return record.success === true;
  }

  private extractRuntimeFieldContracts(input: {
    submit?: unknown;
    query?: unknown;
    runtimeFieldContracts?: BootstrapRuntimeFieldContractArtifact[];
  }): BootstrapRuntimeFieldContractArtifact[] {
    const directContracts = Array.isArray(input.runtimeFieldContracts)
      ? input.runtimeFieldContracts
      : [];
    if (directContracts.length > 0) {
      return directContracts
        .map((contract) => normalizeRuntimeFieldContract(contract))
        .filter((contract): contract is BootstrapRuntimeFieldContractArtifact => Boolean(contract));
    }

    const extracted = extractPreflightValuesFromExecutionPayload(input.submit)
      || extractPreflightValuesFromExecutionPayload(input.query);
    if (!extracted) {
      return [];
    }

    return buildRuntimeFieldContractsFromPreflight(extracted)
      .filter((contract): contract is BootstrapRuntimeFieldContractArtifact => Boolean(contract));
  }

  private asRecord(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, any>;
  }
}
