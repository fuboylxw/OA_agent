import { Injectable } from '@nestjs/common';
import {
  hasPageFlowNetworkRequest,
  isDirectLinkPageFlowDefinition,
  parsePageFlowDefinitions,
  resolvePageFieldRole,
  type PageFieldBinding,
  type PageFlowDefinition,
  type PageStepDefinition,
} from '@uniflow/shared-types';
import { createHash } from 'crypto';
import type {
  BootstrapAttachmentSemanticArtifact,
  BootstrapBranchRuleArtifact,
  BootstrapControlGraphNode,
  BootstrapControlType,
  BootstrapCriticReportArtifact,
  BootstrapFieldConstraint,
  BootstrapFieldSemanticArtifact,
  BootstrapFlowDefinitionArtifact,
  BootstrapFlowIrArtifact,
  BootstrapFlowModelArtifact,
  BootstrapGroupSchemaArtifact,
  BootstrapMaterialMap,
  BootstrapPostActionArtifact,
  BootstrapRuntimeHypothesis,
  BootstrapRuntimeModelArtifact,
  BootstrapSemanticAuditArtifact,
  BootstrapSourceBundle,
  BootstrapTableSchemaArtifact,
  BootstrapVerificationIssue,
  BootstrapVerificationStateArtifact,
} from '../contracts/bootstrap-runtime.types';
import { SharedToolsService } from './shared-tools.service';
import { StructuredGuideToolsService } from './structured-guide-tools.service';
import {
  hasCurrentBootstrapPageFlowMaterialSourceType,
  hasHistoricalBootstrapPageFlowMaterialSourceType,
  normalizeDefinitionsForBootstrapSourceContext,
  scoreBootstrapPageFlowSourceCandidate,
} from '../../utils/bootstrap-page-flow-source.util';

@Injectable()
export class ModelingToolsService {
  constructor(
    private readonly sharedTools: SharedToolsService,
    private readonly structuredGuideTools: StructuredGuideToolsService,
  ) {}

  buildMaterialMap(sourceBundle: BootstrapSourceBundle): BootstrapMaterialMap {
    const detectedSourceKinds = new Set<string>();
    const candidateAccessModes = new Set<string>();
    let hasApiDocSource = false;
    let hasPageFlowSource = false;
    let hasTextGuideSource = false;
    let hasStructuredFlowDefinitions = false;
    let flowCandidateCount = 0;
    const notes: string[] = [];

    for (const source of sourceBundle.sources) {
      detectedSourceKinds.add(source.sourceType);
      const contentKind = this.sharedTools.summarizeContentKind(source.sourceContent);
      if (contentKind !== 'empty') {
        detectedSourceKinds.add(contentKind);
      }

      if (['openapi', 'swagger', 'custom'].includes(source.sourceType) || contentKind === 'openapi_like') {
        hasApiDocSource = true;
        candidateAccessModes.add('backend_api');
      }

      const definitions = this.resolveFlowDefinitionsFromSource(source, sourceBundle);
      if (definitions.length > 0) {
        hasPageFlowSource = true;
        hasStructuredFlowDefinitions = true;
        flowCandidateCount += definitions.length;
        for (const definition of definitions) {
          const directLink = isDirectLinkPageFlowDefinition(definition);
          candidateAccessModes.add(directLink ? 'direct_link' : 'text_guide');
        }
      } else if (contentKind === 'structured_text_guide') {
        hasPageFlowSource = true;
        hasTextGuideSource = true;
        candidateAccessModes.add('text_guide');
      } else if (hasCurrentBootstrapPageFlowMaterialSourceType(source.sourceType)) {
        hasPageFlowSource = true;
      } else if (hasHistoricalBootstrapPageFlowMaterialSourceType(source.sourceType)) {
        hasPageFlowSource = true;
        notes.push(`检测到历史页面流程兼容材料（${source.sourceType}），但当前尚未从中恢复出结构化 flow 定义。`);
      }
    }

    if (sourceBundle.accessMode) {
      candidateAccessModes.add(sourceBundle.accessMode);
    }

    if (flowCandidateCount === 0 && hasPageFlowSource) {
      notes.push('页面流程材料存在，但尚未从原始内容中解析出结构化 flow 定义。');
    }

    if (hasApiDocSource && hasPageFlowSource) {
      notes.push('检测到 API 与页面流程混合材料，后续应由 planner 决定优先验证路径。');
    }

    return {
      detectedSourceKinds: [...detectedSourceKinds],
      candidateAccessModes: [...candidateAccessModes],
      hasApiDocSource,
      hasPageFlowSource,
      hasTextGuideSource,
      hasStructuredFlowDefinitions,
      flowCandidateCount,
      notes,
    };
  }

  buildFlowIrArtifacts(sourceBundle: BootstrapSourceBundle): BootstrapFlowIrArtifact[] {
    const artifacts: BootstrapFlowIrArtifact[] = [];

    for (const resolved of this.resolvePreferredFlowDefinitions(sourceBundle)) {
      const { definition } = resolved;
      const raw = definition as Record<string, any>;
      const isDirectLink = isDirectLinkPageFlowDefinition(raw);
      const fields = Array.isArray(raw.fields) ? raw.fields : [];
      artifacts.push({
        flowCode: String(raw.processCode || raw.processName || `flow_${artifacts.length + 1}`).trim(),
        processName: String(raw.processName || raw.processCode || `Flow ${artifacts.length + 1}`).trim(),
        category: typeof raw.category === 'string' ? raw.category : null,
        description: typeof raw.description === 'string' ? raw.description : null,
        fieldCount: fields.length,
        hasSubmitCapability: Boolean(
          isDirectLink
            ? raw.runtime?.networkSubmit?.url || this.hasCaptureFormSubmitStep(raw.runtime)
            : raw.actions?.submit?.steps?.length,
        ),
        hasQueryCapability: Boolean(
          isDirectLink
            ? raw.runtime?.networkStatus?.url
            : raw.actions?.queryStatus?.steps?.length,
        ),
        accessMode: isDirectLink ? 'url' : 'rpa',
      });
    }

    return artifacts;
  }

  buildFlowDefinitionArtifacts(sourceBundle: BootstrapSourceBundle): BootstrapFlowDefinitionArtifact[] {
    return this.resolvePreferredFlowDefinitions(sourceBundle).map(({ sourceType, definition }) => {
      const sourceMaturity: 'executable' | 'semantic_draft' = sourceType === 'page_source_structured'
        ? this.resolveSourceMaturityFromDefinition(definition, sourceBundle)
        : 'executable';
      return {
        processCode: String(definition.processCode || definition.processName || '').trim(),
        processName: String(definition.processName || definition.processCode || '').trim(),
        sourceType,
        definition,
        sourceMaturity,
      };
    }).filter((artifact) => artifact.processCode && artifact.processName);
  }

  buildDraftFlowModelArtifacts(sourceBundle: BootstrapSourceBundle): BootstrapFlowModelArtifact[] {
    return this.resolvePreferredFlowDefinitions(sourceBundle)
      .map((resolved) => this.buildFlowModelArtifact(resolved, sourceBundle))
      .filter((artifact): artifact is BootstrapFlowModelArtifact => Boolean(artifact));
  }

