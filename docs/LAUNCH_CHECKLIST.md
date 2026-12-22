# Checklist de lanzamiento — StoreVT

Actualizado al 2026-12-20. Marcar solo con evidencia real. Ningún ítem de
producción se considera verificado por pruebas locales o en TEST aislado.

## Funcionalidad del MVP (implementado y probado local/TEST aislado)

- [x] Registro/login, sesiones HttpOnly y CSRF; roles OWNER/ADMIN/STAFF (D14).
- [x] Catálogo, productos, variantes, stock por `InventoryMovement` y
      reservas atómicas.
- [x] Carrito persistido, checkout por etapas y creación de pedido con
      transacción e idempotencia.
- [x] Pedidos manuales: efectivo/transferencia, confirmación/rechazo de
      transferencia y registro de cobro en efectivo (D55).
- [x] Configuración de pagos manuales por tienda (admin `/pagos`, datos de
      transferencia y validación en checkout/pedido, D55).
- [x] Recuperación de carrito y notificaciones persistidas con proveedor
      `none`/sin envío real.
- [x] Envíos: retiro gratuito y tarifas fijas por zona/método; cobertura por
      distancia preparada con Geoapify si se configuran credenciales/tarifas.
- [x] Panel admin: productos, categorías, inventario, pedidos, envíos,
      apariencia, equipo, auditoría y reportes base.
- [x] `/api/v1/health` (liveness sin espera a la base, último estado conocido),
      `/api/v1/ready` (readiness con timeout acotado de 2 s);
      guarda de arranque de producción con detección de hosts locales/IPv6
      implementada sin exponer secretos (D56).
- [x] Suite completa de API en TEST aislado (2026-12-21, tras D58): **57
      archivos / 844 tests** en verde; admin **20/122** en serie, storefront
      **11/78**, validación **68/68** (ver `docs/PROGRESS.md`).

## Bloqueado por credenciales o decisiones de negocio

- [ ] Email transaccional real (proveedor, dominio, SPF/DKIM/DMARC, webhook y
      estado `DELIVERED`).
- [ ] Mercado Pago: no implementado ni verificado; pagos solo manuales.
- [ ] Tarifas reales, origen verificado, clave Geoapify y número de WhatsApp
      comercial para envíos por distancia.
- [ ] Datos comerciales reales de tienda: pickup, alias/CBU, precios, stock.
- [ ] Dropi: sin decisión aprobada, diseño ni credenciales; fuera de alcance.
- [ ] E2E de navegador (Playwright no instalado; agregar dependencia requiere
      decisión registrada en `docs/DECISIONS.md`).

## Infraestructura y operación (no verificable en el repo)

- [ ] Entorno productivo definido (hosting, dominio, DNS, TLS, proxy).
- [ ] Build/artefacto de producción inmutable y proceso de release.
- [ ] Backups externos cifrados, PITR, retención y simulacro de restauración.
- [ ] Monitoreo/alertas de `/ready`, errores 5xx y logs centralizados.
- [ ] Secretos en gestor del entorno y rotación; `npm audit` revisado (D57:
      quedan 3 high / 0 critical en producción por `prisma`/`effect` y 2
      critical dev `vitest`/`tinypool` + 1 moderate en el audit completo;
      correcciones automáticas requieren `prisma@6.12.0` o `vitest@4.1.12`,
      upgrades mayores no aplicados). Además, alinear `prisma` CLI/generado
      7.10.1 con `@prisma/client`/`@prisma/adapter-pg` 7.10.0 antes del build
      de producción (desalineación de parche, D58; build no verificado).
- [ ] Migraciones aplicadas a shared TEST/DEV/PROD con autorización, backup y
      registro en `docs/DB_MIGRATIONS_RUNBOOK.md` (hoy solo TEST aislado en
      23/23; no asumir paridad).
- [ ] RLS, retención de auditoría y demás pendientes de `docs/SECURITY.md` y
      Fase 9 de `docs/ROADMAP.md`.
- [ ] Prueba de compra completa en staging con datos reales y revisión
      independiente del diff (auditor/ChatGPT) antes de commit/deploy.

## Criterio de salida

No declarar "listo para producción" hasta completar los ítems de
infraestructura, backups, monitoreo, E2E y integraciones reales, con evidencia
verificada y autorización del usuario.
