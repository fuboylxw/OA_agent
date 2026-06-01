import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../services/prisma.service';
import type {
  BootstrapFlowModelArtifact,
  BootstrapRuntimeFieldContractArtifact,
  BootstrapRuntimeContract,
  BootstrapRuntimeEvidence,
  BootstrapValidationDecision,
} from './contracts/bootstrap-runtime.types';
import { BootstrapArtifactService } from './bootstrap-artifact.service';
import { BootstrapTaskService } from './bootstrap-task.service';
import { BootstrapPublisherService } from './bootstrap-publisher.service';
import { PlanAgent } from './agents/plan.agent';
import { ModelingAgent } from './agents/modeling.agent';
import { RuntimeAgent } from './agents/runtime.agent';
import { CriticAgent } from './agents/critic.agent';
import { SharedToolsService } from './tools/shared-tools.service';

type RuntimeValidationInputResult = {
  processCode: string;
  overall: string;
  failureType?: string;
  reason?: string;
  submit?: unknown;
  query?: unknown;
  runtimeFieldContracts?: BootstrapRuntimeFieldContractArtifact[];
  fieldContracts?: Array<Record<string, any>>;
  flowBlueprint?: Record<string, any> | null;
  declaredFieldCoverage?: Array<Record<string, any>>;
  fieldProbeResults?: Array<Record<string, any>>;
  fieldProbeSummary?: Record<string, any>;
  businessRecordEvidence?: Record<string, any>;
  probeAttempts?: Array<Record<string, any>>;
  probeSummary?: {
    totalAttempts: number;
    submitAttempts: number;
    fieldProbeAttempts: number;
    statusQueryAttempts: number;
    llmAssistUsed: boolean;
    confirmedBy?: 'declared_query_status' | 'dynamic_query_status' | 'field_probe' | null;
  };
  endpointChecks?: Array<{
    category?: string;
    status?: string;
    usable?: boolean;
  }>;
};

@Injectable()
export class BootstrapOrchestratorService {
  private readonly logger = new Logger(BootstrapOrchestratorService.name);

  constructor(
    @Inject('PrismaService') private readonly prisma: PrismaService,
    private readonly sharedTools: SharedToolsService,
    private readonly artifactService: BootstrapArtifactService,
    private readonly taskService: BootstrapTaskService,
    private readonly planAgent: PlanAgent,
    private readonly modelingAgent: ModelingAgent,
    private readonly runtimeAgent: RuntimeAgent,
    private readonly criticAgent: CriticAgent,
    private readonly publisher: BootstrapPublisherService,
  ) {}

