# Arquitectura

## 1. Visión

Plataforma SaaS multitienda para ecommerce en Argentina: un backend único
multi-tenant con tres frontends diferenciados (tienda pública, panel del
comerciante, administración de plataforma).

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
| Tienda pública    | `apps/storefront`     | 4    | Catálogo público, carrito, checkout          |
| Panel comerciante | `apps/admin`          | 3–7  | Dashboard, productos, pedidos, configuración |
| Admin plataforma  | `apps/platform-admin` | 8    | Comercios, planes, auditoría                 |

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
- Stock: sin decremento al abrir el checkout; reserva con expiración +
  liberación (diseño en Fase 5).

Modelo inicial (Fase 1): `Tenant`, `User`, `Membership`, enum `Role`
(`PLATFORM_ADMIN`, `OWNER`, `ADMIN`, `STAFF`, `CUSTOMER`). El resto de
entidades del §6 del brief se agregan en sus fases (ver `docs/ROADMAP.md`).

## 5. Seguridad

- Sesiones en cookie `HttpOnly`, `Secure`, `SameSite=Lax` + CSRF por token
  doble-submit (detalle en Fase 2, `docs/SECURITY.md`).
- Argon2id o bcrypt para contraseñas; rate-limit en auth; auditoría en
  `AuditLog` para operaciones sensibles.
- CORS restringido por origen configurado; Helmet; paginación con límites;
  logs sin secretos ni PII innecesaria; `docs/SECURITY.md` como referencia.
- Credenciales de Mercado Pago por comercio, cifradas (clave fuera de la base
  y del repo). Nunca una cuenta única de la plataforma salvo modelo de negocio
  explícito (ver `docs/MERCADO_PAGO.md` en Fase 6).

## 6. Integraciones (diseño por interfaces)

- **Pagos**: interfaz `PaymentProvider` (`createPreference`, `handleWebhook`,
  `getPaymentStatus`, `refund`). Implementación Fase 6: `MercadoPagoProvider`
  - `MockProvider` para desarrollo. Webhooks con verificación de firma,
    idempotencia por `providerEventId` y conciliación por consulta oficial.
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
