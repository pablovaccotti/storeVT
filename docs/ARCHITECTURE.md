# Arquitectura

> **Estado:** 2026-11-18. Describe la implementación actual. Las referencias
> `ARCH §9` en decisiones antiguas (D15/D31) señalan el diseño original; las
> diferencias están resumidas en §11. El schema actual incluye **16
> migraciones y 25 tablas públicas** (24 de dominio + `_prisma_migrations`);
> DEV y TEST siguen en **15/15 y 23 tablas** porque
> `20261021130000_shipping_zones` solo se validó en una base aislada. Suite API
> completa **204/204** (histórica, no reejecutada); admin **41/41** y
> storefront **62/62** el 2026-11-18; E2E de navegador pendiente.

## 1. Visión y alcance

Sistema digital del negocio propio (marca única) con dos áreas en una misma web
pública: **Tienda** de electrodomésticos (prioridad del lanzamiento) y
**Servicios profesionales** (posterior). La tienda usa backend modular,
aislamiento por tenant y roles, pero no desarrolla funciones SaaS prematuras
(D18).

El lanzamiento actual cubre catálogo, stock, panel interno, storefront, carrito,
checkout, pedido pendiente, reserva de stock y envíos manuales por zonas con
retiro. Pagos reales, promociones, panel comercial, integración logística y
endurecimiento están planificados.

## 2. Estilo arquitectónico

- **Monolito modular** con API REST versionada `/api/v1`. Sin microservicios,
  Redis ni colas: no hay necesidad demostrada para el alcance actual.
- **Monorepo npm workspaces:** `apps/*` desplegables y `packages/*` con
  contratos/utilidades.
- **Módulos de dominio** en `apps/api/src/modules/`:
  - `identity`: auth, sesiones, CSRF, auditoría.
  - `tenants`: tenants, tiendas, membresías.
  - `catalog`: categorías, productos, variantes, imágenes, inventario e
    importación CSV.
  - `storefront`: catálogo público, carrito, checkout, cotización de envío y
    pedidos.
  - `shipping`: configuración administrativa de retiro, zonas y tarifas; el
    envío gratis está deshabilitado por política comercial (D39).
  - `admin-orders`: administración de pedidos del tenant, con filtros,
    detalle y resumen agregado, más acciones autorizadas (cancelar, avanzar
    estado y confirmar/rechazar transferencias).
  - `audit`: consulta de solo lectura y exportación CSV de la auditoría del
    tenant para OWNER/ADMIN (B8.1).
  - Los módulos futuros (`payments`, `promotions`, `services`) todavía no
    existen.
- **Regla de capas:** `routes → controller → service → repository`. Los
  controladores no acceden a Prisma directamente; los servicios no conocen
  `req`/`res`; el alcance de tenant se aplica en la capa de datos.
- **Contratos compartidos:** `packages/validation` (Zod) y `packages/shared`
  (tipos y utilidades puras). No existe `packages/ui`; cada frontend mantiene
  sus componentes.

## 3. Aplicaciones

| App                 | Directorio            | Estado      | Responsabilidad                                                                             |
| ------------------- | --------------------- | ----------- | ------------------------------------------------------------------------------------------- |
| API                 | `apps/api`            | Activa      | REST `/api/v1`, auth, catálogo, carrito, checkout, envíos, pedidos                          |
| Storefront          | `apps/storefront`     | Activo      | Home, catálogo, producto, carrito, checkout y pedido                                        |
| Admin del negocio   | `apps/admin`          | Activo      | Login, resumen, pedidos, catálogo, inventario, importación, envíos, abandonados y auditoría |
| Admin de plataforma | `apps/platform-admin` | Placeholder | Fase 8 reducida; no es panel SaaS                                                           |

El admin consulta pedidos y ejecuta las acciones habilitadas por el backend
(B7.3a/B7.3b), dispara el barrido de carritos abandonados y gestiona el equipo
y la auditoría (B8.1), pero **no** gestiona clientes ni pagos reales. El
storefront no procesa pagos.
Ambos frontends usan el proxy `/api` de Vite en desarrollo y cookies de sesión
del mismo origen.

