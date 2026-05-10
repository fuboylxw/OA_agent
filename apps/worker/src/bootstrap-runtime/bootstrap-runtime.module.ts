import { Module } from '@nestjs/common';
import { BootstrapOrchestratorService } from './bootstrap-orchestrator.service';
import { BootstrapArtifactService } from './bootstrap-artifact.service';
import { BootstrapTaskService } from './bootstrap-task.service';
import { BootstrapPublisherService } from './bootstrap-publisher.service';
import { PlanAgent } from './agents/plan.agent';
import { ModelingAgent } from './agents/modeling.agent';
import { RuntimeAgent } from './agents/runtime.agent';
import { CriticAgent } from './agents/critic.agent';
import { BootstrapPolicyService } from './policy/bootstrap-policy.service';
import { SharedToolsService } from './tools/shared-tools.service';
import { ModelingToolsService } from './tools/modeling-tools.service';
import { RuntimeToolsService } from './tools/runtime-tools.service';
import { StructuredGuideToolsService } from './tools/structured-guide-tools.service';
import { PrismaModule } from '../services/prisma.module';

@Module({
  imports: [
    PrismaModule,
  ],
  providers: [
    BootstrapOrchestratorService,
    BootstrapArtifactService,
    BootstrapTaskService,
    BootstrapPublisherService,
    PlanAgent,
    ModelingAgent,
    RuntimeAgent,
    CriticAgent,
    BootstrapPolicyService,
    SharedToolsService,
    StructuredGuideToolsService,
    ModelingToolsService,
    RuntimeToolsService,
  ],
  exports: [
    BootstrapOrchestratorService,
    BootstrapArtifactService,
    BootstrapTaskService,
    BootstrapPublisherService,
    PlanAgent,
    ModelingAgent,
    RuntimeAgent,
    CriticAgent,
  ],
})
export class BootstrapRuntimeModule {}
