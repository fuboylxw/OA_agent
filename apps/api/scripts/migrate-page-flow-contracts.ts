import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

type Args = {
  dryRun: boolean;
  tenantId?: string;
};

type NormalizeResult = {
  value: unknown;
  changed: boolean;
};

type MigrationStats = {
  connectors: number;
  bootstrapJobs: number;
  bootstrapSources: number;
  processTemplates: number;
  bootstrapArtifacts: number;
};

const KEY_RENAMES: Record<string, string> = {
  rpaDefinition: 'pageFlowDefinition',
  rpaFlowContent: 'pageFlowContent',
  rpaSourceType: 'pageFlowSourceType',
};

const STRING_RENAMES: Record<string, string> = {
  manual_rpa: 'manual_page_flow',
  rpa_bundle: 'page_flow_bundle',
  rpa_only: 'page_flow_only',
};

function parseArgs(argv: string[]): Args {
  const args: Args = {
    dryRun: true,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    switch (value) {
      case '--write':
        args.dryRun = false;
        break;
      case '--dry-run':
        args.dryRun = true;
        break;
      case '--tenant-id':
        args.tenantId = argv[index + 1];
        index += 1;
        break;
      default:
        break;
    }
  }

  return args;
}

function loadRootEnv() {
  const scriptDir = typeof __dirname === 'string'
    ? __dirname
    : path.dirname(process.argv[1] ? path.resolve(process.argv[1]) : process.cwd());
  const candidatePaths = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../.env'),
    path.resolve(process.cwd(), '../../.env'),
    path.resolve(scriptDir, '../../../.env'),
  ];

  for (const envPath of candidatePaths) {
    if (!fs.existsSync(envPath)) {
      continue;
    }

    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) {
        continue;
      }

      const separatorIndex = line.indexOf('=');
      if (separatorIndex <= 0) {
        continue;
      }

      const key = line.slice(0, separatorIndex).trim();
      if (process.env[key] !== undefined) {
        continue;
      }

      let value = line.slice(separatorIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"'))
        || (value.startsWith('\'') && value.endsWith('\''))
      ) {
        value = value.slice(1, -1);
      }

      process.env[key] = value;
    }
  }
}

function tryParseJsonString(input: string): NormalizeResult {
  const trimmed = input.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return { value: input, changed: false };
  }

  try {
    const parsed = JSON.parse(trimmed);
    const normalized = normalizeLegacyPageFlowContracts(parsed);
    if (!normalized.changed) {
      return { value: input, changed: false };
    }
    return {
      value: JSON.stringify(normalized.value),
      changed: true,
    };
  } catch {
    return { value: input, changed: false };
  }
}

function normalizeLegacyPageFlowContracts(input: unknown): NormalizeResult {
  if (typeof input === 'string') {
    const renamedString = STRING_RENAMES[input];
    if (renamedString) {
      return { value: renamedString, changed: true };
    }

    return tryParseJsonString(input);
  }

  if (Array.isArray(input)) {
    let changed = false;
    const next = input.map((item) => {
      const normalized = normalizeLegacyPageFlowContracts(item);
      changed = changed || normalized.changed;
      return normalized.value;
    });
    return {
      value: changed ? next : input,
      changed,
    };
  }

  if (!input || typeof input !== 'object') {
    return { value: input, changed: false };
  }

  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [rawKey, rawValue] of Object.entries(input as Record<string, unknown>)) {
    const normalizedKey = KEY_RENAMES[rawKey] || rawKey;
    if (normalizedKey !== rawKey) {
      changed = true;
    }

    const normalizedValue = normalizeLegacyPageFlowContracts(rawValue);
    if (normalizedValue.changed) {
      changed = true;
    }

    next[normalizedKey] = normalizedValue.value;
  }

  return {
    value: changed ? next : input,
    changed,
  };
}

function isMissingTableError(error: unknown) {
  if (!error || typeof error !== 'object') {
    return false;
  }
  return (error as { code?: string }).code === 'P2021';
}

async function runOptionalStep(
  skipped: string[],
  name: string,
  task: () => Promise<void>,
) {
  try {
    await task();
  } catch (error) {
    if (isMissingTableError(error)) {
      skipped.push(name);
      return;
    }
    throw error;
  }
}

