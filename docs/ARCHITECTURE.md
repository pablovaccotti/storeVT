# Arquitectura

> **Estado:** 2026-10-21. Describe la implementación actual. Las referencias
> `ARCH §9` en decisiones antiguas (D15/D31) señalan el diseño original; las
> diferencias están resumidas en §11. La base de desarrollo tiene 8 migraciones
> aplicadas y 7 pendientes.

## 1. Visión y alcance

Sistema digital del negocio propio (marca única) con dos áreas en una misma web
pública: **Tienda** de electrodomésticos (prioridad del lanzamiento) y
**Servicios profesionales** (posterior). La tienda usa backend modular,
aislamiento por tenant y roles, pero no desarrolla funciones SaaS prematuras
(D18).

El lanzamiento actual cubre catálogo, stock, panel interno, storefront, carrito,
checkout, pedido pendiente y reserva de stock. Pagos reales, envíos
administrables, promociones, panel comercial y endurecimiento están planificados.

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
  - `storefront`: catálogo público, carrito, checkout y pedidos.
  - Los módulos futuros (`payments`, `shipping`, `promotions`, `services`)
    todavía no existen.
- **Regla de capas:** `routes → controller → service → repository`. Los
  controladores no acceden a Prisma directamente; los servicios no conocen
  `req`/`res`; el alcance de tenant se aplica en la capa de datos.
- **Contratos compartidos:** `packages/validation` (Zod) y `packages/shared`
  (tipos y utilidades puras). No existe `packages/ui`; cada frontend mantiene
  sus componentes.

## 3. Aplicaciones

| App                 | Directorio            | Estado      | Responsabilidad                                                 |
| ------------------- | --------------------- | ----------- | --------------------------------------------------------------- |
| API                 | `apps/api`            | Activa      | REST `/api/v1`, auth, catálogo, carrito, checkout, pedidos      |
| Storefront          | `apps/storefront`     | Activo      | Home, catálogo, producto, carrito, checkout y pedido            |
| Admin del negocio   | `apps/admin`          | Activo      | Login, resumen, productos, categorías, inventario e importación |
| Admin de plataforma | `apps/platform-admin` | Placeholder | Fase 8 reducida; no es panel SaaS                               |

El admin **no** gestiona pedidos, clientes, tarifas de envío ni abandonados. El
storefront no procesa pagos. Ambos frontends usan el proxy `/api` de Vite en
desarrollo y cookies de sesión del mismo origen.

```text
apps/storefront  Vite :5173 ─┐
apps/admin       Vite :5174 ─┤
                             ▼
                    apps/api Express :3001
                    /api/v1 + /uploads
                             │
                 Prisma 7 + adapter-pg
                             ▼
                    PostgreSQL 16 :5433
```

## 4. Superficie HTTP

La API no tiene contrato OpenAPI (B1.8 pendiente). Grupos implementados:

| Grupo              | Prefijo aproximado                                                                  | Auth                        | Uso                                                  |
| ------------------ | ----------------------------------------------------------------------------------- | --------------------------- | ---------------------------------------------------- |
| Health             | `/health`                                                                           | No                          | Estado de proceso y DB                               |
| Auth               | `/auth`                                                                             | Mixta                       | Registro, login, logout, `me`                        |
| Tenants/stores     | `/tenants`                                                                          | Sesión + rol                | Membresías, tienda propia                            |
| Catálogo admin     | `/tenants/:tenantId/categories`, `/products`, `/variants`, `/inventory`, `/imports` | Sesión + tenant             | CRUD, stock, imágenes, CSV                           |
| Storefront público | `/public/stores/:storeSlug`                                                         | No                          | Tienda, categorías, productos, validación de carrito |
| Carrito público    | `/public/stores/:storeSlug/cart`                                                    | Cookie de invitado o sesión | Carrito persistido y fusión                          |
| Checkout           | `/public/stores/:storeSlug/checkout`                                                | Cookie de checkout          | Pasos, resumen de envío y confirmación               |
| Pedidos            | `/public/stores/:storeSlug/orders`                                                  | Dueño (token/sesión)        | Consulta y cancelación de PENDING                    |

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

Tablas públicas presentes con las 8 migraciones aplicadas (13 tablas de dominio

- `_prisma_migrations` = 14):

`Tenant`, `User`, `Membership`, `Store`, `Category`, `Product`,
`ProductVariant`, `ProductImage`, `ProductCategory`, `InventoryMovement`,
`ProductImport`, `Session`, `AuditLog`.

Con las 7 migraciones pendientes se agregan 9 tablas y se alcanzan 23 tablas
públicas (22 de dominio):

`StoreShippingConfig`, `Cart`, `AbandonToken`, `CartItem`, `CheckoutSession`,
`Order`, `OrderItem`, `OrderEvent`, `StockReservation`.

