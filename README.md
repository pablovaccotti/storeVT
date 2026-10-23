# StoreVT

StoreVT es el sistema digital del negocio propio: una tienda online de
electrodomésticos y productos eléctricos para Argentina, con una futura área de
servicios profesionales. La prioridad actual es la tienda; la plataforma
multi-comercio (SaaS) queda explícitamente fuera del lanzamiento (D18).

> **Estado documental:** 2026-10-21. El árbol de trabajo contiene código y
> documentación sin commit y la migración nueva
> `20261021120000_shipping_abandon_review` todavía no está versionada.
>
> **Base de desarrollo observada:** 8 migraciones aplicadas y 7 pendientes;
> 14 tablas públicas y 50 movimientos de inventario `INBOUND`. No aplicar las
> migraciones sin autorización: seguir `docs/DB_MIGRATIONS_RUNBOOK.md`.

## 1. Descripción y estado actual

### Objetivo comercial

Vender online con una experiencia de marca propia, catálogo administrable,
carrito y checkout sin registro obligatorio, retiro o envío, y una operación
interna que controle stock y pedidos. Después del lanzamiento de la tienda se
evaluará el área de servicios profesionales.

### Alcance actual

| Área                                                        | Estado                                                              |
| ----------------------------------------------------------- | ------------------------------------------------------------------- |
| Monorepo, API, PostgreSQL y CI                              | Fase 0/1 verificadas                                                |
| Autenticación, roles, tenants y aislamiento                 | Fases 2a–2c verificadas; 2d (email) pendiente                       |
| Catálogo, variantes, imágenes, inventario e importación CSV | Fases 3a–3d verificadas                                             |
| Panel de administración de catálogo e inventario            | Fase 3e verificada                                                  |
| Storefront público y carrito local                          | Fase 4a verificada; theming 4b pendiente                            |
| Carrito persistido, checkout, pedidos y reservas            | B5.0/B5.1/B5.2a/B5.2b verificados                                   |
| Revisión de envío en checkout y recupero de abandonados     | B5.2c/B5.3 preparados en código; migración e integración pendientes |
| Pagos, envíos administrables, promociones y panel comercial | Planificados, no implementados                                      |
| E2E de navegador, endurecimiento y despliegue               | Pendientes                                                          |

### Hitos verificables

- **2026-10-14:** auditoría del directorio vacío, arquitectura y Fase 1;
  autenticación (2a), tenants/roles (2b) y aislamiento A-vs-B (2c).
- **2026-10-15:** catálogo (3a–3d), panel admin (3e) y catálogo público/carrito
  local (4a).
- **2026-10-15/16:** carrito persistido (B5.0), checkout por pasos (B5.1),
  pedido PENDING (B5.2a) y reservas (B5.2b); suite API completa 163/163.
- **2026-10-21:** revisión de envío y tokens de abandono (B5.2c/B5.3) en
  código, migración preparada, backup restaurado y verificado; integración
  pendiente.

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
- Panel admin para catálogo, inventario e importación.
- Storefront público por slug: inicio, catálogo, ficha y carrito.
- Carrito persistido en servidor para invitados y usuarios, con fusión al
  iniciar sesión y estados de abandono/vencimiento.
- Checkout de cinco pasos, sin crear pago: contacto, dirección, envío, pago
  como selección y resumen; totales recalculados en servidor.
- Conversión idempotente de REVIEW a pedido `PENDING`, numeración por tenant,
  snapshot de ítems y reserva física de stock con expiración/liberación.

### Implementado con pruebas parciales o sin integración completa

- **Revisión de importe de envío (B5.2c):** `StoreShippingConfig`,
  `reviewShippingTotal`/`reviewShippingMethod`, bloqueo por `SHIPPING_CHANGED`
  y UI de subtotal/envío/total. Tiene tests con mocks; la migración no está
  aplicada y no hay suite de integración ejecutada después del cambio.
- **Recupero de carritos (B5.3):** `AbandonToken`,
  `generateAbandonToken`, `validateAndConsumeAbandonToken` y
  `ensureAbandonedStatus` existen en la capa de servicio. No hay endpoints,
  scheduler, emails ni panel.
