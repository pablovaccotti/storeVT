# Bitácora de progreso

## 2026-10-14 — Fase 0 + Fase 1 (verificada)

### Fase actual

Fase 1 `verificada`. Próxima: Fase 2 (identidad y aislamiento multi-tenant).

### Archivos creados

- Docs: `docs/PROJECT_AUDIT.md`, `ARCHITECTURE.md`, `ROADMAP.md`,
  `DECISIONS.md` (D01–D12), `BACKLOG.md`, `AGENTS.md`, `README.md`.
- Raíz: `package.json`, `tsconfig.base.json`, `prisma.config.ts`,
  `docker-compose.yml`, `.env.example`, `.gitignore`, `.prettierrc`,
  `.github/workflows/ci.yml`.
- Prisma: `prisma/schema.prisma` (Tenant, User, Membership, Role,
  TenantStatus), `prisma/migrations/20261014220843_init_foundation/`,
  `migration_lock.toml`.
- API: `apps/api/src/{index,app.ts,config/env.ts,lib/{logger,errors,prisma}.ts,
  routes/health.ts}`, `tests/health.test.ts`, `vitest.config.ts`,
  `tsconfig{,.check}.json`.
- Paquetes: `packages/shared` (tipos, `paginate`, tests),
  `packages/validation` (Zod: paginación, health; tests).
- Placeholders: `apps/{storefront,admin,platform-admin}/README.md`.
- `scripts/db-smoke.mjs` (chequeo de tablas vía Prisma).
- `.env` local creado desde el ejemplo (no versionado).

### Funcionalidades terminadas

- Health `GET /api/v1/health` → `{status, version, uptimeSeconds, db}`.
- 404 JSON + middleware de errores sin detalles internos.
- Migración inicial aplicada (tablas `tenants`, `users`, `memberships`).

### Comandos ejecutados y resultados reales

- `npm install`: OK, 317 paquetes (aviso EBADENGINE de
  `@prisma/streams-local`, solo warning; CLI operativo).
- `docker compose up -d db`: Postgres 16 `healthy`.
- `npx prisma generate`: cliente v7.10.0 generado.
- `npx prisma migrate dev --name init_foundation`: aplicada;
  `migrate status` → "Database schema is up to date".
- `npm run typecheck`: sin errores (3 workspaces).
- `npm run test`: 10/10 en verde (api 3, shared 3, validation 4).
- `npx prettier --check .`: conforme.
- `npm run build`: OK (paquetes + api).
- Servidor compilado en vivo: respondió
  `{"status":"ok","version":"0.1.0","uptimeSeconds":2,"db":"up"}`.
- `node scripts/db-smoke.mjs`: tablas
  `_prisma_migrations, memberships, tenants, users`.

### Hallazgo corregido

Prisma 7 exige driver adapter (`PrismaClientInitializationError` sin él).
Instalados `@prisma/adapter-pg` + `pg` y cableado en `lib/prisma.ts` (D12).

### Pendientes / deuda

- `npm audit`: 7 vulnerabilidades heredadas (1 moderada, 4 altas, 2 críticas)
  en dependencias transitivas; evaluar en Fase 2 sin `audit fix --force`.
- ESLint semántico y OpenAPI: Fase 2 (D10, B1.7/B1.8).
- Proveedor de email, RLS, cobro SaaS, dominios: ver BACKLOG "Deuda".
- `.env` contiene solo valores locales de desarrollo.

### Próxima tarea concreta

Fase 2: hash de contraseñas + registro/login/logout con sesiones en cookie
segura y CSRF, `requireTenant`, y suite de aislamiento A-vs-B en rojo/verde.