  buildFlowScopedSourceArtifacts(sourceBundle: BootstrapSourceBundle): Array<{
    processCode: string;
    processName: string;
    sourceType: string;
    sourceMaturity: 'executable' | 'semantic_draft';
    sourceExcerpt: string;
  }> {
    return this.resolvePreferredFlowDefinitions(sourceBundle)
      .map((resolved) => {
        const processCode = String(resolved.definition.processCode || resolved.definition.processName || '').trim();
        const processName = String(resolved.definition.processName || resolved.definition.processCode || '').trim();
        const sourceExcerpt = this.resolveSourceTextForFlow(sourceBundle, resolved.source, resolved.definition);
        if (!processCode || !processName || !sourceExcerpt) {
          return null;
        }
        return {
          processCode,
          processName,
          sourceType: resolved.sourceType,
          sourceMaturity: this.resolveSourceMaturity(resolved.source),
          sourceExcerpt,
        };
      })
      .filter((artifact): artifact is {
        processCode: string;
        processName: string;
        sourceType: string;
        sourceMaturity: 'executable' | 'semantic_draft';
        sourceExcerpt: string;
      } => Boolean(artifact));
  }

  refreshFlowModelDerivedState(flowModel: BootstrapFlowModelArtifact): BootstrapFlowModelArtifact {
    const fieldSemantics = Array.isArray(flowModel.fieldSemantics) ? flowModel.fieldSemantics : [];
    const tableSchemas = Array.isArray(flowModel.tableSchemas) ? flowModel.tableSchemas : [];
    const branchRules = Array.isArray(flowModel.branchRules) ? flowModel.branchRules : [];
    const postActions = Array.isArray(flowModel.postActions) ? flowModel.postActions : [];
    const attachmentSemantics = this.buildAttachmentSemantics(fieldSemantics);
    const runtimeModel = flowModel.runtimeModel || {
      accessMode: flowModel.accessMode || 'unknown',
      authRequirements: [],
      preflightInteractions: [],
      submitStrategy: 'unknown',
      statusStrategy: 'unknown',
      resultVerificationStrategy: 'unknown',
      fallbackStrategy: 'manual_review',
    } as BootstrapRuntimeModelArtifact;
    const verificationState = this.buildVerificationState({
      definition: {
        processCode: flowModel.processCode,
        processName: flowModel.processName,
        fields: [],
      } as unknown as PageFlowDefinition,
      fieldSemantics,
      tableSchemas,
      branchRules,
      attachmentSemantics,
      postActions,
      runtimeModel,
      sourceText: '',
    });

    return {
      ...flowModel,
      fieldSemantics,
      tableSchemas,
      branchRules,
      postActions,
      attachmentSemantics,
      runtimeModel,
      launchContext: {
        ...(flowModel.launchContext || {
          stage: 'launch',
          entryAction: 'resume_authenticated_context',
          launchInteractionCount: 0,
        }),
        stage: 'launch',
        launchFieldKeys: fieldSemantics
          .filter((field) => field.stage === 'launch' && this.isApplicantWritableRole(field.role))
          .map((field) => field.fieldKey),
      },
      verificationState,
    };
  }

  buildSemanticAuditArtifacts(
    sourceBundle: BootstrapSourceBundle,
    flowModels: BootstrapFlowModelArtifact[],
  ): BootstrapSemanticAuditArtifact[] {
    return flowModels.map((flowModel) => {
      const noiseFieldKeys = flowModel.fieldSemantics
        .filter((field) => field.role === 'instruction')
        .map((field) => field.fieldKey);
      const suspectedFieldKeys = flowModel.fieldSemantics
        .filter((field) => !this.isApplicantWritableRole(field.role))
        .map((field) => field.fieldKey)
        .filter((fieldKey) => !noiseFieldKeys.includes(fieldKey));
      const unresolvedItems = [
        ...flowModel.verificationState.unresolvedItems,
      ];
      return {
        processCode: flowModel.processCode,
        processName: flowModel.processName,
        confirmedFieldKeys: flowModel.fieldSemantics
          .filter((field) => this.isApplicantWritableRole(field.role) && !noiseFieldKeys.includes(field.fieldKey))
          .map((field) => field.fieldKey),
        suspectedFieldKeys,
        suspectedTableIds: flowModel.tableSchemas
          .filter((table) => !table.runtimeVerified)
          .map((table) => table.tableId),
        suspectedBranchIds: flowModel.branchRules
          .filter((branch) => !branch.verified)
          .map((branch) => branch.branchId),
        noiseFieldKeys,
        unresolvedItems: this.dedupeIssues(unresolvedItems),
        notes: this.uniqueStrings([
          ...flowModel.verificationState.unresolvedItems.map((item) => item.message),
          ...this.buildAuditNotes(flowModel),
        ]),
      };
    });
  }

  buildCriticReports(
    flowModels: BootstrapFlowModelArtifact[],
  ): BootstrapCriticReportArtifact[] {
    return flowModels.map((flowModel) => {
      const contractComplete = flowModel.verificationState.publishRisk !== 'high'
        && flowModel.verificationState.completenessScore >= 0.72;
      return {
        processCode: flowModel.processCode,
        processName: flowModel.processName,
        completenessScore: flowModel.verificationState.completenessScore,
        publishRisk: flowModel.verificationState.publishRisk,
        runtimeReachable: flowModel.verificationState.submitReliabilityScore >= 0.72,
        contractComplete,
        publishable: contractComplete,
        blockedReasons: flowModel.verificationState.unresolvedItems
          .filter((item) => item.severity === 'high')
          .map((item) => item.message),
        missingEvidence: flowModel.verificationState.unresolvedItems.map((item) => item.issueId),
        unresolvedItems: flowModel.verificationState.unresolvedItems,
        recommendedNextAction: flowModel.verificationState.publishRisk === 'high'
          ? 'continue_runtime_validation'
          : flowModel.verificationState.publishRisk === 'medium'
            ? 'manual_review'
            : 'publish',
      };
    });
  }

  buildInitialRuntimeHypothesis(
    sourceBundle: BootstrapSourceBundle,
    materialMap: BootstrapMaterialMap,
    flowArtifacts: BootstrapFlowIrArtifact[],
    flowModels?: BootstrapFlowModelArtifact[],
  ): BootstrapRuntimeHypothesis {
    const accessMode = sourceBundle.accessMode
      || (materialMap.hasApiDocSource && !materialMap.hasPageFlowSource
        ? 'backend_api'
        : materialMap.candidateAccessModes[0] || 'unknown');

    const unresolvedCount = Array.isArray(flowModels)
      ? flowModels.reduce((sum, flowModel) => sum + flowModel.verificationState.unresolvedItems.length, 0)
      : 0;

    return {
      accessMode,
      requiresAuthValidation: Boolean(sourceBundle.oaUrl || sourceBundle.hasAuthSeed || accessMode !== 'backend_api'),
      requiresReachabilityValidation: accessMode !== 'backend_api',
      requiresRuntimeEvidence: true,
      candidateFlowCount: flowArtifacts.length,
      notes: [
        ...(materialMap.notes || []),
        flowArtifacts.length > 0
          ? `当前已从结构化定义中识别出 ${flowArtifacts.length} 个 flow 候选。`
          : '当前尚未拿到可直接验证的 flow 候选，需要后续建模或运行期探测补充。',
        unresolvedCount > 0
          ? `当前 draft IR 仍有 ${unresolvedCount} 个未解决建模问题，需要 runtime probe 或 critic gate 继续收敛。`
          : '当前 draft IR 未检测到高风险未解决项。',
      ],
    };
  }

