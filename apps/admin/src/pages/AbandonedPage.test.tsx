import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AbandonedPage } from './AbandonedPage.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';

const { authState } = vi.hoisted(() => ({
  authState: {
    ready: true,
    user: { id: 'u1', email: 'duenio@n.local', name: 'Dueño' },
    tenants: [{ id: 't1', name: 'Negocio', slug: 'negocio', status: 'ACTIVE', role: 'OWNER' }],
    activeTenant: { id: 't1', name: 'Negocio', slug: 'negocio', status: 'ACTIVE', role: 'OWNER' },
    canManage: true,
    login: vi.fn(),
    logout: vi.fn(),
    selectTenant: vi.fn(),
  },
}));

vi.mock('../auth/AuthContext.js', () => ({ useAuth: () => authState }));
vi.mock('../lib/resources.js', async (original) => ({
  ...((await original()) as object),
  listStores: vi.fn(),
  scanAbandonedCarts: vi.fn(),
  listAbandonedCarts: vi.fn(),
  getAbandonedSummary: vi.fn(),
  getRecoveryHistory: vi.fn(),
  createRecoveryAttempt: vi.fn(),
  resolveAmbiguousNotification: vi.fn(),
}));

const STORES = [
  { id: 's1', name: 'Tienda principal', slug: 'principal', status: 'ACTIVE' as const },
  { id: 's2', name: 'Sucursal', slug: 'sucursal', status: 'ACTIVE' as const },
];

const SUMMARY: api.AbandonedCartSummary = {
  totalAbandoned: 3,
  byStatus: { ACTIVE: 4, ABANDONED: 3, CONVERTED: 2, EXPIRED: 1 },
  tokens: { active: 2, used: 3, expired: 1 },
  cartsWithOrders: 5,
};

const ABANDONED_CART: api.AbandonedCartListItem = {
  id: 'cart-abandoned',
  status: 'ABANDONED',
  lastActivityAt: '2026-12-01T10:00:00.000Z',
  itemCount: 3,
  recovery: { state: 'ACTIVE', expiresAt: '2026-12-03T10:00:00.000Z' },
  order: null,
};

const CONVERTED_CART: api.AbandonedCartListItem = {
  id: 'cart-converted',
  status: 'CONVERTED',
  lastActivityAt: '2026-11-30T09:00:00.000Z',
  itemCount: 1,
  recovery: { state: 'USED', expiresAt: '2026-12-01T09:00:00.000Z' },
  order: { id: 'order-1', status: 'PENDING' },
};

const HISTORY: api.RecoveryHistory = {
  cartId: 'cart-abandoned',
  cartStatus: 'ABANDONED',
  consent: 'GRANTED',
  total: 1,
  items: [
    {
      id: 'attempt-1',
      status: 'PENDING',
      origin: 'MANUAL',
      result: 'PENDING_PROVIDER',
      createdAt: '2026-12-02T12:00:00.000Z',
      updatedAt: '2026-12-02T12:00:00.000Z',
      notifications: [
        {
          id: 'notification-1',
          type: 'RECOVERY_EMAIL',
          status: 'PENDING',
          provider: 'none',
          errorCode: 'NO_PROVIDER',
          externalId: null,
          createdAt: '2026-12-02T12:00:00.000Z',
          resolutionOutcome: null,
          resolutionReason: null,
          resolutionActorUserId: null,
          resolvedAt: null,
        },
      ],
    },
  ],
};

const CREATED_ATTEMPT: api.RecoveryAttemptCreationResult = {
  cartId: 'cart-abandoned',
  cartStatus: 'ABANDONED',
  consent: 'GRANTED',
  attempt: HISTORY.items[0]!,
};

function paginated(
  items: api.AbandonedCartListItem[],
  overrides: Partial<api.Paginated<api.AbandonedCartListItem>> = {},
): api.Paginated<api.AbandonedCartListItem> {
  return { items, total: items.length, page: 1, pageSize: 20, ...overrides };
}

