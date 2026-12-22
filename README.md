# StoreVT

> **Estado vivo (2026-12-21):** el bloque siguiente es una foto histórica del
> 2026-10-21 y puede estar desactualizado. La fuente vigente es
> `docs/PROGRESS.md`, `docs/ROADMAP.md`, `docs/DEPLOYMENT.md`,
> `docs/OPERATIONS.md` y `docs/LAUNCH_CHECKLIST.md`. El trabajo local quedó
> commiteado en bloques locales (D52, D53+D54, D55+D56, P2028, R2/R5, D57+D59,
> gobernanza y estabilización de tests), **sin push**; solo el TEST aislado
> (`127.0.0.1:5433`, `ecommerce_saas_test`) tiene **23/23 migraciones y 28
> tablas** (shared TEST 19/19, DEV 16/16, PROD no definido). No se declara listo
> para producción.

StoreVT es el sistema digital del negocio propio: una tienda online de
electrodomésticos y productos eléctricos para Argentina, con una futura área de
servicios profesionales. La prioridad actual es la tienda; la plataforma
multi-comercio (SaaS) queda explícitamente fuera del lanzamiento (D18).

> **Estado documental:** 2026-10-21. HEAD `756258d`; los cambios de envíos y la
> migración nueva están **sin commit** en el árbol de trabajo.
> `20261021120000_shipping_abandon_review` está trackeada (commit `13b39de`) y
> aplicada; `20261021130000_shipping_zones` **no está aplicada** a DEV/TEST,
> solo validada en una base temporal aislada. El código nuevo requiere esa
> migración: no desplegarlo contra DEV/TEST antes de aplicarla.
>
> **Bases observadas:** `ecommerce_saas_dev` y `ecommerce_saas_test` con
> **15/15 migraciones aplicadas, 0 pendientes y 0 fallidas**; 23 tablas
> públicas en cada una. El schema actual define 16 migraciones y 25 tablas.
> Backups post-migración verificados por TOC/conteos, **no restaurados**, en
> `docs/DB_BACKUP_20261021_221923.md`.

## 1. Descripción y estado actual

### Objetivo comercial

Vender online con una experiencia de marca propia, catálogo administrable,
carrito y checkout sin registro obligatorio, retiro o envío, y una operación
interna que controle stock y pedidos. Después del lanzamiento de la tienda se
evaluará el área de servicios profesionales.

### Alcance actual

| Área                                                        | Estado                                                               |
| ----------------------------------------------------------- | -------------------------------------------------------------------- |
| Monorepo, API, PostgreSQL y CI                              | Fase 0/1 verificadas                                                 |
| Autenticación, roles, tenants y aislamiento                 | Fases 2a–2c verificadas; 2d (email) pendiente                        |
| Catálogo, variantes, imágenes, inventario e importación CSV | Fases 3a–3d verificadas                                              |
| Panel de administración de catálogo e inventario            | Fase 3e verificada                                                   |
| Storefront público y carrito local                          | Fase 4a verificada; theming 4b pendiente                             |
| Carrito persistido, checkout, pedidos y reservas            | B5.0/B5.1/B5.2a/B5.2b verificados                                    |
| Revisión de envío en checkout y recupero de abandonados     | B5.2c verificado (API 204/204); B5.3 parcial                         |
| Envíos por zonas, retiro y administración `/envios`         | Implementados; migración pendiente en DEV/TEST y tarifas por definir |
| Pagos, promociones y panel comercial                        | Planificados, no implementados                                       |
| E2E de navegador, endurecimiento y despliegue               | Pendientes                                                           |

### Hitos verificables

- **2026-10-14:** auditoría del directorio vacío, arquitectura y Fase 1;
  autenticación (2a), tenants/roles (2b) y aislamiento A-vs-B (2c).
- **2026-10-15:** catálogo (3a–3d), panel admin (3e) y catálogo público/carrito
  local (4a).
