import axios from 'axios';
import { UrlNetworkSubmitService } from './url-network-submit.service';

jest.mock('axios');

describe('UrlNetworkSubmitService', () => {
  const mockedAxios = axios as jest.Mocked<typeof axios>;
  const GENERIC_TEXT_PROCESS_CODE = 'generic_text_apply';
  const GENERIC_TEXT_PROCESS_NAME = 'Generic Text Apply';
  const GENERIC_TEXT_FIELD_KEY = 'field_1';
  const GENERIC_TEXT_FIELD_LABEL = '事项说明';
  const GENERIC_TEXT_FIELD_REQUEST_NAME = 'field0004';
  const GENERIC_TEXT_FIELD_TARGET_ID = 'field0004_id';
  const GENERIC_TEXT_VALUE_A = '通用说明A';
  const GENERIC_TEXT_VALUE_B = '通用说明B';
  const GENERIC_CHOICE_PROCESS_CODE = 'generic_choice_apply';
  const GENERIC_CHOICE_PROCESS_NAME = 'Generic Choice Apply';
  const GENERIC_CHOICE_FIELD_KEY = 'choice_types';
  const GENERIC_CHOICE_FIELD_LABEL = '选项组';
  const GENERIC_CHOICE_OPTION_A = '选项甲';
  const GENERIC_CHOICE_OPTION_B = '选项乙';
  const GENERIC_CHOICE_REQUEST_FIELD_A = 'field0091';
  const GENERIC_CHOICE_REQUEST_FIELD_B = 'field0092';
  const GENERIC_CHOICE_TARGET_ID_A = 'field0091_id';
  const GENERIC_CHOICE_TARGET_ID_B = 'field0092_id';
  const GENERIC_ATTACHMENT_PROCESS_CODE = 'generic_attachment_apply';
  const GENERIC_ATTACHMENT_PROCESS_NAME = 'Generic Attachment Apply';
  const GENERIC_ATTACHMENT_FIELD_KEY = 'fileSummary';
  const GENERIC_ATTACHMENT_FIELD_LABEL = '材料说明';
  const GENERIC_ATTACHMENT_REQUEST_FIELD = 'field0088';
  const GENERIC_ATTACHMENT_TARGET_ID = 'field0088_id';
  const GENERIC_ATTACHMENT_VALUE = '测试材料1份';
  const GENERIC_ATTACHMENT_VALUE_ALT = '合同文本 2份';

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('preserves browser preflight failure evidence instead of continuing with an empty network target', async () => {
    const request = jest.fn();
    mockedAxios.create.mockReturnValue({
      request,
    } as any);
    const runtime = {
      run: jest.fn().mockResolvedValue({
        success: false,
        errorMessage: 'Browser step timed out after 30000ms: index=3, type=evaluate',
        sessionId: 'browser-timeout-1',
        provider: 'playwright',
        requestedProvider: 'playwright',
        snapshots: [{
          snapshotId: 'snapshot-timeout',
          title: 'Generic Form',
          url: 'https://oa.example.com/form/generic',
        }],
        finalSnapshot: {
          snapshotId: 'snapshot-timeout',
          title: 'Generic Form',
          url: 'https://oa.example.com/form/generic',
          forms: [{ id: 'form-1' }],
          regions: [{ id: 'main', role: 'main' }],
          dialogs: [],
          interactiveElements: [],
        },
        executedSteps: [
          {
            index: 0,
            type: 'goto',
            status: 'executed',
          },
          {
            index: 3,
            type: 'evaluate',
            status: 'failed',
            description: '捕获提交请求',
            errorMessage: 'Browser step timed out after 30000ms: index=3, type=evaluate',
          },
        ],
        extractedValues: {
          fieldFailures: {
            field_1: {
              failureType: 'probe_timeout',
              reason: 'Browser step timed out after 30000ms: index=3, type=evaluate',
            },
          },
        },
        warnings: [],
      }),
    };
    const service = new UrlNetworkSubmitService(runtime as any);

    const error = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'generic_apply',
      processName: 'Generic Apply',
      payload: {
        formData: {
          field_1: '测试',
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {},
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic',
        },
        runtime: {
          browserProvider: 'playwright',
          preflight: {
            steps: [
              { type: 'goto', value: 'https://oa.example.com/form/generic' },
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitBodyMode}}',
            body: {
              source: 'preflight.submitFields',
            },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'generic_apply',
          processName: 'Generic Apply',
          definition: {
            processCode: 'generic_apply',
            processName: 'Generic Apply',
          },
        },
      } as any,
    }).catch((caught) => caught);

    expect(error).toEqual(expect.objectContaining({
      name: 'UrlNetworkExecutionError',
      message: 'Browser step timed out after 30000ms: index=3, type=evaluate',
      diagnostics: expect.objectContaining({
        errorMessage: 'Browser step timed out after 30000ms: index=3, type=evaluate',
        preflight: expect.objectContaining({
          executedSteps: expect.arrayContaining([
            expect.objectContaining({
              index: 3,
              type: 'evaluate',
              status: 'failed',
            }),
          ]),
          finalSnapshot: expect.objectContaining({
            snapshotId: 'snapshot-timeout',
            forms: expect.arrayContaining([
              expect.objectContaining({
                id: 'form-1',
              }),
            ]),
            interactiveElements: [],
          }),
        }),
      }),
    }));
    expect(request).not.toHaveBeenCalled();
  });

  it('retains full preflight finalSnapshot structure for downstream runtime probing when browser preflight fails', async () => {
    const request = jest.fn();
    mockedAxios.create.mockReturnValue({
      request,
    } as any);
    const runtime = {
      run: jest.fn().mockResolvedValue({
        success: false,
        errorMessage: 'Locator is not a native <select> element and no matching selectable option could be resolved',
        sessionId: 'browser-choice-1',
        provider: 'playwright',
        requestedProvider: 'playwright',
        snapshots: [{
          snapshotId: 'snapshot-choice-1',
          title: 'Seal Form',
          url: 'https://oa.example.com/form/seal',
        }],
        finalSnapshot: {
          snapshotId: 'snapshot-choice-1',
          title: 'Seal Form',
          url: 'https://oa.example.com/form/seal',
          forms: [{
            id: 'form-main',
            name: 'Seal Form',
            fieldRefs: ['e74'],
            fields: [{
              ref: 'e74',
              label: '用印类型',
              fieldKey: 'field_3',
              required: true,
            }],
          }],
          regions: [{
            id: 'main',
            role: 'main',
            name: '主操作区',
            summary: '用于填写表单',
            elementRefs: ['e74'],
          }],
          dialogs: [],
          interactiveElements: [{
            ref: 'e74',
            role: 'checkbox',
            label: '用印类型',
            fieldKey: 'field_3',
            selector: '#seal-type',
            regionId: 'main',
            targetHints: [{
              kind: 'url',
              label: 'scope:frame',
              value: 'https://oa.example.com/form/seal-frame',
            }],
          }],
        },
        executedSteps: [{
          index: 5,
          type: 'select',
          status: 'failed',
          fieldKey: 'field_3',
          targetKind: 'element_ref',
          description: '勾选 用印类型',
          errorMessage: 'Locator is not a native <select> element and no matching selectable option could be resolved',
        }],
        extractedValues: {
          fieldProbeAttempts: [{
            fieldKey: 'field_3',
            elementRef: 'e74',
            protocol: 'choice_click',
            success: false,
          }],
        },
        warnings: [],
      }),
    };
    const service = new UrlNetworkSubmitService(runtime as any);

    const error = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_CHOICE_PROCESS_CODE,
      processName: GENERIC_CHOICE_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_CHOICE_FIELD_KEY]: `${GENERIC_CHOICE_OPTION_A}、${GENERIC_CHOICE_OPTION_B}`,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {},
        ticket: {
          jumpUrl: 'https://oa.example.com/form/seal',
        },
        runtime: {
          browserProvider: 'playwright',
          preflight: {
            steps: [
              { type: 'goto', value: 'https://oa.example.com/form/seal' },
              { type: 'select', fieldKey: 'field_3', target: { kind: 'element_ref', value: 'e74' } },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_CHOICE_PROCESS_CODE,
          processName: GENERIC_CHOICE_PROCESS_NAME,
          definition: {
            processCode: GENERIC_CHOICE_PROCESS_CODE,
            processName: GENERIC_CHOICE_PROCESS_NAME,
          },
        },
      } as any,
    }).catch((caught) => caught);

    expect(error).toEqual(expect.objectContaining({
      diagnostics: expect.objectContaining({
        preflight: expect.objectContaining({
          finalSnapshot: expect.objectContaining({
            snapshotId: 'snapshot-choice-1',
            interactiveElements: expect.arrayContaining([
              expect.objectContaining({
                ref: 'e74',
                role: 'checkbox',
                fieldKey: 'field_3',
                selector: '#seal-type',
                targetHints: expect.arrayContaining([
                  expect.objectContaining({
                    kind: 'url',
                    label: 'scope:frame',
                    value: 'https://oa.example.com/form/seal-frame',
                  }),
                ]),
              }),
            ]),
            forms: expect.arrayContaining([
              expect.objectContaining({
                id: 'form-main',
              }),
            ]),
            regions: expect.arrayContaining([
              expect.objectContaining({
                id: 'main',
              }),
            ]),
          }),
        }),
      }),
    }));
    expect(request).not.toHaveBeenCalled();
  });

  it('builds a server-side submit request from jumpUrl session and preflight extracted values', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        ok: true,
        data: {
          requestNo: 'REQ-1001',
        },
        message: '提交成功',
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const runtime = {
      run: jest.fn().mockResolvedValue({
        success: true,
        sessionId: 'browser-1',
        provider: 'playwright',
        requestedProvider: 'playwright',
        snapshots: [{
          snapshotId: 'snapshot-1',
          title: 'Leave Form',
          url: 'https://oa.example.com/form/leave',
        }],
        extractedValues: {
          csrfToken: 'csrf-001',
          workflowId: 'wf-888',
        },
      }),
    };
    const service = new UrlNetworkSubmitService(runtime as any);

    const result = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'leave_apply',
      processName: 'Leave Apply',
      payload: {
        formData: {
          days: 3,
          reason: 'annual leave',
        },
        idempotencyKey: 'idem-1',
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          sessionCookie: 'SESSION=abc123',
          platformConfig: {
            cookieOrigin: 'https://oa.example.com',
          },
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/leave',
          ticket: 'ticket-1',
          headers: {
            'x-platform-ticket': 'ticket-header',
          },
        },
        runtime: {
          browserProvider: 'playwright',
          preflight: {
            steps: [
              { type: 'extract', selector: 'input[name=\"csrf\"]', fieldKey: 'csrfToken' },
            ],
          },
          networkSubmit: {
            url: 'https://oa.example.com/api/leave/submit',
            method: 'POST',
            headers: {
              'x-csrf-token': { source: 'preflight.csrfToken' },
            },
            body: {
              workflowId: { source: 'preflight.workflowId' },
              days: { source: 'formData.days', transform: 'toNumber' },
              reason: { source: 'formData.reason' },
              jumpUrl: '{{jumpUrl}}',
              ticket: '{{ticket}}',
            },
            responseMapping: {
              successPath: 'ok',
              successValue: true,
              submissionIdPath: 'data.requestNo',
              messagePath: 'message',
            },
          },
          timeoutMs: 12000,
        },
        navigation: {},
        pageFlow: {
          processCode: 'leave_apply',
          processName: 'Leave Apply',
          definition: {
            processCode: 'leave_apply',
            processName: 'Leave Apply',
          },
        },
      } as any,
    });

    expect(runtime.run).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'POST',
      url: 'https://oa.example.com/api/leave/submit',
      timeout: 12000,
      headers: expect.objectContaining({
        Cookie: 'SESSION=abc123',
        'x-csrf-token': 'csrf-001',
        'x-platform-ticket': 'ticket-header',
        'Content-Type': 'application/json',
      }),
      data: {
        workflowId: 'wf-888',
        days: 3,
        reason: 'annual leave',
        jumpUrl: 'https://oa.example.com/form/leave',
        ticket: 'ticket-1',
      },
    }));
    expect(result.submitResult).toMatchObject({
      success: true,
      submissionId: 'REQ-1001',
    });
    expect(result.submitResult?.metadata?.completionKind).toBeUndefined();
    expect(result.submitResult?.metadata?.request?.completionKind).toBeUndefined();
    expect(result.summary).toBe('提交成功');
    expect(result.artifactRefs).toEqual([
      {
        id: 'snapshot-1',
        kind: 'page_snapshot',
        summary: 'Leave Form @ https://oa.example.com/form/leave',
      },
    ]);
  });

  it('supports form-mode status requests without preflight', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        data: {
          status: 'APPROVED',
        },
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const runtime = {
      run: jest.fn(),
    };
    const service = new UrlNetworkSubmitService(runtime as any);

    const result = await service.execute({
      action: 'queryStatus',
      connectorId: 'connector-1',
      processCode: 'leave_apply',
      processName: 'Leave Apply',
      payload: {
        submissionId: 'REQ-1001',
      },
      context: {
        path: 'url',
        action: 'queryStatus',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/leave',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'goto', value: 'https://oa.example.com/form/leave' },
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkStatus: {
            url: 'https://oa.example.com/api/leave/status',
            method: 'POST',
            bodyMode: 'form',
            body: {
              requestNo: { source: 'submissionId' },
            },
            responseMapping: {
              statusPath: 'data.status',
            },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'leave_apply',
          processName: 'Leave Apply',
          definition: {
            processCode: 'leave_apply',
            processName: 'Leave Apply',
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'POST',
      url: 'https://oa.example.com/api/leave/status',
      headers: expect.objectContaining({
        Cookie: 'SESSION=abc123',
        'Content-Type': 'application/x-www-form-urlencoded',
      }),
      data: 'requestNo=REQ-1001',
    }));
    expect(result.statusResult).toMatchObject({
      status: 'APPROVED',
    });
    expect(runtime.run).not.toHaveBeenCalled();
  });

  it('uses queryStatus action steps as preflight when query runtime needs browser-derived values', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        data: {
          status: 'DRAFT_SAVED',
        },
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const runtime = {
      run: jest.fn().mockResolvedValue({
        success: true,
        sessionId: 'browser-query-1',
        provider: 'playwright',
        requestedProvider: 'playwright',
        snapshots: [{
          snapshotId: 'snapshot-query-1',
          title: 'Leave Query',
          url: 'https://oa.example.com/form/leave/query',
        }],
        extractedValues: {
          csrfToken: 'csrf-query-1',
        },
      }),
    };
    const service = new UrlNetworkSubmitService(runtime as any);

    const result = await service.execute({
      action: 'queryStatus',
      connectorId: 'connector-1',
      processCode: 'leave_apply',
      processName: 'Leave Apply',
      payload: {
        submissionId: 'REQ-1001',
      },
      context: {
        path: 'url',
        action: 'queryStatus',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/leave',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'goto', value: 'https://oa.example.com/form/leave' },
            ],
          },
          networkStatus: {
            url: 'https://oa.example.com/api/leave/status',
            method: 'POST',
            headers: {
              'x-csrf-token': { source: 'preflight.csrfToken' },
            },
            bodyMode: 'form',
            body: {
              requestNo: { source: 'submissionId' },
            },
            responseMapping: {
              statusPath: 'data.status',
            },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'leave_apply',
          processName: 'Leave Apply',
          definition: {
            processCode: 'leave_apply',
            processName: 'Leave Apply',
            actions: {
              queryStatus: {
                steps: [
                  { type: 'goto', value: 'https://oa.example.com/form/leave/query' },
                  { type: 'extract', selector: 'meta[name=\"csrf-token\"]', fieldKey: 'csrfToken' },
                ],
              },
            },
          },
        },
      } as any,
    });

    expect(runtime.run).toHaveBeenCalledTimes(1);
    expect(runtime.run).toHaveBeenCalledWith(expect.objectContaining({
      action: 'queryStatus',
      flow: expect.objectContaining({
        actions: {
          queryStatus: {
            steps: [
              { type: 'goto', value: 'https://oa.example.com/form/leave/query' },
              { type: 'extract', selector: 'meta[name=\"csrf-token\"]', fieldKey: 'csrfToken' },
            ],
          },
        },
      }),
    }));
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'POST',
      url: 'https://oa.example.com/api/leave/status',
      headers: expect.objectContaining({
        Cookie: 'SESSION=abc123',
        'x-csrf-token': 'csrf-query-1',
        'Content-Type': 'application/x-www-form-urlencoded',
      }),
      data: 'requestNo=REQ-1001',
    }));
    expect(result.statusResult).toMatchObject({
      status: 'DRAFT_SAVED',
    });
  });

  it('derives Cookie header from storageState when no sessionCookie is set', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        ok: true,
        data: {
          requestNo: 'REQ-2002',
        },
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn(),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'leave_apply',
      processName: 'Leave Apply',
      payload: {
        formData: {},
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          platformConfig: {
            cookieOrigin: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=newColl',
            storageState: {
              cookies: [
                {
                  name: 'JSESSIONID',
                  value: 'oa-session',
                  domain: 'oa2023.xpu.edu.cn',
                  path: '/',
                },
                {
                  name: 'PORTAL',
                  value: 'portal-session',
                  domain: 'sz.xpu.edu.cn',
                  path: '/',
                },
              ],
              origins: [],
            },
          },
        },
        ticket: {
          jumpUrl: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=newColl',
        },
        runtime: {
          networkSubmit: {
            url: 'https://oa2023.xpu.edu.cn/seeyon/rest/leave/submit',
            method: 'POST',
            responseMapping: {
              successPath: 'ok',
              successValue: true,
              submissionIdPath: 'data.requestNo',
            },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'leave_apply',
          processName: 'Leave Apply',
          definition: {
            processCode: 'leave_apply',
            processName: 'Leave Apply',
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      headers: expect.objectContaining({
        Cookie: 'JSESSIONID=oa-session',
      }),
    }));
  });

  it('does not treat submit as success when no submission id can be derived', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        ok: true,
        message: 'draft saved',
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn(),
    } as any);

    const result = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'leave_apply',
      processName: 'Leave Apply',
      payload: {
        formData: {},
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {},
        ticket: {},
        runtime: {
          networkSubmit: {
            url: 'https://oa.example.com/api/leave/submit',
            method: 'POST',
            responseMapping: {
              successPath: 'ok',
              successValue: true,
              messagePath: 'message',
            },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'leave_apply',
          processName: 'Leave Apply',
          definition: {
            processCode: 'leave_apply',
            processName: 'Leave Apply',
          },
        },
      } as any,
    });

    expect(result.submitResult).toMatchObject({
      success: true,
    });

    const serviceWithoutSuccessPath = new UrlNetworkSubmitService({
      run: jest.fn(),
    } as any);
    mockedAxios.create.mockReturnValue({
      request,
    } as any);
    const strictResult = await serviceWithoutSuccessPath.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'leave_apply',
      processName: 'Leave Apply',
      payload: {
        formData: {},
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {},
        ticket: {},
        runtime: {
          networkSubmit: {
            url: 'https://oa.example.com/api/leave/submit',
            method: 'POST',
            responseMapping: {
              messagePath: 'message',
            },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'leave_apply',
          processName: 'Leave Apply',
          definition: {
            processCode: 'leave_apply',
            processName: 'Leave Apply',
          },
        },
      } as any,
    });

    expect(strictResult.submitResult).toMatchObject({
      success: false,
      errorMessage: 'draft saved',
    });
  });

  it('supports draft-style submit requests when the business response exposes a record id', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        result: 'ok',
        data: {
          requestId: 'REQ-DRAFT-2001',
        },
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          csrfToken: '',
          saveDraft: {
            action: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              _json_params: '{"demo":true}',
            },
          },
        },
      }),
    } as any);

    const result = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {},
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          sessionCookie: 'JSESSIONID=oa-session',
        },
        ticket: {
          jumpUrl: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=newColl',
        },
        runtime: {
          preflight: {
            steps: [
              {
                type: 'evaluate',
                script: 'return {};',
              },
            ],
          },
          networkSubmit: {
            url: '{{preflight.saveDraft.action}}',
            method: '{{preflight.saveDraft.method}}',
            bodyMode: '{{preflight.saveDraft.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.saveDraft.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'POST',
      url: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=saveDraft',
      headers: expect.objectContaining({
        Cookie: 'JSESSIONID=oa-session',
        'Content-Type': 'application/x-www-form-urlencoded',
      }),
      data: '_json_params=%7B%22demo%22%3Atrue%7D',
    }));
    expect(result.submitResult).toMatchObject({
      success: true,
    });
    expect(result.summary).toBe(`${GENERIC_TEXT_PROCESS_NAME} draft saved through URL network runtime`);
  });

  it('extracts business record ids from terminal draft callback responses', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: '<script type="text/javascript">parent.endSaveDraft(\'6712410614519317545\',\'5424141331447696423\',\'-2945069562001144133\',\'登记-云上校园-2026-05-20\')</script>',
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/collaboration.do?method=saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {},
            terminalLike: true,
          },
        },
      }),
    } as any);

    const result = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {},
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          sessionCookie: 'JSESSIONID=oa-session',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/collaboration.do?method=newColl',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
          },
        },
      } as any,
    });

    expect(result.submitResult).toEqual(expect.objectContaining({
      success: true,
    }));
    expect(result.submitResult?.metadata).toEqual(expect.objectContaining({
      completionKind: 'draft',
      request: expect.objectContaining({
        completionKind: 'draft',
      }),
      businessTruth: expect.objectContaining({
        status: 'positive',
        signals: expect.arrayContaining(['response.terminalBusinessRecordId']),
      }),
      businessRecordIds: expect.arrayContaining(['6712410614519317545', '5424141331447696423', '-2945069562001144133']),
    }));
  });

  it('patches captured form payloads from field-level request mappings before URL submit', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        ok: true,
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/seal/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              CSRFTOKEN: 'csrf-001',
              _json_params: JSON.stringify({
                colMainData: {
                  subject: GENERIC_ATTACHMENT_PROCESS_NAME,
                },
              }),
            },
          },
          filledFields: {
            [GENERIC_ATTACHMENT_FIELD_LABEL]: false,
          },
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_ATTACHMENT_PROCESS_CODE,
      processName: GENERIC_ATTACHMENT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_ATTACHMENT_FIELD_KEY]: GENERIC_ATTACHMENT_VALUE,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/attachment/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_ATTACHMENT_PROCESS_CODE,
          processName: GENERIC_ATTACHMENT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_ATTACHMENT_PROCESS_CODE,
            processName: GENERIC_ATTACHMENT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_ATTACHMENT_FIELD_KEY,
                label: GENERIC_ATTACHMENT_FIELD_LABEL,
                type: 'textarea',
                required: true,
                requestPatches: [
                  {
                    scope: 'body',
                    path: '_json_params.colMainData.fileSummary',
                  },
                ],
              },
            ],
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'POST',
      url: 'https://oa.example.com/form/seal/saveDraft',
    }));

    const data = String(request.mock.calls[0][0].data);
    expect(decodeURIComponent(data)).toContain(`"fileSummary":"${GENERIC_ATTACHMENT_VALUE}"`);
  });

  it('inherits captured ajax request headers for URL runtime replay while dropping hop-by-hop headers', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        success: true,
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/seal/saveDraft',
            method: 'post',
            bodyMode: 'json',
            fields: {
              formId: 'form-001',
            },
          },
          submitRequestHeaders: {
            'content-type': 'application/json;charset=UTF-8',
            'x-requested-with': 'XMLHttpRequest',
            host: 'oa.example.com',
            'content-length': '123',
          },
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'seal_apply',
      processName: '用印申请',
      payload: {
        formData: {},
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/seal/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'seal_apply',
          processName: '用印申请',
          definition: {
            processCode: 'seal_apply',
            processName: '用印申请',
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'POST',
      url: 'https://oa.example.com/form/seal/saveDraft',
      headers: expect.objectContaining({
        Cookie: 'SESSION=abc123',
        'content-type': 'application/json;charset=UTF-8',
        'x-requested-with': 'XMLHttpRequest',
      }),
      data: {
        formId: 'form-001',
      },
    }));
    expect(request.mock.calls[0][0].headers.host).toBeUndefined();
    expect(request.mock.calls[0][0].headers['content-length']).toBeUndefined();
  });

  it('resolves relative captured submit targets against the current jumpUrl before axios executes', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        ok: true,
        data: {
          requestNo: 'REQ-REL-1',
        },
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: '/seeyon/ajax.do?method=process&token=abc',
            method: 'post',
            bodyMode: 'form',
            origin: 'https://oa2023.xpu.edu.cn',
            fields: {
              managerMethod: 'saveDraft',
            },
          },
          submitOrigin: 'https://oa2023.xpu.edu.cn',
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'generic_relative_submit',
      processName: 'Generic Relative Submit',
      payload: {
        formData: {},
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa2023.xpu.edu.cn/seeyon/collaboration/collaboration.do?method=newColl&templateId=123',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'generic_relative_submit',
          processName: 'Generic Relative Submit',
          definition: {
            processCode: 'generic_relative_submit',
            processName: 'Generic Relative Submit',
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'POST',
      url: 'https://oa2023.xpu.edu.cn/seeyon/ajax.do?method=process&token=abc',
    }));
  });

  it('does not execute a non-terminal captured request when a terminal submit candidate is available', async () => {
    const request = jest.fn()
      .mockResolvedValueOnce({
        status: 200,
        data: {
          data: {
            requestNo: 'REQ-3003',
          },
          message: 'draft saved',
        },
      });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCaptureCandidates: [
            {
              action: 'https://oa.example.com/ajax/check',
              method: 'post',
              bodyMode: 'form',
              fields: {
                managerMethod: 'checkBeforeSave',
                [GENERIC_TEXT_FIELD_REQUEST_NAME]: GENERIC_TEXT_VALUE_A,
                arguments: '["1","false"]',
              },
              headers: {
                'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
              },
              rawBody: `managerMethod=checkBeforeSave&${GENERIC_TEXT_FIELD_REQUEST_NAME}=${encodeURIComponent(GENERIC_TEXT_VALUE_A)}&arguments=%5B%221%22%2C%22false%22%5D`,
              score: 2,
              terminalLike: false,
            },
            {
              action: 'https://oa.example.com/ajax/saveDraft',
              method: 'post',
              bodyMode: 'form',
              fields: {
                _json_params: JSON.stringify({
                  content: {
                    [GENERIC_TEXT_FIELD_REQUEST_NAME]: GENERIC_TEXT_VALUE_A,
                  },
                }),
                CSRFTOKEN: 'csrf-001',
              },
              headers: {
                'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
              },
              rawBody: `_json_params=${encodeURIComponent(JSON.stringify({ content: { [GENERIC_TEXT_FIELD_REQUEST_NAME]: GENERIC_TEXT_VALUE_A } }))}&CSRFTOKEN=csrf-001`,
              score: 80,
              terminalLike: true,
            },
          ],
          submitCapture: {
            action: 'https://oa.example.com/ajax/check',
            method: 'post',
            bodyMode: 'form',
            fields: {
              managerMethod: 'checkBeforeSave',
              arguments: '["1","false"]',
            },
          },
          submitRequestHeaders: {
            'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
          },
        },
      }),
    } as any);

    const result = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_TEXT_FIELD_KEY]: GENERIC_TEXT_VALUE_A,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_TEXT_FIELD_KEY,
                label: GENERIC_TEXT_FIELD_LABEL,
                type: 'text',
                required: true,
                requestFieldName: GENERIC_TEXT_FIELD_REQUEST_NAME,
              },
            ],
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://oa.example.com/ajax/saveDraft',
    }));
    expect(result.submitResult).toEqual(expect.objectContaining({
      success: true,
      submissionId: 'REQ-3003',
    }));
    expect(result.submitResult?.metadata).toEqual(expect.objectContaining({
      businessRecordIds: ['REQ-3003'],
      querySubmissionId: 'REQ-3003',
      querySubmissionIdSource: 'business_record_id',
      businessTruth: expect.objectContaining({
        status: 'positive',
      }),
      candidateSelection: expect.objectContaining({
        candidateIndex: 1,
        candidateTerminalLike: true,
        attemptedCount: 1,
        attempts: expect.arrayContaining([
          expect.objectContaining({
            terminalLike: true,
            hasBusinessSignal: true,
            success: true,
            truthStatus: 'positive',
          }),
        ]),
      }),
    }));
  });

  it('rejects a captured submit candidate explicitly marked as non-terminal even when it returns a record id', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        data: {
          requestNo: 'REQ-NON-TERMINAL',
        },
        message: 'saved content',
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCaptureCandidates: [
            {
              action: 'https://oa.example.com/form/generic/saveOrUpdate',
              method: 'post',
              bodyMode: 'form',
              fields: {
                content: {
                  [GENERIC_TEXT_FIELD_REQUEST_NAME]: GENERIC_TEXT_VALUE_A,
                },
              },
              score: 90,
              terminalLike: false,
            },
          ],
        },
      }),
    } as any);

    await expect(service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_TEXT_FIELD_KEY]: GENERIC_TEXT_VALUE_A,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_TEXT_FIELD_KEY,
                label: GENERIC_TEXT_FIELD_LABEL,
                type: 'text',
                required: true,
                requestFieldName: GENERIC_TEXT_FIELD_REQUEST_NAME,
              },
            ],
          },
        },
      } as any,
    })).rejects.toThrow('Clicked submit trigger did not yield a real terminal submit candidate');

    expect(request).not.toHaveBeenCalled();
  });

  it('does not build a fallback submit request when capture reports no terminal candidate', async () => {
    const request = jest.fn();
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCaptureFailure: 'Clicked submit trigger did not yield a real terminal submit candidate',
          submitCaptureEvents: [
            {
              type: 'xhr',
              action: 'https://oa.example.com/form/generic/saveOrUpdate',
              method: 'post',
            },
          ],
          submitCaptureCandidates: [],
        },
        snapshots: [{ snapshotId: 'snapshot-1', title: 'Form', url: 'https://oa.example.com/form/generic/new' }],
      }),
    } as any);

    await expect(service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_TEXT_FIELD_KEY]: GENERIC_TEXT_VALUE_A,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_TEXT_FIELD_KEY,
                label: GENERIC_TEXT_FIELD_LABEL,
                type: 'text',
                required: true,
                requestFieldName: GENERIC_TEXT_FIELD_REQUEST_NAME,
              },
            ],
          },
        },
      } as any,
    })).rejects.toMatchObject({
      diagnostics: expect.objectContaining({
        errorMessage: expect.stringContaining('Clicked submit trigger did not yield a real terminal submit candidate'),
        preflight: expect.objectContaining({
          extractedValues: expect.objectContaining({
            submitCaptureFailure: 'Clicked submit trigger did not yield a real terminal submit candidate',
            submitCaptureEvents: expect.arrayContaining([
              expect.objectContaining({
                action: 'https://oa.example.com/form/generic/saveOrUpdate',
              }),
            ]),
          }),
        }),
      }),
    });

    expect(request).not.toHaveBeenCalled();
  });

  it('does not execute pre-terminal validation candidates as business submit requests', async () => {
    const request = jest.fn();
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCaptureCandidates: [
            {
              action: 'https://oa.example.com/ajax.do?method=ajaxAction&managerName=flowManager',
              method: 'post',
              bodyMode: 'form',
              fields: {
                managerMethod: 'checkAffairAndLock4NewColJson',
                arguments: '["8888978568374468715","false"]',
              },
              rawBody: 'managerMethod=checkAffairAndLock4NewColJson&arguments=%5B%228888978568374468715%22%2C%22false%22%5D',
              triggerLabel: '保存待发',
              triggerIntentText: '保存待发',
              triggerCompletionKind: 'draft',
              score: 56,
              terminalLike: false,
            },
          ],
          submitCaptureEvents: [
            {
              action: 'https://oa.example.com/ajax.do?method=ajaxAction&managerName=flowManager',
              method: 'post',
              type: 'xhr',
            },
          ],
        },
      }),
    } as any);

    await expect(service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_TEXT_FIELD_KEY]: GENERIC_TEXT_VALUE_A,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_TEXT_FIELD_KEY,
                label: GENERIC_TEXT_FIELD_LABEL,
                type: 'text',
                required: true,
                requestFieldName: GENERIC_TEXT_FIELD_REQUEST_NAME,
              },
            ],
          },
        },
      } as any,
    })).rejects.toMatchObject({
      diagnostics: expect.objectContaining({
        errorMessage: expect.stringContaining('Clicked submit trigger did not yield a real terminal submit candidate'),
      }),
    });

    expect(request).not.toHaveBeenCalled();
  });

  it('extracts business record ids from terminal-like text responses', async () => {
    const request = jest.fn()
      .mockResolvedValueOnce({
        status: 200,
        data: '<script>parent.onDraftSaved("DRAFT-7001","CONTENT-7002")</script>',
      })
      .mockResolvedValueOnce({
        status: 200,
        data: {
          code: 0,
        },
      });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCaptureCandidates: [
            {
              action: 'https://oa.example.com/form/generic/saveDraft',
              method: 'post',
              bodyMode: 'form',
              fields: {
                _json_params: JSON.stringify({
                  record: {
                    draftId: 'DRAFT-7001',
                  },
                }),
              },
              score: 80,
              terminalLike: true,
            },
            {
              action: 'https://oa.example.com/form/generic/autosave',
              method: 'post',
              bodyMode: 'json',
              fields: {
                content: {
                  title: GENERIC_TEXT_PROCESS_NAME,
                },
              },
              score: 10,
              terminalLike: false,
            },
          ],
        },
      }),
    } as any);

    const result = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_TEXT_FIELD_KEY]: GENERIC_TEXT_VALUE_A,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_TEXT_FIELD_KEY,
                label: GENERIC_TEXT_FIELD_LABEL,
                type: 'text',
                required: false,
              },
            ],
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(result.submitResult?.metadata).toEqual(expect.objectContaining({
      request: expect.objectContaining({
        url: 'https://oa.example.com/form/generic/saveDraft',
      }),
      businessRecordIds: expect.arrayContaining(['DRAFT-7001', 'CONTENT-7002']),
      candidateSelection: expect.objectContaining({
        candidateIndex: 0,
        candidateTerminalLike: true,
        attemptedCount: 1,
      }),
    }));
  });

  it('rejects HTTP 200 error scripts even when captured candidates contain business-looking ids', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: "<script>alert('网络不稳定，从页面获取数据失败，请稍后重试！'); window.close();</script>",
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/generic/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              id: 'FORM-9001',
              workflow_definition: {
                processId: 'WF-9002',
              },
              content: {
                [GENERIC_TEXT_FIELD_REQUEST_NAME]: GENERIC_TEXT_VALUE_A,
              },
            },
            terminalLike: true,
          },
          filledFields: {
            [GENERIC_TEXT_FIELD_KEY]: true,
          },
        },
      }),
    } as any);

    const result = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_TEXT_FIELD_KEY]: GENERIC_TEXT_VALUE_A,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_TEXT_FIELD_KEY,
                label: GENERIC_TEXT_FIELD_LABEL,
                type: 'text',
                required: true,
                requestFieldName: GENERIC_TEXT_FIELD_REQUEST_NAME,
              },
            ],
          },
        },
      } as any,
    });

    expect(result.submitResult).toEqual(expect.objectContaining({
      success: false,
    }));
    expect(result.submitResult?.metadata).toEqual(expect.objectContaining({
      businessTruth: expect.objectContaining({
        status: 'negative',
        negativeSignals: expect.arrayContaining(['response.alert_failure']),
      }),
      businessRecordIds: [],
      candidateCorrelationRecordIds: expect.arrayContaining(['FORM-9001', 'WF-9002']),
    }));
  });

  it('does not execute send-like captured candidates for draft completion flows', async () => {
    const request = jest.fn();
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCaptureCandidates: [
            {
              action: 'https://oa.example.com/form/generic/send',
              method: 'post',
              bodyMode: 'form',
              fields: {
                id: 'FORM-9101',
                workflowId: 'WF-9102',
                [GENERIC_TEXT_FIELD_REQUEST_NAME]: GENERIC_TEXT_VALUE_A,
              },
              score: 120,
              terminalLike: true,
            },
          ],
          submitCapture: {
            action: 'https://oa.example.com/form/generic/send',
            method: 'post',
            bodyMode: 'form',
            fields: {
              id: 'FORM-9101',
              workflowId: 'WF-9102',
              [GENERIC_TEXT_FIELD_REQUEST_NAME]: GENERIC_TEXT_VALUE_A,
            },
            terminalLike: true,
          },
        },
      }),
    } as any);

    await expect(service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_TEXT_FIELD_KEY]: GENERIC_TEXT_VALUE_A,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_TEXT_FIELD_KEY,
                label: GENERIC_TEXT_FIELD_LABEL,
                type: 'text',
                required: true,
                requestFieldName: GENERIC_TEXT_FIELD_REQUEST_NAME,
              },
            ],
          },
        },
      } as any,
    })).rejects.toThrow(`No URL network submit request candidate could be built for ${GENERIC_TEXT_PROCESS_CODE}`);
    expect(request).not.toHaveBeenCalled();
  });

  it('prefers draft-like captured candidates over higher-scored send-like candidates for draft completion flows', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: '<script>parent.onDraftSaved("DRAFT-9101")</script>',
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCaptureCandidates: [
            {
              action: 'https://oa.example.com/form/generic/send',
              method: 'post',
              bodyMode: 'form',
              fields: {
                id: 'FORM-9101',
                [GENERIC_TEXT_FIELD_REQUEST_NAME]: GENERIC_TEXT_VALUE_A,
              },
              score: 200,
              terminalLike: true,
            },
            {
              action: 'https://oa.example.com/form/generic/saveDraft',
              method: 'post',
              bodyMode: 'form',
              fields: {
                managerMethod: 'saveDraft',
                [GENERIC_TEXT_FIELD_REQUEST_NAME]: GENERIC_TEXT_VALUE_A,
              },
              score: 5,
              terminalLike: true,
            },
          ],
        },
      }),
    } as any);

    const result = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_TEXT_FIELD_KEY]: GENERIC_TEXT_VALUE_A,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_TEXT_FIELD_KEY,
                label: GENERIC_TEXT_FIELD_LABEL,
                type: 'text',
                required: true,
                requestFieldName: GENERIC_TEXT_FIELD_REQUEST_NAME,
              },
            ],
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://oa.example.com/form/generic/saveDraft',
    }));
    expect(result.submitResult).toEqual(expect.objectContaining({
      success: true,
    }));
    expect(result.submitResult?.metadata).toEqual(expect.objectContaining({
      businessRecordIds: ['DRAFT-9101'],
      candidateSelection: expect.objectContaining({
        candidateIndex: 1,
        attemptedCount: 1,
      }),
    }));
  });

  it('uses captured draft trigger intent to prefer terminal form submit over preflight ajax', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: '<script>parent.onDraftSaved("DRAFT-9201")</script>',
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCaptureCandidates: [
            {
              type: 'form.submit',
              action: 'https://oa.example.com/collaboration.do?method=send&from=templateNewColl',
              method: 'post',
              bodyMode: 'form',
              fields: {
                CSRFTOKEN: 'csrf-9201',
                _json_params: JSON.stringify({
                  formRecordId: 'FORM-9201',
                  [GENERIC_TEXT_FIELD_REQUEST_NAME]: GENERIC_TEXT_VALUE_A,
                }),
              },
              score: 114,
              terminalLike: true,
              triggerLabel: '保存待发',
              triggerIntentText: '保存待发',
              triggerCompletionKind: 'draft',
            },
            {
              type: 'xhr',
              action: 'https://oa.example.com/ajax.do?method=ajaxAction&managerName=WFAjax',
              method: 'post',
              bodyMode: 'form',
              fields: {
                managerMethod: 'executeBeforeEvent',
                arguments: JSON.stringify([{
                  submitStyleAfterStepBack: '',
                  formRecordId: 'FORM-9201',
                }]),
              },
              rawBody: 'managerMethod=executeBeforeEvent&arguments=%5B%7B%22submitStyleAfterStepBack%22%3A%22%22%2C%22formRecordId%22%3A%22FORM-9201%22%7D%5D',
              score: 56,
              terminalLike: true,
              triggerLabel: '保存待发',
              triggerIntentText: '保存待发',
              triggerCompletionKind: 'draft',
            },
          ],
        },
      }),
    } as any);

    const result = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_TEXT_FIELD_KEY]: GENERIC_TEXT_VALUE_A,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/collaboration.do?method=newColl',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_TEXT_FIELD_KEY,
                label: GENERIC_TEXT_FIELD_LABEL,
                type: 'text',
                required: true,
                requestFieldName: GENERIC_TEXT_FIELD_REQUEST_NAME,
              },
            ],
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://oa.example.com/collaboration.do?method=send&from=templateNewColl',
    }));
    expect(result.submitResult).toEqual(expect.objectContaining({
      success: true,
    }));
    expect(result.submitResult?.metadata).toEqual(expect.objectContaining({
      businessRecordIds: ['DRAFT-9201'],
      candidateSelection: expect.objectContaining({
        candidateIndex: 0,
      }),
    }));
  });

  it('stops at the first terminal-like candidate with response business evidence', async () => {
    const request = jest.fn()
      .mockResolvedValueOnce({
        status: 200,
        data: '<script>parent.onDraftSaved("DRAFT-8001")</script>',
      })
      .mockResolvedValueOnce({
        status: 200,
        data: {
          code: 0,
          data: {
            success: 4,
            message: 'intermediate refresh acknowledged',
          },
        },
      });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCaptureCandidates: [
            {
              action: 'https://oa.example.com/form/generic/saveDraft',
              method: 'post',
              bodyMode: 'form',
      fields: {
        _json_params: JSON.stringify({
          record: {
            title: GENERIC_TEXT_PROCESS_NAME,
            draftId: 'DRAFT-8001',
          },
        }),
      },
              score: 80,
              terminalLike: true,
            },
            {
              action: 'https://oa.example.com/form/generic/autosave',
              method: 'post',
              bodyMode: 'json',
              fields: {
                content: {
                  title: GENERIC_TEXT_PROCESS_NAME,
                },
              },
              score: 10,
              terminalLike: false,
            },
          ],
        },
      }),
    } as any);

    const result = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_TEXT_FIELD_KEY]: GENERIC_TEXT_VALUE_A,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_TEXT_FIELD_KEY,
                label: GENERIC_TEXT_FIELD_LABEL,
                type: 'text',
                required: false,
              },
            ],
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(result.submitResult?.metadata).toEqual(expect.objectContaining({
      request: expect.objectContaining({
        url: 'https://oa.example.com/form/generic/saveDraft',
      }),
      businessRecordIds: ['DRAFT-8001'],
      candidateSelection: expect.objectContaining({
        candidateIndex: 0,
        candidateTerminalLike: true,
        attemptedCount: 1,
      }),
    }));
  });

  it('infers CAP4 colMainData body patch paths from generic field ids without explicit requestPatches', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        success: true,
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/seal/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              _json_params: JSON.stringify({
                workflow_definition: {},
                colMainData: {
                  subject: GENERIC_ATTACHMENT_PROCESS_NAME,
                  [GENERIC_ATTACHMENT_REQUEST_FIELD]: '',
                },
              }),
            },
          },
          filledFields: {
            [GENERIC_ATTACHMENT_TARGET_ID]: false,
          },
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_ATTACHMENT_PROCESS_CODE,
      processName: GENERIC_ATTACHMENT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_ATTACHMENT_FIELD_KEY]: GENERIC_ATTACHMENT_VALUE_ALT,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/attachment/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_ATTACHMENT_PROCESS_CODE,
          processName: GENERIC_ATTACHMENT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_ATTACHMENT_PROCESS_CODE,
            processName: GENERIC_ATTACHMENT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_ATTACHMENT_FIELD_KEY,
                label: GENERIC_ATTACHMENT_FIELD_LABEL,
                type: 'textarea',
                required: true,
                id: GENERIC_ATTACHMENT_TARGET_ID,
              },
            ],
          },
        },
      } as any,
    });

    const data = String(request.mock.calls[0][0].data);
    expect(decodeURIComponent(data.replace(/\+/g, '%20'))).toContain(`"${GENERIC_ATTACHMENT_REQUEST_FIELD}":"${GENERIC_ATTACHMENT_VALUE_ALT}"`);
  });

  it('infers CAP4 checkbox request patches from capture_form_submit field mappings', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        success: true,
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/seal/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              _json_params: JSON.stringify({
                workflow_definition: {},
                colMainData: {
                  subject: GENERIC_CHOICE_PROCESS_NAME,
                  [GENERIC_CHOICE_REQUEST_FIELD_A]: '',
                  [GENERIC_CHOICE_REQUEST_FIELD_B]: '',
                },
              }),
            },
          },
          filledFields: {
            [GENERIC_CHOICE_TARGET_ID_A]: true,
            [GENERIC_CHOICE_FIELD_KEY]: true,
          },
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_CHOICE_PROCESS_CODE,
      processName: GENERIC_CHOICE_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_CHOICE_FIELD_KEY]: [GENERIC_CHOICE_OPTION_A],
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/choice/new',
        },
        runtime: {
          preflight: {
            steps: [
              {
                type: 'evaluate',
                builtin: 'capture_form_submit',
                options: {
                  fieldMappings: [
                    {
                      fieldKey: GENERIC_CHOICE_FIELD_KEY,
                      fieldType: 'checkbox',
                      target: { id: GENERIC_CHOICE_TARGET_ID_A, label: GENERIC_CHOICE_OPTION_A },
                      options: [{ label: GENERIC_CHOICE_OPTION_A, value: GENERIC_CHOICE_OPTION_A }],
                    },
                    {
                      fieldKey: GENERIC_CHOICE_FIELD_KEY,
                      fieldType: 'checkbox',
                      target: { id: GENERIC_CHOICE_TARGET_ID_B, label: GENERIC_CHOICE_OPTION_B },
                      options: [{ label: GENERIC_CHOICE_OPTION_B, value: GENERIC_CHOICE_OPTION_B }],
                    },
                  ],
                },
              },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_CHOICE_PROCESS_CODE,
          processName: GENERIC_CHOICE_PROCESS_NAME,
          definition: {
            processCode: GENERIC_CHOICE_PROCESS_CODE,
            processName: GENERIC_CHOICE_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_CHOICE_FIELD_KEY,
                label: GENERIC_CHOICE_FIELD_LABEL,
                type: 'checkbox',
                required: true,
                multiple: true,
                options: [
                  { label: GENERIC_CHOICE_OPTION_A, value: GENERIC_CHOICE_OPTION_A },
                  { label: GENERIC_CHOICE_OPTION_B, value: GENERIC_CHOICE_OPTION_B },
                ],
              },
            ],
          },
        },
      } as any,
    });

    const data = String(request.mock.calls[0][0].data);
    const decoded = decodeURIComponent(data.replace(/\+/g, '%20'));
    expect(decoded).toContain(`"${GENERIC_CHOICE_REQUEST_FIELD_A}":"1"`);
    expect(decoded).toContain(`"${GENERIC_CHOICE_REQUEST_FIELD_B}":""`);
  });

  it('adds missing CAP4 checkbox sibling fields when the captured payload omits unselected options', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        success: true,
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/seal/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              _json_params: JSON.stringify({
                workflow_definition: {},
                colMainData: {
                  subject: GENERIC_CHOICE_PROCESS_NAME,
                  [GENERIC_CHOICE_REQUEST_FIELD_A]: '',
                },
              }),
            },
          },
          filledFields: {
            [GENERIC_CHOICE_TARGET_ID_A]: true,
            [GENERIC_CHOICE_FIELD_KEY]: true,
          },
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_CHOICE_PROCESS_CODE,
      processName: GENERIC_CHOICE_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_CHOICE_FIELD_KEY]: [GENERIC_CHOICE_OPTION_A],
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/choice/new',
        },
        runtime: {
          preflight: {
            steps: [
              {
                type: 'evaluate',
                builtin: 'capture_form_submit',
                options: {
                  fieldMappings: [
                    {
                      fieldKey: GENERIC_CHOICE_FIELD_KEY,
                      fieldType: 'checkbox',
                      target: { id: GENERIC_CHOICE_TARGET_ID_A, label: GENERIC_CHOICE_OPTION_A },
                      options: [{ label: GENERIC_CHOICE_OPTION_A, value: GENERIC_CHOICE_OPTION_A }],
                    },
                    {
                      fieldKey: GENERIC_CHOICE_FIELD_KEY,
                      fieldType: 'checkbox',
                      target: { id: GENERIC_CHOICE_TARGET_ID_B, label: GENERIC_CHOICE_OPTION_B },
                      options: [{ label: GENERIC_CHOICE_OPTION_B, value: GENERIC_CHOICE_OPTION_B }],
                    },
                  ],
                },
              },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_CHOICE_PROCESS_CODE,
          processName: GENERIC_CHOICE_PROCESS_NAME,
          definition: {
            processCode: GENERIC_CHOICE_PROCESS_CODE,
            processName: GENERIC_CHOICE_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_CHOICE_FIELD_KEY,
                label: GENERIC_CHOICE_FIELD_LABEL,
                type: 'checkbox',
                required: true,
                multiple: true,
                options: [
                  { label: GENERIC_CHOICE_OPTION_A, value: GENERIC_CHOICE_OPTION_A },
                  { label: GENERIC_CHOICE_OPTION_B, value: GENERIC_CHOICE_OPTION_B },
                ],
              },
            ],
          },
        },
      } as any,
    });

    const data = String(request.mock.calls[0][0].data);
    const decoded = decodeURIComponent(data.replace(/\+/g, '%20'));
    expect(decoded).toContain(`"${GENERIC_CHOICE_REQUEST_FIELD_A}":"1"`);
    expect(decoded).toContain(`"${GENERIC_CHOICE_REQUEST_FIELD_B}":""`);
  });

  it('merges preflight-resolved field bindings to infer CAP4 body patches for generic imported fields', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        success: true,
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/leave/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              _json_params: JSON.stringify({
                workflow_definition: {},
                colMainData: {
                  field0004: '',
                },
              }),
            },
          },
          filledFields: {
            field_1: false,
          },
          resolvedFieldBindings: [
            {
              key: 'field_1',
              type: 'textarea',
              id: 'field0004_id',
              selector: '#field0004_id',
            },
          ],
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_TEXT_FIELD_KEY]: GENERIC_TEXT_VALUE_A,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/leave/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_TEXT_FIELD_KEY,
                label: GENERIC_TEXT_FIELD_LABEL,
                type: 'textarea',
                required: true,
              },
            ],
          },
        },
      } as any,
    });

    const data = String(request.mock.calls[0][0].data);
    expect(decodeURIComponent(data.replace(/\+/g, '%20'))).toContain(`"${GENERIC_TEXT_FIELD_REQUEST_NAME}":"${GENERIC_TEXT_VALUE_A}"`);
  });

  it('infers body patch paths from structured field tokens even when they are outside colMainData', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        success: true,
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/leave/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              _json_params: JSON.stringify({
                workflow_definition: {},
                nestedPayload: {
                  formData: {
                    field0004: '',
                  },
                },
              }),
            },
          },
          filledFields: {
            field_1: false,
          },
          resolvedFieldBindings: [
            {
              key: 'field_1',
              type: 'textarea',
              id: 'field0004_id',
              selector: '#field0004_id',
            },
          ],
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_TEXT_FIELD_KEY]: GENERIC_TEXT_VALUE_B,
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/leave/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_TEXT_FIELD_KEY,
                label: GENERIC_TEXT_FIELD_LABEL,
                type: 'textarea',
                required: true,
              },
            ],
          },
        },
      } as any,
    });

    const data = String(request.mock.calls[0][0].data);
    expect(decodeURIComponent(data.replace(/\+/g, '%20'))).toContain(`"${GENERIC_TEXT_FIELD_REQUEST_NAME}":"${GENERIC_TEXT_VALUE_B}"`);
  });

  it('prefers preflight-resolved checkbox mappings when static imported fields lack per-option ids', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        success: true,
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/seal/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              _json_params: JSON.stringify({
                workflow_definition: {},
                colMainData: {
                  field0091: '',
                  field0092: '',
                },
              }),
            },
          },
          filledFields: {
            field_3: true,
          },
          resolvedFieldBindings: [
            {
              key: 'field_3',
              type: 'checkbox',
              multiple: true,
            },
          ],
          resolvedFieldMappings: [
            {
              fieldKey: 'field_3',
              fieldType: 'checkbox',
              target: {
                id: 'field0091_id',
                label: '选项甲',
                selector: '#field0091_id',
              },
              options: [{ label: '选项甲', value: '选项甲' }],
            },
            {
              fieldKey: 'field_3',
              fieldType: 'checkbox',
              target: {
                id: 'field0092_id',
                label: '选项乙',
                selector: '#field0092_id',
              },
              options: [{ label: '选项乙', value: '选项乙' }],
            },
          ],
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'generic_choice_apply',
      processName: 'Generic Choice Apply',
      payload: {
        formData: {
          field_3: ['选项甲'],
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/choice/new',
        },
        runtime: {
          preflight: {
            steps: [
              {
                type: 'evaluate',
                builtin: 'capture_form_submit',
                options: {
                  fieldMappings: [
                    {
                      fieldKey: 'field_3',
                      fieldType: 'select',
                      target: { label: '选项组' },
                      options: [
                        { label: '选项甲', value: '选项甲' },
                        { label: '选项乙', value: '选项乙' },
                      ],
                    },
                  ],
                },
              },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'generic_choice_apply',
          processName: 'Generic Choice Apply',
          definition: {
            processCode: 'generic_choice_apply',
            processName: 'Generic Choice Apply',
            fields: [
              {
                key: 'field_3',
                label: '选项组',
                type: 'select',
                required: true,
                multiple: true,
                options: [
                  { label: '选项甲', value: '选项甲' },
                  { label: '选项乙', value: '选项乙' },
                ],
              },
            ],
          },
        },
      } as any,
    });

    const data = String(request.mock.calls[0][0].data);
    const decoded = decodeURIComponent(data.replace(/\+/g, '%20'));
    expect(decoded).toContain('"field0091":"1"');
    expect(decoded).toContain('"field0092":""');
  });

  it('keeps the original field label when resolved checkbox bindings carry per-option labels', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        success: true,
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/seal/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              _json_params: JSON.stringify({
                workflow_definition: {},
                colMainData: {
                  field0091: '',
                  field0092: '',
                },
              }),
            },
          },
          filledFields: {
            field_3: true,
          },
          resolvedFieldBindings: [
            {
              key: 'field_3',
              label: '材料类型',
              type: 'checkbox',
              multiple: true,
            },
          ],
          resolvedFieldMappings: [
            {
              fieldKey: 'field_3',
              fieldType: 'checkbox',
              target: {
                id: 'field0091_id',
                label: '选项甲',
                selector: '#field0091_id',
              },
              options: [{ label: '选项甲', value: '选项甲' }],
            },
            {
              fieldKey: 'field_3',
              fieldType: 'checkbox',
              target: {
                id: 'field0092_id',
                label: '选项乙',
                selector: '#field0092_id',
              },
              options: [{ label: '选项乙', value: '选项乙' }],
            },
          ],
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'generic_choice_apply',
      processName: 'Generic Choice Apply',
      payload: {
        formData: {
          field_3: ['选项甲'],
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/choice/new',
        },
        runtime: {
          preflight: {
            steps: [
              {
                type: 'evaluate',
                builtin: 'capture_form_submit',
                options: {
                  fieldMappings: [
                    {
                      fieldKey: 'field_3',
                      fieldType: 'checkbox',
                      target: { label: '选项组' },
                      options: [
                        { label: '选项甲', value: '选项甲' },
                        { label: '选项乙', value: '选项乙' },
                      ],
                    },
                  ],
                },
              },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'generic_choice_apply',
          processName: 'Generic Choice Apply',
          definition: {
            processCode: 'generic_choice_apply',
            processName: 'Generic Choice Apply',
            fields: [
              {
                key: 'field_3',
                label: '选项组',
                type: 'checkbox',
                required: true,
                multiple: true,
                options: [
                  { label: '选项甲', value: '选项甲' },
                  { label: '选项乙', value: '选项乙' },
                ],
              },
            ],
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalled();
  });

  it('fails fast when a required URL field is neither DOM-bound nor request-patched', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        ok: true,
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/generic/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              _json_params: '{"demo":true}',
            },
          },
          filledFields: {
            '材料说明': false,
          },
        },
      }),
    } as any);

    await expect(service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'generic_text_apply',
      processName: 'Generic Text Apply',
      payload: {
        formData: {
          field_1: '测试材料 1 份',
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'generic_text_apply',
          processName: 'Generic Text Apply',
          definition: {
            processCode: 'generic_text_apply',
            processName: 'Generic Text Apply',
            fields: [
              {
                key: 'field_1',
                label: '材料说明',
                type: 'textarea',
                required: true,
              },
            ],
          },
        },
      } as any,
    })).rejects.toThrow('URL runtime failed to bind required fields: 材料说明');

    expect(request).not.toHaveBeenCalled();
  });

  it('does not validate semantic-only candidate fields as required URL request bindings', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        ok: true,
        id: 'REQ-CANDIDATE-1',
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/generic/saveDraft',
            method: 'post',
            bodyMode: 'json',
            fields: {
              realRequestField: 'real value',
            },
          },
        },
      }),
    } as any);

    const result = await service.execute({
      connectorId: 'connector-1',
      processCode: 'generic_candidate_apply',
      processName: 'Generic Candidate Apply',
      action: 'submit',
      payload: {
        formData: {
          real_field: 'real value',
          candidate_note: 'candidate value',
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'generic_candidate_apply',
          processName: 'Generic Candidate Apply',
          definition: {
            processCode: 'generic_candidate_apply',
            processName: 'Generic Candidate Apply',
            fields: [
              {
                key: 'real_field',
                label: 'Real field',
                type: 'text',
                required: true,
                requestFieldName: 'realRequestField',
                verification: {
                  status: 'runtime_verified',
                },
              },
              {
                key: 'candidate_note',
                label: 'Candidate note',
                type: 'text',
                required: true,
                verification: {
                  status: 'semantic_only',
                },
              },
            ],
          },
        },
      } as any,
    });

    expect(result.submitResult).toEqual(expect.objectContaining({
      success: true,
    }));

    expect(request).toHaveBeenCalledTimes(1);
  });

  it('accepts required checkbox fields from DOM binding when the captured request exposes no observable patch path', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        ok: true,
        data: {
          requestId: 'REQ-CHOICE-9001',
        },
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/generic/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              _json_params: JSON.stringify({
                workflow_definition: {},
                colMainData: {
                  subject: 'Generic Choice Apply',
                },
              }),
            },
          },
          filledFields: {
            field0091_id: true,
            choiceTypes: true,
          },
        },
      }),
    } as any);

    const result = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'generic_choice_apply',
      processName: 'Generic Choice Apply',
      payload: {
        formData: {
          choiceTypes: ['选项甲'],
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/choice/new',
        },
        runtime: {
          preflight: {
            steps: [
              {
                type: 'evaluate',
                builtin: 'capture_form_submit',
                options: {
                  fieldMappings: [
                    {
                      fieldKey: 'choiceTypes',
                      fieldType: 'checkbox',
                      target: { label: '选项甲' },
                      options: [{ label: '选项甲', value: '选项甲' }],
                    },
                  ],
                },
              },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'generic_choice_apply',
          processName: 'Generic Choice Apply',
          definition: {
            processCode: 'generic_choice_apply',
            processName: 'Generic Choice Apply',
            fields: [
              {
                key: 'choiceTypes',
                label: '选项组',
                type: 'checkbox',
                required: true,
                multiple: true,
                options: [
                  { label: '选项甲', value: '选项甲' },
                ],
              },
            ],
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(result.submitResult).toMatchObject({
      success: true,
    });
  });

  it('accepts required choice fields when runtime DOM labels include instructional suffixes', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        ok: true,
        data: {
          requestId: 'REQ-CHOICE-9002',
        },
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/generic/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              _json_params: '{"demo":true}',
            },
          },
          filledFields: {
            '材料类型（请选择材料类型）': true,
          },
        },
      }),
    } as any);

    const result = await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'generic_choice_apply',
      processName: 'Generic Choice Apply',
      payload: {
        formData: {
          materialType: ['选项甲'],
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic/new',
        },
        runtime: {
          preflight: {
            steps: [
              {
                type: 'evaluate',
                builtin: 'capture_form_submit',
                options: {
                  fieldMappings: [
                    {
                      fieldKey: 'materialType',
                      fieldType: 'checkbox',
                      target: { label: '材料类型（请选择材料类型）' },
                      options: [{ label: '选项甲', value: '选项甲' }],
                    },
                  ],
                },
              },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'generic_choice_apply',
          processName: 'Generic Choice Apply',
          definition: {
            processCode: 'generic_choice_apply',
            processName: 'Generic Choice Apply',
            fields: [
              {
                key: 'materialType',
                label: '材料类型',
                type: 'checkbox',
                required: true,
                multiple: true,
                options: [
                  { label: '选项甲', value: '选项甲' },
                ],
              },
            ],
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(result.submitResult).toMatchObject({
      success: true,
    });
  });

  it('accepts required file fields when preflight confirms DOM binding even without a requestFieldName', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        ok: true,
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/seal/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              _json_params: '{"demo":true}',
            },
          },
          filledFields: {
            sealAttachment: true,
            '用印附件': true,
          },
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'seal_apply',
      processName: '西安工程大学用印申请单',
      payload: {
        formData: {},
        attachments: [
          {
            fieldKey: 'sealAttachment',
            filename: 'seal.pdf',
            mimeType: 'application/pdf',
            content: Buffer.from('seal-file-content').toString('base64'),
          },
        ],
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/seal/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'seal_apply',
          processName: '西安工程大学用印申请单',
          definition: {
            processCode: 'seal_apply',
            processName: '西安工程大学用印申请单',
            fields: [
              {
                key: 'sealAttachment',
                label: '用印附件',
                type: 'file',
                required: true,
              },
            ],
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'POST',
      url: 'https://oa.example.com/form/seal/saveDraft',
    }));
  });

  it('supports multipart submit by merging captured fields with uploaded attachments', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        ok: true,
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/seal/submit',
            method: 'post',
            bodyMode: 'multipart',
            fields: {
              subject: '印章申请',
            },
          },
          attachmentFieldMap: {},
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: 'expense_submit',
      processName: '西安工程大学用印申请单',
      payload: {
        formData: {
          subject: '印章申请',
        },
        attachments: [
          {
            filename: 'seal.pdf',
            mimeType: 'application/pdf',
            fieldKey: 'sealAttachment',
            content: Buffer.from('seal-file-content').toString('base64'),
          },
        ],
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/seal/new',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: 'expense_submit',
          processName: '西安工程大学用印申请单',
          definition: {
            processCode: 'expense_submit',
            processName: '西安工程大学用印申请单',
            fields: [
              {
                key: 'sealAttachment',
                label: '用印附件',
                type: 'file',
                requestFieldName: 'attachmentRealField',
              },
            ],
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      method: 'POST',
      url: 'https://oa.example.com/form/seal/submit',
      headers: expect.not.objectContaining({
        'Content-Type': expect.anything(),
      }),
      data: expect.anything(),
    }));

    const formData = request.mock.calls[0][0].data as any;
    expect(Array.from((formData as any).entries())).toEqual(
      expect.arrayContaining([
        ['subject', '印章申请'],
        [
          'attachmentRealField',
          expect.objectContaining({
            name: 'seal.pdf',
          }),
        ],
      ]),
    );
  });

  it('preserves preflight diagnostics when request construction fails after browser preflight', async () => {
    mockedAxios.create.mockReturnValue({
      request: jest.fn(),
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        sessionId: 'browser-1',
        provider: 'playwright',
        requestedProvider: 'playwright',
        snapshots: [{
          snapshotId: 'snapshot-1',
          title: 'Generic Form',
          url: 'https://oa.example.com/form/generic',
        }],
        extractedValues: {
          submitCapture: {
            action: '',
            method: 'post',
          },
          submitCaptureCandidates: [],
          filledFields: {
            field_1: true,
          },
          resolvedFieldMappings: [
            {
              fieldKey: 'field_1',
              target: {
                selector: '#field_1',
                label: '字段一',
              },
            },
          ],
        },
      }),
    } as any);

    try {
      await service.execute({
        action: 'submit',
        connectorId: 'connector-1',
        processCode: 'generic_apply',
        processName: 'Generic Apply',
        payload: {
          formData: {
            field_1: '通用值',
          },
        },
        context: {
          path: 'url',
          action: 'submit',
          authConfig: {
            cookie: 'SESSION=abc123',
          },
          ticket: {
            jumpUrl: 'https://oa.example.com/form/generic',
          },
          runtime: {
            preflight: {
              steps: [
                { type: 'evaluate', builtin: 'capture_form_submit' },
              ],
            },
            networkSubmit: {
              url: '{{preflight.submitCapture.action}}',
              method: '{{preflight.submitCapture.method}}',
              successMode: 'http2xx',
              body: { source: 'preflight.submitCapture.fields' },
            },
          },
          navigation: {},
          pageFlow: {
            processCode: 'generic_apply',
            processName: 'Generic Apply',
            definition: {
              processCode: 'generic_apply',
              processName: 'Generic Apply',
            },
          },
        } as any,
      });
      throw new Error('Expected URL network execution to fail');
    } catch (error: any) {
      expect(error.name).toBe('UrlNetworkExecutionError');
      expect(error.message).toContain('Clicked submit trigger did not yield a real terminal submit candidate');
      expect(error.diagnostics).toEqual(expect.objectContaining({
        mode: 'url-network',
        action: 'submit',
        flowCode: 'generic_apply',
        preflight: expect.objectContaining({
          extractedValues: expect.objectContaining({
            filledFields: {
              field_1: true,
            },
            resolvedFieldMappings: expect.arrayContaining([
              expect.objectContaining({
                fieldKey: 'field_1',
              }),
            ]),
          }),
        }),
      }));
      expect(error.artifactRefs).toEqual([
        {
          id: 'snapshot-1',
          kind: 'page_snapshot',
          summary: 'Generic Form @ https://oa.example.com/form/generic',
        },
      ]);
    }
  });

  it('keeps static capture mappings when runtime-resolved mappings are only partial', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        success: true,
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/form/generic/saveDraft',
            method: 'post',
            bodyMode: 'form',
            fields: {
              _json_params: JSON.stringify({
                colMainData: {
                  [GENERIC_CHOICE_REQUEST_FIELD_A]: '0',
                  [GENERIC_CHOICE_REQUEST_FIELD_B]: '0',
                },
              }),
            },
          },
          filledFields: {
            [GENERIC_CHOICE_FIELD_KEY]: true,
          },
          resolvedFieldMappings: [
            {
              fieldKey: GENERIC_CHOICE_FIELD_KEY,
              fieldType: 'checkbox',
              target: {
                id: GENERIC_CHOICE_TARGET_ID_A,
                label: GENERIC_CHOICE_OPTION_A,
                selector: `#${GENERIC_CHOICE_TARGET_ID_A}`,
              },
              options: [{ label: GENERIC_CHOICE_OPTION_A, value: GENERIC_CHOICE_OPTION_A }],
            },
          ],
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_CHOICE_PROCESS_CODE,
      processName: GENERIC_CHOICE_PROCESS_NAME,
      payload: {
        formData: {
          [GENERIC_CHOICE_FIELD_KEY]: [GENERIC_CHOICE_OPTION_B],
        },
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {
          cookie: 'SESSION=abc123',
        },
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic/new',
        },
        runtime: {
          preflight: {
            steps: [
              {
                type: 'evaluate',
                builtin: 'capture_form_submit',
                options: {
                  fieldMappings: [
                    {
                      fieldKey: GENERIC_CHOICE_FIELD_KEY,
                      fieldType: 'checkbox',
                      target: {
                        id: GENERIC_CHOICE_TARGET_ID_A,
                        label: GENERIC_CHOICE_OPTION_A,
                        selector: `#${GENERIC_CHOICE_TARGET_ID_A}`,
                      },
                      options: [{ label: GENERIC_CHOICE_OPTION_A, value: GENERIC_CHOICE_OPTION_A }],
                    },
                    {
                      fieldKey: GENERIC_CHOICE_FIELD_KEY,
                      fieldType: 'checkbox',
                      target: {
                        id: GENERIC_CHOICE_TARGET_ID_B,
                        label: GENERIC_CHOICE_OPTION_B,
                        selector: `#${GENERIC_CHOICE_TARGET_ID_B}`,
                      },
                      options: [{ label: GENERIC_CHOICE_OPTION_B, value: GENERIC_CHOICE_OPTION_B }],
                    },
                  ],
                },
              },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: '{{preflight.submitCapture.bodyMode}}',
            successMode: 'http2xx',
            completionKind: 'draft',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_CHOICE_PROCESS_CODE,
          processName: GENERIC_CHOICE_PROCESS_NAME,
          definition: {
            processCode: GENERIC_CHOICE_PROCESS_CODE,
            processName: GENERIC_CHOICE_PROCESS_NAME,
            fields: [
              {
                key: GENERIC_CHOICE_FIELD_KEY,
                label: GENERIC_CHOICE_FIELD_LABEL,
                type: 'checkbox',
                multiple: true,
                required: true,
              },
            ],
          },
        },
      } as any,
    });

    const data = decodeURIComponent(String(request.mock.calls[0][0].data).replace(/\+/g, '%20'));
    expect(data).toContain(`"${GENERIC_CHOICE_REQUEST_FIELD_A}":"0"`);
    expect(data).toContain(`"${GENERIC_CHOICE_REQUEST_FIELD_B}":"1"`);
  });

  it('does not mark shared diagnostic objects as circular references', () => {
    const service = new UrlNetworkSubmitService({} as any);
    const shared = {
      state: 'filled',
      controlType: 'text',
    };
    const circular: Record<string, any> = {
      state: 'filled',
    };
    circular.self = circular;

    const sanitized = (service as any).sanitizePreflightValues({
      first: shared,
      second: shared,
      circular,
    });

    expect(sanitized.first).toEqual({
      state: 'filled',
      controlType: 'text',
    });
    expect(sanitized.second).toEqual({
      state: 'filled',
      controlType: 'text',
    });
    expect(sanitized.circular).toEqual({
      state: 'filled',
      self: '[circular]',
    });
  });

  it('reports page feedback blockers instead of falling through to an empty submit target', async () => {
    const request = jest.fn();
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        sessionId: 'browser-page-blocked',
        provider: 'playwright',
        requestedProvider: 'playwright',
        snapshots: [{
          snapshotId: 'snapshot-page-blocked',
          title: 'Generic Form',
          url: 'https://oa.example.com/form/generic',
        }],
        extractedValues: {
          submitCapture: null,
          submitCaptureCandidates: [],
          postSubmitSignals: [
            {
              message: '申请时间为日期时间类型，格式不正确',
              blocking: true,
              feedback: true,
            },
          ],
          filledFields: {
            field_1: true,
          },
        },
      }),
    } as any);

    try {
      await service.execute({
        action: 'submit',
        connectorId: 'connector-1',
        processCode: 'generic_apply',
        processName: 'Generic Apply',
        payload: {
          formData: {
            field_1: '通用值',
          },
        },
        context: {
          path: 'url',
          action: 'submit',
          authConfig: {
            cookie: 'SESSION=abc123',
          },
          ticket: {
            jumpUrl: 'https://oa.example.com/form/generic',
          },
          runtime: {
            preflight: {
              steps: [
                { type: 'evaluate', builtin: 'capture_form_submit' },
              ],
            },
            networkSubmit: {
              url: '{{preflight.submitCapture.action}}',
              method: '{{preflight.submitCapture.method}}',
              successMode: 'http2xx',
              body: { source: 'preflight.submitCapture.fields' },
            },
          },
          navigation: {},
          pageFlow: {
            processCode: 'generic_apply',
            processName: 'Generic Apply',
            definition: {
              processCode: 'generic_apply',
              processName: 'Generic Apply',
            },
          },
        } as any,
      });
      throw new Error('Expected URL network execution to fail');
    } catch (error: any) {
      expect(error.name).toBe('UrlNetworkExecutionError');
      expect(error.message).toContain('Business page blocked terminal submit');
      expect(error.message).toContain('格式不正确');
      expect(error.message).not.toBe('URL network request target is empty');
      expect(error.diagnostics).toEqual(expect.objectContaining({
        pageBlocked: true,
        pageBlockedSignals: expect.arrayContaining([
          expect.objectContaining({
            blocking: true,
          }),
        ]),
        preflight: expect.objectContaining({
          extractedValues: expect.objectContaining({
            postSubmitSignals: expect.arrayContaining([
              expect.objectContaining({
                blocking: true,
              }),
            ]),
          }),
        }),
      }));
      expect(request).not.toHaveBeenCalled();
    }
  });

  it('removes only stale example values for omitted fields and preserves live page defaults', async () => {
    const request = jest.fn().mockResolvedValue({
      status: 200,
      data: {
        success: true,
        submissionId: 'OA-SUBMIT-1001',
      },
    });
    mockedAxios.create.mockReturnValue({
      request,
    } as any);

    const service = new UrlNetworkSubmitService({
      run: jest.fn().mockResolvedValue({
        success: true,
        sessionId: 'browser-example-strip',
        provider: 'playwright',
        requestedProvider: 'playwright',
        snapshots: [],
        extractedValues: {
          submitCapture: {
            action: 'https://oa.example.com/api/submit',
            method: 'POST',
            fields: {
              field0001: '信访标题示例',
              field0002: '系统默认值',
            },
          },
          submitBodyMode: 'json',
          submitOrigin: 'https://oa.example.com',
          submitRequestHeaders: {},
        },
      }),
    } as any);

    await service.execute({
      action: 'submit',
      connectorId: 'connector-1',
      processCode: GENERIC_TEXT_PROCESS_CODE,
      processName: GENERIC_TEXT_PROCESS_NAME,
      payload: {
        formData: {},
      },
      context: {
        path: 'url',
        action: 'submit',
        authConfig: {},
        ticket: {
          jumpUrl: 'https://oa.example.com/form/generic',
        },
        runtime: {
          preflight: {
            steps: [
              { type: 'evaluate', builtin: 'capture_form_submit' },
            ],
          },
          networkSubmit: {
            url: '{{preflight.submitCapture.action}}',
            method: '{{preflight.submitCapture.method}}',
            bodyMode: 'json',
            successMode: 'http2xx',
            body: { source: 'preflight.submitCapture.fields' },
          },
        },
        navigation: {},
        pageFlow: {
          processCode: GENERIC_TEXT_PROCESS_CODE,
          processName: GENERIC_TEXT_PROCESS_NAME,
          definition: {
            processCode: GENERIC_TEXT_PROCESS_CODE,
            processName: GENERIC_TEXT_PROCESS_NAME,
            fields: [
              {
                key: 'petition_title',
                label: '信访标题',
                type: 'text',
                required: false,
                requestFieldName: 'field0001',
                example: '信访标题示例',
              },
              {
                key: 'default_department',
                label: '登记部门',
                type: 'text',
                required: false,
                requestFieldName: 'field0002',
                example: '网络与信息化管理处',
              },
            ],
          },
        },
      } as any,
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0].data).toEqual({
      field0002: '系统默认值',
    });
  });
});
