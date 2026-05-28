import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  AdapterFactory,
  AdapterRegistry,
  MockOAAdapter,
  hasLifecycle,
  type OAAdapter,
  type AdapterDescriptor,
  type AdapterCapabilities,
} from '@uniflow/oa-adapters';
import { resolveProcessRuntimeManifest } from '@uniflow/shared-types';
import { PrismaService } from '../common/prisma.service';
import { DelegatedCredentialService } from '../delegated-credential/delegated-credential.service';
import { AuthBindingService } from '../auth-binding/auth-binding.service';
import { GenericHttpAdapter, type EndpointDef } from './generic-http-adapter';
import { PrismaEndpointLoader } from './prisma-endpoint-loader';
import { PrismaPageFlowLoader, type LoadedPageFlow } from './prisma-page-flow-loader';
import { PlatformTicketBroker } from './platform-ticket-broker';
import { PageFlowAdapter } from './page-flow-adapter';
import { CapabilityRoutedAdapter } from './capability-routed-adapter';
import { LocalPageFlowExecutor } from './local-page-flow-executor';
import { BrowserPageFlowExecutor } from './browser-page-flow-executor';
import { OaBackendLoginService } from './oa-backend-login.service';

const SENSITIVE_AUTH_KEYS = new Set([
  'password',
  'token',
  'appSecret',
  'accessToken',
  'refreshToken',
  'secret',
  'serviceToken',
  'ticketHeaderValue',
]);

export interface ExecutionAuthScope {
  tenantId?: string;
  userId?: string;
}

@Injectable()
export class AdapterRuntimeService {
  private readonly logger = new Logger(AdapterRuntimeService.name);
  private readonly endpointLoader: PrismaEndpointLoader;
  private readonly pageFlowLoader: PrismaPageFlowLoader;
  private readonly platformTicketBroker: PlatformTicketBroker;
  private readonly localPageFlowExecutor: LocalPageFlowExecutor;
  private readonly browserPageFlowExecutor: BrowserPageFlowExecutor;

  constructor(
    private readonly prisma: PrismaService,
    private readonly delegatedCredentialService: DelegatedCredentialService,
    private readonly authBindingService: AuthBindingService,
    private readonly oaBackendLoginService: OaBackendLoginService,
  ) {
    this.endpointLoader = new PrismaEndpointLoader(prisma);
    this.pageFlowLoader = new PrismaPageFlowLoader(prisma);
    this.platformTicketBroker = new PlatformTicketBroker();
    this.localPageFlowExecutor = new LocalPageFlowExecutor();
    this.browserPageFlowExecutor = new BrowserPageFlowExecutor();
  }

  getRegistry(): AdapterRegistry {
    return AdapterFactory.getRegistry();
  }

  registerAdapter(descriptor: AdapterDescriptor): void {
    this.logger.log(`Registering adapter: ${descriptor.id} (${descriptor.name})`);
    this.getRegistry().register(descriptor);
  }

  listRegisteredAdapters(): Array<{ id: string; name: string; vendor: string; capabilities: AdapterCapabilities }> {
    return this.getRegistry().listAll().map((descriptor) => ({
      id: descriptor.id,
      name: descriptor.name,
      vendor: descriptor.vendor,
      capabilities: descriptor.capabilities,
    }));
  }

