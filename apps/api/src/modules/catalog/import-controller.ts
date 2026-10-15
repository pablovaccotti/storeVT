import type { Request, Response } from 'express';
import { AppError, asyncHandler } from '../../lib/errors.js';
import { requestContext } from '../../lib/validation.js';
import {
  confirmImport,
  getImport,
  importDeps,
  listImports,
  previewImport,
} from './import-service.js';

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

function requireImportId(req: Request): string {
  const importId = req.params['importId'];
  if (typeof importId !== 'string' || importId.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el identificador de la importación');
  }
  return importId;
}

export const previewImportHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const file = req.file;
  if (!file) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Falta el archivo CSV (campo file)');
  }
  if (!file.originalname.toLowerCase().endsWith('.csv')) {
    throw new AppError(400, 'INVALID_FILE_TYPE', 'El archivo debe tener extensión .csv');
  }
  const preview = await previewImport(
    importDeps(),
    tenant.tenantId,
    auth.userId,
    file.originalname,
    file.buffer,
    requestContext(req),
  );
  res.status(201).json({ data: preview });
});

export const listImportsHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const result = await listImports(importDeps(), tenant.tenantId);
  res.status(200).json({ data: result });
});

export const getImportHandler = asyncHandler(async (req: Request, res: Response) => {
  const tenant = requireTenantContext(req);
  const result = await getImport(importDeps(), tenant.tenantId, requireImportId(req));
  res.status(200).json({ data: result });
});

export const confirmImportHandler = asyncHandler(async (req: Request, res: Response) => {
  const auth = requireAuthContext(req);
  const tenant = requireTenantContext(req);
  const result = await confirmImport(
    importDeps(),
    tenant.tenantId,
    auth.userId,
    requireImportId(req),
    requestContext(req),
  );
  res.status(200).json({ data: result });
});
