import type { NextFunction, Request, Response } from 'express';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { createIdentityRepository } from './repository.js';
import { hashToken } from './tokens.js';

export const SESSION_COOKIE = 'sid';
export const CSRF_COOKIE = 'csrf';
export const CSRF_HEADER = 'x-csrf-token';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: {
        userId: string;
        sessionId: string;
        email: string;
        csrfToken: string;
      };
    }
  }
}

export const requireAuth = asyncHandler(
  async (req: Request, _res: Response, next: NextFunction) => {
    const raw = req.cookies?.[SESSION_COOKIE];
    if (typeof raw !== 'string' || raw.length === 0) {
      throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
    }
    const repo = createIdentityRepository(requireDb());
    const session = await repo.findActiveSession(hashToken(raw));
    if (!session) {
      throw new AppError(401, 'UNAUTHORIZED', 'Sesión inválida o vencida');
    }
    req.auth = {
      userId: session.userId,
      sessionId: session.id,
      email: session.user.email,
      csrfToken: session.csrfToken,
    };
    next();
  },
);

export function requireCsrf(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers[CSRF_HEADER];
  const expected = req.auth?.csrfToken;
  if (!expected || typeof header !== 'string' || header !== expected) {
    next(new AppError(403, 'CSRF_INVALID', 'Token CSRF inválido o ausente'));
    return;
  }
  next();
}
