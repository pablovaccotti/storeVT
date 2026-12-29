# Backlog

> Estado de referencia: 2026-12-25. El TEST aislado (`127.0.0.1:5433`,
> `ecommerce_saas_test`) está en **24/24 migraciones y 32 tablas**; la TEST
> compartida sigue en **19/19 y 27 tablas**. DEV está documentada en **16/16 y
> 25 tablas** (no se tocó en esta sesión). PROD no está definido ni operativo.
> Las migraciones 20 (tema, D52), 21 (al menos un OWNER, D54), 22 (corrección
> de función del trigger, D54), 23 (configuración de pagos, D55) y 24 (envíos
> B7, D66, aplicada el 2026-12-22 con backup/restore de verificación) solo se
> aplicaron al TEST aislado; no hubo migraciones nuevas en D56, D57 ni D58.
> El 2026-12-25 se completó localmente la implementación B7 y la alineación
> Prisma/SQL de `20261225120000_b7_shipping_ownership_constraints`, validada
> desde cero solo en un PostgreSQL 16.15 aislado y descartable: **25/25
> migraciones**, 32 tablas, **7 FKs compuestas**, **4 índices únicos**, 7/7
> pruebas SQL negativas rechazadas, **88/88 tests de integración** y guard de
> base **9/9** (10/10 tras agregar cobertura de perfiles). No se modificaron
> DEV, TEST compartida, PROD ni TEST aislado 5433, y no hubo despliegue. La
> migración 25 sigue pendiente de validación de datos históricos, backup,
> aplicación y rollback en cualquier entorno destino. El 2026-12-20, tras readiness/guardia de producción y correcciones de
> auditoría D55 (D56), la suite completa de API pasó **57 archivos / 841
> tests** en TEST aislado; admin **20/122** en serie, storefront **11/78** y
> validación **68/68**. Luego de la actualización de dependencias con `npm
audit fix` sin `--force` (D57; sin cambios en `package.json`, schema ni
> migraciones), se reejecutó la API completa y volvió a pasar **57/841**
> (715,82 s). El 2026-12-21, tras el cierre D58 (pruebas de concurrencia
> bidireccionales de pagos, sin cambios de código de producción), la suite
> completa de API volvió a pasar **57 archivos / 844 tests** en TEST aislado
> (`%TEMP%\b846-api-full.txt`); la focalizada de pagos quedó **12/12**. Quedan
> avisos residuales de `npm audit`: **3 high / 0 critical** en producción
> (cadena `prisma`/`effect` con corrección incompatible no aplicada) y 2
> críticas dev (`vitest`/`tinypool`) + 1 moderada en el audit completo,
> documentados en D57/D58 y `docs/PROGRESS.md`; además, la resolución instalada
> deja `prisma` CLI/generado 7.10.1 frente a `@prisma/client`/`@prisma/adapter-pg`
> 7.10.0 (desalineación de parche pendiente de alinear antes del release,
> D58). Sin E2E de navegador ni auditoría independiente.
> `20261021130000_shipping_zones` está aplicada en DEV con el commit `89aa6f5`
> y smoke tests 30/30. La suite de integración histórica es **204/204**; el
> 2026-10-22 se reejecutaron las suites dirigidas
> `reservation` **25/25** y `order` **15/15** (**40/40**) en una sola corrida
> contra `ecommerce_saas_concurrency_test` (16/16, 25 tablas), sin reintentos.
> La suite completa no se reejecutó. También se reejecutaron validation
> **35/35**, API unitarias **43/43**, admin **27/27** y storefront **59/59**.
> B5.3 sigue parcial (recupero, barrido y panel `/abandonados` implementados;
> faltan scheduler, proveedor real de email y E2E de navegador).

## Fase 1 (verificada)

