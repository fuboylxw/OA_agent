import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import {
  buildProcessToolName,
  buildProcessToolRuntimeBundle,
  buildProcessToolSchema,
  buildRuntimeFieldContractsFromPreflight,
  extractPreflightValuesFromExecutionPayload,
  resolveProcessRuntimeManifest,
  type ProcessToolRuntimeBundle,
  type ProcessToolSchemaField,
} from '@uniflow/shared-types';
import { PrismaService } from '../common/prisma.service';

type PublishedTemplateLike = {
  id: string;
  tenantId: string;
  connectorId: string;
  processCode: string;
  processName: string;
  description?: string | null;
  version: number;
  falLevel?: string | null;
  schema?: unknown;
  uiHints?: unknown;
};

type RegistrySyncOptions = {
  sourceType?: string | null;
  accessMode?: string | null;
  sampleInput?: Record<string, any> | null;
  metadata?: Record<string, any> | null;
  transaction?: Prisma.TransactionClient | PrismaService;
};

type ProcessToolProjection = {
  schemaFields: ProcessToolSchemaField[];
  sampleInput?: Record<string, any> | null;
  source: 'runtime_execution';
  derivedAt: string;
  callableFieldKeys: string[];
  excludedFieldKeys: string[];
};

@Injectable()
export class ProcessToolRegistryService {
  private readonly logger = new Logger(ProcessToolRegistryService.name);

  constructor(private readonly prisma: PrismaService) {}

  async registerPublishedTemplate(
    template: PublishedTemplateLike,
    options: RegistrySyncOptions = {},
  ) {
    const tx = options.transaction || this.prisma;
    const uiHints = this.asRecord(template.uiHints);
    const runtimeManifest = resolveProcessRuntimeManifest(uiHints).manifest;
    const validationResult = this.asNullableRecord(uiHints.validationResult);
    const runtimeValidation = this.asNullableRecord(uiHints.runtimeValidation);
    const baseSchemaFields = this.extractSchemaFields(template.schema);
    const baseSampleInput = options.sampleInput || this.resolveSampleInput(uiHints);
    const projected = this.resolveStoredProjection(uiHints, baseSchemaFields, baseSampleInput);
    const schemaFields = projected?.schemaFields || baseSchemaFields;
    const sampleInput = projected?.sampleInput ?? baseSampleInput;
    const runtimeBundle = buildProcessToolRuntimeBundle({
      tenantId: template.tenantId,
      connectorId: template.connectorId,
      templateId: template.id,
      templateVersion: template.version,
      processCode: template.processCode,
      processName: template.processName,
      description: template.description || null,
      accessMode: options.accessMode || this.resolveAccessMode(uiHints),
      falLevel: template.falLevel || null,
      schemaFields,
      runtimeManifest,
      validationResult,
      runtimeValidation,
      sampleInput,
      metadata: {
        sourceType: options.sourceType || this.resolveSourceType(uiHints),
        ...this.asNullableRecord(options.metadata),
      },
    });

    const runtimeHash = createHash('sha256')
      .update(JSON.stringify(runtimeBundle))
      .digest('hex');
    const toolName = buildProcessToolName(template.processCode);
    const displayName = template.processName || template.processCode;
    const description = template.description || `${displayName} 流程工具`;

    const existingRegistry = await tx.toolRegistry.findFirst({
      where: {
        connectorId: template.connectorId,
        toolName,
      },
      select: {
        id: true,
        latestVersionNo: true,
      },
    });

    const registry = existingRegistry
      ? await tx.toolRegistry.update({
        where: { id: existingRegistry.id },
        data: {
          processTemplateId: template.id,
          processCode: template.processCode,
          displayName,
          description,
          schema: buildProcessToolSchema(schemaFields) as Prisma.InputJsonValue,
          status: 'active',
          sourceType: options.sourceType || this.resolveSourceType(uiHints),
          metadata: runtimeBundle.metadata as Prisma.InputJsonValue,
        },
      })
      : await tx.toolRegistry.create({
        data: {
          tenantId: template.tenantId,
          connectorId: template.connectorId,
          processTemplateId: template.id,
          processCode: template.processCode,
          toolKind: 'process',
          toolName,
          displayName,
          description,
          schema: buildProcessToolSchema(schemaFields) as Prisma.InputJsonValue,
          status: 'active',
          sourceType: options.sourceType || this.resolveSourceType(uiHints),
          metadata: runtimeBundle.metadata as Prisma.InputJsonValue,
        },
      });

    const version = await tx.toolVersion.create({
      data: {
        tenantId: template.tenantId,
        connectorId: template.connectorId,
        registryId: registry.id,
        processTemplateId: template.id,
        versionNo: (existingRegistry?.latestVersionNo || 0) + 1,
        status: 'active',
        runtimeBundle: runtimeBundle as unknown as Prisma.InputJsonValue,
        runtimeHash,
        validationState: validationResult as Prisma.InputJsonValue | undefined,
        metadata: runtimeBundle.metadata as Prisma.InputJsonValue | undefined,
        publishedAt: new Date(),
      },
    });

    await tx.toolRegistry.update({
      where: { id: registry.id },
      data: {
        activeVersionId: version.id,
        latestVersionNo: version.versionNo,
      },
    });

    if (validationResult) {
      await tx.verificationLedger.create({
        data: {
          tenantId: template.tenantId,
          connectorId: template.connectorId,
          registryId: registry.id,
          versionId: version.id,
          processTemplateId: template.id,
          verificationType: String(validationResult.checkedMode || 'publish_sync'),
          status: String(validationResult.status || 'pending'),
          summary: String(validationResult.reason || '流程发布后等待校验'),
          details: validationResult as Prisma.InputJsonValue,
          checkedAt: this.toDate(validationResult.checkedAt),
        },
      });
    }

    return {
      registryId: registry.id,
      versionId: version.id,
      toolName,
      runtimeBundle,
    };
  }