  async initializeContext(input: {
    bootstrapJob: any;
    queueJobId?: string;
    recoveryTrigger?: string;
  }) {
    const bootstrapJobId = input.bootstrapJob.id as string;
    const existingSourceBundle = await this.artifactService.findLatestArtifact(bootstrapJobId, 'source_bundle');
    if (existingSourceBundle) {
      return existingSourceBundle;
    }

    const sourceBundle = this.sharedTools.buildSourceBundle(input);
    await this.artifactService.createArtifact({
      bootstrapJobId,
      roundNo: 0,
      artifactType: 'source_bundle',
      artifactKey: 'source_bundle:latest',
      producerAgent: 'plan_agent',
      content: sourceBundle,
    });

    const planningTask = await this.taskService.createTaskRun({
      bootstrapJobId,
      roundNo: 0,
      taskType: 'planning',
      assignedAgent: 'plan_agent',
      inputRefs: ['source_bundle:latest'],
    });

    try {
      const existingArtifacts = await this.artifactService.listArtifacts(bootstrapJobId);
      const plan = await this.planAgent.plan({
        roundNo: 0,
        sourceBundle,
        existingArtifactKeys: existingArtifacts.map((artifact) => artifact.artifactKey),
      });

      await this.artifactService.createArtifact({
        bootstrapJobId,
        roundNo: 0,
        artifactType: 'plan',
        artifactKey: 'plan:round_0',
        producerAgent: 'plan_agent',
        content: plan,
      });

      await this.taskService.completeTaskRun(planningTask.id, ['plan:round_0']);

      const needsModeling = plan.tasks.some((task) => task.taskType === 'modeling');
      if (!needsModeling) {
        return plan;
      }

      const modelingTask = await this.taskService.createTaskRun({
        bootstrapJobId,
        roundNo: 0,
        taskType: 'modeling',
        assignedAgent: 'modeling_agent',
        inputRefs: ['source_bundle:latest', 'plan:round_0'],
      });

      const modelingResult = await this.modelingAgent.analyze({ sourceBundle });
      const outputRefs: string[] = [];

      await this.artifactService.createArtifact({
        bootstrapJobId,
        roundNo: 0,
        artifactType: 'material_map',
        artifactKey: 'material_map:latest',
        producerAgent: 'modeling_agent',
        content: modelingResult.materialMap,
      });
      outputRefs.push('material_map:latest');

      for (const flowArtifact of modelingResult.flowArtifacts) {
        const artifactKey = `flow_ir:${flowArtifact.flowCode}`;
        await this.artifactService.createArtifact({
          bootstrapJobId,
          roundNo: 0,
          artifactType: 'flow_ir',
          artifactKey,
          producerAgent: 'modeling_agent',
          content: flowArtifact,
        });
        outputRefs.push(artifactKey);
      }

      for (const flowDefinitionArtifact of modelingResult.flowDefinitionArtifacts) {
        const artifactKey = `flow_definition:${flowDefinitionArtifact.processCode}`;
        await this.artifactService.createArtifact({
          bootstrapJobId,
          roundNo: 0,
          artifactType: 'flow_definition',
          artifactKey,
          producerAgent: 'modeling_agent',
          content: flowDefinitionArtifact as Record<string, any>,
        });
        outputRefs.push(artifactKey);
      }

      for (const draftFlowModel of modelingResult.draftFlowModels) {
        const artifactKey = `draft_ir:${draftFlowModel.processCode}`;
        await this.artifactService.createArtifact({
          bootstrapJobId,
          roundNo: 0,
          artifactType: 'draft_ir',
          artifactKey,
          producerAgent: 'modeling_agent',
          content: draftFlowModel as Record<string, any>,
        });
        outputRefs.push(artifactKey);

        const latestModelKey = `flow_model_ir:${draftFlowModel.processCode}`;
        await this.artifactService.createArtifact({
          bootstrapJobId,
          roundNo: 0,
          artifactType: 'flow_model_ir',
          artifactKey: latestModelKey,
          producerAgent: 'modeling_agent',
          content: draftFlowModel as Record<string, any>,
        });
        outputRefs.push(latestModelKey);
      }

      for (const semanticAudit of modelingResult.semanticAudits) {
        const artifactKey = `semantic_audit:${semanticAudit.processCode}`;
        await this.artifactService.createArtifact({
          bootstrapJobId,
          roundNo: 0,
          artifactType: 'semantic_audit',
          artifactKey,
          producerAgent: 'modeling_agent',
          content: semanticAudit as Record<string, any>,
        });
        outputRefs.push(artifactKey);
      }

      await this.artifactService.createArtifact({
        bootstrapJobId,
        roundNo: 0,
        artifactType: 'runtime_hypothesis',
        artifactKey: 'runtime_hypothesis:latest',
        producerAgent: 'modeling_agent',
        content: modelingResult.runtimeHypothesis,
      });
      outputRefs.push('runtime_hypothesis:latest');

      await this.taskService.completeTaskRun(modelingTask.id, outputRefs);
      return modelingResult;
    } catch (error: any) {
      await this.taskService.failTaskRun(planningTask.id, error.message || 'planning_failed').catch(() => undefined);
      throw error;
    }
  }