  private buildFlowModelArtifact(
    resolved: { sourceType: string; definition: PageFlowDefinition; source: BootstrapSourceBundle['sources'][number] },
    sourceBundle: BootstrapSourceBundle,
  ): BootstrapFlowModelArtifact | null {
    const definition = resolved.definition;
    const processCode = String(definition.processCode || definition.processName || '').trim();
    const processName = String(definition.processName || definition.processCode || '').trim();
    if (!processCode || !processName) {
      return null;
    }

    const sourceText = this.resolveSourceTextForFlow(sourceBundle, resolved.source, definition);
    const sourceFingerprint = createHash('sha1')
      .update(`${resolved.sourceType}:${sourceText}`)
      .digest('hex')
      .slice(0, 12);
    const sourceMaturity = this.resolveSourceMaturity(resolved.source);
    const fieldSemantics = this.buildFieldSemantics(definition, sourceText, sourceMaturity);
    const tableSchemas = this.buildTableSchemas(definition, fieldSemantics);
    const groupSchemas = this.buildGroupSchemas(fieldSemantics, tableSchemas);
    const branchRules = this.buildBranchRules(definition, fieldSemantics, tableSchemas);
    const controlGraph = this.buildControlGraph(definition, fieldSemantics, tableSchemas);
    const attachmentSemantics = this.buildAttachmentSemantics(fieldSemantics);
    const postActions = this.buildPostActions(definition);
    const runtimeModel = this.buildRuntimeModel(definition, sourceBundle, tableSchemas, branchRules, sourceText);
    const verificationState = this.buildVerificationState({
      definition,
      fieldSemantics,
      tableSchemas,
      branchRules,
      attachmentSemantics,
      postActions,
      runtimeModel,
      sourceText,
    });
    const launchFieldKeys = fieldSemantics
      .filter((field) => field.stage === 'launch' && this.isApplicantWritableRole(field.role))
      .map((field) => field.fieldKey);
    const launchInteractionCount = this.countLaunchInteractions(definition);
    const targetUrl = this.pickFirstUrl([
      definition.platform?.jumpUrlTemplate,
      definition.platform?.targetBaseUrl,
      definition.platform?.businessBaseUrl,
    ]);

    return {
      processCode,
      processName,
      sourceType: resolved.sourceType,
      sourceMaturity,
      accessMode: isDirectLinkPageFlowDefinition(definition)
        ? 'url'
        : this.getBrowserSubmitSteps(definition).length > 0
          ? 'rpa'
          : 'unknown',
      flowIdentity: {
        processCode,
        processName,
        connectorName: sourceBundle.connectorName || null,
        sourceFingerprint,
        versionTag: `draft:${sourceFingerprint}`,
      },
      flowScope: {
        identityScope: sourceBundle.identityScope || null,
        connectorId: sourceBundle.connectorId || null,
        connectorName: sourceBundle.connectorName || null,
        entryUrl: this.pickFirstUrl([
          definition.platform?.entryUrl,
          sourceBundle.oaUrl,
        ]),
        targetUrl,
      },
      launchContext: {
        stage: 'launch',
        entryAction: definition.platform?.entryUrl ? 'goto_entry' : 'resume_authenticated_context',
        launchFieldKeys,
        launchInteractionCount,
      },
      fieldSemantics,
      groupSchemas,
      tableSchemas,
      controlGraph,
      branchRules,
      attachmentSemantics,
      postActions,
      runtimeModel,
      verificationState,
      sourceEvidenceRefs: this.uniqueStrings([
        resolved.source.id ? `${resolved.sourceType}:${resolved.source.id}` : resolved.sourceType,
        sourceFingerprint,
      ]),
    };
  }

  private buildFieldSemantics(
    definition: PageFlowDefinition,
    sourceText: string,
    sourceMaturity: 'executable' | 'semantic_draft',
  ): BootstrapFieldSemanticArtifact[] {
    const fields = Array.isArray(definition.fields) ? definition.fields as PageFieldBinding[] : [];
    const runtimeFieldEvidence = this.collectRuntimeFieldEvidence(definition);
    return fields.map((field, index) => {
      const label = String(field.label || field.key || `字段${index + 1}`).trim();
      const description = String(field.description || '').trim() || null;
      const role = this.inferFieldRole(field, label, description);
      const stage = this.inferFieldStage(role, description);
      const controlType = this.normalizeControlType(field.type);
      const editable = this.isApplicantWritableRole(role);
      const constraints = this.buildFieldConstraints(label, description, field.example);
      const fieldEvidence = runtimeFieldEvidence.get(String(field.key || '').trim()) || [];
      const contractStatus = this.resolveFieldContractStatus(field, sourceMaturity, fieldEvidence);
      const contractEvidence = this.resolveFieldContractEvidence(field, contractStatus, fieldEvidence);
      return {
        fieldKey: String(field.key || `field_${index + 1}`).trim(),
        label,
        tableId: String(this.toRecord((field as Record<string, any>).uiHints).tableId || '').trim() || undefined,
        stage,
        role,
        controlType,
        pickerType: this.resolvePickerType(field, controlType),
        required: Boolean(field.required),
        multiple: Boolean(field.multiple),
        editable,
        options: Array.isArray(field.options)
          ? field.options
            .map((option) => String(option?.label || option?.value || '').trim())
            .filter(Boolean)
          : undefined,
        description,
        example: String(field.example || '').trim() || null,
        constraints,
        contractStatus,
        contractEvidence,
        expectedRuntimeLearning: contractStatus === 'semantic_only'
          ? this.buildExpectedRuntimeLearning(label, field)
          : undefined,
        confidence: this.computeFieldConfidence({ field, role, controlType, description }),
        sourceEvidenceRefs: this.uniqueStrings([
          field.key,
          label,
          description || undefined,
        ]),
      };
    });
  }

