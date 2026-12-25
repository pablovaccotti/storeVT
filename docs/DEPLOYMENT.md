# Despliegue — StoreVT

Estado al 2026-12-20: **procedimiento en preparación**. Este documento describe
la arquitectura actual, los controles ya implementados y lo que falta antes de
un despliegue productivo. No afirma que exista un entorno productivo operativo
ni un despliegue validado.

## 1. Arquitectura actual

- Monolito modular npm workspaces: `apps/api`, `apps/admin`, `apps/storefront`,
  `packages/shared`, `packages/validation` (D01).
- API Express 5 en `/api/v1`, PostgreSQL 16 con Prisma 7 y adapter `pg`
  (D04/D12). Migraciones en `prisma/migrations`; procedimiento en
  `docs/DB_MIGRATIONS_RUNBOOK.md`.
- `apps/admin` y `apps/storefront` son aplicaciones React 19 + Vite que se
  compilan a estáticos (`vite build`).
- Los pagos son manuales: `cash` y `transfer` por tienda (D55). No hay cobro
  automático, webhook de pagos ni proveedor real de email configurado.
- Dropi no tiene integración aprobada ni implementada (D18).

## 2. Artefactos y estado del repositorio

- `npm run build` compila los 5 workspaces; `npm run typecheck` verifica tipos.
- `apps/api` compila a `dist/` con `tsc -p tsconfig.json` y arranca con
  `npm run start -w apps/api`.
- `Dockerfile` y `docker-compose.yml` son **solo de desarrollo**: usan
  `NODE_ENV=development`, servidores Vite y `npm run dev`. No hay todavía target
  de producción, usuario no root, build de estáticos ni reverse proxy.
- Antes de producción se deben definir: imagen/artefacto inmutable, reverse
  proxy con TLS, despliegue de estáticos, variables y secretos provistos por el
  entorno (nunca `.env` versionado), dominio y DNS, persistencia de
  `UPLOAD_DIR`, backups externos y monitoreo.

## 3. Configuración de producción

La API valida la configuración al arrancar antes de escuchar (`src/index.ts`):

- `NODE_ENV=production` activa la guarda (`src/config/production.ts`).
- `DATABASE_URL` es obligatoria y debe ser una URL PostgreSQL válida
  (`postgresql://` o `postgres://`).
- `CORS_ORIGIN` y `STOREFRONT_PUBLIC_URL` deben ser URLs `https://` y no pueden
  apuntar a hosts locales ni de loopback: `localhost` o cualquier subdominio
  `*.localhost` (incluido `localhost.` normalizado por punto final), cualquier
  IPv4 de `127.0.0.0/8` (por ejemplo `127.0.0.1` o `127.0.0.2`), `0.0.0.0`,
  IPv6 `::` o `::1`, ni IPv4 mapeada o compatible (`::ffff:127.0.0.1`,
  `::127.0.0.1`), con o sin corchetes, mayúsculas o punto final.
- `EMAIL_PROVIDER=mock` está prohibido en producción. `EMAIL_PROVIDER=none`
  sigue permitido y no envía emails reales: al crear una notificación de
  recuperación queda `PENDING` con `provider='none'` y
  `errorCode='NO_PROVIDER'`; el scheduler omite la vuelta completa sin leer ni
  escribir mientras el proveedor sea `none` y la fila permanece `PENDING`. Si
  se invoca el despacho y el proveedor devuelve `NOT_CONFIGURED`, la
  notificación se cierra como `BLOCKED/NO_PROVIDER` y el intento queda
  `FAILED/FAILED`, sin reintentos indefinidos. No debe presentarse como email
  real.
- `CARRIER_CREDENTIALS_KEY` es la clave simétrica AES-256-GCM para cifrar
  credenciales de transportistas (`64` caracteres hex o base64 de 32 bytes). En
  producción se valida su formato si está definida; puede quedar vacía porque
  los adaptadores de transportistas están pendientes de documentación oficial,
  pero guardar credenciales sin clave responde error y no se simula una
  integración. Se inyecta desde el gestor de secretos, nunca desde `.env`
  versionado ni desde la base.
- La guarda falla el arranque con un mensaje que enumera las variables
  inválidas sin mostrar valores ni secretos.
