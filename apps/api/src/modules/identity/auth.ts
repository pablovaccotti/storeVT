import type { NextFunction, Request, Response } from 'express';
import { Role, TenantStatus } from '@prisma/client';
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
      tenant?: {
        tenantId: string;
        role: Role;
        tenantStatus: TenantStatus;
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

// En superficies con identidad mixta (carrito B5.0): si hay sesión válida se
// exige CSRF como en toda mutación autenticada con cookies; el invitado (sin
// sesión) sigue el régimen público (cookie propia + SameSite=Lax).
export function requireCsrfForSession(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth) {
    next();
    return;
  }
  requireCsrf(req, res, next);
}

// Autenticación oportunista para superficies públicas (carrito, B5.0): si hay
// sesión válida se expone `req.auth`; si no, continúa como invitado sin 401.
export const optionalAuth = asyncHandler(
  async (req: Request, _res: Response, next: NextFunction) => {
    const raw = req.cookies?.[SESSION_COOKIE];
    if (typeof raw !== 'string' || raw.length === 0) {
      next();
      return;
    }
    const repo = createIdentityRepository(requireDb());
    const session = await repo.findActiveSession(hashToken(raw));
    if (!session) {
      next();
      return;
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

// Resuelve el tenant desde `req.params.tenantId` y verifica membresía vigente
// (D08). Ante un tenant ajeno responde 404 para no revelar su existencia.
export const requireTenant = asyncHandler(
  async (req: Request, _res: Response, next: NextFunction) => {
    const auth = req.auth;
    if (!auth) {
      throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
    }
    const tenantId = req.params['tenantId'];
    if (typeof tenantId !== 'string' || tenantId.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador del comercio');
    }
    const repo = createIdentityRepository(requireDb());
    const membership = await repo.findMembership(auth.userId, tenantId);
    if (!membership) {
      throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    }
    if (membership.tenant.status !== TenantStatus.ACTIVE) {
      throw new AppError(403, 'TENANT_SUSPENDED', 'Comercio suspendido');
    }
    req.tenant = {
      tenantId: membership.tenantId,
      role: membership.role,
      tenantStatus: membership.tenant.status,
    };
    next();
  },
);

export function requireRole(...allowed: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const tenant = req.tenant;
    if (!tenant) {
      next(new AppError(401, 'UNAUTHORIZED', 'Sesión requerida'));
      return;
    }
    if (!allowed.includes(tenant.role)) {
      next(new AppError(403, 'FORBIDDEN', 'Permisos insuficientes'));
      return;
    }
    next();
  };
}