- [x] B1.1 Estructura monorepo, workspaces y tsconfig base.
- [x] B1.2 API Express con `/api/v1/health`, errores y logs.
- [x] B1.3 Docker Compose (Postgres 16) + `.env.example`.
- [x] B1.4 Prisma 7: config, schema fundacional, migración inicial.
- [x] B1.5 `packages/validation` + `packages/shared` mínimos y reales.
- [x] B1.6 Tests de API (health, 404, validación) + CI.
- [ ] B1.7 ESLint semántico (diferido; no se implementó en Fase 2, ver D10).
- [ ] B1.8 OpenAPI/Swagger (no implementado; la API está descrita en
      `README.md` y `docs/ARCHITECTURE.md`, sin contrato OpenAPI formal).

## Fase 2 — Identidad y tenant (en curso)

- [x] B2.1 Auth base: registro/login/logout, hash scrypt, sesiones en DB +
      cookie segura, CSRF ligado a sesión, `requireAuth`, `AuditLog`,
      rate-limit en auth, CI con Postgres. (Verificado 2026-10-14.)
- [ ] B2.2 Recuperación de contraseña y verificación de email (proveedor real
      o documentado como pendiente).
- [x] B2.3 Roles y permisos, `requireTenant`/`requireRole` (bloquea Fase 3).
      (Verificado 2026-10-14.)
- [x] B2.4 CRUD Tenant/Store básico + membresías + seed del negocio (D22).
      (Verificado 2026-10-14.)
- [x] B2.5 `AuditLog` operativo (base en B2.1; ampliado a tenant/store/
      membership en B2.2b). (Verificado 2026-10-14.)
- [x] B2.6 Suite de aislamiento multi-tenant (debe-fallar cruzado).
      (Verificado 2026-10-14.)
- [ ] B2.7 `docs/SECURITY.md` completo (base en B2.1; actualizado 2026-10-21
      con carrito/checkout/pedidos, pero sigue sin cubrir pagos, RLS,
      recuperación de cuenta ni operación de producción).

## Fase 3 — Catálogo e inventario (verificada)

- [x] B3.0 Categorías y subcategorías con alcance tenant (verificado).
- [x] B3.1 Productos, variantes (precio fuente única), imágenes locales,
      búsqueda/filtros/orden/paginación (verificado 2026-10-14).
- [x] B3.2 Inventario: movimientos auditables, ajustes atómicos con motivo,
      alertas sin/bajo stock, idempotencia (verificado 2026-10-14).
- [x] B3.3 Importación CSV con preview/validación/confirmación atómica
      (verificado 2026-10-14).
- [x] B3.4 Panel admin de catálogo, inventario e importación (verificado).

## Fase 4 — Storefront (en curso)

- [x] B4.1 `apps/storefront` (React 19 + Vite 7 + Tailwind) + inicio con
      categorías y novedades (verificado 2026-10-15).
- [x] B4.2 Catálogo público: búsqueda, filtros, orden, paginación y ficha con
      variantes, solo publicados (verificado 2026-10-15).
- [x] B4.3 Carrito en `localStorage` (solo ids+cantidades) con revalidación
      server-side de precios/stock (verificado 2026-10-15; carrito server
      con checkout en Fase 5).
- [x] B4.4 Theming por tienda (lista controlada). (2026-12-17: D52
      implementado con `themePreset` controlado `storevt`/`emerald`/`amber`,
      validación Zod, CHECK en base, PATCH con rol OWNER/ADMIN y auditoría,
      pantalla admin `/apariencia`, `data-theme` y tokens CSS en storefront.
      Migración 20 aplicada solo al TEST aislado; validación local focalizada y
      suites verdes. Pendiente: E2E/validación visual en navegador y auditoría
      independiente.)

## Fase 5 — Checkout, pedidos y recupero

- [x] B5.0 Carrito persistido en servidor (D31/D32/D33), prerrequisito de
      B5.1: `Cart`/`CartItem` aislados por tienda, identidad por sesión o
      token anónimo, fusión al login, abandono/vencimiento por inactividad
      (verificado 2026-10-15: API 100/100, storefront 38/38).
- [x] B5.1 `CheckoutSession` por etapas (contacto, dirección, envío, pago,
      resumen) con validación server-side y expiración (verificado
      2026-10-15: sin pedido ni pago; `Customer`/`Address` no se crearon y el
      contacto/dirección viven en JSON, D34/D35).
