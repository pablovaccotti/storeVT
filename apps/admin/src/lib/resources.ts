import type { CurrentUser } from '@tienda-saas/shared';
import { apiDelete, apiGet, apiPatch, apiPost, apiUpload } from './api.js';

export type Role = 'PLATFORM_ADMIN' | 'OWNER' | 'ADMIN' | 'STAFF' | 'CUSTOMER';

export interface TenantMembership {
  id: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'SUSPENDED';
  role: Role;
}

export interface Category {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  parentId: string | null;
  position: number;
  isActive: boolean;
}

export interface Variant {
  id: string;
  productId: string;
  name: string;
  sku: string;
  price: string;
  compareAtPrice: string | null;
  stock: number;
  lowStockThreshold: number | null;
  attributes: Record<string, string> | null;
  position: number;
  isActive: boolean;
}

export interface ProductImage {
  id: string;
  productId: string;
  path: string;
  alt: string | null;
  position: number;
}

export interface ProductCategoryLink {
  category: Category;
}

export interface Product {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  description: string | null;
  brand: string | null;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  currency: string;
  minPrice: string;
  variants: Variant[];
  images: ProductImage[];
  categories: ProductCategoryLink[];
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Movement {
  id: string;
  type: 'INBOUND' | 'OUTBOUND' | 'ADJUSTMENT';
  quantity: number;
  previousStock: number;
  resultingStock: number;
  reason: string | null;
  reference: string | null;
  createdAt: string;
  variant: { id: string; sku: string; name: string; product: { id: string; name: string } };
}

export interface AlertVariant {
  id: string;
  sku: string;
  name: string;
  stock: number;
  lowStockThreshold: number | null;
  productId: string;
  productName: string;
}

export interface ImportRowError {
  row: number;
  column: string;
  code: string;
  message: string;
}

export interface ImportJob {
  id: string;
  status: 'PENDING' | 'CONFIRMED' | 'FAILED' | 'EXPIRED';
  filename: string;
  rowCount: number;
  validCount: number;
  invalidCount: number;
  skippedCount: number;
  expiresAt: string;
  confirmedAt: string | null;
  createdAt: string;
  payload?: { products: unknown[]; skippedExisting: string[] };
  errors?: ImportRowError[];
  result?: {
    createdProducts: number;
    createdVariants: number;
    movementsCreated: number;
    skippedExisting: string[];
  } | null;
}

export interface ImportPreview {
  job: ImportJob;
  rows: unknown[];
  skippedExisting: string[];
  errors: ImportRowError[];
  truncated: boolean;
}

// Auth
export const login = (email: string, password: string): Promise<{ user: CurrentUser }> =>
  apiPost('/auth/login', { email, password });

export const logout = (): Promise<{ ok: boolean }> => apiPost('/auth/logout', {});

export const me = (): Promise<{ user: CurrentUser }> => apiGet('/auth/me');

export const myTenants = (): Promise<{ tenants: TenantMembership[] }> => apiGet('/tenants/mine');

// Categorías
export const listCategories = (tenantId: string): Promise<{ categories: Category[] }> =>
  apiGet(`/tenants/${tenantId}/categories`);

export const createCategory = (
  tenantId: string,
  body: { name: string; slug: string; parentId?: string | null },
): Promise<{ category: Category }> => apiPost(`/tenants/${tenantId}/categories`, body);

export const updateCategory = (
  tenantId: string,
  categoryId: string,
  body: { name?: string; parentId?: string | null; position?: number; isActive?: boolean },
): Promise<{ category: Category }> =>
  apiPatch(`/tenants/${tenantId}/categories/${categoryId}`, body);

export const deleteCategory = (tenantId: string, categoryId: string): Promise<{ ok: boolean }> =>
  apiDelete(`/tenants/${tenantId}/categories/${categoryId}`);

// Productos
export interface ProductFilters {
  search?: string;
  status?: string;
  categoryId?: string;
  order?: string;
  page?: number;
  pageSize?: number;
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

export const listProducts = (
  tenantId: string,
  filters: ProductFilters,
): Promise<Paginated<Product>> =>
  apiGet(
    `/tenants/${tenantId}/products${toQuery({
      search: filters.search,
      status: filters.status,
      categoryId: filters.categoryId,
      order: filters.order,
      page: filters.page,
      pageSize: filters.pageSize,
    })}`,
  );

export const getProduct = (tenantId: string, productId: string): Promise<{ product: Product }> =>
  apiGet(`/tenants/${tenantId}/products/${productId}`);

export const createProduct = (tenantId: string, body: unknown): Promise<{ product: Product }> =>
  apiPost(`/tenants/${tenantId}/products`, body);

export const updateProduct = (
  tenantId: string,
  productId: string,
  body: unknown,
): Promise<{ product: Product }> => apiPatch(`/tenants/${tenantId}/products/${productId}`, body);

export const deleteProduct = (tenantId: string, productId: string): Promise<{ ok: boolean }> =>
  apiDelete(`/tenants/${tenantId}/products/${productId}`);

export const createVariant = (
  tenantId: string,
  productId: string,
  body: unknown,
): Promise<{ variant: Variant }> =>
  apiPost(`/tenants/${tenantId}/products/${productId}/variants`, body);

export const updateVariant = (
  tenantId: string,
  productId: string,
  variantId: string,
  body: unknown,
): Promise<{ variant: Variant }> =>
  apiPatch(`/tenants/${tenantId}/products/${productId}/variants/${variantId}`, body);

export const deleteVariant = (
  tenantId: string,
  productId: string,
  variantId: string,
): Promise<{ ok: boolean }> =>
  apiDelete(`/tenants/${tenantId}/products/${productId}/variants/${variantId}`);

export const uploadImage = (
  tenantId: string,
  productId: string,
  file: File,
  alt?: string,
): Promise<{ image: ProductImage }> => {
  const form = new FormData();
  form.append('image', file);
  if (alt) {
    form.append('alt', alt);
  }
  return apiUpload(`/tenants/${tenantId}/products/${productId}/images`, form);
};

export const deleteImage = (
  tenantId: string,
  productId: string,
  imageId: string,
): Promise<{ ok: boolean }> =>
  apiDelete(`/tenants/${tenantId}/products/${productId}/images/${imageId}`);

// Inventario
export const inboundStock = (
  tenantId: string,
  body: unknown,
): Promise<{ movement: Movement; replayed: boolean }> =>
  apiPost(`/tenants/${tenantId}/inventory/inbound`, body);

export const outboundStock = (
  tenantId: string,
  body: unknown,
): Promise<{ movement: Movement; replayed: boolean }> =>
  apiPost(`/tenants/${tenantId}/inventory/outbound`, body);

export const adjustStock = (
  tenantId: string,
  body: unknown,
): Promise<{ movement: Movement; replayed: boolean }> =>
  apiPost(`/tenants/${tenantId}/inventory/adjust`, body);

export const listMovements = (
  tenantId: string,
  filters: {
    type?: string;
    variantId?: string;
    productId?: string;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
  },
): Promise<Paginated<Movement>> =>
  apiGet(`/tenants/${tenantId}/inventory/movements${toQuery(filters)}`);

export const stockAlerts = (
  tenantId: string,
): Promise<{ outOfStock: AlertVariant[]; lowStock: AlertVariant[] }> =>
  apiGet(`/tenants/${tenantId}/inventory/alerts`);

// Importación
export const previewImport = (tenantId: string, file: File): Promise<ImportPreview> => {
  const form = new FormData();
  form.append('file', file);
  return apiUpload(`/tenants/${tenantId}/imports/preview`, form);
};

export const listImports = (tenantId: string): Promise<{ imports: ImportJob[] }> =>
  apiGet(`/tenants/${tenantId}/imports`);

export const getImport = (tenantId: string, importId: string): Promise<{ import: ImportJob }> =>
  apiGet(`/tenants/${tenantId}/imports/${importId}`);

export const confirmImport = (
  tenantId: string,
  importId: string,
): Promise<{ importId: string; result: NonNullable<ImportJob['result']> }> =>
  apiPost(`/tenants/${tenantId}/imports/${importId}/confirm`, {});
