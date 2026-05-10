import type { OAAdapter } from '@uniflow/oa-adapters';
import type { PageRuntimeDefinition, VisionStartContext } from '@uniflow/shared-types';
import type { PlatformTicketResult } from '../adapter-runtime/platform-ticket-broker';
import type { LoadedPageFlow } from '../adapter-runtime/prisma-page-flow-loader';

export interface ApiDeliveryExecutionContext {
  path: 'api';
  adapter: OAAdapter | null;
}

export interface UrlDeliveryExecutionContext {
  path: 'url';
  action: 'submit' | 'queryStatus';
  authConfig: Record<string, any>;
  pageFlow?: LoadedPageFlow;
  ticket: PlatformTicketResult;
  runtime: PageRuntimeDefinition;
  navigation: {
    entryUrl?: string;
    jumpUrlTemplate?: string;
    ticketBrokerUrl?: string;
    portalUrl?: string;
  };
}

export interface VisionObservationContext {
  startContext?: VisionStartContext;
  templateBundleRef?: string;
  ocrReady: boolean;
  snapshotMode?: PageRuntimeDefinition['snapshotMode'];
}

export interface VisionDeliveryExecutionContext {
  path: 'vision';
  action: 'submit' | 'queryStatus';
  authConfig: Record<string, any>;
  pageFlow?: LoadedPageFlow;
  ticket: PlatformTicketResult;
  runtime: PageRuntimeDefinition;
  observation: VisionObservationContext;
}
