# Roadmap por fases

Leyenda de estado: `pendiente` · `en curso` · `verificada` (solo con pruebas
ejecutadas y criterio de salida cumplido).

> **Pivote 2026-10-14 (D18)**: el objetivo inmediato es el sistema del negocio
> propio (marca única: tienda de electrodomésticos primero, servicios
> profesionales después). Se conserva la arquitectura modular y el aislamiento
> por tenant, pero **no** se desarrollan para el lanzamiento facturación SaaS,
> onboarding masivo, OAuth multi-vendedor ni panel global complejo.

> **Estado real 2026-10-21**: Fases 0 y 1 verificadas. Fase 2 en curso (2d
> pendiente). Fase 3 verificada en sus incrementos 3a–3e. Fase 4 en curso: 4a
> verificada y 4b pendiente. Fase 5 en curso: B5.0/B5.1/B5.2a/B5.2b verificados;
> B5.2c/B5.3 implementados en código con migración pendiente; B5.4 no iniciado.
> Fases 6–9 pendientes. Base de desarrollo: **8 migraciones aplicadas, 7
> pendientes, 0 fallidas**; no se aplicaron en esta revisión.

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
Estado 2026-10-21: B5.0/B5.1/B5.2a/B5.2b verificados. B5.2c (revisión del
importe de envío y UI de totales) tiene implementación y tests con mocks; B5.3
(tokens de abandono) tiene modelo y servicios pero no endpoints, scheduler ni
notificaciones. La migración que contiene ambas tablas está preparada y **no
aplicada**; no hay pruebas de integración posteriores. B5.4 (panel de
abandonados) no está iniciado.

Checkout en 5 pasos con validación server-side y progreso persistente
(`CheckoutSession` con token seguro asociado a carrito/comprador/pedido):

1. Contacto del comprador. 2. Dirección de entrega. 3. Método de envío +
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

## Fase 7 — Envíos, promociones y panel comercial — `pendiente` (B7.2 parcial)

Zonas/tarifas manuales, retiro local, cupones y descuentos con reglas,
seguimiento (`SHIPPING.md`); configuración de pagos y envíos por comercio;
plantillas y configuración visual. **Panel comercial**: dashboard (ventas,
pedidos, conversión, carritos abandonados), gestión de pedidos/clientes,
inventario y alertas, reportes por períodos. Cálculos validados en servidor.

> Parcial: `StoreShippingConfig` y `ShippingConfigService` existen como lectura
> para el checkout, pero no hay endpoint/UI de administración ni tarifas
> cargadas. El resto de la fase sigue pendiente.

## Fase 8 — Administración (alcance reducido) — `pendiente`

Diferido lo SaaS (planes, onboarding masivo, panel global complejo). Solo lo
que pida el negocio: gestión de usuarios del equipo y auditoría visible.
E2E 9 (acceso cruzado debe fallar) y re-verificación de aislamiento.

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
