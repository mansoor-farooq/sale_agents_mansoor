import { AuthUser } from '@infa/shared-types';
import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import {
  AuditService,
  inferAuditCategory,
  sanitizeAuditValue,
} from '../../audit/audit.service';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  constructor(private readonly auditService: AuditService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request & { user?: AuthUser }>();
    const response = http.getResponse<Response>();

    if (!request) {
      return next.handle();
    }

    const incomingId = request.headers['x-request-id'];
    const correlationId =
      typeof incomingId === 'string' && incomingId.trim().length > 0
        ? incomingId.trim()
        : crypto.randomUUID();
    request.headers['x-request-id'] = correlationId;
    if (response && typeof response.setHeader === 'function') {
      response.setHeader('X-Request-Id', correlationId);
    }

    if (!MUTATING_METHODS.has(request.method)) {
      return next.handle();
    }

    // Auth and Audit export endpoints write explicit AuditLog entries
    if (request.path.includes('/auth/') || request.path.includes('/audit/')) {
      return next.handle();
    }

    const user = request.user;
    const ipAddress =
      (request.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
      request.ip ||
      null;
    const userAgent = request.headers['user-agent'] || null;

    return next.handle().pipe(
      tap(() => {
        if (!user) {
          return;
        }
        const entityType =
          context.getClass().name.replace(/Controller$/, '') || 'Resource';
        const entityId =
          typeof request.params?.id === 'string' && request.params.id.length > 0
            ? request.params.id
            : request.path;
        const action = `${request.method}_${request.path}`;
        const sanitizedBody = sanitizeAuditValue(request.body);
        const affectedFields =
          sanitizedBody &&
          typeof sanitizedBody === 'object' &&
          !Array.isArray(sanitizedBody)
            ? Object.keys(sanitizedBody as Record<string, unknown>)
            : [];

        void this.auditService
          .log({
            orgId: user.orgId,
            userId: user.id,
            action,
            entityType,
            entityId,
            ipAddress,
            userAgent,
            category: inferAuditCategory(action, entityType),
            result: 'SUCCESS',
            correlationId,
            affectedFields,
            newValue: {
              method: request.method,
              path: request.path,
              body: sanitizedBody,
            },
          })
          .catch((error: unknown) => {
            this.logger.warn(
              `Failed to persist audit log: ${error instanceof Error ? error.message : String(error)}`,
            );
          });
      }),
    );
  }
}