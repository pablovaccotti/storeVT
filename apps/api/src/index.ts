import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEnv } from './config/env.js';
import { assertProductionConfigReady } from './config/production.js';
import { getLogger } from './lib/logger.js';
import { createApp } from './app.js';
import { geoConfigSummary, readGeoConfig } from './modules/geo/config.js';
import {
  createConfiguredNotificationScheduler,
  UNCONFIGURED_PROVIDER,
} from './modules/abandoned/notification-scheduler.js';

// El .env se resuelve desde la ubicación de este archivo (raíz del repo),
// no desde el directorio de trabajo: `npm run -w` ejecuta con cwd del
// workspace y el `dotenv/config` implícito no lo encontraba (ver PROGRESS).
// Vale igual en desarrollo (src/) y compilado (dist/): misma profundidad.
// dotenv no sobrescribe variables ya definidas en el entorno.
dotenv.config({
  path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env'),
});

const env = getEnv();
assertProductionConfigReady(env);
const app = createApp();

// Planificador in-process (B5.4c-R2). Deshabilitado por defecto: sin la variable
// explícita queda en `null` y no se toca la base ni el proveedor de email. Un
// fallo de inicialización no impide servir la API (D09): se registra y se sigue
// sin despacho automático.
let scheduler: ReturnType<typeof createConfiguredNotificationScheduler> = null;
try {
  scheduler = createConfiguredNotificationScheduler();
} catch {
  getLogger().error(
    { step: 'scheduler-init' },
    'No se pudo inicializar el planificador de despacho; la API arranca sin trabajo periódico',
  );
}

const server = app.listen(env.PORT, () => {
  // Resumen sanitizado: informa si la cobertura por distancia está configurada
  // sin registrar claves, coordenadas ni direcciones (B9/M8).
  getLogger().info(
    {
      port: env.PORT,
      prefix: env.API_PREFIX,
      geo: geoConfigSummary(readGeoConfig()),
    },
    'API en marcha',
  );

  if (scheduler) {
    // Arranque posterior al listen: el planificador no compite con el arranque
    // del servidor y sólo corre si está habilitado de forma explícita. El log
    // indica si hay proveedor configurado: con `none` el planificador nunca
    // entrega nada.
    scheduler.start();
    const provider = scheduler.providerName();
    const intervalMinutes = scheduler.intervalMs / 60_000;
    if (provider === UNCONFIGURED_PROVIDER) {
      getLogger().warn(
        { intervalMinutes, provider },
        'Planificador de recuperación activo sin proveedor de email configurado: no se despachará nada',
      );
    } else {
      getLogger().info(
        { intervalMinutes, provider },
        'Planificador de despacho de recuperación activo',
      );
    }
  }
});

let closing = false;

// Apagado ordenado: la red de seguridad se registra antes de esperar nada, se
// detiene el planificador (no programa vueltas nuevas, corta el lote en curso y
// espera la vuelta activa) y después se cierra el servidor HTTP. SIGINT y
// SIGTERM comparten el mismo camino y un segundo aviso no duplica el cierre.
async function shutdown(signal: string): Promise<void> {
  if (closing) {
    return;
  }
  closing = true;
  const logger = getLogger();
  logger.info({ signal }, 'Apagado ordenado: se detiene el planificador y se cierra el servidor');

  // Si `stop()` o el cierre del servidor se cuelgan, el proceso no queda vivo.
  const forced = setTimeout(() => process.exit(1), 10_000);
  forced.unref();

  let failed = false;
  try {
    if (scheduler) {
      await scheduler.stop();
    }
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  } catch (err) {
    failed = true;
    logger.error(
      { step: 'shutdown', error: err instanceof Error ? err.name : 'UnknownError' },
      'El apagado no pudo completarse ordenadamente',
    );
  }

  clearTimeout(forced);
  process.exit(failed ? 1 : 0);
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