- [ ] B5.2 Pedido PENDING al confirmar el checkout (sin pago todavía);
      reserva/expiración/liberación de stock; cancelación; `OrderEvent`.
      (B5.2a verificado 2026-10-15:
      creación PENDING idempotente desde REVIEW; B5.2b verificado
      2026-10-15: reserva física atómica + expiración perezosa +
      cancelación del dueño; B5.2c implementado y verificado por suite API
      204/204 el 2026-10-21 contra base aislada: baseline de envío calculado
      en servidor, `CheckoutView.review`, bloqueo por
      `SHIPPING_CHANGED`/`SHIPPING_UNAVAILABLE`, retiro sin dirección y UI de
      totales. La migración nueva sigue sin aplicar a DEV/TEST. Corrección
      pre-commit 2026-10-22: salida de `SHIPPING` a `ADDRESS` con reset de
      downstream, lock `FOR UPDATE`, `no-store` y regla `price > 0`. La suite
      dirigida reservas/pedidos pasó 40/40 el 2026-10-22 en base candidata;
      faltan la suite completa y el E2E tras migrar. Las transiciones de pago y
      envío pertenecen a Fases 6/7.)
- [ ] B5.3 Carritos abandonados: detección por umbral, enlace seguro de
      recupero con revalidación, idempotencia de conversión. (2026-10-21:
      modelo `AbandonToken`, servicios de generación/consumo y manejo de
      carrera `P2003` preparados; suite API 204/204 en base aislada. 2026-11-30:
      endpoints de recupero y barrido operativo, enlace con token en fragmento,
      consentimiento `recoveryOptIn`, puerto de notificaciones con adaptador de
      log y auditoría; sin migración. Faltan scheduler, proveedor real de email,
      pruebas de integración PostgreSQL y E2E de navegador. 2026-12-01: panel
      `/abandonados` con selector de tienda y barrido manual; el listado
      detallado y las métricas siguen en B5.4.)