beforeEach(() => {
  vi.clearAllMocks();
  authState.canManage = true;
  authState.activeTenant = {
    id: 't1',
    name: 'Negocio',
    slug: 'negocio',
    status: 'ACTIVE',
    role: 'OWNER',
  };
  vi.mocked(api.listStores).mockResolvedValue({ stores: STORES });
  vi.mocked(api.getAbandonedSummary).mockResolvedValue(SUMMARY);
  vi.mocked(api.listAbandonedCarts).mockResolvedValue(paginated([ABANDONED_CART, CONVERTED_CART]));
  vi.mocked(api.getRecoveryHistory).mockResolvedValue(HISTORY);
  vi.mocked(api.createRecoveryAttempt).mockResolvedValue(CREATED_ATTEMPT);
  vi.mocked(api.resolveAmbiguousNotification).mockResolvedValue({
    notificationId: 'notification-1',
    attemptId: 'attempt-1',
    cartId: 'cart-abandoned',
    cartStatus: 'ABANDONED',
    status: 'FAILED',
    resolvedAt: '2026-12-03T12:00:00.000Z',
    reason: 'Verifiqué que el proveedor no recibió el mensaje',
  });
  vi.mocked(api.scanAbandonedCarts).mockResolvedValue({
    scanned: 0,
    abandoned: 0,
    notified: 0,
    queued: 0,
    recoveredGaps: 0,
    skippedNoProvider: 0,
    skippedNoConsent: 0,
    skippedExistingToken: 0,
    failed: 0,
  });
});