  private buildGroupSchemas(
    fieldSemantics: BootstrapFieldSemanticArtifact[],
    tableSchemas: BootstrapTableSchemaArtifact[],
  ): BootstrapGroupSchemaArtifact[] {
    const groups = new Map<string, BootstrapGroupSchemaArtifact>();
    const ensureGroup = (groupId: string, groupName: string, groupType: BootstrapGroupSchemaArtifact['groupType'], stage: BootstrapGroupSchemaArtifact['stage']) => {
      const existing = groups.get(groupId);
      if (existing) {
        return existing;
      }
      const created: BootstrapGroupSchemaArtifact = {
        groupId,
        groupName,
        groupType,
        fieldKeys: [],
        stage,
      };
      groups.set(groupId, created);
      return created;
    };

    for (const field of fieldSemantics) {
      const group = field.controlType === 'file'
        ? ensureGroup('attachments', '附件区', 'attachments', field.stage)
        : field.role === 'approval_node'
          ? ensureGroup('approval', '审批意见区', 'approval', field.stage)
          : field.role === 'runtime_feedback'
            ? ensureGroup('feedback', '反馈区', 'feedback', field.stage)
            : ensureGroup('basic', '基础信息', 'basic', field.stage);
      group.fieldKeys.push(field.fieldKey);
    }

    for (const table of tableSchemas) {
      const groupId = `table_group:${table.tableId}`;
      groups.set(groupId, {
        groupId,
        groupName: table.tableName,
        groupType: 'table',
        fieldKeys: table.columns.map((column) => column.columnKey),
        stage: table.stage,
      });
    }

    return [...groups.values()].map((group) => ({
      ...group,
      fieldKeys: this.uniqueStrings(group.fieldKeys),
    }));
  }

  private buildTableSchemas(
    definition: PageFlowDefinition,
    fieldSemantics: BootstrapFieldSemanticArtifact[],
  ): BootstrapTableSchemaArtifact[] {
    const tableFields = fieldSemantics.filter((field) => field.role === 'subtable_input' || field.controlType === 'table_cell');
    if (tableFields.length === 0) {
      return [];
    }

    const processCode = String(definition.processCode || definition.processName || 'table').trim();
    const tableIdByField = new Map<string, BootstrapFieldSemanticArtifact[]>();
    for (const field of tableFields) {
      const tableId = String(field.tableId || `${processCode}:table_1`).trim();
      const current = tableIdByField.get(tableId) || [];
      current.push(field);
      tableIdByField.set(tableId, current);
    }

    return [...tableIdByField.entries()].map(([tableId, fields], index) => ({
      tableId,
      tableName: index === 0 ? '明细表' : `明细表 ${index + 1}`,
      stage: 'launch',
      rowMode: 'repeatable',
      rowOperations: [],
      columns: fields.map((field) => ({
        columnKey: field.fieldKey,
        label: field.label,
        controlType: field.controlType,
        required: field.required,
        multiple: field.multiple,
        options: field.options,
      })),
      minRows: 1,
      maxRows: null,
      runtimeVerified: false,
    }));
  }

  private buildBranchRules(
    definition: PageFlowDefinition,
    fieldSemantics: BootstrapFieldSemanticArtifact[],
    tableSchemas: BootstrapTableSchemaArtifact[],
  ): BootstrapBranchRuleArtifact[] {
    return [];
  }

  private buildControlGraph(
    definition: PageFlowDefinition,
    fieldSemantics: BootstrapFieldSemanticArtifact[],
    tableSchemas: BootstrapTableSchemaArtifact[],
  ): BootstrapControlGraphNode[] {
    const fields = Array.isArray(definition.fields) ? definition.fields as PageFieldBinding[] : [];
    return fieldSemantics.map((field) => {
      const binding = fields.find((candidate) => String(candidate.key || '').trim() === field.fieldKey);
      const opensDialog = field.controlType === 'picker' || field.pickerType === 'dialog_picker';
      const opensPicker = field.controlType === 'picker' || Boolean(field.pickerType);
      return {
        controlId: `control:${field.fieldKey}`,
        label: field.label,
        fieldKey: field.fieldKey,
        groupId: field.controlType === 'file'
          ? 'attachments'
          : field.role === 'approval_node'
            ? 'approval'
            : field.role === 'runtime_feedback'
              ? 'feedback'
              : 'basic',
        tableId: field.tableId || null,
        controlType: field.controlType,
        pickerType: field.pickerType || null,
        framePath: this.resolveFieldFramePath(binding),
        locatorHints: binding ? {
          selector: binding.selector,
          id: binding.id,
          name: binding.name,
          placeholder: binding.placeholder,
        } : {},
        editable: field.editable,
        visibleByDefault: true,
        opensDialog,
        opensPicker,
        affectsOtherControls: field.controlType === 'checkbox' || field.controlType === 'radio' || field.controlType === 'select',
        confidence: field.confidence,
      };
    });
  }

  private buildAttachmentSemantics(
    fieldSemantics: BootstrapFieldSemanticArtifact[],
  ): BootstrapAttachmentSemanticArtifact[] {
    return fieldSemantics
      .filter((field) => field.controlType === 'file')
      .map((field) => {
        const role = field.required ? 'required_upload' : 'optional_upload';
        return {
          attachmentId: `attachment:${field.fieldKey}`,
          fieldKey: field.fieldKey,
          label: field.label,
          role,
          location: 'main_form',
          multiple: field.multiple,
          allowedTypes: field.example && /\.[a-z0-9]{2,6}$/i.test(field.example)
            ? [field.example.split('.').pop() || 'file']
            : undefined,
          precondition: null,
          missingIfNotUploaded: role === 'required_upload',
        };
      });
  }

  private buildPostActions(definition: PageFlowDefinition): BootstrapPostActionArtifact[] {
    const actions: BootstrapPostActionArtifact[] = [];
    const metadata = this.toRecord(definition.metadata);
    const postActions = Array.isArray(metadata.postActions) ? metadata.postActions : [];
    const register = (action: BootstrapPostActionArtifact) => {
      if (!actions.some((existing) => existing.actionType === action.actionType && existing.description === action.description)) {
        actions.push(action);
      }
    };

    for (const item of postActions) {
      const record = this.toRecord(item);
      const actionType = String(record.actionType || record.type || '').trim();
      const description = String(record.description || '').trim();
      if (!actionType || !description) {
        continue;
      }
      register({
        actionId: String(record.actionId || `post_action:${actionType}`).trim(),
        actionType: this.normalizePostActionType(actionType),
        description,
        stage: 'post_submit',
        blocking: record.blocking === true,
        businessCompletionRelevant: record.businessCompletionRelevant !== false,
      });
    }
    return actions;
  }

  private normalizePostActionType(value: string): BootstrapPostActionArtifact['actionType'] {
    switch (String(value || '').trim()) {
      case 'print':
      case 'sign':
      case 'scan_upload':
      case 'offline_present':
      case 'offline_handle':
      case 'follow_up_upload':
        return value as BootstrapPostActionArtifact['actionType'];
      default:
        return 'custom';
    }
  }

  private resolveFieldFramePath(field?: PageFieldBinding) {
    const uiHints = this.toRecord((field as Record<string, any> | undefined)?.uiHints);
    const explicitFramePath = Array.isArray(uiHints.framePath)
      ? uiHints.framePath
        .map((item) => String(item || '').trim())
        .filter(Boolean)
      : [];
    if (explicitFramePath.length > 0) {
      return explicitFramePath;
    }

    return ['main'];
  }

