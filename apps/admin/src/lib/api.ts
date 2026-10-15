// Cliente HTTP del panel. Sesión por cookies (credentials: include),
// CSRF desde la cookie legible `csrf`. No se guardan tokens en storage.
const API_BASE = import.meta.env.VITE_API_URL ?? '';
const API_PREFIX = '/api/v1';

export const CSRF_HEADER = 'x-csrf-token';

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function readCsrfToken(): string | null {
  const match = document.cookie.match(/(?:^|;\s*)csrf=([^;]*)/);
  const value = match?.[1];
  return value ? decodeURIComponent(value) : null;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  form?: FormData;
  csrf?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;
  if (options.form) {
    body = options.form;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  if (options.csrf) {
    const token = readCsrfToken();
    if (token) {
      headers[CSRF_HEADER] = token;
    }
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${API_PREFIX}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body,
      credentials: 'include',
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Sin conexión con el servidor');
  }
  if (res.status === 204) {
    return undefined as T;
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error =
      typeof data === 'object' && data !== null && 'error' in data
        ? (data as { error?: { code?: unknown; message?: unknown } }).error
        : undefined;
    throw new ApiError(
      res.status,
      typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED',
      typeof error?.message === 'string' ? error.message : `Error ${res.status}`,
    );
  }
  if (typeof data === 'object' && data !== null && 'data' in data) {
    return (data as { data: T }).data;
  }
  return data as T;
}

export const apiGet = <T>(path: string): Promise<T> => request<T>(path);

export const apiPost = <T>(path: string, body?: unknown, csrf = true): Promise<T> =>
  request<T>(path, { method: 'POST', body, csrf });

export const apiPatch = <T>(path: string, body?: unknown): Promise<T> =>
  request<T>(path, { method: 'PATCH', body, csrf: true });

export const apiDelete = <T>(path: string): Promise<T> =>
  request<T>(path, { method: 'DELETE', csrf: true });

export const apiUpload = <T>(path: string, form: FormData): Promise<T> =>
  request<T>(path, { method: 'POST', form, csrf: true });
