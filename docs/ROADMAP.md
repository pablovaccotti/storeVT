# Roadmap por fases

Leyenda de estado: `pendiente` · `en curso` · `verificada` (solo con pruebas
ejecutadas y criterio de salida cumplido).

> **Pivote 2026-10-14 (D18)**: el objetivo inmediato es el sistema del negocio
> propio (marca única: tienda de electrodomésticos primero, servicios
> profesionales después). Se conserva la arquitectura modular y el aislamiento
> por tenant, pero **no** se desarrollan para el lanzamiento facturación SaaS,
> onboarding masivo, OAuth multi-vendedor ni panel global complejo.

> **Estado real 2026-10-21 (envíos por zonas)**: Fases 0 y 1 verificadas. Fase 2
> en curso (2d pendiente). Fase 3 verificada en sus incrementos 3a–3e. Fase 4 en
> curso: 4a verificada y 4b pendiente. Fase 5 en curso: B5.0/B5.1/B5.2a/B5.2b
> verificados; B5.2c implementado y verificado por suite API 204/204 en base
> aislada; B5.3 parcial (endpoints, barrido operativo y panel `/abandonados`
> implementados; faltan scheduler, proveedor real de email y E2E); B5.4 en
> curso (B5.4a y B5.4b-R1 implementados con tests unitarios; faltan integración
> PostgreSQL, E2E, aplicar la migración y el proveedor real). Fase 6
> pendiente; Fase 7 en curso (B7.1/B7.2 parciales con prueba de cobertura de
> solo lectura; B7.3a/B7.3b/B7.3c-d-e implementados y pendientes de prueba de
> integración; dashboard con pedidos reales y sin métricas de venta inventadas).
> Fase 8 en curso con auditoría y gestión de equipo implementadas; Fase 9
> pendiente.
> DEV y TEST compartida: **15/15 migraciones aplicadas, 0 pendientes, 0
> fallidas, 23 tablas**. El TEST aislado de `docker-compose.test.yml` (5433)
> quedó **16/16, 25 tablas**, con la migración
> `20261021130000_shipping_zones` aplicada y verificada por preflight 13/13 y
> suites HTTP **22/22** el 2026-11-25. Suite API completa 204/204
> (histórica); corrida dirigida de reservas y pedidos **40/40** el 2026-10-22.
> Admin 24/24; storefront 58/58. El E2E de navegador sigue pendiente.
> Actualización 2026-11-18: admin **64/64** y storefront **62/62**; la suite
> API completa sigue siendo histórica y no se reejecutó.
> Actualización 2026-11-23: admin **73/73**, validation **49/49** y corrida
> dirigida API **22/22**; cobertura de envíos (B7.2) y gestión de equipo (B8.1)
> implementadas sin migración. PostgreSQL y E2E siguen pendientes.
> Actualización 2026-11-25: migración 16 aplicada en el TEST aislado y, tras la
> ventana autorizada, también en **DEV (16/16, 25 tablas)** con el commit
> `89aa6f5`; la TEST compartida sigue en 15/15. Smoke tests de DEV **30/30**
> (admin, envíos, storefront y checkout con entrega). El E2E de navegador sigue
> pendiente.
> Actualización 2026-11-30: B5.3 recupero de abandonados implementado en código
> (endpoints, barrido operativo, consentimiento y adaptador de log) sin
> migración; tests/typecheck y E2E no ejecutados en esa sesión.
>
> Actualización 2026-12-01: revisión estática de B5.3 y B8.1; se corrigió el
> consumo transaccional de tokens para carritos de usuario, el enlace no se
> registra fuera de desarrollo y el CSV quedó más protegido ante fórmulas con
> espacios o caracteres de control. No se ejecutaron verificación, migraciones,
> conexiones a bases ni tests.
>
> Actualización 2026-12-02: B5.4b-R1 implementado con `RecoveryAttempt` y
> `NotificationLog`, migración aditiva creada y **no ejecutada**, endpoints de
> intento manual/historial y UI `/abandonados`. R1 no envía emails: las
> notificaciones quedan `PENDING`/`NO_PROVIDER`. Tests unitarios API 17/17
> (42/42 focalizados), validation 62/62, admin 17/17 focalizado y 106/106
> completo; typecheck limpio. Integración PostgreSQL, E2E y proveedor real
> siguen pendientes.
>
> Actualización 2026-12-04: B5.4b-R2 agrega la infraestructura de email
> independiente del proveedor (puerto, mock, no configurado, plantilla) y el
> despacho de notificaciones con reclamo atómico `PENDING → SENDING`, estados
> `SENDING`/`SENT` y unicidad `(attemptId, type)`. La migración aditiva se
> actualizó y sigue **no ejecutada**; no hay proveedor real, envío efectivo,
> scheduler, reintentos ni webhooks. Tests nuevos sin DB 41/41, regresión
> focalizada 121/121, admin 106/106 y validation 62/62; typecheck limpio.
> Comparación y recomendación de proveedores en `docs/EMAIL_PROVIDERS.md`.
>
> Remediación 2026-12-04: la revocación de consentimiento y la autorización
> final del despacho comparten el mismo `SELECT ... FOR UPDATE` sobre las
> sesiones del carrito; el consentimiento se revalida bajo el lock justo antes
> del envío. El contrato externo distingue `SENT_CONFIRMED`,
> `REJECTED_CONFIRMED`, `OUTCOME_UNKNOWN` y `NOT_CONFIGURED`; se agregan
> `AMBIGUOUS` y `BLOCKED`, la idempotencia se deriva del id persistente de
> `NotificationLog` y se prepara reconciliación sin reenvío. La migración y las
> pruebas PostgreSQL de dos conexiones siguen **sin ejecutarse**.
>
> Remediación 2026-12-04 (R1/R2 rev. 2): el consentimiento se resuelve solo
> desde la única `CheckoutSession` ACTIVE del alcance tenant/tienda/carrito
> (índice parcial `checkout_one_active_per_cart`); las históricas no autorizan
> ni revocan y no se ordena por `updatedAt`. Revocación, reclamo y despacho
> comparten el mismo lock con orden `CheckoutSession → NotificationLog`.
> `SENDING` exige `claimedAt` y `leaseExpiresAt` (CHECK en migración aditiva
> `20261204120000_notification_dispatch_integrity`); un lease nulo/vencido se
> reclasifica como `AMBIGUOUS` sin reenvío. La resolución concurrente devuelve
> `RESOLVED`/`ALREADY_RESOLVED` y existe resolución manual OWNER/ADMIN solo
> `FAILED` con actor, motivo y fecha. La migración, `prisma generate`, los
> tests, el typecheck y las bases siguen **sin ejecutarse**.
>
> **Revisión pre-commit 2026-10-22**: se corrigieron salida del checkout sin
> tarifas, carreras de carga/guardado en admin, regla `price > 0`, ciudad
> inválida, lock de avance y `no-store` en checkout. Reejecutados typecheck y
> suites unitarias/frontend (validation 35/35, API unitarias 43/43, admin
> 27/27, storefront 59/59). La corrida dirigida posterior de reservas y
> pedidos pasó **40/40** (25 + 15) en una sola ejecución contra
> `ecommerce_saas_concurrency_test` (16/16, 25 tablas), sin reintentos; no se
> reejecutó la suite completa (204/204 histórica) ni el E2E. Al 2026-11-25 la
> migración 16 está aplicada en el TEST aislado y en DEV (16/16); la TEST
> compartida conserva 15/15 y 23 tablas.
>
> **Actualización 2026-12-14 (B5.4c-R1)**: se corrigieron las observaciones de
> la auditoría de preparación de email: fuente única de proveedores, guard de
> webhooks, `rawBody` como bytes con política de timestamp/replay, semántica
> visible aceptación/entrega y pruebas DB-free del arranque y la reconciliación.
> No se agregó proveedor real, envíos, webhooks operativos, migraciones ni el
> estado `DELIVERED` (requiere schema/migración).

