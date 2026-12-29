# Seguridad

Documento vivo desde Fase 2. Detalla lo implementado; lo pendiente figura
como tal (sin afirmaciones de certificación legal).

## 1. Autenticación (Fase 2a, implementado)

- Registro/login/logout bajo `/api/v1/auth`; validación Zod en el borde
  (`packages/validation`: email normalizado, contraseña 10–72 caracteres).
- Hash scrypt (`N=16384, r=8, p=1`, sal 16 bytes, formato versionado).
  Ver D13.
- Respuestas genéricas ante credenciales inválidas (`INVALID_CREDENTIALS`, 401) para no enumerar usuarios; email duplicado → 409 `EMAIL_TAKEN`.
- Rate-limit específico en `/auth` (login más estricto) además del global.

## 2. Sesiones y CSRF (implementado)

- Tabla `Session`: se almacena SHA-256 del token (nunca el token), expiración
  (`SESSION_TTL_DAYS`, defecto 7), revocación (`revokedAt`). Ver D14.
- Cookie `sid`: `HttpOnly`, `SameSite=Lax`, `Secure` en producción,
  `Path=/`. Cookie `csrf` legible por el frontend.
- Mutaciones autenticadas exigen header `x-csrf-token` igual al token de la
  fila de sesión; GET de lectura, exentos.
- Logout revoca la sesión y limpia cookies; `requireAuth` rechaza sesiones
  vencidas/revocadas con 401 `UNAUTHORIZED`.

## 3. Autorización y tenant (Fase 2b–2c, implementado)

- `requireTenant` (tenant desde `:tenantId` + membresía vigente; ajeno →
  404 para no revelar existencia; suspendido → 403) + `requireRole`
  (403 `FORBIDDEN`). Ver D08.
- Suite de aislamiento A-vs-B en verde (lectura, escritura, sesión, CSRF,
  suspensión). Roles: OWNER gestiona miembros; ADMIN opera tiendas;
  STAFF solo lectura en estos endpoints.

## 4. Carrito y checkout (B5.0/B5.1/B5.2c; B5.2c requiere migración 16)

- **Carrito:** identidad por `ownerKey` (usuario o invitado). El invitado usa
  un token aleatorio de 256 bits; el servidor guarda solo su SHA-256 y lo
  entrega en cookie `HttpOnly`/`SameSite=Lax`/`Secure` en producción. No se
  guarda PII en el carrito. Un solo carrito `ACTIVE` por tienda/dueño y fusión
  transaccional e idempotente al iniciar sesión.
- **Checkout:** `CheckoutSession` con token propio, también hasheado, cookie
  `checkout` y expiración perezosa. Cada paso se revalida contra lo persistido;
  `currentStep` del cliente no se acepta como autoridad. Las mutaciones con
  sesión exigen CSRF; el acceso es por dueño exacto con 404 genérico. Los
  avances concurrentes se serializan con `SELECT ... FOR UPDATE` y las
  respuestas de checkout llevan `Cache-Control: no-store`.
- **Importes:** subtotal, envío y total se calculan en el servidor a partir de
  precios de variante y de la baseline persistida; el navegador solo envía
  selecciones. Cambios de precio/stock o de tarifa bloquean el avance
  (`SHIPPING_CHANGED`, `CART_CHANGED`).
- **Envío:** pickup exige `pickupEnabled` y no cobra; delivery exige
  `shippingEnabled`, dirección validada y cotización server-side por zona/regla.
  El cliente solo elige un método; nunca envía precios. Las reglas B7 se
  evalúan en centavos, nunca llevan el total a `0.00` (D39) y los snapshots
  vencen según `quoteTtlMinutes`; sin cobertura no se inventan tarifas.
- **Administración de envíos:** `GET/PUT .../shipping`, zonas, tarjetas
  tarifarias, transportistas y envíos de pedido exigen OWNER/ADMIN, membresía
  vigente del tenant y CSRF en mutaciones. El store se valida dentro del tenant
  (ajeno → 404), los cuerpos se validan con Zod y las mutaciones se auditan. La
  UI `/envios` y el panel de pedido solo ocultan acciones; el backend autoriza.
- **Transportistas y seguimiento:** las credenciales se cifran con AES-256-GCM
  usando `CARRIER_CREDENTIALS_KEY` del entorno (nunca desde la base ni
  versionada) y no se devuelven en respuestas. Los adaptadores están pendientes
  de documentación oficial y responden 503 sin simular cotizaciones. El
  seguimiento es manual, con transiciones validadas y `trackingUrl` restringida
  a `http/https`; los mutadores bloquean el pedido con `FOR UPDATE`.
