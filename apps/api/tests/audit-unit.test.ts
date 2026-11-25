import { describe, expect, it, vi } from 'vitest';
import type { AuditRepository } from '../src/modules/audit/repository.js';
import { listAuditLogs, serializeAuditLog } from '../src/modules/audit/service.js';

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'a1',
    action: 'order.exported',
    entity: 'Order',
    entityId: null,
    metadata: { rows: 3, truncated: false },
    ipAddress: '127.0.0.1',
    createdAt: new Date('2026-11-18T12:00:00.000Z'),
    actor: { id: 'u1', name: 'Ana', email: 'ana@mail.com' },
    ...overrides,
  } as never;
}

describe('auditoría: serialización', () => {
  it('convierte la fecha y aplana el actor', () => {
    expect(serializeAuditLog(row())).toEqual({
      id: 'a1',
      action: 'order.exported',
      entity: 'Order',
      entityId: null,
      metadata: { rows: 3, truncated: false },
      ipAddress: '127.0.0.1',
      createdAt: '2026-11-18T12:00:00.000Z',
      actor: { id: 'u1', name: 'Ana', email: 'ana@mail.com' },
    });
  });

  it('tolera eventos sin actor (usuario eliminado)', () => {
    expect(serializeAuditLog(row({ actor: null })).actor).toBeNull();
  });
});

describe('auditoría: listado', () => {
  it('acota por tenant, aplica filtros y pagina con total real', async () => {
    const count = vi.fn().mockResolvedValue(42);
    const list = vi.fn().mockResolvedValue([row()]);
    const repo = { count, list } as unknown as AuditRepository;
    const from = new Date('2026-11-01T03:00:00.000Z');

    const result = await listAuditLogs(repo, 't1', {
      page: 3,
      pageSize: 10,
      action: 'order.exported',
      from,
    });

    const filter = { tenantId: 't1', action: 'order.exported', from, to: undefined };
    expect(count).toHaveBeenCalledWith(filter);
    expect(list).toHaveBeenCalledWith(filter, 20, 10);
    expect(result.total).toBe(42);
    expect(result.page).toBe(3);
    expect(result.items[0]?.action).toBe('order.exported');
  });
});
