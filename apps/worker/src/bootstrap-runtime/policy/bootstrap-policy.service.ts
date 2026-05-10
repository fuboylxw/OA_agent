import { Injectable } from '@nestjs/common';
import type { BootstrapAgentName, BootstrapTaskBudget, BootstrapTaskType } from '../contracts/bootstrap-runtime.types';

@Injectable()
export class BootstrapPolicyService {
  getDefaultBudget(taskType: BootstrapTaskType): BootstrapTaskBudget {
    switch (taskType) {
      case 'planning':
        return { maxToolCalls: 4 };
      case 'modeling':
        return { maxToolCalls: 8 };
      case 'runtime':
        return { maxToolCalls: 16, maxBrowserRounds: 3, maxNetworkRounds: 4, maxRepairAttempts: 2 };
      case 'critic':
        return { maxToolCalls: 4 };
      case 'publish':
        return { maxToolCalls: 2 };
      default:
        return { maxToolCalls: 4 };
    }
  }

  getAllowedTools(agent: BootstrapAgentName) {
    switch (agent) {
      case 'plan_agent':
        return ['list_artifacts', 'list_task_runs', 'load_similar_cases'];
      case 'modeling_agent':
        return ['parse_text_guide', 'parse_structured_template', 'analyze_api_doc', 'build_flow_ir', 'normalize_field_semantics'];
      case 'runtime_agent':
        return ['auth_probe', 'login_probe', 'session_verify', 'browser_preflight', 'inspect_field_contracts', 'capture_submit', 'replay_submit', 'replay_query', 'patch_runtime_hypothesis'];
      case 'critic_agent':
        return ['evaluate_evidence', 'compare_fingerprints'];
      case 'publisher':
        return ['publish_runtime_contract'];
      default:
        return [];
    }
  }
}
