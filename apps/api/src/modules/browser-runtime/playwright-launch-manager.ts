import { execFile as execFileCallback } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import {
  notifyRuntimeStage,
  type RuntimeExecutionObserver,
} from '../delivery-runtime/runtime-execution-observer';

const execFile = promisify(execFileCallback);

interface ChromiumProcessInfo {
  pid: number;
  ppid: number;
  command: string;
}

interface PlaywrightLaunchInput {
  label: string;
  options: Record<string, any>;
  observer?: RuntimeExecutionObserver;
  timeoutMs?: number;
  maxAttempts?: number;
}

const DEFAULT_LAUNCH_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_ATTEMPTS = 2;
const WATCHDOG_GRACE_MS = 5_000;

export class PlaywrightLaunchManager {
  async launchChromium(input: PlaywrightLaunchInput) {
    const playwright = require('playwright');
    const timeoutMs = this.resolveTimeoutMs(input.timeoutMs ?? input.options?.timeout);
    const maxAttempts = this.resolveMaxAttempts(input.maxAttempts);
    let lastError: any;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const launchId = randomUUID();
      const launchMarker = `--uniflow-playwright-launch-id=${launchId}`;
      const startedAt = Date.now();
      const options = this.withLaunchGuardOptions(input.options || {}, timeoutMs, launchMarker);
      let launchPromise: Promise<any> | undefined;

      notifyRuntimeStage(input.observer, 'playwright_browser_launch_started', {
        label: input.label,
        attempt,
        maxAttempts,
        timeoutMs,
        headless: options.headless,
      });

      try {
        launchPromise = playwright.chromium.launch(options);
        const browser = await this.withWatchdog(
          launchPromise,
          timeoutMs + WATCHDOG_GRACE_MS,
          input.label,
        );
        notifyRuntimeStage(input.observer, 'playwright_browser_launch_completed', {
          label: input.label,
          attempt,
          elapsedMs: Date.now() - startedAt,
        });
        return browser;
      } catch (error: any) {
        lastError = error;
        notifyRuntimeStage(input.observer, 'playwright_browser_launch_failed', {
          label: input.label,
          attempt,
          elapsedMs: Date.now() - startedAt,
          error: this.formatError(error),
        });

        if (launchPromise) {
          this.closeLateBrowser(launchPromise);
        }

        const cleanup = await this.cleanupLaunchProcesses(launchMarker);
        if (cleanup.killedPids.length > 0 || cleanup.error) {
          notifyRuntimeStage(input.observer, 'playwright_browser_launch_cleanup_completed', {
            label: input.label,
            attempt,
            killedPids: cleanup.killedPids,
            error: cleanup.error,
          });
        }

        if (attempt >= maxAttempts || !this.isRetryableLaunchError(error)) {
          break;
        }

        await this.delay(this.resolveRetryDelayMs(attempt));
      }
    }