- [ ] B5.4 Panel de abandonados: métricas, listado, acciones de recuperación,
      `RecoveryAttempt` + `NotificationLog` con consentimiento. (2026-12-02:
      B5.4a implementado con endpoints de listado paginado y resumen operativo
      por tienda, filtros de estado/período, aislamiento tenant/tienda,
      OWNER/ADMIN, `no-store`, sin datos de contacto y UI `/abandonados`
      conservando el barrido. Tests unitarios sin DB 41/41 API y 57/57
      validación; admin 10/10 focalizado y 89/89 completo; typecheck limpio.
      2026-12-02: B5.4b-R1 implementado con `RecoveryAttempt` y
      `NotificationLog`, migración aditiva creada pero **no ejecutada**,
      endpoints de intento manual e historial, consentimiento explícito,
      bloqueo trazable sin consentimiento, un solo `PENDING` por carrito y panel
      `/abandonados` con historial. R1 no envía emails: la notificación queda
      `PENDING`/`NO_PROVIDER`. Tests unitarios sin DB 17/17 nuevos (42/42
      focalizados API), validation 62/62, admin 17/17 focalizado y 106/106
      completo; typecheck limpio. Faltan integración PostgreSQL, E2E, aplicar la
      migración y el proveedor real de email/scheduler de R2/R3. 2026-12-04:
      corrección de integridad con FKs compuestas tenant/carrito/intento,
      consentimiento resuelto dentro de la transacción y traducción acotada del
      P2002 al índice parcial; tests focalizados 34/34 y 75/75, migración aún no
      ejecutada. 2026-12-04: B5.4b-R2 implementa puerto de email desacoplado,
      adaptadores mock/no configurado, plantilla, despacho con claim atómico
      `PENDING → SENDING`, estados `SENDING` y `SENT`, unicidad
      `(attemptId, type)` e índice de estado; migración actualizada pero **no
      ejecutada**. Sin proveedor real, scheduler, reintentos ni webhooks.
      Comparación de proveedores en `docs/EMAIL_PROVIDERS.md`. Tests nuevos sin
      DB 41/41, regresión focalizada 121/121, API 368/368 ejecutados sin DB
      (15 suites requieren Postgres), admin 106/106 y validation 62/62;
      typecheck limpio. Remediación 2026-12-04: consentimiento revalidado dentro
      del reclamo y otra vez bajo el mismo lock de fila antes del envío;
      contrato externo explícito (`SENT_CONFIRMED`/`REJECTED_CONFIRMED`/
      `OUTCOME_UNKNOWN`/`NOT_CONFIGURED`); estados `AMBIGUOUS`/`BLOCKED`;
      persistencia transaccional conjunta; lease de `SENDING` a `AMBIGUOUS`;
      idempotencia estable por `NotificationLog.id`; reconciliación preparada y
      eliminación de URLs/tokens de logs. Pruebas unitarias y PostgreSQL de dos
      conexiones preparadas; ninguna migración, base, test ni typecheck fue
      ejecutado en esta remediación. Revisión 2026-12-04 (R1/R2 rev. 2):
      consentimiento canónico solo desde la sesión ACTIVE, lock único
      `CheckoutSession → NotificationLog`, integridad de lease con CHECK,
      recuperación de `SENDING` inválido como `AMBIGUOUS`, resolución
      concurrente `RESOLVED`/`ALREADY_RESOLVED`, resolución manual OWNER/ADMIN
      solo `FAILED` con actor/motivo/fecha y migración aditiva
      `20261204120000_notification_dispatch_integrity` **no ejecutada**. Tests,
      typecheck, migraciones, bases, escrituras, commits y push siguen sin
      ejecutarse. Verificación 2026-12-13: migraciones 17-19 aplicadas solo en
      TEST (19/19); pruebas PostgreSQL de despacho 23/23 (incluye `FOR SHARE`
      con `UPDATE`/`DELETE` concurrentes y rollback por FK de auditoría),
      unitarias focalizadas 75/75 y typecheck limpio. La suite completa
      conserva 8 fallos preexistentes ajenos a B5.4b; DEV/PROD sin tocar y
      auditoría independiente pendiente. Corrección 2026-12-13: los 8 fallos
      se corrigieron separando las suites por limiter y ajustando la cantidad
      del resumen de pedidos; la suite API completa quedó 678/678 en 50
      archivos. La auditoría independiente emitió APROBADO CON OBSERVACIONES
      y B5.4b quedó técnicamente cerrado. B5.4c-R0 (2026-12-13): contrato de
      proveedor con capacidades (`idempotency`, `reconciliation`, `webhooks`),
      configuración `EMAIL_*` validada al arranque, separación
      aceptación/entrega y contrato `EmailWebhookPort`; pruebas DB-free 61/61 y
      typecheck limpio. Sin proveedor real, envíos, scheduler ni reintentos.
      B5.4c-R1 (2026-12-14): fuente única de proveedores, guard
      `canVerifyWebhooks`, `rawBody` como bytes con política de timestamp/replay,
      semántica visible de aceptación/entrega, normalización de asunto y pruebas
      DB-free del wiring de reconciliación y `getEnv`. Sin migración ni estado
      `DELIVERED` todavía.)

## Fase 6 — Pagos y ciclo de vida

- [ ] B6.1 `PaymentProvider`, Mercado Pago cuenta propia por entorno (D19),
      mock etiquetado, `MERCADO_PAGO.md`.
- [ ] B6.2 Webhooks verificados, idempotencia (`PaymentEvent`), tolerancia a
      duplicados/desorden, conciliación.
- [ ] B6.3 Estados separados pedido/pago/envío; reembolsos; preparación y
      despacho de pagados por el comerciante.

## Fase 7 — Envíos, promociones y panel comercial

- [ ] B7.1 Métodos/zona manuales, retiro local, cupones y descuentos,
      seguimiento, `SHIPPING.md`. (2026-10-21: zonas manuales, retiro local,
      cotización y UI storefront implementados y probados; faltan cupones,
      descuentos y seguimiento. 2026-11-18: `docs/SHIPPING.md` documenta el
      alcance real, la migración pendiente y las decisiones faltantes.)
