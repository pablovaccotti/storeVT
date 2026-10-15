import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiGet, apiPost, readCsrfToken } from './api.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = 'csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
});

describe('readCsrfToken', () => {
  it('lee la cookie csrf', () => {
    document.cookie = 'csrf=abc123';
    expect(readCsrfToken()).toBe('abc123');
  });

  it('devuelve null sin cookie', () => {
    expect(readCsrfToken()).toBeNull();
  });
});

describe('apiGet', () => {
  it('desenvuelve { data } y usa credentials include', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { data: { total: 3 } }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await apiGet<{ total: number }>('/tenants/x/products?pageSize=1');
    expect(result).toEqual({ total: 3 });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/tenants/x/products?pageSize=1',
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('lanza ApiError con código del backend', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'No' } })),
    );
    const error = await apiGet('/x').catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('NOT_FOUND');
  });

  it('falla con NETWORK_ERROR sin conexión', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    const error = await apiGet('/x').catch((err: unknown) => err);
    expect((error as ApiError).code).toBe('NETWORK_ERROR');
  });
});

describe('apiPost', () => {
  it('envía JSON y header CSRF en mutaciones', async () => {
    document.cookie = 'csrf=tok123';
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(201, { data: { ok: true } }));
    vi.stubGlobal('fetch', fetchMock);
    await apiPost('/auth/login', { email: 'a@b.c', password: 'x' });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/auth/login',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          'x-csrf-token': 'tok123',
        }),
      }),
    );
  });
});
