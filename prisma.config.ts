import 'dotenv/config';
import { defineConfig } from 'prisma/config';

const shadowDatabaseUrl = process.env['SHADOW_DATABASE_URL']?.trim();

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
    // Prisma 7 rechaza la clave si vale cadena vacía (P1013): omitirla
    // cuando no está configurada permite validar/generar sin shadow DB.
    ...(shadowDatabaseUrl ? { shadowDatabaseUrl } : {}),
  },
});
