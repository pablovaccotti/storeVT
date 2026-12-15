import type { AuditLogExportQuery, AuditLogQuery } from '@tienda-saas/validation';
import { csvCell } from '../../lib/csv.js';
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

// Exportación de auditoría (B8.1-R1). Se limita el volumen y se informa el
// truncamiento para que el panel acote los filtros; no se exportan eventos de
// otros tenants ni se consulta la base fuera del alcance del comercio.
export const AUDIT_EXPORT_LIMIT = 5000;

const AUDIT_CSV_HEADER = [
  'Fecha',
  'Acción',
  'Actor',
  'Email del actor',
  'Entidad',
  'ID de entidad',
  'IP',
  'Detalle',
] as const;

export interface AuditLogExport {
  csv: string;
  rows: number;
  truncated: boolean;
}

// El detalle se serializa como JSON compacto. `csvCell` neutraliza fórmulas y
// comillas para que Excel no interprete metadatos como código.
export function serializeAuditLogsCsv(rows: AuditLogRow[]): string {
  const lines = rows.map((row) => {
    const metadata =
      row.metadata === null || row.metadata === undefined
        ? ''
        : (JSON.stringify(row.metadata) ?? '');
    return [
      row.createdAt.toISOString(),
      row.action,
      row.actor?.name ?? '',
      row.actor?.email ?? '',
      row.entity ?? '',
      row.entityId ?? '',
      row.ipAddress ?? '',
      metadata,
    ]
      .map(csvCell)
      .join(',');
  });
  return `\ufeff${AUDIT_CSV_HEADER.map(csvCell).join(',')}\r\n${lines.join('\r\n')}${
    lines.length > 0 ? '\r\n' : ''
  }`;
}

export async function exportAuditLogs(
  repo: AuditRepository,
  tenantId: string,
  query: AuditLogExportQuery,
): Promise<AuditLogExport> {
  const filter = {
    tenantId,
    action: query.action,
    from: query.from,
    to: query.to,
  };
  const rows = await repo.listForExport(filter, AUDIT_EXPORT_LIMIT + 1);
  const truncated = rows.length > AUDIT_EXPORT_LIMIT;
  const selected = truncated ? rows.slice(0, AUDIT_EXPORT_LIMIT) : rows;
  return {
    csv: serializeAuditLogsCsv(selected),
    rows: selected.length,
    truncated,
  };
}
