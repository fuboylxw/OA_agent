import { LegacyConnectorManifestMapper } from './legacy-connector-manifest.mapper';

describe('LegacyConnectorManifestMapper', () => {
  it('maps delegated auth and hybrid routing into a single manifest', () => {
    const mapper = new LegacyConnectorManifestMapper();

    const manifest = mapper.mapConnector({
      id: 'connector-1',
      authType: 'oauth2',
      authConfig: {
        delegatedAuth: {
          enabled: true,
          provider: 'sso',
        },
        platformConfig: {
          ticketBrokerUrl: 'https://broker.example.com/tickets',
        },
      },
      capability: {
        supportsCancel: true,
        supportsRealtimePerm: true,
      },
      bootstrapMode: 'hybrid',
    } as any);

    expect(manifest).toEqual(expect.objectContaining({
      provider: 'legacy-connector',
      targets: ['oa'],
      capabilities: expect.arrayContaining(['submit', 'queryStatus', 'cancel', 'permission.check']),
      authChoices: expect.arrayContaining([
        expect.objectContaining({ id: 'service', mode: 'service', interactive: false }),
        expect.objectContaining({ id: 'delegated', mode: 'user', interactive: true, callback: 'oauth2' }),
      ]),
      routes: expect.objectContaining({
        submit: ['api', 'vision'],
        queryStatus: ['api'],
      }),
    }));
  });

  it('prefers runtimeManifest routes over bootstrapMode fallback', () => {
    const mapper = new LegacyConnectorManifestMapper();

    const manifest = mapper.mapConnector({
      id: 'connector-2',
      authType: 'cookie',
      authConfig: {},
      bootstrapMode: 'page_flow_only',
      runtimeManifest: {
        version: 1,
        capabilities: {
          submit: ['url'],
          queryStatus: ['url'],
        },
      },
    } as any);

    expect(manifest.routes).toEqual(expect.objectContaining({
      submit: ['url'],
      queryStatus: ['url'],
    }));
  });

  it('maps explicit direct-link access mode to url routes when runtimeManifest is absent', () => {
    const mapper = new LegacyConnectorManifestMapper();

    const manifest = mapper.mapConnector({
      id: 'connector-3',
      authType: 'cookie',
      authConfig: {
        accessMode: 'direct_link',
        bootstrapMode: 'page_flow_only',
      },
    } as any);

    expect(manifest.routes).toEqual(expect.objectContaining({
      submit: ['url'],
      queryStatus: ['url'],
    }));
  });

  it('maps explicit text-guide access mode to vision routes when runtimeManifest is absent', () => {
    const mapper = new LegacyConnectorManifestMapper();

    const manifest = mapper.mapConnector({
      id: 'connector-4',
      authType: 'cookie',
      authConfig: {
        accessMode: 'text_guide',
        bootstrapMode: 'page_flow_only',
      },
    } as any);

    expect(manifest.routes).toEqual(expect.objectContaining({
      submit: ['vision'],
      queryStatus: ['vision'],
    }));
  });

  it('recovers url routes from historical page_flow_only metadata when uiHints already carry direct-link runtime signals', () => {
    const mapper = new LegacyConnectorManifestMapper();

    const manifest = mapper.mapConnector({
      id: 'connector-5',
      authType: 'cookie',
      authConfig: {
        bootstrapMode: 'page_flow_only',
      },
      uiHints: {
        pageFlowDefinition: {
          runtime: {
            networkSubmit: {
              url: 'https://oa.example.com/api/submit',
            },
          },
        },
      },
    } as any);

    expect(manifest.routes).toEqual(expect.objectContaining({
      submit: ['url'],
      queryStatus: ['url'],
    }));
  });
});
