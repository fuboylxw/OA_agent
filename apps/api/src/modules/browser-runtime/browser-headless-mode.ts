import type { BrowserTaskWarning } from './browser-runtime.types';

interface ResolveBrowserHeadlessModeInput {
  requestedHeadless: boolean;
  warnings?: BrowserTaskWarning[];
  env?: NodeJS.ProcessEnv;
}

export function resolveBrowserHeadlessMode(input: ResolveBrowserHeadlessModeInput) {
  if (input.requestedHeadless !== false) {
    return true;
  }

  const env = input.env || process.env;
  const forceHeadless = env.BROWSER_RUNTIME_FORCE_HEADLESS === 'true';
  const allowHeaded = env.BROWSER_RUNTIME_ALLOW_HEADED === 'true';
  const hasDisplayHint = hasDisplayServerHint(env);

  if (forceHeadless) {
    input.warnings?.push({
      code: 'browser_runtime_force_headless',
      message: 'BROWSER_RUNTIME_FORCE_HEADLESS=true, running Playwright in headless mode.',
    });
    return true;
  }

  if (!hasDisplayHint) {
    input.warnings?.push({
      code: 'browser_runtime_missing_display',
      message: 'No display server detected, running Playwright in headless mode.',
    });
    return true;
  }

  if (!allowHeaded) {
    input.warnings?.push({
      code: 'browser_runtime_headed_not_enabled',
      message: 'Headed Playwright requires BROWSER_RUNTIME_ALLOW_HEADED=true; running in headless mode.',
    });
    return true;
  }

  return false;
}

function hasDisplayServerHint(env: NodeJS.ProcessEnv) {
  return Boolean(
    (env.DISPLAY || '').trim()
    || (env.WAYLAND_DISPLAY || '').trim()
    || (env.MIR_SOCKET || '').trim(),
  );
}
