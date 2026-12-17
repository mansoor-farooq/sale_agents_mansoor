import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { requestContext } from './request-context';

const SAFE_ID = /^[A-Za-z0-9._-]{8,128}$/;
const QUIET_PATHS = new Set(['/api/metrics', '/api/health']);
const logger = new Logger('HttpRequest');

/**
 * Assigns/propagates x-request-id, binds it to AsyncLocalStorage, and logs one
 * line per finished request. The query string is never logged (may hold tokens).
 */
export function requestLoggingMiddleware(req: Request, res: Response, next: NextFunction) {
  const incoming = req.headers['x-request-id'];
  const requestId =
    typeof incoming === 'string' && SAFE_ID.test(incoming) ? incoming : randomUUID();
  req.headers['x-request-id'] = requestId;
  res.setHeader('x-request-id', requestId);

  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const path = (req.originalUrl ?? req.url).split('?')[0];
    if (QUIET_PATHS.has(path) && res.statusCode < 400) return;
    const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
    const entry = {
      message: 'request completed',
      method: req.method,
      path,
      status: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
    };
    if (res.statusCode >= 500) logger.error(entry);
    else if (res.statusCode >= 400) logger.warn(entry);
    else logger.log(entry);
  });

  requestContext.run({ requestId }, next);
}
