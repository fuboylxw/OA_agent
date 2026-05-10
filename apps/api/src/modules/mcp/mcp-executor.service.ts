import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosRequestConfig } from 'axios';
import { randomUUID } from 'crypto';
import { AdapterRuntimeService } from '../adapter-runtime/adapter-runtime.service';
import { DeliveryOrchestratorService } from '../delivery-runtime/delivery-orchestrator.service';
import { ProcessToolRegistryService } from '../process-library/process-tool-registry.service';
import { MCPService } from './mcp.service';

const ALLOWED_TRANSFORMS = new Set([
  'toString', 'toNumber', 'toBoolean',
  'toUpperCase', 'toLowerCase', 'toDate', 'toArray',
]);

@Injectable()
export class MCPExecutorService {
  private readonly logger = new Logger(MCPExecutorService.name);

  // Cookie cache: connectorId -> { cookie, expiresAt }
  private cookieCache = new Map<string, { cookie: string; expiresAt: number }>();

  constructor(
    private readonly mcpService: MCPService,
    private readonly adapterRuntimeService: AdapterRuntimeService,
    private readonly deliveryOrchestrator: DeliveryOrchestratorService,
    private readonly processToolRegistryService: ProcessToolRegistryService,
  ) {}

  /**
   * Execute an MCP tool.
   * API tools keep the existing low-level HTTP proxy behavior.
   * Process tools execute the published template through deliveryOrchestrator.
   */
  async executeTool(
    toolName: string,
    params: Record<string, any>,
    connectorId: string,
    tenantId?: string,
    context?: {
      userId?: string;
      traceId?: string;
      operation?: 'submit' | 'queryStatus';
    },
  ): Promise<any> {
    const tool = await this.mcpService.getTool(tenantId, connectorId, toolName);
    if (!tool.enabled) {
      throw new Error(`MCP tool ${toolName} is disabled`);
    }

    this.logger.log(`Executing ${tool.toolKind} tool: ${toolName}`);

    if (process.env.MOCK_MCP === 'true') {
      this.logger.log(`Mock mode enabled for tool: ${toolName}`);
      return this.getMockResponse(toolName, params, tool);
    }

    if (tool.toolKind === 'process') {
      return this.executeProcessTool(tool, params, connectorId, tenantId, context);
    }

    return this.executeApiTool(tool, params, connectorId, tenantId, context);
  }

  private async executeApiTool(
    tool: any,
    params: Record<string, any>,
    _connectorId: string,
    tenantId?: string,
    context?: {
      userId?: string;
    },
  ) {
    const mappedParams = tool.paramMapping
      ? this.applyParamMapping(params, tool.paramMapping as Record<string, any>)
      : params;

    const resolvedAuthConfig = await this.adapterRuntimeService.resolveAuthConfigForExecution(
      tool.connector,
      tenantId
        ? {
            tenantId,
            userId: context?.userId,
          }
        : undefined,
    );
    const request = this.buildRequest(tool, mappedParams, resolvedAuthConfig);

    if (tool.connector.authType === 'cookie') {
      const cookie = await this.getCookieForConnector(tool.connector, resolvedAuthConfig);
      request.headers = { ...request.headers, Cookie: cookie };
    }

    this.logger.debug(`HTTP ${request.method} ${request.url}`);

    try {
      const response = await axios(request);
      this.logger.debug(`Response status: ${response.status}`);
      if (!tool.responseMapping) {
        return response.data;
      }
      return this.applyResponseMapping(response.data, tool.responseMapping as Record<string, any>);
    } catch (error: any) {
      if (error.response?.status === 401 && tool.connector.authType === 'cookie') {
        this.logger.warn(`Got 401 for ${tool.toolName}, clearing cookie cache and retrying`);
        this.cookieCache.delete(tool.connector.id);
        try {
          const cookie = await this.getCookieForConnector(tool.connector, resolvedAuthConfig);
          request.headers = { ...request.headers, Cookie: cookie };
          const retryResp = await axios(request);
          if (!tool.responseMapping) {
            return retryResp.data;
          }
          return this.applyResponseMapping(retryResp.data, tool.responseMapping as Record<string, any>);
        } catch (retryError: any) {
          this.logger.error(`Cookie retry also failed for ${tool.toolName}: ${retryError.message}`);
          throw new Error(
            `MCP tool execution failed after cookie retry: ${retryError.response?.data?.message || retryError.message}`,
          );
        }
      }

      this.logger.error(`Tool ${tool.toolName} execution failed: ${error.message}`);
      throw new Error(`MCP tool execution failed: ${error.response?.data?.message || error.message}`);
    }
  }