- **Migración:** `store_shipping_configs`/`abandon_tokens` provienen de
  `20261021120000_shipping_abandon_review`. `20261021130000_shipping_zones` está
  aplicada en DEV (16/16 migraciones) y en el TEST aislado; la TEST compartida
  sigue en 19/19, sin migraciones 20–24. `20261221150000_b7_shipping_system` está
  aplicada y verificada **solo en el TEST aislado de 5433** (24/24 migraciones,
  32 tablas); DEV (16/16, 25 tablas), TEST compartida y PROD no tienen B7. La
  migración `20261225120000_b7_shipping_ownership_constraints` fue alineada con
  `prisma/schema.prisma` y validada desde cero únicamente en un PostgreSQL 16.15
  aislado y descartable (`127.0.0.1:5434/storevt_b7_validation`): 25/25
  migraciones, 32 tablas, 7 FKs compuestas con `CASCADE`, 4 índices únicos,
  7/7 casos SQL negativos rechazados, 88/88 tests de integración y guard 9/9
  (10/10 tras agregar cobertura de perfiles). El entorno efímero fue eliminado y
  la migración **no fue aplicada ni verificada en DEV, TEST compartida, PROD ni
  TEST aislado 5433**. Antes de aplicarla en un entorno persistente deben
  validarse los datos históricos y definirse backup, migración y rollback según
  el runbook. El código B7 es local, no está desplegado ni listo para producción
  y no debe desplegarse contra DEV/TEST compartida/PROD antes de esas
  verificaciones. No se cargaron tarifas comerciales reales ni credenciales de
  transportistas.

## 5. Pedidos, reservas y abandono (B5.2a/B5.2b/B5.3, parcial)

- **Pedido:** creación desde REVIEW en transacción, idempotente por
  `checkoutId`; numeración secuencial atómica por tenant; snapshot inmutable de
  ítems; `paymentStatus` permanece `PENDING` y no implica cobro.
- **Reserva:** descuento condicional atómico (`WHERE stock >= qty`) con
  rollback total ante faltante; `StockReservation` como fuente de verdad;
  expiración/cancelación liberan stock y cancelan el pedido. Sin stock
  negativo y sin job periódico.
- **Acceso:** consulta y cancelación solo por el dueño (`ownerKey`), con
  CSRF cuando hay sesión y sin exponer pedidos ajenos.
- **Recupero de abandonados (B5.3):** el enlace lleva el token en el fragmento
  (`#`), nunca en query; el servidor solo recibe el token por POST y guarda su
  SHA-256. El token vence a las 24 h, es de un solo uso y está acotado a
  tenant/tienda. Un carrito de usuario no expone datos sin sesión
  (`AUTH_REQUIRED`); un carrito invitado con sesión se asigna al usuario solo
  si no tiene otro vigente. El barrido exige OWNER/ADMIN, CSRF y `no-store`, y
  no envía recordatorios sin `recoveryOptIn === true`. La auditoría no registra
  token, email completo ni enlace.
  La recuperación autenticada consume el token y reactiva el carrito en la
  misma transacción, por lo que el enlace no puede reutilizarse. El adaptador
  de log solo muestra el enlace completo cuando `NODE_ENV` es exactamente
  `development`; test, producción, valor ausente o inválido nunca registran el
  bearer. El tenant almacenado en el token
  debe coincidir con el tenant resuelto por la tienda pública.
- **Administración (B7.3a/B7.3b):** `GET /tenants/:tenantId/orders` y su
  detalle exigen sesión, membresía vigente y rol OWNER/ADMIN/STAFF. Las
  mutaciones (`POST .../cancel`, `.../status`, `.../payment/transfer/confirm`
  y `.../payment/transfer/reject`) exigen además CSRF y rol OWNER/ADMIN;
  STAFF conserva solo lectura. El detalle busca por `id + tenantId` (ajeno → 404) y calcula las acciones permitidas en servidor. No se aceptan
  `tenantId`, importes ni datos financieros del cliente; los motivos se
  validan con Zod y se guardan en el evento.
- **Confirmación de pedido (B7.3b-R1):** el endpoint genérico de estado solo
  habilita `PENDING → CONFIRMED` para efectivo con pago `PENDING` (cobro al
  retirar) o cuando `paymentStatus` ya es `APPROVED` por su mecanismo
  específico. Transferencias pendientes, Mercado Pago pendiente, métodos
  nulos/desconocidos y pagos rechazados responden `422 PAYMENT_REQUIRED` y no
  consumen reservas. Mercado Pago no tiene integración, webhooks ni aprobación
  administrativa: el pedido permanece pendiente hasta una verificación
  confiable del proveedor.
