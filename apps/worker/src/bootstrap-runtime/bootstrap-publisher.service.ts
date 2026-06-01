import { Injectable } from '@nestjs/common';
import {
  buildNetworkFieldExecutionContractsFromRuntimeContracts,
  normalizeRuntimeFieldContract,
  type RuntimeFieldContract,
} from '@uniflow/shared-types';
import type {
  BootstrapFlowExecutionContract,
  BootstrapFlowModelArtifact,
  BootstrapRuntimeContract,
  BootstrapRuntimeEvidenceLedgerItem,
  BootstrapValidationDecision,
} from './contracts/bootstrap-runtime.types';

@Injectable()
export class BootstrapPublisherService {
  buildRuntimeContract(input: {
    decision: BootstrapValidationDecision;
    validationResults: Array<{
      processCode: string;
      overall: string;
      failureType?: string;
      reason?: string;
      runtimeFieldContracts?: Array<Record<string, any>>;
      fieldContracts?: Array<Record<string, any>>;
      flowBlueprint?: Record<string, any> | null;
      fieldProbeSummary?: Record<string, any>;
      fieldProbeResults?: Array<Record<string, any>>;
      businessRecordEvidence?: Record<string, any>;
    }>;
    flowModels?: BootstrapFlowModelArtifact[];
  }): BootstrapRuntimeContract {
    const publishableFlowCodes = input.decision.publishable
      ? [...new Set(input.decision.publishableFlowCodes || [])]
      : [];
    const runtimeReachableFlowCodes = [...new Set(
      (input.decision.runtimeReachableFlowCodes && input.decision.runtimeReachableFlowCodes.length > 0)
        ? input.decision.runtimeReachableFlowCodes
        : publishableFlowCodes,
    )];
    const contractIncompleteFlowCodes = [...new Set(
      (input.decision.contractIncompleteFlowCodes && input.decision.contractIncompleteFlowCodes.length > 0)
        ? input.decision.contractIncompleteFlowCodes
        : [],
    )];
    const blockedFlowCodes = [...new Set(input.decision.blockedFlowCodes || [])];
    const flowModelByCode = new Map(
      (input.flowModels || []).map((flowModel) => [flowModel.processCode, flowModel] as const),
    );
    const flowExecutionContracts: BootstrapFlowExecutionContract[] = input.validationResults.map((result) => {
      const flowModel = flowModelByCode.get(result.processCode);
      const runtimeFieldContracts = this.resolveRuntimeFieldContracts(
        result.runtimeFieldContracts,
        flowModel,
      );
      const networkFieldContracts = buildNetworkFieldExecutionContractsFromRuntimeContracts(
        runtimeFieldContracts,
      );
      const businessRecordEvidence = this.asRecord(result.businessRecordEvidence);
      const learnedQueryRuntime = flowModel?.runtimeModel?.learnedQueryRuntime || null;
      const interactionDigests = this.collectInteractionDigests({
        runtimeFieldContracts,
        flowModel,
      });
      const fieldContracts = Array.isArray(result.fieldContracts) ? result.fieldContracts : null;
      const flowBlueprint = this.asRecord(result.flowBlueprint);
      const evidenceLedger = this.buildEvidenceLedger({
        runtimeFieldContracts,
        interactionDigests,
        learnedQueryRuntime,
        businessRecordEvidence,
      });
      const runtimeReachable = runtimeReachableFlowCodes.includes(result.processCode)
        || publishableFlowCodes.includes(result.processCode);
      const contractComplete = publishableFlowCodes.includes(result.processCode)
        || (
          runtimeReachable
          && !contractIncompleteFlowCodes.includes(result.processCode)
          && !blockedFlowCodes.includes(result.processCode)
        );

      return {
        processCode: result.processCode,
        processName: flowModel?.processName || result.processCode,
        accessMode: flowModel?.accessMode || 'unknown',
        publishable: publishableFlowCodes.includes(result.processCode),
        overall: result.overall,
        runtimeReachable,
        contractComplete,
        runtimeVerified: runtimeReachable,
        reason: result.reason || null,
        failureType: result.failureType || null,
        runtimeFieldContracts,
        networkFieldContracts,
        interactionDigests,
        learnedQueryRuntime,
        fieldProbeSummary: this.asRecord(result.fieldProbeSummary),
        fieldProbeResults: Array.isArray(result.fieldProbeResults) ? result.fieldProbeResults : [],
        fieldContracts,
        flowBlueprint,
        businessRecordEvidence,
        evidenceLedger,
      };
    });

    return {
      contractVersion: 'runtime_execution_contract.v1',
      contractSource: 'runtime_compile_contract',
      publishableFlowCodes,
      runtimeReachableFlowCodes,
      contractIncompleteFlowCodes,
      blockedFlowCodes,
      flowContracts: input.validationResults.map((result) => ({
        processCode: result.processCode,
        publishable: publishableFlowCodes.includes(result.processCode),
        runtimeReachable: runtimeReachableFlowCodes.includes(result.processCode)
          || publishableFlowCodes.includes(result.processCode),
        contractComplete: publishableFlowCodes.includes(result.processCode)
          || (
            (runtimeReachableFlowCodes.includes(result.processCode) || publishableFlowCodes.includes(result.processCode))
            && !contractIncompleteFlowCodes.includes(result.processCode)
            && !blockedFlowCodes.includes(result.processCode)
          ),
        overall: result.overall,
        reason: result.reason || null,
        failureType: result.failureType || null,
        completenessScore: flowModelByCode.get(result.processCode)?.verificationState?.completenessScore || null,
        publishRisk: flowModelByCode.get(result.processCode)?.verificationState?.publishRisk || null,
      })),
      flowExecutionContracts,
      fieldContracts: flowExecutionContracts.flatMap((contract) =>
        Array.isArray(contract.fieldContracts) ? contract.fieldContracts : [],
      ),
      flowBlueprint: flowExecutionContracts.find((contract) => contract.flowBlueprint)?.flowBlueprint || null,
      notes: [
        publishableFlowCodes.length > 0
          ? `允许发布 ${publishableFlowCodes.length} 个流程。`
          : '当前没有可发布流程。',
        runtimeReachableFlowCodes.length > 0
          ? `已有 ${runtimeReachableFlowCodes.length} 个流程确认真实可达。`
          : '当前没有流程确认真实可达。',
        contractIncompleteFlowCodes.length > 0
          ? `${contractIncompleteFlowCodes.length} 个流程已真实可达但字段契约仍未补完整。`
          : '当前没有“已可达但契约未完整”的流程。',
        blockedFlowCodes.length > 0
          ? `阻断 ${blockedFlowCodes.length} 个流程，当前仍缺少真实可达证据。`
          : '当前没有被阻断的流程。',
        flowExecutionContracts.length > 0
          ? `已为 ${flowExecutionContracts.length} 个流程编译可执行运行时契约。`
          : '当前没有生成可执行运行时契约。',
        `发布决策：${input.decision.decision}`,
      ],
    };
  }

