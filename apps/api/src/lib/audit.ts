import type { Prisma } from '@prisma/client';
import { getLogger } from './logger.js';

export interface AuditData {
  action: string;
  actorUserId?: string | null;
  tenantId?: string | null;
  entity?: string | null;
  entityId?: string | null;
  metadata?: Prisma.InputJsonValue | null;
  ipAddress?: string | null;
}

export interface AuditSink {
  insertAudit(data: AuditData): Promise<unknown>;
}

// La auditoría no rompe el flujo de negocio, pero tampoco oculta fallos:
// se informa con warn y la operación continúa.
export async function safeAudit(sink: AuditSink, data: AuditData): Promise<void> {
  try {
    await sink.insertAudit(data);
  } catch (err) {
    getLogger().warn({ err, action: data.action }, 'No se pudo registrar el evento de auditoría');
  }
}