  async learnCallableProjectionFromExecution(input: {
    templateId: string;
    execution: {
      submitResult?: unknown;
      packet?: unknown;
      queryResult?: unknown;
    };
  }) {
    const template = await this.prisma.processTemplate.findUnique({
      where: { id: input.templateId },
      select: {
        id: true,
        tenantId: true,
        connectorId: true,
        processCode: true,
        processName: true,
        description: true,
        version: true,
        falLevel: true,
        schema: true,
        uiHints: true,
      },
    });
    if (!template) {
      return {
        updated: false,
        reason: 'template_not_found' as const,
      };
    }

    const uiHints = this.asRecord(template.uiHints);
    const baseSchemaFields = this.extractSchemaFields(template.schema);
    const baseSampleInput = this.resolveSampleInput(uiHints);
    const projection = this.buildProjectionFromExecution({
      uiHints,
      baseSchemaFields,
      baseSampleInput,
      execution: input.execution,
    });
    if (!projection) {
      return {
        updated: false,
        reason: 'no_runtime_projection' as const,
      };
    }

    const currentProjection = this.resolveStoredProjection(uiHints, baseSchemaFields, baseSampleInput);
    if (
      currentProjection
      && this.projectionEquals(currentProjection.schemaFields, projection.schemaFields)
      && this.sampleInputEquals(currentProjection.sampleInput || null, projection.sampleInput || null)
    ) {
      return {
        updated: false,
        reason: 'projection_unchanged' as const,
        fieldCount: projection.schemaFields.length,
      };
    }

    const nextUiHints = {
      ...uiHints,
      processToolProjection: projection,
    };

    const runtimeManifest = resolveProcessRuntimeManifest(nextUiHints).manifest;
    const validationResult = this.asNullableRecord(uiHints.validationResult);
    const runtimeValidation = this.asNullableRecord(uiHints.runtimeValidation);
    const toolName = buildProcessToolName(template.processCode);
    const registry = await this.prisma.toolRegistry.findFirst({
      where: {
        connectorId: template.connectorId,
        toolName,
      },
      include: {
        activeVersion: true,
      },
    });

    const activeRuntimeBundle = this.asNullableRecord(registry?.activeVersion?.runtimeBundle);
    const nextRuntimeBundle = buildProcessToolRuntimeBundle({
      tenantId: template.tenantId,
      connectorId: template.connectorId,
      templateId: template.id,
      templateVersion: template.version,
      processCode: template.processCode,
      processName: template.processName,
      description: template.description || null,
      accessMode: this.normalizeString(activeRuntimeBundle?.accessMode) || this.resolveAccessMode(nextUiHints),
      falLevel: template.falLevel || null,
      schemaFields: projection.schemaFields,
      runtimeManifest,
      validationResult: this.asNullableRecord(registry?.activeVersion?.validationState) || validationResult,
      runtimeValidation: this.asNullableRecord(activeRuntimeBundle?.runtimeValidation) || runtimeValidation,
      sampleInput: projection.sampleInput || null,
      metadata: {
        ...this.asNullableRecord(activeRuntimeBundle?.metadata),
      },
    });

    const updates: Prisma.PrismaPromise<any>[] = [
      this.prisma.processTemplate.update({
        where: { id: template.id },
        data: {
          uiHints: nextUiHints as unknown as Prisma.InputJsonValue,
        },
      }),
    ];

    if (registry?.id) {
      updates.push(
        this.prisma.toolRegistry.update({
          where: { id: registry.id },
          data: {
            schema: buildProcessToolSchema(projection.schemaFields) as Prisma.InputJsonValue,
          },
        }),
      );
    }

    if (registry?.activeVersionId) {
      updates.push(
        this.prisma.toolVersion.update({
          where: { id: registry.activeVersionId },
          data: {
            runtimeBundle: nextRuntimeBundle as unknown as Prisma.InputJsonValue,
            runtimeHash: createHash('sha256')
              .update(JSON.stringify(nextRuntimeBundle))
              .digest('hex'),
          },
        }),
      );
    }

    await this.prisma.$transaction(updates);

    return {
      updated: true,
      reason: 'projection_learned' as const,
      fieldCount: projection.schemaFields.length,
      excludedFieldKeys: projection.excludedFieldKeys,
    };
  }

