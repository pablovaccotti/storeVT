# Backlog

> Estado de referencia: 2026-10-21. La base de desarrollo tiene 8 migraciones
> aplicadas y 7 pendientes. B5.2c/B5.3 están implementados en código pero no
> verificados por integración; la migración nueva no está aplicada ni versionada.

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
- [ ] B4.4 Theming por tienda (lista controlada).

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
      cancelación del dueño; B5.2c implementado en código 2026-10-21:
      baseline de envío calculado en servidor, `CheckoutView.review`,
      bloqueo por `SHIPPING_CHANGED`/`SHIPPING_UNAVAILABLE` y UI de totales;
      migración no aplicada; falta la suite de integración posterior. Las
      transiciones de pago y envío pertenecen a Fases 6/7.)
- [ ] B5.3 Carritos abandonados: detección por umbral, enlace seguro de
      recupero con revalidación, idempotencia de conversión. (2026-10-21:
      modelo `AbandonToken`, servicios de generación/consumo y manejo de
      carrera `P2003` preparados; faltan endpoints, scheduler/umbral,
      notificaciones y pruebas de integración.)
- [ ] B5.4 Panel de abandonados: métricas, listado, acciones de recuperación,
      `RecoveryAttempt` + `NotificationLog` con consentimiento. No iniciado;
      esos modelos todavía no existen en el schema.

## Fase 6 — Pagos y ciclo de vida

- [ ] B6.1 `PaymentProvider`, Mercado Pago cuenta propia por entorno (D19),
      mock etiquetado, `MERCADO_PAGO.md`.
- [ ] B6.2 Webhooks verificados, idempotencia (`PaymentEvent`), tolerancia a
      duplicados/desorden, conciliación.
- [ ] B6.3 Estados separados pedido/pago/envío; reembolsos; preparación y
      despacho de pagados por el comerciante.

## Fase 7 — Envíos, promociones y panel comercial

- [ ] B7.1 Métodos/zona manuales, retiro local, cupones y descuentos,
      seguimiento, `SHIPPING.md`.
- [ ] B7.2 Configuración de pagos y envíos por comercio; plantillas y visual.
      (2026-10-21: lectura de `StoreShippingConfig`, consumo en REVIEW y UI de
      totales preparados; faltan migración aplicada, endpoint administrativo,
      UI de configuración y tarifas reales.)
- [ ] B7.3 Panel comercial: dashboard (ventas, pedidos, conversión,
      abandonados), gestión de pedidos/clientes, alertas de stock, reportes
      por períodos.

## Fase 8 — Administración (alcance reducido, SaaS diferido)

- [ ] B8.1 Usuarios del equipo y auditoría visible; lo que pida el negocio.

## Fase 9 — Lanzamiento

- [ ] B9.1 Seguridad, backups probados, `SECURITY/DEPLOYMENT/TESTING/OPERATIONS.md`, checklist y E2E completos.

## Deuda / decisiones pendientes (requieren aprobación si afectan requisitos)

1. Proveedor de email transaccional (abstracción `NotificationPort` en D21;
   no bloquea la tienda).
2. Estrategia RLS: ¿defensa en profundidad sí/no? (Fase 9).
3. Futuro SaaS (post-lanzamiento): facturación recurrente, onboarding masivo,
   OAuth multi-vendedor, panel global, dominios personalizados.
4. Turborepo/Nx al sumar frontends reales (reevaluar antes de sumar más
   aplicaciones; no es necesario con los cuatro workspaces actuales).
5. Revisión de dependencias con `npm audit` (7 vulnerabilidades reportadas en
   la línea base; no se ejecutó una remediación posterior).