  private resolveRuntimeFieldContracts(
    runtimeFieldContracts: Array<Record<string, any>> | undefined,
    flowModel?: BootstrapFlowModelArtifact,
  ): RuntimeFieldContract[] {
    const seedContracts = Array.isArray(runtimeFieldContracts) && runtimeFieldContracts.length > 0
      ? runtimeFieldContracts
      : (flowModel?.fieldSemantics || [])
        .map((field) => field.runtimeBinding)
        .filter((item): item is NonNullable<typeof item> => Boolean(item));
    const deduped = new Map<string, RuntimeFieldContract>();

    for (const candidate of seedContracts) {
      const normalized = normalizeRuntimeFieldContract(candidate);
      if (!normalized) {
        continue;
      }
      const fieldKey = String(normalized?.fieldKey || '').trim();
      if (!fieldKey) {
        continue;
      }
      const identity = [
        fieldKey,
        String(normalized.selector || '').trim(),
        String(normalized.requestFieldName || '').trim(),
      ].join('::');
      if (!deduped.has(identity)) {
        deduped.set(identity, normalized);
      }
    }

    return [...deduped.values()];
  }

  private buildEvidenceLedger(input: {
    runtimeFieldContracts: RuntimeFieldContract[];
    interactionDigests: Array<{ fieldKey: string; digest: Record<string, any> }>;
    learnedQueryRuntime: Record<string, any> | null;
    businessRecordEvidence: Record<string, any> | null;
  }): BootstrapRuntimeEvidenceLedgerItem[] {
    const items: BootstrapRuntimeEvidenceLedgerItem[] = input.runtimeFieldContracts.map((contract) => ({
      ref: `field:${String(contract.fieldKey || '').trim()}`,
      kind: 'field',
      truthLevel: this.resolveTruthLevel(contract),
      source: String(contract.source || 'runtime_field_contracts').trim() || 'runtime_field_contracts',
      summary: [
        String(contract.label || contract.fieldKey || '').trim() || 'field',
        String(contract.verificationStatus || contract.truthLevel || 'located').trim() || 'located',
      ].join(':'),
      verifiedAt: null,
      detail: {
        label: contract.label || null,
        selector: contract.selector || null,
        requestFieldName: contract.requestFieldName || null,
        readbackPath: contract.readbackPath || null,
        evidence: Array.isArray(contract.evidence) ? contract.evidence : [],
      },
    }));

    for (const item of input.interactionDigests) {
      items.push({
        ref: `interaction:${String(item.fieldKey || '').trim()}`,
        kind: 'field',
        truthLevel: 'readback_verified',
        source: 'interaction_digest',
        summary: `字段 ${String(item.fieldKey || '').trim()} 已沉淀真实交互摘要`,
        verifiedAt: null,
        detail: item.digest,
      });
    }

    if (input.learnedQueryRuntime?.networkStatus) {
      items.push({
        ref: 'query_status:learned_runtime',
        kind: 'query_status',
        truthLevel: 'business_verified',
        source: 'learned_query_runtime',
        summary: `已学习到 ${String(input.learnedQueryRuntime.deliveryPath || 'unknown')} 状态回查链路`,
        verifiedAt: null,
        detail: {
          deliveryPath: input.learnedQueryRuntime.deliveryPath || null,
          matchedRecordIds: Array.isArray(input.learnedQueryRuntime.matchedRecordIds)
            ? input.learnedQueryRuntime.matchedRecordIds
            : [],
        },
      });
    }

    if (this.hasBusinessRecordEvidence(input.businessRecordEvidence)) {
      items.push({
        ref: 'business_record:confirmed',
        kind: 'business_record',
        truthLevel: 'business_verified',
        source: 'runtime_business_query',
        summary: '已确认业务系统存在真实记录',
        verifiedAt: null,
        detail: input.businessRecordEvidence,
      });
    }

    return items;
  }

