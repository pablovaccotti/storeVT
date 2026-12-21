import { describe, expect, it, vi } from 'vitest';
import type {
  AdminOrderDetailRow,
  AdminOrderListRow,
  AdminOrderPaymentCount,
  AdminOrderRepository,
  AdminOrderStatusCount,
} from '../src/modules/admin-orders/repository.js';
import {
  ADMIN_ORDER_EXPORT_LIMIT,
  adminOrderActionsFor,
  cancelAdminOrder,
  changeAdminOrderStatus,
  collectAdminCash,
  confirmAdminTransfer,
  contactSummary,
  exportAdminOrders,
  exportAuditMetadata,
  fulfillmentOf,
  getAdminOrder,
  getAdminOrderSummary,
  listAdminOrders,
  paymentAllowsOrderConfirmation,
  rejectAdminTransfer,
  serializeAdminOrderListRow,
  serializeAdminOrdersCsv,
  statusTransitionsFor,
  summarizeAdminOrderCounts,
  summarizeAdminPaymentCounts,
  summarizeAdminReservations,
} from '../src/modules/admin-orders/service.js';
import { adminOrderWhereOf } from '../src/modules/admin-orders/repository.js';

function money(value: string) {
  return { toFixed: () => value };
}

function row(): AdminOrderListRow {
  return {
    id: 'o1',
    number: 7,
    status: 'PENDING',
    paymentStatus: 'PENDING',
    currency: 'ARS',
    subtotal: money('100.00'),
    shippingTotal: money('0.00'),
    total: money('100.00'),
    contactJson: { name: 'Ana Gómez', email: 'ana@mail.com', phone: '+5491100000011' },
    addressJson: null,
    fulfillmentType: 'PICKUP',
    shippingMethod: 'pickup',
    paymentMethod: 'cash',
    createdAt: new Date('2026-11-18T12:00:00.000Z'),
    store: { id: 's1', name: 'Tienda', slug: 'tienda' },
    _count: { items: 2 },
  } as unknown as AdminOrderListRow;
}

function detailRow(
  overrides: { status?: string; paymentStatus?: string; paymentMethod?: string | null } = {},
): AdminOrderDetailRow {
  return {
    ...row(),
    status: overrides.status ?? 'PENDING',
    paymentStatus: overrides.paymentStatus ?? 'PENDING',
    paymentMethod: overrides.paymentMethod === undefined ? 'cash' : overrides.paymentMethod,
    updatedAt: new Date('2026-11-18T12:05:00.000Z'),
    items: [],
    events: [],
    reservations: [],
  } as unknown as AdminOrderDetailRow;
}

// Transacción mínima para ejercitar `releaseReservation` real sin PostgreSQL.
function releaseTx() {
  return {
    stockReservation: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    order: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    orderEvent: { create: vi.fn().mockResolvedValue({}) },
    $queryRaw: vi.fn().mockResolvedValue([{ stock: 10 }]),
    inventoryMovement: { create: vi.fn().mockResolvedValue({}) },
  };
}

function activeReservation(expiresAt = new Date(Date.now() + 600_000)) {
  return {
    id: 'r1',
    orderId: 'o1',
    tenantId: 't1',
    variantId: 'v1',
    quantity: 1,
    expiresAt,
  };
}