  private async executeProcessTool(
    tool: any,
    params: Record<string, any>,
    connectorId: string,
    tenantId?: string,
    context?: {
      userId?: string;
      traceId?: string;
      operation?: 'submit' | 'queryStatus';
    },
  ) {
    const runtimeBundle = this.asRecord(tool.runtimeBundle);
    const traceId = context?.traceId || randomUUID();
    const operation = context?.operation === 'queryStatus' ? 'queryStatus' : 'submit';

    if (!tenantId) {
      throw new Error('Process MCP tool execution requires tenantId');
    }
    if (!runtimeBundle?.templateId || !runtimeBundle?.processCode) {
      throw new Error(`Process MCP tool ${tool.toolName} is missing runtime bundle metadata`);
    }

    try {
      if (operation === 'queryStatus') {
        const submissionId = this.normalizeString(params.submissionId || params.id);
        if (!submissionId) {
          throw new Error('Process status query requires submissionId');
        }

        const execution = await this.deliveryOrchestrator.queryStatus({
          templateId: String(runtimeBundle.templateId),
          connectorId,
          processCode: String(runtimeBundle.processCode),
          processName: this.normalizeString(runtimeBundle.processName) || String(runtimeBundle.processCode),
          tenantId,
          userId: context?.userId,
          submissionId,
          traceId,
        });

        await this.processToolRegistryService.recordInvocation({
          tenantId,
          connectorId,
          processCode: String(runtimeBundle.processCode),
          processTemplateId: String(runtimeBundle.templateId),
          invocationSource: 'mcp_execute_status',
          status: execution.statusResult.status === 'error' ? 'failed' : 'success',
          inputPayload: {
            submissionId,
          },
          outputPayload: this.asRecord({
            statusResult: execution.statusResult,
            packet: execution.packet,
          }),
          errorMessage: execution.statusResult.status === 'error'
            ? String(execution.statusResult.statusDetail?.error || 'status query failed')
            : null,
          traceId,
        });

        return {
          toolKind: 'process',
          operation,
          processCode: runtimeBundle.processCode,
          templateId: runtimeBundle.templateId,
          templateVersion: runtimeBundle.templateVersion,
          statusResult: execution.statusResult,
          packet: execution.packet,
        };
      }

      const prepared = this.prepareProcessSubmitPayload(params, runtimeBundle);
      this.assertRequiredProcessFields(runtimeBundle, prepared);

      const execution = await this.deliveryOrchestrator.submit({
        templateId: String(runtimeBundle.templateId),
        connectorId,
        processCode: String(runtimeBundle.processCode),
        processName: this.normalizeString(runtimeBundle.processName) || String(runtimeBundle.processCode),
        tenantId,
        userId: context?.userId,
        formData: prepared.formData,
        attachments: prepared.attachments,
        idempotencyKey: `mcp:${tool.toolName}:${traceId}`,
        traceId,
      });
      if (execution.submitResult.success) {
        await this.processToolRegistryService.learnCallableProjectionFromExecution({
          templateId: String(runtimeBundle.templateId),
          execution,
        }).catch(() => undefined);
      }

      await this.processToolRegistryService.recordInvocation({
        tenantId,
        connectorId,
        processCode: String(runtimeBundle.processCode),
        processTemplateId: String(runtimeBundle.templateId),
        invocationSource: 'mcp_execute_submit',
        status: execution.submitResult.success ? 'success' : 'failed',
        inputPayload: {
          formData: prepared.formData,
          attachments: prepared.attachmentSummary,
        },
        outputPayload: this.asRecord({
          submitResult: execution.submitResult,
          packet: execution.packet,
        }),
        errorMessage: execution.submitResult.success
          ? null
          : String(execution.submitResult.errorMessage || 'submit failed'),
        traceId,
      });

      return {
        toolKind: 'process',
        operation,
        processCode: runtimeBundle.processCode,
        templateId: runtimeBundle.templateId,
        templateVersion: runtimeBundle.templateVersion,
        submitResult: execution.submitResult,
        packet: execution.packet,
      };
    } catch (error: any) {
      await this.processToolRegistryService.recordInvocation({
        tenantId,
        connectorId,
        processCode: String(runtimeBundle.processCode),
        processTemplateId: String(runtimeBundle.templateId),
        invocationSource: operation === 'queryStatus' ? 'mcp_execute_status' : 'mcp_execute_submit',
        status: 'failed',
        inputPayload: this.sanitizeProcessInvocationInput(params),
        errorMessage: error instanceof Error ? error.message : 'Process MCP execution failed',
        traceId,
      }).catch(() => undefined);
      throw error;
    }
  }

