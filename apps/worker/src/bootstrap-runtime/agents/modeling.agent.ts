import { Injectable, Logger } from '@nestjs/common';
import { LLMClientFactory, type LLMChatOptions, type LLMMessage } from '@uniflow/agent-kernel';
import type {
  BootstrapFlowDefinitionArtifact,
  BootstrapFieldSemanticArtifact,
  BootstrapFlowIrArtifact,
  BootstrapFlowModelArtifact,
  BootstrapMaterialMap,
  BootstrapRuntimeHypothesis,
  BootstrapSemanticAuditArtifact,
  BootstrapSourceBundle,
} from '../contracts/bootstrap-runtime.types';
import { ModelingToolsService } from '../tools/modeling-tools.service';

const DEFAULT_MODELING_LLM_TIMEOUT_MS = 60_000;

const MODELING_SYSTEM_PROMPT = `你是初始化中心的建模智能体。

你的任务是基于 bootstrap job 的原始材料，产出更贴近真实办理流程的结构化候选，并指出当前仍未解决的建模缺口。

要求：
1. 只输出 JSON
2. 不要虚构不存在的流程、认证、接口、字段或提交能力
3. 可以基于原始文字材料识别流程名、流程描述、候选办理方式、是否存在提交能力、是否存在查询能力
4. 不仅要给出 flow 候选，还要显式指出可能遗漏的复杂语义，例如：子表、行操作、picker、审批字段、模板/说明文字、条件分支
4.1 如果补充 draftFlowModels，fieldSemantics.role 只能使用以下语义：
    applicant_input / attachment / instruction / approval_node / readonly / system_derived / runtime_feedback / picker / subtable_input / unknown
4.2 如果 deterministic 已经识别到流程，但字段角色/控件/是否申请人填写有误，只输出同 processCode 下需要修正的 fieldSemantics 补丁；必须带 fieldKey 或原字段 label，不能新造字段，不能复述未变化字段
5. 如果证据不足，就明确保守输出，不要瞎猜
6. flowArtifacts 只保留高置信候选
7. runtimeHypothesis.notes 要明确后续仍需验证的不确定点`;

type ModelingCandidateSource = {
  index: number;
  sourceType: string;
  sourceUrl: string | null;
  preview: string;
};

type ModelingLlmSupplement = {
  materialMap?: Partial<BootstrapMaterialMap>;
  flowArtifacts?: BootstrapFlowIrArtifact[];
  draftFlowModels?: BootstrapFlowModelArtifact[];
  semanticAudits?: BootstrapSemanticAuditArtifact[];
  runtimeHypothesis?: Partial<BootstrapRuntimeHypothesis>;
};

@Injectable()
export class ModelingAgent {
  private readonly logger = new Logger(ModelingAgent.name);
  private readonly llmClient = LLMClientFactory.createFromEnv();

  constructor(private readonly modelingTools: ModelingToolsService) {}

  async analyze(input: {
    sourceBundle: BootstrapSourceBundle;
  }): Promise<{
    materialMap: BootstrapMaterialMap;
    flowArtifacts: BootstrapFlowIrArtifact[];
    flowDefinitionArtifacts: BootstrapFlowDefinitionArtifact[];
    draftFlowModels: BootstrapFlowModelArtifact[];
    semanticAudits: BootstrapSemanticAuditArtifact[];
    runtimeHypothesis: BootstrapRuntimeHypothesis;
  }> {
    const materialMap = this.modelingTools.buildMaterialMap(input.sourceBundle);
    const deterministicFlowArtifacts = this.modelingTools.buildFlowIrArtifacts(input.sourceBundle);
    const deterministicFlowDefinitionArtifacts = this.modelingTools.buildFlowDefinitionArtifacts(input.sourceBundle);
    const deterministicDraftFlowModels = this.modelingTools.buildDraftFlowModelArtifacts(input.sourceBundle);
    const deterministicSemanticAudits = this.modelingTools.buildSemanticAuditArtifacts(
      input.sourceBundle,
      deterministicDraftFlowModels,
    );
    const deterministicRuntimeHypothesis = this.modelingTools.buildInitialRuntimeHypothesis(
      input.sourceBundle,
      materialMap,
      deterministicFlowArtifacts,
      deterministicDraftFlowModels,
    );
    const llmSupplement = await this.analyzeWithLLM(input.sourceBundle, {
      materialMap,
      flowArtifacts: deterministicFlowArtifacts,
      draftFlowModels: deterministicDraftFlowModels,
      semanticAudits: deterministicSemanticAudits,
      runtimeHypothesis: deterministicRuntimeHypothesis,
    }).catch((error: any) => {
      this.logger.warn(`ModelingAgent LLM supplement failed, using deterministic result only: ${error.message}`);
      return null;
    });

    const flowArtifacts = this.mergeFlowArtifacts(
      deterministicFlowArtifacts,
      llmSupplement?.flowArtifacts || [],
    );
    const draftFlowModels = this.mergeFlowModels(
      deterministicDraftFlowModels,
      llmSupplement?.draftFlowModels || [],
    );
    const semanticAudits = this.mergeSemanticAudits(
      this.modelingTools.buildSemanticAuditArtifacts(input.sourceBundle, draftFlowModels),
      llmSupplement?.semanticAudits || [],
      draftFlowModels,
    );
    const auditedDraftFlowModels = this.applySemanticAuditsToFlowModels(draftFlowModels, semanticAudits);
    const mergedMaterialMap = this.mergeMaterialMap(
      materialMap,
      llmSupplement?.materialMap || null,
      flowArtifacts,
    );
    const runtimeHypothesis = this.mergeRuntimeHypothesis(
      deterministicRuntimeHypothesis,
      llmSupplement?.runtimeHypothesis || null,
      flowArtifacts,
      semanticAudits,
    );

    return {
      materialMap: mergedMaterialMap,
      flowArtifacts,
      flowDefinitionArtifacts: deterministicFlowDefinitionArtifacts,
      draftFlowModels: auditedDraftFlowModels,
      semanticAudits,
      runtimeHypothesis,
    };
  }

