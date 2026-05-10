import { InjectQueue } from '@nestjs/bull';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bull';
import { randomUUID } from 'crypto';
import { PrismaService } from '../common/prisma.service';

interface ResumeAuthPendingBootstrapJobsInput {
  tenantId: string;
  connectorId: string;
  bindingId: string;
}

@Injectable()
export class BootstrapRecoveryService {
  private readonly logger = new Logger(BootstrapRecoveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('bootstrap') private readonly bootstrapQueue: Queue,
  ) {}

  async enqueueBootstrapJob(jobId: string, status: string) {
    const queueJobId = randomUUID();
    const now = new Date();

    await this.prisma.bootstrapJob.update({
      where: { id: jobId },
      data: {
        status,
        currentStage: status,
        queueJobId,
        stageStartedAt: now,
        lastHeartbeatAt: now,
        stalledReason: null,
        lastError: null,
        completedAt: null,
      },
    });

    try {
      await this.bootstrapQueue.add(
        'process',
        { jobId, queueJobId },
        {
          jobId: queueJobId,
          removeOnComplete: 20,
          removeOnFail: 50,
        },
      );
    } catch (error: any) {
      const reason = `Bootstrap job enqueue failed: ${error.message}`;
      await this.prisma.bootstrapJob.update({
        where: { id: jobId },
        data: {
          stalledReason: reason,
          lastError: reason,
          lastHeartbeatAt: new Date(),
        },
      }).catch(() => undefined);
      throw error;
    }
  }

  async resumeAuthPendingBootstrapJobs(input: ResumeAuthPendingBootstrapJobsInput) {
    const binding = await this.prisma.authBinding.findFirst({
      where: {
        id: input.bindingId,
        tenantId: input.tenantId,
        connectorId: input.connectorId,
        status: 'active',
      },
      select: {
        id: true,
        ownerType: true,
        userId: true,
        sessionAssets: {
          where: { status: 'active' },
          select: { id: true },
          take: 1,
        },
      },
    });

    if (!binding) {
      return {
        matchedCount: 0,
        resumedCount: 0,
        skipped: true,
        reason: 'binding_not_found',
      };
    }

    if (binding.sessionAssets.length === 0) {
      return {
        matchedCount: 0,
        resumedCount: 0,
        skipped: true,
        reason: 'binding_not_ready',
      };
    }

    const where: Record<string, any> = {
      tenantId: input.tenantId,
      connectorId: input.connectorId,
      status: 'AUTH_PENDING',
    };

    if (binding.ownerType === 'user') {
      where.createdByUserId = binding.userId || null;
    }

    const jobs = await this.prisma.bootstrapJob.findMany({
      where,
      select: {
        id: true,
      },
      orderBy: {
        createdAt: 'asc',
      },
    });

    let resumedCount = 0;
    for (const job of jobs) {
      try {
        await this.enqueueBootstrapJob(job.id, 'AUTO_RECOVERING');
        resumedCount += 1;
      } catch (error: any) {
        this.logger.warn(`Failed to resume bootstrap job ${job.id} for binding ${binding.id}: ${error?.message || error}`);
      }
    }

    return {
      matchedCount: jobs.length,
      resumedCount,
      skipped: false,
    };
  }
}
