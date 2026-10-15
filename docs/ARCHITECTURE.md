# Arquitectura

## 1. Visión

Sistema digital del negocio propio (marca única) con dos áreas en una misma
web pública: **Tienda** de electrodomésticos (prioridad del lanzamiento) y
**Servicios profesionales** (posterior). Backend único modular que conserva
aislamiento por tenant y roles para una eventual evolución multi-comercio,
sin desarrollar funciones SaaS prematuras (D18).

## 2. Estilo arquitectónico

- **Monolito modular** con API REST versionada (`/api/v1`). Sin microservicios,
  Redis ni colas hasta tener una necesidad concreta y documentada.
- **Monorepo npm workspaces**: `apps/*` (desplegables) + `packages/*` (librerías).
- **Módulos de dominio** dentro de `apps/api/src/modules/` (uno por fase):
  `identity`, `catalog`, `inventory`, `storefront`, `orders`, `payments`,
  `shipping`, `promotions`, `billing`, `platform`. Cada módulo con
  `routes.ts`, `controller.ts`, `service.ts`, `repository.ts`, `schemas.ts`
  según tamaño. Regla: los controladores no acceden a Prisma directamente;
  los servicios no conocen `req/res`.
- **Contratos compartidos**: `packages/validation` (Zod, única fuente de verdad
  para validación cliente/servidor) y `packages/shared` (tipos y utilidades
  puras, sin dependencias de Node ni de React).

## 3. Aplicaciones

| App               | Directorio            | Fase | Responsabilidad                              |
| ----------------- | --------------------- | ---- | -------------------------------------------- |
| API               | `apps/api`            | 1    | REST `/api/v1`, auth, lógica de negocio      |
| Web pública       | `apps/storefront`     | 4    | Marca única: Tienda; Servicios (posterior)   |
| Panel del negocio | `apps/admin`          | 3–7  | Dashboard, productos, pedidos, configuración |
| Admin plataforma  | `apps/platform-admin` | dif. | Diferido: solo lo que pida el negocio (F. 8) |

Rutas, permisos y responsabilidades separados; componentes/tipos compartidos
vía `packages/ui` (fase de frontends).

## 4. Datos y multi-tenancy

- PostgreSQL 16 + Prisma 7. Migraciones versionadas en `prisma/migrations`.
- **Tenant = comercio (`Tenant`)**. Toda entidad comercial lleva `tenantId`
  explícito con FK e índices compuestos (`@@unique([tenantId, slug])`, etc.).
- Resolución del tenant **siempre desde identidad validada** (sesión/membresía),
  nunca desde un `tenantId` enviado por el cliente. Middleware `requireTenant`
  - helper `scopedWhere(tenantId)` en repositorios.
- RLS de PostgreSQL se evalúa como defensa en profundidad en Fase 9, no como
  mecanismo primario (documentar `SET LOCAL app.tenant_id` por transacción).
- Dinero: `Decimal(12,2)` + `currency` explícita (`ARS`); históricos copiados
  en `OrderItem` (precio, nombre, variante) para inmutabilidad del pedido.
- Stock: historial `InventoryMovement` como única vía de cambio (3c);
  entradas/salidas atómicas, ajustes optimistas, idempotencia por clave;
  reserva con expiración + liberación para checkout (diseño en Fase 5).

Modelo inicial (Fase 1): `Tenant`, `User`, `Membership`, enum `Role`
(`PLATFORM_ADMIN`, `OWNER`, `ADMIN`, `STAFF`, `CUSTOMER`). Sesiones y auditoría
en Fase 2 (`Session`, `AuditLog`). El dominio comercial se diseña en §9 y sus
entidades se agregan en sus fases (ver `docs/ROADMAP.md`).

## 5. Seguridad

- Sesiones en cookie `HttpOnly`, `Secure`, `SameSite=Lax` + CSRF ligado a
  sesión (ver `docs/SECURITY.md`).
- Contraseñas con scrypt versionado (D13); rate-limit en auth; auditoría en
  `AuditLog` para operaciones sensibles.
- CORS restringido por origen configurado; Helmet; paginación con límites;
  logs sin secretos ni PII innecesaria; `docs/SECURITY.md` como referencia.
- Credenciales de Mercado Pago de la cuenta propia por variables de entorno
  (D19); el modelo multi-vendedor queda explícitamente diferido
  (ver `docs/MERCADO_PAGO.md` en Fase 6).

## 6. Integraciones (diseño por interfaces)

- **Pagos**: interfaz `PaymentProvider` (`createPreference`, `handleWebhook`,
  `getPaymentStatus`, `refund`). Cuenta propia del negocio por variables de
  entorno (D19); `MercadoPagoProvider` + `MockProvider` para desarrollo.
  Webhooks con verificación de firma, idempotencia por `providerEventId` y
  conciliación por consulta oficial.
- **Notificaciones**: puerto `NotificationPort` con adaptador `LogNotification`
  hasta elegir proveedor (D21); cada intento registra consentimiento y estado.
- **Envíos**: interfaz `ShippingProvider` + métodos manuales configurados por
  el comerciante (retiro, entrega local, tarifa fija, gratis condicionado).
  Cálculo siempre en servidor (Fase 7, `docs/SHIPPING.md`).
- **Almacenamiento de imágenes**: interfaz `StorageProvider`
  (`LocalStorageProvider` en dev, S3-compatible en prod), nombres seguros,
  validación de tipo/tamaño.

## 7. Infraestructura y operación

- `docker-compose.yml`: Postgres 16 para desarrollo local (healthcheck).
- Variables en `.env` (nunca versionado); `.env.example` documentado.
- Logs estructurados (pino, JSON) + middleware de errores centralizado que no
  expone detalles internos.