  private prepareProcessSubmitPayload(
    params: Record<string, any>,
    runtimeBundle: Record<string, any>,
  ) {
    const schemaFields = Array.isArray(runtimeBundle.schema?.fields)
      ? runtimeBundle.schema.fields as Array<Record<string, any>>
      : [];
    const allowedFieldKeys = new Set(
      schemaFields
        .map((field) => this.normalizeString(field.key))
        .filter(Boolean),
    );
    const fileFieldKeys = new Set(
      schemaFields
        .filter((field) => this.normalizeString(field.type).toLowerCase() === 'file')
        .map((field) => this.normalizeString(field.key))
        .filter(Boolean),
    );

    const formData: Record<string, any> = {};
    const attachments: Array<{
      filename: string;
      content: Buffer;
      mimeType?: string;
      fieldKey?: string | null;
    }> = [];
    const attachmentSummary: Array<{
      fieldKey: string | null;
      filename: string;
      mimeType?: string;
      sizeBytes: number;
    }> = [];
    const attachmentCounts = new Map<string, number>();

    for (const [key, value] of Object.entries(params || {})) {
      if (key === 'submissionId' || key === 'id') {
        continue;
      }
      if (allowedFieldKeys.size > 0 && !allowedFieldKeys.has(key)) {
        continue;
      }

      if (fileFieldKeys.has(key)) {
        const normalizedAttachments = this.normalizeProcessAttachments(value, key);
        if (normalizedAttachments.length > 0) {
          attachments.push(...normalizedAttachments);
          attachmentCounts.set(key, normalizedAttachments.length);
          attachmentSummary.push(...normalizedAttachments.map((attachment) => ({
            fieldKey: attachment.fieldKey || null,
            filename: attachment.filename,
            mimeType: attachment.mimeType,
            sizeBytes: attachment.content.length,
          })));
        }
        continue;
      }

      formData[key] = value;
    }

    return {
      formData,
      attachments,
      attachmentSummary,
      attachmentCounts,
    };
  }

  private normalizeProcessAttachments(value: unknown, fieldKey: string) {
    const candidates = Array.isArray(value) ? value : (value == null ? [] : [value]);
    const attachments: Array<{
      filename: string;
      content: Buffer;
      mimeType?: string;
      fieldKey?: string | null;
    }> = [];

    for (const candidate of candidates) {
      const record = this.asRecord(candidate);
      if (!record) {
        continue;
      }

      const filename = this.normalizeString(
        record.filename
        || record.fileName
        || record.originalName
        || `${fieldKey}.bin`,
      ) || `${fieldKey}.bin`;
      const rawBase64 = this.normalizeString(record.contentBase64 || record.content || record.base64);
      if (!rawBase64) {
        continue;
      }

      attachments.push({
        filename,
        content: Buffer.from(rawBase64, 'base64'),
        mimeType: this.normalizeString(record.mimeType) || 'application/octet-stream',
        fieldKey,
      });
    }

    return attachments;
  }