- **2026-10-15/16:** carrito persistido (B5.0), checkout por pasos (B5.1),
  pedido PENDING (B5.2a) y reservas (B5.2b).
- **2026-10-21:** revisión de envío y tokens de abandono (B5.2c/B5.3) en
  código, migración versionada y aplicada en DEV y TEST (15/15), y backups
  post-migración verificados.
- **2026-10-21 (envíos):** zonas/retiro, administración `/envios`, cotización
  server-side y bloqueo de Mercado Pago; migración nueva validada en base
  aislada. API **204/204**, admin **24/24**, storefront **58/58**, typecheck y
  build completos. E2E de navegador pendiente.

El detalle por sesión, comandos y resultados está en `docs/PROGRESS.md`.

## 2. Funcionalidades

### Implementado y probado

- Monorepo npm workspaces, API REST `/api/v1`, health, manejo centralizado de
  errores y logs.
- Registro, login, logout, sesión en cookie `HttpOnly`, CSRF por sesión,
  rate-limit, auditoría y roles OWNER/ADMIN/STAFF.
- Aislamiento por tenant y suite que prueba lecturas/escrituras cruzadas.
- Categorías, productos, variantes, imágenes locales, búsqueda, filtros,
  paginación e inventario con movimientos auditables e idempotencia.
- Importación CSV con preview sin persistencia y confirmación atómica.
- Panel admin para catálogo, inventario, importación y envíos.
- Storefront público por slug: inicio, catálogo, ficha y carrito.
- Carrito persistido en servidor para invitados y usuarios, con fusión al
  iniciar sesión y estados de abandono/vencimiento.
- Checkout de cinco pasos, sin crear pago: contacto, retiro/entrega, envío,
  pago como selección y resumen; totales recalculados en servidor.
- Retiro sin dirección, envío por zonas manuales, envío gratis deshabilitado
  por política comercial, bloqueo de Mercado Pago y administración de tarifas
  en `/envios`.
- Conversión idempotente de REVIEW a pedido `PENDING`, numeración por tenant,
  snapshot de ítems y reserva física de stock con expiración/liberación.

### Implementado con pruebas parciales o sin integración completa

- **Recupero de carritos (B5.3):** `AbandonToken`,
  `generateAbandonToken`, `validateAndConsumeAbandonToken` y
  `ensureAbandonedStatus` existen en la capa de servicio. No hay endpoints,
  scheduler, emails ni panel.
- **Envíos comerciales:** la migración `20261021130000_shipping_zones` no está
  aplicada en DEV/TEST; faltan tarifas reales y E2E de navegador. El envío
  gratis está deshabilitado por política comercial (D39). Con la migración
  aplicada, sin zonas activas el retiro sigue disponible y la entrega responde
  `503 SHIPPING_UNAVAILABLE`; no se usan tarifas simuladas.

### Planificado, no implementado

- Theming configurable por tienda (4b).
- Aplicar `20261021130000_shipping_zones` en DEV/TEST y cargar tarifas reales.
- Endpoints y tarea programada de recupero; notificaciones y panel de
  abandonados (B5.3/B5.4).
- Pagos reales Mercado Pago, preferencias, webhooks verificados, conciliación y
  reembolsos (Fase 6).
- Cupones, seguimiento logístico, pedidos en admin, reportes y panel comercial
  (Fase 7).
- E2E de navegador, accesibilidad, SEO, despliegue, monitoreo y endurecimiento
  final (Fase 9).

### Bloqueado por configuración o infraestructura

- Entrega a domicilio: aplicar la migración y cargar zonas/tarifas reales;
  mientras tanto solo retiro está operativo.
- E2E de navegador: la API 204/204 no sustituye el recorrido real en navegador.
- Copia externa de backups y política de retención: no verificadas.

### Pendiente de decisión

- Tarifa local, tarifa estándar y base de cálculo (subtotal vs. total con
  descuentos); el envío gratis no se ofrece por política comercial (D39).
- Proveedor de email transaccional y verificación de email (2d).
- RLS como defensa en profundidad (Fase 9).
- Futuro SaaS, multi-vendedor y dominios personalizados (post-lanzamiento).

