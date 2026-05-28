import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { CreateConnectorDto, UpdateConnectorDto } from './dto';
import { AdapterRuntimeService } from '../adapter-runtime/adapter-runtime.service';

function summarizePublishedUiHints(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }

  const uiHints = value as Record<string, any>;
  const pageFlowDefinition = uiHints.pageFlowDefinition;
  const runtimeManifest = uiHints.runtimeManifest;
  const rpaDefinition = uiHints.rpaDefinition;
  const executionMode = uiHints.executionMode;
  const executionModes = uiHints.executionModes;
  const accessMode = uiHints.accessMode;

  return {
    ...(accessMode ? { accessMode } : {}),
    ...(executionMode ? { executionMode } : {}),
    ...(executionModes ? { executionModes } : {}),
    ...(uiHints.bootstrapMode ? { bootstrapMode: uiHints.bootstrapMode } : {}),
    ...(uiHints.pageFlowSourceType ? { pageFlowSourceType: uiHints.pageFlowSourceType } : {}),
    ...(uiHints.sourceType ? { sourceType: uiHints.sourceType } : {}),
    ...(runtimeManifest && typeof runtimeManifest === 'object' && !Array.isArray(runtimeManifest)
      ? { runtimeManifest: summarizeRuntimeManifest(runtimeManifest as Record<string, any>) }
      : {}),
    ...(pageFlowDefinition ? { pageFlowDefinition: summarizePageFlowDefinition(pageFlowDefinition) } : {}),
    ...(rpaDefinition ? { rpaDefinition: summarizePageFlowDefinition(rpaDefinition) } : {}),
  };
}

function summarizeRuntimeManifest(manifest: Record<string, any>) {
  const definition = manifest.definition;
  const capabilities = manifest.capabilities;
  return {
    ...(manifest.kind ? { kind: manifest.kind } : {}),
    ...(manifest.accessMode ? { accessMode: manifest.accessMode } : {}),
    ...(manifest.executionMode ? { executionMode: manifest.executionMode } : {}),
    ...(capabilities ? { capabilities } : {}),
    ...(Array.isArray(manifest.endpoints) ? { endpoints: manifest.endpoints } : {}),
    ...(definition ? { definition: summarizePageFlowDefinition(definition) } : {}),
  };
}

function summarizePageFlowDefinition(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }

  const definition = value as Record<string, any>;
  return {
    ...(definition.processCode ? { processCode: definition.processCode } : {}),
    ...(definition.processName ? { processName: definition.processName } : {}),
    ...(definition.type ? { type: definition.type } : {}),
    ...(definition.accessMode ? { accessMode: definition.accessMode } : {}),
    ...(definition.sourceType ? { sourceType: definition.sourceType } : {}),
    ...(definition.executionMode ? { executionMode: definition.executionMode } : {}),
    ...(definition.metadata && typeof definition.metadata === 'object' && !Array.isArray(definition.metadata)
      ? { metadata: summarizeDefinitionMetadata(definition.metadata as Record<string, any>) }
      : {}),
    ...(definition.runtime && typeof definition.runtime === 'object' && !Array.isArray(definition.runtime)
      ? { runtime: summarizeRuntimeConfig(definition.runtime as Record<string, any>) }
      : {}),
    ...(definition.platform && typeof definition.platform === 'object' && !Array.isArray(definition.platform)
      ? { platform: summarizePlatformConfig(definition.platform as Record<string, any>) }
      : {}),
    ...(definition.actions && typeof definition.actions === 'object' && !Array.isArray(definition.actions)
      ? { actions: summarizeActions(definition.actions as Record<string, any>) }
      : {}),
  };
}

function summarizeDefinitionMetadata(metadata: Record<string, any>) {
  return {
    ...(metadata.sourceType ? { sourceType: metadata.sourceType } : {}),
    ...(metadata.accessMode ? { accessMode: metadata.accessMode } : {}),
    ...(metadata.bootstrapMode ? { bootstrapMode: metadata.bootstrapMode } : {}),
  };
}

function summarizeRuntimeConfig(runtime: Record<string, any>) {
  return {
    ...(runtime.submitEndpoint ? { submitEndpoint: true } : {}),
    ...(runtime.statusEndpoint ? { statusEndpoint: true } : {}),
    ...(runtime.networkSubmit ? { networkSubmit: true } : {}),
    ...(runtime.networkStatus ? { networkStatus: true } : {}),
    ...(runtime.preflight ? { preflight: true } : {}),
    ...(runtime.method ? { method: runtime.method } : {}),
  };
}

function summarizePlatformConfig(platform: Record<string, any>) {
  return {
    ...(platform.executorMode ? { executorMode: platform.executorMode } : {}),
    ...(platform.entryUrl ? { entryUrl: platform.entryUrl } : {}),
    ...(platform.jumpUrlTemplate ? { jumpUrlTemplate: platform.jumpUrlTemplate } : {}),
    ...(platform.businessBaseUrl ? { businessBaseUrl: platform.businessBaseUrl } : {}),
    ...(platform.targetBaseUrl ? { targetBaseUrl: platform.targetBaseUrl } : {}),
  };
}

