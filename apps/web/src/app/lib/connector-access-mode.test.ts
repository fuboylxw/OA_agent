import {
  formatExecutionModes,
  resolveAccessModeFromAuthConfig,
  resolvePublishedAccessMode,
} from './connector-access-mode';

describe('connector-access-mode', () => {
  it('prefers url mode when executionModes exposes url', () => {
    expect(resolvePublishedAccessMode({
      uiHints: {
        executionModes: {
          submit: ['url'],
          queryStatus: ['url'],
        },
        pageFlowDefinition: {
          runtime: {
            networkSubmit: {
              url: 'https://oa.example.com/seeyon/save.do',
            },
          },
        },
      },
      authConfig: {
        accessMode: 'text_guide',
      },
    })).toBe('direct_link');
  });

  it('keeps text guide when the template explicitly marks text_guide source', () => {
    expect(resolvePublishedAccessMode({
      uiHints: {
        pageFlowSourceType: 'text_guide',
        pageFlowDefinition: {
          sourceType: 'text_guide',
        },
      },
    })).toBe('text_guide');
  });

  it('falls back to authConfig when only connector bootstrap metadata exists', () => {
    expect(resolvePublishedAccessMode({
      authConfig: {
        accessMode: 'direct_link',
        bootstrapMode: 'page_flow_only',
      },
    })).toBe('direct_link');
    expect(resolveAccessModeFromAuthConfig({
      bootstrapMode: 'api_only',
    })).toBe('backend_api');
    expect(resolveAccessModeFromAuthConfig({
      bootstrapMode: 'page_flow_only',
    })).toBeNull();
  });

  it('does not misclassify historical page_flow_only metadata as direct-link without url/runtime hints', () => {
    expect(resolvePublishedAccessMode({
      authConfig: {
        bootstrapMode: 'page_flow_only',
      },
    })).toBe('unknown');

    expect(resolvePublishedAccessMode({
      uiHints: {
        bootstrapMode: 'page_flow_only',
        pageFlowDefinition: {
          actions: {
            submit: {
              steps: [{ type: 'click', target: { kind: 'text', value: '提交' } }],
            },
          },
        },
      },
      authConfig: {
        bootstrapMode: 'page_flow_only',
      },
    })).toBe('text_guide');
  });

  it('formats execution modes with user-facing labels', () => {
    expect(formatExecutionModes({
      executionModes: {
        submit: ['url', 'api'],
        queryStatus: ['rpa'],
      },
    })).toBe('提交：URL 直达 / API；状态：浏览器自动化');
  });
});
