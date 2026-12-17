import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import { currentRequestId } from './request-context';
import { requestLoggingMiddleware } from './request-logging.middleware';

function run(headers: Record<string, string>, url: string, status: number) {
  const req = { headers: { ...headers }, method: 'GET', originalUrl: url, url } as never;
  const res = Object.assign(new EventEmitter(), {
    statusCode: status,
    headers: {} as Record<string, string>,
    setHeader(k: string, v: string) {
      this.headers[k] = v;
    },
  }) as never as EventEmitter & { statusCode: number; headers: Record<string, string> };
  let seenInNext: string | undefined;
  requestLoggingMiddleware(req, res as never, () => {
    seenInNext = currentRequestId();
  });
  res.emit('finish');
  return { req: req as { headers: Record<string, string> }, res, seenInNext };
}

describe('requestLoggingMiddleware', () => {
  let logSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('reuses a safe incoming x-request-id and echoes it', () => {
    const { res, req, seenInNext } = run({ 'x-request-id': 'abc-12345678' }, '/api/leads', 200);
    expect(res.headers['x-request-id']).toBe('abc-12345678');
    expect(req.headers['x-request-id']).toBe('abc-12345678');
    expect(seenInNext).toBe('abc-12345678');
  });

  it('replaces an unsafe incoming id with a generated uuid', () => {
    const { res } = run({ 'x-request-id': 'bad id\r\nX: y' }, '/api/leads', 200);
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('logs method, path without query string, status and duration', () => {
    run({}, '/api/leads?token=secret', 200);
    const entry = logSpy.mock.calls[0][0];
    expect(entry).toMatchObject({ method: 'GET', path: '/api/leads', status: 200 });
    expect(entry.durationMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(entry)).not.toContain('secret');
  });

  it('uses warn for 4xx and error for 5xx', () => {
    run({}, '/api/x', 404);
    run({}, '/api/x', 503);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('stays quiet for healthy metrics/health scrapes but not failures', () => {
    run({}, '/api/metrics', 200);
    run({}, '/api/health', 200);
    expect(logSpy).not.toHaveBeenCalled();
    run({}, '/api/health', 500);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });
});