## Fase 0 — Auditoría y planificación — `verificada` (2026-10-14)

- [x] Inspección del directorio (vacío, documentado en `PROJECT_AUDIT.md`).
- [x] Arquitectura, decisiones, backlog y reglas de trabajo iniciales.
- Criterio de salida: documentos completos y plan ejecutable. Cumplido.

## Fase 1 — Base del proyecto — `verificada` (2026-10-14)

- [x] Monorepo npm workspaces + TypeScript base.
- [x] `apps/api` (Express 5, `/api/v1/health`, errores centralizados, logs).
- [x] PostgreSQL vía Docker Compose + Prisma 7 (`prisma.config.ts`, schema
      fundacional, migración inicial).
- [x] `.env.example`, `docker-compose.yml`, CI mínimo.
- [x] Frontends: placeholders documentados (se andamian en Fases 4/8).
- Criterio de salida: `npm install` OK, DB levanta, migraciones aplican,
  health responde, typecheck + tests en verde. **Cumplido y verificado**
  (ver `docs/PROGRESS.md` 2026-10-14).

## Fase 2 — Identidad y aislamiento multi-tenant — `en curso` (2a–2c verificadas)

Incrementos:

- [x] **2a. Auth base**: registro/login/logout, hash scrypt, sesiones en DB +
      cookie segura, CSRF ligado a sesión, `requireAuth`,
      `AuditLog`, rate-limit en auth. Criterio: suite auth en verde con DB.
      (Verificado 2026-10-14.)
