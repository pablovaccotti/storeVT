import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // Acceso directo (sin helper env()) para que `prisma generate`
    // funcione también sin DATABASE_URL (CI sin base). Ver D04.
    url: process.env['DATABASE_URL'] ?? '',
    // Solo para `migrate diff` (base vacía dedicada, nunca desarrollo).
    shadowDatabaseUrl: process.env['SHADOW_DATABASE_URL'] ?? '',
  },
});