## 3. Arquitectura

```text
Navegador
  ├─ apps/storefront   Vite :5173 ─┐
  └─ apps/admin        Vite :5174 ─┤ proxy /api y /uploads
                                   ▼
                         apps/api Express 5 :3001
                         /api/v1  REST modular
                         ├─ identity
                         ├─ tenants
                         ├─ catalog (catálogo, stock, CSV)
                         ├─ shipping (retiro, zonas y tarifas; sin envío gratis)
                         └─ storefront (público, carrito, checkout, pedidos)
                                   │
                         Prisma 7 + @prisma/adapter-pg
                                   ▼
                         PostgreSQL 16 :5432 (Docker local)
```

- **Backend:** monolito modular Express 5, TypeScript ESM, Zod en los bordes y
  Prisma como acceso a datos. No hay microservicios, Redis ni colas en esta
  etapa.
- **Frontends:** React 19 + Vite 7 + React Router 7 + Tailwind 4; el admin usa
  React Hook Form. Vitest + Testing Library para pruebas.
- **Paquetes compartidos:** `packages/validation` (Zod, contratos) y
  `packages/shared` (tipos y utilidades puras).
- **Persistencia:** PostgreSQL 16; el schema define 25 tablas públicas y 16
  migraciones. DEV y TEST siguen en 23 tablas (15/15) hasta aplicar la
  migración de envíos. Dinero en `Decimal(12,2)` y moneda explícita.
- **Tenant:** el `tenantId` se resuelve en servidor desde membresía o desde el
  slug público de la tienda; nunca se confía en un tenant enviado por el
  cliente.
- **Archivos:** `LocalStorageProvider` en desarrollo; la producción requiere un
  proveedor de objetos compatible.

El detalle de módulos, modelo de datos, flujos y decisiones de diseño está en
`docs/ARCHITECTURE.md`.

## 4. Estructura del repositorio

```text
apps/
  api/              API Express, módulos de dominio y tests de integración
  admin/            Panel del negocio (catálogo, inventario, importación, envíos)
  storefront/       Tienda pública: catálogo, carrito, checkout, pedido
  platform-admin/   Placeholder de administración global (Fase 8 reducida)
packages/
  shared/           Tipos y utilidades puras
  validation/       Esquemas Zod compartidos
prisma/
  schema.prisma     Modelo Prisma actual
  migrations/       Migraciones SQL versionadas
  seed.ts           Seed idempotente del negocio (requiere variables)
docs/               Progreso, decisiones, roadmap, backlog, arquitectura,
                    seguridad, importación CSV, migraciones y backups
scripts/            Utilidades de seed/verificación
backups/            Backup local; no versionar
```

El panel admin **no** gestiona todavía pedidos, clientes ni pagos. El storefront
muestra checkout y pedido con retiro/entrega, pero no procesa cobros.

## 5. Requisitos e instalación

### Versiones verificadas

- Node.js 20 LTS (observado: `v20.20.0`).
- npm 10.8.2 (`packageManager`).
- Docker + Docker Compose.
- PostgreSQL 16-alpine vía `docker-compose.yml` (servidor observado 16.15).
- Prisma 7.10.0; TypeScript 5.9.3.

### Instalación local

```powershell
# Desde la raíz del repositorio
Copy-Item .env.example .env
npm install
docker compose up -d db
npx prisma generate
```

En una base **nueva y autorizada**, las migraciones versionadas en el repositorio
se aplican con:

```powershell
npx prisma migrate deploy
```

> DEV y TEST ya están en 15/15 migraciones. Para una base nueva se usa
> `migrate deploy`; no usar `migrate dev` ni `db push` sobre las bases
> existentes. Cualquier cambio de esquema futuro requiere una migración nueva
> y una ventana autorizada (`docs/DB_MIGRATIONS_RUNBOOK.md`).

