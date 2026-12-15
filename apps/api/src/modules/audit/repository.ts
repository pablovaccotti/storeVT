import type { Prisma, PrismaClient } from '@prisma/client';

// Lectura de auditoría del comercio (B8.1). Todas las consultas exigen
// `tenantId`: los eventos globales (por ejemplo auth sin membresía) no se
// exponen desde el panel. El actor se resuelve por relación, sin consultas N+1.
export interface AuditLogFilter {
  tenantId: string;
  action?: string;
  from?: Date;
  to?: Date;
}

const auditSelect = {
  id: true,
  action: true,
  entity: true,
  entityId: true,
  metadata: true,
  ipAddress: true,
  createdAt: true,
  actor: { select: { id: true, name: true, email: true } },
} satisfies Prisma.AuditLogSelect;

export type AuditLogRow = Prisma.AuditLogGetPayload<{ select: typeof auditSelect }>;

function whereOf(filter: AuditLogFilter): Prisma.AuditLogWhereInput {
  const createdAt =
    filter.from || filter.to
      ? {
          ...(filter.from ? { gte: filter.from } : {}),
          ...(filter.to ? { lte: filter.to } : {}),
        }
      : undefined;
  return {
    tenantId: filter.tenantId,
    ...(filter.action ? { action: filter.action } : {}),
    ...(createdAt ? { createdAt } : {}),
  };
}

export function createAuditRepository(db: PrismaClient) {
  return {
    count(filter: AuditLogFilter) {
      return db.auditLog.count({ where: whereOf(filter) });
    },
    list(filter: AuditLogFilter, skip: number, take: number) {
      return db.auditLog.findMany({
        where: whereOf(filter),
        select: auditSelect,
        // `id` desempata eventos creados en el mismo instante para que la
        // paginación sea estable.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take,
      });
    },
    // Exportación (B8.1-R1): mismas filas y orden que el listado, sin paginar.
    // El servicio pide `limit + 1` para detectar truncamiento.
    listForExport(filter: AuditLogFilter, take: number) {
      return db.auditLog.findMany({
        where: whereOf(filter),
        select: auditSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take,
      });
    },
  };
}

export type AuditRepository = ReturnType<typeof createAuditRepository>;
