import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/errors.js';
import { requireRole } from '../src/modules/identity/auth.js';
import { cartReportWhere, orderReportWhere } from '../src/modules/reports/repository.js';
import type { ReportScope } from '../src/modules/reports/repository.js';
import { getOperationsReport, type ReportsDeps } from '../src/modules/reports/service.js';
import { REPORT_READ_ROLES } from '../src/modules/reports/routes.js';

const NOW = new Date('2026-12-02T12:00:00.000Z');
const FROM = new Date('2026-11-01T00:00:00.000Z');
const TO = new Date('2026-11-30T23:59:59.999Z');

function scope(overrides: Partial<ReportScope> = {}): ReportScope {
  return { tenantId: 'tenant-1', storeId: 'store-1', from: FROM, to: TO, ...overrides };
}

function deps(overrides: Partial<ReportsDeps> = {}): ReportsDeps {
  return {
    orderStatusCounts: vi.fn().mockResolvedValue([
      { status: 'PENDING', count: 2 },
      { status: 'CONFIRMED', count: 3 },
    ]),
    orderPaymentCounts: vi.fn().mockResolvedValue([
      { status: 'PENDING', count: 4 },
      { status: 'APPROVED', count: 1 },
    ]),
    cartStatusCounts: vi.fn().mockResolvedValue([
      { status: 'ACTIVE', count: 1 },
      { status: 'ABANDONED', count: 5 },
    ]),
    ...overrides,
  };
}

describe('reportes: alcance de las consultas', () => {
  it('filtra pedidos por tenant, tienda y fecha de creación', () => {
    expect(orderReportWhere(scope())).toEqual({
      tenantId: 'tenant-1',
      storeId: 'store-1',
      createdAt: { gte: FROM, lte: TO },
    });
  });

  it('filtra carritos por tenant, tienda y última actividad', () => {
    expect(cartReportWhere(scope())).toEqual({
      tenantId: 'tenant-1',
      storeId: 'store-1',
      lastActivityAt: { gte: FROM, lte: TO },
    });
  });

  it('omite la tienda para el alcance global del tenant', () => {
    expect(orderReportWhere(scope({ storeId: undefined }))).toEqual({
      tenantId: 'tenant-1',
      createdAt: { gte: FROM, lte: TO },
    });
    expect(cartReportWhere(scope({ storeId: undefined }))).toEqual({
      tenantId: 'tenant-1',
      lastActivityAt: { gte: FROM, lte: TO },
    });
  });
});

describe('getOperationsReport', () => {
  it('agrega conteos, totales y desgloses completos con ceros', async () => {
    const reportDeps = deps();

    const result = await getOperationsReport(
      reportDeps,
      'tenant-1',
      { from: FROM, to: TO, storeId: 'store-1' },
      { id: 'store-1', name: 'Tienda principal' },
      NOW,
    );

    expect(result).toEqual({
      period: { from: FROM.toISOString(), to: TO.toISOString() },
      generatedAt: NOW.toISOString(),
      scope: { storeId: 'store-1', storeName: 'Tienda principal', allStores: false },
      orders: {
        total: 5,
        byStatus: {
          PENDING: 2,
          CONFIRMED: 3,
          PREPARING: 0,
          SHIPPED: 0,
          DELIVERED: 0,
          CANCELLED: 0,
          REFUNDED: 0,
        },
        byPaymentStatus: {
          PENDING: 4,
          APPROVED: 1,
          REJECTED: 0,
          CANCELLED: 0,
          REFUNDED: 0,
        },
      },
      carts: {
        total: 6,
        byStatus: { ACTIVE: 1, ABANDONED: 5, CONVERTED: 0, EXPIRED: 0 },
      },
    });
    expect(reportDeps.orderStatusCounts).toHaveBeenCalledWith(scope());
    expect(reportDeps.orderPaymentCounts).toHaveBeenCalledWith(scope());
    expect(reportDeps.cartStatusCounts).toHaveBeenCalledWith(scope());
  });

  it('devuelve alcance global y ceros estables sin registros', async () => {
    const result = await getOperationsReport(
      deps({
        orderStatusCounts: vi.fn().mockResolvedValue([]),
        orderPaymentCounts: vi.fn().mockResolvedValue([]),
        cartStatusCounts: vi.fn().mockResolvedValue([]),
      }),
      'tenant-1',
      { from: FROM, to: TO },
      null,
      NOW,
    );

    expect(result.scope).toEqual({ storeId: null, storeName: null, allStores: true });
    expect(result.orders.total).toBe(0);
    expect(Object.values(result.orders.byStatus).every((count) => count === 0)).toBe(true);
    expect(Object.values(result.orders.byPaymentStatus).every((count) => count === 0)).toBe(true);
    expect(result.carts.total).toBe(0);
    expect(Object.values(result.carts.byStatus).every((count) => count === 0)).toBe(true);
  });

  it('aísla por tenant y tienda en todas las agregaciones', async () => {
    const reportDeps = deps();

    await getOperationsReport(
      reportDeps,
      'tenant-a',
      { from: FROM, to: TO, storeId: 'store-a' },
      { id: 'store-a', name: 'Tienda A' },
      NOW,
    );

    const expected = scope({ tenantId: 'tenant-a', storeId: 'store-a' });
    expect(reportDeps.orderStatusCounts).toHaveBeenCalledWith(expected);
    expect(reportDeps.orderPaymentCounts).toHaveBeenCalledWith(expected);
    expect(reportDeps.cartStatusCounts).toHaveBeenCalledWith(expected);
  });

  it('no expone datos personales aunque el repositorio devuelva columnas extra', async () => {
    const reportDeps = deps({
      orderStatusCounts: vi.fn().mockResolvedValue([
        {
          status: 'PENDING',
          count: 1,
          contactJson: { email: 'ana@example.test', phone: '1100000000' },
          ownerKey: 'u:secreto',
        },
      ]),
    });

    const result = await getOperationsReport(
      reportDeps,
      'tenant-1',
      { from: FROM, to: TO },
      null,
      NOW,
    );

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('ana@example.test');
    expect(serialized).not.toContain('1100000000');
    expect(serialized).not.toContain('u:secreto');
    expect(Object.keys(result.orders).sort()).toEqual(['byPaymentStatus', 'byStatus', 'total']);
  });

  it('propaga el error de agregación sin inventar un reporte vacío', async () => {
    const reportDeps = deps({
      orderPaymentCounts: vi.fn().mockRejectedValue(new Error('agregación falló')),
    });

    await expect(
      getOperationsReport(reportDeps, 'tenant-1', { from: FROM, to: TO }, null, NOW),
    ).rejects.toThrow('agregación falló');
  });
});

describe('autorización de reportes', () => {
  function runRole(role: string) {
    const next = vi.fn();
    requireRole(...REPORT_READ_ROLES)(
      { tenant: { tenantId: 'tenant-1', role, tenantStatus: 'ACTIVE' } } as never,
      {} as never,
      next,
    );
    return next;
  }

  it('permite OWNER y ADMIN', () => {
    expect(runRole('OWNER')).toHaveBeenCalledWith();
    expect(runRole('ADMIN')).toHaveBeenCalledWith();
  });

  it('rechaza STAFF con 403 FORBIDDEN', () => {
    const next = runRole('STAFF');
    const error = next.mock.calls[0]?.[0];
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });
});