- [x] **2b. Tenant y roles**: `requireTenant`/`requireRole`, CRUD Tenant/Store
      básico + membresías. Incluye seed del tenant del negocio + usuario OWNER
      (D22). Sin esto no hay catálogo con alcance (bloquea Fase 3).
      (Verificado 2026-10-14.)
- [x] **2c. Aislamiento**: suite que prueba que el tenant A no lee ni modifica
      datos de B (debe-fallar cruzado). Aunque se opere un solo tenant, el
      aislamiento queda verificado para el futuro. (Verificado 2026-10-14.)
- [ ] **2d. Recuperación y verificación de email**: con proveedor real o
      documentado como pendiente (requiere decisión del proveedor).
- Criterio de salida: tests de aislamiento + `docs/SECURITY.md` completo.

## Fase 3 — Catálogo e inventario (tienda propia) — `verificada` (2026-10-15)

- [x] **3a. Categorías**: CRUD con alcance por tenant, subcategorías
      (`parentId`), slug único por tenant, anti-ciclos, borrado bloqueado con
      hijas, roles OWNER/ADMIN, aislamiento verificado.
      (Verificado 2026-10-14.)
- [x] **3b. Productos**: crear/consultar/editar/eliminar con variantes
      (SKU único por tenant, precio fuente única, stock por variante),
      imágenes locales validadas, categorías, búsqueda/filtros/orden/
      paginación server-side, aislamiento verificado. Sin datos inventados.
      (Verificado 2026-10-14.)
- [x] **3c. Stock**: movimientos auditables, ajustes atómicos con motivo,
      alertas de sin/bajo stock, anti-sobreventa e idempotencia.
      (Verificado 2026-10-14.)
- [x] **3d. Importación CSV**: preview sin persistir, confirmación atómica
      con reclamo optimista, sin sobrescritura, stock vía movimientos,
      documentado en `docs/IMPORT_CSV.md`. (Verificado 2026-10-14.)
- [x] **3e. Panel admin**: `apps/admin` (React + Vite) con resumen,
      productos, categorías, inventario e importación consumiendo la API real,
      tests de componentes y flujos. (Verificado 2026-10-15.)