```text
apps/storefront  Vite :5173 ─┐
apps/admin       Vite :5174 ─┤
                             ▼
                    apps/api Express :3001
                    /api/v1 + /uploads
                             │
                 Prisma 7 + adapter-pg
                             ▼
                    PostgreSQL 16 :5432
```

## 4. Superficie HTTP

La API no tiene contrato OpenAPI (B1.8 pendiente). Grupos implementados:

| Grupo              | Prefijo aproximado                                                                  | Auth                        | Uso                                                        |
| ------------------ | ----------------------------------------------------------------------------------- | --------------------------- | ---------------------------------------------------------- |
| Health             | `/health`                                                                           | No                          | Estado de proceso y DB                                     |
| Auth               | `/auth`                                                                             | Mixta                       | Registro, login, logout, `me`                              |
| Tenants/stores     | `/tenants`                                                                          | Sesión + rol                | Membresías, tienda propia                                  |
| Catálogo admin     | `/tenants/:tenantId/categories`, `/products`, `/variants`, `/inventory`, `/imports` | Sesión + tenant             | CRUD, stock, imágenes, CSV                                 |
| Envíos admin       | `/tenants/:tenantId/stores/:storeId/shipping`                                       | Sesión + OWNER/ADMIN        | Retiro, zonas/tarifas; envío gratis deshabilitado          |
| Pedidos admin      | `/tenants/:tenantId/orders`                                                         | Sesión + rol                | Listado/detalle y acciones OWNER/ADMIN; STAFF solo lectura |
| Storefront público | `/public/stores/:storeSlug`                                                         | No                          | Tienda, categorías, productos, validación de carrito       |
| Carrito público    | `/public/stores/:storeSlug/cart`                                                    | Cookie de invitado o sesión | Carrito persistido y fusión                                |
| Checkout           | `/public/stores/:storeSlug/checkout`                                                | Cookie de checkout          | Pasos, resumen de envío y confirmación                     |
| Pedidos            | `/public/stores/:storeSlug/orders`                                                  | Dueño (token/sesión)        | Consulta y cancelación de PENDING                          |

Las mutaciones de sesión exigen CSRF; las de invitado usan token/cookie
`HttpOnly` rotativo. Los errores se normalizan sin exponer detalles internos.

## 5. Datos y multi-tenancy

- PostgreSQL 16 + Prisma 7 con `@prisma/adapter-pg`.
- **Tenant = comercio**. Las entidades comerciales llevan `tenantId` y las de
  tienda también `storeId`; los índices únicos son compuestos por tenant.
- El tenant se resuelve **en servidor**:
  - admin: sesión + membresía (`requireTenant`/`requireRole`);
  - público: slug de tienda activa;
  - nunca se confía en un `tenantId` del cliente.
- Dinero: `Decimal(12,2)` y moneda explícita (`ARS`). Los importes se
  recalculan en servidor; el frontend solo formatea.
- Stock: `InventoryMovement` es la única vía de cambio; `stock = Σ quantity`.
  Las reservas de pedido descuentan físicamente el stock y se liberan al
  expirar/cancelar (D26/D36).
- RLS se evalúa como defensa en profundidad en Fase 9, no como control primario.

### 5.1 Modelo actual

El schema define **25 tablas públicas** (24 de dominio +
`_prisma_migrations`) con la migración nueva. DEV y TEST todavía tienen 23
porque `20261021130000_shipping_zones` no se aplicó allí:

`Tenant`, `User`, `Membership`, `Store`, `Category`, `Product`,
`ProductVariant`, `ProductImage`, `ProductCategory`, `InventoryMovement`,
`ProductImport`, `Session`, `AuditLog`, `Cart`, `CartItem`, `CheckoutSession`,
`Order`, `OrderItem`, `OrderEvent`, `StockReservation`, `StoreShippingConfig`,
`ShippingZone`, `ShippingZoneMethod`, `AbandonToken`.

Enums actuales: `Role`, `TenantStatus`, `StoreStatus`, `ProductStatus`,
`MovementType`, `ImportStatus`, `CartStatus`, `CheckoutStatus`, `CheckoutStep`,
`OrderStatus`, `PaymentStatus`, `ReservationStatus`, `FulfillmentType`.

**No implementado todavía:** `Customer`, `Address`, `Payment`, `Refund`,
`Shipment`, `ShippingProvider`, `RecoveryAttempt`, `NotificationLog`, `Coupon`,
`Promotion`, `PaymentEvent`, `Subscription`.

