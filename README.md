# Multiservicio — Tienda online + Servicios profesionales

Sistema digital del negocio propio (marca única, Argentina). Prioridad del
lanzamiento: **tienda online** de pequeños electrodomésticos y productos
eléctricos (catálogo, carrito, checkout, Mercado Pago, envíos). Después:
sección de **servicios profesionales** (web, sistemas, automatización, IA,
datos). Arquitectura modular con aislamiento por tenant, sin funciones SaaS
prematuras. Ver `docs/ROADMAP.md` y decisión D18.

> Estado: **Fase 4 en curso** (catálogo público y carrito verificados).
> Ver `docs/PROGRESS.md`.

## Requisitos

- Node.js 20 LTS + npm 10.
- Docker + Docker Compose (para PostgreSQL local).
- Git.

## Instalación

```powershell
git clone <repo> .
cp .env.example .env        # en Windows: Copy-Item .env.example .env
npm install
docker compose up -d db
npx prisma generate
npx prisma migrate dev
```

## Uso local

```powershell
npm run dev -w apps/api     # API en http://localhost:3001
npm run dev:admin            # Panel en http://localhost:5174 (proxy /api)
npm run dev:store            # Tienda en http://localhost:5173 (proxy /api)
```

- Salud: `GET http://localhost:3001/api/v1/health` →
  `{ "status": "ok", "db": "up"|"down", ... }`.
- La API arranca aun sin base (informa `db: "down"`); los endpoints de
  negocio (Fase 2+) exigirán conexión.

## Scripts (raíz)

| Comando                           | Qué hace                               |
| --------------------------------- | -------------------------------------- |
| `npm run dev`                     | API en modo desarrollo (tsx watch)     |
| `npm run dev:admin`               | Panel admin (Vite, puerto 5174)        |
| `npm run dev:store`               | Tienda pública (Vite, puerto 5173)     |
| `npm run build`                   | Compila paquetes + API + panel         |
| `npm run start`                   | Ejecuta la API compilada               |
| `npm run typecheck`               | `tsc --noEmit` en todos los workspaces |
| `npm run test`                    | Suites de pruebas (vitest)             |
| `npm run format` / `format:check` | Prettier write/check                   |

Prisma (desde la raíz): `npx prisma generate|migrate dev|studio`.

## Variables de entorno

Ver `.env.example`: `DATABASE_URL`, `PORT`, `API_PREFIX`, `CORS_ORIGIN`,
`SESSION_TTL_DAYS`, `UPLOAD_DIR`, `UPLOAD_MAX_MB`, `IMPORT_*`. Nunca
versionar `.env`. El panel usa `VITE_API_URL` (opcional, ver
`apps/admin/README.md`).

## Estructura

```
apps/api/            API Express (auth, tenants, catálogo, inventario)
apps/admin/          Panel web del negocio (React + Vite, puerto 5174)
apps/storefront/     Tienda pública (React + Vite, puerto 5173)
apps/platform-admin/  placeholder (diferido)
packages/validation  esquemas Zod compartidos
packages/shared      tipos y utilidades puras
prisma/              schema.prisma + migraciones (+ prisma.config.ts en raíz)
docs/                auditoría, arquitectura, roadmap, decisiones, backlog…
```

## Documentación

- `docs/PROJECT_AUDIT.md` — auditoría del punto de partida.
- `docs/ARCHITECTURE.md` — diseño del sistema.
- `docs/ROADMAP.md` — fases y criterios de salida.
- `docs/DECISIONS.md` — decisiones con motivo y alternativas.
- `docs/BACKLOG.md` — tareas por fase.
- `docs/PROGRESS.md` — bitácora por sesión.
- `AGENTS.md` — reglas de trabajo.
