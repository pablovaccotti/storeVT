# Roadmap por fases

> **Última actualización:** 2026-12-28.
> **Documento canónico del roadmap:** este archivo. Ante diferencias con
> `docs/BACKLOG.md`, `docs/ARCHITECTURE.md`, `docs/PROGRESS.md` o
> `docs/SHIPPING.md`, prevalece el estado verificado aquí y se registran las
> inconsistencias para su sincronización posterior.
>
> **Base de estado:** HEAD publicado `2d88feaccfceeaa78da0a22246cfb50eb16e0f34`
> (`fix(test): correct PowerShell snapshot validation`). El árbol de trabajo
> conserva cambios locales preexistentes ajenos a esta actualización (ver
> «Trabajo local no publicado» al final); no se declaran cerrados.
>
> Este documento resume estado real de código, commits, pruebas registradas y
> evidencias. No reejecuta pruebas ni consulta bases: en particular, DEV no fue
> reverificado en esta actualización y el estado de TEST compartido proviene de
> la ejecución R3 del 2026-12-16. El TEST aislado de 5433 fue actualizado y
> validado el 2026-12-19, reutilizado para la suite completa del 2026-12-21
> tras el cierre D58 y recibió la migración B7 el 2026-12-22 (24/24 migraciones,
> 32 tablas); las pruebas focalizadas B7 se reejecutaron el 2026-12-25
> (evidencia en `docs/PROGRESS.md`). La migración de pertenencia
> `20261225120000_b7_shipping_ownership_constraints` fue alineada con Prisma y
> validada desde cero ese mismo día solo en un PostgreSQL 16.15 aislado y
> descartable (25/25 migraciones, 7 FKs compuestas, 4 índices únicos, 88/88
> tests de integración y 9/9 tests del guard; luego 10/10). No se aplicó a DEV,
> TEST compartida, PROD ni TEST aislado 5433, y no hubo despliegue.

Leyenda de estado: `pendiente` · `en curso` · `verificada` (solo con pruebas
ejecutadas y criterio de salida cumplido).

> **Pivote 2026-10-14 (D18)**: el objetivo inmediato es el sistema del negocio
> propio (marca única: tienda de electrodomésticos primero, servicios
> profesionales después). Se conserva la arquitectura modular y el aislamiento
> por tenant, pero **no** se desarrollan para el lanzamiento facturación SaaS,
> onboarding masivo, OAuth multi-vendedor ni panel global complejo.

## Estado general

| Fase                                           | Estado                             | Resumen                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fase 0 — Auditoría y planificación             | `verificada`                       | Documentos base y plan ejecutable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Fase 1 — Base del proyecto                     | `verificada`                       | Monorepo, API base, PostgreSQL/Prisma, CI y health.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Fase 2 — Identidad y aislamiento               | `en curso`                         | 2a–2c verificadas; 2d (recuperación/verificación de email) pendiente.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Fase 3 — Catálogo e inventario                 | `verificada`                       | 3a–3e verificadas.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Fase 4 — Web pública                           | `en curso`                         | 4a verificada; 4b (theming controlado) implementada localmente y probada; E2E de navegador pendiente.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Fase 5 — Checkout, pedidos y recupero          | `en curso`                         | B5.0–B5.2c y B5.4a/B5.4b cerrados o verificados; B5.3 parcial y B5.4c con proveedor/scheduler/E2E pendientes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Fase 6 — Pagos y ciclo de vida                 | `pendiente`                        | Sin código de cobro; Mercado Pago diseñado en D19.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Fase 7 — Envíos, promociones y panel comercial | `en curso`                         | Zonas/retiro, cobertura, B7 logística/tarifas/transportistas implementados localmente y alineación Prisma/SQL completada; migración de pertenencia validada solo en PostgreSQL 16.15 aislado (no desplegada) y B7.3a–f implementados; A1/B7.4 implementados localmente (Georef por IDs, tarifas fijas Z1–Z3, cotización manual Z4 con token hash/consumo atómico, selector admin) con migración `20261227120000_manual_shipping_quotes` autorada NO ejecutada; faltan validación de datos históricos y despliegue, aplicar migración, tests PostgreSQL/E2E, cupones, carga comercial real e integraciones reales de transportistas. |
| Fase 8 — Administración                        | `en curso`                         | Equipo, transferencia de propiedad, auditoría y al menos un OWNER (B8.1-R3) implementados y probados; faltan retención y E2E 9.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Fase 9 — Endurecimiento y lanzamiento          | `pendiente`                        | Seguridad, rendimiento, backups externos, despliegue, monitoreo y checklist.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Dropi (dropshipping)                           | `no planificada / no implementada` | Solo objetivo comercial en `AGENTS.md`; sin arquitectura, decisión, código ni integración.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

### Entornos y migraciones

- **TEST compartido (`ecommerce_saas_test`, contenedor `tienda-saas-db-1`,
  puerto 5432, PostgreSQL 16.15):** **19/19 migraciones aplicadas, 0
  pendientes/incompletas/revertidas, 27 tablas públicas**. La migración
  `20261021130000_shipping_zones` y las tres siguientes
  (`20261202120000_membership_single_owner`,
  `20261202180000_recovery_attempts`,
  `20261204120000_notification_dispatch_integrity`) fueron aplicadas en la
  ejecución R3 del 2026-12-16, después de backup y restauración aislada
  verificados.
- **TEST aislado (5433, `docker-compose.test.yml`):** **24/24 migraciones
  aplicadas y 32 tablas públicas** al 2026-12-22. La migración 20
  (`20261218120000_store_theme_preset`, D52) se aplicó el 2026-12-17, las
  migraciones 21–22 (`20261219120000_membership_requires_owner` y
  `20261219130000_fix_owner_trigger_function`, D54) y la migración 23
  (`20261219140000_store_payment_settings`, D55) el 2026-12-19, directamente
  con `prisma migrate deploy`, sin backup previo de esta base descartable y sin
  tocar shared TEST/DEV/PROD. La migración 24
  (`20261221150000_b7_shipping_system`, D66) se aplicó el 2026-12-22 con backup
  verificado en restauración descartable (`uploads-test/db-backups/verify_b7_20261222_232504.txt`).
  Base usada para B5.4b, la suite API 678/678 del 2026-12-13, la validación
  H1/H2/H3, B8.1-R3, pagos manuales D55 y las pruebas focalizadas B7 del
  2026-12-25.
- **Validación PostgreSQL aislada y descartable (2026-12-25):** instancia
  PostgreSQL 16.15 exclusiva en `127.0.0.1:5434/storevt_b7_validation`, aplicada
  desde cero: **25/25 migraciones**, 32 tablas, 7 FKs compuestas, 4 índices
  únicos, 7/7 casos SQL negativos rechazados y **88/88 tests de integración**.
  El contenedor y volumen fueron eliminados; no es un entorno persistente ni se
  tocaron DEV, TEST compartida, PROD o el TEST aislado 5433.
