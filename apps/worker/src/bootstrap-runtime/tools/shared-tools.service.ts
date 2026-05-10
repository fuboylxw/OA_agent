import { Injectable } from '@nestjs/common';
import type { BootstrapSourceBundle } from '../contracts/bootstrap-runtime.types';

const SENSITIVE_KEYS = new Set([
  'password',
  'token',
  'accessToken',
  'refreshToken',
  'secret',
  'appSecret',
  'serviceToken',
  'cookie',
  'cookies',
  'authorization',
]);

@Injectable()
export class SharedToolsService {
  buildSourceBundle(input: {
    bootstrapJob: any;
    queueJobId?: string;
    recoveryTrigger?: string;
  }): BootstrapSourceBundle {
    const { bootstrapJob, queueJobId, recoveryTrigger } = input;
    const authConfig = this.toRecord(bootstrapJob.authConfig);

    return this.redactSensitiveData({
      jobId: bootstrapJob.id,
      tenantId: bootstrapJob.tenantId,
      connectorId: bootstrapJob.connectorId || null,
      connectorName: bootstrapJob.connector?.name || null,
      jobName: bootstrapJob.name || null,
      oaUrl: bootstrapJob.oaUrl || null,
      status: bootstrapJob.status,
      identityScope: bootstrapJob.identityScope || null,
      accessMode: typeof authConfig.accessMode === 'string' ? authConfig.accessMode : null,
      bootstrapMode: typeof authConfig.bootstrapMode === 'string' ? authConfig.bootstrapMode : null,
      authType: typeof authConfig.authType === 'string' ? authConfig.authType : null,
      hasAuthSeed: Object.keys(authConfig).length > 0,
      queueJobId: queueJobId || null,
      recoveryTrigger: recoveryTrigger || null,
      sources: Array.isArray(bootstrapJob.sources)
        ? bootstrapJob.sources.map((source: any) => ({
            id: source.id,
            sourceType: source.sourceType,
            sourceUrl: source.sourceUrl || null,
            sourceContent: typeof source.sourceContent === 'string'
              ? source.sourceContent
              : null,
            metadata: this.toRecord(source.metadata),
          }))
        : [],
    }) as BootstrapSourceBundle;
  }

  redactSensitiveData<T>(value: T): T {
    return this.redact(value) as T;
  }

  summarizeContentKind(content: string | null | undefined) {
    const text = String(content || '').trim();
    if (!text) return 'empty';
    if (/^\s*[{[]/.test(text)) return 'json_like';
    if (/openapi\s*:/i.test(text) || /"openapi"\s*:/i.test(text) || /swagger\s*:/i.test(text)) return 'openapi_like';
    if (/^(?:#|\s)*流程\s*[:：]/m.test(text) || /(?:用户办理时需要补充的信息|需要上传的材料|测试样例)/u.test(text)) {
      return 'structured_text_guide';
    }
    return 'plain_text';
  }

  private redact(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => this.redact(item));
    }

    if (!value || typeof value !== 'object') {
      return value;
    }

    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => {
        if (SENSITIVE_KEYS.has(key)) {
          return [key, '[REDACTED]'];
        }
        return [key, this.redact(item)];
      }),
    );
  }

  private toRecord(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    return value as Record<string, any>;
  }
}
