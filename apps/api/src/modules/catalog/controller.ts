import type { Request, Response } from 'express';
import { categoryCreateSchema, categoryUpdateSchema } from '@tienda-saas/validation';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { parseBody, requestContext } from '../../lib/validation.js';
import { createIdentityRepository } from '../identity/repository.js';
import { createCatalogRepository } from './repository.js';
import { createCategory, deleteCategory, updateCategory } from './service.js';

function repos() {
  const db = requireDb();
  return { identity: createIdentityRepository(db), catalog: createCatalogRepository(db) };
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

export const listCategories = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const { catalog } = repos();
  const categories = await catalog.listCategories(tenant.tenantId);
  res.status(200).json({ data: { categories } });
});

export const createCategoryHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const input = parseBody(categoryCreateSchema, req.body);
  const { catalog, identity } = repos();
  const category = await createCategory(
    catalog,
    identity,
    tenant.tenantId,
    auth.userId,
    input,
    requestContext(req),
  );
  res.status(201).json({ data: { category } });
});

export const updateCategoryHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const categoryId = req.params['categoryId'];
  if (typeof categoryId !== 'string' || categoryId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador de la categoría');
  }
  const input = parseBody(categoryUpdateSchema, req.body);
  const { catalog, identity } = repos();
  const category = await updateCategory(
    catalog,
    identity,
    tenant.tenantId,
    auth.userId,
    categoryId,
    input,
    requestContext(req),
  );
  res.status(200).json({ data: { category } });
});

export const deleteCategoryHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const categoryId = req.params['categoryId'];
  if (typeof categoryId !== 'string' || categoryId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador de la categoría');
  }
  const { catalog, identity } = repos();
  await deleteCategory(
    catalog,
    identity,
    tenant.tenantId,
    auth.userId,
    categoryId,
    requestContext(req),
  );
  res.status(200).json({ data: { ok: true } });
});