- **DEV:** última evidencia documentada: 16/16 migraciones y 25 tablas (con
  `20261021130000_shipping_zones` aplicada mediante el commit `89aa6f5`). No se
  verificó DEV en esta actualización; las migraciones 17–19 no figuran como
  aplicadas allí. Cualquier aplicación requiere autorización y runbook.
- **PROD:** no definido en el runbook ni en el repositorio; no asumir un entorno
  productivo operativo.
- **E2E de navegador:** pendiente en todas las fases.

## Hitos cerrados y commits recientes

| Hito                                                               | Evidencia principal                                                                                                            | Commit(s)                                                                                  |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Esquema y migraciones de membresías, recuperación y notificaciones | `20261202120000_membership_single_owner`, `20261202180000_recovery_attempts`, `20261204120000_notification_dispatch_integrity` | `631949c`                                                                                  |
| Carritos abandonados y contrato de notificaciones (B5.4b/B5.4c-R1) | `RecoveryAttempt`, `NotificationLog`, despacho con consentimiento/lease/reconciliación                                         | `d37b013`                                                                                  |
| Panel admin: equipo, auditoría, reportes y abandonados             | Páginas `/equipo`, `/auditoria`, `/reportes`, `/abandonados`                                                                   | `5f47a87`                                                                                  |
| Envíos por zonas y gestión de equipo                               | `20261021130000_shipping_zones`, `/envios`, API de envíos/equipo; DEV 16/16 con `89aa6f5`                                      | `89aa6f5`                                                                                  |
| Cobertura por distancia con Geoapify                               | Motor de cobertura y integración en admin/checkout                                                                             | `4be4182`, `c567cbe`                                                                       |
| B5.4c-R3: backup y restauración aislada de TEST compartido         | Scripts `scripts/test-shared-*.ps1`; backup y restauración verificados el 2026-12-16                                           | `e973697` (scripts), `2d88fea` (3 correcciones PowerShell y cierre publicado)              |
| Cierre B5.4b y baseline de pruebas                                 | Migraciones 17–19, 23/23 pruebas PostgreSQL de despacho, suite API 678/678 en TEST aislado                                     | Evidencia en `docs/PROGRESS.md`; sin commit único adicional identificado para la evidencia |

### Hito B5.4c-R3 — cierre publicado (2026-12-16/17)

- **Alcance:** únicamente `ecommerce_saas_test` en `tienda-saas-db-1:5432`
  (PostgreSQL 16.15).
- **Backup real:** `uploads-test/db-backups/ecommerce_saas_test_pre_b54c_20261216_235803.dump`
  (71.316 bytes, SHA-256
  `CF4147D9BE966FC0076CE05B384C965A84D37907C8CF890C09E7C2115C960BD8`);
  evidencia `...ecommerce_saas_test_pre_b54c_20261216_235803.evidence.json`
  (SHA-256 `7E5CEFF86B870502123E2CA96618BAF0EFB77D9B6A36AD466A796A83897BF7A0`).
  Snapshot pre/post idénticos, TOC 23 tablas/23 `TABLE DATA`, integridad
  temporal→host→copia de verificación.
- **Restauración aislada:** base descartable
  `storevt_restore_verify_20261216_235858`, resultado
  `RESTAURACION_VERIFICADA`, 26 secciones comparadas exactamente contra la
  evidencia, 23 tablas y 15 migraciones.
- **Migraciones TEST:** aplicadas las 4 pendientes; estado final 19/19, 27 tablas
  públicas. `npx prisma migrate status` reportó up to date.
- **Pruebas reales:** `tests/notification-dispatch-postgres.test.ts` contra TEST
  real: **23/23 aprobadas**, exit 0.
- **Artefactos conservados:** la base temporal, el dump/evidencia del host y los
  temporales del contenedor (`/tmp/...`) no se limpiaron; requieren autorización
  independiente para su eliminación.
- **Publicación:** `e973697` + `2d88fea` en `master` y `origin/master`; pruebas
  generales, build y typecheck no se ejecutaron en R3.

## Fase 0 — Auditoría y planificación — `verificada` (2026-10-14)

- [x] Inspección del directorio (vacío, documentado en `PROJECT_AUDIT.md`).
- [x] Arquitectura, decisiones, backlog y reglas de trabajo iniciales.
- **Criterio de cierre:** documentos completos y plan ejecutable. Cumplido.

## Fase 1 — Base del proyecto — `verificada` (2026-10-14)

- [x] Monorepo npm workspaces + TypeScript base.
- [x] `apps/api` (Express 5, `/api/v1/health`, errores centralizados, logs).
- [x] PostgreSQL vía Docker Compose + Prisma 7 (`prisma.config.ts`, schema
      fundacional, migración inicial).
- [x] `.env.example`, `docker-compose.yml`, CI mínimo.
- [x] Frontends: placeholders documentados (se andamian en Fases 4/8).
- [ ] Deuda no bloqueante: B1.7 ESLint semántico (diferido por D10) y B1.8
      OpenAPI/Swagger (la API se describe en README/ARCHITECTURE).
- **Criterio de cierre:** `npm install` OK, DB levanta, migraciones aplican,
  health responde, typecheck + tests en verde. **Cumplido y verificado**
  (ver `docs/PROGRESS.md` 2026-10-14).

## Fase 2 — Identidad y aislamiento multi-tenant — `en curso` (2a–2c verificadas)

- [x] **2a. Auth base**: registro/login/logout, hash scrypt, sesiones en DB +
      cookie segura, CSRF ligado a sesión, `requireAuth`, `AuditLog`,
      rate-limit en auth. Verificado 2026-10-14.
- [x] **2b. Tenant y roles**: `requireTenant`/`requireRole`, CRUD Tenant/Store
      básico + membresías, seed del tenant del negocio + usuario OWNER (D22).
      Verificado 2026-10-14.
- [x] **2c. Aislamiento**: suite que prueba que el tenant A no lee ni modifica
      datos de B. Verificado 2026-10-14 y incluido en la suite API 678/678 del
      2026-12-13.
- [ ] **2d. Recuperación de contraseña y verificación de email**: requiere
      proveedor real y definir flujos; la infraestructura de email de B5.4c no
      implementa todavía estos flujos.
- **Criterio de cierre:** tests de aislamiento + `docs/SECURITY.md` completo
  (hoy faltan pagos, RLS, recuperación de cuenta y operación de producción).

## Fase 3 — Catálogo e inventario (tienda propia) — `verificada` (2026-10-15)

- [x] **3a. Categorías**: CRUD con alcance por tenant, subcategorías
      (`parentId`), slug único por tenant, anti-ciclos, borrado bloqueado con
      hijas, roles OWNER/ADMIN, aislamiento verificado.
- [x] **3b. Productos**: crear/consultar/editar/eliminar con variantes (SKU
      único por tenant, precio fuente única, stock por variante), imágenes
      locales validadas, categorías, búsqueda/filtros/orden/paginación
      server-side, aislamiento verificado.
- [x] **3c. Stock**: movimientos auditables, ajustes atómicos con motivo,
      alertas de sin/bajo stock, anti-sobreventa e idempotencia.
- [x] **3d. Importación CSV**: preview sin persistir, confirmación atómica con
      reclamo optimista, sin sobrescritura, stock vía movimientos, documentado
      en `docs/IMPORT_CSV.md`.