- Criterio: catálogo persistido y probado vía API, sin datos inventados.
  **Cumplido** con las suites de catálogo/stock/importación y el panel admin
  (ver `docs/PROGRESS.md`, sesiones 12–20).

## Fase 4 — Web pública: tienda — `en curso` (4a verificada; 4b pendiente)

`apps/storefront` como web de marca única (área Tienda; el área Servicios
llega en fase posterior): home, catálogo, búsqueda, filtros, ficha, theming.
El carrito persistente en servidor y el checkout se desarrollaron en la Fase 5.

- [x] **4a. Catálogo público y carrito local**: endpoints públicos por slug
      (`store`, `categories`, `products`, `cart/validate`, sin auth, solo
      publicados), `apps/storefront` (inicio, catálogo con búsqueda/filtros/
      orden/paginación, ficha con variantes, carrito en `localStorage` solo
      con ids+cantidades y revalidación server-side). El checkout posterior se
      implementó en B5.1.
      (Verificado 2026-10-15.)
- [ ] **4b. Theming** por tienda (lista controlada).
- Criterio: recorrido público con datos reales + E2E 1–4. **No cumplido
  todavía**: no hay E2E de navegador.

## Fase 5 — Checkout por etapas, pedidos y recupero — `en curso`

Prerrequisito B5.0: carrito persistido en servidor (D31/D32/D33).
Estado 2026-10-21 (envíos por zonas): B5.0/B5.1/B5.2a/B5.2b verificados. B5.2c
(revisión del importe de envío, retiro/entrega y UI de totales) fue verificado
por la suite API 204/204 histórica contra una base aislada con 16/16
migraciones; el E2E de navegador sigue pendiente. El 2026-10-22 se reejecutó la
suite dirigida de reservas y pedidos: **40/40** (25 + 15) en una sola corrida
contra una base candidata con 16/16 migraciones; la suite completa y el E2E
siguen pendientes. B5.3 (carritos abandonados) ya tiene endpoints de recupero,

> barrido operativo con consentimiento, notificación por adaptador de log y
> página `/abandonados` para ejecutar el barrido; el scheduler, el proveedor real
> de email y el E2E siguen pendientes. B5.4a (listado paginado y resumen
> operativo por tienda, con filtros, aislamiento tenant/tienda y sin datos de
> contacto) está implementado con tests unitarios; su integración PostgreSQL y
> el E2E están pendientes. B5.4b-R1 (trazabilidad de intentos y notificaciones,
> consentimiento y acción manual con historial) está implementado con tests
> unitarios; su migración aditiva fue creada pero **no ejecutada**, y quedan
> pendientes la integración PostgreSQL, el E2E, el proveedor real de email y el
> scheduler de R2/R3. B5.4b-R2 deja listo el puerto de email y el despachador
> con claim atómico, pero la elección/contratación del proveedor, el adaptador
> real, los webhooks y la aplicación de la migración siguen pendientes.
> Remediación 2026-12-04: el reclamo revalida consentimiento, el resultado
> interno se persiste conjuntamente, `SENDING` tiene lease y los logs no
> contienen URLs ni tokens. Las pruebas PostgreSQL quedan preparadas y no
> ejecutadas. Actualización 2026-12-13: las pruebas PostgreSQL de B5.4b
> (23/23), las unitarias focalizadas (75/75) y el typecheck de API se
> ejecutaron sobre la base TEST aislada; las migraciones 17-19 quedaron
> aplicadas solo en TEST (19/19). La auditoría independiente emitió APROBADO
> CON OBSERVACIONES y B5.4b quedó técnicamente cerrado. Los 8 fallos
> preexistentes de la suite se corrigieron el 2026-12-13 (suite API completa
> 678/678 en 50 archivos). La migración sigue sin aplicarse en DEV/PROD.
> B5.4c-R0 (2026-12-13) dejó preparado el contrato de proveedor con capacidades,
> la configuración de email validada al arranque, la separación entre aceptación
> y entrega y el contrato de webhooks; sigue sin haber proveedor real, envíos,
> scheduler ni reintentos.