- CI (GitHub Actions): install → `prisma generate` → typecheck → tests.
- Backups: `pg_dump` programado + procedimiento de restauración probado
  (Fase 9, `docs/DEPLOYMENT.md`).

## 8. Estrategia de pruebas

Pirámide: unitarias (precios, descuentos, stock, permisos, envío) →
integración (API + Postgres real, aislamiento tenant, idempotencia webhooks) →
E2E (los 10 recorridos del brief, desde Fase 4). Datos deterministas y
aislados; jamás pruebas destructivas sobre datos reales.

## 9. Dominio comercial: entidades, estados y consistencia (Fases 4–7)

Diseño previo a cualquier migración comercial. Sin entidades duplicadas: cada
concepto existe una sola vez y todo lo comercial cuelga de `tenantId`.

### 9.1 Entidades

- **Compra**: `Customer` (por tenant, opcionalmente ligado a `User`),
  `Address` (entrega/facturación), `Cart` (`tenantId`, `customerId?`,
  `status`, `lastActivityAt`, `checkoutStep`, `convertedOrderId?`),
  `CartItem` (variante, cantidad, precio snapshot solo informativo: el
  precio válido se recalcula en servidor).
- **Checkout**: `CheckoutSession` (`token` seguro único, `cartId`,
  `customerId?`, `orderId?`, `currentStep`, `contactJson`, `addressId?`,
  `shippingMethodId?`, `paymentMethod`, `expiresAt`). Un checkout pertenece a
  un único carrito de un único tenant; expiran y no se reutilizan tras
  convertir.
- **Pedido**: `Order` (`tenantId`, `number` único por tenant, `status`,
  `paymentStatus`, `shipmentStatus`, `currency`, totales server-side,
  `contactJson`, `addressId`), `OrderItem` (snapshot inmutable: nombre,
  variante, SKU, precio y descuento aplicados), `OrderEvent` (historial).
- **Pagos**: `Payment` (`orderId`, `provider`, `providerPaymentId?`,
  `status`, `amount`, idempotencia por `providerEventId` en `PaymentEvent`),
  `Refund` (según capacidad real del proveedor). Los cobros del SaaS
  (`Subscription`) son un dominio separado y nunca comparten `Payment`.
- **Envíos**: `ShippingMethod` (manual por comercio: retiro, entrega local,
  tarifa fija, gratis condicionado), `ShippingZone` (localidades/CP),
  `Shipment` (`orderId`, `status`, `trackingNumber?`, `ShipmentEvent`).
- **Recupero**: `CartRecoveryToken` (`cartId`, token único, `expiresAt`,
  `usedAt?`, un solo uso efectivo), `RecoveryAttempt`
  (`cartId`, `channel`, `status`: enviado/entregado/convertido/fallido,
  consentimiento registrado), `NotificationLog` (email hoy, WhatsApp futuro).
- **Promociones**: `Coupon`/`Promotion` con vigencia, límites, mínimos y
  alcance (ya previstas; se detallan en Fase 7).

### 9.2 Máquinas de estado (transiciones permitidas)

- `Order.status`: `PENDING → CONFIRMED → PREPARING → SHIPPED → DELIVERED`;
  laterales: `→ CANCELLED` (desde `PENDING`/`CONFIRMED`), `→ REFUNDED`
  (vía `Refund` aceptado). Ninguna transición retrocede salvo `CANCELLED`.
- `Payment.status`: `PENDING → APPROVED | REJECTED | CANCELLED`;
  `APPROVED → REFUNDED` (total/parcial). Solo un webhook **verificado** o la
  conciliación oficial mueven desde `PENDING`; jamás el retorno del navegador
  ni el frontend.
- `Shipment.status`: `PENDING → PREPARING → DISPATCHED → DELIVERED`;
  `→ CANCELLED`. El comerciante solo puede preparar/despachar pedidos con
  `paymentStatus = APPROVED` (o pago contra entrega si el método lo define).
- `Cart.status`: `ACTIVE → ABANDONED → RECOVERED | CONVERTED | EXPIRED`.
  `ABANDONED` solo por la política documentada (§9.4); `CONVERTED` solo vía
  pedido confirmado/pagado.
- `CheckoutSession`: avanza `CONTACT → ADDRESS → SHIPPING → PAYMENT →
REVIEW → CONVERTED | EXPIRED`; cada paso revalida en servidor.

### 9.3 Reglas de consistencia

1. Importes (productos, descuentos, envío, total) calculados en servidor;
   el cliente envía selecciones, nunca totales.
2. Un carrito/checkout/pedido pertenece a un solo tenant; el enlace de
   recupero restaura y **revalida** precios, stock y promociones.
3. Stock: sin decremento al abrir el checkout; reserva con expiración y
   liberación explícita; protección anti-sobreventa transaccional.
4. Pedido pendiente creado al iniciar el pago; pago aprobado solo por evento
   verificado; idempotencia ante webhooks repetidos o desordenados.
5. Reembolsos y cancelaciones según estado y capacidad real del proveedor;
   todo cambio relevante queda en `OrderEvent`/`PaymentEvent`/`ShipmentEvent`.

### 9.4 Política de abandono (configurable, por tienda a futuro)

- Umbral por defecto `CART_ABANDONED_AFTER_MINUTES = 1440` (24 h) desde
  `lastActivityAt`, con progreso mínimo (`checkoutStep > CONTACT` o email
  conocido) para evitar ruido.
- Exclusiones: carritos `CONVERTED`/`EXPIRED`; checkouts con pago `PENDING`
  dentro de la ventana de verificación (sin recordatorios mientras haya una
  operación por conciliar); un solo recupero activo por carrito.
- Notificaciones solo con datos de contacto provistos por el comprador y
  consentimiento registrado; cada envío/intento/conversión se audita.
