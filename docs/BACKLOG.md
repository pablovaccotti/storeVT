# Backlog

## Fase 1 (en curso)

- [x] B1.1 Estructura monorepo, workspaces y tsconfig base.
- [x] B1.2 API Express con `/api/v1/health`, errores y logs.
- [x] B1.3 Docker Compose (Postgres 16) + `.env.example`.
- [x] B1.4 Prisma 7: config, schema fundacional, migración inicial.
- [x] B1.5 `packages/validation` + `packages/shared` mínimos y reales.
- [x] B1.6 Tests de API (health, 404, validación) + CI.
- [ ] B1.7 ESLint semántico (diferido a Fase 2, ver D10).
- [ ] B1.8 OpenAPI/Swagger (arranca en Fase 2 con los primeros endpoints
      de negocio; health ya documentado en README).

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
- [ ] B4.2 Home, catálogo, búsqueda, filtros, ficha, carrito.
- [ ] B4.3 Theming por tienda (lista controlada).

## Fase 5 — Pedidos y checkout

- [ ] B5.1 Órdenes server-side, reserva/expiración de stock, estados,
      cancelación, historial.

## Fase 6 — Pagos

- [ ] B6.1 `PaymentProvider`, Mercado Pago, webhooks idempotentes, mock,
      `docs/MERCADO_PAGO.md`.

## Fase 7 — Envíos y promociones

- [ ] B7.1 Métodos manuales, zonas, cupones, seguimiento, `docs/SHIPPING.md`.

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