Seed opcional del negocio (solo si se configuran las variables `SEED_*` y una
contraseña local; nunca versionar la contraseña):

```powershell
npx prisma db seed
```

### Arranque

```powershell
# API en http://localhost:3001
npm run dev

# En otras terminales
npm run dev:admin     # http://localhost:5174
npm run dev:store     # http://localhost:5173
```

- Health: `GET http://localhost:3001/api/v1/health`.
- La API arranca sin base y reporta `db: "down"`; los endpoints de negocio
  requieren PostgreSQL.
- El admin usa el login del usuario OWNER del seed. La tienda usa
  `VITE_STORE_SLUG` (por defecto `tienda`).

### Docker Compose (desarrollo)

Con Docker Desktop iniciado, el entorno completo se levanta con un solo comando:

```powershell
docker compose up -d --build
```

| Servicio   | URL                   |
| ---------- | --------------------- |
| Storefront | http://localhost:5173 |
| Admin      | http://localhost:5174 |
| API        | http://localhost:3001 |
| PostgreSQL | localhost:5432        |

- El servicio `db` usa el volumen nombrado `tienda-saas_pgdata`. **No**
  ejecutar `docker compose down -v`: elimina el volumen de datos.
- `api`, `admin` y `storefront` tienen hot reload. El código se monta desde
  `apps/` y `packages/`; el `.env` no se monta ni se copia a las imágenes. La
  API recibe `DATABASE_URL` interna por Compose y `VITE_STORE_SLUG` se toma del
  entorno/`.env` para interpolar (defecto `tienda`).
- El admin y el storefront usan el proxy de Vite hacia `api:3001`; no requieren
  ajustar CORS para el flujo normal.
- `apps/api/uploads` se conserva mediante el montaje de `apps/`.
- Logs: `docker compose logs -f api` (o `admin`, `storefront`, `db`).
- Detener sin borrar datos: `docker compose down`.
- Si cambia `package-lock.json`, reconstruir y renovar solo los volúmenes
  anónimos de las aplicaciones:
  `docker compose up -d --build --renew-anon-volumes api admin storefront`.
  No incluir `db` en ese comando: recrearía el contenedor de PostgreSQL aunque
  conserve su volumen.
- Docker **no** ejecuta migraciones ni seeds. Siguen siendo manuales y
  requieren autorización según `docs/DB_MIGRATIONS_RUNBOOK.md`.
- Si cambia `prisma/schema.prisma` o el `Dockerfile`, reconstruir con
  `docker compose build` antes de levantar.

### Build y ejecución compilada

```powershell
npm run build
npm run start
```

`npm run build` compila paquetes, API, admin y storefront. `npm run start`
ejecuta la API compilada.

## 6. Variables de entorno

El archivo `.env` vive en la raíz y **nunca** se versiona. `.env.example` solo
contiene valores locales de ejemplo. No se deben pegar credenciales reales en
documentación ni en Git.