  private async analyzeWithLLM(
    sourceBundle: BootstrapSourceBundle,
    deterministic: {
      materialMap: BootstrapMaterialMap;
      flowArtifacts: BootstrapFlowIrArtifact[];
      draftFlowModels: BootstrapFlowModelArtifact[];
      semanticAudits: BootstrapSemanticAuditArtifact[];
      runtimeHypothesis: BootstrapRuntimeHypothesis;
    },
  ): Promise<ModelingLlmSupplement | null> {
    const candidateSources = sourceBundle.sources
      .filter((source) => typeof source.sourceContent === 'string' && source.sourceContent.trim())
      .map((source, index) => ({
        index: index + 1,
        sourceType: source.sourceType,
        sourceUrl: source.sourceUrl || null,
        preview: String(source.sourceContent || '').trim().slice(0, 8000),
      }))
      .filter((source) => source.preview);

    const shouldUseLlm = candidateSources.length > 0 && this.hasConfiguredLlm();
    if (!shouldUseLlm) {
      return null;
    }

    if (deterministic.draftFlowModels.length >= this.getScopedModelingFlowThreshold()) {
      return this.analyzeFlowModelBatchesWithLLM(sourceBundle, deterministic, candidateSources);
    }

    const messages: LLMMessage[] = [
      { role: 'system', content: MODELING_SYSTEM_PROMPT },
      {
        role: 'user',
        content: JSON.stringify({
          sourceBundle: {
            jobId: sourceBundle.jobId,
            oaUrl: sourceBundle.oaUrl,
            accessMode: sourceBundle.accessMode,
            bootstrapMode: sourceBundle.bootstrapMode,
            identityScope: sourceBundle.identityScope,
          },
          deterministic,
          candidateSources,
          expectedShape: {
            materialMap: {
              candidateAccessModes: ['backend_api', 'direct_link', 'text_guide'],
              notes: ['...'],
            },
            flowArtifacts: [{
              flowCode: 'string',
              processName: 'string',
              category: 'string|null',
              description: 'string|null',
              fieldCount: 0,
              hasSubmitCapability: true,
              hasQueryCapability: false,
              accessMode: 'api|url|rpa|unknown',
            }],
            semanticAudits: [{
              processCode: 'string',
              processName: 'string',
              confirmedFieldKeys: ['string'],
              suspectedFieldKeys: ['string'],
              suspectedTableIds: ['string'],
              suspectedBranchIds: ['string'],
              noiseFieldKeys: ['string'],
              unresolvedItems: [{
                issueId: 'string',
                severity: 'low|medium|high',
                category: 'field|control|table|branch|attachment|post_action|runtime|truth',
                message: 'string',
              }],
              notes: ['string'],
            }],
            runtimeHypothesis: {
              accessMode: 'string',
              requiresAuthValidation: true,
              requiresReachabilityValidation: true,
              requiresRuntimeEvidence: true,
              candidateFlowCount: 0,
              notes: ['...'],
            },
            draftFlowModels: [{
              processCode: 'string',
              processName: 'string',
              fieldSemantics: [{
                fieldKey: 'string',
                label: 'string',
                role: 'applicant_input|attachment|instruction|approval_node|readonly|system_derived|runtime_feedback|picker|subtable_input|unknown',
              }],
            }],
          },
        }),
      },
    ];

    try {
      return await this.requestModelingLlmSupplement(messages, {
        trace: {
          scope: 'worker.bootstrap.modeling',
          metadata: {
            bootstrapJobId: sourceBundle.jobId,
            candidateSourceCount: candidateSources.length,
            deterministicFlowCount: deterministic.flowArtifacts.length,
          },
        },
      });
    } catch (error) {
      if (deterministic.draftFlowModels.length > 0) {
        this.logger.warn(`Whole-job modeling LLM failed, retrying scoped flow-model batches: ${(error as Error).message}`);
        return this.analyzeFlowModelBatchesWithLLM(sourceBundle, deterministic, candidateSources);
      }
      throw error;
    }
  }