  async createAdapterForConnector(
    connectorId: string,
    flows?: Array<{ flowCode: string; flowName: string }>,
    authScope?: ExecutionAuthScope,
  ): Promise<OAAdapter> {
    const connector = await this.getConnectorWithSecrets(connectorId);
    const authConfig = await this.resolveAuthConfigForExecution(connector, authScope);
    const loadedPageFlows = await this.pageFlowLoader.loadFlows(connectorId);
    const requestedFlowCodes = new Set((flows || []).map((flow) => flow.flowCode));
    const pageFlows = requestedFlowCodes.size > 0
      ? loadedPageFlows.filter((flow) => requestedFlowCodes.has(flow.processCode))
      : loadedPageFlows;

    const config = {
      oaVendor: connector.oaVendor || undefined,
      oaType: connector.oaType as 'openapi' | 'form-page' | 'hybrid',
      baseUrl: connector.baseUrl,
      authType: connector.authType,
      authConfig,
      flows,
    };

    let apiAdapter: OAAdapter | null = null;
    const registry = this.getRegistry();
    const descriptor = registry.resolve(config);

    if (descriptor && descriptor.id !== 'mock') {
      this.logger.log(`Resolved specific adapter "${descriptor.id}" for connector ${connectorId}`);
      apiAdapter = descriptor.create(config);
      if (hasLifecycle(apiAdapter) && apiAdapter.init) {
        await apiAdapter.init();
      }
    }

    const templateBackedEndpoints = !apiAdapter
      ? await this.loadTemplateBackedApiEndpoints(connectorId, flows)
      : [];

    if (!apiAdapter && templateBackedEndpoints.length > 0) {
      this.logger.log(
        `Using GenericHttpAdapter for connector ${connectorId} (${templateBackedEndpoints.length} template-backed API endpoints)`,
      );
      apiAdapter = new GenericHttpAdapter(
        {
          connectorId,
          baseUrl: connector.baseUrl,
          authType: connector.authType,
          authConfig,
          flows,
          oaVendor: connector.oaVendor || undefined,
          oaVersion: connector.oaVersion || undefined,
          oaType: connector.oaType as 'openapi' | 'form-page' | 'hybrid',
          healthCheckUrl: connector.healthCheckUrl || undefined,
        },
        {
          loadEndpoints: async () => templateBackedEndpoints,
        },
      );
      if (hasLifecycle(apiAdapter) && apiAdapter.init) {
        await apiAdapter.init();
      }
    }

    const toolCount = await this.prisma.mCPTool.count({
      where: { connectorId, enabled: true },
    });

    if (!apiAdapter && toolCount > 0) {
      this.logger.log(
        `Using GenericHttpAdapter for connector ${connectorId} (${toolCount} MCPTool endpoints)`,
      );
      apiAdapter = new GenericHttpAdapter(
        {
          connectorId,
          baseUrl: connector.baseUrl,
          authType: connector.authType,
          authConfig,
          flows,
          oaVendor: connector.oaVendor || undefined,
          oaVersion: connector.oaVersion || undefined,
          oaType: connector.oaType as 'openapi' | 'form-page' | 'hybrid',
          healthCheckUrl: connector.healthCheckUrl || undefined,
        },
        this.endpointLoader,
      );
      if (hasLifecycle(apiAdapter) && apiAdapter.init) {
        await apiAdapter.init();
      }
    }

    let pageFlowAdapter: OAAdapter | null = null;
    if (pageFlows.length > 0) {
      this.logger.log(`Using PageFlowAdapter for connector ${connectorId} (${pageFlows.length} page flows)`);
      pageFlowAdapter = new PageFlowAdapter(
        {
          connectorId,
          baseUrl: connector.baseUrl,
          authType: connector.authType,
          authConfig,
          authScope,
          oaVendor: connector.oaVendor || undefined,
          oaVersion: connector.oaVersion || undefined,
          oaType: connector.oaType as 'openapi' | 'form-page' | 'hybrid',
        },
        pageFlows,
        this.platformTicketBroker,
        this.localPageFlowExecutor,
        this.browserPageFlowExecutor,
        this.oaBackendLoginService,
      );
      if (hasLifecycle(pageFlowAdapter) && pageFlowAdapter.init) {
        await pageFlowAdapter.init();
      }
    }

    if (apiAdapter && pageFlowAdapter) {
      return new CapabilityRoutedAdapter(apiAdapter, pageFlowAdapter, pageFlows, {
        preferPageFlowDiscovery: this.shouldPreferPageFlowDiscovery(connector.authConfig, pageFlows),
      });
    }

    if (apiAdapter) {
      return apiAdapter;
    }

    if (pageFlowAdapter) {
      return pageFlowAdapter;
    }

    this.logger.warn(
      `No specific adapter, MCPTool endpoints, or page flows for connector ${connectorId}, using MockOAAdapter`,
    );
    return new MockOAAdapter({
      oaType: config.oaType,
      flows: flows || [],
      simulateDelay: 100,
    });
  }