  private resolveResultVerificationStrategy(
    definition: PageFlowDefinition,
    tableSchemas: BootstrapTableSchemaArtifact[],
    branchRules: BootstrapBranchRuleArtifact[],
  ): BootstrapRuntimeModelArtifact['resultVerificationStrategy'] {
    const metadata = this.toRecord(definition.metadata);
    const explicit = String(
      metadata.resultVerificationStrategy
      || metadata.verificationStrategy
      || this.toRecord(definition.runtime).resultVerificationStrategy
      || '',
    ).trim();
    if (
      explicit === 'page_success_only'
      || explicit === 'business_record_query'
      || explicit === 'hybrid'
      || explicit === 'unknown'
    ) {
      return explicit;
    }

    if (hasPageFlowNetworkRequest(definition.runtime?.networkStatus) || Array.isArray(definition.actions?.queryStatus?.steps) && definition.actions.queryStatus.steps.length > 0) {
      return 'business_record_query';
    }

    return tableSchemas.length > 0 || branchRules.length > 0 ? 'hybrid' : 'page_success_only';
  }

  private buildRuntimeModel(
    definition: PageFlowDefinition,
    sourceBundle: BootstrapSourceBundle,
    tableSchemas: BootstrapTableSchemaArtifact[],
    branchRules: BootstrapBranchRuleArtifact[],
    sourceText: string,
  ): BootstrapRuntimeModelArtifact {
    const accessMode = isDirectLinkPageFlowDefinition(definition)
      ? 'direct_link'
      : sourceBundle.accessMode || 'text_guide';
    const hasNetworkSubmit = Boolean(hasPageFlowNetworkRequest(definition.runtime?.networkSubmit) || this.hasCaptureFormSubmitStep(definition.runtime as Record<string, any>));
    const hasNetworkStatus = Boolean(hasPageFlowNetworkRequest(definition.runtime?.networkStatus));
    const preflightSteps = Array.isArray(definition.runtime?.preflight?.steps)
      ? definition.runtime?.preflight?.steps as PageStepDefinition[]
      : [];
    const submitSteps = this.getBrowserSubmitSteps(definition);
    const hasBrowserSubmit = submitSteps.length > 0;

    return {
      accessMode,
      authRequirements: this.uniqueStrings([
        sourceBundle.authType || undefined,
        sourceBundle.hasAuthSeed ? 'auth_seed_present' : undefined,
      ]),
      preflightInteractions: this.uniqueStrings([
        ...preflightSteps.map((step) => String(step.description || step.type || '').trim()).filter(Boolean),
        ...submitSteps
          .filter((step) => ['click', 'select', 'input', 'upload', 'wait'].includes(String(step.type || '').trim().toLowerCase()))
          .map((step) => String(step.description || step.type || '').trim())
          .filter(Boolean),
      ]),
      submitStrategy: hasNetworkSubmit
        ? 'network_submit'
        : hasBrowserSubmit
          ? 'browser_submit'
          : 'unknown',
      statusStrategy: hasNetworkStatus
        ? 'network_status'
        : definition.actions?.queryStatus?.steps?.length
          ? 'browser_status'
          : 'none',
      resultVerificationStrategy: this.resolveResultVerificationStrategy(definition, tableSchemas, branchRules),
      fallbackStrategy: tableSchemas.length > 0 || branchRules.length > 0
        ? 'retry_runtime_probe'
        : 'manual_review',
    };
  }

  private buildVerificationState(input: {
    definition: PageFlowDefinition;
    fieldSemantics: BootstrapFieldSemanticArtifact[];
    tableSchemas: BootstrapTableSchemaArtifact[];
    branchRules: BootstrapBranchRuleArtifact[];
    attachmentSemantics: BootstrapAttachmentSemanticArtifact[];
    postActions: BootstrapPostActionArtifact[];
    runtimeModel: BootstrapRuntimeModelArtifact;
    sourceText: string;
  }): BootstrapVerificationStateArtifact {
    const issues: BootstrapVerificationIssue[] = [];

    for (const field of input.fieldSemantics) {
      if (field.role === 'instruction') {
        issues.push({
          issueId: `field:noisy:${field.fieldKey}`,
          severity: 'medium',
          category: 'field',
          message: `字段“${field.label}”更像说明文字或模板提示，需在初始化中剔除或降级为参考信息。`,
          fieldKey: field.fieldKey,
        });
      }
      if (field.role === 'approval_node') {
        issues.push({
          issueId: `field:approval:${field.fieldKey}`,
          severity: 'medium',
          category: 'field',
          message: `字段“${field.label}”更像审批节点字段，不能直接当作发起节点待补充信息。`,
          fieldKey: field.fieldKey,
        });
      }
    }

    for (const table of input.tableSchemas) {
      if (!table.runtimeVerified) {
        issues.push({
          issueId: `table:${table.tableId}:unverified`,
          severity: 'high',
          category: 'table',
          message: `检测到可重复明细表“${table.tableName}”及行操作，但当前尚未完成表结构/runtime 探查。`,
          tableId: table.tableId,
        });
      }
    }

    for (const branch of input.branchRules) {
      if (!branch.verified) {
        issues.push({
          issueId: `branch:${branch.branchId}`,
          severity: 'medium',
          category: 'branch',
          message: branch.effect,
        });
      }
    }

    for (const attachment of input.attachmentSemantics) {
      if (attachment.role === 'template_reference') {
        issues.push({
          issueId: `attachment:${attachment.attachmentId}:template`,
          severity: 'medium',
          category: 'attachment',
          message: `附件“${attachment.label}”更像模板/参考材料，不能直接作为普通上传入口呈现。`,
          fieldKey: attachment.fieldKey || undefined,
        });
      }
    }

    if (input.runtimeModel.submitStrategy === 'unknown') {
      issues.push({
        issueId: `runtime:${input.definition.processCode}:missing_submit`,
        severity: 'high',
        category: 'runtime',
        message: '当前流程模型缺少明确提交策略，不能发布。',
      });
    }

    for (const field of input.fieldSemantics) {
      if (!this.requiresRuntimeFieldContract(field.role) || field.contractStatus !== 'semantic_only') {
        continue;
      }
      issues.push({
        issueId: `field_contract:${field.fieldKey}:unverified`,
        severity: this.resolveFieldContractGapSeverity(field),
        category: 'field',
        message: `字段“${field.label}”当前只有语义识别结果，尚未完成真实字段契约验证。`,
        fieldKey: field.fieldKey,
      });
    }

    if (input.postActions.some((action) => action.blocking)) {
      issues.push({
        issueId: `post_action:${input.definition.processCode}:blocking`,
        severity: 'medium',
        category: 'post_action',
        message: '流程存在阻断型提交后动作，初始化结果需要显式保留该业务闭环要求。',
      });
    }

    const noiseCount = issues.filter((issue) => issue.issueId.startsWith('field:noisy')).length;
    const approvalCount = issues.filter((issue) => issue.issueId.startsWith('field:approval')).length;
    const contractRelevantFields = input.fieldSemantics.filter((field) => this.requiresRuntimeFieldContract(field.role));
    const semanticOnlyFieldCount = contractRelevantFields.filter((field) => field.contractStatus === 'semantic_only').length;
    const runtimeVerifiedFieldCount = contractRelevantFields.filter((field) => field.contractStatus === 'runtime_verified').length;
    const fieldCoverageScore = this.clampScore(1 - (noiseCount * 0.12) - (approvalCount * 0.05), 0.42, 1);
    const controlCoverageScore = this.clampScore(
      contractRelevantFields.length === 0
        ? 0.4
        : contractRelevantFields.reduce((sum, field) => sum + (field.controlType === 'unknown' ? 0.45 : field.confidence), 0) / contractRelevantFields.length,
      0.4,
      1,
    );
    const tableCoverageScore = input.tableSchemas.length === 0
      ? 1
      : input.tableSchemas.every((table) => table.runtimeVerified) ? 1 : 0.3;
    const branchCoverageScore = input.branchRules.length === 0
      ? 1
      : input.branchRules.every((branch) => branch.verified) ? 1 : 0.4;
    const semanticOnlyPenalty = contractRelevantFields.length === 0
      ? 0
      : Math.min(0.45, semanticOnlyFieldCount / contractRelevantFields.length * 0.45);
    const submitReliabilityScore = input.runtimeModel.submitStrategy === 'network_submit'
      ? 0.85
      : input.runtimeModel.submitStrategy === 'browser_submit'
        ? 0.72
        : 0.12;
    const businessTruthScore = input.runtimeModel.resultVerificationStrategy === 'business_record_query'
      ? 0.86
      : input.runtimeModel.resultVerificationStrategy === 'hybrid'
        ? 0.74
        : 0.42;
    const completenessScore = this.roundScore(
      ((fieldCoverageScore - semanticOnlyPenalty) * 0.24)
      + (controlCoverageScore * 0.16)
      + (tableCoverageScore * 0.16)
      + (branchCoverageScore * 0.12)
      + (submitReliabilityScore * 0.18)
      + (businessTruthScore * 0.14),
    );
    const publishRisk: 'low' | 'medium' | 'high' = issues.some((issue) => issue.severity === 'high') || completenessScore < 0.6
      ? 'high'
      : issues.length > 0 || completenessScore < 0.78
        ? 'medium'
        : 'low';

    return {
      completenessScore,
      fieldCoverageScore: this.roundScore(fieldCoverageScore),
      controlCoverageScore: this.roundScore(controlCoverageScore),
      tableCoverageScore: this.roundScore(tableCoverageScore),
      branchCoverageScore: this.roundScore(branchCoverageScore),
      submitReliabilityScore: this.roundScore(submitReliabilityScore),
      businessTruthScore: this.roundScore(businessTruthScore),
      semanticOnlyFieldCount,
      runtimeVerifiedFieldCount,
      publishRisk,
      unresolvedItems: this.dedupeIssues(issues),
    };
  }

