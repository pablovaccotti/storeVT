import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import multer from 'multer';
import { getEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { ALLOWED_IMAGE_MIMES } from '../../lib/storage.js';
import { requireAuth, requireCsrf, requireRole, requireTenant } from '../identity/auth.js';
import * as controller from './controller.js';
import * as inventory from './inventory-controller.js';
import * as products from './product-controller.js';

const manageProduct = [requireAuth, requireTenant, requireCsrf, requireRole('OWNER', 'ADMIN')];
const manageStock = [requireAuth, requireTenant, requireCsrf, requireRole('OWNER', 'ADMIN')];

function uploadSingle(req: Request, res: Response, next: NextFunction): void {
  upload.single('image')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      next(
        new AppError(400, 'IMAGE_TOO_LARGE', `La imagen supera los ${getEnv().UPLOAD_MAX_MB} MB`),
      );
      return;
    }
    next(err instanceof AppError ? err : new AppError(400, 'INVALID_IMAGE', 'Imagen inválida'));
  });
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
