import { Injectable } from '@nestjs/common';
import type {
  BootstrapRuntimeContract,
  BootstrapValidationDecision,
} from './contracts/bootstrap-runtime.types';

@Injectable()
export class BootstrapPublisherService {
  buildRuntimeContract(input: {
    decision: BootstrapValidationDecision;
    validationResults: Array<{
      processCode: string;
      overall: string;
      failureType?: string;
      reason?: string;
    }>;
  }): BootstrapRuntimeContract {
    const publishableFlowCodes = [...new Set(input.decision.publishableFlowCodes || [])];
    const blockedFlowCodes = [...new Set([
      ...(input.decision.blockedFlowCodes || []),
      ...input.validationResults
        .filter((result) => !publishableFlowCodes.includes(result.processCode))
        .map((result) => result.processCode),
    ])];

    return {
      contractSource: 'runtime_compile_contract',
      publishableFlowCodes,
      blockedFlowCodes,
      flowContracts: input.validationResults.map((result) => ({
        processCode: result.processCode,
        publishable: publishableFlowCodes.includes(result.processCode),
        overall: result.overall,
        reason: result.reason || null,
        failureType: result.failureType || null,
      })),
      notes: [
        publishableFlowCodes.length > 0
          ? `允许发布 ${publishableFlowCodes.length} 个流程。`
          : '当前没有可发布流程。',
        blockedFlowCodes.length > 0
          ? `阻断 ${blockedFlowCodes.length} 个流程，需继续验证或修复。`
          : '当前没有被阻断的流程。',
        `发布决策：${input.decision.decision}`,
      ],
    };
  }
}
