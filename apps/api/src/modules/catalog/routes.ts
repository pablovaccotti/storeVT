import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import multer from 'multer';
import { getEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { ALLOWED_IMAGE_MIMES } from '../../lib/storage.js';
import { requireAuth, requireCsrf, requireRole, requireTenant } from '../identity/auth.js';
import * as controller from './controller.js';
import * as imports from './import-controller.js';
import * as inventory from './inventory-controller.js';
import * as products from './product-controller.js';

const manageProduct = [requireAuth, requireTenant, requireCsrf, requireRole('OWNER', 'ADMIN')];
const manageStock = [requireAuth, requireTenant, requireCsrf, requireRole('OWNER', 'ADMIN')];
const manageImport = [requireAuth, requireTenant, requireCsrf, requireRole('OWNER', 'ADMIN')];

function mapUploadError(err: unknown, tooLarge: AppError, invalid: AppError): AppError {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return tooLarge;
  }
  return err instanceof AppError ? err : invalid;
}

function singleFile(upload: multer.Multer, field: string, tooLarge: AppError, invalid: AppError) {
  return (req: Request, res: Response, next: NextFunction): void => {
    upload.single(field)(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      next(mapUploadError(err, tooLarge, invalid));
    });
  };
}

function uploadSingle(req: Request, res: Response, next: NextFunction): void {
  singleFile(
    upload,
    'image',
    new AppError(400, 'IMAGE_TOO_LARGE', `La imagen supera los ${getEnv().UPLOAD_MAX_MB} MB`),
    new AppError(400, 'INVALID_IMAGE', 'Imagen inválida'),
  )(req, res, next);
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: getEnv().UPLOAD_MAX_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIMES.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new AppError(400, 'INVALID_IMAGE', 'Tipo de imagen no permitido'));
    }
  },
});

// CSV en memoria (sin temporales en disco): el límite real lo valida el
// servicio contra IMPORT_MAX_MB, aquí solo un tope operativo.
const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: getEnv().IMPORT_MAX_MB * 1024 * 1024 + 1024, files: 1 },
});

function uploadCsv(req: Request, res: Response, next: NextFunction): void {
  singleFile(
    csvUpload,
    'file',
    new AppError(
      400,
      'FILE_TOO_LARGE',
      `El archivo supera los ${getEnv().IMPORT_MAX_MB} MB permitidos`,
    ),
    new AppError(400, 'INVALID_FILE', 'Archivo inválido'),
  )(req, res, next);
}

export const catalogRouter = Router();

catalogRouter.get(
  '/tenants/:tenantId/categories',
  requireAuth,
  requireTenant,
  controller.listCategories,
);
catalogRouter.post(
  '/tenants/:tenantId/categories',
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER', 'ADMIN'),
  controller.createCategoryHandler,
);
catalogRouter.patch(
  '/tenants/:tenantId/categories/:categoryId',
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER', 'ADMIN'),
  controller.updateCategoryHandler,
);
catalogRouter.delete(
  '/tenants/:tenantId/categories/:categoryId',
  requireAuth,
  requireTenant,
  requireCsrf,
  requireRole('OWNER', 'ADMIN'),
  controller.deleteCategoryHandler,
);

catalogRouter.get(
  '/tenants/:tenantId/products',
  requireAuth,
  requireTenant,
  products.listProductsHandler,
);
catalogRouter.post('/tenants/:tenantId/products', ...manageProduct, products.createProductHandler);
catalogRouter.get(
  '/tenants/:tenantId/products/:productId',
  requireAuth,
  requireTenant,
  products.getProductHandler,
);
catalogRouter.patch(
  '/tenants/:tenantId/products/:productId',
  ...manageProduct,
  products.updateProductHandler,
);
catalogRouter.delete(
  '/tenants/:tenantId/products/:productId',
  ...manageProduct,
  products.deleteProductHandler,
);

catalogRouter.post(
  '/tenants/:tenantId/products/:productId/variants',
  ...manageProduct,
  products.createVariantHandler,
);
catalogRouter.patch(
  '/tenants/:tenantId/products/:productId/variants/:variantId',
  ...manageProduct,
  products.updateVariantHandler,
);
catalogRouter.delete(
  '/tenants/:tenantId/products/:productId/variants/:variantId',
  ...manageProduct,
  products.deleteVariantHandler,
);

catalogRouter.post(
  '/tenants/:tenantId/products/:productId/images',
  ...manageProduct,
  uploadSingle,
  products.uploadImageHandler,
);
catalogRouter.delete(
  '/tenants/:tenantId/products/:productId/images/:imageId',
  ...manageProduct,
  products.deleteImageHandler,
);

catalogRouter.post(
  '/tenants/:tenantId/inventory/inbound',
  ...manageStock,
  inventory.inboundHandler,
);
catalogRouter.post(
  '/tenants/:tenantId/inventory/outbound',
  ...manageStock,
  inventory.outboundHandler,
);
catalogRouter.post('/tenants/:tenantId/inventory/adjust', ...manageStock, inventory.adjustHandler);
catalogRouter.get(
  '/tenants/:tenantId/inventory/movements',
  requireAuth,
  requireTenant,
  inventory.listMovementsHandler,
);
catalogRouter.get(
  '/tenants/:tenantId/inventory/alerts',
  requireAuth,
  requireTenant,
  inventory.alertsHandler,
);

catalogRouter.post(
  '/tenants/:tenantId/imports/preview',
  ...manageImport,
  uploadCsv,
  imports.previewImportHandler,
);
catalogRouter.get(
  '/tenants/:tenantId/imports',
  requireAuth,
  requireTenant,
  imports.listImportsHandler,
);
catalogRouter.get(
  '/tenants/:tenantId/imports/:importId',
  requireAuth,
  requireTenant,
  imports.getImportHandler,
);
catalogRouter.post(
  '/tenants/:tenantId/imports/:importId/confirm',
  ...manageImport,
  imports.confirmImportHandler,
);