- [x] **3e. Panel admin**: `apps/admin` con resumen, productos, categorías,
      inventario e importación consumiendo la API real, tests de componentes y
      flujos.
- **Criterio de cierre:** catálogo persistido y probado vía API, sin datos
  inventados. **Cumplido** con suites de catálogo/stock/importación y panel
  admin (ver `docs/PROGRESS.md`, sesiones 12–20).

## Fase 4 — Web pública: tienda — `en curso` (4a verificada; 4b implementada localmente)

- [x] **4a. Catálogo público y carrito local**: endpoints públicos por slug
      (`store`, `categories`, `products`, `cart/validate`, sin auth, solo
      publicados), `apps/storefront` (inicio, catálogo, filtros, ficha, carrito
      en `localStorage` con ids+cantidades y revalidación server-side). El
      carrito persistido y el checkout se implementaron en la Fase 5.
      Verificado 2026-10-15.
- [x] **4b. Theming por tienda (lista controlada)** (D52): presets `storevt`,
      `emerald` y `amber` validados en `@tienda-saas/validation`, columna
      `Store.themePreset` con `CHECK` (migración 20 aplicada solo en TEST
      aislado), DTO público, PATCH OWNER/ADMIN con auditoría, página admin
      `/apariencia`, `data-theme` y tokens en storefront, y corrección del pie
      («checkout disponible»). Validado localmente: validation 64/64, storefront
      11 archivos/72 pruebas, admin 18 archivos/115 pruebas, API dirigida
      41/41; sin commit ni auditoría independiente. Cambios sin publicar.
- [ ] **E2E de navegador 1–4** (incluye validación visual/accesible de los tres
      presets).
- **Criterio de cierre:** recorrido público con datos reales + E2E 1–4.
  **No cumplido todavía.**

## Fase 5 — Checkout por etapas, pedidos y recupero — `en curso`

Prerrequisito B5.0: carrito persistido en servidor (D31/D32/D33).

- [x] **B5.0 Carrito persistido en servidor** (D31/D32/D33): `Cart`/`CartItem`
      aislados por tienda, identidad por sesión o token anónimo, fusión al
      login, abandono/vencimiento por inactividad. Verificado 2026-10-15 (API
      100/100, storefront 38/38).
- [x] **B5.1 `CheckoutSession` por etapas**: contacto, dirección, envío, pago,
      resumen, validación server-side y expiración; sin `Customer`/`Address`
      normalizados (D34/D35). Verificado 2026-10-15.
- [x] **B5.2a Pedido PENDING**: creación idempotente desde REVIEW, snapshot de
      ítems, evento `order.created`, sin pago (D35). Verificado 2026-10-15.
- [x] **B5.2b Reserva de stock**: reserva física atómica, expiración perezosa,
      liberación al cancelar, anti-sobreventa (D36). Verificado 2026-10-15.
- [x] **B5.2c Revisión de envío y totales**: baseline de envío calculada en
      servidor, bloqueo por `SHIPPING_CHANGED`/`SHIPPING_UNAVAILABLE`, retiro
      sin dirección y UI de totales. Verificado por suite API 204/204 histórica
      y corrida dirigida reservas/pedidos 40/40 del 2026-10-22 sobre base
      candidata. La migración de zonas ya está aplicada en TEST compartido
      (19/19); DEV quedó en 16/16. **E2E de navegador pendiente.**
- [ ] **B5.3 Carritos abandonados**: detección por umbral, token seguro de
      recupero con revalidación, barrido operativo y panel `/abandonados`
      implementados (endpoints, consentimiento, adaptador de log/email
      `none`/`mock`). El scheduler in-process y el despacho asociado existen
      como trabajo local B5.4c-R2 validado DB-free (ver esa sección y «Trabajo
      local no publicado»), aún sin auditar ni publicar; faltan proveedor real
      de email, pruebas E2E de navegador y cerrar la integración publicada del
      despacho automático.
- [ ] **B5.4 Recupero accionable y notificaciones**:
  - [x] **B5.4a Listado y resumen operativo**: endpoints paginados y resumen
        por tienda, filtros, aislamiento tenant/tienda, OWNER/ADMIN, `no-store`,
        sin datos de contacto; UI `/abandonados`. Cubierto por suite API
        678/678 del 2026-12-13; E2E de navegador pendiente.
  - [x] **B5.4b Intento manual, notificación y despacho**: `RecoveryAttempt`,
        `NotificationLog`, migraciones 17–19, consentimiento canónico, claim
        atómico, leases, estados `AMBIGUOUS`/`BLOCKED`, resolución manual,
        auditoría transaccional. **Técnicamente cerrado** el 2026-12-13:
        pruebas PostgreSQL 23/23, unitarias focalizadas 75/75 y suite API
        678/678 en TEST aislado; auditoría independiente APROBADO CON
        OBSERVACIONES. Migraciones 17–19 aplicadas también en TEST compartido
        el 2026-12-16.
  - [ ] **B5.4c Integración de proveedor de email y despacho en producción**: - [x] **R0** (2026-12-13): contrato `EmailProvider` con capacidades,
        configuración `EMAIL_*` validada, separación aceptación/entrega y
        contrato `EmailWebhookPort`. - [x] **R1** (2026-12-14): fuente única de proveedores, guard de
        webhooks, `rawBody` como bytes con timestamp/replay, semántica visible
        de aceptación/entrega, normalización de asunto, clasificación HTTP y
        pruebas DB-free (73/73 API, 18/18 admin; typecheck API/admin OK). - [ ] **R2 (scheduler/reintentos/producción)**: avance local
        **sin commit/auditoría** (ver «Trabajo local no publicado»):
        scheduler in-process apagado por defecto (`ABANDONED_SCHEDULER_*`),
        recuperación de leases vencidos a `AMBIGUOUS`, cursor rotativo,
        idempotencia por carrito, emisión/rotación del token dentro de la
        transacción del despacho con descarte si el envío no llegó, cierre
        coherente de simulación como `FAILED`, bloqueo de notificaciones
        `BLOCKED/NO_CONSENT`, `BLOCKED/CART_NOT_ABANDONED` y
        `BLOCKED/NO_PROVIDER` (con intento `FAILED/FAILED`, sin reintentos
        indefinidos), revalidación bloqueante del carrito con `FOR SHARE` después
        de preparar el enlace y antes de invocar al proveedor, y resolución
        manual visible/operable desde el panel `/abandonados` con auditoría
        transaccional. Validado DB-free en la evidencia previa: 12 archivos
        unitarios API (269 pruebas), typecheck de todos los workspaces. En la
        validación de hardening del 2026-12-17 pasaron 8 suites DB-free API
        (193/193), typecheck API y Prettier sobre los archivos seleccionados.
        El preflight P0 quedó bloqueado antes de conectarse: la URL TEST no
        coincide con el perfil local aislado en host, puerto y usuario; no se
        ejecutó PostgreSQL ni hubo escrituras. La documentación anterior informa
        49/49 y otro reporte cita 50/50; los 193 casos son otra selección, por
        lo que esa discrepancia sigue pendiente de identificar y reproducir.
        La corrección mínima posterior
        dejó de usar el barrido legacy para generar tokens o llamar al puerto
        directo; el barrido ahora registra intentos `SCAN`/notificaciones
        `PENDING` para que el scheduler R2 los autorice y despache. Las suites
        y la auditoría independiente siguen pendientes de cierre.
        Correcciones R5: distinguir token vencido de token usado tras esperar
        locks, validar el lease con hora posterior al lock de NotificationLog y
        documentar que D51 reemplaza el orden histórico de D48; implementadas
        localmente. Harness H1/H2/H3 (D53) mejorado y validado en TEST aislado
        el 2026-12-17: H1 serializa consultas por cliente y verifica el lock de
        control en cada sentencia, con límites TOCTOU documentados; H2
        registra manifiesto explícito por fila, usa identificadores reales y
        bloquea relaciones fuera del run en la limpieza; H3 ejecutó rollbacks y
        concurrencia reales con clientes independientes. Evidencia focalizada:
        5 archivos PostgreSQL 42/42 y H1 9/9 tras la serialización; además
        `tenants` + `storefront-public` + `cart` 41/41. R2/R5 permanecen en
        remediación local, pendientes de auditoría independiente y publicación;
        no están cerrados. Siguen pendientes, por separado, email real/adaptador
        HTTP y dominio verificado; webhook operativo y persistencia/
        reconciliación de eventos; y `DELIVERED` (requiere schema y migración).
        También siguen pendientes reintentos/backoff, supresión, alertas,
        auditoría y publicación.
  - [x] **R3 (backup/restore y validación TEST compartido)**: cerrado y
        publicado el 2026-12-16/17 con evidencia en la sección superior
        (commits `e973697` y `2d88fea`).
