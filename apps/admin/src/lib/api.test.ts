import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiDownload, apiGet, apiPost, readCsrfToken } from './api.js';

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

describe('apiDownload', () => {
  it('devuelve el blob y los metadatos de la exportación', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('order_number\r\n7\r\n', {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="pedidos-20261118.csv"',
          'X-Export-Rows': '1',
          'X-Export-Truncated': 'false',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await apiDownload('/tenants/t1/orders/export');

    expect(result.filename).toBe('pedidos-20261118.csv');
    expect(result.rows).toBe(1);
    expect(result.truncated).toBe(false);
    expect(await result.blob.text()).toContain('order_number');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/tenants/t1/orders/export',
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('traduce los errores JSON del servidor', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(400, {
          error: { code: 'VALIDATION_ERROR', message: 'La fecha desde no puede ser posterior' },
        }),
      ),
    );

    const error = await apiDownload('/tenants/t1/orders/export').catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('VALIDATION_ERROR');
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
