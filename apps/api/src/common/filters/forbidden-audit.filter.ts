import { AuthUser } from '@infa/shared-types';
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { Request, Response } from 'express';
import { AuditService } from '../../audit/audit.service';

@Catch(ForbiddenException)
export class ForbiddenAuditFilter implements ExceptionFilter {
  private readonly logger = new Logger(ForbiddenAuditFilter.name);

  constructor(private readonly auditService: AuditService) {}

  catch(exception: ForbiddenException, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request & { user?: AuthUser }>();
    const response = ctx.getResponse<Response>();
    const status = exception.getStatus();
    const excResponse = exception.getResponse();

    const message =
      typeof excResponse === 'string'
        ? excResponse
        : ((excResponse as { message?: string | string[] })?.message ??
          exception.message);

    if (request?.user) {
      const reqId = request.headers['x-request-id'];
      const correlationId =
        typeof reqId === 'string' && reqId.trim().length > 0
          ? reqId.trim()
          : crypto.randomUUID();

      const forwarded = request.headers['x-forwarded-for'];
      const ipAddress =
        (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ||
        request.ip ||
        null;

      void this.auditService
        .log({
          orgId: request.user.orgId,
          userId: request.user.id,
          action: 'ACCESS_DENIED',
          entityType: 'SecurityBoundary',
          entityId: request.path || '/',
          category: 'USER_SECURITY',
          result: 'DENIED',
          correlationId,
          newValue: {
            method: request.method,
            path: request.path,
            role: request.user.role,
            reason: message,
          },
          ipAddress,
          userAgent: request.headers['user-agent'] || null,
        })
        .catch((err: unknown) => {
          this.logger.warn(
            `Failed to log ACCESS_DENIED audit: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
    }

    response.status(status).json({
      statusCode: status,
      message,
      error: 'Forbidden',
    });
  }
}