- **Integridad del hold (B7.3b-R1):** confirmar exige al menos una reserva
  `ACTIVE`; no se acepta un pedido sin hold válido. La expiración se ejecuta
  dentro de la misma transacción y con el pedido bloqueado por `FOR UPDATE`,
  de modo que no compite con una confirmación concurrente. Solo se liberan
  reservas vencidas y, si no queda ninguna activa, el pedido pasa a
  `CANCELLED`. Los errores `409 ORDER_RESERVATION_EXPIRED` y
  `422 RESERVATION_REQUIRED` no exponen datos internos y obligan a recargar el
  estado; `409 ORDER_CONFLICT` denuncia una inconsistencia entre reservas y
  consumo. `releaseReservation` y las escrituras administrativas filtran por
  `tenantId`.
- **Resumen de pedidos:** `GET /tenants/:tenantId/orders/summary` es de solo
  lectura, exige sesión, membresía vigente y rol OWNER/ADMIN/STAFF, y agrega
  únicamente datos del tenant autenticado. No devuelve importes de venta ni
  métricas derivadas sin definición comercial.
- **Búsqueda, exportación y caché (B7.3c/B7.3d):** la búsqueda por cliente
  consulta el JSON de contacto dentro del tenant; `from`/`to` se validan en el
  borde y el rango se calcula en el navegador. La exportación CSV exige los
  mismos roles de lectura, limita a 5.000 filas, neutraliza celdas con forma de
  fórmula, usa `Content-Disposition: attachment` y `Cache-Control: no-store`.
  Todas las rutas de pedidos —lectura y mutación— llevan `no-store` porque
  contienen datos personales del comprador. La exportación no crea archivos en
  el servidor: el navegador descarga el contenido recibido. Cada exportación
  registra `order.exported` en `AuditLog` (actor, tenant, IP, filas y
  truncamiento); no guarda el texto buscado, que puede ser email o teléfono.
- **Auditoría visible (B8.1):** `GET /tenants/:tenantId/audit` es de solo
  lectura y exige OWNER/ADMIN; STAFF recibe 403. Filtra por acción exacta y
  período ISO, pagina con límite de 100 y devuelve solo eventos cuyo
  `tenantId` coincide con el comercio autenticado. Los eventos globales de
  autenticación (sin tenant) no se exponen. La respuesta lleva `no-store`
  porque incluye IP y actividad administrativa. `GET
/tenants/:tenantId/audit/export` usa los mismos filtros y roles, tope de 5000
  filas, `Content-Disposition: attachment`, `no-store`, escape de fórmulas y
  cabeceras de filas/truncamiento; audita `audit.exported` sin guardar el
  archivo. No hay retención ni alertas de auditoría definidas.
- **Transferencia de propiedad (B8.1-R1):** el alta de equipo solo admite
  `ADMIN`/`STAFF`. La propiedad se cede con `POST
/tenants/:tenantId/memberships/:membershipId/ownership` (OWNER + CSRF), que
  exige confirmar el email de un `ADMIN` del mismo comercio, prohíbe la
  autotransferencia y ejecuta el intercambio de roles en una transacción con
  guardas. Una carrera responde 409 y el evento queda en `AuditLog`. El dueño
  anterior pasa a `ADMIN`; no hay reversión automática.
- **Integridad de acciones:** las mutaciones bloquean la fila con
  `SELECT ... FOR UPDATE` y usan actualizaciones condicionales, por lo que
  dos solicitudes concurrentes no duplican eventos ni liberan stock dos veces.
  La cancelación solo admite pedidos `PENDING` sin pago `APPROVED` (sin
  reembolsos) y reutiliza la liberación de reservas existente. Confirmar una
  transferencia es una constatación manual (no hay integración de pagos) y
  exige pedido/pago `PENDING`; rechazarla exige motivo y no libera stock por
  sí sola. El cobro en efectivo (D55) solo se registra desde el panel con
  confirmación explícita sobre un pedido ya confirmado y pago `PENDING`, con
  `FOR UPDATE`, actualización condicional y evento atómico
  `payment.cash_collected`; no cambia el estado del pedido ni el stock. Todo
  queda en `OrderEvent` con actor, estados, motivo y fecha.
