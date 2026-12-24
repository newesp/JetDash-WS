import { createLogger, parseLogLevel } from './logger.js';
import { createJetDashServer } from './server.js';

const port = Number(process.env['PORT'] ?? '3001');
const corsOrigin = process.env['CORS_ORIGIN'] ?? '*';
const logLevel = parseLogLevel(process.env['LOG_LEVEL']);
const logger = createLogger({ level: logLevel });

const server = createJetDashServer({
  port: Number.isFinite(port) ? port : 3001,
  corsOrigin,
  logLevel,
});

const shutdown = (signal: string): void => {
  logger.info('server.shutdown_signal', { signal });
  void server.close().finally(() => {
    process.exit(0);
  });
};

process.on('SIGINT', () => {
  shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});

void server.start().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  logger.error('server.start_failed', { message });
  process.exit(1);
});