### 5.2 Decisiones de modelo relevantes

- **Carrito:** `Cart`/`CartItem` con `ownerKey` (usuario o invitado), token de
  invitado hasheado, un solo `ACTIVE` por dueño/tienda, expiración perezosa y
  fusión idempotente al login (D31–D33).
- **Checkout:** `CheckoutSession` con `ownerKey`, `cartId`, token hasheado y
  5 pasos; contacto/dirección en JSON; no hay `Customer`/`Address`. El estado
  final de conversión es `COMPLETED` (D34).
- **Pedido:** `Order` se crea desde REVIEW en `PENDING`, con snapshot de ítems,
  numeración atómica por tenant, evento `order.created` y `paymentStatus`
  `PENDING`; no significa pagado (D35).
- **Reserva:** `StockReservation` es la fuente de verdad del hold; la
  expiración/cancelación libera stock y pasa el pedido a `CANCELLED`
  (D36).
- **Envío:** `StoreShippingConfig` guarda retiro, toggles de pickup/entrega,
  origen y TTL de cotización, y conserva los campos históricos de envío gratis
  deshabilitados por D39. `ShippingZone`/`ShippingZoneMethod` definen cobertura
  y tarifas fijas; `ShippingRateRule` agrega reglas por peso/volumen con
  prioridad y recargos, recalculadas en servidor. Para el flujo Georef, el
  catálogo estático `georef-2026-12-25` y `georef-catalog.ts` resuelven
  provincia/municipio/localidad por IDs y fijan Zona 1 ARS 10.000, Zona 2 ARS
  15.000, Zona 3 CABA ARS 10.000 y Zona 4 sin tarifa automática (cotización
  manual). `Product` guarda logística (peso, medidas, manejo especial).
  `Shipment`/`ShipmentEvent` registran el seguimiento manual; `Shipment` y el
  pedido se sincronizan con la matriz central de `shipment-policy.ts` (A1).
  `ManualShippingQuote` guarda la cotización Z4, su destino canónico, vencimiento
  y hash del token; nunca el token en claro. `StoreCarrierConfig` cifra
  credenciales con `CARRIER_CREDENTIALS_KEY`. Los adaptadores de transportistas
  están pendientes de documentación oficial: no hay cotización, etiquetas ni
  webhooks reales (D66). La administración está en `/envios` y en la API de
  `shipping`; `FulfillmentType` distingue retiro de entrega (D38). La migración
  `20261227120000_manual_shipping_quotes` está autorada y no ejecutada. Sin zonas
  activas no se inventan tarifas de entrega; el retiro sigue disponible según su
  toggle.
- **Abandono:** `AbandonToken` se guarda hasheado, vence a las 24 h y solo se
  consume una vez; hay endpoints de recupero y barrido operativo, pero no
  scheduler (B5.3).
- El diseño original con `Customer`, `Address`, `Payment` y `Shipment` sigue
  documentado en D15–D21; no debe confundirse con lo implementado.

## 6. Flujos actuales

### 6.1 Catálogo y stock

El admin crea categorías, productos y variantes; el precio vive solo en la
variante. Todo cambio de stock genera un `InventoryMovement` idempotente. La
importación CSV guarda un preview validado y confirma en una transacción, sin
sobrescritura silenciosa.

### 6.2 Carrito

1. El storefront valida el catálogo público y crea/recupera un carrito por
   cookie de invitado o sesión.
2. Agregar/actualizar/quitar revalida producto, variante, precio y stock.
3. Al iniciar sesión, el carrito invitado se fusiona con el autenticado de la
   misma tienda.
4. La inactividad deriva a `ABANDONED`/`EXPIRED` de forma perezosa; un carrito
   `ABANDONED` puede reactivarse con actividad.

### 6.3 Checkout

1. CONTACT: contacto del comprador.
2. ADDRESS: retiro (sin dirección) o entrega. Con IDs Georef válidos se resuelve
   y persiste la dirección canónica; sin IDs se mantiene la validación legacy de
   textos.