  async syncTemplateValidation(
    template: Pick<PublishedTemplateLike, 'id' | 'tenantId' | 'connectorId' | 'processCode' | 'uiHints'>,
    validationResult: Record<string, any> | null | undefined,
  ) {
    const normalized = this.asNullableRecord(validationResult);
    if (!normalized) {
      return null;
    }
    const runtimeValidation = this.asNullableRecord((template.uiHints as Record<string, any> | null | undefined)?.runtimeValidation);

    const toolName = buildProcessToolName(template.processCode);
    const registry = await this.prisma.toolRegistry.findFirst({
      where: {
        connectorId: template.connectorId,
        toolName,
      },
      select: {
        id: true,
        activeVersionId: true,
      },
    });

    if (!registry?.id) {
      return null;
    }

    if (registry.activeVersionId) {
      const existingVersion = await this.prisma.toolVersion.findUnique({
        where: { id: registry.activeVersionId },
        select: { runtimeBundle: true },
      });
      await this.prisma.toolVersion.update({
        where: { id: registry.activeVersionId },
        data: {
          validationState: normalized as Prisma.InputJsonValue,
          ...(runtimeValidation || this.asNullableRecord(existingVersion?.runtimeBundle)?.runtimeValidation
            ? {
                runtimeBundle: {
                  ...(this.asNullableRecord(existingVersion?.runtimeBundle) || {}),
                  runtimeValidation: runtimeValidation || this.asNullableRecord(existingVersion?.runtimeBundle)?.runtimeValidation || null,
                } as Prisma.InputJsonValue,
              }
            : {}),
        },
      }).catch((error) => {
        this.logger.warn(`Failed to sync tool version validation for ${toolName}: ${error.message}`);
      });
    }

    return this.prisma.verificationLedger.create({
      data: {
        tenantId: template.tenantId,
        connectorId: template.connectorId,
        registryId: registry.id,
        versionId: registry.activeVersionId || null,
        processTemplateId: template.id,
        verificationType: String(normalized.checkedMode || 'validation_update'),
        status: String(normalized.status || 'pending'),
        summary: String(normalized.reason || '流程校验状态已更新'),
        details: normalized as Prisma.InputJsonValue,
        checkedAt: this.toDate(normalized.checkedAt),
      },
    });
  }

