import type { CartValidateInput, PublicProductQuery } from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import type { StorefrontRepository } from './repository.js';
import { createStorefrontRepository } from './repository.js';

type PublicProductRow = Awaited<ReturnType<StorefrontRepository['listPublicProducts']>>[number];

export interface StorefrontDeps {
  storefront: StorefrontRepository;
}

export function storefrontDeps(): StorefrontDeps {
  const db = requireDb();
  return { storefront: createStorefrontRepository(db) };
}

export interface ResolvedStore {
  id: string;
  name: string;
  slug: string;
  currency: string;
  timezone: string;
  themePreset: string;
  tenantId: string;
  tenantName: string;
}

// DTO público: sin tenantId ni datos administrativos; importes con 2 decimales.
function toPublicProduct(product: PublicProductRow) {
  const priceOf = (amount: { toFixed(digits: number): string }): string => amount.toFixed(2);
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    description: product.description,
    brand: product.brand,
    currency: product.currency,
    minPrice: priceOf(product.minPrice),
    images: product.images.map((image) => ({
      id: image.id,
      path: image.path,
      alt: image.alt,
      position: image.position,
    })),
    variants: product.variants.map((variant) => ({
      id: variant.id,
      name: variant.name,
      price: priceOf(variant.price),
      compareAtPrice: variant.compareAtPrice ? priceOf(variant.compareAtPrice) : null,
      stock: variant.stock,
      available: variant.stock > 0,
      attributes: (variant.attributes ?? null) as Record<string, string> | null,
      position: variant.position,
    })),
    categories: product.categories.map((link) => link.category),
  };
}

// El tenant se resuelve en servidor desde el slug de la tienda (D29).
// Tienda inactiva/inexistente o tenant suspendido → 404 sin filtrar datos.
export async function resolveStore(deps: StorefrontDeps, storeSlug: string) {
  const slug = storeSlug.trim().toLowerCase();
  const store = await deps.storefront.findStoreBySlug(slug);
  if (!store || store.status !== 'ACTIVE' || store.tenant.status !== 'ACTIVE') {
    throw new AppError(404, 'STORE_NOT_FOUND', 'Tienda no encontrada');
  }
  const resolved: ResolvedStore = {
    id: store.id,
    name: store.name,
    slug: store.slug,
    currency: store.currency,
    timezone: store.timezone,
    themePreset: store.themePreset,
    tenantId: store.tenantId,
    tenantName: store.tenant.name,
  };
  return resolved;
}

export async function getStorefront(deps: StorefrontDeps, storeSlug: string) {
  const store = await resolveStore(deps, storeSlug);
  return {
    store: {
      name: store.name,
      slug: store.slug,
      currency: store.currency,
      timezone: store.timezone,
      themePreset: store.themePreset,
    },
  };
}

export async function listStorefrontCategories(deps: StorefrontDeps, store: ResolvedStore) {
  const categories = await deps.storefront.listPublicCategories(store.tenantId);
  return { categories };
}

export async function listStorefrontProducts(
  deps: StorefrontDeps,
  store: ResolvedStore,
  query: PublicProductQuery,
) {
  let categoryId: string | undefined;
  if (query.category) {
    const category = await deps.storefront.findPublicCategory(store.tenantId, query.category);
    if (!category) {
      throw new AppError(400, 'INVALID_CATEGORY', 'Categoría inexistente');
    }
    categoryId = category.id;
  }
  const take = Math.min(query.pageSize, 100);
  const skip = (query.page - 1) * take;
  const base = { tenantId: store.tenantId, search: query.search, categoryId };
  const [total, items] = await Promise.all([
    deps.storefront.countPublicProducts(base),
    deps.storefront.listPublicProducts({ ...base, order: query.order, skip, take }),
  ]);
  return { items: items.map(toPublicProduct), total, page: query.page, pageSize: take };
}

export async function getStorefrontProduct(
  deps: StorefrontDeps,
  store: ResolvedStore,
  productSlug: string,
) {
  const product = await deps.storefront.findPublicProduct(
    store.tenantId,
    productSlug.trim().toLowerCase(),
  );
  if (!product) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  return { product: toPublicProduct(product) };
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

function cartImageOf(variant: {
  product: { images: Array<{ path: string; alt: string | null }> };
}): { path: string; alt: string | null } | null {
  const first = variant.product.images[0];
  return first ? { path: first.path, alt: first.alt } : null;
}

function toCents(amount: string): number {
  return Math.round(Number(amount) * 100);
}

function fromCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

// Revalidación server-side del carrito: precios y stock vigentes, sin crear
// pedidos ni persistir nada (D29). Solo los ítems ok suman al subtotal.
export async function validateCart(
  deps: StorefrontDeps,
  store: ResolvedStore,
  input: CartValidateInput,
) {
  const variantIds = [...new Set(input.items.map((item) => item.variantId))];
  const found = await deps.storefront.findVariantsForValidation(store.tenantId, variantIds);
  const byId = new Map(found.map((variant) => [variant.id, variant]));
  let subtotalCents = 0;
  let okCount = 0;
  const items: ValidatedCartItem[] = input.items.map((item) => {
    const variant = byId.get(item.variantId);
    if (!variant) {
      return {
        variantId: item.variantId,
        quantity: item.quantity,
        ok: false,
        reason: 'NOT_FOUND' as const,
        name: null,
        productSlug: null,
        variantName: null,
        sku: null,
        image: null,
        price: null,
        compareAtPrice: null,
        stock: null,
      };
    }
    const name = `${variant.product.name} · ${variant.name}`;
    // Importes con 2 decimales como el resto del contrato público (D29).
    const price = variant.price.toFixed(2);
    const compareAtPrice = variant.compareAtPrice ? variant.compareAtPrice.toFixed(2) : null;
    const image = cartImageOf(variant);
    if (variant.product.status !== 'PUBLISHED' || !variant.isActive) {
      return {
        variantId: item.variantId,
        quantity: item.quantity,
        ok: false,
        reason: 'UNAVAILABLE' as const,
        name,
        productSlug: variant.product.slug,
        variantName: variant.name,
        sku: variant.sku,
        image,
        price,
        compareAtPrice,
        stock: variant.stock,
      };
    }
    if (variant.stock <= 0) {
      return {
        variantId: item.variantId,
        quantity: item.quantity,
        ok: false,
        reason: 'OUT_OF_STOCK' as const,
        name,
        productSlug: variant.product.slug,
        variantName: variant.name,
        sku: variant.sku,
        image,
        price,
        compareAtPrice,
        stock: variant.stock,
      };
    }
    if (item.quantity > variant.stock) {
      return {
        variantId: item.variantId,
        quantity: item.quantity,
        ok: false,
        reason: 'INSUFFICIENT_STOCK' as const,
        name,
        productSlug: variant.product.slug,
        variantName: variant.name,
        sku: variant.sku,
        image,
        price,
        compareAtPrice,
        stock: variant.stock,
      };
    }
    okCount += 1;
    subtotalCents += toCents(price) * item.quantity;
    return {
      variantId: item.variantId,
      quantity: item.quantity,
      ok: true,
      reason: null,
      name,
      productSlug: variant.product.slug,
      variantName: variant.name,
      sku: variant.sku,
      image,
      price,
      compareAtPrice,
      stock: variant.stock,
    };
  });
  return {
    items,
    subtotal: fromCents(subtotalCents),
    currency: store.currency,
    okCount,
    totalCount: items.length,
  };
}
