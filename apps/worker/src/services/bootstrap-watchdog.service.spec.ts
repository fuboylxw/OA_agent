import {
  BOOTSTRAP_JOB_QUEUE_TIMEOUT_MS,
  BOOTSTRAP_JOB_STALL_THRESHOLD_MS,
} from '@uniflow/shared-types';
import { BootstrapWatchdogService } from './bootstrap-watchdog.service';

describe('BootstrapWatchdogService', () => {
  const buildService = () => {
    const prisma = {
      bootstrapJob: {
        update: jest.fn(),
      },
      bootstrapReport: {
        findFirst: jest.fn(),
      },
    };
    const queue = {
      getJob: jest.fn().mockResolvedValue({
        getState: jest.fn().mockResolvedValue('active'),
      }),
      add: jest.fn(),
    };
    return {
      prisma,
      queue,
      service: new BootstrapWatchdogService(prisma as any, queue as any),
    };
  };

  it('does not recover active jobs while the runtime probe can still be legitimately running', async () => {
    const { prisma, service } = buildService();
    const job = {
      id: 'bootstrap-job',
      name: 'generic bootstrap job',
      status: 'VALIDATING',
      currentStage: 'VALIDATING',
      queueJobId: 'queue-job',
      stageStartedAt: new Date(Date.now() - 60_000),
      lastHeartbeatAt: new Date(Date.now() - 60_000),
      updatedAt: new Date(Date.now() - 60_000),
      recoveryAttemptCount: 0,
      reconcileAttemptCount: 0,
    };

    await (service as any).inspectJob(job);

    expect(prisma.bootstrapJob.update).not.toHaveBeenCalled();
  });

  it('keeps bootstrap queue timeout above one runtime probe timeout', () => {
    expect(BOOTSTRAP_JOB_STALL_THRESHOLD_MS).toBeGreaterThan(300_000);
    expect(BOOTSTRAP_JOB_QUEUE_TIMEOUT_MS).toBeGreaterThan(BOOTSTRAP_JOB_STALL_THRESHOLD_MS);
  });
});