- **Criterio de cierre de Fase 5:**
  1. B5.4c cerrado o explícitamente acotado: proveedor real elegido y
     contratado, adaptador HTTP, webhook con firma/persistencia/reconciliación,
     scheduler y reintentos auditados, `DELIVERED` si se requiere, o decisión
     de lanzamiento sin envío real con `none`.
  2. E2E de navegador 5–6 (checkout, pedido, recupero) en verde.
  3. Pruebas anti-manipulación de importes, anti-sobreventa y recupero sin
     duplicados en verde contra PostgreSQL con 23/23 migraciones (las
     migraciones 20–23 solo están aplicadas en el TEST aislado; shared TEST y
     DEV siguen en 19/19 y 16/16 respectivamente).
  4. Suite API completa en verde contra TEST y baseline actualizado.

## Fase 6 — Pagos y ciclo de vida (Mercado Pago, cuenta propia) — `pendiente`

Solo con documentación oficial vigente consultada. `PaymentProvider` con cuenta
propia configurada por variables de entorno (D19; sin OAuth multi-vendedor).
Preferencia con importes server-side, `MockProvider` etiquetado para desarrollo.
Estados **separados** de pedido, pago y envío; confirmación solo por webhook
verificado; idempotencia por `providerEventId` + tolerancia a
duplicados/desorden; conciliación por consulta oficial; reembolsos según
capacidades reales; preparación y despacho de pagados. `MERCADO_PAGO.md` y E2E 7.
Ningún pago real sin confirmación verificable; sin datos de tarjetas en la base.

- [ ] **B6.1** `PaymentProvider`, Mercado Pago cuenta propia por entorno (D19),
      mock etiquetado y `MERCADO_PAGO.md`.
- [ ] **B6.2** Webhooks verificados, idempotencia (`PaymentEvent`), tolerancia a
      duplicados/desorden y conciliación.
- [ ] **B6.3** Estados separados pedido/pago/envío, reembolsos y
      preparación/despacho de pedidos pagados.
- **Bloqueos/decisión del usuario:** cuenta y credenciales de Mercado Pago,
  alcance de reembolsos/cancelaciones, política de confirmación para efectivo y
  transferencias, y documentación oficial vigente.
- **Criterio de cierre:** provider mock/real etiquetado, webhook verificable con
  idempotencia, conciliación, pruebas PostgreSQL de concurrencia/reintentos y
  E2E 7 en verde; sin almacenamiento de datos de tarjeta.

## Fase 7 — Envíos, promociones y panel comercial — `en curso`

Zonas/tarifas manuales, retiro local, cupones y descuentos con reglas,
seguimiento (`SHIPPING.md`); configuración de pagos y envíos por comercio;
plantillas y configuración visual. **Panel comercial**: dashboard (ventas,
pedidos, conversión, carritos abandonados), gestión de pedidos/clientes,
inventario y alertas, reportes por períodos. Cálculos validados en servidor.

- [x] **B7.1 Envíos por zonas y retiro**: zonas manuales, retiro sin dirección,
      administración por tienda, cotización server-side, `/envios`.
      Implementado y probado; el envío gratis está deshabilitado por política
      comercial (D39). Quedan cupones/descuentos, seguimiento y transportistas
      (fuera de alcance actual).
- [x] **B7.2 Configuración y cobertura**: configuración de retiro/tarifas y
      `GET .../shipping/coverage` de solo lectura (B7.2, 2026-11-23; prueba HTTP
      22/22 en TEST aislado 2026-11-25). Cobertura por distancia con Geoapify
      implementada en `4be4182`/`c567cbe`; faltan decisiones comerciales y
      persistencia/auditoría (ver `docs/SHIPPING_DISTANCE.md`). Pagos manuales
      configurables por tienda implementados localmente (D55): efectivo y
      transferencia habilitables, alias/CBU, titular e instrucciones, pantalla
      admin `/pagos`, validación server-side en checkout/pedidos y migración 23
      aplicada solo en TEST aislado. Falta E2E de navegador y auditoría
      independiente.
- [x] **B7.3 Panel comercial y pedidos**:
  - [x] B7.3a listado/detalle de pedidos y B7.3b acciones administrativas
        (cancelar, avanzar estado, confirmar/rechazar transferencias) con roles
        OWNER/ADMIN/STAFF (STAFF solo lectura), lock `FOR UPDATE` e integridad
        de reservas. D55 agregó el registro administrativo del cobro en efectivo
        con confirmación explícita, guarda de estado/medio y evento atómico
        `payment.cash_collected`; verificado en API focalizada y UI admin.
  - [x] B7.3c/d/e búsqueda por cliente, filtros por período, exportación CSV
        (5.000 filas, escape de fórmulas, `no-store`, auditoría
        `order.exported`) y filtros/página en URL.
  - [x] B7.3f reportes operativos por período con `from`/`to` ISO, rango máximo
        90 días, filtro opcional por tienda y página `/reportes`, sin ingresos,
        conversión ni datos personales inventados.
  - [ ] Faltan métricas comerciales aprobadas (ventas/conversión/ticket),
        integración PostgreSQL/E2E específicos, evaluar índices con volumen
        real y completar clientes/alertas/resto del panel.