| Variable                                  | Uso / defecto                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| `NODE_ENV`                                | `development`, `test` o `production`; defecto `development`.                   |
| `PORT`                                    | Puerto de la API; defecto `3001`.                                              |
| `API_PREFIX`                              | Prefijo REST; defecto `/api/v1`.                                               |
| `CORS_ORIGIN`                             | Origen permitido; defecto `http://localhost:5173`.                             |
| `DATABASE_URL`                            | PostgreSQL de desarrollo.                                                      |
| `TEST_DATABASE_URL`                       | Base dedicada de tests (`ecommerce_saas_test`); obligatoria para la suite API. |
| `SHADOW_DATABASE_URL`                     | Opcional, solo para `prisma migrate diff`; no configurada actualmente.         |
| `LOG_LEVEL`                               | `debug`, `info`, `warn` o `error`; defecto `info`.                             |
| `SESSION_TTL_DAYS`                        | Vigencia de sesión; defecto `7`.                                               |
| `UPLOAD_DIR`                              | Directorio de imágenes local; defecto `uploads`.                               |
| `UPLOAD_MAX_MB`                           | Tope de imagen; defecto `5`.                                                   |
| `IMPORT_MAX_MB`                           | Tope de CSV; defecto `2`.                                                      |
| `IMPORT_MAX_ROWS`                         | Filas máximas; defecto `500`.                                                  |
| `IMPORT_MAX_ERRORS`                       | Errores guardados; defecto `100`.                                              |
| `IMPORT_TTL_HOURS`                        | Vigencia de preview CSV; defecto `24`.                                         |
| `CART_ABANDONED_AFTER_MINUTES`            | Inactividad para `ABANDONED`; defecto `1440`.                                  |
| `CART_EXPIRED_AFTER_DAYS`                 | Inactividad para `EXPIRED`; defecto `30`.                                      |
| `CHECKOUT_TTL_HOURS`                      | Vigencia del checkout; defecto `24`.                                           |
| `RESERVATION_TTL_MINUTES`                 | TTL de reserva en línea; defecto `30`.                                         |
| `RESERVATION_TTL_MANUAL_MINUTES`          | TTL de reserva manual; defecto `60`.                                           |
| `SEED_TENANT_SLUG`, `SEED_TENANT_NAME`    | Seed del tenant; valores de ejemplo en `.env.example`.                         |
| `SEED_STORE_SLUG`, `SEED_STORE_NAME`      | Seed de la tienda; valores de ejemplo.                                         |
| `SEED_OWNER_EMAIL`, `SEED_OWNER_PASSWORD` | Usuario OWNER; la contraseña es obligatoria para el seed y no se versiona.     |
| `VITE_API_URL`                            | Opcional en admin/storefront; vacío usa el proxy/mismo origen.                 |
| `VITE_STORE_SLUG`                         | Storefront; defecto `tienda`.                                                  |

`SESSION_SECRET` y `CSRF_SECRET` figuran como comentarios en `.env.example`,
pero el código actual no los consume: la sesión y el token CSRF se persisten en
la tabla `Session`.

## 7. Base de datos y migraciones

### Estado observado (2026-10-21; DEV/TEST en 15/15)

- Base de desarrollo: `ecommerce_saas_dev`; base de test:
  `ecommerce_saas_test`.
- Ambas: **15/15 migraciones aplicadas**, 0 pendientes, 0 fallidas, 23 tablas
  públicas.
- DEV: 1 tenant, 1 tienda, 2 usuarios, 50 productos, 58 variantes, 0 stock
  negativo y 50 movimientos `INBOUND`; 0 filas en `store_shipping_configs`,
  `orders` y `stock_reservations`.
- TEST: 0 tenants, 0 tiendas, 1 usuario, 0 productos, 0 variantes y 0
  movimientos; 0 filas en `store_shipping_configs`, `orders` y
  `stock_reservations`.
- La migración `20261021120000_shipping_abandon_review` está versionada en el
  commit `13b39de` y aplicada en ambas bases.
- `20261021130000_shipping_zones` está en el árbol de trabajo (sin commit) y se
  aplicó solo en una base temporal aislada (16/16); **no** está aplicada en DEV
  ni TEST.

Migraciones aplicadas en DEV/TEST, en orden:

1. `20261014220843_init_foundation`
2. `20261014224139_auth_sessions_audit`
3. `20261014230106_tenant_stores`
4. `20261014231122_catalog_categories`
5. `20261015000429_catalog_products`
6. `20261015001613_catalog_products_min_price`
7. `20261015003448_inventory_movements`
8. `20261015012933_catalog_imports`
9. `20261015190000_cart_persisted`
10. `20261015210000_cart_single_active`
11. `20261015220000_checkout_session`
12. `20261015230000_order_pending`
13. `20261015240000_checkout_review_total`
14. `20261015250000_stock_reservation`
15. `20261021120000_shipping_abandon_review`

Pendiente de autorización para DEV/TEST:

16. `20261021130000_shipping_zones`

