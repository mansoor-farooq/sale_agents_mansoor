import { ForbiddenException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { Request } from 'express';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * Guard for service-to-service routes: the shared INTERNAL_AGENT_SECRET when one is
 * configured, otherwise loopback only. Same policy as AgentsController.verifyInternalCaller,
 * with a constant-time comparison.
 */
export function assertInternalCaller(secret: string | undefined, req: Request): void {
  const expected = (process.env.INTERNAL_AGENT_SECRET ?? '').trim();

  if (expected) {
    const given = Buffer.from((secret ?? '').trim());
    const wanted = Buffer.from(expected);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
      throw new ForbiddenException('Invalid internal agent secret');
    }
    return;
  }

  const remote = req.ip || req.socket?.remoteAddress || '';
  if (!LOOPBACK.has(remote)) {
    throw new ForbiddenException('Internal endpoint allowed from loopback only');
  }
}
