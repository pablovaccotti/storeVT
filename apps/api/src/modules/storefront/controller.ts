import type { Request, Response } from 'express';
import { cartValidateSchema, publicProductQuerySchema } from '@tienda-saas/validation';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import { georefCatalog } from '../shipping/georef-catalog.js';
import {
  getStorefront,
  getStorefrontProduct,
  listStorefrontCategories,
  listStorefrontProducts,
  resolveStore,
  storefrontDeps,
  validateCart,
  type ResolvedStore,
} from './service.js';

function requireStoreSlug(req: Request): string {
  const slug = req.params['storeSlug'];
  if (typeof slug !== 'string' || slug.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador de la tienda');
  }
  return slug;
}

export async function loadStore(req: Request): Promise<ResolvedStore> {
  return resolveStore(storefrontDeps(), requireStoreSlug(req));
}

export const getStoreHandler = asyncHandler(async (req: Request, res: Response) => {
  const result = await getStorefront(storefrontDeps(), requireStoreSlug(req));
  res.status(200).json({ data: result });
});

// Catálogo geográfico oficial Georef (B7.4) para los selectores progresivos del
// checkout. Es estático y sólo requiere que la tienda pública exista/esté activa.
export const getShippingGeographyHandler = asyncHandler(async (req: Request, res: Response) => {
  await loadStore(req);
  res.status(200).json({ data: georefCatalog() });
});

export const listCategoriesHandler = asyncHandler(async (req: Request, res: Response) => {
  const deps = storefrontDeps();
  const store = await loadStore(req);
  const result = await listStorefrontCategories(deps, store);
  res.status(200).json({ data: result });
});

export const listProductsHandler = asyncHandler(async (req: Request, res: Response) => {
  const deps = storefrontDeps();
  const store = await loadStore(req);
  const query = parseQuery(publicProductQuerySchema, req.query);
  const result = await listStorefrontProducts(deps, store, query);
  res.status(200).json({ data: result });
});

export const getProductHandler = asyncHandler(async (req: Request, res: Response) => {
  const deps = storefrontDeps();
  const store = await loadStore(req);
  const slug = req.params['productSlug'];
  if (typeof slug !== 'string' || slug.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador del producto');
  }
  const result = await getStorefrontProduct(deps, store, slug);
  res.status(200).json({ data: result });
});

export const validateCartHandler = asyncHandler(async (req: Request, res: Response) => {
  const deps = storefrontDeps();
  const store = await loadStore(req);
  const input = parseBody(cartValidateSchema, req.body);
  const result = await validateCart(deps, store, input);
  res.status(200).json({ data: result });
});
