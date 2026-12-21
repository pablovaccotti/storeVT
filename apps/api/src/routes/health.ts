import { Router } from 'express';
import type { HealthResponse, ReadinessResponse } from '@tienda-saas/shared';
import { APP_VERSION } from '../config/env.js';
import { asyncHandler } from '../lib/errors.js';
import { checkDatabase, DB_HEALTH_TIMEOUT_MS } from '../lib/prisma.js';

const startedAt = Date.now();

type CheckDb = () => Promise<boolean>;

async function dbAvailable(checkDb: CheckDb, timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), Math.max(1, Math.floor(timeoutMs)));
    });
    return await Promise.race([
      checkDb().then(
        (value) => value === true,
        () => false,
      ),
      timeout,
    ]);
  } catch {
    return false;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

// Liveness (`/health`) y readiness (`/ready`) se separan para que un orquestador
// no reinicie el proceso por una base caída, pero sí deje de enviarle tráfico.
// `/health` no consulta la base: informa el último estado observado por
// `/ready`, que sí hace una comprobación acotada por timeout.
export function createHealthRouter(
  checkDb: CheckDb = checkDatabase,
  probeTimeoutMs: number = DB_HEALTH_TIMEOUT_MS,
): Router {
  const router = Router();
  let lastKnownDb: 'up' | 'down' = 'down';

  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const body: HealthResponse = {
        status: 'ok',
        version: APP_VERSION,
        uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
        db: lastKnownDb,
      };
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(body);
    }),
  );

  router.get(
    '/ready',
    asyncHandler(async (_req, res) => {
      const dbUp = await dbAvailable(checkDb, probeTimeoutMs);
      lastKnownDb = dbUp ? 'up' : 'down';
      const body: ReadinessResponse = {
        status: dbUp ? 'ready' : 'not_ready',
        version: APP_VERSION,
        db: dbUp ? 'up' : 'down',
      };
      res.setHeader('Cache-Control', 'no-store');
      res.status(dbUp ? 200 : 503).json(body);
    }),
  );

  return router;
}

export const healthRouter = createHealthRouter();