3. SHIPPING: cotización server-side de retiro o de la zona de entrega (tarifas
   fijas Z1–Z3 por IDs Georef; Z4 sin tarifa automática) y selección de un
   método disponible. En Z4 el cliente solicita cotización manual, el
   administrador registra precio ARS/vencimiento y el cliente acepta el precio
   bloqueado con el enlace seguro; la aceptación no crea pedido ni reserva.
4. PAYMENT: efectivo o transferencia; Mercado Pago se rechaza mientras no
   exista cobro online.
5. REVIEW: subtotal, envío y total recalculados; se persiste la baseline de
   envío (para Z4 incluye el acuerdo de cotización aceptado).

La confirmación crea el pedido en una transacción, valida la baseline, la
vigencia y el destino de la cotización manual aceptada (si corresponde),
recotiza contra la configuración vigente, consume la cotización
`ACCEPTED→CONSUMED` y reserva stock; cualquier fallo revierte todo. Dos compras
no pueden consumir la misma cotización. Si la tarifa o el método cambian, exige
volver a REVIEW (`SHIPPING_CHANGED`). Con la migración aplicada, sin zonas de
entrega el retiro sigue disponible y la entrega responde `SHIPPING_UNAVAILABLE`
(503). El código nuevo no debe desplegarse contra DEV/TEST antes de aplicar
`20261021130000_shipping_zones` y `20261227120000_manual_shipping_quotes`
(esta última solo autorada localmente).

### 6.4 Pedido, reserva y acciones administrativas

- `Order` nace `PENDING` con snapshot inmutable de nombres, SKU y precios.
- `StockReservation` descuenta stock al crear el pedido y libera al expirar o
  cancelar; no hay job periódico, la expiración es perezosa.
- El dueño puede consultar y cancelar un pedido PENDING.
- **Acciones administrativas (B7.3b):** solo OWNER/ADMIN con CSRF. La
  cancelación exige `PENDING` sin pago `APPROVED`, no libera reservas si el
  envío ya fue despachado y registra `order.cancelled`. Los estados avanzan de a
  uno (`PENDING→CONFIRMED→PREPARING→SHIPPED→DELIVERED`) con bloqueo `FOR UPDATE`;
  al confirmar, las reservas pasan a `CONSUMED` sin mover stock. La matriz
  central `shipment-policy.ts` (A1) exige coherencia pedido–envío: un pedido
  `SHIPPED`/`DELIVERED` requiere un envío compatible o lo actualiza
  atómicamente; los eventos de envío sincronizan el pedido; un pedido
  `DELIVERED` bloquea nuevas operaciones de envío y ediciones operativas.
  Retiro no admite transportista ni eventos externos y puede pasar de
  `READY_TO_DISPATCH` a `DELIVERED`. Confirmar una transferencia exige
  `paymentMethod='transfer'` con pedido/pago `PENDING` y deja pago `APPROVED` +
  pedido `CONFIRMED`; rechazarla exige motivo y deja el pedido `PENDING` con
  pago `REJECTED`. No hay pagos reales, reembolsos ni liberación automática al
  rechazar. Efectivo pendiente conserva la política existente (no se aprueba
  automáticamente al crear un envío) y el cobro en efectivo sigue permitido en
  `DELIVERED`.
- **Confirmación genérica (B7.3b-R1):** el endpoint de estado solo permite
  `PENDING → CONFIRMED` con efectivo (cobro al retirar) o con `paymentStatus`
  ya `APPROVED`; no sustituye la confirmación de transferencias ni una futura
  verificación de Mercado Pago. Un pago pendiente de otro medio no consume
  reservas ni confirma el pedido.
- **Integridad del hold (B7.3b-R1):** confirmar exige al menos una reserva
  `ACTIVE`. `expireOrderReservationsLocked` corre con el pedido bloqueado por
  `FOR UPDATE`, libera solo reservas vencidas y cancela el pedido si no queda
  ninguna activa. La confirmación consume exactamente las activas; si hubo
  expiración, la transacción conserva la liberación y responde
  `409 ORDER_RESERVATION_EXPIRED`. Sin reservas responde
  `422 RESERVATION_REQUIRED`. Un vencimiento parcial bloquea la confirmación
  pero no cancela el pedido si aún quedan reservas vigentes.
- **Resumen del panel:** `GET /tenants/:tenantId/orders/summary` devuelve
  conteos por estado y pago del tenant y los últimos 5 pedidos. No calcula
  importes de venta, conversión ni tasas: esas métricas requieren una
  definición comercial que todavía no existe.