No ejecutar `prisma migrate dev`, `db push`, reset, seeds ni SQL de escritura
sobre las bases existentes. El procedimiento, las condiciones de aborto y las
consultas de verificación están en `docs/DB_MIGRATIONS_RUNBOOK.md`.

Backups post-migración (2026-10-21 22:19 -03):

| Archivo                                                            |  Bytes | SHA-256                                                            |
| ------------------------------------------------------------------ | -----: | ------------------------------------------------------------------ |
| `backups/ecommerce_saas_dev_20261021_221923.dump`                  | 86.320 | `b589ab5cb9a92bd9ceab1ea62450dc251e336d33ea74aaa951d5e2ec78066002` |
| `uploads-test/db-backups/ecommerce_saas_test_20261021_221923.dump` | 71.316 | `58afa7ead9c2bc084a6f940e44a6d738f561f1ed880251824c22fab8709c44d8` |

Los backups históricos pre-migración se conservan: DEV
`backups/ecommerce_saas_dev_20261021_101934_948.dump` y
`backups/ecommerce_saas_dev_20261021_155902_670.dump` (14 tablas), y TEST
`uploads-test/db-backups/ecommerce_saas_test_20261021_154658_343.dump` (21
tablas). La restauración aislada del primero fue probada en
`docs/DB_RESTORE_TEST_20261021_102719.md`; el detalle de los nuevos backups
está en `docs/DB_BACKUP_20261021_221923.md`.

`store_shipping_configs` está vacía y `shipping_zones` todavía no existe en
DEV/TEST. Con la migración 16 aplicada y sin zonas activas, retiro sigue
disponible y la entrega responde `503 SHIPPING_UNAVAILABLE`; no existen tarifas
comerciales ni valores simulados. El código nuevo no debe ejecutarse contra
DEV/TEST antes de aplicar la migración.

## 8. Tests y validaciones

### Comandos

```powershell
npm run typecheck
npx prisma validate
npm run format:check

# Tests de frontend y paquetes (sin base de datos)
npm run test -w apps/admin
npm run test -w apps/storefront
npm run test -w packages/shared
npm run test -w packages/validation

# Suite completa de API: requiere TEST_DATABASE_URL y la base de test migrada
npm run test -w apps/api

# Tests API focalizados, sin escrituras en desarrollo (desde apps/api)
npx vitest run tests/abandon-token.test.ts tests/shipping-config.test.ts tests/shipping-changed.test.ts tests/checkout-view.test.ts
```

La suite de API redirige `DATABASE_URL` a `TEST_DATABASE_URL` mediante un guard
fail-closed (D30). Nunca apuntar `TEST_DATABASE_URL` a desarrollo.

### Resultados reales

| Validación                      | Resultado                | Contexto                                                               |
| ------------------------------- | ------------------------ | ---------------------------------------------------------------------- |
| `npm run typecheck`             | OK, 5 workspaces         | 2026-10-21, envíos por zonas                                           |
| Suite API completa              | 19 archivos, **204/204** | 2026-10-21 contra base temporal aislada con 16/16 migraciones          |
| Admin                           | 6 archivos, **24/24**    | 2026-10-21                                                             |
| Storefront                      | 9 archivos, **58/58**    | 2026-10-21; advertencias `act(...)`                                    |
| `npm run build`                 | OK                       | Paquetes, API, admin y storefront                                      |
| E2E HTTP (script, no navegador) | **22/22**                | 2026-10-16; resultado histórico, no re-ejecutado en la tarea de envíos |
| E2E de navegador                | No ejecutado             | Pendiente                                                              |
| Backups post-migración          | 2 archivos, TOC 23/23    | 2026-10-21 22:19 -03; DEV y TEST verificados por `pg_restore -l`       |

No afirmar cobertura E2E de navegador. La suite API 204/204 se ejecutó sobre una
base aislada; DEV/TEST no se migraron en la tarea de envíos.

## 9. Limitaciones actuales

1. **Entrega a domicilio no operativa** hasta autorizar
   `20261021130000_shipping_zones` en DEV/TEST y cargar zonas/tarifas reales.
   Retiro sí está disponible.
