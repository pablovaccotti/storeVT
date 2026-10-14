# Backlog

## Fase 1 (verificada)

- [x] B1.1 Estructura monorepo, workspaces y tsconfig base.
- [x] B1.2 API Express con `/api/v1/health`, errores y logs.
- [x] B1.3 Docker Compose (Postgres 16) + `.env.example`.
- [x] B1.4 Prisma 7: config, schema fundacional, migración inicial.
- [x] B1.5 `packages/validation` + `packages/shared` mínimos y reales.
- [x] B1.6 Tests de API (health, 404, validación) + CI.
- [ ] B1.7 ESLint semántico (diferido a Fase 2, ver D10).
- [ ] B1.8 OpenAPI/Swagger (arranca en Fase 2 con los primeros endpoints
      de negocio; health ya documentado en README).

## Fase 2 — Identidad y tenant (en curso)

- [x] B2.1 Auth base: registro/login/logout, hash scrypt, sesiones en DB +
      cookie segura, CSRF ligado a sesión, `requireAuth`, `AuditLog`,
      rate-limit en auth, CI con Postgres. (Verificado 2026-10-14.)
- [ ] B2.2 Recuperación de contraseña y verificación de email (proveedor real
      o documentado como pendiente).
- [ ] B2.3 Roles y permisos, `requireTenant`/`requireRole`.
- [ ] B2.4 CRUD Tenant/Store básico + membresías.
- [ ] B2.5 `AuditLog` operativo (base en B2.1; ampliar eventos).
- [ ] B2.6 Suite de aislamiento multi-tenant (debe-fallar cruzado).
- [ ] B2.7 `docs/SECURITY.md` completo (base en B2.1).

## Fase 2 — Identidad y tenant

- [ ] B2.1 Registro/login/logout, hash Argon2id/bcrypt, sesiones + CSRF.
- [ ] B2.2 Recuperación de contraseña y verificación de email (proveedor real
      o documentado como pendiente).
- [ ] B2.3 Roles y permisos, `requireAuth`/`requireTenant`/`requireRole`.
- [ ] B2.4 CRUD Tenant/Store básico + membresías.
- [ ] B2.5 `AuditLog` operativo.
- [ ] B2.6 Suite de aislamiento multi-tenant (debe-fallar cruzado).
- [ ] B2.7 Rate-limit en auth + eventos de seguridad.

## Fase 3 — Catálogo e inventario

- [ ] B3.1 Productos, variantes, categorías, imágenes (StorageProvider local).
- [ ] B3.2 Inventario: movimientos, ajustes con motivo, alertas.
- [ ] B3.3 Importación CSV con preview/validación/confirmación.
- [ ] B3.4 Panel admin de catálogo.

## Fase 4 — Storefront

- [ ] B4.1 Andamiaje `apps/storefront` (React 19 + Vite + Tailwind).
- [ ] B4.2 Home, catálogo, búsqueda, filtros, ficha.
- [ ] B4.3 Carrito persistente server-side (`Cart`/`CartItem`, un tenant por
      carrito, recálculo en servidor).
- [ ] B4.4 Theming por tienda (lista controlada).

## Fase 5 — Checkout, pedidos y recupero

- [ ] B5.1 `CheckoutSession` por etapas (contacto, dirección, envío, pago,
      resumen) con validación server-side y expiración.
- [ ] B5.2 Pedido pendiente al iniciar el pago; reserva/expiración/liberación
      de stock; cancelación; `OrderEvent`.
- [ ] B5.3 Carritos abandonados: detección por umbral, enlace seguro de
      recupero con revalidación, idempotencia de conversión.
- [ ] B5.4 Panel de abandonados: métricas, listado, acciones de recuperación,
      `RecoveryAttempt` + `NotificationLog` con consentimiento.

## Fase 6 — Pagos y ciclo de vida

- [ ] B6.1 `PaymentProvider`, Mercado Pago (docs oficiales vigentes),
      credenciales por comercio cifradas, mock etiquetado, `MERCADO_PAGO.md`.
- [ ] B6.2 Webhooks verificados, idempotencia (`PaymentEvent`), tolerancia a
      duplicados/desorden, conciliación.
- [ ] B6.3 Estados separados pedido/pago/envío; reembolsos; preparación y
      despacho de pagados por el comerciante.

## Fase 7 — Envíos, promociones y panel comercial

- [ ] B7.1 Métodos/zona manuales, retiro local, cupones y descuentos,
      seguimiento, `SHIPPING.md`.
- [ ] B7.2 Configuración de pagos y envíos por comercio; plantillas y visual.
- [ ] B7.3 Panel comercial: dashboard (ventas, pedidos, conversión,
      abandonados), gestión de pedidos/clientes, alertas de stock, reportes
      por períodos.

## Fase 8 — Plataforma

- [ ] B8.1 Andamiaje `apps/platform-admin`, planes/límites en backend,
      suspensión trazable, métricas.

## Fase 9 — Lanzamiento

- [ ] B9.1 Seguridad, backups probados, `SECURITY/DEPLOYMENT/TESTING/OPERATIONS.md`, checklist y E2E completos.

## Deuda / decisiones pendientes (requieren aprobación si afectan requisitos)

1. Proveedor de email transaccional (elige en Fase 2).
2. Estrategia RLS: ¿defensa en profundidad sí/no? (Fase 9).
3. Cobro del SaaS: proveedor y modelo (post-MVP).
4. Dominios personalizados por tienda (post-MVP).
5. Turborepo/Nx al sumar 3 frontends (reevaluar en Fase 4).