  private async analyzeFlowModelBatchesWithLLM(
    sourceBundle: BootstrapSourceBundle,
    deterministic: {
      materialMap: BootstrapMaterialMap;
      flowArtifacts: BootstrapFlowIrArtifact[];
      draftFlowModels: BootstrapFlowModelArtifact[];
      semanticAudits: BootstrapSemanticAuditArtifact[];
      runtimeHypothesis: BootstrapRuntimeHypothesis;
    },
    candidateSources: ModelingCandidateSource[],
  ): Promise<ModelingLlmSupplement> {
    const batchSize = this.getScopedModelingBatchSize();
    const batches = this.chunkArray(deterministic.draftFlowModels, batchSize);
    const semanticAuditByCode = new Map(
      deterministic.semanticAudits.map((audit) => [audit.processCode, audit]),
    );
    const scopedSourceByCode = new Map(
      this.modelingTools.buildFlowScopedSourceArtifacts(sourceBundle)
        .map((artifact) => [artifact.processCode, artifact] as const),
    );
    const sourceSummary = candidateSources.map((source) => ({
      index: source.index,
      sourceType: source.sourceType,
      sourceUrl: source.sourceUrl,
      preview: source.preview.slice(0, 1200),
    }));

    const supplements = await this.mapWithConcurrency(
      batches,
      this.getScopedModelingConcurrency(),
      async (batch, batchIndex) => {
        const messages: LLMMessage[] = [
          { role: 'system', content: MODELING_SYSTEM_PROMPT },
          {
            role: 'user',
            content: JSON.stringify({
              task: '只针对本批已识别流程做字段语义纠偏。不要输出新流程、不要改流程编码、不要虚构字段；只输出需要修改的字段补丁，没有变化的字段不要输出，没有变化的流程可省略。你会同时看到每个流程自己的原始局部片段 scopedSourceEvidence，必须优先根据这个局部片段判断哪些字段其实是说明文字、示例占位、重复编号项、审批字段、只读值、系统自动值、picker、附件或明细字段，并通过 draftFlowModels.fieldSemantics 输出补丁，不要把它们保留为 applicant_input。只返回一个紧凑 JSON 对象，不要 markdown，不要解释文字。',
              sourceBundle: {
                jobId: sourceBundle.jobId,
                oaUrl: sourceBundle.oaUrl,
                accessMode: sourceBundle.accessMode,
                bootstrapMode: sourceBundle.bootstrapMode,
                identityScope: sourceBundle.identityScope,
              },
              materialSourceSummary: sourceSummary,
              scopedSourceEvidence: batch
                .map((flowModel) => scopedSourceByCode.get(flowModel.processCode))
                .filter(Boolean)
                .map((artifact) => ({
                  processCode: artifact!.processCode,
                  processName: artifact!.processName,
                  sourceType: artifact!.sourceType,
                  sourceMaturity: artifact!.sourceMaturity,
                  sourceExcerpt: artifact!.sourceExcerpt.slice(0, 3500),
                })),
              deterministic: {
                materialMap: deterministic.materialMap,
                flowArtifacts: deterministic.flowArtifacts
                  .filter((artifact) => batch.some((flowModel) => flowModel.processCode === artifact.flowCode)),
                draftFlowModels: batch.map((flowModel) => this.summarizeFlowModelForLlm(flowModel)),
                semanticAudits: batch
                  .map((flowModel) => semanticAuditByCode.get(flowModel.processCode))
                  .filter(Boolean),
                runtimeHypothesis: deterministic.runtimeHypothesis,
              },
              expectedShape: {
                draftFlowModels: [{
                  processCode: '已有流程编码',
                  processName: '已有流程名称',
                  fieldSemantics: [{
                    fieldKey: '已有字段 key',
                    label: '已有字段 label',
                    role: 'applicant_input|attachment|instruction|approval_node|readonly|system_derived|runtime_feedback|picker|subtable_input|unknown',
                    controlType: 'text|textarea|number|date|select|radio|checkbox|file|picker|table_cell|unknown',
                    required: true,
                    multiple: false,
                  }],
                }],
                semanticAudits: [{
                  processCode: '已有流程编码',
                  processName: '已有流程名称',
                  notes: ['本批纠偏依据或仍需 runtime 验证的不确定点'],
                }],
              },
            }),
          },
        ];

        return this.requestModelingLlmSupplement(messages, {
          maxTokens: this.getScopedModelingMaxTokens(),
          temperature: 0,
          trace: {
            scope: 'worker.bootstrap.modeling.flow_batch',
            metadata: {
              bootstrapJobId: sourceBundle.jobId,
              batchIndex: batchIndex + 1,
              batchSize: batch.length,
              totalBatches: batches.length,
            },
          },
        }).catch((error) => {
          this.logger.warn(`Scoped modeling LLM batch ${batchIndex + 1}/${batches.length} failed: ${error.message}`);
          return null;
        });
      },
    );

    const successful = supplements.filter((supplement): supplement is ModelingLlmSupplement => Boolean(supplement));
    return {
      draftFlowModels: successful.flatMap((supplement) => supplement.draftFlowModels || []),
      semanticAudits: successful.flatMap((supplement) => supplement.semanticAudits || []),
      runtimeHypothesis: {
        notes: [
          `已按 ${batches.length} 个流程批次完成字段语义纠偏；成功 ${successful.length}/${batches.length} 批。`,
        ],
      },
    };
  }

  private async requestModelingLlmSupplement(
    messages: LLMMessage[],
    options: LLMChatOptions,
  ): Promise<ModelingLlmSupplement> {
    const response = await this.withTimeout(
      this.llmClient.chat(messages, options),
      this.getLlmTimeoutMs(),
      'modeling_llm_timeout',
    );
    if (response.finishReason === 'length') {
      throw new Error('modeling_llm_truncated');
    }

    return this.parseModelingLlmSupplement(response.content);
  }

  private parseModelingLlmSupplement(contentValue: unknown): ModelingLlmSupplement {
    let content = typeof contentValue === 'string' ? contentValue.trim() : '';
    if (!content) {
      throw new Error('empty_modeling_response');
    }
    if (content.startsWith('```')) {
      content = content.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    }
    const parsed = this.parseJsonObjectFromModelingContent(content);

    return {
      materialMap: this.normalizePartialMaterialMap(parsed.materialMap),
      flowArtifacts: Array.isArray(parsed.flowArtifacts)
        ? parsed.flowArtifacts
          .map((artifact) => this.normalizeFlowArtifact(artifact))
          .filter((artifact): artifact is BootstrapFlowIrArtifact => Boolean(artifact))
        : [],
      draftFlowModels: Array.isArray(parsed.draftFlowModels)
        ? parsed.draftFlowModels
          .map((artifact) => this.normalizeFlowModel(artifact))
          .filter((artifact): artifact is BootstrapFlowModelArtifact => Boolean(artifact))
        : [],
      semanticAudits: Array.isArray(parsed.semanticAudits)
        ? parsed.semanticAudits
          .map((artifact) => this.normalizeSemanticAudit(artifact))
          .filter((artifact): artifact is BootstrapSemanticAuditArtifact => Boolean(artifact))
        : [],
      runtimeHypothesis: this.normalizePartialRuntimeHypothesis(parsed.runtimeHypothesis),
    };
  }