- **Checkout en producción:** bloqueado si la tienda no tiene una fila real en
  `store_shipping_configs`. En desarrollo/pruebas se usan tarifas
  provisionales; en producción sin fila responde `503 SHIPPING_UNAVAILABLE`.

### Planificado, no implementado

- Theming configurable por tienda (4b).
- Endpoint/UI administrativos de tarifas de envío (B7.2).
- Endpoints y tarea programada de recupero; notificaciones y panel de
  abandonados (B5.3/B5.4).
- Pagos reales Mercado Pago, preferencias, webhooks verificados, conciliación y
  reembolsos (Fase 6).
- Envíos con zonas, promociones, pedidos en admin, reportes y panel comercial
  (Fase 7).
- E2E de navegador, accesibilidad, SEO, despliegue, monitoreo y endurecimiento
  final (Fase 9).

### Bloqueado por configuración o infraestructura

- Checkout de producción: falta cargar tarifas reales por tienda.
- Migraciones 20261015… y 20261021120000: pendientes de autorización/ventana.
- Suite de integración nueva: `ecommerce_saas_test` no fue migrada para el
  esquema pendiente.
- Copia externa de backups y política de retención: no verificadas.

### Pendiente de decisión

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
- **Persistencia:** PostgreSQL 16; 14 tablas públicas actuales y 23 después de
  las 7 migraciones pendientes. Dinero en `Decimal(12,2)` y moneda explícita.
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
  admin/            Panel del negocio (catálogo, inventario, importación)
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

El panel admin **no** gestiona todavía pedidos, clientes ni tarifas de envío.
El storefront muestra el checkout y el pedido, pero no procesa pagos.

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

En una base **nueva y autorizada**, las 15 migraciones se aplican con:

```powershell
npx prisma migrate deploy
```

> No ejecutar ese comando en el estado actual de la base de desarrollo: hay
> 8 migraciones aplicadas y 7 pendientes. Aplicarlas requiere la ventana y el
> procedimiento de `docs/DB_MIGRATIONS_RUNBOOK.md`.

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

### Estado observado (2026-10-21)

- Base de desarrollo: `ecommerce_saas_dev`.
- **8 migraciones aplicadas**, **7 pendientes**, 0 fallidas.
- 14 tablas públicas actuales; 23 después de aplicar las pendientes.
- Datos: 1 tenant, 1 tienda, 2 usuarios, 50 productos, 58 variantes, 0 stock
  negativo y 50 movimientos de inventario `INBOUND`.
- Base de test `ecommerce_saas_test`: existe; no fue migrada para el esquema
  pendiente.

Aplicadas:

1. `20261014220843_init_foundation`
2. `20261014224139_auth_sessions_audit`
3. `20261014230106_tenant_stores`
4. `20261014231122_catalog_categories`
5. `20261015000429_catalog_products`
6. `20261015001613_catalog_products_min_price`
7. `20261015003448_inventory_movements`
8. `20261015012933_catalog_imports`

Pendientes, en orden:

1. `20261015190000_cart_persisted`
2. `20261015210000_cart_single_active`
3. `20261015220000_checkout_session`
4. `20261015230000_order_pending`
5. `20261015240000_checkout_review_total`
6. `20261015250000_stock_reservation`
7. `20261021120000_shipping_abandon_review` (archivo sin seguimiento Git)

No ejecutar `prisma migrate dev`, `db push`, reset, seeds ni SQL de escritura
sobre desarrollo para “probar” el esquema pendiente. El procedimiento
autorizado, el backup, las condiciones de aborto y las consultas de verificación
están en `docs/DB_MIGRATIONS_RUNBOOK.md`. El backup local verificado es
`backups/ecommerce_saas_dev_20261021_101934_948.dump`, SHA-256
`7db434fc67555522ce43d873ba2e96741fd35aa9c787ea3e358565d92941839d`; la
restauración aislada fue probada en `docs/DB_RESTORE_TEST_20261021_102719.md`.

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

