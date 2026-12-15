import type { User } from '@prisma/client';
import type { CurrentUser } from '@tienda-saas/shared';
import type { LoginInput, RegisterInput } from '@tienda-saas/validation';
import { getEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { safeAudit } from '../../lib/audit.js';
import { normalizeEmail } from '../../lib/normalize-email.js';
import type { RequestContext } from '../../lib/validation.js';
import { hashPassword, verifyPassword } from './password.js';
import {
  AmbiguousEmailIdentityError,
  isUserEmailUniqueViolation,
  type IdentityRepository,
} from './repository.js';
import { hashToken, newCsrfToken, newSessionToken } from './tokens.js';

export type { RequestContext };

export interface IssuedSession {
  token: string;
  csrfToken: string;
  expiresAt: Date;
}

export function toCurrentUser(user: Pick<User, 'id' | 'email' | 'name'>): CurrentUser {
  return { id: user.id, email: user.email, name: user.name };
}

async function issueSession(
  repo: IdentityRepository,
  userId: string,
  ctx: RequestContext,
): Promise<IssuedSession> {
  const token = newSessionToken();
  const csrfToken = newCsrfToken();
  const expiresAt = new Date(Date.now() + getEnv().SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
  await repo.createSession({
    tokenHash: hashToken(token),
    userId,
    csrfToken,
    expiresAt,
    ipAddress: ctx.ip,
    userAgent: ctx.userAgent,
  });
  return { token, csrfToken, expiresAt };
}

export async function registerUser(
  repo: IdentityRepository,
  input: RegisterInput,
  ctx: RequestContext,
): Promise<{ user: CurrentUser; session: IssuedSession }> {
  const email = normalizeEmail(input.email);
  let existing: User | null;
  try {
    existing = await repo.findUserByNormalizedEmail(email);
  } catch (err) {
    if (err instanceof AmbiguousEmailIdentityError) {
      throw new AppError(
        409,
        'EMAIL_IDENTITY_AMBIGUOUS',
        'No se pudo identificar unívocamente la identidad del correo',
      );
    }
    throw err;
  }
  if (existing) {
    throw new AppError(409, 'EMAIL_TAKEN', 'El correo ya está registrado');
  }
  let user: User;
  try {
    user = await repo.createUser({
      email,
      name: input.name ?? null,
      passwordHash: await hashPassword(input.password),
    });
  } catch (err) {
    if (isUserEmailUniqueViolation(err)) {
      throw new AppError(409, 'EMAIL_TAKEN', 'El correo ya está registrado');
    }
    throw err;
  }
  const session = await issueSession(repo, user.id, ctx);
  await safeAudit(repo, {
    action: 'auth.register',
    actorUserId: user.id,
    entity: 'User',
    entityId: user.id,
    ipAddress: ctx.ip,
  });
  return { user: toCurrentUser(user), session };
}

export async function loginUser(
  repo: IdentityRepository,
  input: LoginInput,
  ctx: RequestContext,
): Promise<{ user: CurrentUser; session: IssuedSession }> {
  let user: User | null;
  try {
    user = await repo.findUserByNormalizedEmail(normalizeEmail(input.email));
  } catch (err) {
    if (err instanceof AmbiguousEmailIdentityError) {
      // No se elige un actor ni se escribe sesión/auditoría para una identidad ambigua.
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Credenciales inválidas');
    }
    throw err;
  }
  const valid = user ? await verifyPassword(input.password, user.passwordHash) : false;
  if (!user || !valid) {
    // Mensaje genérico para no enumerar usuarios (SECURITY.md §1).
    await safeAudit(repo, {
      action: 'auth.login_failed',
      actorUserId: user ? user.id : null,
      entity: 'User',
      entityId: user ? user.id : null,
      ipAddress: ctx.ip,
    });
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Credenciales inválidas');
  }
  const session = await issueSession(repo, user.id, ctx);
  await safeAudit(repo, {
    action: 'auth.login',
    actorUserId: user.id,
    entity: 'User',
    entityId: user.id,
    ipAddress: ctx.ip,
  });
  return { user: toCurrentUser(user), session };
}

export async function logoutSession(
  repo: IdentityRepository,
  sessionId: string,
  userId: string,
  ctx: RequestContext,
): Promise<void> {
  await repo.revokeSession(sessionId);
  await safeAudit(repo, {
    action: 'auth.logout',
    actorUserId: userId,
    entity: 'Session',
    entityId: sessionId,
    ipAddress: ctx.ip,
  });
}
