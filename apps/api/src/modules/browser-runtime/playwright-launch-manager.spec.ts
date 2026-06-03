describe('PlaywrightLaunchManager', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.resetModules();
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  it('cleans up a hung marked chromium launch and retries', async () => {
    jest.useFakeTimers();

    const browser = {
      close: jest.fn().mockResolvedValue(undefined),
    };
    let launchMarker = '';
    const launchMock = jest.fn()
      .mockImplementationOnce((options: Record<string, any>) => {
        launchMarker = (options.args || [])
          .find((arg: string) => arg.startsWith('--uniflow-playwright-launch-id='));
        return new Promise(() => undefined);
      })
      .mockImplementationOnce((options: Record<string, any>) => {
        expect(options.args).toEqual(
          expect.arrayContaining([
            expect.stringMatching(/^--uniflow-playwright-launch-id=/),
          ]),
        );
        return Promise.resolve(browser);
      });
    const execFileMock = jest.fn((_command: string, _args: string[], callback: Function) => {
      callback(
        null,
        [
          `101 1 /tmp/chromium ${launchMarker}`,
          '102 101 /tmp/chromium --type=renderer',
        ].join('\n'),
        '',
      );
    });

    jest.doMock('node:child_process', () => {
      const { promisify } = require('node:util');
      execFileMock[promisify.custom] = jest.fn().mockImplementation(async () => ({
        stdout: [
          `101 1 /tmp/chromium ${launchMarker}`,
          '102 101 /tmp/chromium --type=renderer',
        ].join('\n'),
        stderr: '',
      }));
      return {
        execFile: execFileMock,
      };
    });
    jest.doMock('playwright', () => ({
      chromium: {
        launch: launchMock,
      },
    }), { virtual: true });

    const killSpy = jest.spyOn(process, 'kill')
      .mockImplementation((() => true) as any);
    const { PlaywrightLaunchManager } = require('./playwright-launch-manager');

    const launchPromise = new PlaywrightLaunchManager().launchChromium({
      label: 'unit_launch',
      options: {
        headless: true,
      },
      timeoutMs: 1,
      maxAttempts: 2,
    });

    await jest.advanceTimersByTimeAsync(10_000);
    await jest.advanceTimersByTimeAsync(500);
    await jest.advanceTimersByTimeAsync(250);

    await expect(launchPromise).resolves.toBe(browser);
    expect(launchMock).toHaveBeenCalledTimes(2);
    expect(launchMock.mock.calls[0][0].args).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^--uniflow-playwright-launch-id=/),
      ]),
    );
    expect(killSpy.mock.calls).toEqual(expect.arrayContaining([
      [102, 'SIGTERM'],
      [101, 'SIGTERM'],
    ]));
  });
});