  private mergeFlowArtifacts(
    deterministicFlowArtifacts: BootstrapFlowIrArtifact[],
    llmFlowArtifacts: BootstrapFlowIrArtifact[],
  ) {
    const merged = new Map<string, BootstrapFlowIrArtifact>();

    for (const artifact of deterministicFlowArtifacts) {
      merged.set(this.buildFlowArtifactIdentity(artifact), artifact);
    }
    for (const artifact of llmFlowArtifacts) {
      const identity = this.buildFlowArtifactIdentity(artifact);
      if (!identity || merged.has(identity)) {
        continue;
      }
      merged.set(identity, artifact);
    }

    return [...merged.values()];
  }

  private mergeFlowModels(
    deterministicFlowModels: BootstrapFlowModelArtifact[],
    llmFlowModels: BootstrapFlowModelArtifact[],
  ) {
    const merged = new Map<string, BootstrapFlowModelArtifact>();
    for (const artifact of deterministicFlowModels) {
      merged.set(artifact.processCode, artifact);
    }
    for (const artifact of llmFlowModels) {
      if (!artifact.processCode) {
        continue;
      }
      const existing = merged.get(artifact.processCode);
      if (existing) {
        merged.set(
          artifact.processCode,
          this.modelingTools.refreshFlowModelDerivedState(
            this.mergeFlowModelSemanticPatch(existing, artifact),
          ),
        );
        continue;
      }

      if (this.isCompleteFlowModelArtifact(artifact)) {
        merged.set(artifact.processCode, this.modelingTools.refreshFlowModelDerivedState(artifact));
      }
    }
    return [...merged.values()];
  }

  private mergeFlowModelSemanticPatch(
    base: BootstrapFlowModelArtifact,
    patch: BootstrapFlowModelArtifact,
  ): BootstrapFlowModelArtifact {
    const patchFields = Array.isArray(patch.fieldSemantics)
      ? patch.fieldSemantics.filter((field) => this.isUsableFieldSemanticPatch(field))
      : [];
    if (patchFields.length === 0) {
      return base;
    }

    const byFieldKey = new Map<string, BootstrapFieldSemanticArtifact>();
    const byLabel = new Map<string, BootstrapFieldSemanticArtifact>();
    for (const field of patchFields) {
      const fieldKey = this.normalizeIdentity(field.fieldKey);
      const label = this.normalizeIdentity(field.label);
      if (fieldKey) {
        byFieldKey.set(fieldKey, field);
      }
      if (label) {
        byLabel.set(label, field);
      }
    }

    const nextFieldSemantics = (base.fieldSemantics || []).map((field) => {
      const fieldPatch = byFieldKey.get(this.normalizeIdentity(field.fieldKey))
        || byLabel.get(this.normalizeIdentity(field.label));
      if (!fieldPatch) {
        return field;
      }
      return this.mergeFieldSemantic(field, fieldPatch);
    });

    return {
      ...base,
      fieldSemantics: nextFieldSemantics,
      sourceEvidenceRefs: this.uniqueStrings([
        ...(base.sourceEvidenceRefs || []),
        ...(patch.sourceEvidenceRefs || []),
        'llm_semantic_patch',
      ]),
    };
  }

  private mergeFieldSemantic(
    base: BootstrapFieldSemanticArtifact,
    patch: BootstrapFieldSemanticArtifact,
  ): BootstrapFieldSemanticArtifact {
    const role = this.normalizeFieldRole(patch.role) || base.role;
    const controlType = this.normalizeControlType(patch.controlType) || base.controlType;
    const stage = this.normalizeFieldStage(patch.stage) || this.inferStageFromRole(role, base.stage);
    const editable = this.isApplicantWritableRole(role);
    const confidence = Number.isFinite(patch.confidence)
      ? this.clamp(Number(patch.confidence), 0.45, 0.99)
      : Math.max(base.confidence || 0, 0.78);

    return {
      ...base,
      label: String(patch.label || base.label || '').trim() || base.label,
      role,
      controlType,
      stage,
      pickerType: patch.pickerType ?? base.pickerType,
      required: typeof patch.required === 'boolean' ? patch.required : base.required,
      multiple: typeof patch.multiple === 'boolean' ? patch.multiple : base.multiple,
      editable,
      options: Array.isArray(patch.options) && patch.options.length > 0
        ? patch.options.map((option) => String(option || '').trim()).filter(Boolean)
        : base.options,
      description: typeof patch.description === 'string' && patch.description.trim()
        ? patch.description.trim()
        : base.description,
      example: typeof patch.example === 'string' && patch.example.trim()
        ? patch.example.trim()
        : base.example,
      constraints: Array.isArray(patch.constraints) && patch.constraints.length > 0
        ? patch.constraints
        : base.constraints,
      confidence,
      sourceEvidenceRefs: this.uniqueStrings([
        ...(base.sourceEvidenceRefs || []),
        ...(Array.isArray(patch.sourceEvidenceRefs) ? patch.sourceEvidenceRefs : []),
        'llm_semantic_patch',
      ]),
    };
  }

  private mergeSemanticAudits(
    deterministicSemanticAudits: BootstrapSemanticAuditArtifact[],
    llmSemanticAudits: BootstrapSemanticAuditArtifact[],
    flowModels: BootstrapFlowModelArtifact[],
  ) {
    const merged = new Map<string, BootstrapSemanticAuditArtifact>();
    for (const artifact of deterministicSemanticAudits) {
      merged.set(artifact.processCode, artifact);
    }
    for (const artifact of llmSemanticAudits) {
      if (!artifact.processCode) {
        continue;
      }
      const existing = merged.get(artifact.processCode);
      merged.set(
        artifact.processCode,
        existing
          ? this.mergeSemanticAudit(existing, artifact)
          : artifact,
      );
    }

    for (const flowModel of flowModels) {
      if (merged.has(flowModel.processCode)) {
        continue;
      }
      merged.set(flowModel.processCode, {
        processCode: flowModel.processCode,
        processName: flowModel.processName,
        confirmedFieldKeys: flowModel.fieldSemantics.map((field) => field.fieldKey),
        suspectedFieldKeys: [],
        suspectedTableIds: flowModel.tableSchemas.map((table) => table.tableId),
        suspectedBranchIds: flowModel.branchRules.map((branch) => branch.branchId),
        noiseFieldKeys: [],
        unresolvedItems: flowModel.verificationState.unresolvedItems,
        notes: [],
      });
    }

    return [...merged.values()];
  }