  private resolvePreferredFlowDefinitions(sourceBundle: BootstrapSourceBundle) {
    const preferredSources = this.getPreferredDefinitionSources(sourceBundle);
    const resolved: Array<{ sourceType: string; source: BootstrapSourceBundle['sources'][number]; definition: ReturnType<typeof parsePageFlowDefinitions>[number] }> = [];

    for (const source of preferredSources) {
      const definitions = this.resolveFlowDefinitionsFromSource(source, sourceBundle);
      for (const definition of definitions) {
        resolved.push({
          sourceType: source.sourceType,
          source,
          definition,
        });
      }
    }

    return resolved;
  }

  private getPreferredDefinitionSources(sourceBundle: BootstrapSourceBundle) {
    const sources = Array.isArray(sourceBundle.sources) ? sourceBundle.sources : [];
    const candidates = sources
      .filter((source) => typeof source?.sourceContent === 'string' && source.sourceContent.trim())
      .map((source) => ({
        source,
        definitions: this.resolveFlowDefinitionsFromSource(source, sourceBundle),
      }))
      .filter((item) => item.definitions.length > 0);

    if (candidates.length === 0) {
      return [];
    }

    const bestScore = Math.max(...candidates.map((item) => this.scoreSourceCandidate(item.source, item.definitions)));
    return candidates
      .filter((item) => this.scoreSourceCandidate(item.source, item.definitions) === bestScore)
      .map((item) => item.source);
  }

  private resolveFlowDefinitionsFromSource(
    source: BootstrapSourceBundle['sources'][number],
    sourceBundle: BootstrapSourceBundle,
  ) {
    const content = String(source.sourceContent || '').trim();
    if (!content) {
      return [];
    }

    const compiled = source.sourceType === 'page_source_structured' || source.sourceType === 'page_source_raw'
      ? this.structuredGuideTools.compileToFlowDefinitions({
          content,
          connectorBaseUrl: sourceBundle.oaUrl,
          defaultAccessMode: sourceBundle.accessMode === 'direct_link' ? 'direct_link' : 'text_guide',
          platformConfig: source.metadata || undefined,
        })
      : [];

    return normalizeDefinitionsForBootstrapSourceContext({
      definitions: compiled.length > 0 ? compiled : parsePageFlowDefinitions(content),
      source,
      oaUrl: sourceBundle.oaUrl,
      accessMode: sourceBundle.accessMode,
    });
  }

  private resolveSourceMaturity(source: BootstrapSourceBundle['sources'][number]) {
    const maturity = String(source.metadata?.sourceMaturity || '').trim().toLowerCase();
    return maturity === 'semantic_draft' ? 'semantic_draft' : 'executable';
  }

  private resolveSourceMaturityFromDefinition(
    definition: PageFlowDefinition,
    sourceBundle: BootstrapSourceBundle,
  ) {
    const matchingSource = (sourceBundle.sources || []).find((source) => {
      if (source.sourceType !== 'page_source_structured') {
        return false;
      }
      return String(definition.processCode || '').trim()
        && String(source.sourceContent || '').includes(String(definition.processCode || '').trim());
    });
    return matchingSource ? this.resolveSourceMaturity(matchingSource) : 'semantic_draft';
  }

  private resolveFieldContractStatus(
    _field: PageFieldBinding,
    sourceMaturity: 'executable' | 'semantic_draft',
    runtimeEvidence: Array<
      'dom_binding'
      | 'request_binding'
      | 'readback_verified'
      | 'format_verified'
      | 'option_binding'
      | 'upload_binding'
      | 'system_derived'
      | 'readonly'
    >,
  ): BootstrapFieldSemanticArtifact['contractStatus'] {
    if (sourceMaturity === 'semantic_draft') {
      return 'semantic_only';
    }
    const hasStrongTruthEvidence = runtimeEvidence.some((item) =>
      item === 'readback_verified'
      || item === 'system_derived'
      || item === 'readonly',
    );
    if (hasStrongTruthEvidence) {
      return 'runtime_verified';
    }
    return 'semantic_only';
  }