function summarizeActions(actions: Record<string, any>) {
  const submit = actions.submit;
  const query = actions.query;
  return {
    ...(submit ? { submit: { configured: true } } : {}),
    ...(query ? { query: { configured: true } } : {}),
  };
}

@Injectable()
export class ConnectorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adapterRuntimeService: AdapterRuntimeService,
  ) {}

  async create(dto: CreateConnectorDto, tenantId: string) {
    const { publicAuthConfig, secretRef } = this.splitAuthConfig(dto.authConfig);

    return this.prisma.$transaction(async (tx) => {
      const connector = await tx.connector.create({
        data: {
          tenantId,
          name: dto.name,
          identityScope: dto.identityScope,
          oaType: dto.oaType,
          oaVendor: dto.oaVendor,
          oaVersion: dto.oaVersion,
          baseUrl: dto.baseUrl,
          authType: dto.authType,
          authConfig: publicAuthConfig,
          healthCheckUrl: dto.healthCheckUrl,
          oclLevel: dto.oclLevel,
          falLevel: dto.falLevel,
          status: 'active',
        },
      });

      await tx.connectorCapability.create({
        data: {
          tenantId,
          connectorId: connector.id,
          ...this.inferCapabilities(dto),
        },
      });

      if (secretRef) {
        await tx.connectorSecretRef.create({
          data: {
            tenantId,
            connectorId: connector.id,
            ...secretRef,
          },
        });
      }

      return connector;
    });
  }

  async list(tenantId: string) {
    const connectors = await this.prisma.connector.findMany({
      where: {
        tenantId,
        bootstrapJobs: {
          some: {},
        },
      },
      include: {
        capability: true,
        _count: {
          select: {
            processTemplates: {
              where: { status: 'published' },
            },
          },
        },
        processTemplates: {
          where: { status: 'published' },
          select: {
            id: true,
            processCode: true,
            processName: true,
            processCategory: true,
            version: true,
            status: true,
            falLevel: true,
            uiHints: true,
            updatedAt: true,
          },
          orderBy: [
            { updatedAt: 'desc' },
            { version: 'desc' },
          ],
          take: 3,
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return connectors.map((connector) => {
      const { _count, ...rest } = connector;
      return {
        ...rest,
        processTemplateCount: _count.processTemplates,
        processTemplates: connector.processTemplates.map((template) => ({
          ...template,
          uiHints: summarizePublishedUiHints(template.uiHints),
        })),
      };
    });
  }

  async get(id: string, tenantId: string) {
    const connector = await this.prisma.connector.findFirst({
      where: {
        id,
        tenantId,
        bootstrapJobs: {
          some: {},
        },
      },
      include: {
        capability: true,
        secretRef: true,
        processTemplates: {
          where: { status: 'published' },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!connector) {
      throw new NotFoundException('Connector not found');
    }

    return connector;
  }

  async update(id: string, tenantId: string, dto: UpdateConnectorDto) {
    const existing = await this.prisma.connector.findFirst({
      where: { id, tenantId },
      include: {
        capability: true,
      },
    });

    if (!existing) {
      throw new NotFoundException('Connector not found');
    }

    const { publicAuthConfig, secretRef } = this.splitAuthConfig(dto.authConfig);

    return this.prisma.$transaction(async (tx) => {
      const connector = await tx.connector.update({
        where: { id },
        data: {
          name: dto.name,
          identityScope: dto.identityScope,
          oaType: dto.oaType,
          oaVendor: dto.oaVendor,
          oaVersion: dto.oaVersion,
          baseUrl: dto.baseUrl,
          authType: dto.authType,
          authConfig: dto.authConfig ? publicAuthConfig : undefined,
          healthCheckUrl: dto.healthCheckUrl,
          oclLevel: dto.oclLevel,
          falLevel: dto.falLevel,
          status: dto.status,
        },
      });

      if (dto.authConfig) {
        if (secretRef) {
          await tx.connectorSecretRef.upsert({
            where: { connectorId: id },
            create: {
              tenantId: existing.tenantId,
              connectorId: id,
              ...secretRef,
            },
            update: secretRef,
          });
        } else {
          await tx.connectorSecretRef.deleteMany({
            where: { connectorId: id },
          });
        }
      }

      if (dto.oaType ?? dto.authType ?? dto.oclLevel ?? dto.falLevel) {
        await tx.connectorCapability.upsert({
          where: { connectorId: id },
          create: {
            tenantId: existing.tenantId,
            connectorId: id,
            ...this.inferCapabilities({
              name: connector.name,
              oaType: dto.oaType ?? connector.oaType,
              oaVendor: dto.oaVendor ?? connector.oaVendor ?? undefined,
              oaVersion: dto.oaVersion ?? connector.oaVersion ?? undefined,
              baseUrl: dto.baseUrl ?? connector.baseUrl,
              authType: dto.authType ?? connector.authType,
              authConfig: dto.authConfig ?? (connector.authConfig as Record<string, any>),
              healthCheckUrl: dto.healthCheckUrl ?? connector.healthCheckUrl ?? undefined,
              oclLevel: dto.oclLevel ?? connector.oclLevel,
              falLevel: dto.falLevel ?? connector.falLevel ?? undefined,
            }, existing.capability?.metadata as Record<string, any> | undefined),
          },
          update: this.inferCapabilities({
            name: connector.name,
            oaType: dto.oaType ?? connector.oaType,
            oaVendor: dto.oaVendor ?? connector.oaVendor ?? undefined,
            oaVersion: dto.oaVersion ?? connector.oaVersion ?? undefined,
            baseUrl: dto.baseUrl ?? connector.baseUrl,
            authType: dto.authType ?? connector.authType,
            authConfig: dto.authConfig ?? (connector.authConfig as Record<string, any>),
            healthCheckUrl: dto.healthCheckUrl ?? connector.healthCheckUrl ?? undefined,
            oclLevel: dto.oclLevel ?? connector.oclLevel,
            falLevel: dto.falLevel ?? connector.falLevel ?? undefined,
          }, existing.capability?.metadata as Record<string, any> | undefined),
        });
      }

      return connector;
    });
  }

  async delete(id: string, tenantId: string) {
    const connector = await this.prisma.connector.findFirst({
      where: { id, tenantId },
    });

    if (!connector) {
      throw new NotFoundException('Connector not found');
    }

    // 所有关联表均已配置 onDelete: Cascade，数据库自动级联删除：
    // Connector → ProcessTemplate → Submission → SubmissionStatus/SubmissionEvent
    //                             → ProcessDraft
    //           → MCPTool, RemoteProcess, SyncLog, SyncCursor, SyncJob,
    //             WebhookInbox, ReferenceDataset → ReferenceItem,
    //             ConnectorCapability, ConnectorSecretRef
    return this.prisma.connector.delete({ where: { id } });
  }

  async healthCheck(id: string, tenantId: string) {
    const connector = await this.get(id, tenantId);

    const adapter = await this.adapterRuntimeService.createAdapterForConnector(id, []);
    const result = await adapter.healthCheck();

    // Update last health check time
    await this.prisma.connector.update({
      where: { id },
      data: {
        lastHealthCheck: new Date(),
        status: result.healthy ? 'active' : 'inactive',
      },
    });

    return result;
  }

  private inferCapabilities(
    dto: CreateConnectorDto | UpdateConnectorDto,
    existingMetadata?: Record<string, any>,
  ) {
    const oclLevel = dto.oclLevel || 'OCL0';
    const supportsRead = ['OCL2', 'OCL3', 'OCL4', 'OCL5'].includes(oclLevel);
    const supportsWrite = ['OCL3', 'OCL4', 'OCL5'].includes(oclLevel);
    const supportsAdvanced = ['OCL4', 'OCL5'].includes(oclLevel);

    return {
      supportsDiscovery: true,
      supportsSchemaSync: supportsRead,
      supportsReferenceSync: supportsRead,
      supportsStatusPull: supportsRead,
      supportsWebhook: supportsAdvanced,
      supportsCancel: supportsWrite,
      supportsUrge: supportsWrite,
      supportsDelegate: supportsAdvanced,
      supportsSupplement: supportsAdvanced,
      supportsRealtimePerm: dto.oaType === 'hybrid' || supportsAdvanced,
      supportsIdempotency: supportsAdvanced,
      syncModes: supportsAdvanced ? ['full', 'incremental'] : ['full'],
      metadata: {
        ...(existingMetadata || {}),
        inferredFrom: existingMetadata ? 'connector_update' : 'connector_create',
        oclLevel,
        syncPolicy: existingMetadata?.syncPolicy || this.buildDefaultSyncPolicy({
          supportsSchemaSync: supportsRead,
          supportsReferenceSync: supportsRead,
          supportsStatusPull: supportsRead,
        }),
      },
    };
  }

  private buildDefaultSyncPolicy(input: {
    supportsSchemaSync: boolean;
    supportsReferenceSync: boolean;
    supportsStatusPull: boolean;
  }) {
    return {
      enabled: true,
      domains: {
        schema: {
          enabled: input.supportsSchemaSync,
          intervalMinutes: 360,
        },
        reference: {
          enabled: input.supportsReferenceSync,
          intervalMinutes: 120,
        },
        status: {
          enabled: input.supportsStatusPull,
          intervalMinutes: 10,
        },
      },
    };
  }

  private splitAuthConfig(authConfig?: Record<string, any>) {
    if (!authConfig) {
      return {
        publicAuthConfig: {},
        secretRef: null as null | {
          secretProvider: string;
          secretPath: string;
          secretVersion?: string;
        },
      };
    }

    const {
      secretProvider,
      secretPath,
      secretVersion,
      ...publicAuthConfig
    } = authConfig;

    if (secretProvider && secretPath) {
      return {
        publicAuthConfig,
        secretRef: {
          secretProvider,
          secretPath,
          secretVersion,
        },
      };
    }

    return {
      publicAuthConfig: authConfig,
      secretRef: null,
    };
  }
}