- El resto de variables y valores por defecto están en `.env.example` y
  `docs/DECISIONS.md`. Los secretos (`DATABASE_URL`, `CARRIER_CREDENTIALS_KEY`,
  claves de proveedores, `SESSION_SECRET`/`CSRF_SECRET` si aplican) se inyectan
  desde el gestor de secretos del entorno.

Pendiente: proveedor real de email (credenciales, dominio, SPF/DKIM/DMARC),
pasarela de pagos, integración oficial de Andreani/Correo Argentino, claves de
Geoapify/coordenadas/tarifas reales y cualquier otro servicio externo. Sin esos
datos las funciones asociadas permanecen deshabilitadas o en modo manual, sin
simular operaciones.

## 4. Salud y disponibilidad

- `GET /api/v1/health` es liveness: responde `200` de inmediato sin consultar a
  PostgreSQL; incluye versión, uptime y último estado conocido de la base
  (`db: up|down`, inicialmente `down` hasta el primer `/ready`). No debe usarse
  para decidir tráfico.
- `GET /api/v1/ready` es readiness: consulta la base con timeout acotado (2 s
  por defecto) y responde `200` con `{status:"ready",version,db:"up"}` o `503`
  con `{status:"not_ready",version,db:"down"}` si falla o vence. No expone el
  error interno; el pool sin harness usa `connectionTimeoutMillis` de 5 s.
- Ambas respuestas usan `Cache-Control: no-store`; un `/ready` exitoso actualiza
  el `db` que informa `/health`.
- Los probes de la plataforma deben usar `/health` para liveness y `/ready` para
  readiness; con `503` no se envía tráfico a la instancia.

## 5. Secuencia de despliegue (no ejecutada en producción)

1. Verificar el entorno y la versión de esquema; no asumir paridad entre DEV,
   TEST y PROD.
2. Para migraciones: autorización explícita del usuario, backup verificado y
   registro en `docs/DB_MIGRATIONS_RUNBOOK.md`. **Ninguna migración se aplica
   automáticamente desde este documento.**
3. Construir artefactos reproducibles (`npm ci`, `prisma generate`,
   `npm run build` en un entorno de build controlado; el Dockerfile actual no
   cubre producción).
4. Proveer variables/secretos y almacenamiento persistente para uploads.
5. Iniciar la API con `NODE_ENV=production`; si la guarda falla, no continúa.
6. Publicar `apps/admin` y `apps/storefront` como estáticos detrás de TLS y
   proxy hacia la API.
7. Verificar `/health`, `/ready`, login admin y compra pública en un entorno de
   staging autorizado antes de abrir tráfico.
8. Confirmar observabilidad, backups y rollback antes de anunciar el lanzamiento.

## 6. Rollback

- La aplicación puede volver a un artefacto anterior; las migraciones no tienen
  rollback automático asumido. Corregir hacia adelante o restaurar según el
  runbook con autorización y backup verificado.
- No ejecutar `reset`, `clean`, force push ni operaciones destructivas sobre
  bases compartidas.

## 7. Pendientes bloqueantes para producción

- Provisión real de infraestructura, TLS, secretos, backups/PITR externos y
  monitoreo (no existen en el repo).
- Corrección del estado de entornos: la migración 23 (D55) fue aplicada solo en
  TEST aislado; shared TEST/DEV/PROD requieren verificación y autorización.
- Email real, pagos automáticos (Mercado Pago u otro), tarifas/datos reales de
  envío y E2E de navegador (Playwright no instalado; requiere decisión).
- Endurecimiento pendiente: RLS, retención de auditoría y demás puntos de
  `docs/ROADMAP.md` Fase 9.
- Dependencias y toolchain: `npm audit --omit=dev` mantiene **3 high / 0
  critical** (`prisma` → `@prisma/config` → `effect`; la corrección automática
  propone `prisma@6.12.0`, incompatible y no aplicada) y `npm audit` completo
  queda en **6 avisos (2 critical, 3 high, 1 moderate)**: `vitest`/`tinypool`
  críticas y `@vitest/mocker` moderada (la corrección automática propone
  `vitest@4.1.12`, salto mayor no aplicado). Además, la resolución actual deja
  `prisma` CLI y cliente generado en 7.10.1 frente a `@prisma/client` y
  `@prisma/adapter-pg` 7.10.0: es una desalineación de patch no soportada
  oficialmente (D58). Antes del build de producción hay que alinear los tres
  paquetes a la misma versión con autorización, actualizar el lockfile y
  ejecutar `prisma generate`; el build con esta combinación no está verificado.
