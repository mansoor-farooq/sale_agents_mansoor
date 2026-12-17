import type { LoggerService, LogLevel } from '@nestjs/common';
import { currentRequestId } from './request-context';

type Level = 'log' | 'error' | 'warn' | 'debug' | 'verbose' | 'fatal';
type Sink = (line: string) => void;

const LEVEL_NAME: Record<Level, string> = {
  log: 'info',
  error: 'error',
  warn: 'warn',
  debug: 'debug',
  verbose: 'trace',
  fatal: 'fatal',
};

/**
 * Emits one JSON object per line (NDJSON) so log shippers can parse fields
 * instead of regex-matching text. Nest 10's ConsoleLogger has no JSON mode.
 */
export class JsonLogger implements LoggerService {
  constructor(
    private readonly levels: LogLevel[] = ['log', 'error', 'warn', 'fatal'],
    private readonly out: Sink = (l) => process.stdout.write(`${l}\n`),
    private readonly err: Sink = (l) => process.stderr.write(`${l}\n`),
  ) {}

  log(message: unknown, ...rest: unknown[]) {
    this.write('log', message, rest);
  }
  error(message: unknown, ...rest: unknown[]) {
    this.write('error', message, rest);
  }
  warn(message: unknown, ...rest: unknown[]) {
    this.write('warn', message, rest);
  }
  debug(message: unknown, ...rest: unknown[]) {
    this.write('debug', message, rest);
  }
  verbose(message: unknown, ...rest: unknown[]) {
    this.write('verbose', message, rest);
  }
  fatal(message: unknown, ...rest: unknown[]) {
    this.write('fatal', message, rest);
  }

  private write(level: Level, message: unknown, rest: unknown[]) {
    if (!this.levels.includes(level)) return;

    // Nest appends the context name as the last string argument; for errors
    // it may put a stack string just before it.
    const args = [...rest];
    let context: string | undefined;
    if (args.length > 0 && typeof args[args.length - 1] === 'string') {
      context = args.pop() as string;
    }
    let stack: string | undefined;
    if (level === 'error' && args.length > 0 && typeof args[0] === 'string') {
      stack = args.shift() as string;
    }

    const record: Record<string, unknown> = {
      ts: new Date().toISOString(),
      level: LEVEL_NAME[level],
      context,
      requestId: currentRequestId(),
    };

    if (message instanceof Error) {
      record.message = message.message;
      record.stack = stack ?? message.stack;
    } else if (message !== null && typeof message === 'object') {
      const { message: inner, ...fields } = message as Record<string, unknown>;
      record.message = typeof inner === 'string' ? inner : undefined;
      Object.assign(record, fields, { level: LEVEL_NAME[level] });
    } else {
      record.message = String(message);
      if (stack) record.stack = stack;
    }

    const line = safeStringify(record);
    (level === 'error' || level === 'fatal' ? this.err : this.out)(line);
  }
}

function safeStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(value, (_k, v: unknown) => {
    if (typeof v === 'bigint') return v.toString();
    if (v !== null && typeof v === 'object') {
      if (seen.has(v)) return '[Circular]';
      seen.add(v);
    }
    return v;
  });
}

export function resolveLogLevels(env: NodeJS.ProcessEnv = process.env): LogLevel[] {
  return env.LOG_LEVEL === 'debug'
    ? ['log', 'error', 'warn', 'debug', 'verbose', 'fatal']
    : ['log', 'error', 'warn', 'fatal'];
}

/** JSON in production or when LOG_FORMAT=json; Nest's text logger otherwise. */
export function wantsJsonLogs(env: NodeJS.ProcessEnv = process.env): boolean {
  const fmt = env.LOG_FORMAT?.toLowerCase();
  if (fmt === 'json') return true;
  if (fmt === 'text') return false;
  return env.NODE_ENV === 'production';
}