  async createApiAdapterForConnector(
    connectorId: string,
    flows?: Array<{ flowCode: string; flowName: string }>,
    authScope?: ExecutionAuthScope,
    templateId?: string,
    inlineUiHints?: Record<string, any>,
  ): Promise<OAAdapter | null> {
    const connector = await this.getConnectorWithSecrets(connectorId);
    const authConfig = await this.resolveAuthConfigForExecution(connector, authScope);
    const config = {
      oaVendor: connector.oaVendor || undefined,
      oaType: connector.oaType as 'openapi' | 'form-page' | 'hybrid',
      baseUrl: connector.baseUrl,
      authType: connector.authType,
      authConfig,
      flows,
    };

    let apiAdapter: OAAdapter | null = null;
    const registry = this.getRegistry();
    const descriptor = registry.resolve(config);

    if (descriptor && descriptor.id !== 'mock') {
      this.logger.log(`Resolved specific API adapter "${descriptor.id}" for connector ${connectorId}`);
      apiAdapter = descriptor.create(config);
      if (hasLifecycle(apiAdapter) && apiAdapter.init) {
        await apiAdapter.init();
      }
      return apiAdapter;
    }

    const inlineEndpoints = inlineUiHints
      ? this.extractInlineApiEndpoints({
          flows,
          uiHints: inlineUiHints,
        })
      : [];

    if (inlineEndpoints.length > 0) {
      this.logger.log(
        `Using GenericHttpAdapter for connector ${connectorId} (${inlineEndpoints.length} inline API endpoints)`,
      );
      apiAdapter = new GenericHttpAdapter(
        {
          connectorId,
          baseUrl: connector.baseUrl,
          authType: connector.authType,
          authConfig,
          flows,
          oaVendor: connector.oaVendor || undefined,
          oaVersion: connector.oaVersion || undefined,
          oaType: connector.oaType as 'openapi' | 'form-page' | 'hybrid',
          healthCheckUrl: connector.healthCheckUrl || undefined,
        },
        {
          loadEndpoints: async () => inlineEndpoints,
        },
      );
      if (hasLifecycle(apiAdapter) && apiAdapter.init) {
        await apiAdapter.init();
      }
      return apiAdapter;
    }

    const templateBackedEndpoints = await this.loadTemplateBackedApiEndpoints(
      connectorId,
      flows,
      templateId,
    );

    if (templateBackedEndpoints.length > 0) {
      this.logger.log(
        `Using GenericHttpAdapter for connector ${connectorId} (${templateBackedEndpoints.length} template-backed API endpoints)`,
      );
      apiAdapter = new GenericHttpAdapter(
        {
          connectorId,
          baseUrl: connector.baseUrl,
          authType: connector.authType,
          authConfig,
          flows,
          oaVendor: connector.oaVendor || undefined,
          oaVersion: connector.oaVersion || undefined,
          oaType: connector.oaType as 'openapi' | 'form-page' | 'hybrid',
          healthCheckUrl: connector.healthCheckUrl || undefined,
        },
        {
          loadEndpoints: async () => templateBackedEndpoints,
        },
      );
      if (hasLifecycle(apiAdapter) && apiAdapter.init) {
        await apiAdapter.init();
      }
      return apiAdapter;
    }

    const toolCount = await this.prisma.mCPTool.count({
      where: { connectorId, enabled: true },
    });

    if (toolCount > 0) {
      this.logger.log(
        `Using GenericHttpAdapter for connector ${connectorId} (${toolCount} MCPTool endpoints)`,
      );
      apiAdapter = new GenericHttpAdapter(
        {
          connectorId,
          baseUrl: connector.baseUrl,
          authType: connector.authType,
          authConfig,
          flows,
          oaVendor: connector.oaVendor || undefined,
          oaVersion: connector.oaVersion || undefined,
          oaType: connector.oaType as 'openapi' | 'form-page' | 'hybrid',
          healthCheckUrl: connector.healthCheckUrl || undefined,
        },
        this.endpointLoader,
      );
      if (hasLifecycle(apiAdapter) && apiAdapter.init) {
        await apiAdapter.init();
      }
    }

    return apiAdapter;
  }