  private resolveTruthLevel(contract: RuntimeFieldContract): BootstrapRuntimeEvidenceLedgerItem['truthLevel'] {
    const explicit = String(contract.truthLevel || '').trim();
    if (
      explicit === 'none'
      || explicit === 'located'
      || explicit === 'written'
      || explicit === 'readback_verified'
      || explicit === 'request_verified'
      || explicit === 'business_verified'
    ) {
      return explicit;
    }
    if (contract.readbackVerified === true) {
      return 'readback_verified';
    }
    if (String(contract.verificationStatus || '').trim() === 'business_verified') {
      return 'business_verified';
    }
    if (String(contract.verificationStatus || '').trim() === 'request_verified') {
      return 'request_verified';
    }
    if (String(contract.verificationStatus || '').trim() === 'written') {
      return 'written';
    }
    if (Array.isArray(contract.evidence) && contract.evidence.length > 0) {
      return 'located';
    }
    return 'none';
  }

  private hasBusinessRecordEvidence(value: Record<string, any> | null) {
    const record = this.asRecord(value);
    return record?.exists === true
      || record?.hasBusinessRecord === true
      || record?.queryConfirmed === true
      || record?.submitConfirmed === true
      || (Array.isArray(record?.recordIds) && record.recordIds.length > 0)
      || (Array.isArray(record?.matchedRecordIds) && record.matchedRecordIds.length > 0);
  }

  private asRecord<T extends Record<string, any>>(value: unknown): T | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    return value as T;
  }

  private collectInteractionDigests(input: {
    runtimeFieldContracts: RuntimeFieldContract[];
    flowModel?: BootstrapFlowModelArtifact;
  }) {
    const fromContracts = input.runtimeFieldContracts
      .map((contract) => {
        const fieldKey = String(contract.fieldKey || '').trim();
        const digest = this.extractInteractionDigest(contract);
        if (!fieldKey || !digest) {
          return null;
        }
        return { fieldKey, digest };
      });
    const deduped = new Map<string, { fieldKey: string; digest: Record<string, any> }>();
    for (const item of fromContracts) {
      if (!item) {
        continue;
      }
      deduped.set(item.fieldKey, item);
    }

    for (const field of input.flowModel?.fieldSemantics || []) {
      const fieldKey = String(field.fieldKey || '').trim();
      const digest = this.asRecord(field.interactionDigest);
      if (!fieldKey || !digest || Object.keys(digest).length === 0 || deduped.has(fieldKey)) {
        continue;
      }
      deduped.set(fieldKey, { fieldKey, digest });
    }

    return [...deduped.values()];
  }

  private extractInteractionDigest(contract: RuntimeFieldContract | Record<string, any> | null | undefined) {
    const record = this.asRecord<Record<string, any>>(contract);
    const writeDiagnostics = this.asRecord(this.asRecord(record?.writeContract)?.interactionDiagnostics);
    const readbackDiagnostics = this.asRecord(this.asRecord(record?.readbackContract)?.interactionDiagnostics);
    const diagnostics = writeDiagnostics || readbackDiagnostics;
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
}
