import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { randomUUID } from 'crypto';

type PublicErrorIssue = {
  message: string;
};

function normalizePublicErrorMessages(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => normalizePublicErrorMessages(item));
  }

  if (typeof value === 'string') {
    const normalized = value.trim();
    return normalized ? [normalized] : [];
  }

  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return normalizePublicErrorMessages(
      record.message
        || record.reason
        || record.error
        || record.detail
        || record.description,
    );
  }

  return [];
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const traceId = (request as any).traceId || randomUUID();

    let status: number;
    let message: string | string[];
    let error: string;
    let code: string | undefined;
    let userMessage: string | undefined;
    let issues: PublicErrorIssue[] | undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      message = typeof body === 'string' ? body : (body as any).message || exception.message;
      error = typeof body === 'string' ? body : (body as any).error || 'Error';
      const bodyRecord = body && typeof body === 'object' && !Array.isArray(body)
        ? body as Record<string, any>
        : {};
      code = typeof bodyRecord.code === 'string' ? bodyRecord.code : undefined;
      userMessage = typeof bodyRecord.userMessage === 'string' ? bodyRecord.userMessage : undefined;
      if (Array.isArray(bodyRecord.issues)) {
        issues = bodyRecord.issues
          .flatMap((issue) => normalizePublicErrorMessages(issue?.message || issue?.reason || issue))
          .map((issueMessage) => ({ message: issueMessage }));
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      const mapped = this.mapPrismaError(exception);
      status = mapped.status;
      message = mapped.message;
      error = mapped.error;
    } else if (exception instanceof Prisma.PrismaClientInitializationError) {
      status = HttpStatus.SERVICE_UNAVAILABLE;
      message = '数据库连接不可用';
      error = 'Service Unavailable';
    } else if (exception instanceof Prisma.PrismaClientValidationError) {
      status = HttpStatus.BAD_REQUEST;
      message = '请求数据格式错误';
      error = 'Bad Request';
    } else {
      status = HttpStatus.INTERNAL_SERVER_ERROR;
      message = '服务器内部错误';
      error = 'Internal Server Error';
    }

    const normalizedMessages = normalizePublicErrorMessages(message);
    const responseMessages = normalizedMessages.length > 0 ? normalizedMessages : [String(message || error)];
    if (status === HttpStatus.BAD_REQUEST) {
      code = code || 'USER_INPUT_INVALID';
      userMessage = userMessage || '用户传入的信息有问题，请按提示修改后重试';
      issues = issues?.length
        ? issues
        : responseMessages.map((issueMessage) => ({ message: issueMessage }));
    }

    // Log full details server-side, return sanitized response to client
    if (status >= 500) {
      this.logger.error(
        `[${traceId}] ${request.method} ${request.url} → ${status}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    } else {
      this.logger.warn(
        `[${traceId}] ${request.method} ${request.url} → ${status}: ${message}`,
      );
    }

    response.status(status).json({
      statusCode: status,
      error,
      message: responseMessages,
      ...(code ? { code } : {}),
      ...(userMessage ? { userMessage } : {}),
      ...(issues?.length ? { issues } : {}),
      traceId,
      timestamp: new Date().toISOString(),
    });
  }

  private mapPrismaError(err: Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case 'P2002':
        return { status: HttpStatus.CONFLICT, message: '数据已存在（唯一约束冲突）', error: 'Conflict' };
      case 'P2025':
        return { status: HttpStatus.NOT_FOUND, message: '请求的资源不存在', error: 'Not Found' };
      case 'P2003':
        return { status: HttpStatus.BAD_REQUEST, message: '关联数据不存在（外键约束）', error: 'Bad Request' };
      default:
        return { status: HttpStatus.INTERNAL_SERVER_ERROR, message: '数据库操作失败', error: 'Internal Server Error' };
    }
  }
}
