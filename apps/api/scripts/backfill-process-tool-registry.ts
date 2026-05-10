import 'reflect-metadata';
import { buildProcessToolName } from '@uniflow/shared-types';
import { PrismaService } from '../src/modules/common/prisma.service';
import { ProcessToolRegistryService } from '../src/modules/process-library/process-tool-registry.service';

async function main() {
  const prisma = new PrismaService();
  await prisma.$connect();

  const registryService = new ProcessToolRegistryService(prisma);
  const templates = await prisma.processTemplate.findMany({
    where: {
      status: 'published',
    },
    select: {
      id: true,
      tenantId: true,
      connectorId: true,
      processCode: true,
      processName: true,
      description: true,
      version: true,
      falLevel: true,
      schema: true,
      uiHints: true,
    },
    orderBy: [
      { connectorId: 'asc' },
      { processCode: 'asc' },
      { version: 'desc' },
    ],
  });

  let created = 0;
  let skipped = 0;

  for (const template of templates) {
    const toolName = buildProcessToolName(template.processCode);
    const existing = await prisma.toolRegistry.findFirst({
      where: {
        connectorId: template.connectorId,
        toolName,
      },
      select: {
        activeVersion: {
          select: {
            processTemplateId: true,
          },
        },
      },
    });

    if (existing?.activeVersion?.processTemplateId === template.id) {
      skipped += 1;
      continue;
    }

    await registryService.registerPublishedTemplate({
      id: template.id,
      tenantId: template.tenantId,
      connectorId: template.connectorId,
      processCode: template.processCode,
      processName: template.processName,
      description: template.description,
      version: template.version,
      falLevel: template.falLevel,
      schema: template.schema,
      uiHints: template.uiHints,
    }, {
      sourceType: 'backfill',
    });

    created += 1;
  }

  console.log(JSON.stringify({
    publishedTemplates: templates.length,
    created,
    skipped,
  }, null, 2));

  await prisma.$disconnect();
}

void main().catch(async (error) => {
  console.error(error);
  process.exitCode = 1;
});
