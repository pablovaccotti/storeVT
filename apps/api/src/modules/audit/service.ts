import type { AuditLogQuery } from '@tienda-saas/validation';
import type { AuditLogRow, AuditRepository } from './repository.js';

export interface AuditLogActor {
  id: string;
  name: string | null;
  email: string;
}

export interface AuditLogEntry {
  id: string;
  action: string;
  entity: string | null;
  entityId: string | null;
  metadata: unknown;
  ipAddress: string | null;
  createdAt: string;
  actor: AuditLogActor | null;
}

export interface AuditLogPage {
  items: AuditLogEntry[];
  total: number;
  page: number;
  pageSize: number;
}

// El panel recibe fechas ISO y un actor plano; `metadata` se conserva tal como
// se registró porque cada acción define su propia forma.
export function serializeAuditLog(row: AuditLogRow): AuditLogEntry {
  return {
    id: row.id,
    action: row.action,
    entity: row.entity,
    entityId: row.entityId,
    metadata: row.metadata,
    ipAddress: row.ipAddress,
    createdAt: row.createdAt.toISOString(),
    actor: row.actor ? { id: row.actor.id, name: row.actor.name, email: row.actor.email } : null,
  };
}

export async function listAuditLogs(
  repo: AuditRepository,
  tenantId: string,
  query: AuditLogQuery,
): Promise<AuditLogPage> {
  const filter = {
    tenantId,
    action: query.action,
    from: query.from,
    to: query.to,
  };
  const skip = (query.page - 1) * query.pageSize;
  const [total, rows] = await Promise.all([
    repo.count(filter),
    repo.list(filter, skip, query.pageSize),
  ]);
  return {
    items: rows.map(serializeAuditLog),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}