  private assertRequiredProcessFields(
    runtimeBundle: Record<string, any>,
    prepared: {
      formData: Record<string, any>;
      attachmentCounts: Map<string, number>;
    },
  ) {
    const schemaFields = Array.isArray(runtimeBundle.schema?.fields)
      ? runtimeBundle.schema.fields as Array<Record<string, any>>
      : [];
    const missing: string[] = [];

    for (const field of schemaFields) {
      const key = this.normalizeString(field.key);
      if (!key || !field.required) {
        continue;
      }

      const type = this.normalizeString(field.type).toLowerCase();
      if (type === 'file') {
        if ((prepared.attachmentCounts.get(key) || 0) <= 0) {
          missing.push(this.normalizeString(field.label) || key);
        }
        continue;
      }

      if (!this.hasValue(prepared.formData[key])) {
        missing.push(this.normalizeString(field.label) || key);
      }
    }

    if (missing.length > 0) {
      throw new Error(`Missing required process fields: ${missing.join('、')}`);
    }
  }

  private sanitizeProcessInvocationInput(params: Record<string, any>) {
    const sanitized: Record<string, any> = {};
    for (const [key, value] of Object.entries(params || {})) {
      if (Array.isArray(value)) {
        sanitized[key] = value.map((item) => this.sanitizeAttachmentLikeValue(item));
        continue;
      }
      sanitized[key] = this.sanitizeAttachmentLikeValue(value);
    }
    return sanitized;
  }

  /**
   * Apply parameter mapping
   */
  private applyParamMapping(
    params: Record<string, any>,
    mapping: Record<string, any>,
  ): Record<string, any> {
    const result: Record<string, any> = {};

    for (const [targetKey, rule] of Object.entries(mapping)) {
      if (typeof rule === 'string') {
        result[targetKey] = this.getNestedValue(params, rule);
      } else if (typeof rule === 'object' && rule !== null) {
        const { source, transform, default: defaultValue } = rule as any;
        let value = source ? this.getNestedValue(params, source) : undefined;

        if (value === undefined && defaultValue !== undefined) {
          value = defaultValue;
        }

        if (transform && value !== undefined) {
          value = this.applyTransform(value, transform);
        }

        result[targetKey] = value;
      }
    }

    return result;
  }

  /**
   * Apply response mapping
   */
  private applyResponseMapping(
    response: any,
    mapping: Record<string, any>,
  ): Record<string, any> {
    const result: Record<string, any> = {};

    for (const [targetKey, sourcePath] of Object.entries(mapping)) {
      if (typeof sourcePath === 'string') {
        result[targetKey] = this.getNestedValue(response, sourcePath);
      }
    }

    return result;
  }

  /**
   * Get nested value from object using dot notation
   */
  private getNestedValue(obj: any, path: string): any {
    return path.split('.').reduce((current, key) => current?.[key], obj);
  }

  /**
   * Apply transformation to value
   */
  private applyTransform(value: any, transform: string): any {
    if (!ALLOWED_TRANSFORMS.has(transform)) {
      this.logger.warn(`Unknown transform "${transform}" ignored`);
      return value;
    }

    switch (transform) {
      case 'toString':
        return String(value);
      case 'toNumber':
        return Number(value);
      case 'toBoolean':
        return Boolean(value);
      case 'toUpperCase':
        return String(value).toUpperCase();
      case 'toLowerCase':
        return String(value).toLowerCase();
      case 'toDate':
        return new Date(value).toISOString();
      case 'toArray':
        return Array.isArray(value) ? value : [value];
      default:
        return value;
    }
  }