  async createPageFlowAdapterForConnector(
    connectorId: string,
    flows?: Array<{ flowCode: string; flowName: string }>,
    authScope?: ExecutionAuthScope,
  ): Promise<PageFlowAdapter | null> {
    const connector = await this.getConnectorWithSecrets(connectorId);
    const authConfig = await this.resolveAuthConfigForExecution(connector, authScope);
    const pageFlows = await this.loadPageFlowsForConnector(connectorId, flows);
    if (pageFlows.length === 0) {
      return null;
    }

    this.logger.log(`Using PageFlowAdapter for connector ${connectorId} (${pageFlows.length} page flows)`);
    const pageFlowAdapter = new PageFlowAdapter(
      {
        connectorId,
        baseUrl: connector.baseUrl,
        authType: connector.authType,
        authConfig,
        authScope,
        oaVendor: connector.oaVendor || undefined,
        oaVersion: connector.oaVersion || undefined,
        oaType: connector.oaType as 'openapi' | 'form-page' | 'hybrid',
      },
      pageFlows,
      this.platformTicketBroker,
      this.localPageFlowExecutor,
      this.browserPageFlowExecutor,
      this.oaBackendLoginService,
    );
    await pageFlowAdapter.init();
    return pageFlowAdapter;
  }

  async loadPageFlowsForConnector(
    connectorId: string,
    flows?: Array<{ flowCode: string; flowName: string }>,
  ): Promise<LoadedPageFlow[]> {
    const loadedPageFlows = await this.pageFlowLoader.loadFlows(connectorId);
    const requestedFlowCodes = new Set((flows || []).map((flow) => flow.flowCode));
    return requestedFlowCodes.size > 0
      ? loadedPageFlows.filter((flow) => requestedFlowCodes.has(flow.processCode))
      : loadedPageFlows;
  }

  async loadTemplateBackedApiEndpoints(
    connectorId: string,
    flows?: Array<{ flowCode: string; flowName: string }>,
    templateId?: string,
  ): Promise<EndpointDef[]> {
    if (!templateId && (!Array.isArray(flows) || flows.length === 0)) {
      return [];
    }

    const templates = templateId
      ? await this.prisma.processTemplate.findMany({
          where: {
            id: templateId,
            connectorId,
            status: 'published',
          },
          orderBy: { version: 'desc' },
          select: {
            processCode: true,
            processName: true,
            uiHints: true,
          },
        })
      : await this.prisma.processTemplate.findMany({
          where: {
            connectorId,
            status: 'published',
            processCode: {
              in: Array.from(new Set((flows || []).map((flow) => flow.flowCode).filter(Boolean))),
            },
          },
          orderBy: { version: 'desc' },
          select: {
            processCode: true,
            processName: true,
            uiHints: true,
          },
        });

    return templates.flatMap((template) =>
      this.extractTemplateBackedApiEndpoints({
        processCode: template.processCode,
        processName: template.processName,
        uiHints: template.uiHints,
      }),
    );
  }

  async destroyAdapter(adapter: OAAdapter): Promise<void> {
    if (hasLifecycle(adapter) && adapter.destroy) {
      await adapter.destroy();
    }
  }

  async getConnectorWithSecrets(connectorId: string) {
    const connector = await this.prisma.connector.findUnique({
      where: { id: connectorId },
      include: {
        capability: true,
        secretRef: true,
      },
    });

    if (!connector) {
      throw new NotFoundException('Connector not found');
    }

    return connector;
  }

