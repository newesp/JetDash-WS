export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface Logger {
  debug(event: string, fields?: Record<string, unknown>): void;
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

export interface LoggerOptions {
  readonly level?: LogLevel | undefined;
  readonly silent?: boolean | undefined;
}

export function parseLogLevel(raw: string | undefined): LogLevel {
  switch (raw?.toLowerCase()) {
    case 'debug':
      return 'debug';
    case 'warn':
      return 'warn';
    case 'error':
      return 'error';
    default:
      return 'info';
  }
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const minRank = LEVEL_RANK[options.level ?? 'info'];
  const silent = options.silent ?? false;

  const emit = (level: LogLevel, event: string, fields?: Record<string, unknown>): void => {
    if (silent || LEVEL_RANK[level] < minRank) {
      return;
    }
    const payload = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      event,
      ...fields,
    });
    const stream = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
    stream.write(`${payload}\n`);
  };

  return {
    debug: (event, fields) => {
      emit('debug', event, fields);
    },
    info: (event, fields) => {
      emit('info', event, fields);
    },
    warn: (event, fields) => {
      emit('warn', event, fields);
    },
    error: (event, fields) => {
      emit('error', event, fields);
    },
  };
}
