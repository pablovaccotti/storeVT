import { Prisma } from '@prisma/client';
import type {
  CategoryCreateInput,
  CategoryUpdateInput,
  ProductCreateInput,
  ProductQuery,
  ProductUpdateInput,
  VariantCreateInput,
  VariantUpdateInput,
} from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import { safeAudit } from '../../lib/audit.js';
import type { RequestContext } from '../../lib/validation.js';
import type { IdentityRepository } from '../identity/repository.js';
import type { CatalogRepository, ProductRepository } from './repository.js';

function isUniqueConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

// Con el driver adapter de pg, P2002 no trae `target` sino el nombre del
// constraint en `meta.driverAdapterError.cause.constraint.index`.
function uniqueTarget(err: unknown): string[] {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') {
    return [];
  }
  const meta = (err.meta ?? {}) as {
    target?: unknown;
    driverAdapterError?: { cause?: { constraint?: { index?: unknown } } };
  };
  if (Array.isArray(meta.target) && meta.target.every((t) => typeof t === 'string')) {
    return meta.target;
  }
  const index = meta.driverAdapterError?.cause?.constraint?.index;
  return typeof index === 'string' ? index.split('_') : [];
}

async function requireCategoriesInTenant(
  catalog: CatalogRepository,
  tenantId: string,
  categoryIds: string[],
): Promise<void> {
  if (categoryIds.length === 0) {
    return;
  }
  const found = await catalog.findCategoriesInTenant(tenantId, [...new Set(categoryIds)]);
  if (found.length !== new Set(categoryIds).size) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
}

async function requireProduct(products: ProductRepository, tenantId: string, productId: string) {
  const product = await products.findProduct(tenantId, productId);
  if (!product) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  return product;
}

export async function createProduct(
  catalog: CatalogRepository,
  products: ProductRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  input: ProductCreateInput,
  ctx: RequestContext,
) {
  await requireCategoriesInTenant(catalog, tenantId, input.categoryIds);
  try {
    const product = await products.createProduct({ tenantId, actorUserId, ...input });
    await safeAudit(identity, {
      action: 'product.created',
      actorUserId,
      tenantId,
      entity: 'Product',
      entityId: product.id,
      ipAddress: ctx.ip,
    });
    return product;
  } catch (err) {
    if (isUniqueConflict(err)) {
      if (uniqueTarget(err).includes('sku')) {
        throw new AppError(409, 'VARIANT_SKU_TAKEN', 'El SKU ya existe en el comercio');
      }
      throw new AppError(409, 'PRODUCT_SLUG_TAKEN', 'El identificador del producto ya existe');
    }
    throw err;
  }
}

export async function listProducts(
  products: ProductRepository,
  tenantId: string,
  query: ProductQuery,
) {
  const take = Math.min(query.pageSize, 100);
  const skip = (query.page - 1) * take;
  const [total, items] = await Promise.all([
    products.countProducts({
      tenantId,
      search: query.search,
      status: query.status,
      categoryId: query.categoryId,
    }),
    products.listProducts({
      tenantId,
      search: query.search,
      status: query.status,
      categoryId: query.categoryId,
      order: query.order,
      skip,
      take,
    }),
  ]);
  return { items, total, page: query.page, pageSize: take };
}

