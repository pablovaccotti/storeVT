import pino from 'pino';
import { getEnv } from '../config/env.js';

let logger: pino.Logger | null = null;

export function getLogger(): pino.Logger {
  if (!logger) {
    const env = getEnv();
    logger = pino({
      level: env.LOG_LEVEL,
      base: { service: 'api', env: env.NODE_ENV },
    });
  }
  return logger;
}
