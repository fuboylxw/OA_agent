import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../services/prisma.service';
import type { BootstrapAgentName, BootstrapTaskBudget, BootstrapTaskType } from './contracts/bootstrap-runtime.types';

@Injectable()
export class BootstrapTaskService {
  constructor(@Inject('PrismaService') private readonly prisma: PrismaService) {}

  async createTaskRun(input: {
    bootstrapJobId: string;
    roundNo?: number;
    taskType: BootstrapTaskType;
    assignedAgent: BootstrapAgentName;
    inputRefs?: string[];
    budget?: BootstrapTaskBudget;
    status?: string;
  }) {
    return this.prisma.bootstrapTaskRun.create({
      data: {
        bootstrapJobId: input.bootstrapJobId,
        roundNo: input.roundNo ?? 0,
        taskType: input.taskType,
        assignedAgent: input.assignedAgent,
        status: input.status || 'running',
        inputRefs: input.inputRefs ? { refs: input.inputRefs } : undefined,
        budget: input.budget as any,
      },
    });
  }

  async completeTaskRun(taskRunId: string, outputRefs?: string[]) {
    return this.prisma.bootstrapTaskRun.update({
      where: { id: taskRunId },
      data: {
        status: 'completed',
        outputRefs: outputRefs ? { refs: outputRefs } : undefined,
      },
    });
  }

  async failTaskRun(taskRunId: string, errorMessage: string) {
    return this.prisma.bootstrapTaskRun.update({
      where: { id: taskRunId },
      data: {
        status: 'failed',
        errorMessage,
      },
    });
  }
}
