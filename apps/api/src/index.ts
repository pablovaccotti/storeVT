import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEnv } from './config/env.js';
import { assertProductionConfigReady } from './config/production.js';
import { getLogger } from './lib/logger.js';
import { createApp } from './app.js';
import { geoConfigSummary, readGeoConfig } from './modules/geo/config.js';

// El .env se resuelve desde la ubicación de este archivo (raíz del repo),
// no desde el directorio de trabajo: `npm run -w` ejecuta con cwd del
// workspace y el `dotenv/config` implícito no lo encontraba (ver PROGRESS).
// Vale igual en desarrollo (src/) y compilado (dist/): misma profundidad.
// dotenv no sobrescribe variables ya definidas en el entorno.
dotenv.config({
  path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env'),
});

const env = getEnv();
assertProductionConfigReady(env);
const app = createApp();

app.listen(env.PORT, () => {
  // Resumen sanitizado: informa si la cobertura por distancia está configurada
  // sin registrar claves, coordenadas ni direcciones (B9/M8).
  getLogger().info(
    {
      port: env.PORT,
      prefix: env.API_PREFIX,
      geo: geoConfigSummary(readGeoConfig()),
    },
    'API en marcha',
  );
});
