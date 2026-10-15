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
