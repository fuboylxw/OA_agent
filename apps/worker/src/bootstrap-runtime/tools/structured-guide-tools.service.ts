import { Injectable } from '@nestjs/common';
import {
  normalizeDirectLinkPageFlowDefinition,
  normalizePageFieldRole,
  type PageActionDefinition,
  type PageFieldBinding,
  type PageFieldRole,
  type PageFlowDefinition,
  type PageStepDefinition,
} from '@uniflow/shared-types';
import { createHash } from 'crypto';

interface StructuredGuideFieldDefinition {
  label: string;
  fieldKey?: string;
  type?: string;
  required?: boolean;
  description?: string;
  example?: string;
  multiple?: boolean;
  options?: string[];
  selector?: string;
  id?: string;
  name?: string;
  placeholder?: string;
  requestFieldName?: string;
  requestPatches?: Array<Record<string, any>>;
  role?: PageFieldRole;
  uiHints?: Record<string, any>;
}

interface StructuredGuideFlowDocument {
  processName: string;
  processCode?: string;
  description?: string;
  steps?: string[];
  fields?: StructuredGuideFieldDefinition[];
  testData?: Record<string, string>;
  platformConfig?: Record<string, any>;
}

interface StructuredGuideDocument {
  sharedSteps?: string[];
  platformConfig?: Record<string, any>;
  flows?: StructuredGuideFlowDocument[];
}

@Injectable()
export class StructuredGuideToolsService {
  canCompile(input: {
    content: string;
    connectorBaseUrl?: string | null;
    defaultAccessMode?: 'direct_link' | 'text_guide' | null;
    platformConfig?: Record<string, any>;
  }) {
    return this.compileToFlowDefinitions(input).length > 0;
  }

  compileToFlowDefinitions(input: {
    content: string;
    connectorBaseUrl?: string | null;
    defaultAccessMode?: 'direct_link' | 'text_guide' | null;
    platformConfig?: Record<string, any>;
  }): PageFlowDefinition[] {
    const parsed = this.parseStructuredGuideDocument(input.content);
    if (!parsed) {
      return [];
    }

    const sharedSteps = Array.isArray(parsed.sharedSteps) ? parsed.sharedSteps : [];
    const inheritedPlatformConfig = {
      ...this.extractPlatformConfig(input.platformConfig),
      ...this.toRecord(parsed.platformConfig),
    };
    const flows = Array.isArray(parsed.flows) ? parsed.flows : [];
    if (flows.length === 0) {
      return [];
    }

    return flows
      .map((flow, index) => this.compileFlow({
        flow,
        index,
        sharedSteps,
        connectorBaseUrl: input.connectorBaseUrl,
        defaultAccessMode: input.defaultAccessMode,
        inheritedPlatformConfig,
      }))
      .filter((flow): flow is PageFlowDefinition => Boolean(flow));
  }

  private compileFlow(input: {
    flow: StructuredGuideFlowDocument;
    index: number;
    sharedSteps: string[];
    connectorBaseUrl?: string | null;
    defaultAccessMode?: 'direct_link' | 'text_guide' | null;
    inheritedPlatformConfig?: Record<string, any>;
  }): PageFlowDefinition | null {
    const processName = String(input.flow.processName || '').trim();
    if (!processName) {
      return null;
    }

    const processCode = this.normalizeProcessCode(input.flow.processCode) || this.toProcessCode(processName);
    const accessMode = input.defaultAccessMode === 'direct_link' ? 'direct_link' : 'text_guide';
    const platformConfig = {
      ...(input.inheritedPlatformConfig || {}),
      ...(this.toRecord(input.flow.platformConfig)),
    };
    const allSteps = [...input.sharedSteps, ...(Array.isArray(input.flow.steps) ? input.flow.steps : [])]
      .map((step) => String(step || '').trim())
      .filter(Boolean);
    if (allSteps.length === 0) {
      return null;
    }

    const fields: PageFieldBinding[] = [];
    const fieldKeyByLabel = new Map<string, string>();
    const normalizedTestData = this.hydrateGuideFieldDefinitions({
      fields,
      fieldKeyByLabel,
      fieldDefinitions: input.flow.fields,
      testData: input.flow.testData,
    });
    const submitAction = this.buildSubmitAction({
      stepSource: allSteps,
      fields,
      fieldKeyByLabel,
      testData: normalizedTestData,
      allowStepFieldInference: !this.hasDeclaredGuideFieldDefinitions(input.flow.fields),
    });
    if (!submitAction) {
      return null;
    }

    const gotoUrls = submitAction.steps
      .filter((step: PageStepDefinition) => String(step.type || '').trim().toLowerCase() === 'goto')
      .map((step: PageStepDefinition) => this.extractUrl(String(step.value || '').trim()))
      .filter((value: string | undefined): value is string => Boolean(value));
    const jumpUrlTemplate = String(
      platformConfig.jumpUrlTemplate
      || gotoUrls.find((url) => url !== platformConfig.entryUrl)
      || gotoUrls[gotoUrls.length - 1]
      || '',
    ).trim() || undefined;
    const entryUrl = this.resolveGuideEntryUrl({
      platformConfig: {
        ...platformConfig,
        ...(jumpUrlTemplate ? { jumpUrlTemplate } : {}),
      },
      connectorBaseUrl: input.connectorBaseUrl,
    }) || undefined;
    const description = String(input.flow.description || '').trim() || 'Generated from structured guide source';
    const runtimeExecutorMode = accessMode === 'direct_link'
      ? 'http'
      : this.normalizeExecutorModeValue(platformConfig.executorMode) || 'browser';
    const baseFlow: PageFlowDefinition = {
      processCode,
      processName,
      description,
      fields,
      actions: {
        submit: submitAction,
      },
      platform: {
        ...(entryUrl ? { entryUrl } : {}),
        ...(String(platformConfig.businessBaseUrl || input.connectorBaseUrl || '').trim()
          ? { businessBaseUrl: String(platformConfig.businessBaseUrl || input.connectorBaseUrl).trim() }
          : {}),
        ...(String(platformConfig.targetBaseUrl || platformConfig.businessBaseUrl || input.connectorBaseUrl || '').trim()
          ? { targetBaseUrl: String(platformConfig.targetBaseUrl || platformConfig.businessBaseUrl || input.connectorBaseUrl).trim() }
          : {}),
        ...(String(platformConfig.targetSystem || '').trim() ? { targetSystem: String(platformConfig.targetSystem).trim() } : {}),
        ...(jumpUrlTemplate ? { jumpUrlTemplate } : {}),
        ...(String(platformConfig.ticketBrokerUrl || '').trim() ? { ticketBrokerUrl: String(platformConfig.ticketBrokerUrl).trim() } : {}),
      },
      runtime: {
        executorMode: runtimeExecutorMode,
        browserProvider: 'playwright',
        headless: false,
        snapshotMode: 'structured-text',
      },
    };

    if (accessMode !== 'direct_link') {
      return baseFlow;
    }

    const directLinkDefinition = normalizeDirectLinkPageFlowDefinition({
      definition: {
        ...baseFlow,
        accessMode: 'direct_link',
        sourceType: 'direct_link',
        metadata: {
          ...(this.toRecord((baseFlow as Record<string, any>).metadata)),
          accessMode: 'direct_link',
          sourceType: 'direct_link',
        },
      },
      businessBaseUrl: String(
        platformConfig.businessBaseUrl
        || platformConfig.targetBaseUrl
        || input.connectorBaseUrl
        || '',
      ).trim() || undefined,
      targetBaseUrl: String(
        platformConfig.targetBaseUrl
        || platformConfig.businessBaseUrl
        || input.connectorBaseUrl
        || '',
      ).trim() || undefined,
    });

    return {
      ...directLinkDefinition,
      description,
      accessMode: 'direct_link',
      sourceType: 'direct_link',
      metadata: {
        ...this.toRecord((directLinkDefinition as Record<string, any>).metadata),
        accessMode: 'direct_link',
        sourceType: 'direct_link',
      },
    };
  }

