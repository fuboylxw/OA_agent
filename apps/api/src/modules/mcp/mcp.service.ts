import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';

type NormalizedMcpTool = {
  id: string;
  toolKind: 'api' | 'process';
  toolName: string;
  toolDescription: string | null;
  category: string;
  flowCode: string | null;
  enabled: boolean;
  createdAt: Date;
  updatedAt?: Date;
  toolSchema?: Record<string, any> | null;
  testInput?: Record<string, any> | null;
  connector?: any;
  apiEndpoint?: string;
  httpMethod?: string;
  headers?: Record<string, string> | null;
  bodyTemplate?: Record<string, any> | null;
  paramMapping?: Record<string, any> | null;
  responseMapping?: Record<string, any> | null;
  processTemplateId?: string | null;
  activeVersionId?: string | null;
  latestVersionNo?: number;
  runtimeBundle?: Record<string, any> | null;
  validationState?: Record<string, any> | null;
  runtimeValidation?: Record<string, any> | null;
};

@Injectable()
export class MCPService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * List all MCP tools for a connector.
   * Returns both low-level API tools and published high-level process tools.
   */
  async listTools(tenantId: string, connectorId: string, category?: string) {
    const normalizedCategory = String(category || '').trim().toLowerCase();
    const includeApiTools = !normalizedCategory || normalizedCategory !== 'process';
    const includeProcessTools = !normalizedCategory || normalizedCategory === 'process';

    const [apiTools, processTools] = await Promise.all([
      includeApiTools
        ? this.prisma.mCPTool.findMany({
            where: {
              tenantId,
              connectorId,
              enabled: true,
              ...(normalizedCategory ? { category: normalizedCategory } : {}),
            },
            orderBy: [{ category: 'asc' }, { toolName: 'asc' }],
          })
        : Promise.resolve([]),
      includeProcessTools
        ? this.prisma.toolRegistry.findMany({
            where: {
              tenantId,
              connectorId,
              toolKind: 'process',
              status: 'active',
            },
            include: {
              activeVersion: true,
            },
            orderBy: [{ displayName: 'asc' }, { toolName: 'asc' }],
          })
        : Promise.resolve([]),
    ]);

    return [
      ...apiTools.map((tool) => this.normalizeApiTool(tool)),
      ...processTools.map((tool) => this.normalizeProcessTool(tool)),
    ].sort((left, right) =>
      `${left.category}:${left.toolName}`.localeCompare(`${right.category}:${right.toolName}`, 'zh-CN'),
    );
  }

  /**
   * Get a specific MCP tool.
   * Process tools are resolved from ToolRegistry first; legacy API tools fall back to MCPTool.
   */
  async getTool(tenantId: string | undefined, connectorId: string, toolName: string): Promise<NormalizedMcpTool> {
    const processTool = await this.prisma.toolRegistry.findFirst({
      where: {
        connectorId,
        toolName,
        toolKind: 'process',
        status: {
          not: 'archived',
        },
        ...(tenantId ? { tenantId } : {}),
      },
      include: {
        connector: true,
        activeVersion: true,
      },
    });

    if (processTool) {
      return this.normalizeProcessTool(processTool);
    }

    const tool = await this.prisma.mCPTool.findFirst({
      where: {
        connectorId,
        toolName,
        ...(tenantId ? { tenantId } : {}),
      },
      include: {
        connector: {
          include: {
            secretRef: true,
          },
        },
      },
    });

    if (!tool) {
      throw new Error(`MCP tool ${toolName} not found for connector ${connectorId}`);
    }

    return this.normalizeApiTool(tool);
  }

  /**
   * Get tools by flow code.
   * This remains focused on low-level MCP API tools to preserve existing behavior.
   */
  async getToolsByFlow(connectorId: string, flowCode: string) {
    return this.prisma.mCPTool.findMany({
      where: {
        connectorId,
        flowCode,
        enabled: true,
      },
    });
  }

  /**
   * Get tool by category and flow.
   * This remains focused on low-level MCP API tools to preserve existing behavior.
   */
  async getToolByCategory(
    connectorId: string,
    flowCode: string,
    category: string,
  ) {
    return this.prisma.mCPTool.findFirst({
      where: {
        connectorId,
        flowCode,
        category,
        enabled: true,
      },
    });
  }

  /**
   * Create MCP tool
   */
  async createTool(data: {
    tenantId: string;
    connectorId: string;
    toolName: string;
    toolDescription: string;
    toolSchema: any;
    apiEndpoint: string;
    httpMethod: string;
    headers?: any;
    bodyTemplate?: any;
    paramMapping: any;
    responseMapping: any;
    flowCode?: string;
    category: string;
    testInput?: any;
    testOutput?: any;
  }) {
    return this.prisma.mCPTool.create({ data });
  }

  /**
   * Update MCP tool
   */
  async updateTool(id: string, data: Partial<any>) {
    return this.prisma.mCPTool.update({
      where: { id },
      data,
    });
  }

  /**
   * Delete MCP tool
   */
  async deleteTool(id: string) {
    return this.prisma.mCPTool.delete({ where: { id } });
  }

  /**
   * Enable/disable tool
   */
  async toggleTool(id: string, enabled: boolean) {
    return this.prisma.mCPTool.update({
      where: { id },
      data: { enabled },
    });
  }

  private normalizeApiTool(tool: any): NormalizedMcpTool {
    return {
      id: tool.id,
      toolKind: 'api',
      toolName: tool.toolName,
      toolDescription: tool.toolDescription || null,
      category: tool.category || 'other',
      flowCode: tool.flowCode || null,
      enabled: Boolean(tool.enabled),
      createdAt: tool.createdAt,
      updatedAt: tool.updatedAt,
      toolSchema: this.asNullableRecord(tool.toolSchema),
      testInput: this.asNullableRecord(tool.testInput),
      connector: tool.connector,
      apiEndpoint: tool.apiEndpoint,
      httpMethod: tool.httpMethod,
      headers: this.asNullableRecord(tool.headers),
      bodyTemplate: this.asNullableRecord(tool.bodyTemplate),
      paramMapping: this.asNullableRecord(tool.paramMapping),
      responseMapping: this.asNullableRecord(tool.responseMapping),
    };
  }

  private normalizeProcessTool(
    tool: Prisma.ToolRegistryGetPayload<{
      include: { connector: true; activeVersion: true };
    }> | Prisma.ToolRegistryGetPayload<{
      include: { activeVersion: true };
    }>,
  ): NormalizedMcpTool {
    const runtimeBundle = this.asNullableRecord(tool.activeVersion?.runtimeBundle);
    return {
      id: tool.id,
      toolKind: 'process',
      toolName: tool.toolName,
      toolDescription: tool.description || null,
      category: 'process',
      flowCode: tool.processCode || null,
      enabled: tool.status === 'active',
      createdAt: tool.createdAt,
      updatedAt: tool.updatedAt,
      toolSchema: this.asNullableRecord(tool.schema),
      testInput: this.asNullableRecord(runtimeBundle?.sampleInput),
      connector: 'connector' in tool ? tool.connector : undefined,
      processTemplateId: tool.processTemplateId,
      activeVersionId: tool.activeVersionId,
      latestVersionNo: tool.latestVersionNo,
      runtimeBundle,
      validationState: this.asNullableRecord(
        tool.activeVersion?.validationState
        || runtimeBundle?.validationResult,
      ),
      runtimeValidation: this.asNullableRecord(runtimeBundle?.runtimeValidation),
    };
  }

  private asNullableRecord(value: unknown): Record<string, any> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    return value as Record<string, any>;
  }
}