- [x] **B7 logística, tarifas por reglas y transportistas pendientes (D66)**:
      configuración logística por tienda, motor tarifario en centavos con
      estrategias `FLAT`, `PER_WEIGHT`, `WEIGHT_RANGE` y `VOLUMETRIC`, reglas
      con edición parcial atómica y auditoría, desempate por prioridad y
      antigüedad, credenciales de transportistas cifradas AES-256-GCM y
      seguimiento manual de envíos. Implementado localmente y verificado con
      pruebas focalizadas el 2026-12-25: validation 74/74, storefront 11/78,
      admin 22/132 en serie y API focalizada en TEST aislado (5433; incluye
      allowlist de credenciales y archivos de checkout/order/envíos); typecheck,
      build y Prettier en verde. La migración B7 está aplicada solo en el TEST
      aislado 5433 (24/24 migraciones, 32 tablas); DEV, TEST compartida y PROD
      no se tocaron. El 2026-12-25 se completó la alineación Prisma/SQL de la
      migración de pertenencia `20261225120000_b7_shipping_ownership_constraints`
      y se validó desde cero en PostgreSQL 16.15 aislado y descartable (25/25
      migraciones, 7 FKs compuestas, 4 índices únicos, 7/7 pruebas SQL negativas
      rechazadas, 88/88 tests de integración y guard 9/9, luego 10/10). Esa
      migración no fue aplicada a ningún entorno persistente y no hubo
      despliegue. Las integraciones reales de Andreani y Correo Argentino siguen
      pendientes (adaptadores etiquetados sin red); la suite completa de API y
      el E2E no se ejecutaron en esta validación.
- [ ] **B7.4 Datos comerciales reales y E2E**: cargar tarifas reales, definir
      zonas y ejecutar E2E de navegador con un pedido de prueba alcanzable.
      2026-12-25: decisiones comerciales y geográficas confirmadas e
      incorporadas a `docs/B7_4_COMMERCIAL_SHIPPING.md` y plantillas en
      `docs/templates/`: origen actual con actualización manual; retiro gratuito
      en Lanús; Zona 1 ARS 10.000 (partidos completos de Lanús, Avellaneda,
      Lomas de Zamora y Quilmes); Zona 2 ARS 15.000 (resto del GBA excluyendo
      Zona 1); Zona 3 CABA ARS 10.000 (jurisdicción C separada); Zona 4 interior
      de Buenos Aires a cotizar sin tarifa fija/gratuita/automática ni regla
      FLAT; envío gratis deshabilitado (D39). No están cargadas en base/panel.
      El modelo no tiene campo partido: el checkout usa texto libre con
      igualdad exacta de ciudad y no hay selector/IDs oficiales. El mapeo
      geográfico oficial Georef API v2.0 (consulta 2026-12-25) + INDEC EPH
      aglomerado GBA id 66 (31 partidos) quedó documentado en
      `docs/templates/B7_4_MAPEO_GEOGRAFICO.csv` (938 registros: Zona 1 4
      partidos/35 localidades; Zona 2 27 partidos/234; Zona 3 CABA 49 de
      referencia; Zona 4 104 partidos/620), todo clasificado y sin cargar en
      base/panel. Las claves San Francisco Solano (Z1/Z2) y Loma Verde (Z2/Z4)
      colisionan y no se relevaron prefijos postales (un prefijo de 4 dígitos
      no puede ser cobertura única); no usar zona sólo-provincia B para Zona
      1/Zona 2.
      2026-12-28: A1 y B7.4 implementados localmente en código —Georef por IDs
      con dirección canónica y CABA sin municipio, tarifas fijas Z1–Z3, Z4 solo
      cotización manual (token 256 bits con hash SHA-256 en `#quote=`,
      aceptación explícita, snapshot y consumo atómico al crear el pedido, sin
      reserva previa), selector progresivo Georef y sección de cotizaciones en
      `/envios`—. La migración `20261227120000_manual_shipping_quotes` está
      autorada y NO ejecutada; los tests puros pasaron pero los tests
      PostgreSQL nuevos quedaron autorados y NO ejecutados. B7.4 sigue abierto:
      falta aplicar la migración con autorización y backup, ejecutar tests
      PostgreSQL/E2E, verificar retiro/origen y cargar tarifas/datos comerciales
      reales en un entorno autorizado.
      La migración `20261021130000_shipping_zones` ya está en DEV (16/16) y en
      TEST compartido (19/19). Próximo paso concreto de Fase 7: cerrar B7.4 y,
      tras documentación oficial y credenciales verificadas, definir si se
      habilitan los transportistas reales.
- [ ] **B7.5 (propuesto) — Integración Dropi**: ubicación propuesta en esta fase
      por ser integración de suministro/logística de proveedor, con dependencia
      de Fase 3 (catálogo/inventario), Fase 5 (pedidos y reservas) y del panel
      comercial. Estado actual: **solo objetivo comercial en `AGENTS.md`**, sin
      planificación de detalle, ADR, arquitectura, módulo, schema, endpoints,
      credenciales, pruebas ni integración implementada. Antes de codificar se
      requiere decisión registrada e investigación oficial verificada de
      capacidades de Dropi; si Dropi forma parte del lanzamiento, debe cerrarse
      antes de Fase 9.
- **Decisiones comerciales pendientes:** tarifas reales por zona/método, precios
  de cobertura automática (`SHIPPING_LANUS_PRICE`, `SHIPPING_DISTANCE_PRICE`),
  coordenadas verificadas del origen, número de WhatsApp, clave Geoapify,
  atribución, persistencia/auditoría de cobertura, cupones/descuentos,
  integración real de transportistas, seguimiento externo y definición de
  métricas de venta/conversión.
- **Criterio de cierre:** migraciones aplicadas y verificadas, tarifas y reglas
  comerciales reales cargadas, cupones/descuentos y seguimiento implementados o
  fuera de alcance aprobados, panel comercial completo con pruebas PostgreSQL y
  E2E de navegador en verde; Dropi definido (implementado o explícitamente
  fuera del lanzamiento).

## Fase 8 — Administración (alcance reducido) — `en curso`

Diferido lo SaaS (planes, onboarding masivo, panel global complejo). Solo lo que
pida el negocio: gestión de usuarios del equipo y auditoría visible.

- [x] **B8.1 Auditoría visible**: `GET /tenants/:tenantId/audit` y página
      `/auditoria` para OWNER/ADMIN, filtro exacto por acción y período ISO,
      paginación estable por `createdAt` + `id`, actor/IP/entidad/metadatos,
      `no-store`, sin eventos globales sin tenant.
- [x] **B8.1 Gestión de equipo**: listado, alta, cambio de rol y baja de
      membresías; solo OWNER muta, ADMIN lista; protección de OWNER y membresía
      propia (`422`); auditoría de cambios de rol/revocación; página `/equipo`.
- [x] **B8.1 Transferencia de propiedad y exportación de auditoría**:
      transferencia OWNER→ADMIN atómica con confirmación por email, guardas de
      rol y auditoría `membership.ownership_transferred`; exportación CSV de
      auditoría con filtros, tope 5000, escape de fórmulas, `no-store` y evento
      `audit.exported`.