  private extractTemplateBackedApiEndpoints(input: {
    processCode: string;
    processName: string;
    uiHints: unknown;
  }): EndpointDef[] {
    const uiHints = this.asRecord(input.uiHints);
    const runtimeDefinition = this.asRecord(resolveProcessRuntimeManifest(uiHints).manifest?.definition)
      || this.asRecord(uiHints.pageFlowDefinition);
    const metadata = this.asRecord(runtimeDefinition.metadata);
    const manualApi = this.asRecord(metadata.manualApi);
    const rawTools = Array.isArray(manualApi.tools) ? manualApi.tools : [];

    return rawTools.reduce<EndpointDef[]>((acc, item) => {
      const tool = this.asRecord(item);
      const category = this.normalizeCategory(tool.category);
      if (!category) {
        return acc;
      }

      const apiEndpoint = this.normalizeString(tool.apiEndpoint || tool.url);
      if (!apiEndpoint) {
        return acc;
      }

      acc.push({
        toolName: this.normalizeString(tool.toolName) || `template_${input.processCode}_${category}`,
        category,
        apiEndpoint,
        httpMethod: this.normalizeString(
          tool.httpMethod || tool.method || (category === 'submit' ? 'POST' : 'GET'),
        ).toUpperCase(),
        headers: this.asRecord(tool.headers) || undefined,
        bodyTemplate: tool.bodyTemplate ?? undefined,
        paramMapping: this.asRecord(tool.paramMapping),
        responseMapping: this.asRecord(tool.responseMapping),
        flowCode: input.processCode,
      });

      return acc;
    }, []);
  }

  private extractInlineApiEndpoints(input: {
    flows?: Array<{ flowCode: string; flowName: string }>;
    uiHints: Record<string, any>;
  }): EndpointDef[] {
    const runtimeManifest = resolveProcessRuntimeManifest(input.uiHints).manifest;
    const flowCode = String(
      runtimeManifest?.definition?.processCode
      || input.flows?.[0]?.flowCode
      || '',
    ).trim();
    const processName = String(
      runtimeManifest?.definition?.processName
      || input.flows?.[0]?.flowName
      || flowCode,
    ).trim();
    if (!flowCode) {
      return [];
    }
    return this.extractTemplateBackedApiEndpoints({
      processCode: flowCode,
      processName,
      uiHints: input.uiHints,
    });
  }

  private shouldPreferPageFlowDiscovery(authConfig: unknown, pageFlows: LoadedPageFlow[]) {
    if (!pageFlows.length) {
      return false;
    }

    const normalized = this.asRecord(authConfig);
    const accessMode = this.normalizeString(normalized.accessMode)?.toLowerCase() || '';
    const bootstrapMode = this.normalizeString(normalized.bootstrapMode)?.toLowerCase() || '';

    return bootstrapMode === 'page_flow_only'
      || accessMode === 'direct_link'
      || accessMode === 'text_guide';
  }

  async resolveAuthConfig(connector: {
    id?: string;
    authType: string;
    authConfig: any;
    secretRef?: {
      secretProvider: string;
      secretPath: string;
      secretVersion?: string | null;
    } | null;
  }) {
    const baseConfig = { ...((connector.authConfig as Record<string, any>) || {}) };
    const secretRef = connector.secretRef;

    if (!secretRef) {
      return baseConfig;
    }

    const resolvedSecret = await this.resolveSecretPayload(
      connector.id,
      secretRef,
      connector.authType,
    );
    return this.mergeAuthConfig(baseConfig, resolvedSecret);
  }

  async resolveAuthConfigForExecution(
    connector: {
      id?: string;
      authType: string;
      authConfig: any;
      secretRef?: {
        secretProvider: string;
        secretPath: string;
        secretVersion?: string | null;
      } | null;
    },
    authScope?: ExecutionAuthScope,
  ) {
    const baseConfig = await this.resolveAuthConfig(connector);
    if (!connector.id || !authScope?.tenantId) {
      return baseConfig;
    }

    const binding = await this.authBindingService.resolveExecutionAuthConfig({
      tenantId: authScope.tenantId,
      connectorId: connector.id,
      userId: authScope.userId,
    });

    if (binding?.authConfig) {
      return this.mergeAuthConfig(baseConfig, binding.authConfig);
    }

    const delegated = await this.delegatedCredentialService.resolveExecutionAuthConfig({
      tenantId: authScope.tenantId,
      connectorId: connector.id,
      userId: authScope.userId,
      authType: connector.authType,
      baseAuthConfig: baseConfig,
    });

    if (!delegated?.authConfig) {
      if (!this.oaBackendLoginService) {
        return baseConfig;
      }

      const backendLogin = await this.oaBackendLoginService.resolveExecutionAuthConfig({
        connectorId: connector.id,
        authType: connector.authType,
        authConfig: baseConfig,
        authScope,
      });

      return backendLogin?.authConfig
        ? this.mergeAuthConfig(baseConfig, backendLogin.authConfig)
        : baseConfig;
    }

    return this.mergeAuthConfig(baseConfig, delegated.authConfig);
  }