- [ ] B7.2 Configuración de pagos y envíos por comercio; plantillas y visual.
      (2026-10-21: API y UI `/envios` implementadas con retiro y zonas;
      migración validada solo en base aislada. 2026-10-22: envío gratis
      deshabilitado por política (D39). 2026-11-23: prueba de cobertura de solo
      lectura en `/envios` mediante `GET .../shipping/coverage`, que reutiliza
      la cotización del checkout y no requiere migración. 2026-11-25: migración
      16 aplicada en el TEST aislado (16/16) y prueba HTTP de envíos/equipo
      22/22 en verde. Faltan tarifas reales y
      plantillas/visual. 2026-12-19: D55 implementó pagos manuales configurables
      por tienda y cobro en efectivo con migración 23 solo en TEST aislado.
      2026-12-24: B7 logística (D66) implementó configuración logística,
      motor tarifario en centavos, reglas con edición parcial atómica y
      auditoría, desempate por prioridad/antigüedad, transportistas pendientes
      con credenciales cifradas AES-256-GCM y seguimiento manual de envíos.
      2026-12-25: se agregó allowlist de claves por adaptador (rechazo 400 antes
      de cifrar/exigir clave), guarda síncrona contra doble confirmación en
      `CheckoutPage` y verificación focalizada ampliada. Pasaron API en TEST
      aislado 5433 (shipping-rules-unit 11/11, shipping-config 12/12,
      shipping-settings 5/5, shipping-admin 20/20, admin-orders 21/21, checkout
      24/24, checkout-transition, checkout-view, order 17/17, shipping-changed
      5/5, shipping-distance 23/23, shipping-coverage-unit 6/6,
      admin-orders-unit 38/38, tenant-isolation 6/6), validation 74/74,
      storefront 11/78, admin 22/132 en serie, typecheck/build/Prettier.
      2026-12-25: implementación B7 completada localmente y alineación
      Prisma/SQL cerrada; migración de pertenencia validada desde cero en
      PostgreSQL 16.15 aislado y descartable (25/25 migraciones, 7 FKs
      compuestas, 4 índices únicos, 7/7 pruebas SQL negativas, 88/88 tests de
      integración y guard 9/9→10/10). Sin despliegue ni cambios en DEV/TEST
      compartida/PROD/5433. Pendientes: validar datos históricos en el entorno
      destino antes de aplicar la migración, definir backup/migración/rollback,
      integraciones reales de Andreani y Correo Argentino, etiquetas, webhooks y
      sincronización automática, suite completa de API, E2E de navegador,
      tarifas/zonas comerciales reales (B7.4), aplicar las migraciones 24 y 25
      con runbook y validar paridad entre entornos.)
- [ ] B7.4 Cargar tarifas reales, definir zonas comerciales y ejecutar el E2E
      de navegador con un pedido de prueba de alcance verificable. La migración
      `20261021130000_shipping_zones` ya está aplicada en DEV (16/16) y en el
      TEST aislado; la TEST compartida sigue en 19/19.
      2026-12-25: decisiones comerciales y geográficas confirmadas incorporadas
      a `docs/B7_4_COMMERCIAL_SHIPPING.md` y plantillas CSV en
      `docs/templates/`: origen actual con actualización manual; retiro gratuito
      en Lanús; Zona 1 ARS 10.000 (partidos completos de Lanús, Avellaneda,
      Lomas de Zamora y Quilmes); Zona 2 ARS 15.000 (resto del GBA excluyendo
      Zona 1); Zona 3 CABA ARS 10.000 (C separada de B); Zona 4 interior de
      Buenos Aires a cotizar sin tarifa fija/gratuita/automática ni regla FLAT;
      envío gratis deshabilitado (D39). Nada está cargado aún en base/panel.
      El modelo no tiene campo partido ni exclusiones; el checkout usa texto
      libre con igualdad exacta de ciudad y no hay selector/IDs oficiales.
      2026-12-25: mapeo geográfico oficial Georef API v2.0 + INDEC EPH
      aglomerado GBA id 66 (31 partidos) en
      `docs/templates/B7_4_MAPEO_GEOGRAFICO.csv` (938 registros: Z1 4
      partidos/35 localidades; Z2 27 partidos/234; Z3 CABA 49 de referencia; Z4
      104 partidos/620), todo clasificado y sin cargar en base/panel. Las claves
      San Francisco Solano (Z1/Z2) y Loma Verde (Z2/Z4) requieren
      desambiguación; no se relevaron prefijos postales y un prefijo de 4
      dígitos no puede ser cobertura única; no usar zona sólo-provincia B para
      Z1/Z2.
      2026-12-28: implementación local en rama `claude-audit/b7-review` (sin
      commit/push) de Georef por IDs con dirección canónica, tarifas fijas
      Z1–Z3, Z4 solo cotización manual (solicitud, registro admin con precio
      ARS/vencimiento, link único con token hasheado, aceptación explícita,
      snapshot y consumo atómico al crear el pedido, sin reserva previa),
      selector progresivo Georef y sección de cotizaciones en `/envios`. La
      migración `20261227120000_manual_shipping_quotes` está autorada y NO
      ejecutada; los tests puros/typecheck pasaron, mientras que los tests
      PostgreSQL nuevos quedaron autorados y NO ejecutados. B7.4 sigue abierto:
      faltan aplicar la migración con autorización y backup, ejecutar tests
      DB/E2E, verificar retiro/origen y cargar datos/tarifas comerciales reales.
      (2026-11-25: DEV migrada con commit `89aa6f5`, backup restaurado y smoke
      tests 30/30; sin tarifas reales ni pedido creado.)