// Transacción mínima para confirmar con una reserva activa (sin liberar).
function confirmationTx(active: ReturnType<typeof activeReservation> | null = activeReservation()) {
  return {
    stockReservation: {
      findMany: vi.fn().mockResolvedValue(active === null ? [] : [active]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    order: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    orderEvent: { create: vi.fn().mockResolvedValue({}) },
    $queryRaw: vi.fn().mockResolvedValue([{ stock: 10 }]),
    inventoryMovement: { create: vi.fn().mockResolvedValue({}) },
  };
}

describe('admin de pedidos: serialización', () => {
  it('extrae solo los campos de contacto esperados y tolera JSON inválido', () => {
    expect(
      contactSummary({ name: 'Ana', email: 'ana@mail.com', phone: '123', extra: 'x' }),
    ).toEqual({
      name: 'Ana',
      email: 'ana@mail.com',
      phone: '123',
    });
    expect(contactSummary(null)).toEqual({ name: null, email: null, phone: null });
    expect(contactSummary(['Ana'])).toEqual({ name: null, email: null, phone: null });
    expect(contactSummary({ name: '  ' })).toEqual({ name: null, email: null, phone: null });
  });

  it('infiere entrega por dirección en pedidos legacy', () => {
    expect(fulfillmentOf({ fulfillmentType: 'PICKUP', addressJson: {} })).toBe('pickup');
    expect(fulfillmentOf({ fulfillmentType: 'DELIVERY', addressJson: null })).toBe('delivery');
    expect(fulfillmentOf({ fulfillmentType: null, addressJson: { city: 'Rosario' } })).toBe(
      'delivery',
    );
    expect(fulfillmentOf({ fulfillmentType: null, addressJson: null })).toBeNull();
  });

  it('serializa importes fijos y el resumen de la reserva', () => {
    const now = new Date('2026-11-18T12:00:00.000Z');
    expect(
      summarizeAdminReservations(
        [{ status: 'ACTIVE', expiresAt: new Date('2026-11-18T12:10:00.000Z') }],
        now,
      ),
    ).toEqual({
      status: 'ACTIVE',
      expiresAt: '2026-11-18T12:10:00.000Z',
      isActive: true,
    });
    expect(
      summarizeAdminReservations(
        [{ status: 'ACTIVE', expiresAt: new Date('2026-11-18T11:59:00.000Z') }],
        now,
      ),
    ).toEqual({
      status: 'EXPIRED',
      expiresAt: '2026-11-18T11:59:00.000Z',
      isActive: false,
    });
    expect(summarizeAdminReservations([])).toEqual({
      status: 'NONE',
      expiresAt: null,
      isActive: false,
    });
  });

  it('pagina y acota el listado con el alcance del tenant', async () => {
    const count = vi.fn().mockResolvedValue(1);
    const list = vi.fn().mockResolvedValue([row()]);
    const repo = {
      count,
      list,
      findById: vi.fn(),
    } as unknown as AdminOrderRepository;

    const result = await listAdminOrders(repo, 't1', {
      page: 2,
      pageSize: 10,
      status: 'PENDING',
    });

    expect(count).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1', status: 'PENDING' }),
    );
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1', skip: 10, take: 10 }),
    );
    expect(result.items[0]).toMatchObject({
      number: 7,
      total: '100.00',
      contact: { name: 'Ana Gómez' },
      fulfillment: 'pickup',
      itemCount: 2,
    });
    expect(serializeAdminOrderListRow(row()).store).toEqual({
      id: 's1',
      name: 'Tienda',
      slug: 'tienda',
    });
  });

  it('devuelve 404 cuando el pedido no pertenece al tenant', async () => {
    const repo = {
      count: vi.fn(),
      list: vi.fn(),
      findById: vi.fn().mockResolvedValue(null),
    } as unknown as AdminOrderRepository;
    await expect(getAdminOrder(repo, 't1', 'ajeno')).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });
});

describe('admin de pedidos: filtros comerciales', () => {
  it('siempre acota por tenant y combina estado, pago, número y período', () => {
    const from = new Date('2026-11-01T03:00:00.000Z');
    const to = new Date('2026-11-30T02:59:59.999Z');
    expect(
      adminOrderWhereOf({
        tenantId: 't1',
        status: 'PENDING',
        paymentStatus: 'APPROVED',
        number: 7,
        from,
        to,
      }),
    ).toEqual({
      tenantId: 't1',
      status: 'PENDING',
      paymentStatus: 'APPROVED',
      number: 7,
      createdAt: { gte: from, lte: to },
    });
  });

  it('busca el contacto en JSON sin salir del tenant', () => {
    const where = adminOrderWhereOf({ tenantId: 't1', search: '  Ana  ' });

    expect(where.tenantId).toBe('t1');
    expect(where.OR).toEqual([
      { contactJson: { path: ['name'], string_contains: 'Ana', mode: 'insensitive' } },
      { contactJson: { path: ['email'], string_contains: 'Ana', mode: 'insensitive' } },
      { contactJson: { path: ['phone'], string_contains: 'Ana' } },
    ]);
    expect(where.createdAt).toBeUndefined();
  });

  it('omite la búsqueda vacía y los límites de fecha ausentes', () => {
    const where = adminOrderWhereOf({ tenantId: 't1', search: '   ' });
    expect(where).toEqual({ tenantId: 't1' });

    const from = new Date('2026-11-01T03:00:00.000Z');
    expect(adminOrderWhereOf({ tenantId: 't1', from })).toEqual({
      tenantId: 't1',
      createdAt: { gte: from },
    });
  });

  it('reenvía los filtros al listado paginado', async () => {
    const count = vi.fn().mockResolvedValue(0);
    const list = vi.fn().mockResolvedValue([]);
    const repo = { count, list } as unknown as AdminOrderRepository;
    const from = new Date('2026-11-01T03:00:00.000Z');
    const to = new Date('2026-11-30T02:59:59.999Z');

    await listAdminOrders(repo, 't1', {
      page: 1,
      pageSize: 20,
      search: 'Ana',
      from,
      to,
    });

    expect(count).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1', search: 'Ana', from, to }),
    );
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1', search: 'Ana', from, to, skip: 0, take: 20 }),
    );
  });
});