  private mergeSemanticAudit(
    base: BootstrapSemanticAuditArtifact,
    patch: BootstrapSemanticAuditArtifact,
  ): BootstrapSemanticAuditArtifact {
    const noiseFieldKeys = this.uniqueStrings([
      ...(base.noiseFieldKeys || []),
      ...(patch.noiseFieldKeys || []),
    ]);
    const noiseFieldKeySet = new Set(noiseFieldKeys);
    const confirmedFieldKeys = this.uniqueStrings([
      ...(base.confirmedFieldKeys || []),
      ...(patch.confirmedFieldKeys || []),
    ]).filter((fieldKey) => !noiseFieldKeySet.has(fieldKey));
    const suspectedFieldKeys = this.uniqueStrings([
      ...(base.suspectedFieldKeys || []),
      ...(patch.suspectedFieldKeys || []),
    ]).filter((fieldKey) => !noiseFieldKeySet.has(fieldKey));

    return {
      ...base,
      confirmedFieldKeys,
      suspectedFieldKeys,
      noiseFieldKeys,
      suspectedTableIds: this.uniqueStrings([
        ...(base.suspectedTableIds || []),
        ...(patch.suspectedTableIds || []),
      ]),
      suspectedBranchIds: this.uniqueStrings([
        ...(base.suspectedBranchIds || []),
        ...(patch.suspectedBranchIds || []),
      ]),
      unresolvedItems: [
        ...(base.unresolvedItems || []),
        ...(patch.unresolvedItems || []),
      ],
      notes: this.uniqueStrings([
        ...(base.notes || []),
        ...(patch.notes || []),
      ]),
    };
  }

  private applySemanticAuditsToFlowModels(
    flowModels: BootstrapFlowModelArtifact[],
    semanticAudits: BootstrapSemanticAuditArtifact[],
  ) {
    const auditByProcessCode = new Map(
      (semanticAudits || []).map((audit) => [audit.processCode, audit] as const),
    );

    return (flowModels || []).map((flowModel) => {
      const audit = auditByProcessCode.get(flowModel.processCode);
      if (!audit) {
        return flowModel;
      }
      return this.applySemanticAuditToFlowModel(flowModel, audit);
    });
  }

  private applySemanticAuditToFlowModel(
    flowModel: BootstrapFlowModelArtifact,
    semanticAudit: BootstrapSemanticAuditArtifact,
  ): BootstrapFlowModelArtifact {
    const noisyFieldKeys = this.resolveSemanticAuditNoiseFieldKeys(semanticAudit);
    if (noisyFieldKeys.size === 0) {
      return flowModel;
    }

    const nextFieldSemantics = (flowModel.fieldSemantics || []).map((field) => {
      const fieldKey = String(field.fieldKey || '').trim();
      if (!fieldKey || !noisyFieldKeys.has(fieldKey)) {
        return field;
      }

      return {
        ...field,
        role: 'instruction' as const,
        required: false,
        editable: false,
        expectedRuntimeLearning: [],
        sourceEvidenceRefs: this.uniqueStrings([
          ...(field.sourceEvidenceRefs || []),
          'semantic_audit:noise_field',
        ]),
      };
    });

    const nextLaunchFieldKeys = (flowModel.launchContext?.launchFieldKeys || [])
      .filter((fieldKey) => !noisyFieldKeys.has(String(fieldKey || '').trim()));
    const nextUnresolvedItems = (flowModel.verificationState.unresolvedItems || []).filter((issue) => {
      const issueFieldKey = String(issue.fieldKey || '').trim();
      if (issueFieldKey && noisyFieldKeys.has(issueFieldKey)) {
        return false;
      }
      const issueId = String(issue.issueId || '').trim();
      if (!issueId) {
        return true;
      }
      return ![...noisyFieldKeys].some((fieldKey) =>
        issueId === `field_contract:${fieldKey}:unverified`
        || issueId === `field:noisy:${fieldKey}`
        || issueId.includes(`:${fieldKey}:`),
      );
    });

    return this.removeSemanticAuditNoiseFromVerificationState(
      this.modelingTools.refreshFlowModelDerivedState({
        ...flowModel,
        fieldSemantics: nextFieldSemantics,
        launchContext: {
          ...flowModel.launchContext,
          launchFieldKeys: nextLaunchFieldKeys,
        },
        verificationState: {
          ...flowModel.verificationState,
          unresolvedItems: nextUnresolvedItems,
        },
      }),
      noisyFieldKeys,
    );
  }

