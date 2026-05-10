import 'reflect-metadata';
import { BootstrapController } from './bootstrap.controller';
import { IS_PUBLIC_KEY } from '../common/public.decorator';

describe('BootstrapController', () => {
  const bootstrapRuntimeProbeValidationService = {
    validateRuntime: jest.fn(),
  };
  const bootstrapService = {
    createJob: jest.fn(),
    reactivate: jest.fn(),
  };
  const requestAuth = {
    resolveUser: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('marks internal runtime validation as public for loopback worker calls', () => {
    const isPublic = Reflect.getMetadata(
      IS_PUBLIC_KEY,
      BootstrapController.prototype.validateRuntimeInternal,
    );

    expect(isPublic).toBe(true);
  });

  it('passes the authenticated userId into bootstrap creation', async () => {
    const controller = new BootstrapController(
      bootstrapRuntimeProbeValidationService as any,
      bootstrapService as any,
      requestAuth as any,
    );
    requestAuth.resolveUser.mockResolvedValue({
      tenantId: 'tenant-1',
      userId: 'user-1',
      roles: ['admin'],
    });
    bootstrapService.createJob.mockResolvedValue({ id: 'job-1' });

    await controller.createJob({} as any, {
      tenantId: 'tenant-1',
      oaUrl: 'https://oa.example.com',
      identityScope: 'both',
      accessMode: 'direct_link',
      pageFlowContent: 'test',
    } as any);

    expect(bootstrapService.createJob).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-1',
      createdByUserId: 'user-1',
    }));
  });

  it('passes the authenticated userId into bootstrap reactivation', async () => {
    const controller = new BootstrapController(
      bootstrapRuntimeProbeValidationService as any,
      bootstrapService as any,
      requestAuth as any,
    );
    requestAuth.resolveUser.mockResolvedValue({
      tenantId: 'tenant-1',
      userId: 'user-2',
      roles: ['admin'],
    });
    bootstrapService.reactivate.mockResolvedValue({ jobId: 'job-1', status: 'CREATED' });

    await controller.reactivate({} as any, 'job-1', {
      mode: 'reuse',
    } as any);

    expect(bootstrapService.reactivate).toHaveBeenCalledWith(
      'job-1',
      'tenant-1',
      'reuse',
      expect.any(Object),
      { userId: 'user-2' },
    );
  });

  it('returns structured probe failures instead of leaking raw internal runtime errors', async () => {
    const controller = new BootstrapController(
      bootstrapRuntimeProbeValidationService as any,
      bootstrapService as any,
      requestAuth as any,
    );
    const req = {
      ip: '127.0.0.1',
      socket: { remoteAddress: '127.0.0.1' },
      connection: { remoteAddress: '127.0.0.1' },
    } as any;
    bootstrapRuntimeProbeValidationService.validateRuntime.mockResolvedValue({
      status: 'failed',
      overall: 'failed',
      checkedMode: 'system_submit_probe',
      checkedAt: '2026-05-05T00:00:00.000Z',
      reason: '系统自动试跑失败：Synthetic runtime failure',
      failureType: 'unknown',
      repairable: false,
      endpointChecks: [
        {
          endpointName: '请假申请 submit',
          category: 'submit',
          method: 'RPA',
          path: 'inline://leave_request/submit',
          status: 'failed',
          checkedWith: 'system_submit_probe',
          reachable: false,
          usable: false,
          reason: 'Synthetic runtime failure',
        },
      ],
    });

    const result = await controller.validateRuntimeInternal(req, {
      tenantId: 'tenant-1',
      processCode: 'leave_request',
      processName: '请假申请',
      uiHints: {},
      accessMode: 'page_flow',
    });

    expect(result).toEqual(expect.objectContaining({
      status: 'failed',
      overall: 'failed',
      reason: '系统自动试跑失败：Synthetic runtime failure',
      failureType: 'unknown',
    }));
  });
});
