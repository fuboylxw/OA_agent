import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  buildCanonicalRuntimeFieldContractIdentityIndex,
  buildRuntimeControlVerificationSummary,
  buildRuntimeFieldContractsFromPreflight,
  expandRuntimeFieldIdentityAliases,
  extractPreflightValuesFromExecutionPayload,
  getRuntimeFieldContractSemanticIdentities,
  inferLearnedQueryRuntimeFromStatusResult,
  runtimeFieldIdentitiesMatch,
  type RuntimeFieldContract,
} from '@uniflow/shared-types';
import { PrismaService } from '../common/prisma.service';

type BootstrapRuntimeIssue = {
  issueId: string;
  severity: 'low' | 'medium' | 'high';
  category: 'field' | 'control' | 'table' | 'branch' | 'attachment' | 'post_action' | 'runtime' | 'truth';
  message: string;
  fieldKey?: string | null;
  tableId?: string | null;
};

type BootstrapFieldSemantic = {
  fieldKey: string;
  label?: string;
  role?: string;
  contractStatus?: 'semantic_only' | 'runtime_verified';
  contractEvidence?: string[];
  expectedRuntimeLearning?: string[];
  runtimeBinding?: Record<string, any> | null;
  interactionDigest?: Record<string, any> | null;
  sourceEvidenceRefs?: string[];
  controlType?: string;
  confidence?: number;
};

type BootstrapFlowModel = {
  processCode: string;
  processName: string;
  fieldSemantics: BootstrapFieldSemantic[];
  tableSchemas?: Array<{
    tableId: string;
    rowOperations?: Array<'add' | 'copy' | 'delete' | 'delete_all' | 'import'>;
    runtimeVerified?: boolean;
  }>;
  controlGraph?: Array<{
    fieldKey?: string | null;
    opensDialog?: boolean;
    opensPicker?: boolean;
  }>;
  branchRules?: Array<{
    branchId: string;
    triggerSource?: string | null;
    verified?: boolean;
  }>;
  postActions?: Array<{
    actionId: string;
    actionType: string;
    blocking?: boolean;
    businessCompletionRelevant?: boolean;
  }>;
  runtimeModel?: {
    resultVerificationStrategy?: 'page_success_only' | 'business_record_query' | 'hybrid' | 'unknown';
    statusStrategy?: 'network_status' | 'browser_status' | 'none' | 'unknown';
    learnedQueryRuntime?: Record<string, any> | null;
  };
  verificationState: {
    completenessScore: number;
    fieldCoverageScore: number;
    controlCoverageScore: number;
    tableCoverageScore: number;
    branchCoverageScore: number;
    submitReliabilityScore: number;
    businessTruthScore: number;
    semanticOnlyFieldCount?: number;
    runtimeVerifiedFieldCount?: number;
    publishRisk: 'low' | 'medium' | 'high';
    unresolvedItems: BootstrapRuntimeIssue[];
  };
};

@Injectable()
export class BootstrapRuntimeLearningService {
  private readonly logger = new Logger(BootstrapRuntimeLearningService.name);
  private missingBootstrapArtifactsTableLogged = false;

  constructor(private readonly prisma: PrismaService) {}