| Validación                         | Resultado             | Contexto                                                                   |
| ---------------------------------- | --------------------- | -------------------------------------------------------------------------- |
| `npm run typecheck`                | OK, 5 workspaces      | Revisión documental 2026-10-21                                             |
| API focalizada con mocks           | 4 archivos, **30/30** | Revisión 2026-10-21; no es integración                                     |
| Storefront                         | 9 archivos, **58/58** | Revisión 2026-10-21; advertencias `act(...)`                               |
| `npx prisma validate`              | Válido                | Revisión 2026-10-21                                                        |
| Suite API completa                 | **163/163**           | Última ejecución registrada 2026-10-16, antes de B5.2c/B5.3                |
| Admin                              | **24/24**             | Última ejecución registrada 2026-10-15; sin cambios posteriores en esa app |
| E2E HTTP (script, no navegador)    | **22/22**             | 2026-10-16; checkout, pedido, reserva y aislamiento                        |
| E2E de navegador                   | No ejecutado          | Pendiente                                                                  |
| Integración posterior a B5.2c/B5.3 | No ejecutada          | Requiere migrar `ecommerce_saas_test`                                      |
| Build API + storefront             | OK                    | 2026-10-21, sesión 27                                                      |

No se debe afirmar que la aplicación tiene cobertura E2E de navegador ni que la
suite de integración está al día.

## 9. Limitaciones actuales

1. **Checkout de producción bloqueado** si no hay tarifas reales de envío:
   `store_shipping_configs` está vacío y no hay endpoint/UI administrativo.
2. **No hay pasarela de pago real.** La selección de pago no cobra; el pedido
   queda `PENDING` y `paymentStatus` no avanza. No presentar un pago simulado
   como cobro.
3. **Migraciones pendientes.** El esquema nuevo no está en desarrollo; el código
   depende de él y no debe iniciarse contra desarrollo antes de migrar en una
   ventana controlada.
4. **Integración/E2E pendientes.** `ecommerce_saas_test` no está migrada y no se
   ejecutó la suite API completa después de B5.2c/B5.3.
5. **Recupero de abandonados incompleto.** Hay modelo y servicios, pero no
   endpoints, scheduler, notificaciones ni panel.
6. **Reservas sin job periódico.** La expiración es perezosa; no hay sweeper.
7. **Backups sin copia externa** ni retención verificada. La restauración fue
   probada en una base temporal, no ante un fallo durante una migración.
8. **Sin verificación de email ni recuperación de contraseña.** El proveedor de
   email sigue pendiente.
9. **Sin RLS ni endurecimiento de producción.** Son tareas de Fase 9.
10. **Comentarios residuales en código** afirman “sin reserva de stock” en
    `order-service.ts`, `order-controller.ts`, `routes.ts` y `schema.prisma`;
    son deuda documental, no un cambio de comportamiento. Deben corregirse en
    un cambio de código separado.

## 10. Próximos pasos

| Prioridad | Tarea                                                                         | Dependencia                          |
| --------- | ----------------------------------------------------------------------------- | ------------------------------------ |
| P0        | Aprobar y versionar el código y la migración nueva                            | Revisión de staging y autorización   |
| P0        | Repetir preflight, aplicar las 7 migraciones con `migrate deploy` y verificar | Backup y ventana autorizada          |
| P0        | Migrar `ecommerce_saas_test` y ejecutar la suite API completa                 | Migraciones aplicadas y autorización |
| P1        | Implementar endpoint/UI de tarifas y cargar configuración real                | B7.2                                 |
| P1        | Completar endpoints, scheduler y notificaciones de recupero                   | B5.3                                 |
| P1        | Implementar pagos Mercado Pago y webhooks verificados                         | Fase 6 / D19                         |
| P2        | Panel de abandonados y pedidos en admin                                       | B5.4/B7.3                            |
| P2        | E2E de navegador, theming, accesibilidad, despliegue y backups externos       | Fases 4b/9                           |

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
| `docs/DB_BACKUP_20261021_101934.md`       | Evidencia del backup.                                        |
| `docs/DB_RESTORE_TEST_20261021_102719.md` | Evidencia de restauración aislada.                           |
| `docs/PROJECT_AUDIT.md`                   | Auditoría histórica del punto de partida (2026-10-14).       |
| `apps/admin/README.md`                    | Arranque y alcance del panel.                                |
| `apps/storefront/README.md`               | Arranque y alcance de la tienda pública.                     |
| `apps/platform-admin/README.md`           | Placeholder de administración global.                        |
| `AGENTS.md`                               | Reglas de trabajo y criterios de verificación.               |
