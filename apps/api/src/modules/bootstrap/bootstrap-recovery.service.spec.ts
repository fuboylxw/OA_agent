import { Queue } from 'bull';
import { PrismaService } from '../common/prisma.service';
import { BootstrapRecoveryService } from './bootstrap-recovery.service';

describe('BootstrapRecoveryService', () => {
  let service: BootstrapRecoveryService;
  let prisma: any;
  let queue: Queue;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = {
      bootstrapJob: {
        update: jest.fn(),
        findMany: jest.fn(),
      },
      authBinding: {
        findFirst: jest.fn(),
      },
    };
    queue = {
      add: jest.fn(),
    } as unknown as Queue;
    service = new BootstrapRecoveryService(prisma as PrismaService, queue);
  });

  it('re-enqueues auth-pending bootstrap jobs when the binding has active assets', async () => {
    prisma.authBinding.findFirst.mockResolvedValue({
      id: 'binding-1',
      ownerType: 'user',
      userId: 'user-1',
      sessionAssets: [{ id: 'asset-1' }],
    });
    prisma.bootstrapJob.findMany.mockResolvedValue([
      { id: 'job-1' },
      { id: 'job-2' },
    ]);
    prisma.bootstrapJob.update.mockResolvedValue({});
    (queue.add as jest.Mock).mockResolvedValue({});

    const result = await service.resumeAuthPendingBootstrapJobs({
      tenantId: 'tenant-1',
      connectorId: 'connector-1',
      bindingId: 'binding-1',
    });

    expect(prisma.bootstrapJob.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        tenantId: 'tenant-1',
        connectorId: 'connector-1',
        status: 'AUTH_PENDING',
        createdByUserId: 'user-1',
      },
    }));
    expect(prisma.bootstrapJob.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'job-1' },
      data: expect.objectContaining({
        status: 'AUTO_RECOVERING',
        currentStage: 'AUTO_RECOVERING',
      }),
    }));
    expect(queue.add).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      matchedCount: 2,
      resumedCount: 2,
      skipped: false,
    });
  });

  it('does not resume jobs when the binding has no active assets', async () => {
    prisma.authBinding.findFirst.mockResolvedValue({
      id: 'binding-1',
      ownerType: 'user',
      userId: 'user-1',
      sessionAssets: [],
    });

    const result = await service.resumeAuthPendingBootstrapJobs({
      tenantId: 'tenant-1',
      connectorId: 'connector-1',
      bindingId: 'binding-1',
    });

    expect(prisma.bootstrapJob.findMany).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
    expect(result).toEqual({
      matchedCount: 0,
      resumedCount: 0,
      skipped: true,
      reason: 'binding_not_ready',
    });
  });
});
