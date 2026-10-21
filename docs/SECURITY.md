# Seguridad

Documento vivo desde Fase 2. Detalla lo implementado; lo pendiente figura
como tal (sin afirmaciones de certificación legal).

## 1. Autenticación (Fase 2a, implementado)

- Registro/login/logout bajo `/api/v1/auth`; validación Zod en el borde
  (`packages/validation`: email normalizado, contraseña 10–72 caracteres).
- Hash scrypt (`N=16384, r=8, p=1`, sal 16 bytes, formato versionado).
  Ver D13.
- Respuestas genéricas ante credenciales inválidas (`INVALID_CREDENTIALS`, 401) para no enumerar usuarios; email duplicado → 409 `EMAIL_TAKEN`.
- Rate-limit específico en `/auth` (login más estricto) además del global.

## 2. Sesiones y CSRF (implementado)

- Tabla `Session`: se almacena SHA-256 del token (nunca el token), expiración
  (`SESSION_TTL_DAYS`, defecto 7), revocación (`revokedAt`). Ver D14.
- Cookie `sid`: `HttpOnly`, `SameSite=Lax`, `Secure` en producción,
  `Path=/`. Cookie `csrf` legible por el frontend.
- Mutaciones autenticadas exigen header `x-csrf-token` igual al token de la
  fila de sesión; GET de lectura, exentos.
- Logout revoca la sesión y limpia cookies; `requireAuth` rechaza sesiones
  vencidas/revocadas con 401 `UNAUTHORIZED`.

## 3. Autorización y tenant (Fase 2b–2c, implementado)

- `requireTenant` (tenant desde `:tenantId` + membresía vigente; ajeno →
  404 para no revelar existencia; suspendido → 403) + `requireRole`
  (403 `FORBIDDEN`). Ver D08.
- Suite de aislamiento A-vs-B en verde (lectura, escritura, sesión, CSRF,
  suspensión). Roles: OWNER gestiona miembros; ADMIN opera tiendas;
  STAFF solo lectura en estos endpoints.

## 4. Carrito y checkout (B5.0/B5.1/B5.2c, implementado en código)

- **Carrito:** identidad por `ownerKey` (usuario o invitado). El invitado usa
  un token aleatorio de 256 bits; el servidor guarda solo su SHA-256 y lo
  entrega en cookie `HttpOnly`/`SameSite=Lax`/`Secure` en producción. No se
  guarda PII en el carrito. Un solo carrito `ACTIVE` por tienda/dueño y fusión
  transaccional e idempotente al iniciar sesión.
- **Checkout:** `CheckoutSession` con token propio, también hasheado, cookie
  `checkout` y expiración perezosa. Cada paso se revalida contra lo persistido;
  `currentStep` del cliente no se acepta como autoridad. Las mutaciones con
  sesión exigen CSRF; el acceso es por dueño exacto con 404 genérico.
- **Importes:** subtotal, envío y total se calculan en el servidor a partir de
  precios de variante y de la baseline persistida; el navegador solo envía
  selecciones. Cambios de precio/stock o de tarifa bloquean el avance
  (`SHIPPING_CHANGED`, `CART_CHANGED`).
- **Envío:** `StoreShippingConfig` no tiene endpoint de escritura en esta
  etapa. Sin configuración real, producción responde `SHIPPING_UNAVAILABLE`
  (503); no hay tarifas ni claves de proveedor.

## 5. Pedidos, reservas y abandono (B5.2a/B5.2b/B5.3, parcial)

- **Pedido:** creación desde REVIEW en transacción, idempotente por
  `checkoutId`; numeración secuencial atómica por tenant; snapshot inmutable de
  ítems; `paymentStatus` permanece `PENDING` y no implica cobro.
- **Reserva:** descuento condicional atómico (`WHERE stock >= qty`) con
  rollback total ante faltante; `StockReservation` como fuente de verdad;
  expiración/cancelación liberan stock y cancelan el pedido. Sin stock
  negativo y sin job periódico.
- **Acceso:** consulta y cancelación solo por el dueño (`ownerKey`), con
  CSRF cuando hay sesión y sin exponer pedidos ajenos.
- **Abandono:** `AbandonToken` con hash, vencimiento 24 h y consumo
  transaccional de un solo uso. No hay endpoints, scheduler ni notificaciones,
  por lo que no existe superficie pública nueva todavía.

## 6. Pendiente (no implementado, no declarar terminado)

- Recuperación de contraseña y verificación de email (requiere proveedor).
- Pagos reales: Mercado Pago, verificación de firma de webhooks, idempotencia,
  conciliación y reembolsos. No debe almacenarse ningún dato de tarjeta.
- Suite de integración posterior a B5.2c/B5.3 y E2E de navegador.
- Checkout de producción: tarifas reales cargadas y probadas.
- Endurecimiento Fase 9: RLS como defensa en profundidad, rotación de
  secretos, backups externos y probados ante fallo, monitoreo, revisión de
  dependencias (`npm audit` con 7 avisos heredados registrados en PROGRESS).

## 7. Higiene permanente

- Secretos solo en `.env` (nunca versionado); logs sin contraseñas, tokens ni
  PII innecesaria; `AuditLog` en registro/login/logout (y fallos); CORS
  restringido; Helmet; JSON limitado a 1 MB; errores sin detalles internos.
- Subidas (Fase 3b): MIME restringido (jpeg/png/webp), tope de tamaño por
  entorno, nombres aleatorios por servidor, aislamiento por tenant en disco,
  borrado con ruta reconstruida de forma segura (anti-traversal).
- Inventario (Fase 3c): mutaciones solo OWNER/ADMIN con CSRF; `tenantId` y
  responsable resueltos en servidor (nunca del cliente); sin stock negativo;
  claves de idempotencia por tenant.
- Importación CSV (Fase 3d): solo OWNER/ADMIN con CSRF; memoria sin temporales
  en disco; topes de MB/filas/errores; cabeceras estrictas; rechazo de
  fórmulas y saltos de línea; errores sin datos de otros tenants; expiración
  y confirmación única con reclamo optimista.
- Panel web (Fase 3e): sesión por cookies (`credentials: include`, CSRF en
  mutaciones); sin tokens en `localStorage`; tenant elegido solo entre los
  propios (`/tenants/mine`, en memoria); acciones ocultas por rol sin
  depender de eso (el backend autoriza); sin secretos en el código.
- Tienda pública (Fase 4a): endpoints sin auth bajo rate-limit global;
  tenant resuelto en servidor desde el slug; DTO mínimo sin datos
  administrativos; carrito local solo con ids+cantidades (precios/stock
  siempre del servidor, tope 50 líneas).
- Compra pública (B5.0–B5.3): cookies de invitado/checkout `HttpOnly` y
  hasheadas en base; sin PII en carrito; respuestas 404 genéricas para no
  enumerar tokens/pedidos; recálculo server-side de todos los importes; sin
  logs de tokens ni datos de contacto.