  private async resolveSecretPayload(
    connectorId: string | undefined,
    secretRef: {
      secretProvider: string;
      secretPath: string;
      secretVersion?: string | null;
    },
    authType: string,
  ) {
    if (secretRef.secretProvider !== 'env') {
      return {};
    }

    const raw = process.env[secretRef.secretPath];
    if (raw) {
      return this.mapRawSecret(raw, authType);
    }

    if (!connectorId) {
      return {};
    }

    const bootstrapSecret = await this.loadBootstrapSecretPayload(connectorId);
    if (bootstrapSecret) {
      this.logger.warn(
        `Secret ${secretRef.secretPath} not found in process env, falling back to latest bootstrap auth for connector ${connectorId}`,
      );
      return bootstrapSecret;
    }

    return {};
  }

  private async loadBootstrapSecretPayload(connectorId: string) {
    const latestPublishedJob = await this.prisma.bootstrapJob.findFirst({
      where: {
        connectorId,
        status: {
          in: ['PUBLISHED'],
        },
      },
      orderBy: [
        { completedAt: 'desc' },
        { updatedAt: 'desc' },
      ],
      select: {
        id: true,
        authConfig: true,
      },
    });

    const authConfig = latestPublishedJob?.authConfig;
    if (!authConfig || typeof authConfig !== 'object' || Array.isArray(authConfig)) {
      return {};
    }

    return this.extractSensitiveAuthFields(authConfig as Record<string, any>);
  }

  private extractSensitiveAuthFields(authConfig: Record<string, any>) {
    const sensitive: Record<string, any> = Object.fromEntries(
      Object.entries(authConfig).filter(([key, value]) =>
        SENSITIVE_AUTH_KEYS.has(key) && value !== undefined && value !== null && value !== '',
      ),
    );

    const platformConfig = authConfig.platformConfig;
    if (platformConfig && typeof platformConfig === 'object' && !Array.isArray(platformConfig)) {
      const platformSecrets = Object.fromEntries(
        Object.entries(platformConfig as Record<string, any>).filter(([key, value]) =>
          SENSITIVE_AUTH_KEYS.has(key) && value !== undefined && value !== null && value !== '',
        ),
      );

      if (Object.keys(platformSecrets).length > 0) {
        sensitive.platformConfig = platformSecrets;
      }
    }

    return sensitive;
  }

  private mapRawSecret(raw: string, authType: string) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, any>;
      }
    } catch {
      // Plain secret values are mapped by auth type below.
    }

    if (authType === 'apikey') {
      return { token: raw };
    }
    if (authType === 'oauth2') {
      return { accessToken: raw };
    }
    if (authType === 'basic' || authType === 'cookie') {
      return { password: raw };
    }

    return { secret: raw };
  }

  private mergeAuthConfig(
    baseConfig: Record<string, any>,
    resolvedSecret: Record<string, any>,
  ) {
    const merged = {
      ...baseConfig,
      ...resolvedSecret,
    };

    const basePlatformConfig = baseConfig.platformConfig;
    const secretPlatformConfig = resolvedSecret.platformConfig;
    if (
      (basePlatformConfig && typeof basePlatformConfig === 'object' && !Array.isArray(basePlatformConfig))
      || (secretPlatformConfig && typeof secretPlatformConfig === 'object' && !Array.isArray(secretPlatformConfig))
    ) {
      merged.platformConfig = {
        ...((basePlatformConfig as Record<string, any> | undefined) || {}),
        ...((secretPlatformConfig as Record<string, any> | undefined) || {}),
      };
    }

    return merged;
  }

  private asRecord(value: unknown): Record<string, any> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, any>;
  }

  private normalizeString(value: unknown) {
    return typeof value === 'string' ? value.trim() : '';
  }

  private normalizeCategory(value: unknown): 'submit' | 'query' | null {
    const normalized = this.normalizeString(value).toLowerCase();
    if (normalized === 'submit') {
      return 'submit';
    }
    if (normalized === 'query' || normalized === 'status_query') {
      return 'query';
    }
    return null;
  }
}