  private resolveFieldContractEvidence(
    field: PageFieldBinding,
    contractStatus: BootstrapFieldSemanticArtifact['contractStatus'],
    runtimeEvidence: Array<
      'dom_binding'
      | 'request_binding'
      | 'readback_verified'
      | 'format_verified'
      | 'option_binding'
      | 'upload_binding'
      | 'system_derived'
      | 'readonly'
    >,
  ): BootstrapFieldSemanticArtifact['contractEvidence'] {
    if (contractStatus !== 'runtime_verified') {
      return this.uniqueEvidence(runtimeEvidence);
    }
    const evidence: BootstrapFieldSemanticArtifact['contractEvidence'] = [...runtimeEvidence];
    if ((field.requestFieldName || Array.isArray(field.requestPatches) && field.requestPatches.length > 0)
      && evidence.some((item) => item !== 'request_binding')) {
      if (!evidence.includes('request_binding')) {
        evidence.push('request_binding');
      }
    }
    if (field.selector || field.id || field.name || field.placeholder) {
      if (!evidence.includes('dom_binding')) {
        evidence.push('dom_binding');
      }
    }
    if (field.type === 'file') {
      if (!evidence.includes('upload_binding')) {
        evidence.push('upload_binding');
      }
    }
    if (['select', 'radio', 'checkbox'].includes(String(field.type || '').trim().toLowerCase()) && Array.isArray(field.options) && field.options.length > 0) {
      if (!evidence.includes('option_binding')) {
        evidence.push('option_binding');
      }
    }
    return this.uniqueEvidence(evidence);
  }

  private collectRuntimeFieldEvidence(definition: PageFlowDefinition) {
    const evidenceByFieldKey = new Map<string, Array<
      'dom_binding'
      | 'request_binding'
      | 'readback_verified'
      | 'format_verified'
      | 'option_binding'
      | 'upload_binding'
      | 'system_derived'
      | 'readonly'
    >>();
    const preflightSteps = Array.isArray(definition.runtime?.preflight?.steps)
      ? definition.runtime.preflight.steps as Array<Record<string, any>>
      : [];
    const captureSteps = preflightSteps.filter((step) =>
      step
      && typeof step === 'object'
      && String(step.type || '').trim().toLowerCase() === 'evaluate'
      && String(step.builtin || '').trim() === 'capture_form_submit',
    );

    const register = (
      fieldKey: string,
      evidence:
        | 'dom_binding'
        | 'request_binding'
        | 'readback_verified'
        | 'format_verified'
        | 'option_binding'
        | 'upload_binding'
        | 'system_derived'
        | 'readonly',
    ) => {
      if (!fieldKey) {
        return;
      }
      const current = evidenceByFieldKey.get(fieldKey) || [];
      if (!current.includes(evidence)) {
        current.push(evidence);
      }
      evidenceByFieldKey.set(fieldKey, current);
    };

    for (const step of captureSteps) {
      const options = this.toRecord(step.options);
      const fieldMappings = Array.isArray(options.fieldMappings) ? options.fieldMappings : [];
      const fileMappings = Array.isArray(options.fileMappings) ? options.fileMappings : [];

      for (const mapping of fieldMappings) {
        const fieldKey = String(mapping?.fieldKey || '').trim();
        if (!fieldKey) {
          continue;
        }
        const target = this.toRecord(mapping?.target);
        if (target.label || target.selector || target.id || target.name || target.placeholder) {
          register(fieldKey, 'dom_binding');
        }
        if (target.requestFieldName || target.name) {
          register(fieldKey, 'request_binding');
        }
        if (Array.isArray(mapping?.options) && mapping.options.length > 0) {
          register(fieldKey, 'option_binding');
        }
      }

      for (const mapping of fileMappings) {
        const fieldKey = String(mapping?.fieldKey || '').trim();
        if (!fieldKey) {
          continue;
        }
        const target = this.toRecord(mapping?.target);
        if (target.label || target.selector || target.id || target.name || target.placeholder) {
          register(fieldKey, 'dom_binding');
        }
        if (target.requestFieldName || target.name) {
          register(fieldKey, 'request_binding');
        }
        register(fieldKey, 'upload_binding');
      }
    }

    return evidenceByFieldKey;
  }

  private uniqueEvidence(
    evidence: Array<
      'dom_binding'
      | 'request_binding'
      | 'readback_verified'
      | 'format_verified'
      | 'option_binding'
      | 'upload_binding'
      | 'system_derived'
      | 'readonly'
    >,
  ): BootstrapFieldSemanticArtifact['contractEvidence'] {
    return [...new Set(evidence)];
  }

  private buildExpectedRuntimeLearning(label: string, field: PageFieldBinding) {
    const normalizedType = this.normalizeControlType(field.type);
    if (normalizedType === 'date') {
      return ['页面日期控件格式', '请求中的日期字段格式'];
    }
    if (normalizedType === 'file') {
      return ['真实附件绑定字段', '上传组件绑定方式'];
    }
    if (normalizedType === 'select' || normalizedType === 'radio' || normalizedType === 'checkbox') {
      return ['真实选项值绑定', '请求中的选项提交结构'];
    }
    if (normalizedType === 'picker') {
      return ['picker 弹窗/搜索交互路径', '最终回填字段绑定'];
    }
    return [`字段“${label}”的真实 DOM/请求绑定`];
  }

  private resolveFieldContractGapSeverity(field: BootstrapFieldSemanticArtifact): BootstrapVerificationIssue['severity'] {
    if (field.required && ['date', 'select', 'radio', 'checkbox', 'file', 'picker'].includes(field.controlType)) {
      return 'high';
    }
    if (field.required) {
      return 'medium';
    }
    return 'low';
  }

  private scoreSourceCandidate(
    source: BootstrapSourceBundle['sources'][number],
    definitions: ReturnType<typeof parsePageFlowDefinitions>,
  ) {
    return scoreBootstrapPageFlowSourceCandidate(source, definitions, {
      hasDirectLinkSubmitCapability: (definition) => {
        const raw = definition as Record<string, any>;
        return Boolean(hasPageFlowNetworkRequest(raw.runtime?.networkSubmit) || this.hasCaptureFormSubmitStep(raw.runtime));
      },
      hasDirectLinkStatusCapability: (definition) => {
        const raw = definition as Record<string, any>;
        return Boolean(hasPageFlowNetworkRequest(raw.runtime?.networkStatus));
      },
    });
  }

  private hasCaptureFormSubmitStep(runtime?: Record<string, any> | null) {
    const steps = Array.isArray(runtime?.preflight?.steps)
      ? runtime.preflight.steps
      : [];

    return steps.some((step: any) =>
      step
      && typeof step === 'object'
      && (step as Record<string, any>).type === 'evaluate'
      && (step as Record<string, any>).builtin === 'capture_form_submit',
    );
  }

  private collectAllSourceText(sourceBundle: BootstrapSourceBundle) {
    return sourceBundle.sources
      .map((source) => String(source.sourceContent || '').trim())
      .filter(Boolean)
      .join('\n\n');
  }

  private resolveSourceTextForFlow(
    sourceBundle: BootstrapSourceBundle,
    source: BootstrapSourceBundle['sources'][number],
    definition: PageFlowDefinition,
  ) {
    const directSourceText = String(source.sourceContent || '').trim();
    if (directSourceText) {
      return this.resolveScopedSourceText(directSourceText, definition) || directSourceText;
    }
    return this.resolveScopedSourceText(this.collectAllSourceText(sourceBundle), definition);
  }

