import { z } from 'zod';
import { assertGeoConfigReady, readGeoConfig } from '../modules/geo/config.js';
import { readEmailConfig } from '../modules/notifications/email-config.js';
import {
  DEFAULT_EMAIL_PROVIDER,
  emailProviderSchema,
} from '../modules/notifications/email-provider-name.js';

// Se exporta para las pruebas de configuración: `parse` valida sólo el entorno
// declarado, sin disparar las verificaciones de arranque de `getEnv()`.
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  API_PREFIX: z.string().min(1).default('/api/v1'),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  // Base pública del storefront para construir enlaces de recuperación de
  // carrito (B5.3). El default es solo para desarrollo local: producción debe
  // definir el dominio real. El token viaja en el fragmento, nunca en la URL
  // que recibe el servidor.
  STOREFRONT_PUBLIC_URL: z.string().url().default('http://localhost:5173'),
  // Email transaccional (B5.4b-R2). No hay proveedor real todavía: `none`
  // cierra las notificaciones como BLOCKED/NO_PROVIDER y `mock` solo se permite
  // fuera de producción para simular sin afirmar un envío real.
  EMAIL_PROVIDER: emailProviderSchema.default(DEFAULT_EMAIL_PROVIDER),
  EMAIL_FROM: z.string().trim().default(''),
  EMAIL_REPLY_TO: z.string().trim().default(''),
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
  // Planificador in-process del despacho de recuperación (B5.4c-R2). Apagado
  // por defecto: la ausencia de configuración nunca habilita trabajo periódico.
  // Sólo acepta `true`/`false` en minúsculas para que un valor ambiguo detenga
  // el arranque en lugar de interpretarse como habilitado.
  ABANDONED_SCHEDULER_ENABLED: z.enum(['true', 'false']).default('false'),
  ABANDONED_SCHEDULER_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  ABANDONED_SCHEDULER_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(20),
  CHECKOUT_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  RESERVATION_TTL_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
  RESERVATION_TTL_MANUAL_MINUTES: z.coerce.number().int().min(1).max(10080).default(60),
  // Cobertura por distancia (opcional). Se interpretan en
  // `modules/geo/config.ts`; se declaran aquí para que el arranque falle si
  // el esquema general cambia y para dejar documentadas las variables.
  SHIPPING_DISTANCE_ENABLED: z.string().default('false'),
  SHIPPING_DISTANCE_STORE_ID: z.string().default(''),
  SHIPPING_ORIGIN_LAT: z.string().default(''),
  SHIPPING_ORIGIN_LNG: z.string().default(''),
  SHIPPING_LANUS_PRICE: z.string().default(''),
  SHIPPING_DISTANCE_PRICE: z.string().default(''),
  SHIPPING_MAX_ROUTE_METERS: z.string().default('50000'),
  SHIPPING_WHATSAPP_NUMBER: z.string().default(''),
  CARRIER_CREDENTIALS_KEY: z.string().default(''),
  GEOAPIFY_API_KEY: z.string().default(''),
  GEOAPIFY_TIMEOUT_MS: z.string().default('3000'),
  GEOAPIFY_MAX_RETRIES: z.string().default('1'),
  GEOAPIFY_RETRY_DELAY_MS: z.string().default('200'),
  GEOAPIFY_MIN_CONFIDENCE: z.string().default('0.8'),
  GEOAPIFY_TOTAL_DEADLINE_MS: z.string().default('8000'),
  GEOAPIFY_MAX_CONCURRENT: z.string().default('5'),
  GEOAPIFY_DAILY_CREDIT_BUDGET: z.string().default('3000'),
  SHIPPING_GEO_CACHE_TTL_MS: z.string().default('86400000'),
  SHIPPING_GEO_UNRELIABLE_CACHE_TTL_MS: z.string().default('300000'),
  SHIPPING_GEO_CACHE_MAX_ENTRIES: z.string().default('500'),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

export function getEnv(): Env {
  if (!cached) {
    cached = envSchema.parse(process.env);
    // Validación de arranque de email (B5.4c-R0): formato del remitente/respuesta
    // y coherencia con el proveedor. No elige proveedor ni envía nada.
    readEmailConfig(process.env);
    // Validación de arranque de la configuración geográfica (M7/M8): un valor
    // inválido o una combinación incompleta con el flag activo detiene el
    // proceso con un mensaje sanitizado, antes de aceptar solicitudes.
    assertGeoConfigReady(readGeoConfig(process.env));
  }
  return cached;
}

export const APP_VERSION = '0.1.0';