2. **No hay pasarela de pago real.** La selección de pago no cobra; el pedido
   queda `PENDING` y `paymentStatus` no avanza. No presentar un pago simulado
   como cobro.
3. **Integración/E2E.** La API reportó 204/204 en una base aislada; DEV/TEST
   siguen en 15/15 y el E2E de navegador sigue pendiente.
4. **Recupero de abandonados incompleto.** Hay modelo y servicios, pero no
   endpoints, scheduler, notificaciones ni panel.
5. **Reservas sin job periódico.** La expiración es perezosa; no hay sweeper.
6. **Backups post-migración locales.** Fueron verificados por TOC y conteos,
   pero no restaurados; no hay copia externa ni política de retención.
7. **Sin verificación de email ni recuperación de contraseña.** El proveedor de
   email sigue pendiente.
8. **Sin RLS ni endurecimiento de producción.** Son tareas de Fase 9.
9. **Comentarios residuales en código** afirman “sin reserva de stock” en
   `order-service.ts`, `order-controller.ts`, `routes.ts` y `schema.prisma`;
   son deuda documental, no un cambio de comportamiento. Deben corregirse en
   un cambio de código separado.
10. **Cambios de esquema futuros** requieren una migración nueva, backup y
    ventana autorizada; no usar `migrate dev` ni `db push` sobre DEV/TEST.

## 10. Próximos pasos

| Prioridad | Tarea                                                          | Dependencia      |
| --------- | -------------------------------------------------------------- | ---------------- |
| P0        | Aplicar `20261021130000_shipping_zones` con ventana autorizada | Runbook/DEV-TEST |
| P0        | Definir y cargar tarifas reales; ejecutar E2E navegador        | B7.1/B7.2        |
| P1        | Completar endpoints, scheduler y notificaciones de recupero    | B5.3             |
| P1        | Implementar pagos Mercado Pago y webhooks verificados          | Fase 6 / D19     |
| P2        | Panel de abandonados, cupones, seguimiento y pedidos en admin  | B5.4/B7.3        |
| P2        | Copia externa de backups, theming, accesibilidad y despliegue  | Fases 4b/9       |

## 11. Índice documental

| Documento                                 | Responsabilidad                                              |
| ----------------------------------------- | ------------------------------------------------------------ |
| `docs/PROGRESS.md`                        | Bitácora real por sesión: comandos, resultados y bloqueos.   |
| `docs/DECISIONS.md`                       | ADRs resumidos y justificación de decisiones.                |
| `docs/BACKLOG.md`                         | Tareas abiertas y parciales por fase.                        |
| `docs/ROADMAP.md`                         | Fases, criterios de salida y dependencias.                   |
| `docs/ARCHITECTURE.md`                    | Arquitectura actual, modelo de datos y flujos.               |
| `docs/SECURITY.md`                        | Controles implementados y pendientes de seguridad.           |
| `docs/IMPORT_CSV.md`                      | Formato, límites y estados de la importación CSV.            |
| `docs/DB_MIGRATIONS_RUNBOOK.md`           | Procedimiento de migraciones, backup, aborto y verificación. |
| `docs/DB_BACKUP_20261021_101934.md`       | Evidencia del backup pre-migración.                          |
| `docs/DB_BACKUP_20261021_221923.md`       | Evidencia de los backups post-migración DEV/TEST.            |
| `docs/DB_RESTORE_TEST_20261021_102719.md` | Evidencia de restauración aislada.                           |
| `docs/PROJECT_AUDIT.md`                   | Auditoría histórica del punto de partida (2026-10-14).       |
| `apps/admin/README.md`                    | Arranque y alcance del panel.                                |
| `apps/storefront/README.md`               | Arranque y alcance de la tienda pública.                     |
| `apps/platform-admin/README.md`           | Placeholder de administración global.                        |
| `AGENTS.md`                               | Reglas de trabajo y criterios de verificación.               |
