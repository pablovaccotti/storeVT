# Multiservicio — Tienda online + Servicios profesionales

Sistema digital del negocio propio (marca única, Argentina). Prioridad del
lanzamiento: **tienda online** de pequeños electrodomésticos y productos
eléctricos (catálogo, carrito, checkout, Mercado Pago, envíos). Después:
sección de **servicios profesionales** (web, sistemas, automatización, IA,
datos). Arquitectura modular con aislamiento por tenant, sin funciones SaaS
prematuras. Ver `docs/ROADMAP.md` y decisión D18.

> Estado: **Fase 3 en curso** (categorías verificadas; siguen productos,
> stock e importación). Ver `docs/PROGRESS.md`.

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
```

- Salud: `GET http://localhost:3001/api/v1/health` →
  `{ "status": "ok", "db": "up"|"down", ... }`.
- La API arranca aun sin base (informa `db: "down"`); los endpoints de
  negocio (Fase 2+) exigirán conexión.

## Scripts (raíz)

| Comando                           | Qué hace                               |
| --------------------------------- | -------------------------------------- |
| `npm run dev`                     | API en modo desarrollo (tsx watch)     |
| `npm run build`                   | Compila API + paquetes                 |
| `npm run start`                   | Ejecuta lo compilado                   |
| `npm run typecheck`               | `tsc --noEmit` en todos los workspaces |
| `npm run test`                    | Suite de pruebas (vitest)              |
| `npm run format` / `format:check` | Prettier write/check                   |

Prisma (desde la raíz): `npx prisma generate|migrate dev|studio`.

## Variables de entorno

Ver `.env.example`: `DATABASE_URL`, `PORT`, `API_PREFIX`, `CORS_ORIGIN`,
`SESSION_TTL_DAYS`, `LOG_LEVEL`. Nunca versionar `.env`.

## Estructura

```
apps/api/            API Express (única app andamiada en Fase 1)
apps/storefront|admin|platform-admin/  placeholders (fases 4/8)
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
