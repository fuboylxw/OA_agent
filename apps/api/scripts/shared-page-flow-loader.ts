import type { PrismaClient } from '@prisma/client';
import {
  parsePageFlowDefinitions,
  type PageFlowDefinition,
} from '@uniflow/shared-types';

export interface PageFlowLoadInput {
  connectorId?: string;
  processCode?: string;
  processName?: string;
  bootstrapJobId?: string;
  artifactKey?: string;
}

export interface PageFlowLoadResult {
  source: 'template' | 'bootstrap_artifact';
  templateId?: string;
  artifactId?: string;
  artifactKey?: string;
  bootstrapJobId?: string;
  processCode: string;
  processName: string;
  flow: PageFlowDefinition;
}

type ArtifactCandidate = {
  artifactId: string;
  artifactKey: string;
  bootstrapJobId: string;
  processCode: string;
  processName: string;
  flow: PageFlowDefinition;
};

export async function loadPageFlowDefinition(
  prisma: PrismaClient,
  input: PageFlowLoadInput,
): Promise<PageFlowLoadResult> {
  const templateResult = await loadPublishedTemplate(prisma, input);
  if (templateResult) {
    return templateResult;
  }

  const artifactResult = await loadBootstrapArtifact(prisma, input);
  if (artifactResult) {
    return artifactResult;
  }

  const processCode = normalizeString(input.processCode);
  const processName = normalizeString(input.processName);
  const bootstrapJobId = normalizeString(input.bootstrapJobId);
  const connectorId = normalizeString(input.connectorId);
  throw new Error([
    'Unable to resolve page flow definition.',
    connectorId ? `connectorId=${connectorId}` : undefined,
    processCode ? `processCode=${processCode}` : undefined,
    processName ? `processName=${processName}` : undefined,
    bootstrapJobId ? `bootstrapJobId=${bootstrapJobId}` : undefined,
  ].filter(Boolean).join(' '));
}

async function loadPublishedTemplate(
  prisma: PrismaClient,
  input: PageFlowLoadInput,
): Promise<PageFlowLoadResult | null> {
  const processCode = normalizeString(input.processCode);
  const processName = normalizeString(input.processName);
  const connectorId = normalizeString(input.connectorId);
  if (!processCode && !processName) {
    return null;
  }

  const template = await prisma.processTemplate.findFirst({
    where: {
      status: 'published',
      ...(connectorId ? { connectorId } : {}),
      ...(processCode ? { processCode } : {}),
      ...(!processCode && processName ? { processName } : {}),
    },
    select: {
      id: true,
      processCode: true,
      processName: true,
      uiHints: true,
    },
    orderBy: [
      { version: 'desc' },
      { updatedAt: 'desc' },
    ],
  });

  if (!template) {
    return null;
  }

  const uiHints = asRecord(template.uiHints);
  const flow = parseDefinition(uiHints.pageFlowDefinition);
  if (!flow) {
    throw new Error(`Template ${template.id} does not contain a valid pageFlowDefinition`);
  }

  return {
    source: 'template',
    templateId: template.id,
    processCode: normalizeString(flow.processCode) || template.processCode,
    processName: normalizeString(flow.processName) || template.processName,
    flow,
  };
}

async function loadBootstrapArtifact(
  prisma: PrismaClient,
  input: PageFlowLoadInput,
): Promise<PageFlowLoadResult | null> {
  const bootstrapJobId = normalizeString(input.bootstrapJobId);
  if (!bootstrapJobId) {
    return null;
  }

  const explicitArtifactKey = normalizeString(input.artifactKey);
  const processCode = normalizeString(input.processCode);
  const processName = normalizeString(input.processName);
  const artifacts = await prisma.bootstrapArtifact.findMany({
    where: {
      bootstrapJobId,
      artifactType: 'flow_definition',
      ...(explicitArtifactKey ? { artifactKey: explicitArtifactKey } : {}),
      status: {
        not: 'archived',
      },
    },
    orderBy: [
      { roundNo: 'desc' },
      { createdAt: 'desc' },
    ],
  });

  const candidates = artifacts
    .map((artifact) => toArtifactCandidate(artifact))
    .filter((candidate): candidate is ArtifactCandidate => Boolean(candidate));

  if (candidates.length === 0) {
    return null;
  }

  const matched = candidates.find((candidate) => {
    if (explicitArtifactKey) {
      return candidate.artifactKey === explicitArtifactKey;
    }
    if (processCode) {
      return candidate.processCode === processCode
        || candidate.artifactKey === `flow_definition:${processCode}`;
    }
    if (processName) {
      return candidate.processName === processName;
    }
    return false;
  }) || (candidates.length === 1 ? candidates[0] : null);

  if (!matched) {
    throw new Error([
      `Bootstrap job ${bootstrapJobId} contains multiple flow_definition artifacts; selection is ambiguous.`,
      processCode ? `processCode=${processCode}` : undefined,
      processName ? `processName=${processName}` : undefined,
      'Provide --process-code, --process-name, or --artifact-key.',
    ].filter(Boolean).join(' '));
  }

  return {
    source: 'bootstrap_artifact',
    artifactId: matched.artifactId,
    artifactKey: matched.artifactKey,
    bootstrapJobId: matched.bootstrapJobId,
    processCode: matched.processCode,
    processName: matched.processName,
    flow: matched.flow,
  };
}

function toArtifactCandidate(artifact: {
  id: string;
  artifactKey: string;
  bootstrapJobId: string;
  content: unknown;
}) {
  const content = asRecord(artifact.content);
  const flow = parseDefinition(content.definition);
  if (!flow) {
    return null;
  }

  const processCode = normalizeString(flow.processCode)
    || normalizeString(content.processCode);
  if (!processCode) {
    return null;
  }

  return {
    artifactId: artifact.id,
    artifactKey: artifact.artifactKey,
    bootstrapJobId: artifact.bootstrapJobId,
    processCode,
    processName: normalizeString(flow.processName)
      || normalizeString(content.processName)
      || processCode,
    flow,
  } satisfies ArtifactCandidate;
}

function parseDefinition(candidate: unknown) {
  const parsed = parsePageFlowDefinitions(candidate ? [candidate] : []);
  return parsed[0] || null;
}

function asRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, any>
    : {};
}

function normalizeString(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}
