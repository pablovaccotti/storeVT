// Tipos y utilidades puras compartidas entre API y frontends.
// Sin dependencias de Node ni de React.

export type HealthStatus = 'ok';

export interface HealthResponse {
  status: HealthStatus;
  version: string;
  uptimeSeconds: number;
  db: 'up' | 'down';
}

export type ReadinessStatus = 'ready' | 'not_ready';

export interface ReadinessResponse {
  status: ReadinessStatus;
  version: string;
  db: 'up' | 'down';
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}

export interface CurrentUser {
  id: string;
  email: string;
  name: string | null;
}

export interface PaginationParams {
  page: number;
  pageSize: number;
}

export interface Paginated<T> extends PaginationParams {
  items: T[];
  total: number;
}

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export function clampPageSize(pageSize: number): number {
  if (!Number.isFinite(pageSize) || pageSize < 1) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(Math.floor(pageSize), MAX_PAGE_SIZE);
}

export function paginate<T>(items: T[], page: number, pageSize: number): Paginated<T> {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  const safeSize = clampPageSize(pageSize);
  const start = (safePage - 1) * safeSize;
  return {
    items: items.slice(start, start + safeSize),
    total: items.length,
    page: safePage,
    pageSize: safeSize,
  };
}
