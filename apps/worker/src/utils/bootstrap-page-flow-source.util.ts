import {
  hasAnyBootstrapPageFlowSourceType,
  hasCurrentBootstrapPageFlowSourceType,
  hasHistoricalBootstrapPageFlowSourceType,
  isDirectLinkPageFlowDefinition,
  normalizeDirectLinkPageFlowDefinition,
  type PageFlowDefinition,
} from '@uniflow/shared-types';

type BootstrapPageFlowSourceLike = {
  sourceType?: string | null;
  metadata?: unknown;
};

export function hasBootstrapPageFlowMaterialSourceType(sourceType?: string | null) {
  return hasAnyBootstrapPageFlowSourceType(sourceType);
}

export function hasCurrentBootstrapPageFlowMaterialSourceType(sourceType?: string | null) {
  return hasCurrentBootstrapPageFlowSourceType(sourceType);
}

export function hasHistoricalBootstrapPageFlowMaterialSourceType(sourceType?: string | null) {
  return hasHistoricalBootstrapPageFlowSourceType(sourceType);
}

export function scoreBootstrapPageFlowSourceCandidate(
  source: { sourceType?: string | null },
  definitions: PageFlowDefinition[],
  input: {
    hasDirectLinkSubmitCapability: (definition?: PageFlowDefinition | null) => boolean;
    hasDirectLinkStatusCapability: (definition?: PageFlowDefinition | null) => boolean;
  },
) {
  const capabilityScore = definitions.reduce((score, definition) => {
    const isDirectLink = isDirectLinkPageFlowDefinition(definition);
    const nonDirectLinkDefinition = definition as PageFlowDefinition;
    const hasSubmit = isDirectLink
      ? input.hasDirectLinkSubmitCapability(definition)
      : Boolean(nonDirectLinkDefinition.actions?.submit?.steps?.length);
    const hasQuery = isDirectLink
      ? input.hasDirectLinkStatusCapability(definition)
      : Boolean(nonDirectLinkDefinition.actions?.queryStatus?.steps?.length);
    const directLinkMaturityBonus = isDirectLink
      ? scoreDirectLinkRuntimeMaturity(definition)
      : 0;
    return score + (hasSubmit ? 100 : 0) + (hasQuery ? 10 : 0) + directLinkMaturityBonus;
  }, 0);

  const normalizedSourceType = String(source.sourceType || '').trim();
  const sourcePriority = hasCurrentBootstrapPageFlowSourceType(normalizedSourceType) && normalizedSourceType === 'page_source_structured'
    ? 3
    : hasCurrentBootstrapPageFlowSourceType(normalizedSourceType) && normalizedSourceType === 'page_source_raw'
      ? 2
      : hasHistoricalBootstrapPageFlowSourceType(normalizedSourceType)
        ? 1
        : 0;

  return capabilityScore * 10 + sourcePriority;
}

function scoreDirectLinkRuntimeMaturity(definition: PageFlowDefinition) {
  const runtime = toRecord(definition.runtime);
  const submitUrl = String(toRecord(runtime.networkSubmit).url || '').trim();
  const statusUrl = String(toRecord(runtime.networkStatus).url || '').trim();
  return (isExplicitRuntimeUrl(submitUrl) ? 15 : 0) + (isExplicitRuntimeUrl(statusUrl) ? 5 : 0);
}

function isExplicitRuntimeUrl(value: string) {
  return Boolean(value && !value.includes('{{'));
}

export function normalizeDefinitionsForBootstrapSourceContext(input: {
  definitions: PageFlowDefinition[];
  source: BootstrapPageFlowSourceLike;
  oaUrl?: string | null;
  accessMode?: string | null;
}): PageFlowDefinition[] {
  const metadata = toRecord(input.source?.metadata);
  const rawPlatformConfig = toRecord(metadata.platformConfig);
  const platformConfig = { ...rawPlatformConfig };
  delete platformConfig.executorMode;

  const sourceAccessMode = String(
    metadata.accessMode
    || input.accessMode
    || '',
  ).trim().toLowerCase();
  const normalizedBusinessBaseUrl = String(
    platformConfig.businessBaseUrl
    || platformConfig.targetBaseUrl
    || input.oaUrl
    || '',
  ).trim() || undefined;
  const normalizedTargetBaseUrl = String(
    platformConfig.targetBaseUrl
    || platformConfig.businessBaseUrl
    || input.oaUrl
    || '',
  ).trim() || undefined;

  return input.definitions.map((definition) => {
    const definitionMetadata = toRecord((definition as Record<string, any>)?.metadata);
    const promotedDefinition = sourceAccessMode === 'direct_link'
      ? {
          ...definition,
          accessMode: 'direct_link',
          sourceType: String((definition as Record<string, any>).sourceType || definitionMetadata.sourceType || 'direct_link').trim() || 'direct_link',
          metadata: {
            ...definitionMetadata,
            accessMode: 'direct_link',
            sourceType: String((definition as Record<string, any>).sourceType || definitionMetadata.sourceType || 'direct_link').trim() || 'direct_link',
          },
        } as PageFlowDefinition
      : definition;
    const normalizedDefinition = isDirectLinkPageFlowDefinition(promotedDefinition)
      ? normalizeDirectLinkPageFlowDefinition({
          definition: promotedDefinition,
          businessBaseUrl: normalizedBusinessBaseUrl,
          targetBaseUrl: normalizedTargetBaseUrl,
        })
      : promotedDefinition;
    const runtime = {
      ...((normalizedDefinition.runtime as Record<string, any> | undefined) || {}),
    };
    const executorMode = String(rawPlatformConfig.executorMode || '').toLowerCase();
    if (!runtime.executorMode && ['browser', 'local', 'http', 'stub'].includes(executorMode)) {
      runtime.executorMode = executorMode;
    }

    return {
      ...normalizedDefinition,
      platform: {
        ...platformConfig,
        ...(normalizedDefinition.platform || {}),
      },
      runtime,
    };
  });
}

function toRecord(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, any>;
}
