import {
  getProcessRuntimePaths,
  resolveProcessRuntimeManifest,
  type DeliveryPath,
  type PageFlowDefinition,
} from '@uniflow/shared-types';
import type { LoadedPageFlow } from '../adapter-runtime/prisma-page-flow-loader';

export function resolveInlineLoadedPageFlow(input: {
  processCode: string;
  processName: string;
  uiHints?: Record<string, any> | null;
}): LoadedPageFlow | null {
  const uiHints = input.uiHints && typeof input.uiHints === 'object' && !Array.isArray(input.uiHints)
    ? input.uiHints
    : {};
  const runtimeManifest = resolveProcessRuntimeManifest(uiHints).manifest;
  const definitionCandidate = runtimeManifest?.definition
    || (uiHints.pageFlowDefinition && typeof uiHints.pageFlowDefinition === 'object' && !Array.isArray(uiHints.pageFlowDefinition)
      ? uiHints.pageFlowDefinition
      : null);
  if (!definitionCandidate || typeof definitionCandidate !== 'object' || Array.isArray(definitionCandidate)) {
    return null;
  }

  const definition = definitionCandidate as PageFlowDefinition;
  const processCode = String(definition.processCode || input.processCode || '').trim();
  const processName = String(definition.processName || input.processName || processCode).trim();
  if (!processCode || !processName) {
    return null;
  }

  return {
    processCode,
    processName,
    executionModes: {
      submit: getProcessRuntimePaths(uiHints, 'submit') as DeliveryPath[],
      queryStatus: getProcessRuntimePaths(uiHints, 'queryStatus') as DeliveryPath[],
    },
    definition,
  };
}