  async learnFromDeliveryProbe(input: {
    tenantId: string;
    connectorId: string;
    processCode: string;
    execution: {
      submitResult?: unknown;
      packet?: unknown;
      queryResult?: unknown;
    };
  }) {
    const extractedValues = extractPreflightValuesFromExecutionPayload(input.execution.submitResult)
      || extractPreflightValuesFromExecutionPayload(input.execution.packet);
    if (!extractedValues) {
      return { updated: false, reason: 'no_preflight_evidence' as const };
    }

    const runtimeFieldContracts = buildRuntimeFieldContractsFromPreflight(extractedValues);
    const runtimeControlSummary = buildRuntimeControlVerificationSummary(extractedValues);
    if (runtimeFieldContracts.length === 0) {
      const hasControlSummary = runtimeControlSummary.verifiedChoiceFieldKeys.length > 0
        || runtimeControlSummary.verifiedUploadFieldKeys.length > 0
        || runtimeControlSummary.tableLikeFieldKeys.length > 0
        || runtimeControlSummary.tableRowOperations.length > 0
        || runtimeControlSummary.branchObservationFieldKeys.length > 0
        || runtimeControlSummary.pickerFieldKeys.length > 0;
      if (!hasControlSummary) {
        return { updated: false, reason: 'no_runtime_field_contracts' as const };
      }
    }

    const bootstrapJob = await this.prisma.bootstrapJob.findFirst({
      where: {
        tenantId: input.tenantId,
        connectorId: input.connectorId,
        status: {
          in: ['PUBLISHED'],
        },
        flowIRs: {
          some: {
            flowCode: input.processCode,
          },
        },
      },
      orderBy: [
        { completedAt: 'desc' },
        { updatedAt: 'desc' },
      ],
      select: {
        id: true,
      },
    });
    if (!bootstrapJob) {
      return { updated: false, reason: 'bootstrap_job_not_found' as const };
    }

    let flowModelArtifact: {
      roundNo: number;
      content: unknown;
    } | null = null;
    let existingRuntimePatch: {
      content: unknown;
    } | null = null;

    try {
      [flowModelArtifact, existingRuntimePatch] = await Promise.all([
        this.prisma.bootstrapArtifact.findFirst({
          where: {
            bootstrapJobId: bootstrapJob.id,
            artifactType: 'flow_model_ir',
            artifactKey: `flow_model_ir:${input.processCode}`,
          },
          orderBy: [
            { roundNo: 'desc' },
            { createdAt: 'desc' },
          ],
        }),
        this.prisma.bootstrapArtifact.findFirst({
          where: {
            bootstrapJobId: bootstrapJob.id,
            artifactType: 'runtime_patch',
            artifactKey: `runtime_patch:${input.processCode}`,
          },
          orderBy: [
            { roundNo: 'desc' },
            { createdAt: 'desc' },
          ],
        }),
      ]);
    } catch (error) {
      if (!this.isMissingBootstrapArtifactsTableError(error)) {
        throw error;
      }
      this.logMissingBootstrapArtifactsTableOnce();
      return { updated: false, reason: 'bootstrap_artifact_table_missing' as const };
    }

    if (!flowModelArtifact) {
      return { updated: false, reason: 'flow_model_not_found' as const };
    }

    const flowModel = this.asFlowModel(flowModelArtifact.content);
    if (!flowModel) {
      return { updated: false, reason: 'flow_model_invalid' as const };
    }

    const learningPatch = this.buildLearningPatch({
      flowModel,
      runtimeFieldContracts,
      runtimeControlSummary,
      execution: input.execution,
      existingRuntimePatch: existingRuntimePatch?.content,
    });
    if (learningPatch.fieldPatches.length === 0 && learningPatch.runtimePatches.length === 0) {
      return { updated: false, reason: 'nothing_to_apply' as const };
    }

    const updatedFlowModel = this.applyLearningPatch(flowModel, learningPatch);

    try {
      await this.prisma.$transaction([
        this.prisma.bootstrapArtifact.create({
          data: {
            bootstrapJobId: bootstrapJob.id,
            roundNo: flowModelArtifact.roundNo,
            artifactType: 'runtime_patch',
            artifactKey: `runtime_patch:${input.processCode}`,
            producerAgent: 'runtime_agent',
            content: learningPatch as unknown as Prisma.InputJsonValue,
          },
        }),
        this.prisma.bootstrapArtifact.create({
          data: {
            bootstrapJobId: bootstrapJob.id,
            roundNo: flowModelArtifact.roundNo,
            artifactType: 'flow_model_ir',
            artifactKey: `flow_model_ir:${input.processCode}`,
            producerAgent: 'runtime_agent',
            content: updatedFlowModel as unknown as Prisma.InputJsonValue,
          },
        }),
      ]);
    } catch (error) {
      if (!this.isMissingBootstrapArtifactsTableError(error)) {
        throw error;
      }
      this.logMissingBootstrapArtifactsTableOnce();
      return { updated: false, reason: 'bootstrap_artifact_table_missing' as const };
    }

    return {
      updated: true,
      bootstrapJobId: bootstrapJob.id,
      learnedFieldCount: learningPatch.fieldPatches.length,
    };
  }

  private isMissingBootstrapArtifactsTableError(error: unknown) {
    const candidate = error as { code?: string; meta?: { table?: string } } | null;
    return candidate?.code === 'P2021'
      && String(candidate?.meta?.table || '').includes('bootstrap_artifacts');
  }

  private logMissingBootstrapArtifactsTableOnce() {
    if (this.missingBootstrapArtifactsTableLogged) {
      return;
    }
    this.missingBootstrapArtifactsTableLogged = true;
    this.logger.warn('bootstrap_artifacts table is missing; runtime learning persistence is disabled for this API runtime');
  }

