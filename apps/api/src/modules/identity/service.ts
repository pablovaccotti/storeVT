import type { User } from '@prisma/client';
import type { CurrentUser } from '@tienda-saas/shared';
import type { LoginInput, RegisterInput } from '@tienda-saas/validation';
import { getEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { getLogger } from '../../lib/logger.js';
import type { RequestContext } from '../../lib/validation.js';
import { hashPassword, verifyPassword } from './password.js';
import type { IdentityRepository } from './repository.js';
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

// La auditoría no debe romper el flujo de auth, pero tampoco ocultar fallos:
// se informa con warn y la operación continúa.
async function safeAudit(
  repo: IdentityRepository,
  data: Parameters<IdentityRepository['insertAudit']>[0],
): Promise<void> {
  try {
    await repo.insertAudit(data);
  } catch (err) {
    getLogger().warn({ err, action: data.action }, 'No se pudo registrar el evento de auditoría');
  }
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
  const existing = await repo.findUserByEmail(input.email);
  if (existing) {
    throw new AppError(409, 'EMAIL_TAKEN', 'El correo ya está registrado');
  }
  const user = await repo.createUser({
    email: input.email,
    name: input.name ?? null,
    passwordHash: await hashPassword(input.password),
  });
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
  const user = await repo.findUserByEmail(input.email);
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
