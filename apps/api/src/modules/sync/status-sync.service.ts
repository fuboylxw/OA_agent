import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { ChatSessionProcessService } from '../common/chat-session-process.service';
import { buildStatusEventRemoteId } from '@uniflow/shared-types';
import {
  ACTIVE_SUBMISSION_STATUSES,
  interpretExternalStatusToSubmissionStatus,
  isUnsupportedStatusQueryResult,
} from '../common/submission-status.util';
import { mapSubmissionStatusToChatProcessStatus } from '../common/chat-process-state';
import { buildConversationRestoreState } from '../common/chat-retention.util';
import { DeliveryOrchestratorService } from '../delivery-runtime/delivery-orchestrator.service';

@Injectable()
export class StatusSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chatSessionProcessService: ChatSessionProcessService,
    private readonly deliveryOrchestrator: DeliveryOrchestratorService,
  ) {}

  async run(syncJob: {
    id: string;
    tenantId: string;
    connectorId: string;
  }) {
    const templateIds = await this.prisma.processTemplate.findMany({
      where: {
        tenantId: syncJob.tenantId,
        connectorId: syncJob.connectorId,
      },
      select: {
        id: true,
        processCode: true,
        processName: true,
      },
    });

    const submissions = await this.prisma.submission.findMany({
      where: {
        tenantId: syncJob.tenantId,
        templateId: { in: templateIds.map((item) => item.id) },
        status: { in: [...ACTIVE_SUBMISSION_STATUSES] },
      },
      select: {
        id: true,
        status: true,
        oaSubmissionId: true,
        templateId: true,
        updatedAt: true,
      },
      take: 200,
      orderBy: { updatedAt: 'desc' },
    });

    let syncedStatuses = 0;
    let failedStatuses = 0;
    let deduplicatedStatuses = 0;

    for (const submission of submissions) {
      if (!submission.oaSubmissionId) {
        continue;
      }

      try {
        const previousStatus = submission.status;
        const template = templateIds.find((item) => item.id === submission.templateId);
        const execution = await this.deliveryOrchestrator.queryStatus({
          templateId: submission.templateId,
          connectorId: syncJob.connectorId,
          processCode: (template as any)?.processCode || '',
          processName: (template as any)?.processName || (template as any)?.processCode || '',
          tenantId: syncJob.tenantId,
          submissionId: submission.oaSubmissionId,
        });
        const result = execution.statusResult;
        if (isUnsupportedStatusQueryResult(result)) {
          continue;
        }
        const statusInterpretation = await interpretExternalStatusToSubmissionStatus({
          externalStatus: result.status,
          fallbackStatus: previousStatus,
          payload: result as Record<string, any>,
          statusDetail: result.statusDetail as Record<string, any> | undefined,
          source: 'status_poll',
          trace: {
            scope: 'api.status_sync.runtime_judgement',
            traceId: `status-sync:${submission.id}`,
            tenantId: syncJob.tenantId,
          },
        });
        const mappedStatus = statusInterpretation.mappedStatus;
        const remoteEventId = buildStatusEventRemoteId(submission.oaSubmissionId, result as Record<string, any>);

        const eventCreated = await this.createSubmissionEvent({
          data: {
            tenantId: syncJob.tenantId,
            submissionId: submission.id,
            eventType: 'status_synced',
            eventSource: 'oa_pull',
            remoteEventId,
            eventTime: new Date(),
            status: result.status,
            payload: result as any,
          },
        });

        if (eventCreated) {
          await this.prisma.submissionStatus.create({
            data: {
              submissionId: submission.id,
              status: result.status,
              statusDetail: result as any,
            },
          });
          syncedStatuses += 1;
        } else {
          deduplicatedStatuses += 1;
        }

        await this.prisma.submission.update({
          where: { id: submission.id },
          data: {
            status: mappedStatus,
            ...buildConversationRestoreState(
              mapSubmissionStatusToChatProcessStatus(mappedStatus),
            ),
          },
        });

        if (eventCreated || mappedStatus !== previousStatus) {
          await this.chatSessionProcessService.syncSubmissionStatusToSession({
            submissionId: submission.id,
            previousSubmissionStatus: previousStatus,
            externalStatus: result.status,
            payload: result as Record<string, any>,
            createStatusMessage: eventCreated,
          });
        }
      } catch {
        failedStatuses += 1;
      }
    }

    return {
      syncJobId: syncJob.id,
      syncDomain: 'status',
      candidateSubmissions: submissions.length,
      oaTrackedSubmissions: submissions.filter((item) => !!item.oaSubmissionId).length,
      syncedStatuses,
      failedStatuses,
      deduplicatedStatuses,
      cursorValue: new Date().toISOString(),
      lastVersion: submissions[0]?.updatedAt.toISOString() || null,
      cursorMetadata: {
        candidateSubmissions: submissions.length,
        syncedStatuses,
        failedStatuses,
        deduplicatedStatuses,
      },
    };
  }

  private async createSubmissionEvent(input: {
    data: Prisma.SubmissionEventUncheckedCreateInput;
  }) {
    try {
      await this.prisma.submissionEvent.create(input);
      return true;
    } catch (error) {
      if (this.isDuplicateSubmissionEventError(error)) {
        return false;
      }
      throw error;
    }
  }
  private isDuplicateSubmissionEventError(error: unknown) {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }
}