  async evaluateRuntimeValidationGate(input: {
    bootstrapJobId: string;
    validationResults: RuntimeValidationInputResult[];
    flowModels?: BootstrapFlowModelArtifact[];
  }): Promise<{
    runtimeEvidence: BootstrapRuntimeEvidence;
    decision: BootstrapValidationDecision;
    updatedFlowModels: BootstrapFlowModelArtifact[];
  }> {
    const runtimeTask = await this.taskService.createTaskRun({
      bootstrapJobId: input.bootstrapJobId,
      roundNo: 0,
      taskType: 'runtime',
      assignedAgent: 'runtime_agent',
      inputRefs: ['material_map:latest', 'runtime_hypothesis:latest'],
    });

    try {
      const runtimePatches = this.runtimeAgent.buildRuntimePatches({
        validationResults: input.validationResults,
        flowModels: input.flowModels,
      });
      const updatedFlowModels = this.runtimeAgent.applyRuntimePatches({
        flowModels: input.flowModels,
        runtimePatches,
      });
      const runtimeEvidence = this.runtimeAgent.buildRuntimeValidationEvidence({
        validationResults: input.validationResults,
        flowModels: updatedFlowModels,
      });
      const runtimeOutputRefs: string[] = [];
      for (const runtimePatch of runtimePatches) {
        const artifactKey = `runtime_patch:${runtimePatch.processCode}`;
        await this.artifactService.createArtifact({
          bootstrapJobId: input.bootstrapJobId,
          roundNo: 0,
          artifactType: 'runtime_patch',
          artifactKey,
          producerAgent: 'runtime_agent',
          content: runtimePatch as Record<string, any>,
        });
        runtimeOutputRefs.push(artifactKey);
      }
      for (const updatedFlowModel of updatedFlowModels) {
        const artifactKey = `flow_model_ir:${updatedFlowModel.processCode}`;
        await this.artifactService.createArtifact({
          bootstrapJobId: input.bootstrapJobId,
          roundNo: 0,
          artifactType: 'flow_model_ir',
          artifactKey,
          producerAgent: 'runtime_agent',
          content: updatedFlowModel as Record<string, any>,
        });
        runtimeOutputRefs.push(artifactKey);
      }
      await this.artifactService.createArtifact({
        bootstrapJobId: input.bootstrapJobId,
        roundNo: 0,
        artifactType: 'runtime_evidence',
        artifactKey: 'runtime_evidence:runtime_validation',
        producerAgent: 'runtime_agent',
        content: runtimeEvidence,
      });
      runtimeOutputRefs.push('runtime_evidence:runtime_validation');
      await this.taskService.completeTaskRun(runtimeTask.id, runtimeOutputRefs);

      const criticTask = await this.taskService.createTaskRun({
        bootstrapJobId: input.bootstrapJobId,
        roundNo: 0,
        taskType: 'critic',
        assignedAgent: 'critic_agent',
        inputRefs: ['runtime_evidence:runtime_validation'],
      });
      const decision = this.criticAgent.evaluateRuntimeEvidence({
        runtimeEvidence,
        flowModels: updatedFlowModels,
      });
      const criticOutputRefs: string[] = [];
      for (const criticReport of decision.criticReports || []) {
        const artifactKey = `critic_report:${criticReport.processCode}`;
        await this.artifactService.createArtifact({
          bootstrapJobId: input.bootstrapJobId,
          roundNo: 0,
          artifactType: 'critic_report',
          artifactKey,
          producerAgent: 'critic_agent',
          content: criticReport as Record<string, any>,
        });
        criticOutputRefs.push(artifactKey);
      }
      await this.artifactService.createArtifact({
        bootstrapJobId: input.bootstrapJobId,
        roundNo: 0,
        artifactType: 'validation_decision',
        artifactKey: 'validation_decision:pre_publish',
        producerAgent: 'critic_agent',
        content: decision,
      });
      criticOutputRefs.push('validation_decision:pre_publish');
      await this.taskService.completeTaskRun(criticTask.id, criticOutputRefs);

      return {
        runtimeEvidence,
        decision,
        updatedFlowModels,
      };
    } catch (error: any) {
      await this.taskService.failTaskRun(runtimeTask.id, error.message || 'runtime_evidence_failed').catch(() => undefined);
      throw error;
    }
  }

