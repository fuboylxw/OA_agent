import { PrismaService } from '../common/prisma.service';
import {
  getProcessRuntimePaths,
  resolveProcessRuntimeManifest,
  type DeliveryPath,
  type PageFlowDefinition,
} from '@uniflow/shared-types';

export interface LoadedPageFlow {
  processCode: string;
  processName: string;
  executionModes: {
    submit: DeliveryPath[];
    queryStatus: DeliveryPath[];
  };
  definition: PageFlowDefinition;
}

export class PrismaPageFlowLoader {
  constructor(private readonly prisma: PrismaService) {}

  async loadFlows(connectorId: string): Promise<LoadedPageFlow[]> {
    const templates = await this.prisma.processTemplate.findMany({
      where: {
        connectorId,
        status: 'published',
      },
      select: {
        processCode: true,
        processName: true,
        uiHints: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    const flows: LoadedPageFlow[] = [];

    for (const template of templates) {
      const uiHints = (template.uiHints as Record<string, any> | null) || {};
      const definition = resolveProcessRuntimeManifest(uiHints).manifest?.definition;
      if (!definition) {
        continue;
      }

      flows.push({
        processCode: template.processCode,
        processName: template.processName,
        executionModes: {
          submit: getProcessRuntimePaths(uiHints, 'submit'),
          queryStatus: getProcessRuntimePaths(uiHints, 'queryStatus'),
        },
        definition: definition,
      });
    }

    return flows;
  }
}