  private buildLearningPatch(input: {
    flowModel: BootstrapFlowModel;
    runtimeFieldContracts: RuntimeFieldContract[];
    runtimeControlSummary: ReturnType<typeof buildRuntimeControlVerificationSummary>;
    execution: {
      submitResult?: unknown;
      packet?: unknown;
      queryResult?: unknown;
    };
    existingRuntimePatch?: unknown;
  }) {
    const runtimeFieldContractByIdentity = this.buildRuntimeFieldContractIdentityIndex(
      input.runtimeFieldContracts,
    );

    const fieldPatches = input.flowModel.fieldSemantics
      .filter((field) => this.requiresRuntimeFieldContract(field.role) && field.contractStatus === 'semantic_only')
      .map((field) => {
        const runtimeBinding = this.findRuntimeFieldContractForField(
          runtimeFieldContractByIdentity,
          field,
        );
        if (!this.isRuntimeFieldContractPublishable(runtimeBinding)) {
          return null;
        }
        return {
          fieldKey: field.fieldKey,
          action: 'reclassify',
          changes: {
            contractStatus: 'runtime_verified',
            contractEvidence: runtimeBinding.evidence,
            runtimeBinding,
            interactionDigest: this.extractInteractionDigest(runtimeBinding),
            expectedRuntimeLearning: [],
            sourceEvidenceRefs: this.dedupeStrings([
              ...(field.sourceEvidenceRefs || []),
              `runtime_patch:${runtimeBinding.source}`,
              'runtime_patch:system_submit_probe',
            ]),
          },
        };
      })
      .filter((patch): patch is NonNullable<typeof patch> => Boolean(patch));

    const existingRuntimePatchRecord = this.asRecord(input.existingRuntimePatch);
    const queryConfirmed = this.hasConfirmedBusinessRecordQuery(input.execution.queryResult);
    const learnedQueryRuntime = queryConfirmed
      ? inferLearnedQueryRuntimeFromStatusResult({
          queryStatusResult: input.execution.queryResult,
          submitResult: input.execution.submitResult,
        })
      : null;
    const runtimePatches = [
      ...(Array.isArray(existingRuntimePatchRecord.runtimePatches) ? existingRuntimePatchRecord.runtimePatches : []),
      {
        patchType: 'system_submit_probe',
        checkedMode: 'system_submit_probe',
        evidenceSource: 'delivery_orchestrator.submit',
        capturedFieldKeys: input.runtimeFieldContracts
          .map((contract) => String(contract.fieldKey || '').trim())
          .filter(Boolean),
        verifiedChoiceFieldKeys: input.runtimeControlSummary.verifiedChoiceFieldKeys,
        verifiedUploadFieldKeys: input.runtimeControlSummary.verifiedUploadFieldKeys,
        tableLikeFieldKeys: input.runtimeControlSummary.tableLikeFieldKeys,
        tableRowOperations: input.runtimeControlSummary.tableRowOperations,
        branchObservationFieldKeys: input.runtimeControlSummary.branchObservationFieldKeys,
        pickerFieldKeys: input.runtimeControlSummary.pickerFieldKeys,
        verifiedPickerFieldKeys: input.runtimeControlSummary.verifiedPickerFieldKeys,
        interactionDigests: input.runtimeFieldContracts
          .map((contract) => ({
            fieldKey: String(contract.fieldKey || '').trim(),
            digest: this.extractInteractionDigest(contract),
          }))
          .filter((entry) => entry.fieldKey && entry.digest),
        businessRecordIds: this.collectBusinessRecordIds(input.execution, input.runtimeControlSummary.businessRecordIds),
        blockingPostActionSignals: input.runtimeControlSummary.blockingPostActionSignals,
        businessRecordConfirmed: queryConfirmed,
        blockingPostActionCount: (input.flowModel.postActions || []).filter((action) => action.blocking).length,
        capturedAt: new Date().toISOString(),
      },
      ...(learnedQueryRuntime
        ? [{
            patchType: 'learned_query_runtime',
            deliveryPath: learnedQueryRuntime.deliveryPath,
            matchedRecordIds: learnedQueryRuntime.matchedRecordIds,
            networkStatus: learnedQueryRuntime.networkStatus,
            capturedAt: new Date().toISOString(),
          }]
        : []),
    ];

    const resolvedFieldKeys = new Set(fieldPatches.map((patch) => patch.fieldKey));
    const unresolvedItems = (input.flowModel.verificationState.unresolvedItems || []).filter((issue) => {
      const issueId = String(issue.issueId || '').trim();
      if (issueId === `post_action:${input.flowModel.processCode}:runtime_blocking`) {
        return false;
      }
      if (!issueId.startsWith('field_contract:')) {
        return true;
      }
      const fieldKey = String(issue.fieldKey || issueId.split(':')[1] || '').trim();
      return !resolvedFieldKeys.has(fieldKey);
    });
    const blockingSignals = input.runtimeControlSummary.blockingPostActionSignals;
    if (blockingSignals.length > 0) {
      unresolvedItems.push({
        issueId: `post_action:${input.flowModel.processCode}:runtime_blocking`,
        severity: 'high',
        category: 'post_action',
        message: `运行时检测到提交后仍存在阻断动作：${blockingSignals.join('；')}`,
      });
    }
    const dedupedUnresolvedItems = this.dedupeIssues(unresolvedItems);

    const nextSemanticOnlyFieldCount = Math.max(
      0,
      input.flowModel.fieldSemantics
        .filter((field) => this.requiresRuntimeFieldContract(field.role) && field.contractStatus === 'semantic_only')
        .length - fieldPatches.length,
    );
    const nextRuntimeVerifiedFieldCount = input.flowModel.fieldSemantics
      .filter((field) => this.requiresRuntimeFieldContract(field.role) && field.contractStatus === 'runtime_verified')
      .length
      + fieldPatches.length;
    const nextFieldSemantics = input.flowModel.fieldSemantics.map((field) => {
      const patch = fieldPatches.find((candidate) => candidate.fieldKey === field.fieldKey);
      if (!patch) {
        return field;
      }
      return {
        ...field,
        contractStatus: 'runtime_verified' as const,
        contractEvidence: this.dedupeStrings([
          ...(field.contractEvidence || []),
          ...(patch.changes.contractEvidence || []),
        ]),
        expectedRuntimeLearning: [],
        runtimeBinding: patch.changes.runtimeBinding,
        sourceEvidenceRefs: patch.changes.sourceEvidenceRefs,
      };
    });
    const nextFieldCoverageScore = this.roundScore(this.computeFieldCoverageScore(nextFieldSemantics));
    const nextSubmitReliabilityScore = Math.max(
      Number(input.flowModel.verificationState.submitReliabilityScore || 0),
      this.hasSuccessfulSubmit(input.execution.submitResult) ? 0.92 : 0.58,
    );
    const nextBusinessTruthScore = this.computeNextBusinessTruthScore(
      input.flowModel,
      input.execution,
      input.runtimeControlSummary,
    );
    const nextCompletenessScore = this.roundScore(
      (nextFieldCoverageScore * 0.24)
      + (this.computeNextControlCoverageScore(input.flowModel, input.runtimeControlSummary) * 0.16)
      + (this.computeNextTableCoverageScore(input.flowModel, input.runtimeControlSummary) * 0.16)
      + (this.computeNextBranchCoverageScore(input.flowModel, input.runtimeControlSummary) * 0.12)
      + (nextSubmitReliabilityScore * 0.18)
      + (nextBusinessTruthScore * 0.14),
    );
    const nextControlCoverageScore = this.computeNextControlCoverageScore(input.flowModel, input.runtimeControlSummary);
    const nextTableCoverageScore = this.computeNextTableCoverageScore(input.flowModel, input.runtimeControlSummary);
    const nextBranchCoverageScore = this.computeNextBranchCoverageScore(input.flowModel, input.runtimeControlSummary);
    const publishRisk = unresolvedItems.some((issue) => issue.severity === 'high') || nextCompletenessScore < 0.6
      ? 'high'
      : unresolvedItems.length > 0 || nextCompletenessScore < 0.78
        ? 'medium'
        : 'low';
    const hasModelBlockingPostAction = (input.flowModel.postActions || []).some((action) => action.blocking);

    return {
      processCode: input.flowModel.processCode,
      processName: input.flowModel.processName,
      probeSource: 'system_submit_probe',
      fieldPatches,
      groupPatches: [],
      tablePatches: this.buildTablePatches(input.flowModel, input.runtimeControlSummary),
      controlPatches: this.buildControlPatches(input.flowModel, input.runtimeControlSummary),
      branchPatches: this.buildBranchPatches(input.flowModel, input.runtimeControlSummary),
      runtimePatches,
      ...(learnedQueryRuntime
        ? {
            runtimeModelPatch: {
              statusStrategy: 'network_status',
              learnedQueryRuntime,
            },
          }
        : {}),
      verificationUpdates: {
        fieldCoverageScore: nextFieldCoverageScore,
        controlCoverageScore: nextControlCoverageScore,
        tableCoverageScore: nextTableCoverageScore,
        branchCoverageScore: nextBranchCoverageScore,
        submitReliabilityScore: nextSubmitReliabilityScore,
        businessTruthScore: nextBusinessTruthScore,
        completenessScore: nextCompletenessScore,
        semanticOnlyFieldCount: nextSemanticOnlyFieldCount,
        runtimeVerifiedFieldCount: nextRuntimeVerifiedFieldCount,
        publishRisk,
        unresolvedItems: dedupedUnresolvedItems,
      },
      notes: [
        `system_submit_probe 捕获到 ${fieldPatches.length} 个真实字段契约`,
        input.runtimeControlSummary.verifiedChoiceFieldKeys.length > 0
          ? `已验证 ${input.runtimeControlSummary.verifiedChoiceFieldKeys.length} 个选择/勾选类字段`
          : '本次未新增选择/勾选类控件验证',
        input.runtimeControlSummary.pickerFieldKeys.length > 0
          ? `已观察到 ${input.runtimeControlSummary.pickerFieldKeys.length} 个 picker/弹窗类字段`
          : '本次未新增 picker/弹窗类证据',
        input.runtimeControlSummary.verifiedPickerFieldKeys.length > 0
          ? `已验证 ${input.runtimeControlSummary.verifiedPickerFieldKeys.length} 个 picker 真实回填`
          : '本次未验证 picker 真实回填',
        input.runtimeControlSummary.tableLikeFieldKeys.length > 0 || input.runtimeControlSummary.tableRowOperations.length > 0
          ? '检测到子表/明细行运行期证据'
          : '本次未新增子表运行期证据',
        input.runtimeControlSummary.branchObservationFieldKeys.length > 0
          ? '检测到条件显隐/可编辑状态变化证据'
          : '本次未新增分支显隐证据',
        this.collectBusinessRecordIds(input.execution, input.runtimeControlSummary.businessRecordIds).length > 0
          ? `已获取 ${this.collectBusinessRecordIds(input.execution, input.runtimeControlSummary.businessRecordIds).length} 个业务记录标识，可继续查询真值`
          : '本次未获取稳定业务记录标识，业务真值校验仍偏弱',
        learnedQueryRuntime
          ? '已从真实状态查询执行中沉淀出可复用的 queryStatus 运行时链路'
          : '本次未沉淀新的 queryStatus 运行时链路',
        input.runtimeControlSummary.blockingPostActionSignals.length > 0
          ? `已识别 ${input.runtimeControlSummary.blockingPostActionSignals.length} 个提交后阻断信号`
          : '本次未新增提交后阻断信号',
        input.runtimeControlSummary.blockingPostActionSignals.length > 0
          ? '运行时仍检测到提交后阻断动作，不能简单等同于业务已闭环完成'
          : hasModelBlockingPostAction
            ? '流程模型仍标记阻断型提交后动作，后续应继续以真实运行时证据收敛'
          : '当前未检测到阻断型提交后动作',
        fieldPatches.length > 0
          ? '真实 preflight/request 证据已回写到 bootstrap flow model'
          : '本次试跑未新增字段契约',
      ],
    };
  }

