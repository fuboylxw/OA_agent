import { Controller, Post, Get, Delete, Body, Param, Query, Req, ForbiddenException } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';
import { BootstrapRuntimeProbeValidationService } from './bootstrap-runtime-probe-validation.service';
import { BootstrapService } from './bootstrap.service';
import { CreateBootstrapJobDto } from './dto/create-bootstrap-job.dto';
import { ADMIN_ONLY_ROLES, requireRoles } from '../common/access-role.util';
import { Public } from '../common/public.decorator';
import { RequestAuthService } from '../common/request-auth.service';

@ApiTags('bootstrap')
@Controller('bootstrap')
export class BootstrapController {
  constructor(
    private readonly bootstrapRuntimeProbeValidationService: BootstrapRuntimeProbeValidationService,
    private readonly bootstrapService: BootstrapService,
    private readonly requestAuth: RequestAuthService,
  ) {}

  @Post('internal/runtime-validate')
  @Public()
  @ApiOperation({ summary: 'Internal runtime probe validation' })
  async validateRuntimeInternal(
    @Req() req: Request,
    @Body() body: {
      tenantId: string;
      templateId?: string;
      connectorId?: string;
      connectorSeed?: {
        name?: string;
        identityScope?: string;
        baseUrl: string;
        authType?: string;
        authConfig?: Record<string, any>;
        oaType?: string;
      };
      processCode: string;
      processName: string;
      uiHints: Record<string, any>;
      userId?: string;
      accessMode?: 'api' | 'url' | 'rpa' | 'page_flow';
    },
  ) {
    this.assertLoopbackRequest(req);
    return this.bootstrapRuntimeProbeValidationService.validateRuntime({
      tenantId: body.tenantId,
      templateId: body.templateId,
      connectorId: body.connectorId,
      connectorSeed: body.connectorSeed,
      processCode: body.processCode,
      processName: body.processName,
      uiHints: body.uiHints || {},
      userId: body.userId,
      accessMode: body.accessMode,
    });
  }

  @Post('jobs')
  @ApiOperation({ summary: 'Create a new bootstrap job' })
  async createJob(
    @Req() req: Request,
    @Body() dto: CreateBootstrapJobDto,
  ) {
    const auth = await this.requestAuth.resolveUser(req, {
      tenantId: dto.tenantId,
      requireUser: false,
    });
    requireRoles(auth.roles, ADMIN_ONLY_ROLES, '只有超级管理员可以创建初始化任务');
    return this.bootstrapService.createJob({
      ...dto,
      tenantId: auth.tenantId,
      createdByUserId: auth.userId,
    });
  }

  @Get('jobs/:id')
  @ApiOperation({ summary: 'Get bootstrap job by ID' })
  async getJob(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    const auth = this.requestAuth.resolveTenant(req);
    requireRoles(auth.roles, ADMIN_ONLY_ROLES, '只有超级管理员可以查看初始化任务');
    return this.bootstrapService.getJob(id, auth.tenantId);
  }

  @Get('jobs')
  @ApiOperation({ summary: 'List bootstrap jobs' })
  async listJobs(
    @Req() req: Request,
    @Query('tenantId') tenantId: string,
  ) {
    const auth = this.requestAuth.resolveTenant(req, tenantId);
    requireRoles(auth.roles, ADMIN_ONLY_ROLES, '只有超级管理员可以查看初始化任务');
    return this.bootstrapService.listJobs(auth.tenantId);
  }

  @Get('jobs/:id/report')
  @ApiOperation({ summary: 'Get bootstrap report' })
  async getReport(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    const auth = this.requestAuth.resolveTenant(req);
    requireRoles(auth.roles, ADMIN_ONLY_ROLES, '只有超级管理员可以查看初始化报告');
    return this.bootstrapService.getReport(id, auth.tenantId);
  }

  @Post('jobs/:id/reactivate')
  @ApiOperation({ summary: 'Reactivate a bootstrap job after connector deletion' })
  async reactivate(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: {
      mode: 'reuse' | 'new';
      apiDocContent?: string;
      apiDocUrl?: string;
      apiDocType?: string;
      pageFlowContent?: string;
      pageFlowSourceType?: string;
      platformConfig?: Record<string, any>;
      accessMode?: 'backend_api' | 'direct_link' | 'text_guide';
      bootstrapMode?: 'api_only' | 'page_flow_only' | 'hybrid';
      oaUrl?: string;
      identityScope?: 'teacher' | 'student' | 'both';
      authConfig?: Record<string, any>;
    },
  ) {
    const auth = await this.requestAuth.resolveUser(req, {
      requireUser: false,
    });
    requireRoles(auth.roles, ADMIN_ONLY_ROLES, '只有超级管理员可以重新激活初始化任务');
    return this.bootstrapService.reactivate(id, auth.tenantId, body.mode, {
      apiDocContent: body.apiDocContent,
      apiDocUrl: body.apiDocUrl,
      apiDocType: body.apiDocType,
      pageFlowContent: body.pageFlowContent,
      pageFlowSourceType: body.pageFlowSourceType,
      platformConfig: body.platformConfig,
      accessMode: body.accessMode,
      bootstrapMode: body.bootstrapMode,
      oaUrl: body.oaUrl,
      identityScope: body.identityScope,
      authConfig: body.authConfig,
    }, {
      userId: auth.userId,
    });
  }

  @Delete('jobs/:id')
  @ApiOperation({ summary: 'Permanently delete a bootstrap job and all related data' })
  async deleteJob(
    @Req() req: Request,
    @Param('id') id: string,
  ) {
    const auth = this.requestAuth.resolveTenant(req);
    requireRoles(auth.roles, ADMIN_ONLY_ROLES, '只有超级管理员可以删除初始化任务');
    return this.bootstrapService.deleteJob(id, auth.tenantId);
  }

  private assertLoopbackRequest(req: Request) {
    const candidates = [
      req.ip,
      req.socket?.remoteAddress,
      req.connection?.remoteAddress,
    ]
      .map((value) => String(value || '').trim())
      .filter(Boolean);
    const isLoopback = candidates.some((value) =>
      value === '127.0.0.1'
      || value === '::1'
      || value === '::ffff:127.0.0.1',
    );
    if (!isLoopback) {
      throw new ForbiddenException('Forbidden');
    }
  }
}