- [ ] B7.3 Panel comercial: dashboard (ventas, pedidos, conversión,
      abandonados), gestión de pedidos/clientes, alertas de stock, reportes
      por períodos. (2026-11-18: B7.3a —listado y detalle— y B7.3b —cancelar,
      avanzar estado, confirmar/rechazar transferencia— implementados con
      alcance por tenant y roles OWNER/ADMIN/STAFF (STAFF solo lectura).
      B7.3b-R1 corrigió el endpoint genérico para que solo confirme efectivo o
      pagos ya aprobados, sin sustituir la confirmación de transferencias ni
      habilitar Mercado Pago pendiente. D55 agregó el registro del cobro en
      efectivo con confirmación explícita y evento `payment.cash_collected`
      atómico, sin cambiar stock ni estado; faltan E2E y auditoría independiente.
      La misma sesión corrigió la integridad
      de reservas: la confirmación exige un hold activo, expira bajo el lock
      del pedido y responde `ORDER_RESERVATION_EXPIRED` o
      `RESERVATION_REQUIRED` en lugar de consumir reservas vencidas o
      inexistentes. El dashboard muestra conteos reales por estado/pago y los
      últimos 5 pedidos mediante `GET /orders/summary`, sin importes de venta
      inventados. B7.3c agregó búsqueda por cliente (nombre/email/teléfono en
      `contactJson`) y rango de fechas calculado en el navegador; B7.3d,
      exportación CSV de hasta 5.000 filas con los filtros activos, escape de
      fórmulas y `no-store`; B7.3e, filtros y página en la URL, enlaces desde
      el dashboard y “ver historial del cliente” en el detalle. Falta ejecutar
      la prueba de integración con PostgreSQL —incluida la exportación—;
      Docker no estaba disponible. 2026-12-02: B7.3f implementó reportes
      operativos por período en `GET /tenants/:tenantId/reports/operations`,
      con `from`/`to` ISO obligatorios, rango máximo de 90 días, filtro
      opcional por tienda, OWNER/ADMIN, `no-store`, conteos por estado de
      pedido/pago/carrito y página `/reportes`. Sin migración ni datos
      personales; tests unitarios sin DB 10/10 API, 62/62 validación y 99/99
      admin. Faltan integración PostgreSQL, E2E y evaluar índices con volumen
      real. El resto del panel sigue pendiente.)

## Fase 8 — Administración (alcance reducido, SaaS diferido)

