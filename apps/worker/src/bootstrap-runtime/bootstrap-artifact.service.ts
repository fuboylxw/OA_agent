import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../services/prisma.service';
import type { BootstrapAgentName, BootstrapArtifactType } from './contracts/bootstrap-runtime.types';
import { SharedToolsService } from './tools/shared-tools.service';

@Injectable()
export class BootstrapArtifactService {
  private readonly logger = new Logger(BootstrapArtifactService.name);
  private missingTableLogged = false;

  constructor(
    @Inject('PrismaService') private readonly prisma: PrismaService,
    private readonly sharedTools: SharedToolsService,
  ) {}

  async createArtifact(input: {
    bootstrapJobId: string;
    roundNo?: number;
    artifactType: BootstrapArtifactType;
    artifactKey: string;
    producerAgent: BootstrapAgentName;
    status?: string;
    confidence?: number;
    content: Record<string, any>;
  }) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.bootstrapArtifact.updateMany({
          where: {
            bootstrapJobId: input.bootstrapJobId,
            artifactKey: input.artifactKey,
            status: 'active',
          },
          data: {
            status: 'archived',
          },
        });

        return tx.bootstrapArtifact.create({
          data: {
            bootstrapJobId: input.bootstrapJobId,
            roundNo: input.roundNo ?? 0,
            artifactType: input.artifactType,
            artifactKey: input.artifactKey,
            producerAgent: input.producerAgent,
            status: input.status || 'active',
            confidence: input.confidence,
            content: this.sharedTools.redactSensitiveData(input.content) as any,
          },
        });
      });
    } catch (error) {
      if (this.isMissingBootstrapArtifactsTableError(error)) {
        this.logMissingTableOnce();
        return null;
      }
      throw error;
    }
  }

  async listArtifacts(bootstrapJobId: string) {
    try {
      return await this.prisma.bootstrapArtifact.findMany({
        where: { bootstrapJobId },
        orderBy: [
          { roundNo: 'asc' },
          { createdAt: 'asc' },
        ],
      });
    } catch (error) {
      if (this.isMissingBootstrapArtifactsTableError(error)) {
        this.logMissingTableOnce();
        return [];
      }
      throw error;
    }
  }

  async findLatestArtifact(bootstrapJobId: string, artifactType: BootstrapArtifactType) {
    try {
      return await this.prisma.bootstrapArtifact.findFirst({
        where: { bootstrapJobId, artifactType },
        orderBy: [
          { roundNo: 'desc' },
          { createdAt: 'desc' },
        ],
      });
    } catch (error) {
      if (this.isMissingBootstrapArtifactsTableError(error)) {
        this.logMissingTableOnce();
        return null;
      }
      throw error;
    }
  }

  private isMissingBootstrapArtifactsTableError(error: unknown) {
    const candidate = error as { code?: string; meta?: { table?: string } } | null;
    return candidate?.code === 'P2021'
      && String(candidate?.meta?.table || '').includes('bootstrap_artifacts');
  }

  private logMissingTableOnce() {
    if (this.missingTableLogged) {
      return;
    }
    this.missingTableLogged = true;
    this.logger.warn('bootstrap_artifacts table is missing; artifact persistence is disabled for this worker runtime');
  }
}