  private buildSubmitAction(input: {
    stepSource: string[];
    fields: PageFieldBinding[];
    fieldKeyByLabel: Map<string, string>;
    testData: Record<string, string>;
    allowStepFieldInference: boolean;
  }): PageActionDefinition | null {
    const steps: PageStepDefinition[] = [];
    let successText: string | undefined;

    for (const line of this.normalizeGuideStepLines(input.stepSource)) {
      const conditionalInstruction = this.unwrapGuideConditionalInstruction(line);
      if (conditionalInstruction === '') {
        continue;
      }
      const executableLine = conditionalInstruction || line;

      const rawUrl = this.extractUrl(executableLine);
      if (rawUrl && /^(?:访问|打开|进入|前往)?\s*https?:\/\//iu.test(executableLine)) {
        steps.push({
          type: 'goto',
          value: rawUrl,
          description: executableLine,
        });
        continue;
      }

      const waitStep = this.parseGuideWaitStep(executableLine);
      if (waitStep) {
        steps.push(waitStep);
        continue;
      }

      const inputMatch = this.parseGuideInstruction(executableLine, ['输入', '填写', '填入', '录入']);
      if (inputMatch) {
        const fieldKey = this.resolveGuideStepFieldKey({
          fields: input.fields,
          fieldKeyByLabel: input.fieldKeyByLabel,
          label: inputMatch.label,
          type: this.normalizeGuideFieldTypeValue(inputMatch.type) || 'text',
          allowCreate: input.allowStepFieldInference,
        });
        const field = input.fields.find((item) => item.key === fieldKey);
        this.mergeGuideFieldInstructionMetadata(field, inputMatch);
        if (field && fieldKey && !field.example && input.testData[fieldKey]) {
          field.example = input.testData[fieldKey];
        }
        if (field) {
          (field as Record<string, any>).role = (field.type === 'file' ? 'attachment' : ((field as Record<string, any>).role || 'applicant_input'));
          (field as Record<string, any>).semantic = {
            ...this.toRecord((field as Record<string, any>).semantic),
            sourceScope: (this.toRecord((field as Record<string, any>).semantic).sourceScope || 'step_inferred'),
          };
        }
        if (!fieldKey && !input.allowStepFieldInference) {
          continue;
        }
        steps.push({
          type: 'input',
          fieldKey,
          value: inputMatch.value || (fieldKey ? input.testData[fieldKey] : undefined),
          target: {
            kind: 'text',
            value: inputMatch.label,
            label: inputMatch.label,
          },
          description: executableLine,
        });
        continue;
      }

      const selectMatch = this.parseGuideInstruction(executableLine, ['选择', '选中', '勾选', '勾上', '打勾', '打钩']);
      if (selectMatch) {
        const selectFieldType = this.normalizeGuideFieldTypeValue(selectMatch.type)
          || this.resolveGuideImplicitFieldType({
            options: selectMatch.options,
            multiple: selectMatch.multiple,
          })
          || 'select';
        const fieldKey = this.resolveGuideStepFieldKey({
          fields: input.fields,
          fieldKeyByLabel: input.fieldKeyByLabel,
          label: selectMatch.label,
          type: selectFieldType,
          allowCreate: input.allowStepFieldInference,
        });
        const field = input.fields.find((item) => item.key === fieldKey);
        this.mergeGuideFieldInstructionMetadata(field, {
          ...selectMatch,
          type: selectFieldType,
        });
        if (field) {
          (field as Record<string, any>).role = (field.type === 'file' ? 'attachment' : ((field as Record<string, any>).role || 'applicant_input'));
          (field as Record<string, any>).semantic = {
            ...this.toRecord((field as Record<string, any>).semantic),
            sourceScope: (this.toRecord((field as Record<string, any>).semantic).sourceScope || 'step_inferred'),
          };
        }
        if (!fieldKey && !input.allowStepFieldInference) {
          continue;
        }
        steps.push({
          type: 'select',
          fieldKey,
          value: selectMatch.value || (fieldKey ? input.testData[fieldKey] : undefined),
          target: {
            kind: 'text',
            value: selectMatch.label,
            label: selectMatch.label,
          },
          description: executableLine,
        });
        continue;
      }

      const uploadMatch = this.parseGuideInstruction(executableLine, ['上传', '附加', '添加附件']);
      if (uploadMatch) {
        const fieldKey = this.resolveGuideStepFieldKey({
          fields: input.fields,
          fieldKeyByLabel: input.fieldKeyByLabel,
          label: uploadMatch.label,
          type: this.normalizeGuideFieldTypeValue(uploadMatch.type) || 'file',
          allowCreate: input.allowStepFieldInference,
        });
        const field = input.fields.find((item) => item.key === fieldKey);
        this.mergeGuideFieldInstructionMetadata(field, {
          ...uploadMatch,
          type: 'file',
        });
        if (field) {
          (field as Record<string, any>).role = 'attachment';
          (field as Record<string, any>).semantic = {
            ...this.toRecord((field as Record<string, any>).semantic),
            sourceScope: (this.toRecord((field as Record<string, any>).semantic).sourceScope || 'step_inferred'),
          };
        }
        if (!fieldKey && !input.allowStepFieldInference) {
          continue;
        }
        steps.push({
          type: 'upload',
          fieldKey,
          target: {
            kind: 'text',
            value: uploadMatch.label,
            label: uploadMatch.label,
          },
          description: executableLine,
        });
        continue;
      }

      const successMatch = executableLine.match(/^(?:看到|出现|显示)\s+["“]?(.+?)["”]?(?:\s*(?:就|即|则)?(?:结束|成功|完成))?$/u);
      if (successMatch) {
        successText = successMatch[1]?.trim() || successText;
        continue;
      }

      const clickTarget = this.parseGuideClickInstruction(executableLine);
      if (clickTarget) {
        steps.push({
          type: 'click',
          target: {
            kind: 'text',
            value: clickTarget,
            label: clickTarget,
          },
          description: executableLine,
        });
        continue;
      }

      const fallbackLabel = this.normalizeGuideLabel(executableLine);
      if (!fallbackLabel) {
        continue;
      }
      steps.push({
        type: 'click',
        target: {
          kind: 'text',
          value: fallbackLabel,
          label: fallbackLabel,
        },
        description: executableLine,
      });
    }

    if (steps.length === 0) {
      return null;
    }

    return {
      steps,
      ...(successText
        ? {
            successAssert: {
              type: 'text',
              value: successText,
            },
          }
        : {}),
    };
  }