- [ ] B8.1 Usuarios del equipo y auditoría visible; lo que pida el negocio.
      (2026-11-18: auditoría de solo lectura en `GET /tenants/:tenantId/audit`
      y página `/auditoria` para OWNER/ADMIN, con filtros por acción/período,
      paginación, actor/IP/metadatos y `no-store`; OWNER/ADMIN únicamente, sin
      retención ni exportación. 2026-11-23: gestión de equipo completa con
      listado, alta, cambio de rol y baja; solo el OWNER muta, el ADMIN lista,
      la membresía OWNER y la propia quedan protegidas, y se auditan
      `membership.role_changed`/`membership.revoked`. 2026-11-25: prueba HTTP
      de equipo/aislamiento en verde dentro de la corrida 22/22 del TEST
      aislado. 2026-12-01: transferencia de propiedad OWNER→ADMIN atómica con
      confirmación por email y auditoría, alta sin `OWNER`; exportación CSV de
      auditoría con filtros, tope 5000, escape de fórmulas y `no-store`.
      Implementada además la atomicidad de roles y auditoría crítica; la
      inserción falla la transferencia si no puede persistirse.
      Pendientes: retención de auditoría y ejecución de las pruebas.)
      (2026-12-02: B8.1-R2 agrega el índice único parcial de OWNER
      `memberships_one_owner_per_tenant` en una migración creada y no
      ejecutada, roles asignables sin `OWNER` y caminos de seed/recuperación
      bajo `ensureTenantOwner`. El clasificador `isOwnerMembershipViolation()`
      solo reconoce el nombre inequívoco del índice; `tenantId` aislado es
      ambiguo y no se traduce a conflicto de propiedad. La traducción
      `DuplicateOwnerError` del repositorio se limita a ese error identificado;
      la unicidad de miembro se clasifica por el nombre/target de sus columnas.
      La búsqueda de email reutiliza identidades históricas normalizando
      mayúsculas y espacios externos; coincidencias múltiples abortan sin
      escrituras. El seed valida OWNER antes de actualizar el nombre del tenant,
      y tenant/usuario/OWNER/tienda quedan en una transacción. Las pruebas
      unitarias mockeadas de membresías y errores Prisma pasaron 33/33; las
      integraciones de identidad y concurrencia siguen pendientes de PostgreSQL.
      Login, registro y alta de miembros también usan lookup normalizado. La
      carrera de registro para emails canónicos queda protegida por
      `@@unique([email])`. Sin índice
      funcional no se puede impedir un escritor externo que inserte una variante
      histórica en paralelo; la búsqueda falla cerrada al detectar ambigüedad.
      Pendiente: aplicar la migración en cada entorno. B8.1-R3 quedó resuelto
      con triggers de constraint diferidos (migraciones 21 y 22) aplicados solo
      en TEST aislado; ver D54.)

## Fase 9 — Lanzamiento

- [ ] B9.1 Seguridad, backups probados y con copia externa,
      `SECURITY/DEPLOYMENT/TESTING/OPERATIONS.md`, checklist y E2E completos.
      (2026-10-21: backups post-migración DEV/TEST verificados por TOC; falta
      restaurarlos y definir copia externa/retención.)

## Deuda / decisiones pendientes (requieren aprobación si afectan requisitos)

1. Proveedor de email transaccional (abstracción `NotificationPort` en D21;
   no bloquea la tienda).
2. Estrategia RLS: ¿defensa en profundidad sí/no? (Fase 9).
3. Futuro SaaS (post-lanzamiento): facturación recurrente, onboarding masivo,
   OAuth multi-vendedor, panel global, dominios personalizados.
4. Turborepo/Nx al sumar frontends reales (reevaluar antes de sumar más
   aplicaciones; no es necesario con los cuatro workspaces actuales).
5. Revisión de dependencias con `npm audit`: D57 aplicó `npm audit fix` sin
   `--force`; quedan **3 high / 0 critical** en producción
   (`prisma` → `@prisma/config` → `effect`) y **6 avisos** en el audit completo
   (2 critical dev `vitest`/`tinypool`, 3 high, 1 moderate). Las correcciones
   automáticas exigen bajar a `prisma@6.12.0` o subir a `vitest@4.1.12`
   (upgrades mayores no aplicados). Además, alinear `prisma` CLI/generado
   7.10.1 con `@prisma/client`/`@prisma/adapter-pg` 7.10.0 antes del release
   (D58).
