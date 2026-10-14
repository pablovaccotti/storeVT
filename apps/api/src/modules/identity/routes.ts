import rateLimit from 'express-rate-limit';
import { Router } from 'express';
import { requireAuth, requireCsrf } from './auth.js';
import * as controller from './controller.js';

function authLimiter(limit: number) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: { code: 'RATE_LIMITED', message: 'Demasiados intentos, probá más tarde' },
    },
  });
}

export const identityRouter = Router();

identityRouter.post('/auth/register', authLimiter(20), controller.register);
identityRouter.post('/auth/login', authLimiter(10), controller.login);
identityRouter.post('/auth/logout', requireAuth, requireCsrf, controller.logout);
identityRouter.get('/auth/me', requireAuth, controller.me);