  async recordInvocation(input: {
    tenantId: string;
    connectorId: string;
    processCode: string;
    processTemplateId?: string | null;
    invocationSource: string;
    status: string;
    inputPayload?: Record<string, any> | null;
    outputPayload?: Record<string, any> | null;
    errorMessage?: string | null;
    traceId?: string | null;
  }) {
    const toolName = buildProcessToolName(input.processCode);
    const registry = await this.prisma.toolRegistry.findFirst({
      where: {
        connectorId: input.connectorId,
        toolName,
      },
      select: {
        id: true,
        activeVersionId: true,
      },
    });

    if (!registry?.id) {
      return null;
    }

    return this.prisma.invocationJournal.create({
      data: {
        tenantId: input.tenantId,
        connectorId: input.connectorId,
        registryId: registry.id,
        versionId: registry.activeVersionId || null,
        processTemplateId: input.processTemplateId || null,
        invocationSource: input.invocationSource,
        status: input.status,
        inputPayload: input.inputPayload as Prisma.InputJsonValue | undefined,
        outputPayload: input.outputPayload as Prisma.InputJsonValue | undefined,
        errorMessage: input.errorMessage || null,
        traceId: input.traceId || null,
        completedAt: new Date(),
      },
    });
  }

  private extractSchemaFields(schema: unknown): ProcessToolSchemaField[] {
    const root = this.asRecord(schema);
    const fields = Array.isArray(root.fields) ? root.fields : [];
    return fields
      .map((field) => {
        const record = this.asRecord(field);
        const key = String(record.key || '').trim();
        if (!key) {
          return null;
        }

        return {
          key,
          label: String(record.label || key).trim(),
          type: String(record.type || 'string').trim(),
          required: record.required !== false,
          ...(record.multiple === true ? { multiple: true } : {}),
        } satisfies ProcessToolSchemaField;
      })
      .filter(Boolean) as ProcessToolSchemaField[];
  }

  private buildProjectionFromExecution(input: {
    uiHints: Record<string, any>;
    baseSchemaFields: ProcessToolSchemaField[];
    baseSampleInput: Record<string, any> | null;
    execution: {
      submitResult?: unknown;
      packet?: unknown;
      queryResult?: unknown;
    };
  }): ProcessToolProjection | null {
    const extractedValues = extractPreflightValuesFromExecutionPayload(input.execution.submitResult)
      || extractPreflightValuesFromExecutionPayload(input.execution.packet)
      || extractPreflightValuesFromExecutionPayload(input.execution.queryResult);
    if (!extractedValues) {
      return null;
    }

    const fieldByKey = new Map<string, ProcessToolSchemaField>();
    const fieldKeyByLabel = new Map<string, string>();
    for (const field of input.baseSchemaFields) {
      const normalizedKey = this.normalizeString(field.key);
      const normalizedLabel = this.normalizeString(field.label);
      if (normalizedKey) {
        fieldByKey.set(normalizedKey, field);
      }
      if (normalizedLabel && normalizedKey) {
        fieldKeyByLabel.set(normalizedLabel, normalizedKey);
      }
    }

    const callableFieldKeys = new Set<string>();
    const runtimeFieldContracts = buildRuntimeFieldContractsFromPreflight(extractedValues);
    for (const contract of runtimeFieldContracts) {
      const directKey = this.normalizeString(contract.fieldKey);
      const labelKey = this.normalizeString(contract.label);
      if (directKey && fieldByKey.has(directKey)) {
        callableFieldKeys.add(directKey);
        continue;
      }
      if (directKey && fieldKeyByLabel.has(directKey)) {
        callableFieldKeys.add(String(fieldKeyByLabel.get(directKey)));
        continue;
      }
      if (labelKey && fieldKeyByLabel.has(labelKey)) {
        callableFieldKeys.add(String(fieldKeyByLabel.get(labelKey)));
      }
    }

    const existingProjection = this.resolveStoredProjection(
      input.uiHints,
      input.baseSchemaFields,
      input.baseSampleInput,
    );
    for (const field of existingProjection?.schemaFields || []) {
      const normalizedKey = this.normalizeString(field.key);
      if (normalizedKey) {
        callableFieldKeys.add(normalizedKey);
      }
    }

    if (callableFieldKeys.size === 0) {
      return null;
    }

    const schemaFields = input.baseSchemaFields.filter((field) =>
      callableFieldKeys.has(this.normalizeString(field.key)),
    );
    if (schemaFields.length === 0) {
      return null;
    }

    const mergedSampleInput = this.mergeProjectionSampleInput(
      schemaFields,
      existingProjection?.sampleInput || null,
      input.baseSampleInput,
    );

    return {
      schemaFields,
      sampleInput: mergedSampleInput,
      source: 'runtime_execution',
      derivedAt: new Date().toISOString(),
      callableFieldKeys: schemaFields
        .map((field) => this.normalizeString(field.key))
        .filter((fieldKey): fieldKey is string => Boolean(fieldKey)),
      excludedFieldKeys: input.baseSchemaFields
        .map((field) => this.normalizeString(field.key))
        .filter((fieldKey): fieldKey is string => Boolean(fieldKey) && !callableFieldKeys.has(fieldKey)),
    };
  }

