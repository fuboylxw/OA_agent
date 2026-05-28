import { Module, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import { ConnectorController } from '../src/modules/connector/connector.controller';
import { ConnectorService } from '../src/modules/connector/connector.service';
import { RequestAuthService } from '../src/modules/common/request-auth.service';
import { AuthBindingService } from '../src/modules/auth-binding/auth-binding.service';

@Module({
  controllers: [ConnectorController],
  providers: [
    {
      provide: ConnectorService,
      useValue: {
        create: jest.fn(),
        list: jest.fn(),
        get: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        healthCheck: jest.fn(),
      },
    },
    {
      provide: RequestAuthService,
      useValue: {
        resolveTenant: jest.fn().mockReturnValue({
          tenantId: 'tenant-1',
          roles: [],
          source: 'request',
        }),
      },
    },
    {
      provide: AuthBindingService,
      useValue: {
        beginDelegatedAuth: jest.fn(),
        getDelegatedAuthStatus: jest.fn(),
        completeDelegatedAuth: jest.fn(),
      },
    },
  ],
})
class ConnectorHttpTestModule {}

describe('Connector HTTP E2E', () => {
  let app: INestApplication;
  let httpApp: any;
  let connectorService: jest.Mocked<ConnectorService>;
  let requestAuth: { resolveTenant: jest.Mock };

  function mockAuth(roles: string[]) {
    requestAuth.resolveTenant.mockReturnValue({
      tenantId: 'tenant-1',
      roles,
      source: 'request',
    });
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [ConnectorHttpTestModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.setGlobalPrefix('api/v1');
    await app.init();

    httpApp = app.getHttpAdapter().getInstance();
    connectorService = moduleFixture.get(ConnectorService);
    requestAuth = moduleFixture.get(RequestAuthService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockAuth(['admin']);
  });

  it('rejects direct connector creation and points callers to initialization center', async () => {
    await request(httpApp)
      .post('/api/v1/connectors')
      .send({
        name: 'O2OA Connector',
        identityScope: 'both',
        oaType: 'openapi',
        oaVendor: 'o2oa',
        oaVersion: 'v8',
        baseUrl: 'https://oa.example.com',
        authType: 'apikey',
        authConfig: {
          tokenField: 'x-token',
          secretProvider: 'env',
          secretPath: 'OA_SECRET_JSON',
        },
        healthCheckUrl: 'https://oa.example.com/health',
        oclLevel: 'OCL4',
        falLevel: 'F2',
      })
      .expect(400)
      .expect(({ body }) => {
        expect(body.message).toBe('请在初始化中心创建连接器');
      });

    expect(connectorService.create).not.toHaveBeenCalled();

    await request(httpApp)
      .post('/api/v1/connectors')
      .send({
        name: 'Broken Connector',
        identityScope: 'both',
        oaType: 'invalid-type',
        baseUrl: 'not-a-url',
        authType: 'apikey',
        authConfig: {},
        oclLevel: 'OCL4',
      })
      .expect(400);
  });

  it('routes update and health-check requests correctly', async () => {
    connectorService.update.mockResolvedValue({
      id: 'connector-1',
      status: 'active',
      oaType: 'hybrid',
    } as any);
    connectorService.healthCheck.mockResolvedValue({
      healthy: true,
      latency: 123,
    } as any);

    await request(httpApp)
      .put('/api/v1/connectors/connector-1')
      .send({
        oaType: 'hybrid',
        authType: 'cookie',
        authConfig: {
          cookieName: 'SESSION',
        },
        oclLevel: 'OCL5',
        status: 'active',
      })
      .expect(200)
      .expect(({ body }) => {
        expect(body.oaType).toBe('hybrid');
      });

    await request(httpApp)
      .post('/api/v1/connectors/connector-1/health-check')
      .expect(201)
      .expect(({ body }) => {
        expect(body.healthy).toBe(true);
      });

    expect(connectorService.update).toHaveBeenCalledWith('connector-1', 'tenant-1', {
      oaType: 'hybrid',
      authType: 'cookie',
      authConfig: {
        cookieName: 'SESSION',
      },
      oclLevel: 'OCL5',
      status: 'active',
    });
    expect(connectorService.healthCheck).toHaveBeenCalledWith('connector-1', 'tenant-1');
  });

  it('allows flow managers to read connectors but blocks management writes', async () => {
    connectorService.list.mockResolvedValue([{ id: 'connector-1' }] as any);
    connectorService.get.mockResolvedValue({ id: 'connector-1' } as any);
    mockAuth(['flow_manager']);

    await request(httpApp)
      .get('/api/v1/connectors')
      .query({ tenantId: 'tenant-1' })
      .expect(200);

    await request(httpApp)
      .get('/api/v1/connectors/connector-1')
      .expect(200);

    await request(httpApp)
      .post('/api/v1/connectors')
      .send({
        name: 'Blocked',
        identityScope: 'both',
        oaType: 'openapi',
        baseUrl: 'https://oa.example.com',
        authType: 'apikey',
        authConfig: {},
        oclLevel: 'OCL4',
      })
      .expect(403);

    expect(connectorService.list).toHaveBeenCalledWith('tenant-1');
    expect(connectorService.get).toHaveBeenCalledWith('connector-1', 'tenant-1');
    expect(connectorService.create).not.toHaveBeenCalled();
  });

  it('blocks regular users from reading connectors', async () => {
    mockAuth(['user']);

    await request(httpApp)
      .get('/api/v1/connectors')
      .query({ tenantId: 'tenant-1' })
      .expect(403);

    await request(httpApp)
      .get('/api/v1/connectors/connector-1')
      .expect(403);

    expect(connectorService.list).not.toHaveBeenCalled();
    expect(connectorService.get).not.toHaveBeenCalled();
  });
});
