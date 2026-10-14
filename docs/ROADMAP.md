# Roadmap por fases

Leyenda de estado: `pendiente` · `en curso` · `verificada` (solo con pruebas
ejecutadas y criterio de salida cumplido).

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

## Fase 2 — Identidad y aislamiento multi-tenant — `en curso`

Incrementos:

- [x] **2a. Auth base**: registro/login/logout, hash scrypt, sesiones en DB +
      cookie segura, CSRF ligado a sesión, `requireAuth`,
      `AuditLog`, rate-limit en auth. Criterio: suite auth en verde con DB.
      (Verificado 2026-10-14.)
- [ ] **2b. Tenant y roles**: `requireTenant`/`requireRole`, CRUD Tenant/Store
      básico + membresías.
- [ ] **2c. Aislamiento**: suite que prueba que el comercio A no lee ni modifica
      datos de B (debe-fallar cruzado).
- [ ] **2d. Recuperación y verificación de email**: con proveedor real o
      documentado como pendiente (requiere decisión del proveedor).
- Criterio de salida: tests de aislamiento + `docs/SECURITY.md` completo.

## Fase 3 — Catálogo e inventario — `pendiente`

CRUD productos/variantes/categorías/imágenes, precios ARS, stock y movimientos
con motivo, alertas, importación CSV (preview + validación + confirmación),
panel `admin` de productos. Criterio: catálogo persistido y probado vía API.

## Fase 4 — Tienda pública — `pendiente`

Andamiaje `apps/storefront`: home configurable, catálogo, búsqueda, filtros,
orden, paginación, ficha de producto, theming básico. **Carrito persistente
en servidor** (`Cart`/`CartItem` por tenant; un carrito nunca mezcla
comercios; recálculo server-side de precios/stock/promociones).
Criterio: recorrido público con datos reales + E2E 1–4.

## Fase 5 — Checkout por etapas, pedidos y recupero — `pendiente`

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

## Fase 6 — Pagos y ciclo de vida (Mercado Pago) — `pendiente`

Solo con documentación oficial vigente consultada. `PaymentProvider`,
credenciales por comercio cifradas, preferencia con importes server-side,
`MockProvider` etiquetado para desarrollo. Estados **separados** de pedido,
pago y envío; confirmación solo por webhook verificado; idempotencia por
`providerEventId` + tolerancia a duplicados/desorden; conciliación por
consulta oficial; reembolsos según capacidades reales; preparación y despacho
de pagados por el comerciante. `MERCADO_PAGO.md`. E2E 7. Ningún pago real sin
confirmación verificable.

## Fase 7 — Envíos, promociones y panel comercial — `pendiente`

Zonas/tarifas manuales, retiro local, cupones y descuentos con reglas,
seguimiento (`SHIPPING.md`); configuración de pagos y envíos por comercio;
plantillas y configuración visual. **Panel comercial**: dashboard (ventas,
pedidos, conversión, carritos abandonados), gestión de pedidos/clientes,
inventario y alertas, reportes por períodos. Cálculos validados en servidor.

## Fase 8 — Administración global y planes — `pendiente`

Andamiaje `apps/platform-admin`: comercios, usuarios, planes/límites aplicados
en backend, suspensión trazable, métricas, auditoría. E2E 9 (acceso cruzado
debe fallar) y re-verificación de aislamiento.

## Fase 9 — Endurecimiento y lanzamiento — `pendiente`

Seguridad, rendimiento, accesibilidad, SEO, backups probados, despliegue,
monitoreo, `SECURITY.md`/`DEPLOYMENT.md`/`TESTING.md`/`OPERATIONS.md`
completos, checklist de lanzamiento. E2E 10 (CSV válido/inválido).

## Post-MVP (fuera de la v1)

Facturación recurrente del SaaS, dominios personalizados, logística avanzada,
PDF/OCR/IA en importación, nuevas plantillas y medios de pago. Requieren
diseño propio antes de implementarse.