  private hydrateGuideFieldDefinitions(input: {
    fields: PageFieldBinding[];
    fieldKeyByLabel: Map<string, string>;
    fieldDefinitions?: StructuredGuideFieldDefinition[];
    testData?: Record<string, any>;
  }) {
    const normalizedTestData: Record<string, string> = {};
    const fieldDefinitions = Array.isArray(input.fieldDefinitions) ? input.fieldDefinitions : [];
    const rawTestData = input.testData && typeof input.testData === 'object' ? input.testData : {};

    for (const definition of fieldDefinitions) {
      const label = this.normalizeGuideLabel(definition.label);
      if (!label) {
        continue;
      }

      const sampleValue = rawTestData[label] === undefined ? undefined : String(rawTestData[label] ?? '').trim();
      const description = typeof definition.description === 'string'
        ? String(definition.description).trim()
        : undefined;
      const lowConfidenceTextInference = this.isLowConfidenceGuideDescription(description);
      const example = typeof definition.example === 'string'
        ? String(definition.example).trim()
        : undefined;
      const normalizedOptions = this.normalizeGuideFieldOptions(definition.options);
      const inferredType = this.normalizeGuideFieldTypeValue(definition.type)
        || this.resolveGuideImplicitFieldType({
          multiple: typeof definition.multiple === 'boolean' ? definition.multiple : undefined,
          options: normalizedOptions?.map((option) => option.value) || [],
        })
        || 'text';
      const fieldKey = this.ensureGuideField(
        input.fields,
        input.fieldKeyByLabel,
        label,
        inferredType,
      );
      const field = input.fields.find((item) => item.key === fieldKey);
      if (!field) {
        continue;
      }
      const explicitRole = normalizePageFieldRole(definition.role);
      (field as Record<string, any>).role = explicitRole
        || (inferredType === 'file'
          ? 'attachment'
          : ((field as Record<string, any>).role || 'applicant_input'));
      (field as Record<string, any>).semantic = {
        ...this.toRecord((field as Record<string, any>).semantic),
        sourceScope: lowConfidenceTextInference ? 'step_inferred' : 'declared_field',
        declaredSection: inferredType === 'file' ? 'upload' : 'fill',
      };
      (field as Record<string, any>).uiHints = {
        ...(this.toRecord((field as Record<string, any>).uiHints)),
        ...(lowConfidenceTextInference ? { fieldConfidence: 'low', sourceEvidence: 'text_only' } : {}),
      };
      if (definition.required !== undefined) {
        field.required = Boolean(definition.required);
      }
      if (description) {
        field.description = description;
      }
      if (example) {
        field.example = example;
      }
      if (!field.example && sampleValue) {
        field.example = sampleValue;
      }
      if (definition.multiple !== undefined) {
        field.multiple = Boolean(definition.multiple);
      }
      if (typeof definition.selector === 'string' && definition.selector.trim()) {
        field.selector = definition.selector.trim();
      }
      if (typeof definition.id === 'string' && definition.id.trim()) {
        field.id = definition.id.trim();
      }
      if (typeof definition.name === 'string' && definition.name.trim()) {
        field.name = definition.name.trim();
      }
      if (typeof definition.placeholder === 'string' && definition.placeholder.trim()) {
        field.placeholder = definition.placeholder.trim();
      }
      if (typeof definition.requestFieldName === 'string' && definition.requestFieldName.trim()) {
        field.requestFieldName = definition.requestFieldName.trim();
      }
      if (Array.isArray(definition.requestPatches) && definition.requestPatches.length > 0) {
        field.requestPatches = definition.requestPatches
          .filter((item): item is Record<string, any> => Boolean(item && typeof item === 'object' && !Array.isArray(item) && typeof (item as Record<string, any>).path === 'string'))
          .map((item) => ({ ...item, path: String(item.path).trim() })) as PageFieldBinding['requestPatches'];
      }
      if (normalizedOptions && normalizedOptions.length > 0) {
        field.options = normalizedOptions;
        if (!field.type || this.normalizeGuideFieldTypeValue(field.type) === 'text') {
          field.type = field.multiple ? 'checkbox' : 'select';
        }
        if (field.multiple === true && this.normalizeGuideFieldTypeValue(field.type) === 'select') {
          field.type = 'checkbox';
        }
      }
      if (definition.uiHints && typeof definition.uiHints === 'object' && !Array.isArray(definition.uiHints)) {
        (field as Record<string, any>).uiHints = {
          ...this.toRecord((field as Record<string, any>).uiHints),
          ...definition.uiHints,
        };
      }
    }

    for (const [rawLabel, rawValue] of Object.entries(rawTestData)) {
      const label = this.normalizeGuideLabel(rawLabel);
      const value = String(rawValue ?? '').trim();
      if (!label || !value) {
        continue;
      }

      const fieldKey = input.fieldKeyByLabel.get(label);
      if (!fieldKey) {
        continue;
      }
      const field = input.fields.find((item) => item.key === fieldKey);
      if (field && !field.example) {
        field.example = value;
      }
      if (fieldKey) {
        normalizedTestData[fieldKey] = value;
      }
    }

    return normalizedTestData;
  }

  private parseStructuredGuideDocument(content: string): StructuredGuideDocument | null {
    const fromJson = this.parseStructuredGuideDocumentJson(content);
    if (fromJson) {
      return fromJson;
    }

    return this.parseStructuredGuideText(content);
  }