  private removeSemanticAuditNoiseFromVerificationState(
    flowModel: BootstrapFlowModelArtifact,
    noisyFieldKeys: Set<string>,
  ): BootstrapFlowModelArtifact {
    if (noisyFieldKeys.size === 0) {
      return flowModel;
    }

    const unresolvedItems = (flowModel.verificationState.unresolvedItems || []).filter((issue) => {
      const issueFieldKey = String(issue.fieldKey || '').trim();
      if (issueFieldKey && noisyFieldKeys.has(issueFieldKey)) {
        return false;
      }
      const issueId = String(issue.issueId || '').trim();
      if (!issueId) {
        return true;
      }
      return ![...noisyFieldKeys].some((fieldKey) =>
        issueId === `field:noisy:${fieldKey}`
        || issueId === `field_contract:${fieldKey}:unverified`
        || issueId.includes(`:${fieldKey}:`),
      );
    });
    const fieldSemantics = flowModel.fieldSemantics || [];
    const contractRelevantFields = fieldSemantics.filter((field) => this.requiresRuntimeFieldContract(field.role));
    const semanticOnlyFieldCount = contractRelevantFields.filter((field) => field.contractStatus === 'semantic_only').length;
    const runtimeVerifiedFieldCount = contractRelevantFields.filter((field) => field.contractStatus === 'runtime_verified').length;
    const approvalCount = unresolvedItems.filter((issue) => String(issue.issueId || '').startsWith('field:approval')).length;
    const fieldCoverageScore = this.roundScore(this.clamp(1 - (approvalCount * 0.05), 0.42, 1));
    const semanticOnlyPenalty = contractRelevantFields.length === 0
      ? 0
      : Math.min(0.45, semanticOnlyFieldCount / contractRelevantFields.length * 0.45);
    const verificationState = flowModel.verificationState;
    const completenessScore = this.roundScore(
      ((fieldCoverageScore - semanticOnlyPenalty) * 0.24)
      + (verificationState.controlCoverageScore * 0.16)
      + (verificationState.tableCoverageScore * 0.16)
      + (verificationState.branchCoverageScore * 0.12)
      + (verificationState.submitReliabilityScore * 0.18)
      + (verificationState.businessTruthScore * 0.14),
    );
    const publishRisk = unresolvedItems.some((issue) => issue.severity === 'high') || completenessScore < 0.6
      ? 'high'
      : unresolvedItems.length > 0 || completenessScore < 0.78
        ? 'medium'
        : 'low';

    return {
      ...flowModel,
      verificationState: {
        ...verificationState,
        completenessScore,
        fieldCoverageScore,
        semanticOnlyFieldCount,
        runtimeVerifiedFieldCount,
        publishRisk,
        unresolvedItems,
      },
    };
  }

  private requiresRuntimeFieldContract(role: unknown) {
    const normalized = String(role || '').trim();
    return normalized === 'applicant_input'
      || normalized === 'attachment'
      || normalized === 'picker'
      || normalized === 'subtable_input';
  }

  private roundScore(value: number) {
    return Math.round(this.clamp(value, 0, 1) * 100) / 100;
  }

  private resolveSemanticAuditNoiseFieldKeys(semanticAudit: BootstrapSemanticAuditArtifact) {
    const noiseFieldKeys = new Set<string>();
    for (const fieldKey of semanticAudit.noiseFieldKeys || []) {
      const normalized = String(fieldKey || '').trim();
      if (normalized) {
        noiseFieldKeys.add(normalized);
      }
    }
    for (const issue of semanticAudit.unresolvedItems || []) {
      const issueId = String(issue?.issueId || '').trim();
      const issueFieldKey = String(issue?.fieldKey || '').trim();
      if (issueId.startsWith('field:noisy:')) {
        const resolved = issueFieldKey || issueId.slice('field:noisy:'.length).trim();
        if (resolved) {
          noiseFieldKeys.add(resolved);
        }
      }
    }
    return noiseFieldKeys;
  }

  private mergeMaterialMap(
    deterministic: BootstrapMaterialMap,
    llmSupplement: Partial<BootstrapMaterialMap> | null,
    flowArtifacts: BootstrapFlowIrArtifact[],
  ): BootstrapMaterialMap {
    const candidateAccessModes = new Set([
      ...(deterministic.candidateAccessModes || []),
      ...((llmSupplement?.candidateAccessModes || []).map((mode) => String(mode || '').trim()).filter(Boolean)),
      ...flowArtifacts.map((artifact) => artifact.accessMode === 'url'
        ? 'direct_link'
        : artifact.accessMode === 'rpa'
          ? 'text_guide'
          : artifact.accessMode),
    ]);
    const notes = [
      ...(deterministic.notes || []),
      ...((llmSupplement?.notes || []).map((note) => String(note || '').trim()).filter(Boolean)),
    ];

    return {
      ...deterministic,
      candidateAccessModes: [...candidateAccessModes],
      flowCandidateCount: flowArtifacts.length > 0
        ? flowArtifacts.length
        : Math.max(deterministic.flowCandidateCount, Number(llmSupplement?.flowCandidateCount || 0)),
      notes: [...new Set(notes)],
    };
  }

  private mergeRuntimeHypothesis(
    deterministic: BootstrapRuntimeHypothesis,
    llmSupplement: Partial<BootstrapRuntimeHypothesis> | null,
    flowArtifacts: BootstrapFlowIrArtifact[],
    semanticAudits: BootstrapSemanticAuditArtifact[],
  ): BootstrapRuntimeHypothesis {
    const notes = [
      ...(deterministic.notes || []),
      ...((llmSupplement?.notes || []).map((note) => String(note || '').trim()).filter(Boolean)),
    ];
    const unresolvedCount = semanticAudits.reduce((sum, audit) => sum + audit.unresolvedItems.length, 0);

    return {
      accessMode: String(llmSupplement?.accessMode || deterministic.accessMode || 'unknown').trim() || 'unknown',
      requiresAuthValidation: typeof llmSupplement?.requiresAuthValidation === 'boolean'
        ? llmSupplement.requiresAuthValidation
        : deterministic.requiresAuthValidation,
      requiresReachabilityValidation: typeof llmSupplement?.requiresReachabilityValidation === 'boolean'
        ? llmSupplement.requiresReachabilityValidation
        : deterministic.requiresReachabilityValidation,
      requiresRuntimeEvidence: typeof llmSupplement?.requiresRuntimeEvidence === 'boolean'
        ? llmSupplement.requiresRuntimeEvidence
        : deterministic.requiresRuntimeEvidence,
      candidateFlowCount: flowArtifacts.length > 0
        ? flowArtifacts.length
        : Math.max(deterministic.candidateFlowCount, Number(llmSupplement?.candidateFlowCount || 0)),
      notes: [...new Set([
        ...notes,
        unresolvedCount > 0
          ? `当前 semantic audit 仍有 ${unresolvedCount} 个未解决问题，需要 runtime probe。`
          : '当前 semantic audit 未检测到需要阻断发布的未解决问题。',
      ])],
    };
  }