- **Configuración de pagos manuales (D55):** `StorePaymentConfig` por tienda
  (efectivo/transferencia habilitados y datos de transferencia) se administra
  con OWNER/ADMIN + CSRF; nunca se auditan alias, titular ni instrucciones en
  `AuditLog`. La actualización bloquea la tienda con `FOR UPDATE`, guarda la
  configuración y registra `payment.settings_updated` con `insertAuditTx` en la
  misma transacción: si falla la auditoría, se revierte el cambio. El storefront
  expone solo métodos habilitados y los datos de
  transferencia cuando corresponde; servidor rechaza métodos deshabilitados en
  checkout y al crear el pedido con `PAYMENT_METHOD_UNAVAILABLE`. Esos pasos
  (`PAYMENT` y `REVIEW`) y la creación del pedido bloquean la tienda con
  `FOR SHARE` antes de validar la configuración, serializándolos contra un
  cambio concurrente. Pruebas reales en PostgreSQL del TEST aislado
  (`payments-admin.test.ts`, D58) cubren ambas direcciones: el `PUT` espera al
  `FOR SHARE` de checkout/pedido y, mientras el `PUT` retiene `FOR UPDATE`
  sobre `store_payment_configs`, `PATCH /checkout` (`PAYMENT` y `REVIEW`) y
  `POST /checkout/order` esperan el `FOR SHARE` sobre `stores` (verificado en
  `pg_stat_activity`) y al liberarse responden `422 PAYMENT_METHOD_UNAVAILABLE`
  sin crear pedido. Mercado Pago sigue rechazado. La respuesta incluye contacto
  y dirección del comprador, por
  lo que queda limitada a roles internos del tenant y no se expone en el
  storefront.
- **Abandono:** `AbandonToken` con hash, vencimiento 24 h y consumo
  transaccional de un solo uso. Hay endpoints públicos de consumo y endpoint
  administrativo de barrido manual, ambos acotados por tenant/tienda. Falta
  scheduler y proveedor real de email; el adaptador actual solo registra la
  operación como omitida, sin simular un envío.

## 6. Pendiente (no implementado, no declarar terminado)

- Recuperación de contraseña y verificación de email (requiere proveedor).
- Pagos reales: Mercado Pago, verificación de firma de webhooks, idempotencia,
  conciliación y reembolsos. No debe almacenarse ningún dato de tarjeta.
- Suite API/E2E: la última evidencia histórica de suite completa de API es del
  2026-12-21 (**57 archivos / 844 tests** en TEST aislado, tras D58; ver
  `docs/PROGRESS.md`). El 2026-12-25 se ejecutaron pruebas focalizadas de B7 y
  una validación aislada de la migración de pertenencia (**88/88 tests de
  integración y guard 9/9→10/10**), no una suite completa nueva. B7 es local:
  la migración B7 (24) solo está aplicada en el TEST aislado 5433 y la migración
  de pertenencia (25) solo fue validada en el PostgreSQL efímero aislado, sin
  aplicarse a DEV, TEST compartida ni PROD. B7.4 quedó implementado localmente
  en código y pruebas unitarias (Georef por IDs, tarifas fijas Z1–Z3, cotización
  manual Z4 con token hash SHA-256 en fragmento `#quote=`, vinculación a
  tienda/sesión/cliente/destino, vencimiento, consumo único y auditoría); la
  migración `20261227120000_manual_shipping_quotes` está autorada pero NO
  ejecutada, los tests PostgreSQL de cotizaciones están autorados pero NO
  ejecutados y no hay carga comercial ni E2E. Las integraciones reales de
  Andreani y Correo Argentino, las etiquetas/webhooks/sincronización automática
  pendientes y el E2E de navegador siguen pendientes porque no hay framework
  instalado ni decisión para agregar Playwright; no asumir resultados de
  ejecuciones previas. B7 no está desplegado ni listo para producción.
- **Cotizaciones manuales Z4 y Georef (implementación local)**: el enlace usa
  token aleatorio de 256 bits y solo se persiste su hash SHA-256; se muestra una
  sola vez al administrador y viaja en el fragmento de URL, fuera de logs de
  servidor. Las rutas públicas de solicitud/resolución/aceptación exigen
  `noStore`, rate-limit 40/15 min, `requireCsrfForSession`, sesión/checkout
  canónicos y token por POST; las mutaciones administrativas exigen rol
  OWNER/ADMIN, alcance tenant/store y CSRF. El precio y destino canónico se
  validan en servidor; las respuestas públicas no exponen tokenHash ni la
  dirección completa. La aceptación no crea pedido ni reserva; el consumo
  `ACCEPTED→CONSUMED` ocurre en la transacción de creación del pedido y la
  auditoría registra solicitud, cotización, acceso, aceptación, expiración,
  invalidación, rotación y consumo sin secretos ni PII.
