import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  API_PREFIX: z.string().min(1).default('/api/v1'),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  DATABASE_URL: z.string().default(''),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  UPLOAD_DIR: z.string().min(1).default('uploads'),
  UPLOAD_MAX_MB: z.coerce.number().int().min(1).max(20).default(5),
  IMPORT_MAX_MB: z.coerce.number().int().min(1).max(20).default(2),
  IMPORT_MAX_ROWS: z.coerce.number().int().min(1).max(5000).default(500),
  IMPORT_MAX_ERRORS: z.coerce.number().int().min(1).max(1000).default(100),
  IMPORT_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  CART_ABANDONED_AFTER_MINUTES: z.coerce.number().int().min(1).default(1440),
  CART_EXPIRED_AFTER_DAYS: z.coerce.number().int().min(1).default(30),
  CHECKOUT_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  RESERVATION_TTL_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
  RESERVATION_TTL_MANUAL_MINUTES: z.coerce.number().int().min(1).max(10080).default(60),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

export function getEnv(): Env {
  if (!cached) {
    cached = envSchema.parse(process.env);
  }
  return cached;
}

export const APP_VERSION = '0.1.0';