describe('admin de pedidos: exportación CSV', () => {
  it('incluye encabezado, una fila por pedido y escape de comas y comillas', () => {
    const csv = serializeAdminOrdersCsv([
      row(),
      {
        ...row(),
        number: 8,
        contactJson: { name: 'Pérez, "Ana"', email: null, phone: '+5491100000011' },
        shippingMethod: null,
      } as unknown as AdminOrderListRow,
    ]);

    expect(csv.startsWith('\ufefforder_number,created_at,status,payment_status')).toBe(true);
    const lines = csv.replace('\ufeff', '').trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe(
      '7,2026-11-18T12:00:00.000Z,PENDING,PENDING,ARS,100.00,0.00,100.00,Ana Gómez,ana@mail.com,+5491100000011,Tienda,pickup,pickup,cash,2',
    );
    expect(lines[2]).toContain('"Pérez, ""Ana"""');
    expect(lines[2]).toContain(',,+5491100000011,');
  });

  it('neutraliza celdas que Excel interpretaría como fórmula', () => {
    const csv = serializeAdminOrdersCsv([
      {
        ...row(),
        contactJson: { name: '=HYPERLINK("http://x")', email: '@mail.com', phone: null },
      } as unknown as AdminOrderListRow,
    ]);
    const line = csv.replace('\ufeff', '').trimEnd().split('\r\n')[1] ?? '';

    expect(line).toContain(`'=HYPERLINK(""http://x"")`);
    expect(line).toContain(`'@mail.com`);
  });

  it('exporta con los filtros del panel y avisa si se trunca', async () => {
    const list = vi.fn().mockResolvedValue([row(), row()]);
    const repo = { list } as unknown as AdminOrderRepository;
    const from = new Date('2026-11-01T03:00:00.000Z');

    const result = await exportAdminOrders(repo, 't1', { search: 'Ana', from });

    expect(list).toHaveBeenCalledWith({
      tenantId: 't1',
      search: 'Ana',
      from,
      skip: 0,
      take: ADMIN_ORDER_EXPORT_LIMIT + 1,
    });
    expect(result.rows).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.csv.split('\r\n').filter((line) => line.length > 0)).toHaveLength(3);
  });

  it('recorta al límite e informa el truncamiento', async () => {
    const rows = Array.from({ length: ADMIN_ORDER_EXPORT_LIMIT + 1 }, () => row());
    const repo = {
      list: vi.fn().mockResolvedValue(rows),
    } as unknown as AdminOrderRepository;

    const result = await exportAdminOrders(repo, 't1', {});

    expect(result.rows).toBe(ADMIN_ORDER_EXPORT_LIMIT);
    expect(result.truncated).toBe(true);
    // Encabezado + filas exportadas + salto final.
    expect(result.csv.replace('\ufeff', '').trimEnd().split('\r\n')).toHaveLength(
      ADMIN_ORDER_EXPORT_LIMIT + 1,
    );
  });

  it('audita la exportación sin filtrar la búsqueda ni el contenido', () => {
    const from = new Date('2026-11-01T03:00:00.000Z');
    const metadata = exportAuditMetadata(
      { search: 'ana@mail.com', number: 7, from, status: 'DELIVERED' },
      { csv: 'x', rows: 2, truncated: false },
    );

    expect(metadata).toEqual({
      rows: 2,
      truncated: false,
      status: 'DELIVERED',
      paymentStatus: null,
      filters: { search: true, number: true, from: true, to: false },
    });
    const serialized = JSON.stringify(metadata);
    expect(serialized).not.toContain('ana@mail.com');
    expect(serialized).not.toContain('7');
  });
});

describe('admin de pedidos: resumen', () => {
  it('traduce los grupos de estado y pago sin inventar métricas', () => {
    const statusRows: AdminOrderStatusCount[] = [
      { status: 'PENDING', _count: { _all: 3 } },
      { status: 'CONFIRMED', _count: { _all: 2 } },
      { status: 'PREPARING', _count: { _all: 1 } },
      { status: 'SHIPPED', _count: { _all: 4 } },
      { status: 'DELIVERED', _count: { _all: 5 } },
      { status: 'CANCELLED', _count: { _all: 2 } },
      { status: 'REFUNDED', _count: { _all: 1 } },
    ];
    expect(summarizeAdminOrderCounts(statusRows)).toEqual({
      total: 18,
      pending: 3,
      confirmed: 2,
      preparing: 1,
      shipped: 4,
      delivered: 5,
      cancelled: 2,
      refunded: 1,
    });

    const paymentRows: AdminOrderPaymentCount[] = [
      { paymentStatus: 'PENDING', _count: { _all: 6 } },
      { paymentStatus: 'APPROVED', _count: { _all: 7 } },
      { paymentStatus: 'REJECTED', _count: { _all: 2 } },
      { paymentStatus: 'CANCELLED', _count: { _all: 1 } },
      { paymentStatus: 'REFUNDED', _count: { _all: 1 } },
    ];
    expect(summarizeAdminPaymentCounts(paymentRows)).toEqual({
      total: 17,
      pending: 6,
      approved: 7,
      rejected: 2,
      cancelled: 1,
      refunded: 1,
    });
  });

  it('consulta el resumen con alcance del tenant y devuelve los últimos pedidos', async () => {
    const repo = {
      statusCounts: vi.fn().mockResolvedValue([{ status: 'PENDING', _count: { _all: 1 } }]),
      paymentCounts: vi.fn().mockResolvedValue([{ paymentStatus: 'PENDING', _count: { _all: 1 } }]),
      recent: vi.fn().mockResolvedValue([row()]),
    } as unknown as AdminOrderRepository;

    const summary = await getAdminOrderSummary(repo, 't1');

    expect(repo.statusCounts).toHaveBeenCalledWith('t1');
    expect(repo.paymentCounts).toHaveBeenCalledWith('t1');
    expect(repo.recent).toHaveBeenCalledWith('t1', 5);
    expect(summary.counts).toMatchObject({ total: 1, pending: 1 });
    expect(summary.payments).toMatchObject({ total: 1, pending: 1 });
    expect(summary.latest[0]).toMatchObject({ id: 'o1', number: 7, total: '100.00' });
  });
});

