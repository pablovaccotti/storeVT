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

## Fase 2 — Identidad y aislamiento multi-tenant — `pendiente`

Registro, login/logout, recuperación, sesiones en cookie segura + CSRF,
roles (PLATFORM_ADMIN/OWNER/ADMIN/STAFF/CUSTOMER), `requireTenant`, auditoría.
Criterio: tests que prueban que el comercio A no lee ni modifica datos de B.

## Fase 3 — Catálogo e inventario — `pendiente`

CRUD productos/variantes/categorías/imágenes, precios ARS, stock y movimientos
con motivo, alertas, importación CSV (preview + validación + confirmación),
panel `admin` de productos. Criterio: catálogo persistido y probado vía API.

## Fase 4 — Tienda pública — `pendiente`

Andamiaje `apps/storefront`: home configurable, catálogo, búsqueda, filtros,
orden, paginación, ficha de producto, carrito persistente, theming básico.
Criterio: recorrido público con datos reales + E2E 1–4.

## Fase 5 — Pedidos y checkout — `pendiente`

Órdenes con totales calculados en servidor, direcciones, reserva/expiración/
liberación de stock, estados de pedido y pago separados, cancelación. E2E 5–6
y pruebas anti-manipulación de importes y anti-sobreventa.

## Fase 6 — Pagos (Mercado Pago) — `pendiente`

`PaymentProvider`, credenciales por comercio cifradas, preferencias, webhooks
verificados e idempotentes, conciliación, adaptador mock. `MERCADO_PAGO.md`.
E2E 7. Ningún pago real sin confirmación verificable.

## Fase 7 — Envíos y promociones — `pendiente`

Zonas/tarifas manuales, retiro local, cupones y descuentos con reglas,
seguimiento. `SHIPPING.md`. Cálculos validados en servidor.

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
