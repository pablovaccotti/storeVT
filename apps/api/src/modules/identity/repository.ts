import type { Prisma, PrismaClient, Role } from '@prisma/client';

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

export function createIdentityRepository(db: PrismaClient) {
  return {
    findUserByEmail(email: string) {
      return db.user.findUnique({ where: { email } });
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
    createMembership(data: { userId: string; tenantId: string; role: Role }) {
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
  };
}

export type IdentityRepository = ReturnType<typeof createIdentityRepository>;