Checkout en 5 pasos con validación server-side y progreso persistente
(`CheckoutSession` con token seguro asociado a carrito/comprador/pedido):

1. Contacto del comprador. 2. Retiro sin dirección o dirección de entrega. 3. Método de envío +
   costo calculado en servidor. 4. Método de pago. 5. Resumen final
   (productos, cantidades, descuentos, envío, total) y confirmación.

- Pedido en estado pendiente al iniciar el pago; reserva/expiración/
  liberación de stock; cancelación; historial de cambios.
- **Carritos abandonados**: detección por umbral configurable (defecto 24 h),
  exclusión de convertidos y de pagos pendientes en verificación, enlace de
  recuperación seguro con revalidación, panel con métricas y acciones,
  registro de intentos/conversiones, notificaciones con consentimiento
  (email primero; WhatsApp futuro).
- Criterio: E2E 5–6, pruebas anti-manipulación de importes, anti-sobreventa
  y de recupero sin duplicados.

## Fase 6 — Pagos y ciclo de vida (Mercado Pago, cuenta propia) — `pendiente`

Solo con documentación oficial vigente consultada. `PaymentProvider` con
cuenta propia configurada por variables de entorno (D19; sin OAuth
multi-vendedor). Preferencia con importes server-side, `MockProvider`
etiquetado para desarrollo. Estados **separados** de pedido,
pago y envío; confirmación solo por webhook verificado; idempotencia por
`providerEventId` + tolerancia a duplicados/desorden; conciliación por
consulta oficial; reembolsos según capacidades reales; preparación y despacho
de pagados. `MERCADO_PAGO.md`. E2E 7. Ningún pago real sin
confirmación verificable; sin datos de tarjetas en la base.

## Fase 7 — Envíos, promociones y panel comercial — `en curso` (B7.1/B7.2 parciales; B7.3a–f implementados)

Zonas/tarifas manuales, retiro local, cupones y descuentos con reglas,
seguimiento (`SHIPPING.md`); configuración de pagos y envíos por comercio;
plantillas y configuración visual. **Panel comercial**: dashboard (ventas,
pedidos, conversión, carritos abandonados), gestión de pedidos/clientes,
inventario y alertas, reportes por períodos. Cálculos validados en servidor.

