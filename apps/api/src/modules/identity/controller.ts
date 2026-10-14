import type { Request, Response } from 'express';
import { z } from 'zod';
import type { CurrentUser } from '@tienda-saas/shared';
import { loginSchema, registerSchema } from '@tienda-saas/validation';
import { getEnv } from '../../config/env.js';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { CSRF_COOKIE, SESSION_COOKIE } from './auth.js';
import { createIdentityRepository } from './repository.js';
import type { IssuedSession, RequestContext } from './service.js';
import { loginUser, logoutSession, registerUser, toCurrentUser } from './service.js';

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const message = result.error.issues[0]?.message ?? 'Datos inválidos';
    throw new AppError(400, 'VALIDATION_ERROR', message);
  }
  return result.data;
}

function requestContext(req: Request): RequestContext {
  const forwarded = req.headers['x-forwarded-for'];
  const firstForwarded =
    typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined;
  return {
    ip: firstForwarded ?? req.ip ?? null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
  };
}

function isSecureCookie(): boolean {
  return getEnv().NODE_ENV === 'production';
}

function setAuthCookies(res: Response, session: IssuedSession): void {
  const secure = isSecureCookie();
  res.cookie(SESSION_COOKIE, session.token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    expires: session.expiresAt,
  });
  res.cookie(CSRF_COOKIE, session.csrfToken, {
    httpOnly: false,
    sameSite: 'lax',
    secure,
    path: '/',
    expires: session.expiresAt,
  });
}

function clearAuthCookies(res: Response): void {
  const secure = isSecureCookie();
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure, path: '/' });
  res.clearCookie(CSRF_COOKIE, { sameSite: 'lax', secure, path: '/' });
}

export const register = asyncHandler(async (req: Request, res: Response) => {
  const input = parseBody(registerSchema, req.body);
  const repo = createIdentityRepository(requireDb());
  const { user, session } = await registerUser(repo, input, requestContext(req));
  setAuthCookies(res, session);
  res.status(201).json({ data: { user } });
});

export const login = asyncHandler(async (req: Request, res: Response) => {
  const input = parseBody(loginSchema, req.body);
  const repo = createIdentityRepository(requireDb());
  const { user, session } = await loginUser(repo, input, requestContext(req));
  setAuthCookies(res, session);
  res.status(200).json({ data: { user } });
});

export const logout = asyncHandler(async (req: Request, res: Response) => {
  const repo = createIdentityRepository(requireDb());
  const auth = req.auth;
  if (!auth) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  await logoutSession(repo, auth.sessionId, auth.userId, requestContext(req));
  clearAuthCookies(res);
  res.status(200).json({ data: { ok: true } });
});

export const me = asyncHandler(async (req: Request, res: Response) => {
  const auth = req.auth;
  if (!auth) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  const repo = createIdentityRepository(requireDb());
  const user = await repo.findUserByEmail(auth.email);
  if (!user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión inválida o vencida');
  }
  const payload: CurrentUser = toCurrentUser(user);
  res.status(200).json({ data: { user: payload } });
});
