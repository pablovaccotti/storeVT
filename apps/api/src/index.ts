import 'dotenv/config';
import { getEnv } from './config/env.js';
import { getLogger } from './lib/logger.js';
import { createApp } from './app.js';

const env = getEnv();
const app = createApp();

app.listen(env.PORT, () => {
  getLogger().info({ port: env.PORT, prefix: env.API_PREFIX }, 'API en marcha');
});