> Parcial implementado 2026-10-21: zonas manuales, retiro sin dirección y
> administración de configuración/tarifas (API y `/envios`). La migración
> `20261021130000_shipping_zones` quedó aplicada y verificada el 2026-11-25 en
> el TEST aislado de 5433 y en **DEV** (16/16, 25 tablas; smoke tests 30/30);
> la TEST compartida sigue en 15/15 y el código nuevo no debe desplegarse allí
> antes de migrar. `docs/SHIPPING.md` documenta el alcance real
> y las decisiones faltantes. Faltan tarifas comerciales reales, cupones,
> seguimiento, configuración de pagos, plantillas visuales y panel comercial.
> El envío gratis quedó deshabilitado por política comercial (D39).
>
> B7.2 (prueba de cobertura) implementado 2026-11-23: `GET
/tenants/:tenantId/stores/:storeId/shipping/coverage` reutiliza la cotización
> real del checkout para una dirección mínima (provincia, ciudad y código
> postal) y el panel `/envios` muestra cobertura, tarifas y zona. Es solo
> lectura, no persiste ni audita, y no requiere migración. Las rutas de envíos
> llevan `no-store`. Pruebas unitarias y de frontend en verde; la prueba HTTP
> con PostgreSQL pasó el 2026-11-25 en el TEST aislado (incluida en las suites
> `shipping-admin.test.ts` + `tenants.test.ts`, 22/22).
>
> B7.3a implementado 2026-11-18: listado y detalle de pedidos en el panel
> (`/pedidos`, `/pedidos/:orderId`) y endpoints administrativos de solo lectura
> con alcance por tenant. Sin migración ni cambios de esquema. La prueba de
> integración con PostgreSQL quedó pendiente por falta de Docker; no se considera
> verificado hasta ejecutarla.
>
> B7.3b implementado 2026-11-18: cancelación con motivo y liberación de
> reservas, avance de estados `CONFIRMED→PREPARING→SHIPPED→DELIVERED` y
> confirmación/rechazo manual de transferencias, con eventos de pedido, bloqueo
> por fila y matriz OWNER/ADMIN (STAFF solo lectura). B7.3b-R1 corrigió el
> endpoint genérico para confirmar solo efectivo o pagos ya aprobados, sin
> habilitar Mercado Pago pendiente.
>
> B7.3b-R1 (integridad de reservas) 2026-11-18: la confirmación exige un hold
> `ACTIVE`, expira las reservas vencidas bajo el lock `FOR UPDATE` del pedido y
> responde `ORDER_RESERVATION_EXPIRED`/`RESERVATION_REQUIRED` en lugar de
> consumir reservas inválidas. El dashboard muestra conteos reales por
> estado/pago y los últimos 5 pedidos mediante `GET /orders/summary`; no
> muestra ventas ni conversión porque no hay definición comercial aprobada.
> Las pruebas unitarias y de frontend pasaron; la prueba de integración
> PostgreSQL sigue pendiente por falta de Docker y no se declara verificada.
>
> B7.3c/d/e implementados 2026-11-18 sobre los datos existentes: filtros por
> cliente (nombre, email o teléfono) y período local enviado como ISO-8601,
> exportación CSV con los mismos filtros y roles (5.000 filas, escape de
> fórmulas, `no-store`), y filtros/página reflejados en la URL con enlaces
> desde el dashboard y el detalle. Validación compartida en
> `packages/validation`, pruebas unitarias y de frontend en verde, typecheck y
> build OK. La búsqueda en JSON no tiene índice dedicado y la exportación no
> registra auditoría: quedan como deuda explícita, igual que la prueba de
> integración con PostgreSQL.
>
> B7.3f implementado 2026-12-02: `GET /tenants/:tenantId/reports/operations`
> devuelve reportes operativos por período para OWNER/ADMIN, con `from`/`to`
> ISO obligatorios, rango máximo de 90 días, filtro opcional por tienda y
> `no-store`. Los pedidos se agregan por `createdAt` (estado de pedido y pago);
> los carritos por `lastActivityAt` (estado persistido). No incluye ingresos,
> conversión, ticket promedio ni datos personales. Página `/reportes` con
> filtros, totales, desgloses y estados de carga/error/vacío. Sin migración.
> Pruebas unitarias y de frontend en verde (API 10/10, validación 62/62, admin
> 99/99); faltan la integración PostgreSQL, el E2E y evaluar índices con
> volúmenes reales.
>
> El resto del panel comercial continúa pendiente.

## Fase 8 — Administración (alcance reducido) — `en curso` (auditoría y equipo implementados)

Diferido lo SaaS (planes, onboarding masivo, panel global complejo). Solo lo
que pida el negocio: gestión de usuarios del equipo y auditoría visible.