describe('AbandonedPage', () => {
  it('carga las tiendas, el resumen y el listado de la tienda elegida', async () => {
    render(<AbandonedPage />);

    const select = await screen.findByLabelText('Tienda para el barrido');
    await waitFor(() => expect(select).toHaveValue('s1'));

    expect(await screen.findByText('Total abandonados')).toBeInTheDocument();
    expect(await screen.findByText('Tokens vigentes')).toBeInTheDocument();
    expect(await screen.findByText('Carritos con pedidos')).toBeInTheDocument();
    expect(await screen.findByText('cart-abandoned')).toBeInTheDocument();
    expect(await screen.findByText('cart-converted')).toBeInTheDocument();
    expect(screen.getByText('Token vigente')).toBeInTheDocument();
    expect(screen.getByText('Token utilizado')).toBeInTheDocument();
    expect(screen.getByText('Pendiente')).toBeInTheDocument();
    expect(api.listAbandonedCarts).toHaveBeenCalledWith('t1', 's1', {
      status: 'ABANDONED',
      page: 1,
      pageSize: 20,
    });
    expect(api.getAbandonedSummary).toHaveBeenCalledWith('t1', 's1');
  });

  it('conserva el barrido y actualiza resumen y listado al terminar', async () => {
    const user = userEvent.setup();
    vi.mocked(api.scanAbandonedCarts).mockResolvedValue({
      scanned: 4,
      abandoned: 2,
      notified: 1,
      queued: 1,
      recoveredGaps: 1,
      skippedNoProvider: 1,
      skippedNoConsent: 0,
      skippedExistingToken: 0,
      failed: 0,
    });

    render(<AbandonedPage />);

    const select = await screen.findByLabelText('Tienda para el barrido');
    await waitFor(() => expect(select).toHaveValue('s1'));
    await user.selectOptions(select, 's2');
    await user.click(screen.getByRole('button', { name: 'Escanear ahora' }));

    await waitFor(() => expect(api.scanAbandonedCarts).toHaveBeenCalledWith('t1', 's2'));
    expect(await screen.findByText('Se marcaron 2 carritos como abandonados.')).toBeInTheDocument();
    expect(screen.getByText('Carritos analizados')).toBeInTheDocument();
    expect(screen.getByText('Sin proveedor de email')).toBeInTheDocument();
    expect(screen.getByText(/proveedor de email configurado/)).toBeInTheDocument();
    await waitFor(() =>
      expect(api.listAbandonedCarts).toHaveBeenCalledWith(
        't1',
        's2',
        expect.objectContaining({ page: 1 }),
      ),
    );
    await waitFor(() => expect(api.getAbandonedSummary).toHaveBeenCalledWith('t1', 's2'));
  });

  it('pagina el listado y vuelve a consultar con la página siguiente', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listAbandonedCarts).mockResolvedValue(
      paginated([ABANDONED_CART], { total: 25, page: 1, pageSize: 20 }),
    );

    render(<AbandonedPage />);
    await screen.findByText('cart-abandoned');
    expect(screen.getByText('Página 1 de 2 (25 resultados)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Siguiente' }));

    await waitFor(() =>
      expect(api.listAbandonedCarts).toHaveBeenCalledWith(
        't1',
        's1',
        expect.objectContaining({ page: 2 }),
      ),
    );
  });

  it('filtra por estado y por última actividad', async () => {
    const user = userEvent.setup();
    render(<AbandonedPage />);
    await screen.findByText('cart-abandoned');

    await user.selectOptions(screen.getByLabelText('Filtrar por estado'), 'CONVERTED');
    await waitFor(() =>
      expect(api.listAbandonedCarts).toHaveBeenCalledWith(
        't1',
        's1',
        expect.objectContaining({ status: 'CONVERTED', page: 1 }),
      ),
    );

    fireEvent.change(screen.getByLabelText('Última actividad desde'), {
      target: { value: '2026-11-01' },
    });
    await waitFor(() =>
      expect(api.listAbandonedCarts).toHaveBeenCalledWith(
        't1',
        's1',
        expect.objectContaining({ status: 'CONVERTED', from: expect.any(String) }),
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    await waitFor(() =>
      expect(api.listAbandonedCarts).toHaveBeenLastCalledWith(
        't1',
        's1',
        expect.objectContaining({ status: 'ABANDONED', page: 1 }),
      ),
    );
  });

  it('abre el historial y muestra intentos con notificaciones pendientes', async () => {
    const user = userEvent.setup();
    render(<AbandonedPage />);
    await screen.findByText('cart-abandoned');

    await user.click(screen.getAllByRole('button', { name: 'Historial' })[0]!);

    await waitFor(() =>
      expect(api.getRecoveryHistory).toHaveBeenCalledWith('t1', 's1', 'cart-abandoned'),
    );
    expect(await screen.findByText('Historial de recuperación')).toBeInTheDocument();
    expect(screen.getByText('Vigente')).toBeInTheDocument();
    expect(screen.getByText('Pendiente de proveedor')).toBeInTheDocument();
    expect(screen.getByText('Recordatorio por email')).toBeInTheDocument();
    expect(screen.getByText('Proveedor: none')).toBeInTheDocument();
    expect(screen.getByText('Código: NO_PROVIDER')).toBeInTheDocument();
    expect(screen.queryByText(/ana@example\.test/)).not.toBeInTheDocument();
  });

  it('distingue aceptación de entrega confirmada en el historial', async () => {
    const baseAttempt = HISTORY.items[0]!;
    const baseNotification = baseAttempt.notifications[0]!;
    vi.mocked(api.getRecoveryHistory).mockResolvedValue({
      ...HISTORY,
      items: [
        {
          ...baseAttempt,
          status: 'SENT',
          result: 'SENT',
          notifications: [
            {
              ...baseNotification,
              status: 'SENT',
              provider: 'test',
              externalId: 'ext-1',
              errorCode: null,
            },
          ],
        },
      ],
    });

    const user = userEvent.setup();
    render(<AbandonedPage />);
    await screen.findByText('cart-abandoned');
    await user.click(screen.getAllByRole('button', { name: 'Historial' })[0]!);

    expect(
      await screen.findByText('Aceptada por el proveedor; entrega sin confirmar'),
    ).toBeInTheDocument();
    expect(screen.getByText(/no confirma que haya llegado a la bandeja/)).toBeInTheDocument();
    expect(screen.queryByText('Enviada')).not.toBeInTheDocument();
  });

  it('registra un intento manual con consentimiento y avisa que queda pendiente', async () => {
    const user = userEvent.setup();
    render(<AbandonedPage />);
    await screen.findByText('cart-abandoned');
    await user.click(screen.getAllByRole('button', { name: 'Historial' })[0]!);

    await user.click(await screen.findByRole('button', { name: 'Registrar intento manual' }));

    await waitFor(() =>
      expect(api.createRecoveryAttempt).toHaveBeenCalledWith('t1', 's1', 'cart-abandoned'),
    );
    expect(
      await screen.findByText(/Intento registrado\. La notificación quedó pendiente/),
    ).toBeInTheDocument();
    expect(api.getRecoveryHistory).toHaveBeenCalledTimes(2);
  });

  it('muestra la falta de consentimiento y registra el intento bloqueado', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getRecoveryHistory).mockResolvedValue({
      ...HISTORY,
      consent: 'MISSING',
      total: 0,
      items: [],
    });
    vi.mocked(api.createRecoveryAttempt).mockResolvedValue({
      ...CREATED_ATTEMPT,
      consent: 'MISSING',
      attempt: {
        ...CREATED_ATTEMPT.attempt,
        status: 'BLOCKED',
        result: 'NO_CONSENT',
        notifications: [],
      },
    });

    render(<AbandonedPage />);
    await screen.findByText('cart-abandoned');
    await user.click(screen.getAllByRole('button', { name: 'Historial' })[0]!);

    expect(await screen.findByText(/No hay consentimiento vigente/)).toBeInTheDocument();
    expect(await screen.findByText('Sin intentos registrados')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Registrar intento bloqueado' }));

    await waitFor(() =>
      expect(api.createRecoveryAttempt).toHaveBeenCalledWith('t1', 's1', 'cart-abandoned'),
    );
    expect(await screen.findByText(/Intento registrado como bloqueado/)).toBeInTheDocument();
  });

  it('muestra la resolución manual registrada en el historial', async () => {
    const baseAttempt = HISTORY.items[0]!;
    const baseNotification = baseAttempt.notifications[0]!;
    vi.mocked(api.getRecoveryHistory).mockResolvedValue({
      ...HISTORY,
      items: [
        {
          ...baseAttempt,
          status: 'FAILED',
          result: 'FAILED',
          notifications: [
            {
              ...baseNotification,
              status: 'FAILED',
              provider: 'test',
              errorCode: 'TIMEOUT',
              resolutionOutcome: 'FAILED',
              resolutionReason: 'Verifiqué que el proveedor no recibió el mensaje',
              resolutionActorUserId: 'u1',
              resolvedAt: '2026-12-03T12:00:00.000Z',
            },
          ],
        },
      ],
    });

    const user = userEvent.setup();
    render(<AbandonedPage />);
    await screen.findByText('cart-abandoned');
    await user.click(screen.getAllByRole('button', { name: 'Historial' })[0]!);

    expect(await screen.findByText('Resuelta: no enviada')).toBeInTheDocument();
    expect(
      screen.getByText('Motivo: Verifiqué que el proveedor no recibió el mensaje'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resolver manualmente' })).not.toBeInTheDocument();
  });

  it('permite resolver manualmente una notificación ambigua', async () => {
    const baseAttempt = HISTORY.items[0]!;
    const baseNotification = baseAttempt.notifications[0]!;
    vi.mocked(api.getRecoveryHistory).mockResolvedValue({
      ...HISTORY,
      items: [
        {
          ...baseAttempt,
          notifications: [
            {
              ...baseNotification,
              status: 'AMBIGUOUS',
              provider: 'test',
              errorCode: 'TIMEOUT',
            },
          ],
        },
      ],
    });

    const user = userEvent.setup();
    render(<AbandonedPage />);
    await screen.findByText('cart-abandoned');
    await user.click(screen.getAllByRole('button', { name: 'Historial' })[0]!);
    await user.click(await screen.findByRole('button', { name: 'Resolver manualmente' }));

    const reason = 'Verifiqué en el panel del proveedor que el mensaje no fue aceptado ni enviado';
    const input = screen.getByLabelText('Motivo de la resolución manual');
    expect(screen.getByRole('button', { name: 'Confirmar que no se envió' })).toBeDisabled();
    await user.type(input, reason);
    await user.click(screen.getByRole('button', { name: 'Confirmar que no se envió' }));

    await waitFor(() =>
      expect(api.resolveAmbiguousNotification).toHaveBeenCalledWith(
        't1',
        's1',
        'cart-abandoned',
        'attempt-1',
        'notification-1',
        reason,
      ),
    );
    expect(
      await screen.findByText(
        'Notificación resuelta como no enviada. No se declaró SENT ni se reenvió el recordatorio.',
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(api.getRecoveryHistory).toHaveBeenCalledTimes(2));
  });

  it('no llama a resolver con un motivo demasiado corto', async () => {
    const baseAttempt = HISTORY.items[0]!;
    const baseNotification = baseAttempt.notifications[0]!;
    vi.mocked(api.getRecoveryHistory).mockResolvedValue({
      ...HISTORY,
      items: [
        {
          ...baseAttempt,
          notifications: [{ ...baseNotification, status: 'AMBIGUOUS', provider: 'test' }],
        },
      ],
    });

    const user = userEvent.setup();
    render(<AbandonedPage />);
    await screen.findByText('cart-abandoned');
    await user.click(screen.getAllByRole('button', { name: 'Historial' })[0]!);
    await user.click(await screen.findByRole('button', { name: 'Resolver manualmente' }));
    await user.type(screen.getByLabelText('Motivo de la resolución manual'), 'corto');

    expect(screen.getByRole('button', { name: 'Confirmar que no se envió' })).toBeDisabled();
    expect(api.resolveAmbiguousNotification).not.toHaveBeenCalled();
  });

  it('muestra el error al resolver y permite reintentar', async () => {
    const baseAttempt = HISTORY.items[0]!;
    const baseNotification = baseAttempt.notifications[0]!;
    vi.mocked(api.getRecoveryHistory).mockResolvedValue({
      ...HISTORY,
      items: [
        {
          ...baseAttempt,
          notifications: [{ ...baseNotification, status: 'AMBIGUOUS', provider: 'test' }],
        },
      ],
    });
    vi.mocked(api.resolveAmbiguousNotification).mockRejectedValueOnce(
      new ApiError(409, 'NOTIFICATION_ALREADY_RESOLVED', 'La notificación ya fue resuelta'),
    );

    const user = userEvent.setup();
    render(<AbandonedPage />);
    await screen.findByText('cart-abandoned');
    await user.click(screen.getAllByRole('button', { name: 'Historial' })[0]!);
    await user.click(await screen.findByRole('button', { name: 'Resolver manualmente' }));
    await user.type(
      screen.getByLabelText('Motivo de la resolución manual'),
      'Verifiqué que el proveedor no recibió el mensaje',
    );
    await user.click(screen.getByRole('button', { name: 'Confirmar que no se envió' }));

    expect(await screen.findByText('La notificación ya fue resuelta')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmar que no se envió' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Confirmar que no se envió' }));
    await waitFor(() => expect(api.resolveAmbiguousNotification).toHaveBeenCalledTimes(2));
  });

  it('muestra la carga del historial', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getRecoveryHistory).mockReturnValue(new Promise<api.RecoveryHistory>(() => {}));

    render(<AbandonedPage />);
    await screen.findByText('cart-abandoned');
    await user.click(screen.getAllByRole('button', { name: 'Historial' })[0]!);

    expect(await screen.findByText('Cargando historial…')).toBeInTheDocument();
  });

  it('muestra el error del historial y permite reintentar', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getRecoveryHistory).mockRejectedValue(
      new ApiError(500, 'INTERNAL_ERROR', 'No se pudo cargar el historial'),
    );

    render(<AbandonedPage />);
    await screen.findByText('cart-abandoned');
    await user.click(screen.getAllByRole('button', { name: 'Historial' })[0]!);

    expect(await screen.findByText('No se pudo cargar el historial')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));

    await waitFor(() => expect(api.getRecoveryHistory).toHaveBeenCalledTimes(2));
  });

  it('muestra el estado vacío del historial', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getRecoveryHistory).mockResolvedValue({ ...HISTORY, total: 0, items: [] });

    render(<AbandonedPage />);
    await screen.findByText('cart-abandoned');
    await user.click(screen.getAllByRole('button', { name: 'Historial' })[0]!);

    expect(await screen.findByText('Sin intentos registrados')).toBeInTheDocument();
  });

  it('no permite registrar intentos sobre un carrito convertido', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getRecoveryHistory).mockResolvedValue({
      ...HISTORY,
      cartId: 'cart-converted',
      cartStatus: 'CONVERTED',
    });

    render(<AbandonedPage />);
    await screen.findByText('cart-converted');
    await user.click(screen.getAllByRole('button', { name: 'Historial' })[1]!);

    const button = await screen.findByRole('button', { name: 'Registrar intento manual' });
    expect(button).toBeDisabled();
    expect(
      screen.getByText('Solo los carritos abandonados admiten intentos nuevos.'),
    ).toBeInTheDocument();
  });

  it('muestra el estado de carga del resumen', async () => {
    vi.mocked(api.getAbandonedSummary).mockReturnValue(
      new Promise<api.AbandonedCartSummary>(() => {}),
    );

    render(<AbandonedPage />);
    await screen.findByLabelText('Tienda para el barrido');

    expect(await screen.findByText('Cargando resumen…')).toBeInTheDocument();
  });

  it('muestra el estado vacío cuando no hay carritos para los filtros', async () => {
    vi.mocked(api.listAbandonedCarts).mockResolvedValue(paginated([]));

    render(<AbandonedPage />);

    expect(await screen.findByText('Sin carritos para los filtros elegidos')).toBeInTheDocument();
  });

  it('muestra el error del listado y permite reintentar', async () => {
    vi.mocked(api.listAbandonedCarts).mockRejectedValue(
      new ApiError(500, 'INTERNAL_ERROR', 'No se pudieron cargar los carritos'),
    );

    render(<AbandonedPage />);

    expect(await screen.findByText('No se pudieron cargar los carritos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
  });

  it('oculta el panel a STAFF sin consultar tiendas ni carritos', () => {
    authState.canManage = false;
    authState.activeTenant = {
      id: 't1',
      name: 'Negocio',
      slug: 'negocio',
      status: 'ACTIVE',
      role: 'STAFF',
    };

    render(<AbandonedPage />);

    expect(screen.getByText('Acceso restringido')).toBeInTheDocument();
    expect(api.listStores).not.toHaveBeenCalled();
    expect(api.listAbandonedCarts).not.toHaveBeenCalled();
    expect(api.getAbandonedSummary).not.toHaveBeenCalled();
    expect(api.getRecoveryHistory).not.toHaveBeenCalled();
    expect(api.createRecoveryAttempt).not.toHaveBeenCalled();
  });

  it('permite el acceso a ADMIN', async () => {
    authState.activeTenant = {
      id: 't1',
      name: 'Negocio',
      slug: 'negocio',
      status: 'ACTIVE',
      role: 'ADMIN',
    };

    render(<AbandonedPage />);

    expect(await screen.findByText('cart-abandoned')).toBeInTheDocument();
    expect(api.listAbandonedCarts).toHaveBeenCalledWith(
      't1',
      's1',
      expect.objectContaining({ status: 'ABANDONED' }),
    );
  });

  it('avisa si el comercio no tiene tiendas', async () => {
    vi.mocked(api.listStores).mockResolvedValue({ stores: [] });

    render(<AbandonedPage />);

    expect(await screen.findByText('Sin tiendas disponibles')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Escanear ahora' })).not.toBeInTheDocument();
  });
});