- [x] **B8.1-R2 Unicidad estructural de OWNER**: índice único parcial
      `memberships_one_owner_per_tenant`, roles asignables sin `OWNER`,
      `ensureTenantOwner` con `FOR UPDATE`, lookup normalizado y manejo de
      ambigüedad; migración aplicada en TEST compartido (19/19) y cubierta por
      la suite API 678/678 del 2026-12-13 (TEST aislado). DEV sigue en 16/16
      según última evidencia.
- [x] **B8.1-R3 «Al menos un OWNER»**: implementado localmente con triggers de
      constraint diferidos (D54, opción b de D45): `tenants_require_owner` y
      `memberships_require_tenant_owner` rechazan al commit un tenant sin
      OWNER, la eliminación/degradación del último OWNER y permiten la creación
      atómica tenant+OWNER y el borrado en cascada completo. Migraciones 21–22
      aplicadas solo en TEST aislado (22/22); pruebas PostgreSQL focalizadas
      108/108, membresías 34/34 y suite API completa 811/811 en verde. Sin
      commit ni auditoría independiente; shared TEST/DEV/PROD sin migrar.
- [ ] **Retención de auditoría**, re-verificación de aislamiento y **E2E 9**
      (acceso cruzado debe fallar).
- **Criterio de cierre:** B8.1-R3 ya decidido e implementado (sin migrar fuera
  del TEST aislado), retención definida, suite de aislamiento y E2E 9 en verde.

## Fase 9 — Endurecimiento y lanzamiento de la tienda — `pendiente`

Seguridad, rendimiento, accesibilidad, SEO, backups probados con copia externa,
despliegue, monitoreo, `SECURITY.md`/`DEPLOYMENT.md`/`TESTING.md`/`OPERATIONS.md`
completos y checklist de lanzamiento. E2E 10 (CSV válido/inválido).

- [x] Backups y restauración aislada verificados localmente para TEST
      compartido (R3, 2026-12-16): dump, evidencia SHA-256, restauración en base
      descartable y comparación de 26 secciones. No reemplaza la copia externa,
      retención ni la prueba de recuperación ante fallo de producción.
- [ ] Definir entorno productivo y runbook; copia externa/offsite, retención y
      restauración de producción; monitoreo/alertas y apagado ordenado.
- [ ] Decidir RLS como defensa en profundidad, política de retención de
      auditoría, rotación de secretos y revisión de dependencias. Estado de
      `npm audit` (D57/D58): quedan **3 high / 0 critical** en producción
      (`prisma`/`@prisma/config`/`effect`) y **6 avisos** en el audit completo
      (2 critical dev `vitest`/`tinypool`, 3 high, 1 moderate); las
      correcciones automáticas exigen `prisma@6.12.0` o `vitest@4.1.12`,
      upgrades mayores no aplicados. Pendiente alinear `prisma` CLI/generado
      7.10.1 con `@prisma/client`/`@prisma/adapter-pg` 7.10.0 antes del
      release.
- [ ] Completar documentación operativa y seguridad, SEO/accesibilidad y
      rendimiento; E2E 1–10; checklist de lanzamiento.
- **Criterio de cierre:** todos los controles documentados y verificados,
  despliegue reproducible, monitoreo activo, backup externo restaurado en
  prueba y E2E completos en verde. **No cumplido.**

## Post-lanzamiento tienda (fuera del lanzamiento)

- **Servicios profesionales**: presentación de marca, catálogo de servicios,
  portfolio, formularios de consulta/presupuesto, gestión de contactos y
  oportunidades. Modelo separado del de producto/pedido (D18).
- **Futuro SaaS**: facturación recurrente, onboarding masivo, OAuth
  multi-vendedor de Mercado Pago, panel global complejo, dominios
  personalizados, logística avanzada, PDF/OCR/IA. Requieren diseño propio.

## Decisiones pendientes que requieren intervención del usuario

1. **Proveedor de email:** elegir y contratar proveedor, aprobar costo,
   configurar dominio/SPF/DKIM/DMARC y remitente; definir reintentos/backoff,
   supresión y alertas; aprobar schema/migración para `DELIVERED` si se quiere
   entrega confirmada.
2. **Pagos:** cuenta/credenciales de Mercado Pago, alcance de reembolsos y
   cancelaciones, política de cobro en efectivo/transferencias y tratamiento de
   reservas con vencimiento parcial (hoy bloquea confirmación y deja el pedido
   pendiente).
3. **Envíos y Geoapify:** tarifas reales por zona/método, `SHIPPING_LANUS_PRICE`,
   `SHIPPING_DISTANCE_PRICE`, coordenadas verificadas del origen, número de
   WhatsApp, API key de Geoapify, atribución, y aprobar o descartar la
   migración propuesta de persistencia/caché/auditoría.
4. **Lanzamiento y operación:** definir PROD/runbook, copia externa y retención
   de backups, monitoreo, política de retención de auditoría y decisión sobre
   RLS.
5. **Dropi:** alcance comercial (¿bloqueante del lanzamiento?), investigación
   oficial de API/capacidades y decisión registrada antes de cualquier código.
6. **Promociones y métricas:** reglas de cupones/descuentos, definición de
   ventas/conversión/ticket promedio y validación visual/E2E de los presets de
   theming 4b (D52), ya implementados localmente.
   (B8.1-R3 quedó resuelto en D54 con triggers diferidos; ya no requiere
   decisión de arquitectura, solo migración autorizada por entorno.)

## Orden lógico recomendado de ejecución

1. **Publicar y auditar los cambios locales**: theming 4b + migración 20,
   B8.1-R3 + migraciones 21–22, harness H1–H3 y scheduler R2 (revisión del diff
   y commit por grupos; no ejecutar operaciones de base sobre shared
   TEST/DEV/PROD).
2. **Completar B5.4c:** decisión del proveedor, adaptador real, webhook con
   firma/persistencia/reconciliación, scheduler/reintentos auditados y estado de
   entrega si se aprueba migración. Publicar y auditar el scheduler local solo
   después de revisión independiente.
3. **Cerrar Fase 5:** E2E 5–6, suite API completa contra TEST con 19/19,
   anti-sobreventa/anti-manipulación/recupero sin duplicados y decisión sobre
   reservas parciales/cobro pendiente.
4. **Fase 6 Pagos:** Mercado Pago con cuenta propia, webhooks verificados,
   idempotencia, conciliación, reembolsos y E2E 7; depende de pedidos y
   notificaciones estables.
5. **Cerrar Fase 7:** tarifas reales y configuración Geoapify, cupones,
   seguimiento, panel comercial y E2E; decidir y, si corresponde, diseñar e
   implementar Dropi como B7.5 con ADR previo.
6. **Cerrar Fase 8:** B8.1-R3 ya está implementado localmente; faltan retención
   de auditoría y E2E 9.
7. **Fase 9:** endurecimiento, copia externa/restauración de producción,
   documentación operativa, monitoreo, E2E 1–10 y checklist de lanzamiento.

## Trabajo local no publicado (fuera de cierres)

