import { describe, expect, it, vi } from 'vitest';
import type { AuditRepository } from '../src/modules/audit/repository.js';
import {
  AUDIT_EXPORT_LIMIT,
  exportAuditLogs,
  listAuditLogs,
  serializeAuditLog,
  serializeAuditLogsCsv,
} from '../src/modules/audit/service.js';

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

describe('auditoría: exportación CSV', () => {
  it('serializa encabezado, actor, IP y metadatos con escape de fórmulas', () => {
    const csv = serializeAuditLogsCsv([
      row({
        action: '=HYPERLINK("http://mal")',
        entityId: 'id-1',
        metadata: { note: 'a,b' },
      }),
    ]);

    expect(csv.startsWith('\ufeffFecha,Acción,Actor,Email del actor')).toBe(true);
    expect(csv).toContain('2026-11-18T12:00:00.000Z');
    expect(csv).toContain('"\'=HYPERLINK(""http://mal"")"');
    expect(csv).toContain('ana@mail.com');
    expect(csv).toContain('127.0.0.1');
    expect(csv).toContain('"{""note"":""a,b""}"');
  });

  it('exporta con los filtros del tenant y detecta truncamiento', async () => {
    const rows = Array.from({ length: AUDIT_EXPORT_LIMIT + 1 }, (_, index) =>
      row({ id: `a${index}` }),
    );
    const listForExport = vi.fn().mockResolvedValue(rows);
    const repo = { listForExport } as unknown as AuditRepository;
    const from = new Date('2026-11-01T03:00:00.000Z');

    const result = await exportAuditLogs(repo, 't1', { action: 'order.exported', from });

    expect(listForExport).toHaveBeenCalledWith(
      { tenantId: 't1', action: 'order.exported', from, to: undefined },
      AUDIT_EXPORT_LIMIT + 1,
    );
    expect(result.truncated).toBe(true);
    expect(result.rows).toBe(AUDIT_EXPORT_LIMIT);
  });

  it('neutraliza fórmulas con espacios iniciales y caracteres de control', () => {
    const csv = serializeAuditLogsCsv([
      row({
        action: '  =HYPERLINK("http://mal")',
        entityId: '@SUM(1,1)',
        ipAddress: '\tCMD',
      }),
    ]);

    expect(csv).toContain('"\'  =HYPERLINK');
    expect(csv).toContain('"\'@SUM(1,1)"');
    expect(csv).toContain(`'\tCMD`);
  });

  it('no marca truncamiento si entra en el límite', async () => {
    const listForExport = vi.fn().mockResolvedValue([row()]);
    const repo = { listForExport } as unknown as AuditRepository;

    const result = await exportAuditLogs(repo, 't1', {});

    expect(result.truncated).toBe(false);
    expect(result.rows).toBe(1);
    expect(result.csv).toContain('order.exported');
  });

  it('genera CSV vacío válido con solo el encabezado', () => {
    const csv = serializeAuditLogsCsv([]);

    expect(csv.startsWith('\ufeffFecha,Acción,Actor,Email del actor')).toBe(true);
    expect(csv.trim().split(/\r?\n/)).toHaveLength(1);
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