async function main() {
  loadRootEnv();
  const args = parseArgs(process.argv.slice(2));
  const prisma = new PrismaClient();

  const where = args.tenantId ? { tenantId: args.tenantId } : {};
  const stats: MigrationStats = {
    connectors: 0,
    bootstrapJobs: 0,
    bootstrapSources: 0,
    processTemplates: 0,
    bootstrapArtifacts: 0,
  };
  const skippedTables: string[] = [];

  try {
    const connectors = await prisma.connector.findMany({
      where,
      select: {
        id: true,
        authConfig: true,
      },
    });

    for (const connector of connectors) {
      const normalized = normalizeLegacyPageFlowContracts(connector.authConfig);
      if (!normalized.changed) {
        continue;
      }
      stats.connectors += 1;
      if (!args.dryRun) {
        await prisma.connector.update({
          where: { id: connector.id },
          data: { authConfig: normalized.value as any },
        });
      }
    }

    const bootstrapJobs = await prisma.bootstrapJob.findMany({
      where,
      select: {
        id: true,
        authConfig: true,
      },
    });

    for (const job of bootstrapJobs) {
      const normalized = normalizeLegacyPageFlowContracts(job.authConfig);
      if (!normalized.changed) {
        continue;
      }
      stats.bootstrapJobs += 1;
      if (!args.dryRun) {
        await prisma.bootstrapJob.update({
          where: { id: job.id },
          data: { authConfig: normalized.value as any },
        });
      }
    }

    const bootstrapSources = await prisma.bootstrapSource.findMany({
      where: args.tenantId
        ? {
            bootstrapJob: {
              tenantId: args.tenantId,
            },
          }
        : undefined,
      select: {
        id: true,
        sourceType: true,
        sourceContent: true,
        metadata: true,
      },
    });

    for (const source of bootstrapSources) {
      const normalizedSourceType = STRING_RENAMES[source.sourceType] || source.sourceType;
      const normalizedSourceContent = typeof source.sourceContent === 'string'
        ? tryParseJsonString(source.sourceContent)
        : { value: source.sourceContent, changed: false };
      const normalizedMetadata = normalizeLegacyPageFlowContracts(source.metadata);
      const changed = normalizedSourceType !== source.sourceType
        || normalizedSourceContent.changed
        || normalizedMetadata.changed;
      if (!changed) {
        continue;
      }
      stats.bootstrapSources += 1;
      if (!args.dryRun) {
        await prisma.bootstrapSource.update({
          where: { id: source.id },
          data: {
            sourceType: normalizedSourceType,
            sourceContent: (normalizedSourceContent.value as string | null | undefined) ?? null,
            metadata: normalizedMetadata.value as any,
          },
        });
      }
    }

    const processTemplates = await prisma.processTemplate.findMany({
      where,
      select: {
        id: true,
        uiHints: true,
      },
    });

    for (const template of processTemplates) {
      const normalized = normalizeLegacyPageFlowContracts(template.uiHints);
      if (!normalized.changed) {
        continue;
      }
      stats.processTemplates += 1;
      if (!args.dryRun) {
        await prisma.processTemplate.update({
          where: { id: template.id },
          data: { uiHints: normalized.value as any },
        });
      }
    }

    await runOptionalStep(skippedTables, 'bootstrap_artifacts', async () => {
      const bootstrapArtifacts = await prisma.bootstrapArtifact.findMany({
        where: args.tenantId
          ? {
              bootstrapJob: {
                tenantId: args.tenantId,
              },
            }
          : undefined,
        select: {
          id: true,
          content: true,
        },
      });

      for (const artifact of bootstrapArtifacts) {
        const normalized = normalizeLegacyPageFlowContracts(artifact.content);
        if (!normalized.changed) {
          continue;
        }
        stats.bootstrapArtifacts += 1;
        if (!args.dryRun) {
          await prisma.bootstrapArtifact.update({
            where: { id: artifact.id },
            data: { content: normalized.value as any },
          });
        }
      }
    });

    console.log(JSON.stringify({
      dryRun: args.dryRun,
      tenantId: args.tenantId || null,
      updated: stats,
      skippedTables,
    }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
