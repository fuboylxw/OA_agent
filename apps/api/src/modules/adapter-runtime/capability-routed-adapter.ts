import type {
  OAAdapter,
  DiscoverResult,
  HealthCheckResult,
  SubmitRequest,
  SubmitResult,
  StatusResult,
  ReferenceDataResult,
  CancelResult,
  UrgeResult,
  DelegateRequest,
  DelegateResult,
  SupplementRequest,
  SupplementResult,
} from '@uniflow/oa-adapters';
import type { LoadedPageFlow } from './prisma-page-flow-loader';

export class CapabilityRoutedAdapter implements OAAdapter {
  constructor(
    private readonly apiAdapter: OAAdapter | null,
    private readonly pageFlowAdapter: OAAdapter | null,
    private readonly pageFlows: LoadedPageFlow[],
    private readonly options?: {
      preferPageFlowDiscovery?: boolean;
    },
  ) {}

  async discover(): Promise<DiscoverResult> {
    if (this.pageFlowAdapter && this.options?.preferPageFlowDiscovery) {
      return this.pageFlowAdapter.discover();
    }

    if (this.apiAdapter) {
      try {
        return await this.apiAdapter.discover();
      } catch (error) {
        if (this.pageFlowAdapter) {
          return this.pageFlowAdapter.discover();
        }
        throw error;
      }
    }
    if (this.pageFlowAdapter) {
      return this.pageFlowAdapter.discover();
    }
    throw new Error('No adapter configured');
  }

  async healthCheck(): Promise<HealthCheckResult> {
    const apiHealth = this.apiAdapter ? await this.apiAdapter.healthCheck() : null;
    if (apiHealth?.healthy) {
      return apiHealth;
    }

    if (this.pageFlowAdapter) {
      return this.pageFlowAdapter.healthCheck();
    }

    return apiHealth || { healthy: false, latencyMs: 0, message: 'No adapter configured' };
  }

  async submit(request: SubmitRequest): Promise<SubmitResult> {
    const flow = this.pageFlows.find((item) => item.processCode === request.flowCode);
    const submitModes = flow?.executionModes.submit || [];

    if (this.apiAdapter && submitModes.includes('api')) {
      return this.apiAdapter.submit(request);
    }

    if (this.pageFlowAdapter && submitModes.includes('vision')) {
      return this.pageFlowAdapter.submit(request);
    }

    if (this.apiAdapter) {
      return this.apiAdapter.submit(request);
    }

    if (this.pageFlowAdapter) {
      return this.pageFlowAdapter.submit(request);
    }

    return { success: false, errorMessage: 'No adapter available for submit' };
  }

  async queryStatus(submissionId: string): Promise<StatusResult> {
    const hasApiStatus = this.pageFlows.some((flow) => flow.executionModes.queryStatus.includes('api'));
    const hasPageFlowStatus = this.pageFlows.some((flow) => flow.executionModes.queryStatus.includes('vision'));

    if (this.apiAdapter && hasApiStatus) {
      return this.apiAdapter.queryStatus(submissionId);
    }

    if (this.pageFlowAdapter && hasPageFlowStatus) {
      return this.pageFlowAdapter.queryStatus(submissionId);
    }

    if (this.apiAdapter) {
      return this.apiAdapter.queryStatus(submissionId);
    }

    if (this.pageFlowAdapter) {
      return this.pageFlowAdapter.queryStatus(submissionId);
    }

    return { status: 'error', statusDetail: { error: 'No adapter available for status query' } };
  }

  async listReferenceData(datasetCode: string): Promise<ReferenceDataResult> {
    if (this.apiAdapter?.listReferenceData) {
      return this.apiAdapter.listReferenceData(datasetCode);
    }
    throw new Error('Reference data is not configured');
  }

  async cancel(submissionId: string): Promise<CancelResult> {
    if (this.apiAdapter?.cancel) {
      return this.apiAdapter.cancel(submissionId);
    }
    if (this.pageFlowAdapter?.cancel) {
      return this.pageFlowAdapter.cancel(submissionId);
    }
    return { success: false, message: 'Cancel is not configured' };
  }

  async urge(submissionId: string): Promise<UrgeResult> {
    if (this.apiAdapter?.urge) {
      return this.apiAdapter.urge(submissionId);
    }
    if (this.pageFlowAdapter?.urge) {
      return this.pageFlowAdapter.urge(submissionId);
    }
    return { success: false, message: 'Urge is not configured' };
  }

  async delegate(request: DelegateRequest): Promise<DelegateResult> {
    if (this.apiAdapter?.delegate) {
      return this.apiAdapter.delegate(request);
    }
    if (this.pageFlowAdapter?.delegate) {
      return this.pageFlowAdapter.delegate(request);
    }
    return { success: false, message: 'Delegate is not configured' };
  }

  async supplement(request: SupplementRequest): Promise<SupplementResult> {
    if (this.apiAdapter?.supplement) {
      return this.apiAdapter.supplement(request);
    }
    if (this.pageFlowAdapter?.supplement) {
      return this.pageFlowAdapter.supplement(request);
    }
    return { success: false, message: 'Supplement is not configured' };
  }
}
