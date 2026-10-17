import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api.js';
import * as api from './api.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('cliente público', () => {
  it('consulta sin credenciales ni CSRF', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { data: { items: [] } }));
    vi.stubGlobal('fetch', fetchMock);
    await api.listProducts('tienda', {});
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/public/stores/tienda/products',
      expect.not.objectContaining({ credentials: 'include' }),
    );
    const [, options] = fetchMock.mock.calls[0] as [string, RequestInit?];
    expect(options).not.toHaveProperty('credentials');
    expect(options?.headers).toBeUndefined();
  });

  it('lanza ApiError con código del backend', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(404, { error: { code: 'STORE_NOT_FOUND', message: 'No' } }),
        ),
    );
    const error = await api.getStore('otra').catch((err: unknown) => err);
    expect((error as ApiError).code).toBe('STORE_NOT_FOUND');
  });

  it('codifica slugs en la URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { data: { product: {} } }));
    vi.stubGlobal('fetch', fetchMock);
    await api.getProduct('tienda', 'a b/c');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/public/stores/tienda/products/a%20b%2Fc',
      expect.anything(),
    );
  });
});

describe('carrito persistido', () => {
  it('usa credenciales mismas-origen para la cookie de identidad', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { data: { items: [] } }));
    vi.stubGlobal('fetch', fetchMock);
    await api.getServerCart('tienda');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/public/stores/tienda/cart',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
  });

  it('agrega y sincroniza con los contratos del servidor', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { data: { items: [] } }));
    vi.stubGlobal('fetch', fetchMock);
    await api.addServerItem('tienda', 'v1', 2);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/public/stores/tienda/cart/items',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
      }),
    );
    const [, options] = fetchMock.mock.calls[0] as [string, RequestInit?];
    expect(JSON.parse(options?.body as string)).toEqual({ variantId: 'v1', quantity: 2 });

    await api.syncServerCart('tienda', [{ variantId: 'v1', quantity: 2 }]);
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/v1/public/stores/tienda/cart/sync',
      expect.objectContaining({ method: 'POST', credentials: 'same-origin' }),
    );
  });

  it('envía CSRF en mutaciones solo cuando hay cookie de sesión', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { data: { items: [] } }));
    vi.stubGlobal('fetch', fetchMock);
    await api.addServerItem('tienda', 'v1', 1);
    const [, plain] = fetchMock.mock.calls[0] as [string, RequestInit?];
    expect((plain?.headers as Headers).get('x-csrf-token')).toBeNull();

    document.cookie = 'csrf=token-csrf-123';
    await api.addServerItem('tienda', 'v1', 1);
    const [, authed] = fetchMock.mock.calls[1] as [string, RequestInit?];
    expect((authed?.headers as Headers).get('x-csrf-token')).toBe('token-csrf-123');
    document.cookie = 'csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  });
});

describe('pedidos', () => {
  it('crea el pedido sin enviar totales del cliente', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(201, { data: { order: {} } }));
    vi.stubGlobal('fetch', fetchMock);
    await api.createOrder('tienda');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/public/stores/tienda/checkout/order',
      expect.objectContaining({ method: 'POST', credentials: 'same-origin' }),
    );
    const [, options] = fetchMock.mock.calls[0] as [string, RequestInit?];
    expect(JSON.parse(options?.body as string)).toEqual({});
  });

  it('consulta y cancela por número con credenciales', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { data: { order: {} } }));
    vi.stubGlobal('fetch', fetchMock);
    await api.getOrder('tienda', 12);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/public/stores/tienda/orders/12',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
    await api.cancelOrder('tienda', 12);
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/v1/public/stores/tienda/orders/12/cancel',
      expect.objectContaining({ method: 'POST', credentials: 'same-origin' }),
    );
  });

  it('propaga el código de error del pedido', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(422, { error: { code: 'CART_CHANGED', message: 'Cambió' } }),
        ),
    );
    const error = await api.createOrder('tienda').catch((err: unknown) => err);
    expect((error as ApiError).code).toBe('CART_CHANGED');
  });
});