Enums actuales: `Role`, `TenantStatus`, `StoreStatus`, `ProductStatus`,
`MovementType`, `ImportStatus`. Las migraciones pendientes agregan estados de
carrito, checkout, pedido, pago y reserva.

**No implementado todavía:** `Customer`, `Address`, `Payment`, `Refund`,
`Shipment`, `ShippingZone`, `ShippingMethod`, `RecoveryAttempt`,
`NotificationLog`, `Coupon`, `Promotion`, `PaymentEvent`, `Subscription`.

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
- **Envío:** `StoreShippingConfig` guarda tarifas por tienda. En esta etapa
  solo se lee; no hay endpoint administrativo y la tabla está vacía (D37).
- **Abandono:** `AbandonToken` se guarda hasheado, vence a las 24 h y solo se
  consume una vez; no hay endpoints ni scheduler (B5.3).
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
2. ADDRESS: dirección de entrega.
3. SHIPPING: método seleccionado y tarifa calculada en servidor.
4. PAYMENT: método de pago (sin cobro).
5. REVIEW: subtotal, envío y total recalculados; se persiste la baseline de
   envío.

La confirmación crea el pedido en una transacción, valida la baseline de envío
y reserva stock. Si la tarifa o el método cambian, exige volver a REVIEW
(`SHIPPING_CHANGED`). En producción, sin configuración de envío, responde
`SHIPPING_UNAVAILABLE` (503).

### 6.4 Pedido y reserva

- `Order` nace `PENDING` con snapshot inmutable de nombres, SKU y precios.
- `StockReservation` descuenta stock al confirmar y libera al expirar o
  cancelar; no hay job periódico, la expiración es perezosa.
- El dueño puede consultar y cancelar un pedido PENDING.
- No hay transiciones a pago aprobado, preparación, envío ni entrega.

### 6.5 Recupero de abandonados

Existen `AbandonToken` y servicios de generación/consumo y de transición a
`ABANDONED`. **No** hay endpoints públicos, tarea programada, email,
`RecoveryAttempt`, `NotificationLog` ni panel. El flujo no está operativo.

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

### Diseñadas, no implementadas

- **Pagos:** `PaymentProvider` con Mercado Pago de cuenta propia (D19),
  `MockProvider` etiquetado, webhooks verificados e idempotencia. No existe
  código de cobro.
- **Notificaciones:** `NotificationPort`/`LogNotification` previstos (D21);
  sin proveedor de email.
- **Envíos:** cálculo fijo/retiro y administración de tarifas (D37/B7.2);
  no hay `ShippingProvider` ni UI.
- **Promociones y cupones:** solo diseño de roadmap.

## 9. Infraestructura y operación

- `docker-compose.yml`: PostgreSQL 16 en `localhost:5433`, base
  `ecommerce_saas_dev`, healthcheck.
- `.env` no versionado; `.env.example` documenta valores locales.
- Logs JSON con pino y middleware de errores centralizado; sin PII ni secretos.
- CI: install → generación de Prisma → migraciones de test → typecheck → tests.
- Backups locales con `pg_dump`; restauración aislada verificada el
  2026-10-21. Falta copia externa, retención y prueba de recuperación ante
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
- La suite API completa (163/163 al 2026-10-16) no se ejecutó después de
  B5.2c/B5.3. Los tests nuevos con mocks (30/30) no sustituyen integración.
- Datos deterministas y base de test fail-closed; nunca pruebas destructivas
  sobre desarrollo.

## 11. Desviaciones respecto del diseño original

| Diseño original (D15–D21)                   | Implementación actual                                 |
| ------------------------------------------- | ----------------------------------------------------- |
| `Customer` y `Address` normalizados         | `ownerKey` + `contactJson`/`addressJson`; sin modelos |
| `Cart.checkoutStep`                         | `CheckoutSession.currentStep`                         |
| `Order` creado al iniciar el pago           | `Order PENDING` creado desde REVIEW; no hay pago      |
| `Payment`/`Refund`/`PaymentEvent`           | No existen; `paymentStatus` queda PENDING             |
| `Shipment`/`ShippingMethod`/zonas           | `StoreShippingConfig` de solo lectura; sin UI         |
| `CartRecoveryToken`                         | `AbandonToken` (hash, 24 h)                           |
| `RecoveryAttempt`/`NotificationLog`         | No existen; recupero incompleto                       |
| `CONVERTED` como estado de carrito/checkout | `COMPLETED` en checkout; carrito `CONVERTED`          |
| Panel admin con pedidos/configuración       | Solo catálogo, inventario e importación               |

Las decisiones históricas se conservan en `docs/DECISIONS.md`; este documento
no las reescribe.
