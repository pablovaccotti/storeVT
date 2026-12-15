import type { Prisma, PrismaClient, User } from '@prisma/client';
import {
  assertAssignableRole,
  type AssignableMembershipRole,
} from '../../lib/membership-invariants.js';
import { normalizeEmail } from '../../lib/normalize-email.js';
import { isUniqueViolation, uniqueViolationTarget } from '../../lib/prisma-errors.js';

export const USER_EMAIL_UNIQUE_INDEX = 'users_email_key';

export class AmbiguousEmailIdentityError extends Error {
  constructor() {
    super('Hay varias cuentas con el mismo correo normalizado; no se modificó ninguna.');
    this.name = 'AmbiguousEmailIdentityError';
  }
}

export function isUserEmailUniqueViolation(err: unknown): boolean {
  if (!isUniqueViolation(err)) {
    return false;
  }
  const target = uniqueViolationTarget(err);
  if ((target.length === 1 && target[0] === 'email') || target.includes(USER_EMAIL_UNIQUE_INDEX)) {
    return true;
  }
  const message =
    typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string'
      ? err.message
      : '';
  return message.includes(USER_EMAIL_UNIQUE_INDEX);
}

export interface CreateUserData {
  email: string;
  name: string | null;
  passwordHash: string;
}

export interface CreateSessionData {
  tokenHash: string;
  userId: string;
  csrfToken: string;
  expiresAt: Date;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface CreateAuditData {
  action: string;
  actorUserId?: string | null;
  tenantId?: string | null;
  entity?: string | null;
  entityId?: string | null;
  metadata?: Prisma.InputJsonValue | null;
  ipAddress?: string | null;
}

export function createIdentityRepository(db: PrismaClient | Prisma.TransactionClient) {
  return {
    findUserByEmail(email: string) {
      return db.user.findUnique({ where: { email } });
    },
    async findUserByNormalizedEmail(email: string): Promise<User | null> {
      const normalizedEmail = normalizeEmail(email);
      const matches = await db.$queryRaw<User[]>`
        SELECT "id", "email", "name", "passwordHash", "emailVerifiedAt", "createdAt", "updatedAt"
        FROM "users"
        WHERE LOWER(REGEXP_REPLACE("email", '^[[:space:]]+|[[:space:]]+$', '', 'g')) = ${normalizedEmail}
        LIMIT 2
      `;
      if (matches.length > 1) {
        throw new AmbiguousEmailIdentityError();
      }
      return matches[0] ?? null;
    },
    createUser(data: CreateUserData) {
      return db.user.create({ data });
    },
    // Actualización acotada solo del hash (recuperación de acceso, Fase 2d).
    // No toca email, ID ni otros datos del usuario.
    updatePasswordHash(userId: string, passwordHash: string) {
      return db.user.update({ where: { id: userId }, data: { passwordHash } });
    },
    createSession(data: CreateSessionData) {
      return db.session.create({ data });
    },
    findActiveSession(tokenHash: string) {
      return db.session.findFirst({
        where: { tokenHash, revokedAt: null, expiresAt: { gt: new Date() } },
        include: { user: true },
      });
    },
    revokeSession(id: string) {
      return db.session.update({ where: { id }, data: { revokedAt: new Date() } });
    },
    listMembershipsByUser(userId: string) {
      return db.membership.findMany({
        where: { userId },
        include: { tenant: true },
        orderBy: { createdAt: 'asc' },
      });
    },
    findMembership(userId: string, tenantId: string) {
      return db.membership.findUnique({
        where: { userId_tenantId: { userId, tenantId } },
        include: { tenant: true },
      });
    },
    // B8.1-R2: el alta de equipo nunca crea OWNER. El tipo lo excluye y la
    // guarda cubre callers JS (scripts/seeds); la propiedad se crea con el
    // tenant o se transfiere con `transferOwnership`.
    createMembership(data: { userId: string; tenantId: string; role: AssignableMembershipRole }) {
      assertAssignableRole(data.role);
      return db.membership.create({ data });
    },
    insertAudit(data: CreateAuditData) {
      return db.auditLog.create({
        data: {
          action: data.action,
          actorUserId: data.actorUserId ?? null,
          tenantId: data.tenantId ?? null,
          entity: data.entity ?? null,
          entityId: data.entityId ?? null,
          metadata: data.metadata ?? undefined,
          ipAddress: data.ipAddress ?? null,
        },
      });
    },
    insertAuditTx(tx: Prisma.TransactionClient, data: CreateAuditData) {
      return tx.auditLog.create({
        data: {
          action: data.action,
          actorUserId: data.actorUserId ?? null,
          tenantId: data.tenantId ?? null,
          entity: data.entity ?? null,
          entityId: data.entityId ?? null,
          metadata: data.metadata ?? undefined,
          ipAddress: data.ipAddress ?? null,
        },
      });
    },
  };
}

export type IdentityRepository = ReturnType<typeof createIdentityRepository>;