export async function updateProduct(
  catalog: CatalogRepository,
  products: ProductRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  productId: string,
  input: ProductUpdateInput,
  ctx: RequestContext,
) {
  await requireProduct(products, tenantId, productId);
  if (input.categoryIds !== undefined) {
    await requireCategoriesInTenant(catalog, tenantId, input.categoryIds);
  }
  try {
    if (input.categoryIds !== undefined) {
      await products.setProductCategories(productId, [...new Set(input.categoryIds)]);
    }
    const product = await products.updateProduct(productId, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.brand !== undefined ? { brand: input.brand } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.weightGrams !== undefined ? { weightGrams: input.weightGrams } : {}),
      ...(input.heightMm !== undefined ? { heightMm: input.heightMm } : {}),
      ...(input.widthMm !== undefined ? { widthMm: input.widthMm } : {}),
      ...(input.depthMm !== undefined ? { depthMm: input.depthMm } : {}),
      ...(input.specialHandling !== undefined ? { specialHandling: input.specialHandling } : {}),
    });
    await safeAudit(identity, {
      action: 'product.updated',
      actorUserId,
      tenantId,
      entity: 'Product',
      entityId: product.id,
      ipAddress: ctx.ip,
    });
    const full = await products.findProduct(tenantId, productId);
    if (!full) {
      throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    }
    return full;
  } catch (err) {
    if (isUniqueConflict(err)) {
      // Solo puede colisionar el slug si se permitiera editarlo (no se permite).
      throw new AppError(409, 'PRODUCT_SLUG_TAKEN', 'El identificador del producto ya existe');
    }
    throw err;
  }
}

export async function deleteProduct(
  products: ProductRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  productId: string,
  ctx: RequestContext,
) {
  await requireProduct(products, tenantId, productId);
  await products.deleteProduct(productId);
  await safeAudit(identity, {
    action: 'product.deleted',
    actorUserId,
    tenantId,
    entity: 'Product',
    entityId: productId,
    ipAddress: ctx.ip,
  });
}

export async function createVariant(
  products: ProductRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  productId: string,
  input: VariantCreateInput,
  ctx: RequestContext,
) {
  await requireProduct(products, tenantId, productId);
  try {
    const variant = await products.createVariant(productId, { tenantId, actorUserId, ...input });
    await safeAudit(identity, {
      action: 'variant.created',
      actorUserId,
      tenantId,
      entity: 'ProductVariant',
      entityId: variant.id,
      ipAddress: ctx.ip,
    });
    return variant;
  } catch (err) {
    if (isUniqueConflict(err)) {
      throw new AppError(409, 'VARIANT_SKU_TAKEN', 'El SKU ya existe en el comercio');
    }
    throw err;
  }
}

export async function updateVariant(
  products: ProductRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  productId: string,
  variantId: string,
  input: VariantUpdateInput,
  ctx: RequestContext,
) {
  await requireProduct(products, tenantId, productId);
  const existing = await products.findVariant(tenantId, productId, variantId);
  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  // El precio de comparación siempre debe superar al vigente o al nuevo.
  const effectivePrice = input.price ?? existing.price.toString();
  const effectiveCompare =
    input.compareAtPrice === undefined
      ? (existing.compareAtPrice?.toString() ?? null)
      : input.compareAtPrice;
  if (effectiveCompare !== null && Number(effectiveCompare) <= Number(effectivePrice)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'El precio de comparación debe ser mayor al precio',
    );
  }
  const variant = await products.updateVariant(variantId, productId, {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.price !== undefined ? { price: input.price } : {}),
    ...(input.compareAtPrice !== undefined ? { compareAtPrice: input.compareAtPrice } : {}),
    ...(input.lowStockThreshold !== undefined
      ? { lowStockThreshold: input.lowStockThreshold }
      : {}),
    ...(input.attributes !== undefined ? { attributes: input.attributes } : {}),
    ...(input.position !== undefined ? { position: input.position } : {}),
    ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
  });
  await safeAudit(identity, {
    action: 'variant.updated',
    actorUserId,
    tenantId,
    entity: 'ProductVariant',
    entityId: variant.id,
    ipAddress: ctx.ip,
  });
  return variant;
}

export async function deleteVariant(
  products: ProductRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  productId: string,
  variantId: string,
  ctx: RequestContext,
) {
  await requireProduct(products, tenantId, productId);
  const existing = await products.findVariant(tenantId, productId, variantId);
  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  if (existing.stock > 0) {
    throw new AppError(409, 'VARIANT_HAS_STOCK', 'La variante tiene stock, no se puede eliminar');
  }
  await products.deleteVariant(variantId, productId);
  await safeAudit(identity, {
    action: 'variant.deleted',
    actorUserId,
    tenantId,
    entity: 'ProductVariant',
    entityId: variantId,
    ipAddress: ctx.ip,
  });
}