describe('admin de pedidos: reglas de acciones', () => {
  it('expone solo las acciones válidas según estado, pago y método', () => {
    expect(
      adminOrderActionsFor({ status: 'PENDING', paymentStatus: 'PENDING', paymentMethod: 'cash' }),
    ).toEqual({
      canCancel: true,
      canConfirmTransfer: false,
      canRejectTransfer: false,
      canCollectCash: false,
      statusTransitions: ['CONFIRMED'],
    });
    expect(
      adminOrderActionsFor({
        status: 'PENDING',
        paymentStatus: 'PENDING',
        paymentMethod: 'transfer',
      }),
    ).toEqual({
      canCancel: true,
      canConfirmTransfer: true,
      canRejectTransfer: true,
      canCollectCash: false,
      statusTransitions: [],
    });
    expect(
      adminOrderActionsFor({
        status: 'PENDING',
        paymentStatus: 'APPROVED',
        paymentMethod: 'transfer',
      }),
    ).toEqual({
      canCancel: false,
      canConfirmTransfer: false,
      canRejectTransfer: false,
      canCollectCash: false,
      statusTransitions: ['CONFIRMED'],
    });
    expect(
      adminOrderActionsFor({
        status: 'CONFIRMED',
        paymentStatus: 'APPROVED',
        paymentMethod: 'transfer',
      }).statusTransitions,
    ).toEqual(['PREPARING']);
    expect(
      adminOrderActionsFor({
        status: 'DELIVERED',
        paymentStatus: 'APPROVED',
        paymentMethod: 'transfer',
      }).statusTransitions,
    ).toEqual([]);
    expect(
      adminOrderActionsFor({
        status: 'PENDING',
        paymentStatus: 'PENDING',
        paymentMethod: 'mercadopago',
      }),
    ).toMatchObject({ canCancel: true, statusTransitions: [] });
    expect(
      adminOrderActionsFor({
        status: 'PENDING',
        paymentStatus: 'PENDING',
        paymentMethod: null,
      }),
    ).toMatchObject({ canCancel: true, statusTransitions: [] });
  });

  it('solo habilita la confirmación genérica con efectivo o pago ya aprobado', () => {
    expect(
      paymentAllowsOrderConfirmation({ paymentMethod: 'cash', paymentStatus: 'PENDING' }),
    ).toBe(true);
    expect(
      paymentAllowsOrderConfirmation({ paymentMethod: 'cash', paymentStatus: 'APPROVED' }),
    ).toBe(true);
    expect(
      paymentAllowsOrderConfirmation({ paymentMethod: 'transfer', paymentStatus: 'APPROVED' }),
    ).toBe(true);
    expect(
      paymentAllowsOrderConfirmation({ paymentMethod: 'transfer', paymentStatus: 'PENDING' }),
    ).toBe(false);
    expect(
      paymentAllowsOrderConfirmation({ paymentMethod: 'mercadopago', paymentStatus: 'PENDING' }),
    ).toBe(false);
    expect(
      paymentAllowsOrderConfirmation({ paymentMethod: 'mercadopago', paymentStatus: 'APPROVED' }),
    ).toBe(true);
    expect(paymentAllowsOrderConfirmation({ paymentMethod: null, paymentStatus: 'PENDING' })).toBe(
      false,
    );
    expect(
      paymentAllowsOrderConfirmation({ paymentMethod: 'credit_card', paymentStatus: 'PENDING' }),
    ).toBe(false);
    expect(
      paymentAllowsOrderConfirmation({ paymentMethod: 'cash', paymentStatus: 'REJECTED' }),
    ).toBe(false);
  });

  it('no confirma Mercado Pago ni métodos desconocidos con pago pendiente', async () => {
    for (const paymentMethod of ['mercadopago', 'credit_card', null] as const) {
      const repo = mutationRepo({
        status: 'PENDING',
        paymentStatus: 'PENDING',
        paymentMethod,
      });
      await expect(
        changeAdminOrderStatus(repo, 't1', 'o1', 'u1', { status: 'CONFIRMED' }),
      ).rejects.toMatchObject({ status: 422, code: 'PAYMENT_REQUIRED' });
      expect(repo.updateStatus).not.toHaveBeenCalled();
      expect(repo.consumeReservations).not.toHaveBeenCalled();
    }
  });

  it('habilita el cobro en efectivo solo con pedido confirmado y pago pendiente', () => {
    expect(
      adminOrderActionsFor({
        status: 'PENDING',
        paymentStatus: 'PENDING',
        paymentMethod: 'cash',
      }).canCollectCash,
    ).toBe(false);
    for (const status of ['CONFIRMED', 'PREPARING', 'SHIPPED', 'DELIVERED'] as const) {
      expect(
        adminOrderActionsFor({
          status,
          paymentStatus: 'PENDING',
          paymentMethod: 'cash',
        }).canCollectCash,
      ).toBe(true);
    }
    expect(
      adminOrderActionsFor({
        status: 'DELIVERED',
        paymentStatus: 'APPROVED',
        paymentMethod: 'cash',
      }).canCollectCash,
    ).toBe(false);
    expect(
      adminOrderActionsFor({
        status: 'DELIVERED',
        paymentStatus: 'PENDING',
        paymentMethod: 'transfer',
      }).canCollectCash,
    ).toBe(false);
    expect(
      adminOrderActionsFor({
        status: 'CANCELLED',
        paymentStatus: 'PENDING',
        paymentMethod: 'cash',
      }).canCollectCash,
    ).toBe(false);
  });

  it('solo permite avanzar un paso y nunca retroceder', () => {
    expect(
      statusTransitionsFor({
        status: 'CONFIRMED',
        paymentStatus: 'PENDING',
        paymentMethod: 'cash',
      }),
    ).toEqual(['PREPARING']);
    expect(
      statusTransitionsFor({
        status: 'PREPARING',
        paymentStatus: 'PENDING',
        paymentMethod: 'cash',
      }),
    ).toEqual(['SHIPPED']);
    expect(
      statusTransitionsFor({ status: 'SHIPPED', paymentStatus: 'PENDING', paymentMethod: 'cash' }),
    ).toEqual(['DELIVERED']);
    expect(
      statusTransitionsFor({
        status: 'CANCELLED',
        paymentStatus: 'PENDING',
        paymentMethod: 'cash',
      }),
    ).toEqual([]);
    expect(
      statusTransitionsFor({
        status: 'REFUNDED',
        paymentStatus: 'REFUNDED',
        paymentMethod: 'cash',
      }),
    ).toEqual([]);
  });

  it('cancela y libera cada reserva activa una sola vez con evento', async () => {
    const tx = releaseTx();
    const repo = mutationRepo(
      { status: 'PENDING', paymentStatus: 'PENDING' },
      {
        tx,
        detail: detailRow({ status: 'CANCELLED' }),
        methods: {
          listActiveReservations: vi.fn().mockResolvedValue([
            {
              id: 'r1',
              orderId: 'o1',
              variantId: 'v1',
              quantity: 2,
              expiresAt: new Date(Date.now() + 600_000),
            },
            {
              id: 'r2',
              orderId: 'o1',
              variantId: 'v2',
              quantity: 1,
              expiresAt: new Date(Date.now() + 600_000),
            },
          ]),
        },
      },
    );

    const result = await cancelAdminOrder(repo, 't1', 'o1', 'u1', {
      reason: 'Pago no recibido',
    });

    expect(result.order.status).toBe('CANCELLED');
    expect(repo.updateStatus).toHaveBeenCalledWith(tx, 't1', 'o1', 'PENDING', 'CANCELLED');
    expect(repo.listActiveReservations).toHaveBeenCalledWith(tx, 't1', 'o1');
    expect(tx.stockReservation.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.stockReservation.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', tenantId: 't1', status: 'ACTIVE' },
      data: { status: 'RELEASED' },
    });
    expect(tx.inventoryMovement.create).toHaveBeenCalledTimes(2);
    expect(repo.createEvent).toHaveBeenCalledWith(
      tx,
      'o1',
      'order.cancelled',
      expect.objectContaining({
        actorUserId: 'u1',
        source: 'admin',
        previousStatus: 'PENDING',
        status: 'CANCELLED',
        reason: 'Pago no recibido',
      }),
    );
  });

  it('avanza un estado y consume reservas al confirmar', async () => {
    const tx = confirmationTx();
    const repo = mutationRepo(
      { status: 'PENDING', paymentStatus: 'PENDING' },
      { tx, detail: detailRow({ status: 'CONFIRMED' }) },
    );

    const result = await changeAdminOrderStatus(repo, 't1', 'o1', 'u1', {
      status: 'CONFIRMED',
      reason: 'Pago verificado',
    });

    expect(result.order.status).toBe('CONFIRMED');
    // El efectivo se cobra al retirar: confirmar no marca el pago como aprobado.
    expect(result.order.paymentStatus).toBe('PENDING');
    expect(repo.updateStatus).toHaveBeenCalledWith(tx, 't1', 'o1', 'PENDING', 'CONFIRMED');
    expect(repo.consumeReservations).toHaveBeenCalledWith(tx, 't1', 'o1');
    expect(repo.createEvent).toHaveBeenCalledWith(
      tx,
      'o1',
      'order.status_changed',
      expect.objectContaining({
        actorUserId: 'u1',
        source: 'admin',
        previousStatus: 'PENDING',
        status: 'CONFIRMED',
        reason: 'Pago verificado',
      }),
    );
  });

  it('confirma una transferencia y registra el pago aprobado', async () => {
    const tx = confirmationTx();
    const repo = mutationRepo(
      { status: 'PENDING', paymentStatus: 'PENDING', paymentMethod: 'transfer' },
      {
        tx,
        detail: detailRow({
          status: 'CONFIRMED',
          paymentStatus: 'APPROVED',
          paymentMethod: 'transfer',
        }),
      },
    );

    const result = await confirmAdminTransfer(repo, 't1', 'o1', 'u1');

    expect(result.order).toMatchObject({ status: 'CONFIRMED', paymentStatus: 'APPROVED' });
    expect(repo.confirmTransfer).toHaveBeenCalledWith(tx, 't1', 'o1');
    expect(repo.consumeReservations).toHaveBeenCalledWith(tx, 't1', 'o1');
    expect(repo.createEvent).toHaveBeenCalledWith(
      tx,
      'o1',
      'payment.transfer_confirmed',
      expect.objectContaining({
        actorUserId: 'u1',
        source: 'admin',
        previousPaymentStatus: 'PENDING',
        paymentStatus: 'APPROVED',
      }),
    );
  });

  it('registra el cobro en efectivo de un pedido confirmado sin cambiar su estado', async () => {
    const tx = {};
    const repo = mutationRepo(
      { status: 'DELIVERED', paymentStatus: 'PENDING', paymentMethod: 'cash' },
      {
        tx,
        detail: detailRow({
          status: 'DELIVERED',
          paymentStatus: 'APPROVED',
          paymentMethod: 'cash',
        }),
      },
    );

    const result = await collectAdminCash(repo, 't1', 'o1', 'u1');

    expect(result.order).toMatchObject({ status: 'DELIVERED', paymentStatus: 'APPROVED' });
    expect(repo.collectCash).toHaveBeenCalledWith(tx, 't1', 'o1');
    expect(repo.createEvent).toHaveBeenCalledWith(
      tx,
      'o1',
      'payment.cash_collected',
      expect.objectContaining({
        actorUserId: 'u1',
        source: 'admin',
        previousStatus: 'DELIVERED',
        status: 'DELIVERED',
        previousPaymentStatus: 'PENDING',
        paymentStatus: 'APPROVED',
      }),
    );
  });

  it('no registra cobro en efectivo de un pedido pendiente, otro medio o pago resuelto', async () => {
    await expect(
      collectAdminCash(
        mutationRepo({ status: 'PENDING', paymentStatus: 'PENDING', paymentMethod: 'cash' }),
        't1',
        'o1',
        'u1',
      ),
    ).rejects.toMatchObject({ status: 422, code: 'PAYMENT_NOT_COLLECTABLE' });
    await expect(
      collectAdminCash(
        mutationRepo({ status: 'DELIVERED', paymentStatus: 'PENDING', paymentMethod: 'transfer' }),
        't1',
        'o1',
        'u1',
      ),
    ).rejects.toMatchObject({ status: 422, code: 'PAYMENT_METHOD_INVALID' });
    await expect(
      collectAdminCash(
        mutationRepo({ status: 'DELIVERED', paymentStatus: 'APPROVED', paymentMethod: 'cash' }),
        't1',
        'o1',
        'u1',
      ),
    ).rejects.toMatchObject({ status: 422, code: 'PAYMENT_NOT_COLLECTABLE' });
  });

  it('rechaza una transferencia con motivo sin liberar stock', async () => {
    const tx = {};
    const repo = mutationRepo(
      { status: 'PENDING', paymentStatus: 'PENDING', paymentMethod: 'transfer' },
      {
        tx,
        detail: detailRow({ paymentStatus: 'REJECTED', paymentMethod: 'transfer' }),
      },
    );

    const result = await rejectAdminTransfer(repo, 't1', 'o1', 'u1', {
      reason: 'Comprobante inválido',
    });

    expect(result.order).toMatchObject({ status: 'PENDING', paymentStatus: 'REJECTED' });
    expect(repo.rejectTransfer).toHaveBeenCalledWith(tx, 't1', 'o1');
    expect(repo.consumeReservations).not.toHaveBeenCalled();
    expect(repo.createEvent).toHaveBeenCalledWith(
      tx,
      'o1',
      'payment.transfer_rejected',
      expect.objectContaining({
        actorUserId: 'u1',
        source: 'admin',
        paymentStatus: 'REJECTED',
        reason: 'Comprobante inválido',
      }),
    );
  });

  it('libera reservas vencidas y no confirma el pedido con efectivo', async () => {
    const expired = activeReservation(new Date(Date.now() - 60_000));
    const tx = releaseTx();
    tx.stockReservation.findMany.mockResolvedValueOnce([expired]).mockResolvedValueOnce([]);
    const repo = mutationRepo(
      { status: 'PENDING', paymentStatus: 'PENDING' },
      { tx, detail: detailRow({ status: 'CANCELLED' }) },
    );

    await expect(
      changeAdminOrderStatus(repo, 't1', 'o1', 'u1', { status: 'CONFIRMED' }),
    ).rejects.toMatchObject({ status: 409, code: 'ORDER_RESERVATION_EXPIRED' });

    expect(repo.consumeReservations).not.toHaveBeenCalled();
    expect(repo.updateStatus).not.toHaveBeenCalled();
    expect(tx.stockReservation.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', tenantId: 't1', status: 'ACTIVE' },
      data: { status: 'EXPIRED' },
    });
    expect(tx.order.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', tenantId: 't1', status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    expect(tx.orderEvent.create).toHaveBeenCalledWith({
      data: { orderId: 'o1', action: 'order.expired' },
    });
  });

  it('bloquea la confirmación con vencimiento parcial sin cancelar el pedido', async () => {
    const expired = activeReservation(new Date(Date.now() - 60_000));
    const stillActive = {
      ...activeReservation(new Date(Date.now() + 600_000)),
      id: 'r2',
      variantId: 'v2',
      quantity: 2,
    };
    const tx = releaseTx();
    tx.stockReservation.findMany
      .mockResolvedValueOnce([expired, stillActive])
      .mockResolvedValueOnce([stillActive]);
    const repo = mutationRepo(
      { status: 'PENDING', paymentStatus: 'PENDING' },
      { tx, detail: detailRow({ status: 'PENDING' }) },
    );

    await expect(
      changeAdminOrderStatus(repo, 't1', 'o1', 'u1', { status: 'CONFIRMED' }),
    ).rejects.toMatchObject({ status: 409, code: 'ORDER_RESERVATION_EXPIRED' });

    expect(repo.consumeReservations).not.toHaveBeenCalled();
    expect(repo.updateStatus).not.toHaveBeenCalled();
    expect(tx.stockReservation.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.stockReservation.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', tenantId: 't1', status: 'ACTIVE' },
      data: { status: 'EXPIRED' },
    });
    // Queda una reserva activa: el pedido no se cancela automáticamente.
    expect(tx.order.updateMany).not.toHaveBeenCalled();
    expect(tx.orderEvent.create).not.toHaveBeenCalled();
  });

  it('no confirma una transferencia con reservas vencidas', async () => {
    const expired = activeReservation(new Date(Date.now() - 60_000));
    const tx = releaseTx();
    tx.stockReservation.findMany.mockResolvedValueOnce([expired]).mockResolvedValueOnce([]);
    const repo = mutationRepo(
      { status: 'PENDING', paymentStatus: 'PENDING', paymentMethod: 'transfer' },
      { tx, detail: detailRow({ status: 'CANCELLED' }) },
    );

    await expect(confirmAdminTransfer(repo, 't1', 'o1', 'u1')).rejects.toMatchObject({
      status: 409,
      code: 'ORDER_RESERVATION_EXPIRED',
    });

    expect(repo.confirmTransfer).not.toHaveBeenCalled();
    expect(repo.consumeReservations).not.toHaveBeenCalled();
    expect(tx.stockReservation.updateMany).toHaveBeenCalledTimes(1);
  });

  it('no confirma un pedido sin reservas activas', async () => {
    const tx = confirmationTx(null);
    const repo = mutationRepo(
      { status: 'PENDING', paymentStatus: 'PENDING' },
      { tx, detail: detailRow({ status: 'PENDING' }) },
    );

    await expect(
      changeAdminOrderStatus(repo, 't1', 'o1', 'u1', { status: 'CONFIRMED' }),
    ).rejects.toMatchObject({ status: 422, code: 'RESERVATION_REQUIRED' });

    expect(repo.consumeReservations).not.toHaveBeenCalled();
    expect(repo.updateStatus).not.toHaveBeenCalled();
    expect(repo.createEvent).not.toHaveBeenCalled();
  });

  it('no confirma si el consumo de reservas no coincide con las activas', async () => {
    const tx = confirmationTx();
    const repo = mutationRepo(
      { status: 'PENDING', paymentStatus: 'PENDING' },
      {
        tx,
        detail: detailRow({ status: 'PENDING' }),
        methods: { consumeReservations: vi.fn().mockResolvedValue(0) },
      },
    );

    await expect(
      changeAdminOrderStatus(repo, 't1', 'o1', 'u1', { status: 'CONFIRMED' }),
    ).rejects.toMatchObject({ status: 409, code: 'ORDER_CONFLICT' });

    expect(repo.updateStatus).not.toHaveBeenCalled();
    expect(repo.createEvent).not.toHaveBeenCalled();
  });

  it('rechaza cancelar un pedido que no está pendiente', async () => {
    const repo = mutationRepo({ status: 'CONFIRMED', paymentStatus: 'APPROVED' });
    await expect(
      cancelAdminOrder(repo, 't1', 'o1', 'u1', { reason: 'Cliente lo pidió' }),
    ).rejects.toMatchObject({ status: 422, code: 'ORDER_NOT_CANCELLABLE' });
  });

  it('rechaza cancelar un pedido con pago aprobado', async () => {
    const repo = mutationRepo({ status: 'PENDING', paymentStatus: 'APPROVED' });
    await expect(
      cancelAdminOrder(repo, 't1', 'o1', 'u1', { reason: 'Cliente lo pidió' }),
    ).rejects.toMatchObject({ status: 422, code: 'ORDER_HAS_PAYMENT' });
  });

  it('rechaza saltos de estado y transiciones inversas', async () => {
    const repo = mutationRepo({ status: 'CONFIRMED', paymentStatus: 'APPROVED' });
    await expect(
      changeAdminOrderStatus(repo, 't1', 'o1', 'u1', { status: 'SHIPPED' }),
    ).rejects.toMatchObject({ status: 422, code: 'ORDER_TRANSITION_INVALID' });
  });

  it('exige transferencia aprobada antes de confirmar el pedido', async () => {
    const repo = mutationRepo({
      status: 'PENDING',
      paymentStatus: 'PENDING',
      paymentMethod: 'transfer',
    });
    await expect(
      changeAdminOrderStatus(repo, 't1', 'o1', 'u1', { status: 'CONFIRMED' }),
    ).rejects.toMatchObject({ status: 422, code: 'PAYMENT_REQUIRED' });
  });

  it('no confirma ni rechaza pagos que no son transferencia', async () => {
    const repo = mutationRepo({
      status: 'PENDING',
      paymentStatus: 'PENDING',
      paymentMethod: 'cash',
    });
    await expect(confirmAdminTransfer(repo, 't1', 'o1', 'u1')).rejects.toMatchObject({
      status: 422,
      code: 'PAYMENT_METHOD_INVALID',
    });
    await expect(
      rejectAdminTransfer(repo, 't1', 'o1', 'u1', { reason: 'No se acreditó' }),
    ).rejects.toMatchObject({ status: 422, code: 'PAYMENT_METHOD_INVALID' });
  });

  it('no rechaza una transferencia ya resuelta', async () => {
    const repo = mutationRepo({
      status: 'PENDING',
      paymentStatus: 'APPROVED',
      paymentMethod: 'transfer',
    });
    await expect(
      rejectAdminTransfer(repo, 't1', 'o1', 'u1', { reason: 'No se acreditó' }),
    ).rejects.toMatchObject({ status: 422, code: 'PAYMENT_NOT_REJECTABLE' });
  });
});