- **Búsqueda y exportación (B7.3c/B7.3d):** el listado acepta `search`
  (nombre, email o teléfono del JSON de contacto) y un período `from`/`to` en
  ISO-8601 con offset, calculado por el navegador según su huso. La exportación
  `GET /tenants/:tenantId/orders/export` reutiliza los mismos filtros y roles,
  devuelve CSV UTF-8 con BOM, fecha ISO y códigos canónicos de estado; se corta
  en 5.000 filas e informa el truncamiento por cabeceras. Todas las respuestas
  de pedidos llevan `Cache-Control: no-store`. No agrega importes ni métricas
  que el panel no muestre. Cada exportación deja un evento `order.exported` en
  `AuditLog` sin conservar el archivo ni la búsqueda.

### 6.5 Recupero de abandonados

`AbandonToken` guarda solo el SHA-256 de un token de 24 h. El enlace de
recuperación lleva el token en el fragmento (`#`), de modo que no llega al
servidor ni a los logs; la página `/recuperar` lo envía por POST a
`/public/stores/:storeSlug/cart/recover`. El consumo es atómico y acotado a
tenant/tienda; un carrito invitado sin sesión rota su identidad y uno con
sesión se asigna al usuario si no tiene otro carrito vigente; un carrito de
usuario sin sesión responde `AUTH_REQUIRED`. La detección es operativa: `POST
/tenants/:tenantId/stores/:storeId/abandoned-carts/scan` (OWNER/ADMIN) marca
carritos inactivos y notifica solo con `recoveryOptIn === true`. No hay
scheduler: el barrido se dispara explícitamente. La notificación usa el puerto
`EmailProvider` con adaptadores `none`/`mock`; B5.4b agregó
`RecoveryAttempt`/`NotificationLog`, claim atómico, leases y estados
`AMBIGUOUS`, pero todavía no hay proveedor real ni envío efectivo. El panel
`/abandonados` ejecuta el barrido manual sobre una tienda; el listado detallado
y las métricas siguen pendientes (B5.4).

### 6.6 Auditoría visible

`GET /tenants/:tenantId/audit` expone `AuditLog` en solo lectura para
OWNER/ADMIN, con filtro exacto por acción y período ISO, orden descendente y
paginación estable por `createdAt` + `id`. Solo devuelve eventos con el
`tenantId` autenticado: los registros globales de autenticación, sin tenant, no
se muestran. La respuesta incluye actor, entidad, IP y metadatos, por lo que
lleva `Cache-Control: no-store`. `GET /tenants/:tenantId/audit/export` aplica
los mismos filtros y roles, exporta hasta 5000 filas en CSV con escape de
fórmulas y audita `audit.exported`. No hay retención ni alertas de auditoría;
esas políticas siguen pendientes.

### 6.7 Transferencia de propiedad

El alta de equipo solo permite `ADMIN`/`STAFF`. El OWNER actual cede la
propiedad con `POST /tenants/:tenantId/memberships/:membershipId/ownership`,
confirmando el email de un `ADMIN` del mismo comercio. El repositorio
intercambia los roles en una transacción con guardas para que el comercio nunca
quede sin dueño ni con dos; una carrera responde 409. El dueño anterior pasa a
`ADMIN` y el evento queda en `AuditLog`.

## 7. Seguridad

Los controles y pendientes están en `docs/SECURITY.md`. Resumen:

- Sesión en DB, cookie `HttpOnly`/`SameSite=Lax`/`Secure` en producción y
  CSRF ligado a sesión.
- scrypt versionado, rate-limit en auth, auditoría y roles.
- Alcance de tenant en backend; pruebas A-vs-B.
- Tokens de invitado/checkout/abandono hasheados, no PII en carrito.
- Validación Zod en el borde y recálculo de importes/stock en servidor.
- Sin datos de tarjeta ni integración de pago.

## 8. Integraciones

### Implementadas

- **Almacenamiento local:** `StorageProvider`/`LocalStorageProvider` para
  imágenes en desarrollo; producción requiere un proveedor de objetos.
