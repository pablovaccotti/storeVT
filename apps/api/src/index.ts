import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEnv } from './config/env.js';
import { getLogger } from './lib/logger.js';
import { createApp } from './app.js';

// El .env se resuelve desde la ubicación de este archivo (raíz del repo),
// no desde el directorio de trabajo: `npm run -w` ejecuta con cwd del
// workspace y el `dotenv/config` implícito no lo encontraba (ver PROGRESS).
// Vale igual en desarrollo (src/) y compilado (dist/): misma profundidad.
// dotenv no sobrescribe variables ya definidas en el entorno.
dotenv.config({
  path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env'),
});

const env = getEnv();
const app = createApp();

app.listen(env.PORT, () => {
  getLogger().info({ port: env.PORT, prefix: env.API_PREFIX }, 'API en marcha');
});