  private resolveStoredProjection(
    uiHints: Record<string, any>,
    baseSchemaFields: ProcessToolSchemaField[],
    baseSampleInput: Record<string, any> | null,
  ) {
    const projection = this.asNullableRecord(uiHints.processToolProjection);
    if (!projection) {
      return null;
    }

    const projectedFields = Array.isArray(projection.schemaFields)
      ? projection.schemaFields
        .map((field) => {
          const record = this.asRecord(field);
          const key = this.normalizeString(record.key);
          if (!key) {
            return null;
          }
          const baseField = baseSchemaFields.find((candidate) => this.normalizeString(candidate.key) === key);
          return {
            key,
            label: this.normalizeString(record.label) || baseField?.label || key,
            type: this.normalizeString(record.type) || baseField?.type || 'string',
            required: record.required !== false && (baseField?.required !== false),
            ...(record.multiple === true || baseField?.multiple === true ? { multiple: true } : {}),
          } satisfies ProcessToolSchemaField;
        })
        .filter(Boolean) as ProcessToolSchemaField[]
      : [];

    if (projectedFields.length === 0) {
      return null;
    }

    return {
      schemaFields: projectedFields,
      sampleInput: this.mergeProjectionSampleInput(
        projectedFields,
        this.asNullableRecord(projection.sampleInput),
        baseSampleInput,
      ),
    };
  }

  private mergeProjectionSampleInput(
    schemaFields: ProcessToolSchemaField[],
    preferred: Record<string, any> | null,
    fallback: Record<string, any> | null,
  ) {
    const projected: Record<string, any> = {};
    for (const field of schemaFields) {
      const key = this.normalizeString(field.key);
      if (!key) {
        continue;
      }
      if (preferred && preferred[key] !== undefined) {
        projected[key] = preferred[key];
        continue;
      }
      if (fallback && fallback[key] !== undefined) {
        projected[key] = fallback[key];
      }
    }
    return Object.keys(projected).length > 0 ? projected : null;
  }

  private projectionEquals(left: ProcessToolSchemaField[], right: ProcessToolSchemaField[]) {
    return JSON.stringify(left || []) === JSON.stringify(right || []);
  }

  private sampleInputEquals(left: Record<string, any> | null, right: Record<string, any> | null) {
    return JSON.stringify(left || null) === JSON.stringify(right || null);
  }

  private resolveSampleInput(uiHints: Record<string, any>) {
    return this.asNullableRecord(uiHints?.authoring?.sampleInput)
      || this.asNullableRecord(uiHints?.sampleInput)
      || this.asNullableRecord(uiHints?.pageFlowDefinition?.metadata?.textTemplate?.sampleData)
      || null;
  }

  private resolveSourceType(uiHints: Record<string, any>) {
    return String(
      uiHints?.source
      || uiHints?.pageFlowSourceType
      || uiHints?.pageFlowDefinition?.sourceType
      || uiHints?.pageFlowDefinition?.metadata?.sourceType
      || 'manual',
    ).trim();
  }

  private resolveAccessMode(uiHints: Record<string, any>) {
    return String(
      uiHints?.authoring?.accessMode
      || uiHints?.pageFlowDefinition?.accessMode
      || uiHints?.pageFlowDefinition?.metadata?.accessMode
      || '',
    ).trim() || null;
  }

  private normalizeString(value: unknown) {
    const normalized = String(value || '').trim();
    return normalized || null;
  }

  private asRecord(value: unknown): Record<string, any> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, any>;
  }

  private asNullableRecord(value: unknown): Record<string, any> | null {
    const record = this.asRecord(value);
    return Object.keys(record).length > 0 ? record : null;
  }

  private toDate(value: unknown) {
    if (typeof value !== 'string' || !value.trim()) {
      return null;
    }
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
}