  private parseStructuredGuideDocumentJson(content: string): StructuredGuideDocument | null {
    try {
      const parsed = JSON.parse(content);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null;
      }
      return parsed as StructuredGuideDocument;
    } catch {
      return null;
    }
  }

  private parseStructuredGuideText(content: string): StructuredGuideDocument | null {
    const rawLines = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const hasFlowHeader = rawLines.some((line) => Boolean(this.parseGuideFlowHeader(line)));
    const hasStructuredSectionAnchor = rawLines.some((line) =>
      this.isGuideGlobalSectionHeader(line)
      || this.isGuideSharedStepsSectionHeader(line)
      || this.isGuideStepSectionHeader(line)
      || this.isGuideFieldSectionHeader(line)
      || this.isGuideFillFieldSectionHeader(line)
      || this.isGuideUploadFieldSectionHeader(line)
      || this.isGuideSpecialNotesSectionHeader(line)
      || this.isGuideTestDataSectionHeader(line),
    );
    if (!hasFlowHeader || !hasStructuredSectionAnchor) {
      return null;
    }

    const sharedSteps: string[] = [];
    const platformConfig: Record<string, any> = {};
    const flows: StructuredGuideFlowDocument[] = [];

    let currentSection:
      | 'preamble'
      | 'global'
      | 'shared'
      | 'flow_meta'
      | 'flow_steps'
      | 'flow_fields'
      | 'flow_fill_fields'
      | 'flow_upload_fields'
      | 'flow_special_notes'
      | 'flow_examples' = 'preamble';
    let currentFlow: StructuredGuideFlowDocument | null = null;

    const flushCurrentFlow = () => {
      if (!currentFlow) {
        return;
      }
      flows.push(currentFlow);
      currentFlow = null;
    };

    for (const line of rawLines) {
      if (this.isGuideGlobalSectionHeader(line)) {
        flushCurrentFlow();
        currentSection = 'global';
        continue;
      }

      if (this.isGuideSharedStepsSectionHeader(line)) {
        flushCurrentFlow();
        currentSection = 'shared';
        continue;
      }

      const flowHeader = this.parseGuideFlowHeader(line);
      if (flowHeader) {
        flushCurrentFlow();
        currentSection = 'flow_meta';
        currentFlow = {
          processName: flowHeader.processName,
          steps: [],
          fields: [],
          testData: {},
          platformConfig: {},
        };
        continue;
      }

      if (this.isGuideStepSectionHeader(line)) {
        if (currentFlow) {
          currentSection = 'flow_steps';
        }
        continue;
      }

      if (this.isGuideFillFieldSectionHeader(line)) {
        if (currentFlow) {
          currentSection = 'flow_fill_fields';
        }
        continue;
      }

      if (this.isGuideUploadFieldSectionHeader(line)) {
        if (currentFlow) {
          currentSection = 'flow_upload_fields';
        }
        continue;
      }

      if (this.isGuideFieldSectionHeader(line)) {
        if (currentFlow) {
          currentSection = 'flow_fields';
        }
        continue;
      }

      if (this.isGuideTestDataSectionHeader(line)) {
        if (currentFlow) {
          currentSection = 'flow_examples';
        }
        continue;
      }

      if (this.isGuideSpecialNotesSectionHeader(line)) {
        if (currentFlow) {
          currentSection = 'flow_special_notes';
        }
        continue;
      }

      if (
        (currentSection === 'flow_meta'
          || currentSection === 'flow_steps'
          || currentSection === 'flow_fields'
          || currentSection === 'flow_fill_fields'
          || currentSection === 'flow_upload_fields'
          || currentSection === 'flow_special_notes'
          || currentSection === 'flow_examples')
        && currentFlow
      ) {
        const explicitProcessCode = this.parseGuideProcessCodeLine(line);
        if (explicitProcessCode) {
          currentFlow.processCode = explicitProcessCode;
          continue;
        }

        const description = this.parseGuideDescriptionLine(line);
        if (description) {
          currentFlow.description = description;
          continue;
        }

        if (this.tryAssignGuidePlatformConfig(currentFlow.platformConfig || {}, line)) {
          continue;
        }

        if (
          currentSection === 'flow_fields'
          || currentSection === 'flow_fill_fields'
          || currentSection === 'flow_upload_fields'
        ) {
          const fieldDefinition = this.parseGuideFieldDefinitionLine(
            line,
            currentSection === 'flow_upload_fields' ? 'file' : undefined,
          );
          if (fieldDefinition) {
            (currentFlow.fields ||= []).push(fieldDefinition);
          }
          continue;
        }

        if (currentSection === 'flow_examples') {
          const testDataEntry = this.parseGuideTestDataLine(line);
          if (testDataEntry) {
            (currentFlow.testData ||= {})[testDataEntry.label] = testDataEntry.value;
          }
          continue;
        }

        if (currentSection === 'flow_steps') {
          (currentFlow.steps ||= []).push(line);
          continue;
        }

        if (this.looksLikeGuideStepLine(line)) {
          currentSection = 'flow_steps';
          (currentFlow.steps ||= []).push(line);
        }
        continue;
      }

      if (this.tryAssignGuidePlatformConfig(platformConfig, line)) {
        continue;
      }

      if (this.looksLikeGuideStepLine(line)) {
        sharedSteps.push(line);
      }
    }

    flushCurrentFlow();

    if (flows.length === 0) {
      return null;
    }

    return {
      sharedSteps,
      platformConfig,
      flows,
    };
  }

  private normalizeProcessCode(value?: string) {
    const normalized = String(value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return normalized || undefined;
  }

  private toProcessCode(name: string) {
    const ascii = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (ascii) {
      return ascii;
    }
    return `flow_${createHash('sha1').update(name).digest('hex').slice(0, 8)}`;
  }

  private ensureGuideField(
    fields: PageFieldBinding[],
    fieldKeyByLabel: Map<string, string>,
    label: string,
    type: string,
  ) {
    const existingFieldKey = fieldKeyByLabel.get(label);
    if (existingFieldKey) {
      return existingFieldKey;
    }

    const baseFieldKey = this.toFieldKey(label, fields.length + 1);
    let fieldKey = baseFieldKey;
    let suffix = 2;

    while (fields.some((field) => field.key === fieldKey)) {
      fieldKey = `${baseFieldKey}_${suffix}`;
      suffix += 1;
    }

    fields.push({
      key: fieldKey,
      label,
      type,
      required: true,
      multiple: type === 'file' ? false : undefined,
    });
    fieldKeyByLabel.set(label, fieldKey);
    return fieldKey;
  }

  private hasDeclaredGuideFieldDefinitions(fieldDefinitions?: Array<{ label?: string }>) {
    return Array.isArray(fieldDefinitions)
      && fieldDefinitions.some((definition) => Boolean(this.normalizeGuideLabel(definition?.label)));
  }

  private resolveGuideStepFieldKey(input: {
    fields: PageFieldBinding[];
    fieldKeyByLabel: Map<string, string>;
    label: string;
    type: string;
    allowCreate: boolean;
  }) {
    const label = this.normalizeGuideLabel(input.label);
    if (!label) {
      return undefined;
    }

    const existingFieldKey = input.fieldKeyByLabel.get(label);
    if (existingFieldKey) {
      return existingFieldKey;
    }

    if (!input.allowCreate) {
      return undefined;
    }

    return this.ensureGuideField(
      input.fields,
      input.fieldKeyByLabel,
      label,
      input.type,
    );
  }

  private toFieldKey(label: string, index: number) {
    const ascii = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return ascii || `field_${index}`;
  }

  private resolveGuideEntryUrl(input: {
    platformConfig?: Record<string, any>;
    connectorBaseUrl?: string | null;
  }) {
    return String(
      input.platformConfig?.entryUrl
      || input.platformConfig?.jumpUrlTemplate
      || input.platformConfig?.targetBaseUrl
      || input.platformConfig?.businessBaseUrl
      || input.connectorBaseUrl
      || '',
    ).trim();
  }

  private normalizeGuideStepLines(stepSource: string | string[]) {
    const sourceLines = Array.isArray(stepSource) ? stepSource : stepSource.split(/\r?\n+/);
    return sourceLines
      .flatMap((line) => String(line || '').split(/[；;]+/))
      .map((line) => line.trim())
      .map((line) => line.replace(/^[-*•]\s*/, ''))
      .map((line) => line.replace(/^\d+[.)、]\s*/, ''))
      .map((line) => this.stripGuideLeadWords(line))
      .filter(Boolean);
  }

  private parseGuideWaitStep(line: string): PageStepDefinition | null {
    const match = line.match(/^(?:等待|停留)\s*(\d+(?:\.\d+)?)\s*(毫秒|ms|秒|s|分钟|分|m)?/iu);
    if (!match) {
      return null;
    }
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value <= 0) {
      return {
        type: 'wait',
        description: line,
      };
    }
    const unit = String(match[2] || '秒').toLowerCase();
    const timeoutMs = unit.includes('毫') || unit === 'ms'
      ? Math.round(value)
      : unit.includes('分钟') || unit === '分' || unit === 'm'
        ? Math.round(value * 60_000)
        : Math.round(value * 1_000);
    return {
      type: 'wait',
      timeoutMs,
      description: line,
    };
  }

  private parseGuideFieldDefinitionLine(line: string, forcedType?: string): StructuredGuideFieldDefinition | null {
    const normalizedLine = this.normalizeGuideStructuredLine(line);
    if (!normalizedLine) {
      return null;
    }

    const pipeSegments = normalizedLine
      .split('|')
      .map((segment) => segment.trim())
      .filter(Boolean);

    if (normalizedLine.includes('|')) {
      const label = this.normalizeGuideLabel(pipeSegments[0]);
      if (!label) {
        return null;
      }
      if (this.isGuideMetadataOnlyFieldLabel(label)) {
        return null;
      }

      const type = forcedType || pipeSegments
        .map((segment) => this.normalizeGuideFieldTypeValue(segment))
        .find(Boolean);
      const required = this.parseGuideRequiredFlag(pipeSegments);
      const description = this.extractGuideFieldDescription(pipeSegments.slice(1));
      const example = this.extractGuideFieldExample(pipeSegments.slice(1));
      const options = this.extractGuideFieldOptions(pipeSegments.slice(1));
      const uploadRequirements = this.extractGuideFieldUploadRequirements(pipeSegments.slice(1));
      const multiple = this.parseGuideMultipleFlag(pipeSegments.slice(1), uploadRequirements);
      const normalizedDescription = [description, uploadRequirements ? `上传要求：${uploadRequirements}` : undefined]
        .filter(Boolean)
        .join('；');
      const resolvedType = type || this.resolveGuideImplicitFieldType({
        options,
        multiple,
        uploadRequirements,
      });
      const role = this.extractGuideFieldRole(pipeSegments.slice(1));

      return {
        label,
        ...(resolvedType ? { type: resolvedType } : {}),
        ...(required !== undefined ? { required } : {}),
        ...(normalizedDescription ? { description: normalizedDescription } : {}),
        ...(example ? { example } : {}),
        ...(multiple !== undefined ? { multiple } : {}),
        ...(options.length > 0 ? { options } : {}),
        ...(role ? { role } : {}),
      };
    }

    const assignmentMatch = normalizedLine.match(/^(.+?)(?:\s*[:：]\s*)(.+)$/u);
    if (assignmentMatch) {
      const label = this.normalizeGuideLabel(assignmentMatch[1]);
      if (this.isGuideMetadataOnlyFieldLabel(label)) {
        return null;
      }
      const tokens = assignmentMatch[2]
        .split(/[|,，\s]+/)
        .map((item) => item.trim())
        .filter(Boolean);
      if (!label) {
        return null;
      }

      const type = forcedType || tokens
        .map((token) => this.normalizeGuideFieldTypeValue(token))
        .find(Boolean);
      const required = this.parseGuideRequiredFlag(tokens);
      const description = this.extractGuideFieldDescription(tokens);
      const example = this.extractGuideFieldExample(tokens);
      const options = this.extractGuideFieldOptions(tokens);
      const uploadRequirements = this.extractGuideFieldUploadRequirements(tokens);
      const multiple = this.parseGuideMultipleFlag(tokens, uploadRequirements);
      const normalizedDescription = [description, uploadRequirements ? `上传要求：${uploadRequirements}` : undefined]
        .filter(Boolean)
        .join('；');
      const resolvedType = type || this.resolveGuideImplicitFieldType({
        options,
        multiple,
        uploadRequirements,
      });
      const role = this.extractGuideFieldRole(tokens);

      return {
        label,
        ...(resolvedType ? { type: resolvedType } : {}),
        ...(required !== undefined ? { required } : {}),
        ...(normalizedDescription ? { description: normalizedDescription } : {}),
        ...(example ? { example } : {}),
        ...(multiple !== undefined ? { multiple } : {}),
        ...(options.length > 0 ? { options } : {}),
        ...(role ? { role } : {}),
      };
    }

    const label = this.normalizeGuideLabel(normalizedLine);
    if (!label) {
      return null;
    }
    if (this.isGuideMetadataOnlyFieldLabel(label)) {
      return null;
    }

    return {
      label,
      ...(forcedType ? { type: forcedType } : {}),
    };
  }

  private isGuideMetadataOnlyFieldLabel(label: string) {
    const normalized = this.normalizeGuideLabel(label)
      .replace(/\s+/g, '')
      .toLowerCase();
    return [
      '说明',
      '解释',
      '描述',
      '含义',
      '用途',
      '示例',
      '样例',
      '例子',
      '参考值',
      '填写说明',
      '上传说明',
      '特殊说明',
      '补充说明',
      '测试样例',
      '测试数据',
      'description',
      'desc',
      'example',
      'sample',
      'samples',
    ].includes(normalized);
  }

  private isLowConfidenceGuideDescription(description?: string) {
    const normalized = String(description || '').trim();
    if (!normalized) {
      return false;
    }
    return /页面文本推断/u.test(normalized) || /待实测确认/u.test(normalized);
  }

  private parseGuideTestDataLine(line: string) {
    const normalizedLine = this.normalizeGuideStructuredLine(line);
    if (!normalizedLine) {
      return null;
    }

    const assignmentMatch = normalizedLine.match(/^(.+?)(?:\s*(?:为|[:：=])\s*)(.+)$/u);
    if (!assignmentMatch) {
      return null;
    }

    const label = this.normalizeGuideLabel(assignmentMatch[1]);
    const value = assignmentMatch[2]
      ?.trim()
      ?.replace(/["“”'‘’]/gu, '');

    if (!label || !value) {
      return null;
    }

    return { label, value };
  }

  private normalizeGuideStructuredLine(line: string) {
    return String(line || '')
      .trim()
      .replace(/^[-*•]\s*/, '')
      .replace(/^\d+[.)、]\s*/, '')
      .trim();
  }

  private extractGuideFieldDescription(tokens: string[]) {
    for (const token of tokens) {
      const match = String(token || '').trim().match(/^(?:说明|解释|描述|含义|用途|description|desc)\s*[:：=]\s*(.+)$/iu);
      const value = match?.[1]?.trim();
      if (value) {
        return value;
      }
    }
    return undefined;
  }

  private extractGuideFieldExample(tokens: string[]) {
    for (const token of tokens) {
      const match = String(token || '').trim().match(/^(?:示例|样例|例子|参考值|example|sample)\s*[:：=]\s*(.+)$/iu);
      const value = match?.[1]?.trim();
      if (value) {
        return value;
      }
    }
    return undefined;
  }

  private parseGuideRequiredFlag(tokens: string[]) {
    const normalizedTokens = tokens.map((token) => token.trim().toLowerCase());
    if (normalizedTokens.some((token) => token === '必填' || token === 'required')) {
      return true;
    }
    if (normalizedTokens.some((token) => /^(?:是否必填|required)\s*[:：=]\s*(?:是|必填|true|yes|1)$/iu.test(token))) {
      return true;
    }
    if (normalizedTokens.some((token) => token === '选填' || token === 'optional' || token === '可选')) {
      return false;
    }
    if (normalizedTokens.some((token) => /^(?:是否必填|required)\s*[:：=]\s*(?:否|选填|可选|false|no|0)$/iu.test(token))) {
      return false;
    }
    return undefined;
  }

  private normalizeGuideFieldTypeValue(value?: string) {
    const normalized = String(value || '').trim().toLowerCase();
    if (!normalized) {
      return undefined;
    }

    if (['text', '文本', '字符串', '单行文本'].includes(normalized)) return 'text';
    if (['textarea', '多行文本', '备注', '说明'].includes(normalized)) return 'textarea';
    if (['date', '日期', '时间', 'datetime'].includes(normalized)) return 'date';
    if (['checkbox', '多选', '多选框', '勾选'].includes(normalized)) return 'checkbox';
    if (['radio', '单选'].includes(normalized)) return 'radio';
    if (['select', '下拉', '枚举', '选项'].includes(normalized)) return 'select';
    if (['file', '附件', 'upload'].includes(normalized)) return 'file';
    if (['number', '数字', '金额', '整数', '小数'].includes(normalized)) return 'number';
    return undefined;
  }

  private resolveGuideImplicitFieldType(input: {
    options?: string[];
    multiple?: boolean;
    uploadRequirements?: string;
  }) {
    if (Array.isArray(input.options) && input.options.length > 0) {
      return input.multiple === true ? 'checkbox' : 'select';
    }
    if (input.uploadRequirements) {
      return 'file';
    }
    return undefined;
  }

  private extractGuideFieldOptions(tokens: string[]) {
    for (const token of tokens) {
      const match = String(token || '').trim().match(/^(?:可选值|选项|候选值|options?)\s*[:：=]\s*(.+)$/iu);
      const value = match?.[1]?.trim();
      if (!value) {
        continue;
      }

      return Array.from(
        new Set(
          value
            .split(/[、,，;；/]/)
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      );
    }

    return [] as string[];
  }

  private extractGuideFieldUploadRequirements(tokens: string[]) {
    for (const token of tokens) {
      const match = String(token || '').trim().match(/^(?:上传要求|附件要求|upload)\s*[:：=]\s*(.+)$/iu);
      const value = match?.[1]?.trim();
      if (value) {
        return value;
      }
    }
    return undefined;
  }

  private extractGuideFieldRole(tokens: string[]) {
    for (const token of tokens) {
      const match = String(token || '').trim().match(/^(?:角色|字段角色|role)\s*[:：=]\s*(.+)$/iu);
      const value = match?.[1]?.trim();
      const role = normalizePageFieldRole(value);
      if (role) {
        return role;
      }
    }
    return undefined;
  }

  private parseGuideMultipleFlag(tokens: string[], uploadRequirements?: string) {
    const normalizedTokens = tokens.map((token) => token.trim().toLowerCase());

    if (normalizedTokens.some((token) =>
      token === '可多选'
      || token === '多选'
      || token === '多选框'
      || token === 'checkbox'
      || token === '支持多份'
      || /^(?:是否可多选|multiple)\s*[:：=]\s*(?:是|可多选|支持|true|yes|1)$/iu.test(token)
      || /^(?:是否支持多份|支持多份|允许多份)\s*[:：=]?\s*(?:是|支持|true|yes|1)?$/iu.test(token)
    )) {
      return true;
    }

    if (normalizedTokens.some((token) =>
      token === '只能选一个'
      || token === '单选'
      || token === '单份'
      || /^(?:是否可多选|multiple)\s*[:：=]\s*(?:否|只能选一个|false|no|0)$/iu.test(token)
      || /^(?:是否支持多份|支持多份|允许多份)\s*[:：=]\s*(?:否|不支持|false|no|0)$/iu.test(token)
    )) {
      return false;
    }

    const normalizedUploadRequirements = String(uploadRequirements || '').trim();
    if (normalizedUploadRequirements) {
      if (/(多份|多个|多文件)/u.test(normalizedUploadRequirements)) {
        return true;
      }
      if (/(单份|一份|单个文件)/u.test(normalizedUploadRequirements)) {
        return false;
      }
    }

    return undefined;
  }

  private normalizeGuideFieldOptions(
    options?: Array<{ label?: string; value?: string } | string>,
  ): Array<{ label: string; value: string }> | undefined {
    if (!Array.isArray(options) || options.length === 0) {
      return undefined;
    }

    const normalized = options
      .map((option) => {
        if (typeof option === 'string') {
          const value = option.trim();
          return value ? { label: value, value } : null;
        }
        const label = String(option?.label || option?.value || '').trim();
        const value = String(option?.value || option?.label || '').trim();
        return label && value ? { label, value } : null;
      })
      .filter((option): option is { label: string; value: string } => Boolean(option));

    return normalized.length > 0 ? normalized : undefined;
  }

  private mergeGuideFieldInstructionMetadata(
    field: PageFieldBinding | undefined,
    metadata?: {
      type?: string;
      required?: boolean;
      description?: string;
      example?: string;
      multiple?: boolean;
      options?: Array<{ label?: string; value?: string } | string>;
    },
  ) {
    if (!field || !metadata) {
      return;
    }

    const normalizedType = this.normalizeGuideFieldTypeValue(metadata.type);
    const currentType = this.normalizeGuideFieldTypeValue(field.type) || 'text';
    if (
      normalizedType
      && (
        !field.type
        || currentType === 'text'
        || (currentType === 'textarea' && normalizedType !== 'textarea')
        || (currentType === 'select' && (normalizedType === 'checkbox' || normalizedType === 'radio'))
      )
    ) {
      field.type = normalizedType;
    }

    if (metadata.required !== undefined) {
      field.required = Boolean(metadata.required);
    }
    if (metadata.description && !field.description) {
      field.description = String(metadata.description).trim();
    }
    if (metadata.example && !field.example) {
      field.example = String(metadata.example).trim();
    }
    if (metadata.multiple !== undefined) {
      field.multiple = Boolean(metadata.multiple);
    }

    const normalizedOptions = this.normalizeGuideFieldOptions(metadata.options);
    if (normalizedOptions && normalizedOptions.length > 0) {
      field.options = normalizedOptions;
      if (!field.type || this.normalizeGuideFieldTypeValue(field.type) === 'text') {
        field.type = field.multiple ? 'checkbox' : 'select';
      }
      if (field.multiple === true && this.normalizeGuideFieldTypeValue(field.type) === 'select') {
        field.type = 'checkbox';
      }
    }
  }

  private extractPlatformConfig(value: unknown) {
    const record = this.toRecord(value);
    const nested = this.toRecord(record.platformConfig);
    return Object.keys(nested).length > 0 ? nested : record;
  }

  private isGuideFieldSectionHeader(line: string) {
    return /^(?:#{1,6}\s*)?(?:参数|字段)(?:定义)?\s*[:：]?$/u.test(line);
  }

  private isGuideStepSectionHeader(line: string) {
    return /^(?:#{1,6}\s*)?(?:步骤|步骤列表|办理步骤)\s*[:：]?$/u.test(line);
  }

  private isGuideFillFieldSectionHeader(line: string) {
    return /^(?:#{1,6}\s*)?(?:用户办理时需要补充的信息|需要填写的信息|待填写信息|填写信息|待补充信息|需要补充的信息)\s*[:：]?$/u.test(line);
  }

  private isGuideUploadFieldSectionHeader(line: string) {
    return /^(?:#{1,6}\s*)?(?:需要上传的材料|需要上传的信息|需要上传的文件|上传材料|上传文件|附件材料|附件信息)\s*[:：]?$/u.test(line);
  }

  private isGuideTestDataSectionHeader(line: string) {
    return /^(?:#{1,6}\s*)?(?:测试样例|测试数据|样例|示例数据)\s*[:：]?$/u.test(line);
  }

  private isGuideSpecialNotesSectionHeader(line: string) {
    return /^(?:#{1,6}\s*)?(?:特殊说明|补充说明|备注说明)\s*[:：]?$/u.test(line);
  }

  private isGuideGlobalSectionHeader(line: string) {
    return /^(?:#{1,6}\s*)?(?:全局(?:配置)?|系统基本信息|系统信息|基本信息|平台配置)\s*[:：]?$/u.test(line);
  }

  private isGuideSharedStepsSectionHeader(line: string) {
    return /^(?:#{1,6}\s*)?(?:共享步骤|公共步骤|通用步骤)\s*[:：]?$/u.test(line);
  }

  private parseGuideFlowHeader(line: string) {
    const match = line.match(/^(?:#{1,6}\s*)?流程\s*(?:[:：]\s*|\s+)(.+)$/u);
    if (!match) {
      return null;
    }

    const normalizedName = match[1]
      .replace(/["“”'‘’]/gu, '')
      .trim();

    if (!normalizedName) {
      return null;
    }

    return {
      processName: normalizedName,
    };
  }

  private parseGuideProcessCodeLine(line: string) {
    const match = line.match(/^(?:流程编码|processCode)\s*[:：]\s*(.+)$/iu);
    if (!match) {
      return null;
    }

    return this.normalizeProcessCode(match[1]) || null;
  }

  private parseGuideDescriptionLine(line: string) {
    const match = line.match(/^(?:描述|说明|简介|流程描述|description)\s*[:：]\s*(.+)$/iu);
    if (!match) {
      return null;
    }

    const description = match[1]
      ?.trim()
      ?.replace(/["“”'‘’]/gu, '');
    return description || null;
  }

  private tryAssignGuidePlatformConfig(target: Record<string, any>, line: string) {
    const match = line.match(/^(系统名称|业务系统名称|目标系统名称|入口链接|入口地址|入口URL|入口Url|入口url|打开地址|OA地址|OA 地址|认证入口|登录入口|门户地址|门户首页|系统网址|系统地址|业务系统网址|业务系统地址|流程页面|页面链接|流程链接|目标页面|跳转页面|执行方式|目标系统|跳转链接模板|票据服务地址)\s*[:：]\s*(.+)$/u);
    if (!match) {
      return false;
    }

    const rawKey = match[1].replace(/\s+/g, '');
    const value = match[2]?.trim();
    if (!value) {
      return true;
    }

    if (['系统名称', '业务系统名称', '目标系统名称', '目标系统'].includes(rawKey)) {
      target.targetSystem = value;
      return true;
    }

    if (['入口链接', '入口地址', '入口URL', '入口Url', '入口url', '打开地址', 'OA地址', '认证入口', '登录入口', '门户地址', '门户首页'].includes(rawKey)) {
      target.entryUrl = value;
      return true;
    }

    if (['系统网址', '系统地址', '业务系统网址', '业务系统地址'].includes(rawKey)) {
      target.businessBaseUrl = value;
      target.targetBaseUrl = value;
      return true;
    }

    if (['流程页面', '页面链接', '流程链接', '目标页面', '跳转页面'].includes(rawKey)) {
      target.jumpUrlTemplate = value;
      return true;
    }

    if (rawKey === '执行方式') {
      target.executorMode = this.normalizeExecutorModeValue(value) || value;
      return true;
    }

    if (rawKey === '跳转链接模板') {
      target.jumpUrlTemplate = value;
      return true;
    }

    if (rawKey === '票据服务地址') {
      target.ticketBrokerUrl = value;
      return true;
    }

    return false;
  }

  private looksLikeGuideStepLine(line: string) {
    const normalized = this.stripGuideLeadWords(this.normalizeGuideStructuredLine(line));
    if (!normalized) {
      return false;
    }

    if (/https?:\/\/\S+/iu.test(normalized)) {
      return true;
    }

    if (/^(?:等待|停留)\s*\d+/u.test(normalized)) {
      return true;
    }

    if (/^(?:看到|出现|显示)\s+/u.test(normalized)) {
      return true;
    }

    if (this.parseGuideInstruction(normalized, ['输入', '填写', '填入', '录入'])) {
      return true;
    }

    if (this.parseGuideInstruction(normalized, ['选择', '选中', '勾选', '勾上', '打勾', '打钩'])) {
      return true;
    }

    if (this.parseGuideInstruction(normalized, ['上传', '附加', '添加附件'])) {
      return true;
    }

    if (this.parseGuideClickInstruction(normalized)) {
      return true;
    }

    return false;
  }

  private stripGuideLeadWords(value: string) {
    let normalized = value.trim();

    while (/^(先|然后|再|接着|接下来|随后|最后|之后)\s*/u.test(normalized)) {
      normalized = normalized.replace(/^(先|然后|再|接着|接下来|随后|最后|之后)\s*/u, '').trim();
    }

    return normalized;
  }

  private unwrapGuideConditionalInstruction(line: string): string | null {
    const normalized = String(line || '').trim();
    if (!normalized) {
      return null;
    }

    if (!/^(?:如|若|如果|假如|当)/u.test(normalized)) {
      return null;
    }

    const match = normalized.match(/^(?:如|若|如果|假如|当)\s*(.+?)(?:，|,|:|：)\s*(.+)$/u)
      || normalized.match(/^(?:如|若|如果|假如|当)\s*(.+?)(?:则|就|时|后)\s*(.+)$/u);
    if (!match) {
      return null;
    }

    const condition = String(match[1] || '').trim();
    const instruction = this.stripGuideLeadWords(
      String(match[2] || '')
        .trim()
        .replace(/^(?:则|就|请|时|后)\s*/u, ''),
    );
    if (!condition || !instruction) {
      return null;
    }

    return this.looksLikeGuideExecutableInstruction(instruction) ? instruction : '';
  }

  private looksLikeGuideExecutableInstruction(line: string) {
    if (/https?:\/\/\S+/iu.test(line)) {
      return true;
    }
    if (/^(?:等待|停留)\s*\d+/u.test(line)) {
      return true;
    }
    if (/^(?:看到|出现|显示)\s+/u.test(line)) {
      return true;
    }
    if (this.parseGuideInstruction(line, ['输入', '填写', '填入', '录入'])) {
      return true;
    }
    if (this.parseGuideInstruction(line, ['选择', '选中', '勾选', '勾上', '打勾', '打钩'])) {
      return true;
    }
    if (this.parseGuideInstruction(line, ['上传', '附加', '添加附件'])) {
      return true;
    }
    return Boolean(this.parseGuideClickInstruction(line));
  }

  private parseGuideInstruction(line: string, commands: string[]) {
    const command = commands.find((item) => line.startsWith(item));
    if (!command) {
      return null;
    }

    const rest = line.slice(command.length).trim();
    if (!rest) {
      return null;
    }

    const pipeSegments = rest.split('|').map((segment) => segment.trim()).filter(Boolean);
    const primarySegment = pipeSegments[0] || rest;
    const assignmentMatch = primarySegment.match(/^(.+?)(?:\s*(?:为|填为|输入为|写为|[:：=])\s*)(.+)$/u);
    const label = this.normalizeGuideLabel(assignmentMatch ? assignmentMatch[1] : primarySegment);
    const value = assignmentMatch?.[2]?.trim() || undefined;
    const metadataSegments = pipeSegments.slice(1);
    const description = this.extractGuideFieldDescription(metadataSegments);
    const example = this.extractGuideFieldExample(metadataSegments);
    const options = this.extractGuideFieldOptions(metadataSegments);
    const uploadRequirements = this.extractGuideFieldUploadRequirements(metadataSegments);
    const multiple = this.parseGuideMultipleFlag(metadataSegments, uploadRequirements);
    const required = this.parseGuideRequiredFlag(metadataSegments);
    const type = metadataSegments
      .map((segment) => this.normalizeGuideFieldTypeValue(segment))
      .find(Boolean)
      || this.resolveGuideImplicitFieldType({
        options,
        multiple,
        uploadRequirements,
      });
    const normalizedDescription = [description, uploadRequirements ? `上传要求：${uploadRequirements}` : undefined]
      .filter(Boolean)
      .join('；');

    if (!label) {
      return null;
    }

    return {
      label,
      value,
      ...(type ? { type } : {}),
      ...(required !== undefined ? { required } : {}),
      ...(normalizedDescription ? { description: normalizedDescription } : {}),
      ...(example ? { example } : {}),
      ...(multiple !== undefined ? { multiple } : {}),
      ...(options.length > 0 ? { options } : {}),
    };
  }

  private parseGuideClickInstruction(line: string) {
    const commands = ['点击', '单击', '打开', '进入', '提交', '确认'];
    const command = commands.find((item) => line.startsWith(item));
    if (!command) {
      return null;
    }

    const rest = line.slice(command.length).trim();
    const label = this.normalizeGuideLabel(rest || command);
    return label || command;
  }

  private normalizeGuideLabel(value?: string | null) {
    return String(value || '')
      .replace(/["“”'‘’]/gu, '')
      .replace(/^(?:请先|请)\s+/u, '')
      .replace(/(按钮|菜单|链接|页面|页签|输入框|字段)$/u, '')
      .trim();
  }

  private normalizeExecutorModeValue(value?: unknown): 'browser' | 'local' | 'http' | 'stub' | undefined {
    const normalized = String(value || '').trim().toLowerCase();
    if (normalized === 'browser' || normalized === 'local' || normalized === 'http' || normalized === 'stub') {
      return normalized;
    }
    return undefined;
  }

  private extractUrl(step: string) {
    const match = step.match(/https?:\/\/\S+/i);
    return match?.[0]?.trim();
  }

  private toRecord(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, any>;
  }
}
