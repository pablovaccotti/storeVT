import { Router } from 'express';
import type { HealthResponse } from '@tienda-saas/shared';
import { APP_VERSION } from '../config/env.js';
import { asyncHandler } from '../lib/errors.js';
import { checkDatabase } from '../lib/prisma.js';

const startedAt = Date.now();

export const healthRouter = Router();

healthRouter.get(
  '/health',
  asyncHandler(async (_req, res) => {
    const dbUp = await checkDatabase();
    const body: HealthResponse = {
      status: 'ok',
      version: APP_VERSION,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      db: dbUp ? 'up' : 'down',
    };
    res.status(200).json(body);
  }),
);