El árbol de trabajo al 2026-12-17 contiene cambios preexistentes que no forman
parte de `2d88fea` ni de los cierres publicados y no deben incluirse por
accidente en un commit de documentación:

> **Actualización 2026-12-21 (D63):** este trabajo local fue separado y
> consolidado en commits locales (D52, D53+D54, D55+D56, P2028, R2/R5, D57+D59,
> gobernanza, estabilización y documentación), **sin push**. Las descripciones
> históricas de abajo se conservan como registro de su fecha; hashes y
> verificaciones reales están en `docs/PROGRESS.md`.
>
> **Actualización 2026-12-25 (B7/D66):** el bloque de envíos (logística,
> tarifas por reglas, transportistas pendientes, seguimiento manual y allowlist
> de credenciales) quedó en commits locales B7, **sin push**; B7 es local, la
> migración 24 sigue aplicada solo en el TEST aislado 5433 y la migración de
> constraints de propiedad B7 fue alineada con Prisma y validada únicamente en
> un PostgreSQL 16.15 aislado y descartable (25/25, 7 FKs compuestas, 4 índices
> únicos, 88/88 integración), sin aplicarse a DEV, TEST compartida, PROD ni 5433
> y sin despliegue. B7.4 (tarifas/zonas comerciales reales), las integraciones
> reales de Andreani y Correo Argentino, etiquetas/webhooks/sincronización
> automática, la suite completa de API y el E2E siguen pendientes.
>
> **Actualización 2026-12-28 (A1/B7.4):** A1 (matriz central pedido–envío) y
> B7.4 (Georef por IDs, tarifas fijas Z1–Z3, cotización manual Z4 con token
> hash/aceptación/consumo atómico y selector admin) están implementados
> localmente en la rama `claude-audit/b7-review`, sin commit ni push. La
> migración `20261227120000_manual_shipping_quotes` está autorada y NO
> ejecutada; la validación cubre tests unitarios puros/typecheck, mientras que
> los tests PostgreSQL nuevos y el E2E están pendientes de ejecución/autorización.

- Modificados locales preexistentes: `.env.example`, `.opencode/agents/auditor.md`,
  `.opencode/agents/explorador.md`, `.opencode/agents/rapido.md`,
  `apps/api/src/config/env.ts`, `apps/api/src/index.ts`,
  `apps/api/src/modules/abandoned/notification-dispatch-repository.ts`,
  `apps/api/src/modules/abandoned/notification-dispatch.ts`,
  `apps/api/src/modules/storefront/cart-service.ts`,
  `apps/api/tests/notification-dispatch-unit.test.ts`.
- Untracked preexistentes: `.opencode/agents/revisor-qwen.md`,
  `apps/api/src/modules/abandoned/notification-scheduler.ts`,
  `apps/api/tests/abandoned-scheduler-unit.test.ts`.
- Ampliación local 2026-12-17 sobre ese trabajo: `apps/admin/src/lib/resources.ts`,
  `apps/admin/src/pages/AbandonedPage.tsx`, `apps/admin/src/pages/AbandonedPage.test.tsx`,
  `apps/api/src/modules/abandoned/service.ts` (barrido integrado con R2),
  `apps/api/src/modules/notifications/unconfigured-provider.ts` (comentario),
  `apps/api/tests/notification-dispatch-repository-unit.test.ts`,
  `apps/api/tests/notification-dispatch-unit.test.ts`,
  `apps/api/tests/abandon-token.test.ts` y `docs/ROADMAP.md`.
- El scheduler local corresponde a trabajo B5.4c-R2 en curso (apagado por
  defecto); no está auditado, no fue ejecutado en la evidencia R3 y no modifica
  el estado publicado de B5.4c. Las validaciones focalizadas PostgreSQL del
  2026-12-17 (42/42 H1–H3; 41/41 tenants/storefront/cart; ver D53) no
  sustituyen la suite completa ni la auditoría independiente.
  El barrido administrativo ya no emite tokens ni llama al puerto directo; crea
  un `RecoveryAttempt` `SCAN` y una `NotificationLog PENDING`, consumibles por
  el mismo despacho/scheduler R2.
- **Ampliación local 2026-12-17 (cierre de sesión):**
  - Theming 4b (D52): `packages/validation/src/index.ts` y sus tests,
    `prisma/schema.prisma`, `prisma/migrations/20261218120000_store_theme_preset/`,
    `apps/api/src/modules/storefront/{repository,service}.ts`,
    `apps/api/src/modules/tenants/{repository,service}.ts`,
    `apps/api/tests/{tenants,storefront-public}.test.ts`,
    `apps/admin/src/lib/resources.ts`, `apps/admin/src/App.tsx`,
    `apps/admin/src/components/Layout.tsx`,
    `apps/admin/src/pages/AppearancePage.tsx` (+ test),
    `apps/storefront/src/lib/api.ts`,
    `apps/storefront/src/components/Layout.tsx` (+ test),
    `apps/storefront/src/index.css`.
  - Harness y tests H1–H3 (D53): `apps/api/src/lib/test-db-harness.ts`,
    `apps/api/tests/{test-db-pool.ts,test-db-pool-postgres.test.ts,test-fixtures.ts,test-fixtures-unit.test.ts,global-setup.ts,helpers.ts,setup.ts,test-db.ts,test-db-guard.test.ts}`,
    scripts de `apps/api/scripts/`, ajustes de suites (`auth`, `cart`,
    `notification-scheduler-postgres`, `recovery-token-postgres`,
    `notification-dispatch-postgres`, `cart-lock.ts`, `notification-scheduler.ts`,
    `cart-service.ts` y otros tests de aislamiento/limpieza).
  - Documentación: `docs/DECISIONS.md` (D52/D53), `docs/ROADMAP.md`,
    `docs/TEST_ENV_MIGRATION_16.md`, `docs/PROGRESS.md`.
  - Estado local sin commit ni auditoría independiente. La migración 20 está
    aplicada solo en TEST aislado (20/20 en ese momento); shared TEST, DEV y
    PROD no se tocaron.
- **Ampliación local 2026-12-19 (B8.1-R3, D54):**
  - `prisma/migrations/20261219120000_membership_requires_owner/` y
    `prisma/migrations/20261219130000_fix_owner_trigger_function/`.
  - `apps/api/src/lib/membership-invariants.ts` (nombres de triggers),
    `apps/api/tests/global-setup.ts` (esperado 22 migraciones / 27 tablas),
    `apps/api/tests/test-fixtures.ts` (allowlist de triggers verificados en
    limpieza), `apps/api/tests/helpers.ts` (fixtures de tenant con OWNER y de
    tenant legado sin OWNER), `apps/api/tests/membership-owner-invariant.test.ts`
    (pruebas B8.1-R3), y adaptaciones de fixtures en suites PostgreSQL.
  - `docs/DECISIONS.md` (D45 actualizado y D54), `docs/ROADMAP.md`,
    `docs/PROGRESS.md`, `docs/BACKLOG.md`, `docs/TEST_ENV_MIGRATION_16.md`.
  - Migraciones 21–22 aplicadas solo en TEST aislado (22/22, 27 tablas);
    shared TEST/DEV/PROD no se tocaron. Sin commit ni auditoría independiente.
