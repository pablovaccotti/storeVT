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

## 4. Pendiente (no implementado, no declarar terminado)

- Recuperación de contraseña y verificación de email (requiere proveedor).
- Endurecimiento Fase 9: RLS como defensa en profundidad, rotación de
  secretos, backups probados, revisión de dependencias (`npm audit` con 7
  avisos heredados registrados en PROGRESS).

## 5. Higiene permanente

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
