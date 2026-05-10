import { Injectable, Logger } from '@nestjs/common';
import { LLMClientFactory, type LLMMessage } from '@uniflow/agent-kernel';
import type { BootstrapPlanResult, BootstrapSourceBundle, BootstrapTaskSpec } from '../contracts/bootstrap-runtime.types';
import { BootstrapPolicyService } from '../policy/bootstrap-policy.service';

const SYSTEM_PROMPT = `你是初始化中心的计划智能体。

你的任务不是解释系统设计，而是根据当前 bootstrap job 的材料与上下文，生成本轮最小必要任务列表。

要求：
1. 只输出 JSON
2. 任务只能使用 planning/modeling/runtime/critic/publish 五类之一
3. 当前第一轮应优先减少最大不确定性，不要一次规划过多无关任务
4. 如果还没有结构化材料地图，应优先规划 modeling
5. 只有在已经存在 flow 候选或运行假设时，才规划 runtime
6. 如果证据已经足够，应规划 critic 或 publish，而不是继续追加任务`;

@Injectable()
export class PlanAgent {
  private readonly logger = new Logger(PlanAgent.name);
  private readonly llmClient = LLMClientFactory.createFromEnv();

  constructor(private readonly policy: BootstrapPolicyService) {}

  async plan(input: {
    roundNo: number;
    sourceBundle: BootstrapSourceBundle;
    existingArtifactKeys: string[];
  }): Promise<BootstrapPlanResult> {
    try {
      return await this.planWithLLM(input);
    } catch (error: any) {
      this.logger.warn(`PlanAgent LLM planning failed, using deterministic fallback: ${error.message}`);
      return this.planDeterministically(input);
    }
  }

  private async planWithLLM(input: {
    roundNo: number;
    sourceBundle: BootstrapSourceBundle;
    existingArtifactKeys: string[];
  }): Promise<BootstrapPlanResult> {
    const messages: LLMMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: JSON.stringify({
          roundNo: input.roundNo,
          sourceBundle: input.sourceBundle,
          existingArtifactKeys: input.existingArtifactKeys,
        }),
      },
    ];

    const response = await this.llmClient.chat(messages, {
      trace: {
        scope: 'worker.bootstrap.plan',
        metadata: {
          bootstrapJobId: input.sourceBundle.jobId,
          roundNo: input.roundNo,
        },
      },
    });

    let content = typeof response.content === 'string' ? response.content.trim() : '';
    if (!content) {
      throw new Error('empty_plan_response');
    }
    if (content.startsWith('```')) {
      content = content.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    }
    const parsed = JSON.parse(content) as Partial<BootstrapPlanResult>;
    const tasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];

    return {
      roundNo: input.roundNo,
      objective: String(parsed.objective || '为当前初始化任务减少最大不确定性').trim(),
      rationale: String(parsed.rationale || '优先建立结构化材料地图与流程候选').trim(),
      tasks: tasks.length > 0
        ? tasks.map((task) => this.normalizeTask(task))
        : this.planDeterministically(input).tasks,
    };
  }

  private planDeterministically(input: {
    roundNo: number;
    sourceBundle: BootstrapSourceBundle;
    existingArtifactKeys: string[];
  }): BootstrapPlanResult {
    const hasMaterialMap = input.existingArtifactKeys.includes('material_map:latest');
    const hasFlowIr = input.existingArtifactKeys.some((key) => key.startsWith('flow_ir:'));
    const hasRuntimeHypothesis = input.existingArtifactKeys.includes('runtime_hypothesis:latest');
    const hasDraftIr = input.existingArtifactKeys.some((key) => key.startsWith('draft_ir:'));

    const tasks: BootstrapTaskSpec[] = [];
    if (!hasMaterialMap || !hasFlowIr || !hasRuntimeHypothesis) {
      tasks.push(this.normalizeTask({
        taskType: 'modeling',
        assignedAgent: 'modeling_agent',
        goal: '把用户初始化材料转换为结构化流程模型与初版运行假设',
        whyNow: '当前仍缺少统一的 MaterialMap / FlowIR / RuntimeHypothesis',
        inputArtifactKeys: ['source_bundle:latest'],
        allowedTools: this.policy.getAllowedTools('modeling_agent'),
        successCriteria: ['产出 material_map:latest', '至少产出 0~N 个 flow_ir:*', '产出 runtime_hypothesis:latest'],
        escalationWhen: ['材料无法区分类型', '流程边界冲突严重'],
        budget: this.policy.getDefaultBudget('modeling'),
      }));
    } else {
      tasks.push(this.normalizeTask({
        taskType: 'runtime',
        assignedAgent: 'runtime_agent',
        goal: hasDraftIr
          ? '进入真实系统补齐字段真实契约，验证日期/选项/附件/控件绑定与提交结构'
          : '基于当前运行假设准备进入真实系统做后续 reachability/runtime 验证',
        whyNow: hasDraftIr
          ? '当前已有 draft IR，但仍需 runtime probe 学习真实字段结构，不能只停留在语义草稿'
          : '已经具备结构化 flow 候选与运行假设',
        inputArtifactKeys: ['material_map:latest', 'runtime_hypothesis:latest'],
        allowedTools: this.policy.getAllowedTools('runtime_agent'),
        successCriteria: hasDraftIr
          ? ['尽可能产出字段契约证据', '降低 semantic-only 字段数量', '产出更精确的 runtime evidence']
          : ['产出后续 runtime evidence 或更精确运行假设'],
        escalationWhen: hasDraftIr
          ? ['认证方案完全不明', '目标入口不可达', '字段真实绑定无法通过 runtime probe 收敛']
          : ['认证方案完全不明', '目标入口不可达'],
        budget: this.policy.getDefaultBudget('runtime'),
      }));
    }

    return {
      roundNo: input.roundNo,
      objective: '为 bootstrap job 建立统一结构化上下文并准备后续运行验证',
      rationale: '第一轮优先建立建模结果，后续再逐步进入真实系统验证。',
      tasks,
    };
  }

  private normalizeTask(task: Partial<BootstrapTaskSpec>): BootstrapTaskSpec {
    const taskType = task.taskType === 'runtime' || task.taskType === 'critic' || task.taskType === 'publish'
      ? task.taskType
      : task.taskType === 'planning'
        ? 'planning'
        : 'modeling';
    const assignedAgent = task.assignedAgent === 'runtime_agent' || task.assignedAgent === 'critic_agent' || task.assignedAgent === 'publisher'
      ? task.assignedAgent
      : task.assignedAgent === 'plan_agent'
        ? 'plan_agent'
        : 'modeling_agent';

    return {
      taskType,
      assignedAgent,
      goal: String(task.goal || '').trim() || '执行本轮 bootstrap 子任务',
      whyNow: String(task.whyNow || '').trim() || '这是当前最优先的不确定性收敛动作',
      inputArtifactKeys: Array.isArray(task.inputArtifactKeys) ? task.inputArtifactKeys : [],
      allowedTools: Array.isArray(task.allowedTools) ? task.allowedTools : this.policy.getAllowedTools(assignedAgent),
      successCriteria: Array.isArray(task.successCriteria) ? task.successCriteria : [],
      escalationWhen: Array.isArray(task.escalationWhen) ? task.escalationWhen : [],
      budget: task.budget || this.policy.getDefaultBudget(taskType),
    };
  }
}