  /**
   * Build HTTP request configuration
   */
  private buildRequest(
    tool: any,
    mappedParams: Record<string, any>,
    resolvedAuthConfig: Record<string, any>,
  ): AxiosRequestConfig {
    const { connector, apiEndpoint, httpMethod, headers, bodyTemplate } = tool;
    const resolvedUrl = this.resolveEndpointUrl(connector.baseUrl, apiEndpoint);
    const pathParamKeys = this.extractPathParamKeys(resolvedUrl);

    const config: AxiosRequestConfig = {
      method: httpMethod.toLowerCase(),
      url: this.applyPathParams(resolvedUrl, mappedParams),
      headers: this.buildHeaders(headers, connector, resolvedAuthConfig),
      timeout: 30000,
    };

    if (['post', 'put', 'patch'].includes(config.method!)) {
      config.data = this.buildRequestBody(mappedParams, bodyTemplate);
    } else if (config.method === 'get') {
      config.params = this.omitPathParams(mappedParams, pathParamKeys);
    }

    return config;
  }

  /**
   * Build request headers
   */
  private buildHeaders(
    headerTemplate: any,
    connector: any,
    resolvedAuthConfig: Record<string, any>,
  ): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (headerTemplate) {
      Object.assign(headers, headerTemplate);
    }

    const authConfig = resolvedAuthConfig as any;
    if (connector.authType === 'apikey') {
      if (authConfig.headerName && authConfig.token) {
        headers[authConfig.headerName] = authConfig.token;
      } else if (authConfig.token) {
        headers['x-token'] = authConfig.token;
      }
    } else if (connector.authType === 'basic') {
      const credentials = Buffer.from(
        `${authConfig.username}:${authConfig.password}`,
      ).toString('base64');
      headers.Authorization = `Basic ${credentials}`;
    } else if (connector.authType === 'oauth2') {
      if (authConfig.accessToken) {
        headers.Authorization = `Bearer ${authConfig.accessToken}`;
      }
    }