  private resolveScopedSourceText(sourceText: string, definition: PageFlowDefinition) {
    const structured = this.extractStructuredFlowSource(sourceText, definition);
    if (structured) {
      return JSON.stringify({
        scope: 'single_flow',
        flow: structured,
      }, null, 2);
    }

    const section = this.extractTextFlowSection(sourceText, definition);
    if (section) {
      return section;
    }

    return JSON.stringify({
      scope: 'single_flow_definition',
      processCode: definition.processCode,
      processName: definition.processName,
      description: definition.description || null,
      fields: definition.fields || [],
      actions: definition.actions || null,
      runtime: definition.runtime || null,
      platform: definition.platform || null,
      metadata: definition.metadata || null,
    }, null, 2);
  }

  private extractStructuredFlowSource(sourceText: string, definition: PageFlowDefinition) {
    const trimmed = String(sourceText || '').trim();
    if (!trimmed || !trimmed.startsWith('{') && !trimmed.startsWith('[')) {
      return null;
    }

    try {
      const parsed = JSON.parse(trimmed);
      const flows = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.flows)
          ? parsed.flows
          : [];
      if (flows.length === 0) {
        return null;
      }
      const processCode = String(definition.processCode || '').trim();
      const processName = String(definition.processName || '').trim();
      return flows.find((flow: any) =>
        processCode && String(flow?.processCode || '').trim() === processCode,
      ) || flows.find((flow: any) =>
        processName && String(flow?.processName || '').trim() === processName,
      ) || null;
    } catch {
      return null;
    }
  }

  private extractTextFlowSection(sourceText: string, definition: PageFlowDefinition) {
    const lines = String(sourceText || '').split(/\r?\n/u);
    if (lines.length === 0) {
      return null;
    }

    const processName = String(definition.processName || '').trim();
    const processCode = String(definition.processCode || '').trim();
    let start = -1;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim();
      if (!line.startsWith('## 流程:')) {
        continue;
      }
      const heading = line.replace(/^##\s*流程:\s*/u, '').trim();
      if (heading && (heading === processName || heading === processCode)) {
        start = index;
        break;
      }
    }

    if (start < 0) {
      return null;
    }

    let end = lines.length;
    for (let index = start + 1; index < lines.length; index += 1) {
      if (lines[index].trim().startsWith('## 流程:')) {
        end = index;
        break;
      }
    }
    return lines.slice(start, end).join('\n').trim();
  }

  private inferFieldRole(
    field: PageFieldBinding,
    label: string,
    description: string | null,
  ): BootstrapFieldSemanticArtifact['role'] {
    const explicitRole = resolvePageFieldRole(field);
    if (explicitRole === 'subtable_column') {
      return 'subtable_input';
    }
    if (explicitRole && explicitRole !== 'applicant_input') {
      return explicitRole as BootstrapFieldSemanticArtifact['role'];
    }

    const normalizedType = this.normalizeControlType(field.type);
    if (normalizedType === 'file') {
      return 'attachment';
    }
    if (normalizedType === 'picker') {
      return 'picker';
    }
    if (normalizedType === 'table_cell') {
      return 'subtable_input';
    }
    if (normalizedType === 'unknown') {
      return 'unknown';
    }
    return 'applicant_input';
  }

  private inferFieldStage(
    role: BootstrapFieldSemanticArtifact['role'],
    description: string | null,
  ): BootstrapFieldSemanticArtifact['stage'] {
    if (role === 'approval_node') return 'approval';
    if (role === 'runtime_feedback') return 'runtime_feedback';
    return 'launch';
  }

  private resolvePickerType(field: PageFieldBinding, controlType: BootstrapControlType): BootstrapControlGraphNode['pickerType'] {
    if (controlType !== 'picker') {
      return null;
    }
    const explicitUiHints = this.toRecord((field as Record<string, any>).uiHints);
    const explicitPickerType = String(explicitUiHints.pickerType || explicitUiHints.pickerKind || '').trim();
    if (
      explicitPickerType === 'dialog_picker'
      || explicitPickerType === 'tree_picker'
      || explicitPickerType === 'search_picker'
      || explicitPickerType === 'association_lookup'
      || explicitPickerType === 'member_picker'
    ) {
      return explicitPickerType as BootstrapControlGraphNode['pickerType'];
    }
    return 'dialog_picker';
  }

  private normalizeControlType(value?: string): BootstrapControlType {
    switch (String(value || '').trim().toLowerCase()) {
      case 'text':
      case 'textarea':
      case 'number':
      case 'date':
      case 'select':
      case 'radio':
      case 'checkbox':
      case 'file':
        return String(value || '').trim().toLowerCase() as BootstrapControlType;
      default:
        return 'unknown';
    }
  }

  private buildFieldConstraints(_label: string, _description: string | null, _example?: string | null): BootstrapFieldConstraint[] | undefined {
    return undefined;
  }

  private computeFieldConfidence(input: {
    field: PageFieldBinding;
    role: BootstrapFieldSemanticArtifact['role'];
    controlType: BootstrapControlType;
    description: string | null;
  }) {
    let confidence = 0.72;
    if (input.controlType !== 'unknown') confidence += 0.08;
    if (!this.isApplicantWritableRole(input.role)) confidence -= 0.04;
    if (input.field.required) confidence += 0.04;
    if (input.description) confidence += 0.04;
    if (Array.isArray(input.field.options) && input.field.options.length > 0) confidence += 0.05;
    return this.clampScore(confidence, 0.45, 0.96);
  }

  private isApplicantWritableRole(role: BootstrapFieldSemanticArtifact['role']) {
    return role === 'applicant_input'
      || role === 'attachment'
      || role === 'picker'
      || role === 'subtable_input';
  }

  private requiresRuntimeFieldContract(role: BootstrapFieldSemanticArtifact['role']) {
    return this.isApplicantWritableRole(role);
  }

  private buildAuditNotes(flowModel: BootstrapFlowModelArtifact) {
    const notes: string[] = [];
    if (flowModel.tableSchemas.length > 0) {
      notes.push('当前流程存在结构化子表字段，后续必须进行 runtime probe。');
    }
    return notes;
  }

  private countLaunchInteractions(definition: PageFlowDefinition) {
    const steps = isDirectLinkPageFlowDefinition(definition)
      ? Array.isArray(definition.runtime?.preflight?.steps)
        ? definition.runtime?.preflight?.steps as PageStepDefinition[]
        : []
      : this.getBrowserSubmitSteps(definition);
    return steps.filter((step) => ['input', 'select', 'upload', 'click', 'wait'].includes(String(step.type || '').trim().toLowerCase())).length;
  }

  private getBrowserSubmitSteps(definition: PageFlowDefinition) {
    const actions = (definition as PageFlowDefinition & { actions?: PageFlowDefinition['actions'] }).actions;
    return Array.isArray(actions?.submit?.steps)
      ? actions.submit.steps as PageStepDefinition[]
      : [];
  }

  private toRecord(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, any>;
  }

  private pickFirstUrl(values: Array<unknown>) {
    for (const value of values) {
      const raw = String(value || '').trim();
      if (/^https?:\/\//i.test(raw)) {
        return raw;
      }
    }
    return null;
  }

  private uniqueStrings(values: Array<string | null | undefined>) {
    return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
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

  private clampScore(value: number, min: number, max: number) {
    return Math.min(max, Math.max(min, value));
  }

  private roundScore(value: number) {
    return Math.round(this.clampScore(value, 0, 1) * 100) / 100;
  }
}