> B8.1 parcial 2026-11-18: visor de auditoría del comercio
> (`GET /tenants/:tenantId/audit`, página `/auditoria`) para OWNER/ADMIN, con
> filtro por acción exacta y período ISO, paginación estable, actor/IP/entidad/
> metadatos y `Cache-Control: no-store`. No expone eventos globales sin tenant.
>
> B8.1 (gestión de equipo) implementado 2026-11-23: listado, alta, cambio de
> rol y baja de membresías con alcance por tenant. Solo el OWNER muta; el ADMIN
> lista. La membresía OWNER y la propia quedan protegidas (`422`), y se auditan
> `membership.role_changed`/`membership.revoked`. La página `/equipo` permite
> cambiar rol y quitar miembros con confirmación, sin acciones sobre el OWNER.
> Pruebas unitarias y de frontend en verde; la integración HTTP con PostgreSQL
> pasó el 2026-11-25 en el TEST aislado (22/22 junto con envíos).
>
> B8.1 resto 2026-12-01: transferencia de propiedad OWNER→ADMIN atómica con
> confirmación por email, guardas de rol y auditoría (`membership.ownership_transferred`);
> el alta ya no permite crear `OWNER`. Exportación CSV de auditoría con los
> mismos filtros, tope de 5000 filas, escape de fórmulas, `no-store` y evento
> `audit.exported`. Verificación ejecutada pendiente. Siguen pendientes la
> retención de auditoría, el E2E 9 (acceso cruzado debe fallar) y la
> re-verificación de aislamiento. La auditoría crítica
> `membership.ownership_transferred` quedó integrada a la misma transacción
> de cambios de rol; no se ejecutaron pruebas de esta implementación.
>
> B8.1-R2 2026-12-02: unicidad estructural de OWNER. Índice único parcial
> `memberships_one_owner_per_tenant` (migración aditiva creada, **no
> ejecutada**), roles asignables sin `OWNER` y seed/recuperación bajo
> `ensureTenantOwner` con `FOR UPDATE`. `isOwnerMembershipViolation()` solo
> clasifica evidencia inequívoca del índice; un P2002 cuyo target solo indica
> tenantId sigue siendo ambiguo y no se traduce como conflicto OWNER. El
> seed valida la propiedad antes de actualizar el nombre del tenant y opera
> tenant/usuario/OWNER/tienda en una transacción. La búsqueda de email normaliza
> mayúsculas y espacios externos y aborta ante identidades múltiples. La
> login, registro y alta de miembros usan ese lookup sin reescribir emails.
> Registro maneja la carrera canónica por unicidad existente; las ambigüedades
> abortan sin crear identidad/membresía. Sin índice funcional no se puede
> impedir un escritor externo que inserte una variante histórica en paralelo
> (D45). La transferencia R1 conserva transacción, bloqueo, auditoría crítica
> y rollback. Tests unitarios mockeados de membresía y errores Prisma: 33/33
> aprobados; las integraciones de identidad y concurrencia requieren PostgreSQL
> con el índice y siguen pendientes. Falta aplicar la migración y decidir
> B8.1-R3 ("al menos un OWNER", ver D45).
>
> Corrección focalizada 2026-12-02: la recuperación manual ejecuta passwordHash,
> tienda y auditoría bajo el mismo bloqueo/transacción que valida al OWNER; el
> seed incluye la tienda en la transacción de tenant/usuario/OWNER. Tests
> PostgreSQL escritos, no ejecutados; B8.1-R2 sigue sin verificarse.

## Fase 9 — Endurecimiento y lanzamiento de la tienda — `pendiente`

Seguridad, rendimiento, accesibilidad, SEO, backups probados, despliegue,
monitoreo, `SECURITY.md`/`DEPLOYMENT.md`/`TESTING.md`/`OPERATIONS.md`
completos, checklist de lanzamiento. E2E 10 (CSV válido/inválido).

## Post-lanzamiento tienda (fuera del lanzamiento)

- **Servicios profesionales**: presentación de marca, catálogo de servicios,
  portfolio, formularios de consulta/presupuesto, gestión de contactos y
  oportunidades. Modelo separado del de producto/pedido (D18).
- **Futuro SaaS**: facturación recurrente, onboarding masivo, OAuth
  multi-vendedor de Mercado Pago, panel global complejo, dominios
  personalizados, logística avanzada, PDF/OCR/IA. Requieren diseño propio.
