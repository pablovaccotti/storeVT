import { unlink } from 'node:fs/promises';
import path from 'node:path';
import type { Request, Response } from 'express';
import {
  productCreateSchema,
  productImageMetaSchema,
  productQuerySchema,
  productUpdateSchema,
  variantCreateSchema,
  variantUpdateSchema,
} from '@tienda-saas/validation';
import { getEnv } from '../../config/env.js';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { getLogger } from '../../lib/logger.js';
import { requireDb } from '../../lib/prisma.js';
import { safeAudit } from '../../lib/audit.js';
import { ALLOWED_IMAGE_MIMES, createLocalStorageProvider } from '../../lib/storage.js';
import { parseBody, parseQuery, requestContext } from '../../lib/validation.js';
import { createIdentityRepository } from '../identity/repository.js';
import { createCatalogRepository, createProductRepository } from './repository.js';
import {
  createProduct,
  createVariant,
  deleteProduct,
  deleteVariant,
  listProducts,
  updateProduct,
  updateVariant,
} from './product-service.js';

export { ALLOWED_IMAGE_MIMES };

function repos() {
  const db = requireDb();
  return {
    db,
    identity: createIdentityRepository(db),
    catalog: createCatalogRepository(db),
    products: createProductRepository(db),
  };
}

function requireAuthContext(req: Request) {
  const auth = req.auth;
  if (!auth) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  return auth;
}

function requireTenantContext(req: Request) {
  const tenant = req.tenant;
  if (!tenant) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida');
  }
  return tenant;
}

function requireProductId(req: Request): string {
  const productId = req.params['productId'];
  if (typeof productId !== 'string' || productId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador del producto');
  }
  return productId;
}

export const listProductsHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const query = parseQuery(productQuerySchema, req.query);
  const { products } = repos();
  const result = await listProducts(products, tenant.tenantId, query);
  res.status(200).json({ data: result });
});

export const getProductHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const productId = requireProductId(req);
  const { products } = repos();
  const product = await products.findProduct(tenant.tenantId, productId);
  if (!product) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  res.status(200).json({ data: { product } });
});

export const createProductHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const input = parseBody(productCreateSchema, req.body);
  const { catalog, identity, products } = repos();
  const product = await createProduct(
    catalog,
    products,
    identity,
    tenant.tenantId,
    auth.userId,
    input,
    requestContext(req),
  );
  res.status(201).json({ data: { product } });
});

export const updateProductHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const productId = requireProductId(req);
  const input = parseBody(productUpdateSchema, req.body);
  const { catalog, identity, products } = repos();
  const product = await updateProduct(
    catalog,
    products,
    identity,
    tenant.tenantId,
    auth.userId,
    productId,
    input,
    requestContext(req),
  );
  res.status(200).json({ data: { product } });
});

export const deleteProductHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const productId = requireProductId(req);
  const { identity, products } = repos();
  await deleteProduct(
    products,
    identity,
    tenant.tenantId,
    auth.userId,
    productId,
    requestContext(req),
  );
  res.status(200).json({ data: { ok: true } });
});

export const createVariantHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const productId = requireProductId(req);
  const input = parseBody(variantCreateSchema, req.body);
  const { identity, products } = repos();
  const variant = await createVariant(
    products,
    identity,
    tenant.tenantId,
    auth.userId,
    productId,
    input,
    requestContext(req),
  );
  res.status(201).json({ data: { variant } });
});

export const updateVariantHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const productId = requireProductId(req);
  const variantId = req.params['variantId'];
  if (typeof variantId !== 'string' || variantId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador de la variante');
  }
  const input = parseBody(variantUpdateSchema, req.body);
  const { identity, products } = repos();
  const variant = await updateVariant(
    products,
    identity,
    tenant.tenantId,
    auth.userId,
    productId,
    variantId,
    input,
    requestContext(req),
  );
  res.status(200).json({ data: { variant } });
});

export const deleteVariantHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const productId = requireProductId(req);
  const variantId = req.params['variantId'];
  if (typeof variantId !== 'string' || variantId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador de la variante');
  }
  const { identity, products } = repos();
  await deleteVariant(
    products,
    identity,
    tenant.tenantId,
    auth.userId,
    productId,
    variantId,
    requestContext(req),
  );
  res.status(200).json({ data: { ok: true } });
});

const MAX_IMAGES_PER_PRODUCT = 10;

export const uploadImageHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const productId = requireProductId(req);
  const file = req.file;
  if (!file) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el archivo de imagen (campo image)');
  }
  const meta = productImageMetaSchema.safeParse(req.body ?? {});
  if (!meta.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Metadatos de imagen inválidos');
  }
  const { identity, products } = repos();
  const product = await products.findProduct(tenant.tenantId, productId);
  if (!product) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  const existing = await products.countImages(productId);
  if (existing >= MAX_IMAGES_PER_PRODUCT) {
    throw new AppError(409, 'IMAGE_LIMIT', 'El producto ya tiene el máximo de imágenes');
  }
  const env = getEnv();
  const storage = createLocalStorageProvider(env.UPLOAD_DIR);
  const stored = await storage.save(tenant.tenantId, file.originalname, file.mimetype, file.buffer);
  const image = await products.createImage({
    productId,
    path: stored.path,
    alt: meta.data.alt ?? null,
    position: existing,
  });
  await safeAudit(identity, {
    action: 'product.image_added',
    actorUserId: auth.userId,
    tenantId: tenant.tenantId,
    entity: 'ProductImage',
    entityId: image.id,
    ipAddress: requestContext(req).ip,
  });
  res.status(201).json({ data: { image } });
});

export const deleteImageHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const productId = requireProductId(req);
  const imageId = req.params['imageId'];
  if (typeof imageId !== 'string' || imageId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador de la imagen');
  }
  const { identity, products } = repos();
  const product = await products.findProduct(tenant.tenantId, productId);
  if (!product) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  const image = await products.findImage(productId, imageId);
  if (!image) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  await products.deleteImage(imageId);
  await removeStoredFile(image.path, tenant.tenantId);
  await safeAudit(identity, {
    action: 'product.image_removed',
    actorUserId: auth.userId,
    tenantId: tenant.tenantId,
    entity: 'ProductImage',
    entityId: imageId,
    ipAddress: requestContext(req).ip,
  });
  res.status(200).json({ data: { ok: true } });
});

// Elimina el archivo físico con ruta reconstruida de forma segura
// (basename neutraliza cualquier traversal; el tenant debe coincidir).
async function removeStoredFile(storedPath: string, tenantId: string): Promise<void> {
  const parts = storedPath.split('/');
  if (parts.length !== 3 || parts[0] !== 'uploads' || parts[1] !== tenantId) {
    getLogger().warn({ storedPath }, 'Ruta de imagen inesperada, no se elimina el archivo');
    return;
  }
  const fileName = path.basename(parts[2] ?? '');
  if (!fileName) {
    return;
  }
  try {
    await unlink(path.join(getEnv().UPLOAD_DIR, tenantId, fileName));
  } catch (err) {
    getLogger().warn({ err, storedPath }, 'No se pudo eliminar el archivo de imagen');
  }
}