- Checkout de producción: faltan tarifas comerciales reales cargadas y probadas,
  datos comerciales/Geoapify/WhatsApp y zonas reales; las migraciones 20–24 se
  aplicaron solo en TEST aislado, no en shared TEST/DEV/PROD (requieren
  autorización y backup). La migración 25 fue validada solo en PostgreSQL
  aislado descartable y también requiere validación de datos históricos, backup,
  aplicación y rollback autorizados. `/ready` y la guardia de arranque de producción
  están implementados localmente, pero no hay infraestructura ni build
  productivo verificado.
- Reservas con vencimiento parcial: si solo vencen algunas, la confirmación se
  bloquea con `ORDER_RESERVATION_EXPIRED` pero el pedido sigue `PENDING` con
  las reservas restantes. Falta definir la política operativa (resolver,
  cancelar o esperar) y no debe automatizarse sin aprobación.
- Funciones D55 (cobro en efectivo y configuración de pagos por tienda):
  implementadas y cubiertas por pruebas locales/API y por la suite completa
  (ver `docs/PROGRESS.md`); las observaciones de la auditoría estática D55
  (auditoría transaccional, serialización con `FOR UPDATE`/`FOR SHARE`,
  liveness/readiness acotados, etiqueta admin, pruebas de roles) quedaron
  corregidas en D56. Faltan E2E de navegador, segunda auditoría/lectura
  independiente y commit. No hay pagos automáticos reales (Mercado Pago) ni
  conciliación bancaria.
- Endurecimiento Fase 9: RLS como defensa en profundidad, rotación de
  secretos, copia externa de backups y prueba de recuperación ante fallo;
  monitoreo/alertas y revisión de dependencias con `npm audit` (D57: revisión
  hecha sin `--force`; quedan 3 high / 0 critical en producción por cadena
  `prisma`/`effect` y 2 critical dev `vitest`/`tinypool` + 1 moderate en el
  audit completo, con correcciones automáticas que exigen upgrades mayores no
  aplicados). Además la resolución instalada deja `prisma` CLI y cliente
  generado en 7.10.1 frente a `@prisma/client` y `@prisma/adapter-pg` 7.10.0:
  desalineación de parche no soportada oficialmente (D58), pendiente de
  alinear con autorización y `prisma generate` antes de verificar el build de
  producción. Los backups post-migración locales están
  verificados por TOC, pero no restaurados. La guardia de configuración de
  producción (`assertProductionConfigReady`, incluida la validación de hosts
  locales/IPv6) y `/ready` (sondeo acotado a 2 s; `/health` no espera a la base y
  reporta el último estado conocido) están implementados; el despliegue real,
  TLS, orquestación y checklist completa siguen pendientes
  (`docs/DEPLOYMENT.md`, `docs/OPERATIONS.md`, `docs/LAUNCH_CHECKLIST.md`).

## 7. Higiene permanente

- Secretos solo en `.env` (nunca versionado); logs sin contraseñas, tokens ni
  PII innecesaria; `AuditLog` en registro/login/logout (y fallos); CORS
  restringido; Helmet; JSON limitado a 1 MB; errores sin detalles internos.
- Subidas (Fase 3b): MIME restringido (jpeg/png/webp), tope de tamaño por
  entorno, nombres aleatorios por servidor, aislamiento por tenant en disco,
  borrado con ruta reconstruida de forma segura (anti-traversal).
- Inventario (Fase 3c): mutaciones solo OWNER/ADMIN con CSRF; `tenantId` y
  responsable resueltos en servidor (nunca del cliente); sin stock negativo;
  claves de idempotencia por tenant.
- Importación CSV (Fase 3d): solo OWNER/ADMIN con CSRF; memoria sin temporales
  en disco; topes de MB/filas/errores; cabeceras estrictas; rechazo de
  fórmulas y saltos de línea; errores sin datos de otros tenants; expiración
  y confirmación única con reclamo optimista.
- Panel web (Fase 3e): sesión por cookies (`credentials: include`, CSRF en
  mutaciones); sin tokens en `localStorage`; tenant elegido solo entre los
  propios (`/tenants/mine`, en memoria); acciones ocultas por rol sin
  depender de eso (el backend autoriza); sin secretos en el código.
- Tienda pública (Fase 4a): endpoints sin auth bajo rate-limit global;
  tenant resuelto en servidor desde el slug; DTO mínimo sin datos
  administrativos; carrito local solo con ids+cantidades (precios/stock
  siempre del servidor, tope 50 líneas).
- Compra pública (B5.0–B5.3): cookies de invitado/checkout `HttpOnly` y
  hasheadas en base; sin PII en carrito; respuestas 404 genéricas para no
  enumerar tokens/pedidos; recálculo server-side de todos los importes; sin
  logs de tokens ni datos de contacto.