function mutationRepo(
  overrides: {
    status: string;
    paymentStatus: string;
    paymentMethod?: string | null;
  },
  options: {
    tx?: unknown;
    detail?: AdminOrderDetailRow;
    methods?: Partial<AdminOrderRepository>;
  } = {},
): AdminOrderRepository {
  const row = {
    id: 'o1',
    tenantId: 't1',
    number: 7,
    status: overrides.status,
    paymentStatus: overrides.paymentStatus,
    paymentMethod: overrides.paymentMethod === undefined ? 'cash' : overrides.paymentMethod,
  };
  return {
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(options.tx ?? {}),
    lockForMutation: vi.fn().mockResolvedValue(row),
    findById: vi.fn().mockResolvedValue(options.detail ?? detailRow(overrides)),
    updateStatus: vi.fn().mockResolvedValue(1),
    listActiveReservations: vi.fn().mockResolvedValue([]),
    consumeReservations: vi.fn().mockResolvedValue(1),
    confirmTransfer: vi.fn().mockResolvedValue(1),
    collectCash: vi.fn().mockResolvedValue(1),
    rejectTransfer: vi.fn().mockResolvedValue(1),
    createEvent: vi.fn().mockResolvedValue({}),
    ...options.methods,
  } as unknown as AdminOrderRepository;
}