    return headers;
  }

  /**
   * Login to get session cookie for cookie-based auth
   */
  private async getCookieForConnector(
    connector: any,
    resolvedAuthConfig: Record<string, any>,
  ): Promise<string> {
    const cached = this.cookieCache.get(connector.id);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.cookie;
    }

    const authConfig = resolvedAuthConfig as any;
    const loginUrl = this.resolveEndpointUrl(connector.baseUrl, authConfig.loginPath || '/api/auth/login');

    this.logger.log(`Cookie auth: logging in to ${loginUrl}`);

    const resp = await axios.post(
      loginUrl,
      { username: authConfig.username, password: authConfig.password },
      { headers: { 'Content-Type': 'application/json' }, maxRedirects: 0, validateStatus: () => true },
    );

    const setCookies = resp.headers['set-cookie'];
    if (!setCookies || setCookies.length === 0) {
      throw new Error('Cookie auth login succeeded but no Set-Cookie header returned');
    }

    const cookie = setCookies.map((item: string) => item.split(';')[0]).join('; ');
    this.cookieCache.set(connector.id, {
      cookie,
      expiresAt: Date.now() + 3600_000,
    });

    this.logger.log('Cookie auth: login successful, cookie cached');
    return cookie;
  }

  /**
   * Build request body from template
   */
  private buildRequestBody(
    params: Record<string, any>,
    template: any,
  ): any {
    if (!template) {
      return params;
    }

    if (typeof template === 'string') {
      return template.replace(/\{\{(\w+)\}\}/g, (_, key) => params[key] || '');
    }

    if (typeof template === 'object' && template !== null) {
      const result: any = Array.isArray(template) ? [] : {};

      for (const [key, value] of Object.entries(template)) {
        if (typeof value === 'string' && value.startsWith('{{') && value.endsWith('}}')) {
          const paramKey = value.slice(2, -2);
          result[key] = params[paramKey];
        } else if (typeof value === 'object' && value !== null) {
          result[key] = this.buildRequestBody(params, value);
        } else {
          result[key] = value;
        }
      }

      return result;
    }

    return template;
  }

  /**
   * Resolve endpoint URL: absolute URL uses directly, otherwise join baseUrl.
   */
  private resolveEndpointUrl(baseUrl: string, apiEndpoint: string): string {
    if (apiEndpoint.startsWith('http://') || apiEndpoint.startsWith('https://')) {
      return apiEndpoint;
    }
    const normalizedBase = baseUrl.replace(/\/+$/, '');
    const normalizedPath = apiEndpoint.startsWith('/') ? apiEndpoint : `/${apiEndpoint}`;
    return `${normalizedBase}${normalizedPath}`;
  }

  private extractPathParamKeys(url: string): string[] {
    return Array.from(url.matchAll(/\{(\w+)\}/g)).map((match) => match[1]);
  }

  private applyPathParams(url: string, params: Record<string, any>) {
    return url.replace(/\{(\w+)\}/g, (placeholder, key) => {
      const value = params[key];
      return value === undefined || value === null
        ? placeholder
        : encodeURIComponent(String(value));
    });
  }

  private omitPathParams(params: Record<string, any>, pathParamKeys: string[]) {
    if (pathParamKeys.length === 0) {
      return params;
    }

    const result = { ...params };
    for (const key of pathParamKeys) {
      delete result[key];
    }
    return result;
  }

  /**
   * Get mock response for testing
   */
  private getMockResponse(toolName: string, params: Record<string, any>, tool: any): any {
    const category = tool.category;
    const timestamp = Date.now();

    if (tool.toolKind === 'process') {
      return {
        toolKind: 'process',
        operation: 'submit',
        processCode: tool.flowCode,
        submitResult: {
          success: true,
          submissionId: `MOCK-${timestamp}`,
          metadata: {
            deliveryPath: 'api',
            mock: true,
            toolName,
          },
        },
        packet: {
          taskId: `mock-${timestamp}`,
          agentType: 'api',
          success: true,
          evidence: {
            artifactRefs: [],
            summary: 'mock process execution',
          },
          statePatch: {
            lastExecutionPath: 'api',
            currentOaSubmissionId: `MOCK-${timestamp}`,
          },
        },
      };
    }

    switch (category) {
      case 'submit':
        return {
          success: true,
          submissionId: `MOCK-${timestamp}`,
          status: 'submitted',
          message: '申请已提交成功（模拟）',
          data: {
            id: `MOCK-${timestamp}`,
            status: 'pending_approval',
            createdAt: new Date().toISOString(),
            ...params,
          },
        };

      case 'query':
        return {
          success: true,
          data: {
            id: params.submissionId || `MOCK-${timestamp}`,
            status: 'pending_approval',
            currentApprover: '张经理',
            submitTime: new Date().toISOString(),
            ...params,
          },
        };

      case 'cancel':
        return {
          success: true,
          message: '申请已撤回（模拟）',
          data: {
            id: params.submissionId,
            status: 'cancelled',
            cancelledAt: new Date().toISOString(),
          },
        };

      case 'urge':
        return {
          success: true,
          message: '催办成功（模拟）',
          data: {
            id: params.submissionId,
            urgedAt: new Date().toISOString(),
          },
        };

      default:
        return {
          success: true,
          message: '操作成功（模拟）',
          data: params,
        };
    }
  }

  private sanitizeAttachmentLikeValue(value: unknown) {
    const record = this.asRecord(value);
    if (!record) {
      return value;
    }

    const base64 = this.normalizeString(record.contentBase64 || record.content || record.base64);
    if (!base64) {
      return value;
    }

    return {
      ...record,
      contentBase64: `[base64:${base64.length}]`,
      content: '[base64]',
      base64: '[base64]',
    };
  }

  private asRecord(value: unknown): Record<string, any> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    return value as Record<string, any>;
  }

  private hasValue(value: unknown) {
    if (value === null || value === undefined) {
      return false;
    }
    if (typeof value === 'string') {
      return value.trim().length > 0;
    }
    if (Array.isArray(value)) {
      return value.length > 0;
    }
    return true;
  }

  private normalizeString(value: unknown) {
    return typeof value === 'string' ? value.trim() : '';
  }
}