    throw new Error(
      `Playwright chromium launch failed after ${maxAttempts} attempt(s) for ${input.label}: ${this.formatError(lastError)}`,
    );
  }

  private withLaunchGuardOptions(
    options: Record<string, any>,
    timeoutMs: number,
    launchMarker: string,
  ): Record<string, any> {
    const existingArgs = Array.isArray(options.args)
      ? options.args.filter((arg: unknown) => typeof arg === 'string' && arg.trim())
      : [];

    return {
      ...options,
      timeout: timeoutMs,
      args: [
        ...existingArgs,
        launchMarker,
      ],
    };
  }

  private async withWatchdog<T>(
    operation: Promise<T>,
    timeoutMs: number,
    label: string,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<T>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`playwright_launch_watchdog_timeout:${label}:${timeoutMs}ms`));
      }, timeoutMs);
    });

    operation.catch(() => undefined);
    try {
      return await Promise.race([operation, timeout]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  private closeLateBrowser(launchPromise: Promise<any>) {
    launchPromise
      .then((browser) => browser?.close?.().catch(() => undefined))
      .catch(() => undefined);
  }

  private async cleanupLaunchProcesses(launchMarker: string) {
    try {
      const processes = await this.listChromiumProcesses();
      const markedProcesses = processes.filter((item) => item.command.includes(launchMarker));
      const killedPids = await this.killProcessForest(markedProcesses, processes);
      return { killedPids };
    } catch (error: any) {
      return {
        killedPids: [] as number[],
        error: this.formatError(error),
      };
    }
  }

  private async listChromiumProcesses(): Promise<ChromiumProcessInfo[]> {
    if (process.platform === 'win32') {
      return [];
    }

    const { stdout } = await execFile('ps', ['-eo', 'pid=,ppid=,args=']);
    return String(stdout || '')
      .split(/\r?\n/g)
      .flatMap((line) => {
        const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
        if (!match) {
          return [];
        }
        const command = match[3] || '';
        if (
          !command.includes('--uniflow-playwright-launch-id=')
          && !/chrom(e|ium)/i.test(command)
        ) {
          return [];
        }
        return [{
          pid: Number(match[1]),
          ppid: Number(match[2]),
          command,
        }];
      });
  }

  private async killProcessForest(
    rootsToKill: ChromiumProcessInfo[],
    processSnapshot: ChromiumProcessInfo[],
  ) {
    if (rootsToKill.length === 0) {
      return [];
    }

    const byParent = new Map<number, ChromiumProcessInfo[]>();
    for (const item of processSnapshot) {
      byParent.set(item.ppid, [...(byParent.get(item.ppid) || []), item]);
    }

    const visit = (item: ChromiumProcessInfo, visited: Set<number>): ChromiumProcessInfo[] => {
      if (visited.has(item.pid)) {
        return [];
      }
      visited.add(item.pid);
      const children = byParent.get(item.pid) || [];
      return [
        ...children.flatMap((child) => visit(child, visited)),
        item,
      ];
    };

    const ordered = rootsToKill.flatMap((root) => visit(root, new Set<number>()));
    const killed: number[] = [];

    for (const item of ordered) {
      if (this.killPid(item.pid, 'SIGTERM')) {
        killed.push(item.pid);
      }
    }

    await this.delay(500);

    for (const item of ordered) {
      if (this.isPidAlive(item.pid)) {
        this.killPid(item.pid, 'SIGKILL');
      }
    }

    return killed;
  }

  private killPid(pid: number, signal: NodeJS.Signals) {
    try {
      process.kill(pid, signal);
      return true;
    } catch {
      return false;
    }
  }

  private isPidAlive(pid: number) {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  private isRetryableLaunchError(error: any) {
    const message = this.formatError(error).toLowerCase();
    return message.includes('timeout')
      || message.includes('target page, context or browser has been closed')
      || message.includes('browser closed')
      || message.includes('exited')
      || message.includes('failed to launch');
  }

  private resolveTimeoutMs(value: unknown) {
    const envValue = Number(process.env.PLAYWRIGHT_LAUNCH_TIMEOUT_MS || process.env.BROWSER_RUNTIME_LAUNCH_TIMEOUT_MS);
    const raw = Number.isFinite(envValue) && envValue > 0 ? envValue : Number(value);
    if (Number.isFinite(raw) && raw > 0) {
      return Math.max(5_000, Math.min(Math.round(raw), 120_000));
    }
    return DEFAULT_LAUNCH_TIMEOUT_MS;
  }

  private resolveMaxAttempts(value: unknown) {
    const envValue = Number(process.env.PLAYWRIGHT_LAUNCH_MAX_ATTEMPTS || process.env.BROWSER_RUNTIME_LAUNCH_MAX_ATTEMPTS);
    const raw = Number.isFinite(envValue) && envValue > 0 ? envValue : Number(value);
    if (Number.isFinite(raw) && raw > 0) {
      return Math.max(1, Math.min(Math.round(raw), 5));
    }
    return DEFAULT_MAX_ATTEMPTS;
  }

  private resolveRetryDelayMs(attempt: number) {
    return Math.min(2_000, 250 * attempt);
  }

  private async delay(ms: number) {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  private formatError(error: any) {
    if (!error) {
      return 'unknown_error';
    }
    return error?.message || String(error);
  }
}

export const playwrightLaunchManager = new PlaywrightLaunchManager();
