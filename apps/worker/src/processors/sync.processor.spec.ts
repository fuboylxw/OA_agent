jest.mock('@uniflow/agent-kernel', () => ({
  recordRuntimeDiagnostic: jest.fn(),
}));

import { AdapterFactory } from '@uniflow/oa-adapters';
import { SyncProcessor } from './sync.processor';

describe('SyncProcessor', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it('uses template-backed schema discovery for page-flow-only connectors', async () => {
    const connector = {
      id: 'connector-page-flow',
      tenantId: 'tenant-1',
      baseUrl: 'https://oa.example.com',
      authType: 'cookie',
      authConfig: {
        accessMode: 'direct_link',
        bootstrapMode: 'page_flow_only',
      },
      oaType: 'form-page',
      oaVendor: 'PageFlow',
      oaVersion: '2026.05',
      secretRef: null,
    };

    const template = {
      id: 'template-1',
      tenantId: 'tenant-1',
      connectorId: 'connector-page-flow',
      remoteProcessId: null,
      processCode: 'leave_apply',
      processName: '请假申请',
      processCategory: null,
      description: null,
      version: 1,
      status: 'published',
      falLevel: 'F0',
      sourceHash: 'hash-template-1',
      sourceVersion: 'runtime-v1',
      reviewStatus: 'approved',
      changeSummary: null,
      supersedesId: null,
      schema: {},
      rules: null,
      permissions: null,
      uiHints: {
        runtimeManifest: {
          version: 1,
          definition: {
            processCode: 'leave_apply',
            processName: '请假申请',
            accessMode: 'direct_link',
            sourceType: 'direct_link',
            platform: {
              entryUrl: 'https://sz.xpu.edu.cn/',
              jumpUrlTemplate: 'https://oa.example.com/workflow/new?templateId=leave_apply',
            },
          },
        },
      },
      lastSyncedAt: null,
      publishedAt: null,
      publishedBy: null,
      createdAt: new Date('2026-05-27T09:00:00.000Z'),
      updatedAt: new Date('2026-05-27T09:00:00.000Z'),
    };

    const prisma = {
      syncJob: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      syncCursor: {
        upsert: jest.fn(),
      },
      connector: {
        findUnique: jest.fn().mockResolvedValue(connector),
      },
      processTemplate: {
        findMany: jest.fn().mockResolvedValue([template]),
        create: jest.fn().mockResolvedValue({ id: 'template-2', version: 2 }),
        update: jest.fn().mockResolvedValue({}),
      },
      remoteProcess: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockResolvedValue({
          id: 'remote-1',
          sourceVersion: 'runtime-v1',
        }),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      submission: {
        findMany: jest.fn(),
        update: jest.fn(),
      },
      submissionEvent: {
        create: jest.fn(),
      },
      submissionStatus: {
        create: jest.fn(),
      },
      bootstrapJob: {
        findFirst: jest.fn(),
      },
    };

    const createAdapterSpy = jest.spyOn(AdapterFactory, 'createAdapter');
    const processor = new SyncProcessor(prisma as any);

    const result = await (processor as any).runSchemaSync({
      id: 'sync-1',
      tenantId: 'tenant-1',
      connectorId: 'connector-page-flow',
    });

    expect(createAdapterSpy).not.toHaveBeenCalled();
    expect(result).toEqual(expect.objectContaining({
      syncDomain: 'schema',
      discoveredFlows: 1,
      processedTemplates: 1,
    }));
    expect(prisma.remoteProcess.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        remoteProcessId: 'leave_apply',
        remoteProcessName: '请假申请',
        sourceVersion: 'runtime-v1',
      }),
    }));
  });

  it('falls back to adapter discovery for non-page-flow connectors', async () => {
    const connector = {
      id: 'connector-api',
      tenantId: 'tenant-1',
      baseUrl: 'https://oa.example.com',
      authType: 'cookie',
      authConfig: {
        accessMode: 'backend_api',
        loginPath: '/api/auth/login',
        username: 'tester',
        password: 'secret',
      },
      oaType: 'openapi',
      oaVendor: 'CookieSession',
      oaVersion: 'v1',
      secretRef: null,
    };

    const prisma = {
      syncJob: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      syncCursor: {
        upsert: jest.fn(),
      },
      connector: {
        findUnique: jest.fn().mockResolvedValue(connector),
      },
      processTemplate: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
      },
      remoteProcess: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockResolvedValue({
          id: 'remote-api-1',
          sourceVersion: 'live-v1',
        }),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      submission: {
        findMany: jest.fn(),
        update: jest.fn(),
      },
      submissionEvent: {
        create: jest.fn(),
      },
      submissionStatus: {
        create: jest.fn(),
      },
      bootstrapJob: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };

    const discover = jest.fn().mockResolvedValue({
      oaVendor: 'CookieSession',
      oaVersion: 'live-v1',
      oaType: 'openapi',
      authType: 'cookie',
      discoveredFlows: [
        {
          flowCode: 'expense_apply',
          flowName: 'Expense Apply',
          entryUrl: 'https://oa.example.com/forms',
          submitUrl: 'https://oa.example.com/api/applications',
          queryUrl: 'https://oa.example.com/api/applications/{id}',
        },
      ],
    });
    const createAdapterSpy = jest.spyOn(AdapterFactory, 'createAdapter').mockReturnValue({
      discover,
    } as any);
    const processor = new SyncProcessor(prisma as any);

    const result = await (processor as any).runSchemaSync({
      id: 'sync-2',
      tenantId: 'tenant-1',
      connectorId: 'connector-api',
    });

    expect(createAdapterSpy).toHaveBeenCalled();
    expect(discover).toHaveBeenCalled();
    expect(result).toEqual(expect.objectContaining({
      syncDomain: 'schema',
      discoveredFlows: 1,
      processedTemplates: 1,
    }));
  });
});
