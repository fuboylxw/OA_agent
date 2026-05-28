import { Injectable } from '@nestjs/common';
import type {
  BootstrapCriticReportArtifact,
  BootstrapFlowModelArtifact,
  BootstrapRuntimeEvidence,
  BootstrapValidationDecision,
} from '../contracts/bootstrap-runtime.types';

@Injectable()
export class CriticAgent {
  evaluateRuntimeEvidence(input: {
    runtimeEvidence: BootstrapRuntimeEvidence;
    flowModels?: BootstrapFlowModelArtifact[];
  }): BootstrapValidationDecision {
    const criticReports = this.buildCriticReports(input);
    const publishableFlowCodes = criticReports
      .filter((report) => report.publishable)
      .map((report) => report.processCode);
    const blockedFlowCodes = criticReports
      .filter((report) => !report.publishable)
      .map((report) => report.processCode);

    if (publishableFlowCodes.length > 0 && blockedFlowCodes.length === 0) {
      return {
        decision: 'pass',
        publishable: true,
        reason: '所有候选流程均已通过运行验证与 completeness gate。',
        missingEvidence: criticReports
          .filter((report) => !report.publishable)
          .flatMap((report) => report.missingEvidence.map((issueId) => `flow:${report.processCode}:${issueId}`)),
        nextAction: 'publish_all_validated_flows',
        publishableFlowCodes,
        blockedFlowCodes,
        criticReports,
      };
    }

    if (publishableFlowCodes.length > 0 && blockedFlowCodes.length > 0) {
      return {
        decision: 'retry',
        publishable: false,
        reason: '当前批次仅部分流程通过真实运行验证。为避免部分发布造成伪可用，全部流程保持阻断并继续补齐验证。',
        missingEvidence: criticReports
          .filter((report) => !report.publishable)
          .flatMap((report) => report.missingEvidence.map((issueId) => `flow:${report.processCode}:${issueId}`)),
        nextAction: 'continue_runtime_validation',
        publishableFlowCodes: [],
        blockedFlowCodes,
        criticReports,
      };
    }

    const hasRecoverableFailure = input.runtimeEvidence.processFindings.some((finding) =>
      ['auth_failed', 'network_unreachable', 'endpoint_not_found'].includes(String(finding.failureType || '')),
    );
    const hasMediumOnlyGaps = criticReports.length > 0 && criticReports.every((report) => report.publishRisk !== 'high');
    return {
      decision: hasRecoverableFailure ? 'retry' : hasMediumOnlyGaps ? 'manual_review' : 'block',
      publishable: false,
      reason: hasRecoverableFailure
        ? '当前没有流程通过发布门禁，但仍存在可重试的运行期失败。'
        : hasMediumOnlyGaps
          ? '当前没有流程达到自动发布门槛，但主要问题为中风险 completeness 缺口，建议人工复核。'
          : '当前没有流程通过发布门禁，关键 completeness 缺口或运行失败仍未解决。',
      missingEvidence: criticReports.flatMap((report) => report.missingEvidence.map((issueId) => `flow:${report.processCode}:${issueId}`)),
      nextAction: hasRecoverableFailure ? 'continue_runtime_validation' : hasMediumOnlyGaps ? 'manual_review' : 'blocked',
      publishableFlowCodes: [],
      blockedFlowCodes,
      criticReports,
    };
  }

  evaluateRuntimeOutcome(input: {
    finalStatus: string;
    reason: string;
    publishedCount?: number;
    failedProcessCodes?: string[];
  }): BootstrapValidationDecision {
    if (input.finalStatus === 'PUBLISHED') {
      return {
        decision: 'pass',
        publishable: true,
        reason: input.reason,
        missingEvidence: [],
        nextAction: 'publish_runtime_contract',
      };
    }

    if (input.finalStatus === 'MANUAL_REVIEW') {
      return {
        decision: 'manual_review',
        publishable: false,
        reason: input.reason,
        missingEvidence: [],
        nextAction: 'manual_review',
      };
    }

    return {
      decision: 'block',
      publishable: false,
      reason: input.reason,
      missingEvidence: (input.failedProcessCodes || []).map((code) => `flow:${code}`),
      nextAction: 'blocked',
    };
  }

  private buildCriticReports(input: {
    runtimeEvidence: BootstrapRuntimeEvidence;
    flowModels?: BootstrapFlowModelArtifact[];
  }): BootstrapCriticReportArtifact[] {
    const flowModelByCode = new Map((input.flowModels || []).map((flowModel) => [flowModel.processCode, flowModel]));
    return input.runtimeEvidence.processFindings.map((finding) => {
      const flowModel = flowModelByCode.get(finding.processCode);
      const completenessScore = typeof finding.completenessScore === 'number'
        ? finding.completenessScore
        : flowModel?.verificationState.completenessScore
          ?? (finding.overall === 'passed' ? 1 : finding.overall === 'partial' ? 0.6 : 0.18);
      const publishRisk = finding.publishRisk
        || flowModel?.verificationState.publishRisk
        || (finding.overall === 'passed' ? 'low' : finding.overall === 'partial' ? 'medium' : 'high');
      const blockedReasons = Array.isArray(finding.blockedReasons)
        ? finding.blockedReasons.filter(Boolean)
        : [];
      const publishable = finding.overall === 'passed'
        && publishRisk !== 'high'
        && completenessScore >= 0.72
        && blockedReasons.length === 0;
      return {
        processCode: finding.processCode,
        processName: flowModel?.processName || finding.processCode,
        completenessScore,
        publishRisk,
        publishable,
        blockedReasons,
        missingEvidence: [
          ...blockedReasons.map((_, index) => `${finding.processCode}:blocked_reason:${index + 1}`),
          ...((flowModel?.verificationState.unresolvedItems || [])
            .filter((issue) => issue.severity === 'high')
            .map((issue) => issue.issueId)),
        ],
        unresolvedItems: flowModel?.verificationState.unresolvedItems || [],
        recommendedNextAction: publishable
          ? 'publish'
          : publishRisk === 'high'
            ? 'continue_runtime_validation'
            : 'manual_review',
      };
    });
  }
}
