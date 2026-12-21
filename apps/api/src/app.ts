import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import morgan from 'morgan';
import { getEnv } from './config/env.js';
import { errorHandler, notFoundHandler } from './lib/errors.js';
import { abandonedRouter } from './modules/abandoned/routes.js';
import { adminOrdersRouter } from './modules/admin-orders/routes.js';
import { auditRouter } from './modules/audit/routes.js';
import { identityRouter } from './modules/identity/routes.js';
import { reportsRouter } from './modules/reports/routes.js';
import { paymentRouter } from './modules/payments/routes.js';
import { shippingRouter } from './modules/shipping/routes.js';
import { tenantsRouter } from './modules/tenants/routes.js';
import { catalogRouter } from './modules/catalog/routes.js';
import { storefrontRouter } from './modules/storefront/routes.js';
import { healthRouter } from './routes/health.js';

export function createApp(): express.Express {
  const env = getEnv();
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGIN }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(morgan('combined'));
  app.use(
    '/api/',
    rateLimit({
      windowMs: 60_000,
      limit: 300,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
    }),
  );

  app.use(env.API_PREFIX, healthRouter);
  app.use(env.API_PREFIX, identityRouter);
  app.use(env.API_PREFIX, tenantsRouter);
  app.use(env.API_PREFIX, abandonedRouter);
  app.use(env.API_PREFIX, adminOrdersRouter);
  app.use(env.API_PREFIX, reportsRouter);
  app.use(env.API_PREFIX, auditRouter);
  app.use(env.API_PREFIX, shippingRouter);
  app.use(env.API_PREFIX, paymentRouter);
  app.use(env.API_PREFIX, catalogRouter);
  app.use(env.API_PREFIX, storefrontRouter);

  // Archivos subidos en desarrollo (D25). En producción, servir desde el
  // proveedor de objetos o CDN con la misma forma `uploads/<tenant>/<file>`.
  app.use('/uploads', express.static(env.UPLOAD_DIR, { maxAge: '7d', immutable: false }));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
