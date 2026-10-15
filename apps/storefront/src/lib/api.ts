// Cliente público de la tienda: sin autenticación. Los precios y el stock
// siempre vienen del servidor; el navegador solo guarda ids y cantidades.
const API_BASE = import.meta.env.VITE_API_URL ?? '';
const API_PREFIX = '/api/v1';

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

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${API_PREFIX}${path}`, options);
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Sin conexión con la tienda');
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

export interface StoreInfo {
  name: string;
  slug: string;
  currency: string;
  timezone: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  position: number;
}

export interface PublicVariant {
  id: string;
  name: string;
  price: string;
  compareAtPrice: string | null;
  stock: number;
  available: boolean;
  attributes: Record<string, string> | null;
  position: number;
}

export interface PublicImage {
  id: string;
  path: string;
  alt: string | null;
  position: number;
}

export interface PublicProduct {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  brand: string | null;
  currency: string;
  minPrice: string;
  images: PublicImage[];
  variants: PublicVariant[];
  categories: Array<{ id: string; name: string; slug: string }>;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export type CartItemReason = 'NOT_FOUND' | 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'INSUFFICIENT_STOCK';

export interface ValidatedCartItem {
  variantId: string;
  quantity: number;
  ok: boolean;
  reason: CartItemReason | null;
  name: string | null;
  productSlug: string | null;
  variantName: string | null;
  sku: string | null;
  image: { path: string; alt: string | null } | null;
  price: string | null;
  compareAtPrice: string | null;
  stock: number | null;
}

export interface CartValidation {
  items: ValidatedCartItem[];
  subtotal: string;
  currency: string;
  okCount: number;
  totalCount: number;
}

export function toQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

const storePath = (storeSlug: string, rest: string): string =>
  `/public/stores/${encodeURIComponent(storeSlug)}${rest}`;

export const getStore = (storeSlug: string): Promise<{ store: StoreInfo }> =>
  request(`/public/stores/${encodeURIComponent(storeSlug)}`);

export const listCategories = (storeSlug: string): Promise<{ categories: Category[] }> =>
  request(storePath(storeSlug, '/categories'));

export interface CatalogFilters {
  search?: string;
  category?: string;
  order?: string;
  page?: number;
  pageSize?: number;
}

export const listProducts = (
  storeSlug: string,
  filters: CatalogFilters,
): Promise<Paginated<PublicProduct>> =>
  request(
    storePath(
      storeSlug,
      `/products${toQuery({
        search: filters.search,
        category: filters.category,
        order: filters.order,
        page: filters.page,
        pageSize: filters.pageSize,
      })}`,
    ),
  );

export const getProduct = (
  storeSlug: string,
  productSlug: string,
): Promise<{ product: PublicProduct }> =>
  request(storePath(storeSlug, `/products/${encodeURIComponent(productSlug)}`));

export const validateCart = (
  storeSlug: string,
  items: Array<{ variantId: string; quantity: number }>,
): Promise<CartValidation> =>
  request(storePath(storeSlug, '/cart/validate'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
