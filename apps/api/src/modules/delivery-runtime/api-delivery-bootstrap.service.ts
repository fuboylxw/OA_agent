import { Injectable } from '@nestjs/common';
import { AdapterRuntimeService } from '../adapter-runtime/adapter-runtime.service';
import type { ApiDeliveryExecutionContext } from './delivery-bootstrap.types';

@Injectable()
export class ApiDeliveryBootstrapService {
  constructor(private readonly adapterRuntimeService: AdapterRuntimeService) {}

  async prepare(input: {
    templateId?: string;
    connectorId: string;
    processCode: string;
    processName: string;
    uiHints?: Record<string, any>;
    tenantId?: string;
    userId?: string;
  }): Promise<ApiDeliveryExecutionContext> {
    const adapter = await this.adapterRuntimeService.createApiAdapterForConnector(
      input.connectorId,
      [{ flowCode: input.processCode, flowName: input.processName }],
      {
        tenantId: input.tenantId,
        userId: input.userId,
      },
      input.templateId,
      input.uiHints,
    );

    return {
      path: 'api',
      adapter,
    };
  }
}