  private buildRuntimeFieldContractIdentityIndex(
    runtimeFieldContracts: RuntimeFieldContract[],
  ) {
    return buildCanonicalRuntimeFieldContractIdentityIndex(runtimeFieldContracts);
  }

  private findRuntimeFieldContractForField(
    runtimeFieldContractByIdentity: Map<string, RuntimeFieldContract[]>,
    field: BootstrapFieldSemantic,
  ) {
    const identities = this.getDeclaredFieldIdentities(field);
    const directCandidates = identities.flatMap((identity) => runtimeFieldContractByIdentity.get(identity) || []);
    if (directCandidates.length > 0) {
      return this.selectBestRuntimeFieldContract(directCandidates);
    }

    const fuzzyCandidates: RuntimeFieldContract[] = [];
    for (const [identity, contracts] of runtimeFieldContractByIdentity.entries()) {
      if (identities.some((candidate) => runtimeFieldIdentitiesMatch(candidate, identity))) {
        fuzzyCandidates.push(...contracts);
      }
    }
    return this.selectBestRuntimeFieldContract(fuzzyCandidates);
  }

  private selectBestRuntimeFieldContract(
    contracts: RuntimeFieldContract[],
  ): RuntimeFieldContract | undefined {
    const deduped = this.dedupeRuntimeFieldContracts(contracts);
    return deduped.find((contract) => this.isRuntimeFieldContractPublishable(contract))
      || deduped[0];
  }