- **PostgreSQL:** Docker Compose local.
- **CI:** GitHub Actions con Postgres de test.
- **Envíos:** configuración y cotización propias por zonas/retiro, reglas por
  peso/volumen, logística de productos y seguimiento manual de envíos
  (`Shipment`/`ShipmentEvent`); adaptadores de transportistas pendientes de
  documentación oficial, sin API real, etiquetas ni webhooks.

### Diseñadas, no implementadas

- **Pagos:** `PaymentProvider` con Mercado Pago de cuenta propia (D19),
  `MockProvider` etiquetado, webhooks verificados e idempotencia. No existe
  código de cobro.
- **Notificaciones:** puerto `EmailProvider` con adaptadores `none` (seguro por
  defecto) y `mock` (development/test), contrato de aceptación/ambigüedad,
  fuente única de proveedores, capacidades declaradas con guards de
  reconciliación/webhooks, reconciliación opcional y contrato de webhooks sobre
  bytes crudos con política de timestamp/replay (D46/D49/D50). La UI distingue
  aceptación de entrega confirmada. No hay proveedor real, scheduler, reintentos
  ni envío efectivo; el estado `DELIVERED` requiere schema/migración.
- **Logística:** no hay `ShippingProvider` real, etiquetas, webhooks ni
  integración con transportistas; `Andreani`/`Correo Argentino` son adaptadores
  pendientes etiquetados (`PENDING_OFFICIAL_DOCUMENTATION`).
- **Promociones y cupones:** solo diseño de roadmap.

## 9. Infraestructura y operación

- `docker-compose.yml`: PostgreSQL 16 en `localhost:5433`, base
  `ecommerce_saas_dev`, healthcheck.
- `.env` no versionado; `.env.example` documenta valores locales.
- Logs JSON con pino y middleware de errores centralizado; sin PII ni secretos.
- CI: install → generación de Prisma → migraciones de test → typecheck → tests.
- Backups locales con `pg_dump`: pre-migración restaurado y verificado, y
  backups post-migración DEV/TEST verificados por TOC el 2026-10-21. Falta
  restaurar los nuevos, copia externa, retención y prueba de recuperación ante
  fallo de migración (Fase 9).
- No hay despliegue de producción, monitoreo ni tareas programadas.

## 10. Estrategia de pruebas

- **Unitarias/componentes:** Vitest + Testing Library (admin, storefront,
  paquetes).
- **Integración API:** Postgres real dedicado `ecommerce_saas_test` (D17/D30);
  la suite completa exige migraciones al día.
- **E2E HTTP:** script de los recorridos principales, 22/22 en la última
  ejecución registrada (2026-10-16); no es E2E de navegador.
- **E2E de navegador:** pendiente.
- La suite API completa reportó **204/204**, admin **24/24** y storefront
  **58/58** el 2026-10-21. La API se ejecutó contra una base temporal aislada
  con **16/16** migraciones; DEV/TEST no se migraron. Los tests de integración
  no sustituyen el E2E de navegador.
- Datos deterministas y base de test fail-closed; nunca pruebas destructivas
  sobre desarrollo.

## 11. Desviaciones respecto del diseño original

| Diseño original (D15–D21)                   | Implementación actual                                                 |
| ------------------------------------------- | --------------------------------------------------------------------- |
| `Customer` y `Address` normalizados         | `ownerKey` + `contactJson`/`addressJson`; sin modelos                 |
| `Cart.checkoutStep`                         | `CheckoutSession.currentStep`                                         |
| `Order` creado al iniciar el pago           | `Order PENDING` creado desde REVIEW; no hay pago                      |
| `Payment`/`Refund`/`PaymentEvent`           | No existen; `paymentStatus` queda PENDING                             |
| `Shipment`/`ShippingMethod`/zonas           | Zonas, reglas, retiro y seguimiento manual; transportistas pendientes |
| `CartRecoveryToken`                         | `AbandonToken` (hash, 24 h)                                           |
| `RecoveryAttempt`/`NotificationLog`         | No existen; recupero incompleto                                       |
| `CONVERTED` como estado de carrito/checkout | `COMPLETED` en checkout; carrito `CONVERTED`                          |
| Panel admin con pedidos/configuración       | Catálogo, inventario, importación, envíos y lectura de pedidos        |

Las decisiones históricas se conservan en `docs/DECISIONS.md`; este documento
no las reescribe.