  async runRuntimeValidationRound(input: {
    bootstrapJobId: string;
    validationResults: RuntimeValidationInputResult[];
    flowModels?: BootstrapFlowModelArtifact[];
  }): Promise<{
    runtimeEvidence: BootstrapRuntimeEvidence;
    decision: BootstrapValidationDecision;
    runtimeContract: BootstrapRuntimeContract;
    publishableFlowCodes: string[];
    runtimeReachableFlowCodes: string[];
    contractIncompleteFlowCodes: string[];
    blockedFlowCodes: string[];
  }> {
    const gate = await this.evaluateRuntimeValidationGate({
      bootstrapJobId: input.bootstrapJobId,
      validationResults: input.validationResults,
      flowModels: input.flowModels,
    });
    const runtimeContract = await this.buildPublishBridgeContract({
      bootstrapJobId: input.bootstrapJobId,
      decision: gate.decision,
      validationResults: input.validationResults.map((result) => ({
        processCode: result.processCode,
        overall: result.overall,
        failureType: result.failureType,
        reason: result.reason,
        runtimeFieldContracts: result.runtimeFieldContracts,
        fieldContracts: result.fieldContracts,
        flowBlueprint: result.flowBlueprint,
        fieldProbeSummary: result.fieldProbeSummary,
        fieldProbeResults: result.fieldProbeResults,
        businessRecordEvidence: result.businessRecordEvidence,
      })),
      flowModels: input.flowModels,
      flowModelsOverride: gate.updatedFlowModels,
    });

    return {
      runtimeEvidence: gate.runtimeEvidence,
      decision: gate.decision,
      runtimeContract,
      publishableFlowCodes: runtimeContract.publishableFlowCodes,
      runtimeReachableFlowCodes: runtimeContract.runtimeReachableFlowCodes,
      contractIncompleteFlowCodes: runtimeContract.contractIncompleteFlowCodes,
      blockedFlowCodes: runtimeContract.blockedFlowCodes,
    };
  }

  async buildPublishBridgeContract(input: {
    bootstrapJobId: string;
    decision: BootstrapValidationDecision;
    validationResults: Array<{
      processCode: string;
      overall: string;
      failureType?: string;
      reason?: string;
      runtimeFieldContracts?: Array<Record<string, any>>;
      fieldContracts?: Array<Record<string, any>>;
      flowBlueprint?: Record<string, any> | null;
      fieldProbeSummary?: Record<string, any>;
      fieldProbeResults?: Array<Record<string, any>>;
      businessRecordEvidence?: Record<string, any>;
    }>;
    flowModels?: BootstrapFlowModelArtifact[];
    flowModelsOverride?: BootstrapFlowModelArtifact[];
  }): Promise<BootstrapRuntimeContract> {
    const publishTask = await this.taskService.createTaskRun({
      bootstrapJobId: input.bootstrapJobId,
      roundNo: 0,
      taskType: 'publish',
      assignedAgent: 'publisher',
      inputRefs: ['validation_decision:pre_publish', 'runtime_evidence:runtime_validation'],
    });

    try {
      const runtimeContract = this.publisher.buildRuntimeContract({
        decision: input.decision,
        validationResults: input.validationResults,
        flowModels: input.flowModelsOverride || input.flowModels,
      });
      await this.artifactService.createArtifact({
        bootstrapJobId: input.bootstrapJobId,
        roundNo: 0,
        artifactType: 'runtime_contract',
        artifactKey: 'runtime_contract:pre_publish',
        producerAgent: 'publisher',
        content: runtimeContract,
      });
      await this.taskService.completeTaskRun(publishTask.id, ['runtime_contract:pre_publish']);
      return runtimeContract;
    } catch (error: any) {
      await this.taskService.failTaskRun(publishTask.id, error.message || 'publish_bridge_contract_failed').catch(() => undefined);
      throw error;
    }
  }

  async recordRuntimeOutcome(input: {
    bootstrapJobId: string;
    finalStatus: string;
    reason: string;
    failedProcessCodes?: string[];
    publishedCount?: number;
    publishableFlowCodes?: string[];
    runtimeReachableFlowCodes?: string[];
    contractIncompleteFlowCodes?: string[];
    blockedFlowCodes?: string[];
  }): Promise<BootstrapValidationDecision> {
    const decision = this.criticAgent.evaluateRuntimeOutcome(input);
    await this.artifactService.createArtifact({
      bootstrapJobId: input.bootstrapJobId,
      roundNo: 0,
      artifactType: 'validation_decision',
      artifactKey: 'validation_decision:runtime_outcome',
      producerAgent: 'critic_agent',
      content: {
        ...decision,
        finalStatus: input.finalStatus,
        failedProcessCodes: input.failedProcessCodes || [],
        publishedCount: input.publishedCount,
      },
    });
    return decision;
  }
}