  private dedupeRuntimeFieldContracts(
    contracts: RuntimeFieldContract[],
  ) {
    const seen = new Set<string>();
    const deduped: RuntimeFieldContract[] = [];
    for (const contract of contracts) {
      const key = [
        String(contract.canonicalFieldKey || contract.fieldKey || '').trim(),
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

  private getDeclaredFieldIdentities(field: BootstrapFieldSemantic) {
    return [
      field.fieldKey,
      field.label,
    ]
      .flatMap((value) => this.expandFieldIdentities(value))
      .filter(Boolean);
  }

  private getRuntimeFieldContractIdentities(contract: RuntimeFieldContract) {
    return getRuntimeFieldContractSemanticIdentities(contract);
  }

  private expandFieldIdentities(value: unknown) {
    return expandRuntimeFieldIdentityAliases(value);
  }

  private applyLearningPatch(flowModel: BootstrapFlowModel, patch: Record<string, any>) {
    const patchByFieldKey = new Map(
      (Array.isArray(patch.fieldPatches) ? patch.fieldPatches : [])
        .map((fieldPatch) => [String(fieldPatch.fieldKey || '').trim(), fieldPatch]),
    );

    const nextFieldSemantics = flowModel.fieldSemantics.map((field) => {
      const fieldPatch = patchByFieldKey.get(String(field.fieldKey || '').trim());
      if (!fieldPatch) {
        return field;
      }
      return {
        ...field,
        contractStatus: fieldPatch.changes?.contractStatus || field.contractStatus,
        contractEvidence: this.dedupeStrings([
          ...(field.contractEvidence || []),
          ...(Array.isArray(fieldPatch.changes?.contractEvidence) ? fieldPatch.changes.contractEvidence : []),
        ]),
        expectedRuntimeLearning: Array.isArray(fieldPatch.changes?.expectedRuntimeLearning)
          ? fieldPatch.changes.expectedRuntimeLearning
          : field.expectedRuntimeLearning,
        runtimeBinding: fieldPatch.changes?.runtimeBinding === undefined
          ? field.runtimeBinding
          : fieldPatch.changes.runtimeBinding,
        interactionDigest: fieldPatch.changes?.interactionDigest === undefined
          ? field.interactionDigest
          : fieldPatch.changes.interactionDigest,
        sourceEvidenceRefs: this.dedupeStrings([
          ...(field.sourceEvidenceRefs || []),
          ...(Array.isArray(fieldPatch.changes?.sourceEvidenceRefs) ? fieldPatch.changes.sourceEvidenceRefs : []),
        ]),
      };
    });

    return {
      ...flowModel,
      fieldSemantics: nextFieldSemantics,
      tableSchemas: this.applyTablePatches(flowModel.tableSchemas || [], patch),
      branchRules: this.applyBranchPatches(flowModel.branchRules || [], patch),
      runtimeModel: {
        ...(flowModel.runtimeModel || {}),
        ...(this.asRecord(patch.runtimeModelPatch) as Record<string, any>),
      },
      verificationState: {
        ...flowModel.verificationState,
        ...(this.asRecord(patch.verificationUpdates) as Record<string, any>),
      },
    };
  }

  private asFlowModel(value: unknown): BootstrapFlowModel | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    const record = value as Record<string, any>;
    if (!Array.isArray(record.fieldSemantics) || !record.verificationState || !record.processCode) {
      return null;
    }
    return record as unknown as BootstrapFlowModel;
  }

  private extractInteractionDigest(contract: RuntimeFieldContract | Record<string, any> | null | undefined) {
    const record = this.asRecord(contract);
    const writeDiagnostics = this.asRecord(record.writeContract)?.interactionDiagnostics;
    const readbackDiagnostics = this.asRecord(record.readbackContract)?.interactionDiagnostics;
    const diagnostics = this.asRecord(writeDiagnostics) || this.asRecord(readbackDiagnostics);
    if (!diagnostics) {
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

  private computeFieldCoverageScore(fields: BootstrapFieldSemantic[]) {
    const contractRelevantFields = fields.filter((field) => this.requiresRuntimeFieldContract(field.role));
    if (contractRelevantFields.length === 0) {
      return 0.42;
    }
    const total = contractRelevantFields.reduce((sum, field) => {
      const base = field.controlType === 'unknown'
        ? 0.45
        : typeof field.confidence === 'number'
          ? field.confidence
          : 0.72;
      const contractBoost = field.contractStatus === 'runtime_verified' ? 0.12 : 0;
      return sum + Math.min(1, base + contractBoost);
    }, 0);
    return Math.min(1, Math.max(0.42, total / contractRelevantFields.length));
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

  private requiresRuntimeFieldContract(role?: string | null) {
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

  private buildControlPatches(
    flowModel: BootstrapFlowModel,
    runtimeControlSummary: ReturnType<typeof buildRuntimeControlVerificationSummary>,
  ) {
    const verifiedFieldKeys = new Set([
      ...runtimeControlSummary.verifiedChoiceFieldKeys,
      ...runtimeControlSummary.verifiedUploadFieldKeys,
      ...runtimeControlSummary.verifiedDomFieldKeys,
      ...runtimeControlSummary.pickerFieldKeys,
    ]);
    return (flowModel.controlGraph || [])
      .filter((node) => {
        const fieldKey = String(node.fieldKey || '').trim();
        return fieldKey && verifiedFieldKeys.has(fieldKey);
      })
      .map((node) => ({
        controlId: `control:${String(node.fieldKey || '').trim()}`,
        action: 'verify',
        fieldKey: String(node.fieldKey || '').trim(),
      }));
  }

  private buildTablePatches(
    flowModel: BootstrapFlowModel,
    runtimeControlSummary: ReturnType<typeof buildRuntimeControlVerificationSummary>,
  ) {
    const hasTableEvidence = runtimeControlSummary.tableLikeFieldKeys.length > 0
      || runtimeControlSummary.tableRowOperations.length > 0;
    if (!hasTableEvidence) {
      return [];
    }
    return (flowModel.tableSchemas || []).map((table) => ({
      tableId: table.tableId,
      action: 'verify',
      runtimeVerified: true,
      rowOperations: this.mergeRowOperations(table.rowOperations || [], runtimeControlSummary.tableRowOperations),
      evidenceFieldKeys: runtimeControlSummary.tableLikeFieldKeys,
    }));
  }

  private buildBranchPatches(
    flowModel: BootstrapFlowModel,
    runtimeControlSummary: ReturnType<typeof buildRuntimeControlVerificationSummary>,
  ) {
    const observedSources = new Set(runtimeControlSummary.branchObservationFieldKeys);
    return (flowModel.branchRules || [])
      .filter((branch) => {
        const triggerSource = String(branch.triggerSource || '').trim();
        return triggerSource && observedSources.has(triggerSource);
      })
      .map((branch) => ({
        branchId: branch.branchId,
        action: 'verify',
        verified: true,
        triggerSource: String(branch.triggerSource || '').trim(),
      }));
  }

  private applyTablePatches(
    tableSchemas: Array<{
      tableId: string;
      rowOperations?: Array<'add' | 'copy' | 'delete' | 'delete_all' | 'import'>;
      runtimeVerified?: boolean;
    }>,
    patch: Record<string, any>,
  ) {
    const patchByTableId = new Map(
      (Array.isArray(patch.tablePatches) ? patch.tablePatches : [])
        .map((tablePatch) => [String(tablePatch.tableId || '').trim(), tablePatch]),
    );
    return tableSchemas.map((table) => {
      const tablePatch = patchByTableId.get(String(table.tableId || '').trim());
      if (!tablePatch) {
        return table;
      }
      return {
        ...table,
        runtimeVerified: tablePatch.runtimeVerified === true ? true : table.runtimeVerified,
        rowOperations: this.mergeRowOperations(table.rowOperations || [], Array.isArray(tablePatch.rowOperations) ? tablePatch.rowOperations : []),
      };
    });
  }

  private applyBranchPatches(
    branchRules: Array<{
      branchId: string;
      triggerSource?: string | null;
      verified?: boolean;
    }>,
    patch: Record<string, any>,
  ) {
    const patchByBranchId = new Map(
      (Array.isArray(patch.branchPatches) ? patch.branchPatches : [])
        .map((branchPatch) => [String(branchPatch.branchId || '').trim(), branchPatch]),
    );
    return branchRules.map((branch) => {
      const branchPatch = patchByBranchId.get(String(branch.branchId || '').trim());
      if (!branchPatch) {
        return branch;
      }
      return {
        ...branch,
        verified: branchPatch.verified === true ? true : branch.verified,
      };
    });
  }

  private computeNextControlCoverageScore(
    flowModel: BootstrapFlowModel,
    runtimeControlSummary: ReturnType<typeof buildRuntimeControlVerificationSummary>,
  ) {
    const current = Number(flowModel.verificationState.controlCoverageScore || 0);
    const hasVerifiedControls = runtimeControlSummary.verifiedChoiceFieldKeys.length > 0
      || runtimeControlSummary.verifiedUploadFieldKeys.length > 0
      || runtimeControlSummary.verifiedDomFieldKeys.length > 0;
    const hasPickerEvidence = runtimeControlSummary.pickerFieldKeys.length > 0;
    const hasVerifiedPicker = runtimeControlSummary.verifiedPickerFieldKeys.length > 0;
    if (!hasVerifiedControls && !hasPickerEvidence && !hasVerifiedPicker) {
      return current;
    }
    return this.roundScore(Math.max(current, hasVerifiedPicker ? 0.92 : (hasPickerEvidence ? 0.88 : 0.84)));
  }

  private computeNextTableCoverageScore(
    flowModel: BootstrapFlowModel,
    runtimeControlSummary: ReturnType<typeof buildRuntimeControlVerificationSummary>,
  ) {
    const current = Number(flowModel.verificationState.tableCoverageScore || 0);
    const hasTableEvidence = runtimeControlSummary.tableLikeFieldKeys.length > 0
      || runtimeControlSummary.tableRowOperations.length > 0;
    if (!hasTableEvidence) {
      return current;
    }
    const hasTableSchema = Array.isArray(flowModel.tableSchemas) && flowModel.tableSchemas.length > 0;
    return this.roundScore(Math.max(current, hasTableSchema ? 0.92 : 0.58));
  }

  private computeNextBranchCoverageScore(
    flowModel: BootstrapFlowModel,
    runtimeControlSummary: ReturnType<typeof buildRuntimeControlVerificationSummary>,
  ) {
    const current = Number(flowModel.verificationState.branchCoverageScore || 0);
    if (runtimeControlSummary.branchObservationFieldKeys.length === 0) {
      return current;
    }
    const hasBranchRules = Array.isArray(flowModel.branchRules) && flowModel.branchRules.length > 0;
    return this.roundScore(Math.max(current, hasBranchRules ? 0.9 : 0.56));
  }

  private computeNextBusinessTruthScore(
    flowModel: BootstrapFlowModel,
    execution: {
      submitResult?: unknown;
      packet?: unknown;
      queryResult?: unknown;
    },
    runtimeControlSummary?: ReturnType<typeof buildRuntimeControlVerificationSummary>,
  ) {
    const current = Number(flowModel.verificationState.businessTruthScore || 0);
    const strategy = String(flowModel.runtimeModel?.resultVerificationStrategy || '').trim();
    const hasBusinessRecord = this.hasConfirmedBusinessRecordQuery(execution.queryResult);
    const hasBlockingPostAction = Boolean(runtimeControlSummary?.blockingPostActionSignals?.length);
    if (strategy === 'business_record_query') {
      const candidate = hasBusinessRecord ? 0.94 : 0.72;
      return this.roundScore(hasBlockingPostAction ? Math.min(candidate, 0.72) : Math.max(current, candidate));
    }
    if (strategy === 'hybrid') {
      const candidate = hasBusinessRecord ? 0.9 : 0.68;
      return this.roundScore(hasBlockingPostAction ? Math.min(candidate, 0.7) : Math.max(current, candidate));
    }
    const candidate = hasBusinessRecord ? 0.84 : 0.58;
    return this.roundScore(hasBlockingPostAction ? Math.min(candidate, 0.64) : Math.max(current, candidate));
  }

  private mergeRowOperations(
    current: Array<'add' | 'copy' | 'delete' | 'delete_all' | 'import'>,
    incoming: Array<'add' | 'copy' | 'delete' | 'delete_all' | 'import'>,
  ) {
    return [...new Set([...(current || []), ...(incoming || [])])];
  }

  private hasSuccessfulSubmit(submitResult: unknown) {
    const record = this.asRecord(submitResult);
    return record.success === true;
  }

  private hasConfirmedBusinessRecordQuery(queryResult: unknown) {
    const record = this.asRecord(queryResult);
    const packet = this.asRecord(record.packet);
    const statusResult = Object.keys(this.asRecord(record.statusResult)).length > 0
      ? this.asRecord(record.statusResult)
      : record;
    const statusDetail = this.asRecord(statusResult.statusDetail);
    const packetOutput = this.asRecord(packet.output || statusDetail.packetOutput);
    const explicitFlags = [
      statusResult.exists,
      statusResult.found,
      statusResult.recordExists,
      statusResult.businessRecordExists,
      statusDetail.exists,
      statusDetail.found,
      statusDetail.recordExists,
      statusDetail.businessRecordExists,
      packetOutput.exists,
      packetOutput.found,
      packetOutput.recordExists,
      packetOutput.businessRecordExists,
    ];
    const explicitIds = this.dedupeStrings([
      String(statusResult.businessRecordId || '').trim(),
      String(statusResult.submissionId || '').trim(),
      String(statusDetail.businessRecordId || '').trim(),
      String(statusDetail.submissionId || '').trim(),
      String(statusDetail.applicationId || '').trim(),
      String(statusDetail.businessId || '').trim(),
      String(statusDetail.workId || '').trim(),
      String(statusDetail.instanceId || '').trim(),
      String(statusDetail.processInstanceId || '').trim(),
      String(packetOutput.businessRecordId || '').trim(),
      String(packetOutput.submissionId || '').trim(),
      String(packetOutput.applicationId || '').trim(),
      String(packetOutput.businessId || '').trim(),
      String(packetOutput.workId || '').trim(),
      String(packetOutput.instanceId || '').trim(),
      String(packetOutput.processInstanceId || '').trim(),
      ...this.asStringArray(statusResult.businessRecordIds),
      ...this.asStringArray(statusDetail.businessRecordIds),
      ...this.asStringArray(packetOutput.businessRecordIds),
    ]);
    return packet.success === true
      && String(statusResult.status || '').trim().toLowerCase() !== 'error'
      && (explicitFlags.some((value) => value === true) || explicitIds.length > 0);
  }

  private collectBusinessRecordIds(
    execution: {
      submitResult?: unknown;
      queryResult?: unknown;
    },
    fallback: string[],
  ) {
    const submitRecord = this.asRecord(execution.submitResult);
    const queryRecord = this.asRecord(execution.queryResult);
    const submitMetadata = this.asRecord(submitRecord.metadata);
    const submitStatusDetail = this.asRecord(submitRecord.statusDetail);
    const queryMetadata = this.asRecord(queryRecord.metadata);
    const queryStatusDetail = this.asRecord(queryRecord.statusDetail);
    return this.dedupeStrings([
      ...fallback,
      String(submitRecord.submissionId || '').trim(),
      String(submitRecord.businessRecordId || '').trim(),
      String(submitRecord.recordId || '').trim(),
      String(submitMetadata.submissionId || '').trim(),
      String(submitMetadata.businessRecordId || '').trim(),
      String(submitStatusDetail.submissionId || '').trim(),
      String(submitStatusDetail.businessRecordId || '').trim(),
      String(queryRecord.submissionId || '').trim(),
      String(queryRecord.businessRecordId || '').trim(),
      String(queryRecord.recordId || '').trim(),
      String(queryMetadata.submissionId || '').trim(),
      String(queryMetadata.businessRecordId || '').trim(),
      String(queryStatusDetail.submissionId || '').trim(),
      String(queryStatusDetail.businessRecordId || '').trim(),
    ]);
  }

  private roundScore(value: number) {
    return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
  }

  private dedupeStrings(values: unknown[]) {
    return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
  }

  private asStringArray(value: unknown) {
    if (!Array.isArray(value)) {
      return [];
    }
    return value
      .map((item) => String(item || '').trim())
      .filter(Boolean);
  }

  private dedupeIssues(issues: BootstrapRuntimeIssue[]) {
    const issueById = new Map<string, BootstrapRuntimeIssue>();
    for (const issue of issues || []) {
      const issueId = String(issue.issueId || '').trim();
      if (!issueId) {
        continue;
      }
      issueById.set(issueId, issue);
    }
    return [...issueById.values()];
  }

  private asRecord(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, any>;
  }
}