- **Ampliación local 2026-12-19 (D55 — pagos manuales y cobro en efectivo):**
  - `prisma/schema.prisma` (`StorePaymentConfig`), migración
    `20261219140000_store_payment_settings` y `prisma generate`; `global-setup`
    y fixtures adaptados a 23 migraciones / 28 tablas.
  - `packages/validation/src/index.ts` y tests;
    `apps/api/src/modules/payments/*`, montaje en `app.ts`; configuración
    pública de pagos en `storefront` (`payment-config.ts`, checkout, pedidos) y
    `apps/api/tests/{payments-admin,checkout-view,checkout,order}.test.ts`.
  - Cobro en efectivo en `apps/api/src/modules/admin-orders/*` y panel
    `OrderActionsPanel.tsx`; `apps/admin` suma `PaymentSettingsPage`, ruta
    `/pagos`, enlace y tests; `apps/storefront` actualiza checkout/pedido y
    tests.
  - `docs/DECISIONS.md` (D55), `docs/ROADMAP.md`, `docs/PROGRESS.md`,
    `docs/BACKLOG.md`.
  - Migración 23 aplicada solo en TEST aislado (23/23, 28 tablas); shared
    TEST/DEV/PROD no se tocaron. Sin commit ni auditoría independiente.
- **Ampliación local 2026-12-20 (D56 - readiness, guarda de producción y correcciones de auditoría D55):**
  - `packages/shared/src/index.ts` (`HealthResponse`/`ReadinessResponse`),
    `packages/validation/src/index.ts` (`readinessResponseSchema`) y tests;
    `apps/api/src/routes/health.ts` (liveness sin espera a la base con último
    estado conocido; readiness con timeout de 2 s), `apps/api/src/lib/prisma.ts`
    (`DB_HEALTH_TIMEOUT_MS`, `connectionTimeoutMillis` 5 s y timeout en
    `checkDatabase`), `apps/api/src/config/production.ts`
    (`assertProductionConfigReady` con detección robusta de hosts locales/IPv6)
    y `apps/api/src/index.ts`.
  - Correcciones de auditoría D55: actualización de pagos transaccional con
    `FOR UPDATE` e `insertAuditTx` (`apps/api/src/modules/payments/*`);
    serialización con `FOR SHARE` sobre `stores` en checkout y pedidos
    (`apps/api/src/modules/storefront/{payment-config,checkout-service,order-service}.ts`);
    etiqueta `payment.cash_collected` en `apps/admin/src/lib/order-display.ts`.
  - Pruebas: `apps/api/tests/{health,production-config,payments-admin}.test.ts`
    y `apps/admin/src/lib/order-display.test.ts`; evidencia verificada en
    `docs/PROGRESS.md` (suite completa API 841/841 en TEST aislado; admin
    122/122 en serie; storefront 78/78; validación 68/68).
  - `docs/DECISIONS.md` (D56), `docs/PROGRESS.md`, `docs/ROADMAP.md`,
    `docs/BACKLOG.md`, `docs/LAUNCH_CHECKLIST.md`, `docs/DEPLOYMENT.md`,
    `docs/OPERATIONS.md`, `docs/SECURITY.md`.
  - Sin migraciones nuevas (la 23 sigue solo en TEST aislado); shared
    TEST/DEV/PROD no se tocaron. Sin commit, E2E ni auditoría independiente.
- **Ampliación local 2026-12-20 (D57 - endurecimiento de dependencias con `npm audit`):**
  - Solo `package-lock.json` y `node_modules` (sin cambios en `package.json`,
    schema ni migraciones): `npm audit fix --omit=dev` y `npm audit fix` sin
    `--force`; parcheados `multer` 2.5.0, `react-router`/`react-router-dom`
    7.18.8, `prisma` CLI y cliente generado 7.10.1 mientras `@prisma/client` y
    `@prisma/adapter-pg` quedaron 7.10.0 (D58), `body-parser` 2.4.0, `cross-spawn`
    7.1.2, `deepmerge-ts` 8.0.2, `fast-uri` 3.1.9, `mysql2` 3.24.4, `vite`
    7.3.8, `ws` 8.23.4 y `semver` 6.3.2, entre otros.
  - Riesgo residual documentado en `docs/DECISIONS.md` (D57): `npm audit
--omit=dev` 3 high / 0 critical (`prisma`/`effect`) y audit completo 6
    (2 critical dev `vitest`/`tinypool`, 3 high, 1 moderate); las correcciones
    automáticas restantes requieren `--force`/upgrades mayores no aplicados.
  - Evidencia: typecheck 5 workspaces; validación 68/68; storefront 11/78;
    admin en serie 20/122 (focalizadas de fallas previas 26/26); `checkout`
    focalizada 24/24; suite completa de API en TEST aislado **57 archivos /
    841 tests** en verde (715,82 s) tras la actualización. Sin E2E, auditoría
    independiente, commit ni cambios en shared TEST/DEV/PROD.
- **Ampliación local 2026-12-21 (D58 - cierre de observaciones D56/D57):**
  - Solo documentación (`.env.example`, `DEPLOYMENT`, `OPERATIONS`, `DECISIONS`,
    `PROGRESS`, `BACKLOG`, `ROADMAP`, `SECURITY`, `LAUNCH_CHECKLIST`) y pruebas
    de concurrencia en `apps/api/tests/payments-admin.test.ts`; sin cambios de
    código de producción, schema, migraciones, `package.json` ni lockfile.
  - Documentación unificada de `EMAIL_PROVIDER=none` (creación
    `PENDING/NO_PROVIDER`, scheduler omite la vuelta, despacho
    `BLOCKED/NO_PROVIDER` + intento `FAILED/FAILED`) y de hosts locales
    rechazados en producción (`localhost`, `*.localhost`, `127.0.0.0/8`,
    `0.0.0.0`, `::`, `::1`, IPv4 mapeada/compatible).
  - Tres pruebas nuevas inversas contra PostgreSQL real del TEST aislado:
    checkout `PAYMENT`, checkout `REVIEW` y creación del pedido esperan en
    `FOR SHARE` sobre `stores` mientras un `PUT` de pagos mantiene `FOR UPDATE`;
    al liberar, `PUT` 200 y la operación pública 422
    `PAYMENT_METHOD_UNAVAILABLE`. Evidencia en `docs/PROGRESS.md` (D58).
  - Conclusión Prisma: `prisma@7.10.1` (CLI/generado) vs
    `@prisma/client@7.10.0`/`@prisma/adapter-pg@7.10.0` es una desalineación de
    parche no soportada oficialmente; pendiente alinear los tres paquetes con
    autorización, lockfile y `prisma generate`. Residual `npm audit` vigente:
    3 high / 0 critical en producción (`prisma`/`effect`) y 6 avisos completos
    (2 critical dev `vitest`/`tinypool`, 3 high, 1 moderate).
  - Sin E2E, auditoría independiente, segunda lectura ni commit; shared
    TEST/DEV/PROD no se tocaron. Producción no está lista ni verificada.
