import { Router } from 'express';
import * as controller from './controller.js';

// Rutas públicas de la tienda: sin autenticación. El tenant se resuelve en
// servidor desde el slug (D29); el rate-limit global de /api/ aplica.
export const storefrontRouter = Router();

storefrontRouter.get('/public/stores/:storeSlug', controller.getStoreHandler);
storefrontRouter.get('/public/stores/:storeSlug/categories', controller.listCategoriesHandler);
storefrontRouter.get('/public/stores/:storeSlug/products', controller.listProductsHandler);
storefrontRouter.get(
  '/public/stores/:storeSlug/products/:productSlug',
  controller.getProductHandler,
);
storefrontRouter.post('/public/stores/:storeSlug/cart/validate', controller.validateCartHandler);