  private normalizePartialMaterialMap(value: unknown): Partial<BootstrapMaterialMap> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }
    const record = value as Record<string, any>;

    return {
      candidateAccessModes: Array.isArray(record.candidateAccessModes)
        ? record.candidateAccessModes.map((mode) => String(mode || '').trim()).filter(Boolean)
        : undefined,
      flowCandidateCount: Number.isFinite(record.flowCandidateCount)
        ? Number(record.flowCandidateCount)
        : undefined,
      notes: Array.isArray(record.notes)
        ? record.notes.map((note) => String(note || '').trim()).filter(Boolean)
        : undefined,
    };
  }

  private normalizePartialRuntimeHypothesis(value: unknown): Partial<BootstrapRuntimeHypothesis> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }
    const record = value as Record<string, any>;

    return {
      accessMode: String(record.accessMode || '').trim() || undefined,
      requiresAuthValidation: typeof record.requiresAuthValidation === 'boolean'
        ? record.requiresAuthValidation
        : undefined,
      requiresReachabilityValidation: typeof record.requiresReachabilityValidation === 'boolean'
        ? record.requiresReachabilityValidation
        : undefined,
      requiresRuntimeEvidence: typeof record.requiresRuntimeEvidence === 'boolean'
        ? record.requiresRuntimeEvidence
        : undefined,
      candidateFlowCount: Number.isFinite(record.candidateFlowCount)
        ? Number(record.candidateFlowCount)
        : undefined,
      notes: Array.isArray(record.notes)
        ? record.notes.map((note) => String(note || '').trim()).filter(Boolean)
        : undefined,
    };
  }

  private normalizeFlowArtifact(value: unknown): BootstrapFlowIrArtifact | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    const record = value as Record<string, any>;
    const flowCode = String(record.flowCode || record.processCode || record.processName || '').trim();
    const processName = String(record.processName || record.flowCode || '').trim();
    if (!flowCode || !processName) {
      return null;
    }

    const accessMode = record.accessMode === 'api' || record.accessMode === 'url' || record.accessMode === 'rpa'
      ? record.accessMode
      : 'unknown';

    return {
      flowCode,
      processName,
      category: String(record.category || '').trim() || null,
      description: String(record.description || '').trim() || null,
      fieldCount: Number.isFinite(record.fieldCount) ? Number(record.fieldCount) : 0,
      hasSubmitCapability: Boolean(record.hasSubmitCapability),
      hasQueryCapability: Boolean(record.hasQueryCapability),
      accessMode,
    };
  }

  private normalizeFlowModel(value: unknown): BootstrapFlowModelArtifact | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    const record = value as Record<string, any>;
    const processCode = String(record.processCode || '').trim();
    const processName = String(record.processName || '').trim();
    if (!processCode || !processName) {
      return null;
    }
    return record as unknown as BootstrapFlowModelArtifact;
  }

  private normalizeSemanticAudit(value: unknown): BootstrapSemanticAuditArtifact | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    const record = value as Record<string, any>;
    const processCode = String(record.processCode || '').trim();
    const processName = String(record.processName || '').trim();
    if (!processCode || !processName) {
      return null;
    }
    return record as BootstrapSemanticAuditArtifact;
  }

  private buildFlowArtifactIdentity(artifact: BootstrapFlowIrArtifact) {
    return `${artifact.flowCode}::${artifact.processName}`.trim();
  }

  private hasConfiguredLlm() {
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) {
      return false;
    }
    return Boolean(
      process.env.LLM_API_KEY
      || process.env.OPENAI_API_KEY
      || process.env.ANTHROPIC_API_KEY,
    );
  }

  private getLlmTimeoutMs() {
    const raw = Number(process.env.BOOTSTRAP_MODELING_LLM_TIMEOUT_MS || DEFAULT_MODELING_LLM_TIMEOUT_MS);
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MODELING_LLM_TIMEOUT_MS;
  }

  private getScopedModelingFlowThreshold() {
    const raw = Number(process.env.BOOTSTRAP_MODELING_FLOW_SCOPE_THRESHOLD || 12);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 12;
  }

  private getScopedModelingBatchSize() {
    const raw = Number(process.env.BOOTSTRAP_MODELING_FLOW_BATCH_SIZE || 1);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 1;
  }

  private getScopedModelingConcurrency() {
    const raw = Number(process.env.BOOTSTRAP_MODELING_FLOW_CONCURRENCY || 2);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 2;
  }

  private getScopedModelingMaxTokens() {
    const raw = Number(process.env.BOOTSTRAP_MODELING_FLOW_MAX_TOKENS || 6000);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 6000;
  }

  private async withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    errorMessage: string,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(errorMessage)), timeoutMs);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  private parseJsonObjectFromModelingContent(content: string): Record<string, any> {
    try {
      return JSON.parse(content) as Record<string, any>;
    } catch (firstError) {
      const extracted = this.extractJsonObjectCandidate(content);
      if (extracted && extracted !== content) {
        try {
          return JSON.parse(extracted) as Record<string, any>;
        } catch {
          // Preserve the original parse error because it points to the model response quality problem.
        }
      }
      throw firstError;
    }
  }

  private extractJsonObjectCandidate(content: string) {
    const start = content.indexOf('{');
    const end = content.lastIndexOf('}');
    if (start < 0 || end <= start) {
      return null;
    }
    return content.slice(start, end + 1).trim();
  }

  private summarizeFlowModelForLlm(flowModel: BootstrapFlowModelArtifact) {
    return {
      processCode: flowModel.processCode,
      processName: flowModel.processName,
      accessMode: flowModel.accessMode,
      sourceMaturity: flowModel.sourceMaturity || null,
      launchContext: {
        launchFieldKeys: flowModel.launchContext?.launchFieldKeys || [],
        launchInteractionCount: flowModel.launchContext?.launchInteractionCount || 0,
      },
      fieldSemantics: (flowModel.fieldSemantics || []).map((field) => ({
        fieldKey: field.fieldKey,
        label: field.label,
        role: field.role,
        controlType: field.controlType,
        pickerType: field.pickerType || null,
        required: field.required,
        multiple: field.multiple,
        editable: field.editable,
        options: field.options || [],
        description: field.description || null,
        example: field.example || null,
        contractStatus: field.contractStatus || null,
        confidence: field.confidence,
      })),
      tableSchemas: (flowModel.tableSchemas || []).map((table) => ({
        tableId: table.tableId,
        tableName: table.tableName,
        rowMode: table.rowMode,
        rowOperations: table.rowOperations || [],
        runtimeVerified: table.runtimeVerified,
        columns: (table.columns || []).map((column) => ({
          columnKey: column.columnKey,
          label: column.label,
          controlType: column.controlType,
          required: column.required,
          multiple: column.multiple,
          options: column.options || [],
        })),
      })),
      branchRules: (flowModel.branchRules || []).map((branch) => ({
        branchId: branch.branchId,
        condition: branch.condition,
        effect: branch.effect,
        verified: branch.verified,
      })),
      verificationState: {
        completenessScore: flowModel.verificationState?.completenessScore,
        publishRisk: flowModel.verificationState?.publishRisk,
        semanticOnlyFieldCount: flowModel.verificationState?.semanticOnlyFieldCount,
        unresolvedItems: (flowModel.verificationState?.unresolvedItems || []).map((issue) => ({
          issueId: issue.issueId,
          severity: issue.severity,
          category: issue.category,
          fieldKey: issue.fieldKey || null,
          message: issue.message,
        })),
      },
    };
  }

  private chunkArray<T>(items: T[], size: number): T[][] {
    const safeSize = Math.max(1, Math.floor(size));
    const chunks: T[][] = [];
    for (let index = 0; index < items.length; index += safeSize) {
      chunks.push(items.slice(index, index + safeSize));
    }
    return chunks;
  }

  private async mapWithConcurrency<T, R>(
    items: T[],
    concurrency: number,
    mapper: (item: T, index: number) => Promise<R>,
  ): Promise<R[]> {
    const results = new Array<R>(items.length);
    let nextIndex = 0;
    const workerCount = Math.min(Math.max(1, concurrency), items.length);
    await Promise.all(Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        results[currentIndex] = await mapper(items[currentIndex], currentIndex);
      }
    }));
    return results;
  }

  private isCompleteFlowModelArtifact(value: BootstrapFlowModelArtifact) {
    return Boolean(
      value
      && value.processCode
      && value.processName
      && Array.isArray(value.fieldSemantics)
      && Array.isArray(value.groupSchemas)
      && Array.isArray(value.tableSchemas)
      && Array.isArray(value.controlGraph)
      && Array.isArray(value.branchRules)
      && Array.isArray(value.attachmentSemantics)
      && Array.isArray(value.postActions)
      && value.runtimeModel
      && value.verificationState,
    );
  }

  private isUsableFieldSemanticPatch(value: unknown): value is BootstrapFieldSemanticArtifact {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }
    const record = value as Record<string, any>;
    return Boolean(
      this.normalizeIdentity(record.fieldKey).length > 0
      || this.normalizeIdentity(record.label).length > 0,
    );
  }

  private normalizeFieldRole(value: unknown): BootstrapFieldSemanticArtifact['role'] | null {
    const role = String(value || '').trim();
    switch (role) {
      case 'applicant_input':
      case 'attachment':
      case 'instruction':
      case 'approval_node':
      case 'readonly':
      case 'system_derived':
      case 'runtime_feedback':
      case 'picker':
      case 'subtable_input':
      case 'unknown':
        return role;
      default:
        return null;
    }
  }

  private normalizeControlType(value: unknown): BootstrapFieldSemanticArtifact['controlType'] | null {
    const controlType = String(value || '').trim();
    switch (controlType) {
      case 'text':
      case 'textarea':
      case 'number':
      case 'date':
      case 'select':
      case 'radio':
      case 'checkbox':
      case 'file':
      case 'picker':
      case 'table_cell':
      case 'unknown':
        return controlType;
      default:
        return null;
    }
  }

  private normalizeFieldStage(value: unknown): BootstrapFieldSemanticArtifact['stage'] | null {
    const stage = String(value || '').trim();
    switch (stage) {
      case 'launch':
      case 'approval':
      case 'post_submit':
      case 'runtime_feedback':
      case 'unknown':
        return stage;
      default:
        return null;
    }
  }

  private inferStageFromRole(
    role: BootstrapFieldSemanticArtifact['role'],
    fallback: BootstrapFieldSemanticArtifact['stage'],
  ): BootstrapFieldSemanticArtifact['stage'] {
    if (role === 'approval_node') {
      return 'approval';
    }
    if (role === 'runtime_feedback') {
      return 'runtime_feedback';
    }
    return fallback || 'launch';
  }

  private isApplicantWritableRole(role: BootstrapFieldSemanticArtifact['role']) {
    return role === 'applicant_input'
      || role === 'attachment'
      || role === 'picker'
      || role === 'subtable_input';
  }

  private normalizeIdentity(value: unknown) {
    return String(value || '').trim();
  }

  private uniqueStrings(values: unknown[]) {
    return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
  }

  private clamp(value: number, min: number, max: number) {
    return Math.max(min, Math.min(max, value));
  }
}
