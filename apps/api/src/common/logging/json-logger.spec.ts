import { JsonLogger, wantsJsonLogs } from './json-logger';
import { requestContext } from './request-context';

function make(levels?: ConstructorParameters<typeof JsonLogger>[0]) {
  const out: string[] = [];
  const err: string[] = [];
  const logger = new JsonLogger(levels, (l) => out.push(l), (l) => err.push(l));
  return { logger, out, err };
}

describe('JsonLogger', () => {
  it('writes one parseable JSON line with level, context and message', () => {
    const { logger, out } = make();
    logger.log('hello', 'MyService');
    const rec = JSON.parse(out[0]);
    expect(rec).toMatchObject({ level: 'info', context: 'MyService', message: 'hello' });
    expect(typeof rec.ts).toBe('string');
  });

  it('merges object payload fields and keeps the real level', () => {
    const { logger, out } = make();
    logger.warn({ message: 'slow', status: 429, level: 'spoofed' }, 'Http');
    expect(JSON.parse(out[0])).toMatchObject({ level: 'warn', message: 'slow', status: 429 });
  });

  it('sends errors to stderr with the stack separated from the message', () => {
    const { logger, out, err } = make();
    logger.error('boom', 'at stack line', 'Svc');
    expect(out).toHaveLength(0);
    expect(JSON.parse(err[0])).toMatchObject({
      level: 'error',
      message: 'boom',
      stack: 'at stack line',
      context: 'Svc',
    });
  });

  it('serialises Error instances', () => {
    const { logger, err } = make();
    logger.error(new Error('bad'), 'Svc');
    const rec = JSON.parse(err[0]);
    expect(rec.message).toBe('bad');
    expect(rec.stack).toContain('Error: bad');
  });

  it('includes requestId only inside a request context', () => {
    const { logger, out } = make();
    logger.log('outside', 'C');
    requestContext.run({ requestId: 'req-12345678' }, () => logger.log('inside', 'C'));
    expect(JSON.parse(out[0]).requestId).toBeUndefined();
    expect(JSON.parse(out[1]).requestId).toBe('req-12345678');
  });

  it('respects configured levels (debug dropped by default)', () => {
    const { logger, out } = make();
    logger.debug('quiet', 'C');
    expect(out).toHaveLength(0);
  });

  it('does not throw on circular payloads or bigint', () => {
    const { logger, out } = make();
    const a: Record<string, unknown> = { n: BigInt(5) };
    a.self = a;
    logger.log(a, 'C');
    expect(JSON.parse(out[0])).toMatchObject({ n: '5', self: { self: '[Circular]' } });
  });
});

describe('wantsJsonLogs', () => {
  it('defaults to JSON only in production, and LOG_FORMAT overrides', () => {
    expect(wantsJsonLogs({ NODE_ENV: 'production' })).toBe(true);
    expect(wantsJsonLogs({ NODE_ENV: 'development' })).toBe(false);
    expect(wantsJsonLogs({ NODE_ENV: 'production', LOG_FORMAT: 'text' })).toBe(false);
    expect(wantsJsonLogs({ LOG_FORMAT: 'JSON' })).toBe(true);
  });
});
