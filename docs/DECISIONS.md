# Decisiones de arquitectura (ADRs resumidos)

## D01 — Monolito modular, no microservicios

- Fecha: 2026-10-14. Estado: aceptada.
- Contexto: equipo pequeño, dominio con transacciones fuertes (pedidos/stock).
- Decisión: Express modular con API REST `/api/v1`.
- Alternativas: microservicios (rechazado: costo operativo sin necesidad),
  tRPC/GraphQL (rechazado: REST + OpenAPI maximiza compatibilidad).
- Consecuencia: extracción futura posible por módulos bien delimitados.

## D02 — Monorepo npm workspaces

- Fecha: 2026-10-14. Estado: aceptada.
- Alternativas: Turborepo/Nx (rechazados en Fase 1: complejidad sin
  beneficio con 1 app real; reevaluar al andamiar frontends).
- Consecuencia: scripts raíz delegan a workspaces; `packages/*` sin lógica
  de negocio, solo contratos.

## D03 — Express 5 (major actual estable)

- Fecha: 2026-10-14. Estado: aceptada.
- Contexto: npm muestra 5.3.0 como latest; la rama 5 es estable desde 2024.
- Consecuencia: evitar patrones v4 eliminados (ej. `app.use('*')`);
  middlewares verificados compatibles: helmet, cors, morgan,
  express-rate-limit v8.

## D04 — Prisma 7 con `prisma.config.ts`

- Fecha: 2026-10-14. Estado: aceptada.
- Contexto: Prisma 7 mueve la conexión y rutas a `prisma.config.ts`;
  el schema conserva solo `datasource db { provider }`.
- Fuente: documentación oficial v7 consultada en auditoría.
- Consecuencia: `datasource.url = process.env.DATABASE_URL` directo
  (sin `env()` helper) para no romper `prisma generate` sin DB.

## D05 — TypeScript ~5.9 en Fase 1 (no TS 7)

- Fecha: 2026-10-14. Estado: aceptada, reversible.
- Contexto: TS 7.0.2 es el latest pero cambia el toolchain; el ecosistema
  (vitest, tsx) está probado sobre TS 5.
- Consecuencia: reevaluar migración cuando el tooling la soporte sin fricción.

## D06 — Frontends diferidos a sus fases

- Fecha: 2026-10-14. Estado: aceptada.
- Contexto: matriz React 19 / Vite 8 / Vitest 5 muy nueva + criterio de salida
  de Fase 1 (instalación y migraciones sin errores).
- Decisión: Fase 1 = API + infra + paquetes; `apps/storefront|admin|
platform-admin` como placeholders documentados, fuera de workspaces hasta
  sus fases (4 y 8). Estructura objetivo intacta.
- Consecuencia: desviación temporal explícita, registrada aquí y en BACKLOG.

## D07 — Dinero con Decimal + moneda explícita

- Fecha: 2026-10-14. Estado: aceptada.
- Prisma `Decimal(12,2)`, moneda `ARS` por defecto; históricos inmutables en
  `OrderItem`. Nunca float binario para importes críticos.

## D08 — Tenant resuelto desde identidad validada

- Fecha: 2026-10-14. Estado: aceptada (implementación Fase 2).
- El `tenantId` enviado por el cliente jamás autoriza; middleware
  `requireTenant` + repositorios con alcance obligatorio + tests de
  aislamiento. RLS evaluado solo como defensa en profundidad (Fase 9).

## D09 — Health check que no falla sin DB

- Fecha: 2026-10-14. Estado: aceptada.
- `GET /api/v1/health` responde 200 con `db: "up" | "down"`; la API arranca
  sin base para desarrollo/diagnóstico. Los endpoints de negocio exigirán DB.

## D10 — Prettier + typecheck en Fase 1; ESLint en Fase 2

- Fecha: 2026-10-14. Estado: aceptada, reversible.
- Contexto: priorizar una Fase 1 verde y reproducible; el lint semántico se
  incorpora con el primer módulo de negocio para que tenga reglas útiles
  (no-excuses en catch, no-tenant-sin-alcance, etc.).

## D11 — Generador `prisma-client-js` en Prisma 7

- Fecha: 2026-10-14. Estado: aceptada, reversible.
- Contexto: Prisma 7 trae como default el generador nuevo `prisma-client`
  (código TS generado en un directorio propio, otro import), mientras que
  `prisma-client-js` sigue soportado (import clásico `@prisma/client`).
- Decisión: usar `prisma-client-js` (sin `output` explícito) para mantener el
  cableado estándar con tsx/vitest/ESM en Fase 1.
- Consecuencia: reevaluar la migración al generador nuevo cuando madure su
  integración con el toolchain (Fase 9 como temprano).

## D12 — Driver adapter obligatorio (`@prisma/adapter-pg` + `pg`)

- Fecha: 2026-10-14. Estado: aceptada.
- Contexto: en Prisma 7, `new PrismaClient()` sin adapter lanza
  `PrismaClientInitializationError` (verificado en ejecución). La conexión
  directa clásica ya no existe.
- Decisión: `Pool` de `pg` + `PrismaPg` en `apps/api/src/lib/prisma.ts`;
  sin `DATABASE_URL` el cliente no se crea y el health informa `db: "down"`.
- Consecuencia: dependencia real `pg` + `@prisma/adapter-pg` en la API.

## D13 — Hash de contraseñas con scrypt (`node:crypto`)

- Fecha: 2026-10-14. Estado: aceptada, reversible.
- Contexto: se necesita hash seguro sin dependencias nativas (riesgo de
  compilación en Windows con bcrypt/argon2).
- Decisión: scrypt estándar (`N=16384, r=8, p=1`, 64 bytes, sal de 16 bytes,
  comparación en tiempo constante), formato versionado `scrypt$1$sal$hash`.
- Alternativas: argon2id (ideal, requiere nativo; reevaluar en despliegue
  Linux), bcrypt (límite 72 bytes, nativo).
- Consecuencia: el formato versionado permite migrar el algoritmo sin
  invalidar hashes existentes.

## D14 — Sesiones en DB + cookie segura + CSRF ligado a sesión

- Fecha: 2026-10-14. Estado: aceptada.
- Decisión: tabla `Session` (token aleatorio de 32 bytes, se almacena solo
  su SHA-256; expiración configurable, revocación explícita). Cookie `sid`
  `HttpOnly` + `SameSite=Lax` (+`Secure` en producción). CSRF: token por
  sesión entregado en cookie legible y exigido en header `x-csrf-token` en
  mutaciones, validado contra la fila de sesión (no solo doble-submit).
- Consecuencia: logout = revocación real; `requireAuth` resuelve identidad
  desde sesión válida, base de D08.

## D15 — Modelo de checkout y pedido pendiente

- Fecha: 2026-10-14. Estado: aceptada (diseño; implementación Fases 5–6).
- Decisión: `CheckoutSession` con token seguro por carrito/tenant, 5 pasos
  con revalidación server-side y expiración; el `Order` en `PENDING` se crea
  al iniciar el pago; el `Payment` solo sale de `PENDING` por evento
  verificado o conciliación oficial. Detalle y máquinas de estado en
  `ARCHITECTURE.md` §9.
- Consecuencia: el carrito nunca mezcla tenants; el recupero revalida todo.
- Nota 2026-10-21: la referencia `ARCHITECTURE.md §9` corresponde al diseño
  original. La implementación actual está en `ARCHITECTURE.md` §5.2/§6/§11;
  no existen `Payment` ni `Customer`/`Address`.

## D16 — Política de abandono con exclusiones

- Fecha: 2026-10-14. Estado: aceptada (diseño; implementación Fase 5).
- Decisión: umbral configurable (defecto 24 h) + progreso mínimo; se excluyen
  convertidos, expirados y pagos pendientes en ventana de verificación; un
  solo recupero activo por carrito; notificaciones solo con contacto provisto
  y consentimiento, todo auditado (`RecoveryAttempt`, `NotificationLog`).
- Consecuencia: ningún recordatorio mientras haya una operación por conciliar.
- Nota 2026-10-21: `RecoveryAttempt` y `NotificationLog` todavía no existen;
  B5.3 solo preparó `AbandonToken` y servicios sin endpoints ni scheduler.

## D17 — Tests de API con Postgres real desde Fase 2

- Fecha: 2026-10-14. Estado: aceptada.
- Contexto: auth/pedidos no pueden probarse sin base; los tests de Fase 1
  toleraban `db: down`.
- Decisión: la suite de `apps/api` exige DB (falla con mensaje claro si no
  hay) y CI levanta servicio Postgres + `migrate deploy`. Datos aislados por
  test (emails únicos + limpieza).

## D18 — Pivote: negocio propio primero, SaaS después

- Fecha: 2026-10-14. Estado: aceptada (pedido del dueño del producto).
- Contexto: el objetivo inmediato es la tienda de electrodomésticos del
  negocio propio (marca única), luego servicios profesionales; la plataforma
  multi-comercio queda como evolución futura.
- Decisión: se conserva stack, monorepo, módulos, tenant isolation y roles;
  **no** se desarrollan para el lanzamiento facturación SaaS, onboarding
  masivo, OAuth multi-vendedor ni panel global complejo. Tienda y servicios
  conviven en una web con identidad común pero con modelos separados
  (el pedido de productos no se fuerza al dominio de servicios).
- Consecuencia: roadmap reorientado (Fases 3–7 = tienda; Fase 8 reducida;
  servicios y SaaS en post-lanzamiento).

## D19 — Mercado Pago con cuenta propia (sin multi-vendedor)

- Fecha: 2026-10-14. Estado: aceptada.
- Decisión: una sola cuenta del negocio, credenciales (prueba y producción)
  por variables de entorno; diseño multi-vendedor explícitamente diferido.
- Consecuencia: `PaymentProvider` nace con un único `MerchantAccount`
  configurado; el futuro multi-vendedor requerirá diseño separado.
- Nota 2026-10-21: decisión de diseño; no hay `PaymentProvider`, credenciales
  ni cobro implementados. La Fase 6 sigue pendiente.

## D20 — Compra sin registro obligatorio

- Fecha: 2026-10-14. Estado: aceptada (diseño; implementación Fases 4–5).
- Decisión: el checkout pide solo los datos necesarios (contacto, entrega);
  `Customer` existe sin `User` asociado; si el email coincide con un usuario,
  se vincula sin exigir login. Anti-abuso: rate-limit, reserva con expiración
  y revalidación server-side en cada paso.
- Consecuencia: identidad (Fase 2) cubre equipo/admin; el comprador invitado
  es un caso del dominio comercial, no una cuenta.
- Nota 2026-10-21: el checkout implementado usa `ownerKey` y JSON de
  contacto/dirección; `Customer`/`Address` no existen en el schema.

## D21 — Abstracción de notificaciones sin bloquear (proveedor pendiente)

- Fecha: 2026-10-14. Estado: aceptada.
- Decisión: puerto `NotificationPort` (`sendRecoveryEmail`, registro de
  intentos) con adaptador `LogNotification` en desarrollo; el proveedor real
  se elige después sin frenar tienda/checkout. Consentimiento y base legal
  registrados por intento (D16).
- Consecuencia: el recupero mide conversiones desde el día uno aunque el
  email salga por log.
- Nota 2026-10-21: `NotificationPort`/`NotificationLog` no están implementados;
  el recupero (B5.3) tampoco tiene endpoints ni envío de emails.

## D22 — Operar un solo tenant con aislamiento verificado

- Fecha: 2026-10-14. Estado: aceptada.
- Decisión: seed del tenant del negocio + usuario OWNER inicial; la suite
  de aislamiento A-vs-B (2c) se ejecuta igual para dejar el aislamiento
  probado ante la evolución SaaS.
- Consecuencia: 2b incluye seed reproducible; 2c no se salta por "operar uno".

## D23 — Categorías a nivel de tenant (no de tienda)

- Fecha: 2026-10-14. Estado: aceptada (Fase 3a).
- Contexto: lanzamiento con una sola tienda; las categorías se comparten sin
  costo y el slug único por tenant evita colisiones.
- Decisión: `Category` cuelga de `tenantId` (`@@unique([tenantId, slug])`,
  `parentId` auto-relación con `Restrict`); los productos (3b) referenciarán
  tienda + categorías.
- Consecuencia: si un tenant necesitara taxonomías por tienda, se agrega
  `storeId` con migración; el contrato actual no lo impide.

## D24 — Precio con fuente única en la variante

- Fecha: 2026-10-14. Estado: aceptada (Fase 3b).
- Contexto: evitar dos fuentes de precio (producto vs variante) que diverjan.
- Decisión: el precio vive solo en `ProductVariant` (`Decimal(12,2)`,
  `compareAtPrice` opcional mayor al precio); el producto expone `minPrice`
  desnormalizado solo para ordenar con paginación (Prisma no ordena por
  agregados de relación) y se recalcula en cada cambio de variante.
- Consecuencia: crear producto exige ≥1 variante; el checkout usará precios
  de variante recalculados en servidor.

## D25 — Imágenes locales en desarrollo, interfaz desde el día uno

- Fecha: 2026-10-14. Estado: aceptada (Fase 3b).
- Decisión: `StorageProvider` con `LocalStorageProvider` (`uploads/<tenant>/`
  con nombres aleatorios, MIME jpeg/png/webp, tope por `UPLOAD_MAX_MB`,
  servido en `/uploads` solo como desarrollo); producción usará proveedor de
  objetos con la misma forma de ruta.
- Consecuencia: el borrado elimina fila + archivo (mejor esfuerzo, con log);
  el límite de 10 imágenes por producto es operativo, no de negocio.

## D26 — Inventario con historial y concurrencia segura (sin stock negativo)

- Fecha: 2026-10-14. Estado: aceptada (Fase 3c).
- Contexto: el stock directo por PATCH rompía la coherencia saldo/historial y
  el read-modify-write pierde movimientos en concurrencia.
- Decisión:
  1. `InventoryMovement` (tipo, delta con signo, anterior/posterior,
     motivo, referencia, clave de idempotencia única por tenant, responsable).
     Invariante: `stock = Σ quantity`.
  2. El stock deja de editarse directo (cambio de contrato 3b documentado);
     toda variación pasa por entradas/salidas/ajustes, y el alta con stock
     emite su movimiento inicial.
  3. Entradas/salidas con `UPDATE` relativo atómico (sin stock negativo,
     sin excepción de negocio); ajustes con compare-and-set optimista
     (409 `STOCK_CONFLICT` para reintentar).
  4. Idempotencia por clave de cliente (200 + `replayed` ante repetidos;
     la carrera perdedora hace rollback y devuelve el movimiento ganador).
  5. Umbral simple por variante (`lowStockThreshold` nullable); alertas por
     consulta, sin notificaciones externas todavía.
- Consecuencia: base lista para reserva/liberación de checkout (Fase 5).

## D27 — Importación CSV con preview y confirmación atómica (sin overwrite)

- Fecha: 2026-10-14. Estado: aceptada (Fase 3d).
- Contexto: altas masivas iniciales sin pisar datos ni romper D24/D26.
- Decisión:
  1. Dependencia `csv-parse` (solo parseo; nunca se ejecuta contenido).
  2. `ProductImport` (payload validado, errores por fila/columna, estados
     `PENDING/CONFIRMED/FAILED/EXPIRED`, expiración configurable): la vista
     previa no persiste productos; la confirmación usa el payload guardado
     (nunca una lista del navegador) en una sola transacción con reclamo
     optimista (confirmaciones repetidas/concurrentes → 409).
  3. Sin sobrescritura silenciosa: slug existente → omitido e informado;
     SKU tomado o categorías ajenas → error que bloquea confirmar (422);
     conflicto posterior a la preview → rollback total (409 + `FAILED`).
  4. Stock importado vía movimientos `INBOUND` (D26); precio fuente única
     por variante (D24); categorías existentes del tenant (sin autocreación).
  5. Seguridad: memoria (sin temporales en disco), tope de MB/filas/errores
     por entorno, cabeceras estrictas, rechazo de fórmulas y saltos de línea.
- Consecuencia: formato y límites documentados en `docs/IMPORT_CSV.md`;
  panel admin futuro consume los mismos endpoints.

## D28 — Panel admin: stack compatible con npm 10 (sin UI kit todavía)

- Fecha: 2026-10-15. Estado: aceptada (Fase 3e).
- Contexto: con npm 10.8.2, el grafo de `vitest@5` rompe arborist
  (`edgesOut`) y `undici@8` (vía `jsdom@30`) no arranca en Node 20.
- Decisión: `apps/admin` con Vite 7 + React 19 + React Router 7 + Tailwind 4
  - RHF 7 + Vitest 3 + RTL 16 + `jsdom@26` (sin `undici`; hoisteado a raíz
    para que el runner lo resuelva). Sin librería de componentes: set mínimo
    propio y accesible; se evalúa UI kit al crecer. Proxy Vite `/api` en
    desarrollo (cookies mismas-origen); tenant en memoria (nunca tokens en
    storage; el backend autoriza).
- Consecuencia: lockfile regenerado; reevaluar majors con npm 11/Node 22.

## D29 — Catálogo público por slug y carrito local con revalidación

- Fecha: 2026-10-15. Estado: aceptada (Fase 4a).
- Contexto: la tienda pública no requiere cuentas (D20) y los endpoints de
  catálogo exigían sesión.
- Decisión:
  1. Endpoints públicos `/public/stores/:storeSlug/...` (tienda, categorías
     activas, productos publicados, `cart/validate`), sin auth; el tenant se
     resuelve en servidor desde el slug (tienda inactiva/inexistente o tenant
     suspendido → 404). DTO mínimo (sin `tenantId`, sin SKU, importes con 2
     decimales, `available`).
  2. Carrito en `localStorage` por tienda con solo `{variantId, quantity}`;
     precios, stock y subtotal siempre del servidor (`cart/validate`, tope 50
     líneas). El carrito persistente server-side con checkout llega en Fase 5
     (`Cart`/`CheckoutSession` de ARCHITECTURE §9).
  3. Tienda configurada por `VITE_STORE_SLUG` (defecto `tienda` del seed).
- Consecuencia: ROADMAP Fase 4 dividida en 4a (verificado) y 4b (theming).
- Nota 2026-10-21: el carrito persistente llegó en B5.0 y el checkout en B5.1;
  el storefront usa el carrito de servidor, no solo `localStorage`.

## D30 — Base de datos dedicada para tests (aislamiento de la suite)

- Fecha: 2026-10-15. Estado: aceptada.
- Contexto: la suite de `apps/api` corre contra Postgres real (D17) y varios
  helpers (`cleanIdentityTables`, `cleanCatalogTables`) ejecutan `deleteMany`
  masivos. Hasta ahora usaban `DATABASE_URL` de desarrollo: los tests solo
  eran seguros por datos aislados, no por aislamiento de base.
- Decisión: variable dedicada `TEST_DATABASE_URL` con nombre reservado
  `ecommerce_saas_test` (distinto del de desarrollo). `tests/setup.ts`
  (setupFiles de Vitest) valida la URL con regla fail-closed (ausente,
  protocolo no-postgres, nombre distinto del reservado, o colisión ambigua
  dev/test → la suite aborta sin abrir conexiones) y redirige `DATABASE_URL`
  a la base de pruebas antes de que se importe el código de la app. Los
  helpers destructivos revalidan con `assertTestDatabaseActive()` en cada
  llamada. CI levanta Postgres con `POSTGRES_DB=ecommerce_saas_test` y ambas
  variables apuntando a la misma URL.
- Consecuencia: los `deleteMany` de tests nunca pueden alcanzar la base de
  desarrollo; sin `TEST_DATABASE_URL` la suite falla con mensaje claro.

## D31 — Carrito persistido en el servidor (implementado en B5.0)

- Fecha: 2026-10-15. Estado: aceptada (diseño; implementado y verificado en
  B5.0). No toca D30 (infra de tests) ni decisiones previas.
- Nota 2026-10-21: las referencias a `ARCHITECTURE.md §9` corresponden al
  diseño original; el modelo actual está en `ARCHITECTURE.md` §5.2 y la
  implementación en §6. Se agregaron `Cart`/`CartItem`, endpoints y fusión al
  login.
- Contexto: hoy el carrito vive en `localStorage` y solo se revalida contra
  `POST /public/stores/:storeSlug/cart/validate` (D29). Para el checkout en
  5 pasos, el recupero de abandonados y la conciliación (Fase 5, ARCH §9) el
  carrito debe existir en el servidor como entidad propia, sin pedir registro
  (D20) y sin reservar stock al agregar (ARCH §9.3.3).
- Decisión:
  1. Modelos nuevos `Cart` y `CartItem` (no existen en el schema; no hay
     equivalentes que reutilizar). `Cart`: `tenantId` + `storeId` (FK a
     `Store`; un carrito pertenece a una sola tienda), `status` (`ACTIVE`,
     `ABANDONED`, `CONVERTED`, `EXPIRED`; transiciones según ARCH §9.2),
     `ownerUserId?` (solo si el comprador tiene cuenta; D20: el invitado es
     el caso general), `guestTokenHash?` (identidad anónima: token aleatorio
     de 256 bits, se guarda hash SHA-256, nunca el token en claro),
     `currency` (heredada de `Store`), `lastActivityAt`, timestamps.
     `CartItem`: `cartId` (FK con `onDelete: Cascade`), `productId` +
     `variantId` (FKs; la variante debe ser del mismo tenant: se valida en
     servicio, no solo por FK), `quantity` (entero 1–99), `@@unique([cartId,
variantId])` (agregar dos veces la misma variante suma cantidad, nunca
     duplica filas), tope 50 líneas por carrito (igual que
     `cartValidateSchema`).
  2. Aislamiento: todo acceso filtra por `tenantId` + `storeId` resueltos en
     servidor desde el slug (tienda inactiva/inexistente → 404, como el
     catálogo público). Un carrito nunca mezcla tiendas ni tenants; cambiar
     de tienda usa otro carrito (sin fusiones entre tiendas).
  3. Identificación: comprador con sesión → `ownerUserId`; invitado →
     cookie `HttpOnly`/`Secure`/`SameSite=Lax` con el token (el servidor solo
     acepta el hash). Un solo `ACTIVE` por (tienda, dueño): al crear, si ya
     existe se reutiliza; recuperar por token de otra tienda o expirado →
     404 sin revelar existencia.
  4. `localStorage` queda como apoyo de UI (token + líneas optimistas para
     render inmediato) y mecanismo de sincronización; jamás fuente de
     precios, stock o totales: cada lectura/escritura relevante revalida en
     servidor con la semántica ya probada de `validateCart`
     (`NOT_FOUND`/`UNAVAILABLE`/`OUT_OF_STOCK`/`INSUFFICIENT_STOCK`,
     subtotal server-side, precio fuente única en la variante según D24).
  5. Comportamiento: producto desactivado o variante inactiva → ítem
     inválido (`UNAVAILABLE`, se excluye del total); cambio de precio → rige
     siempre el vigente en servidor; stock insuficiente → se informa el
     disponible sin reservar (la reserva con expiración nace con el pago,
     D15/D26; sin stock negativo); cantidad fuera de rango → 422.
  6. Datos personales mínimos: el carrito de invitado no guarda PII (sin
     email, nombre ni dirección); el contacto se pide recién en el checkout
     (D20/D15). Nada personal en `localStorage` salvo el token.
  7. `Customer` y `Address` **no** se crean en esta etapa: no existen en el
     schema y pertenecen al checkout (Fase 5, ARCH §9.1 + D20). La identidad
     del invitado es el token anónimo, no una fila de cliente.
  8. Anti-abuso (D20): rate-limit en endpoints del carrito; sin
     enumeración (tokens no secuenciales, 404 genéricos).
- Consecuencia: la implementación posterior (modelos, migración, endpoints
  `GET/PUT/DELETE` del carrito por slug, tests de recorrido con base de
  pruebas D30) necesitará ítem de backlog propio (hoy B5 empieza en
  `CheckoutSession`); el recupero (B5.3/B5.4) consume `Cart` sin cambios de
  diseño.
- Pendiente de definir al implementar: fusión al iniciar sesión (adoptar
  carrito invitado vs. conservar el del usuario), TTL del carrito anónimo
  y expiración coordinada con el umbral de abandono (D16).

## D32 — Fusión del carrito de invitado al iniciar sesión

- Fecha: 2026-10-15. Estado: aceptada (diseño; implementación B5.0).
- Contexto: un comprador puede agregar productos como invitado (D20/D31) y
  luego iniciar sesión; sin fusión perdería su carrito o duplicaría líneas.
- Decisión: al iniciar sesión se fusiona el carrito anónimo (cookie validada)
  con el carrito autenticado **de la misma tienda**, en una transacción:
  líneas por variante, cantidades sumadas tras revalidar (tope 99 por línea,
  tope 50 líneas), política determinista ante conflictos (lo válido nunca se
  descarta en silencio; ante stock insuficiente rige lo disponible). La
  fusión es idempotente ante reintentos (el carrito invitado se elimina tras
  fusionar: un segundo intento es no-op). Solo misma tienda: carritos de
  otras tiendas no se tocan. Sin alterar el contrato de `/auth/login`: la
  fusión vive en endpoint propio del carrito que el storefront invoca tras
  el login.
- Consecuencia: el comprador conserva su carrito al identificarse, sin
  duplicados ni mezclas entre tiendas.

## D33 — Abandono y vencimiento del carrito por inactividad

- Fecha: 2026-10-15. Estado: aceptada (diseño; implementación B5.0).
- Contexto: el recupero de abandonados (D16, B5.3/B5.4) necesita estados
  derivados de `lastActivityAt`; no hay scheduler en el proyecto.
- Decisión: `ACTIVE → ABANDONED` tras 24 h sin actividad; `ACTIVE` o
  `ABANDONED → EXPIRED` tras 30 días sin actividad (umbrales por entorno:
  `CART_ABANDONED_AFTER_MINUTES = 1440`, `CART_EXPIRED_AFTER_DAYS = 30`).
  `lastActivityAt` se actualiza solo en mutaciones reales (agregar, cambiar,
  quitar, vaciar, sincronizar, fusionar). Transiciones perezosas y
  deterministas al leer o modificar el carrito (sin tareas programadas); un
  carrito `EXPIRED` nunca se reactiva con una cookie vieja (se crea uno
  nuevo con token nuevo). Un carrito `ABANDONED` **sí** revive a `ACTIVE`
  ante actividad válida (agregar, cambiar, quitar, vaciar, sincronizar,
  fusionar): solo la inactividad sostenida sostiene el abandono, y el
  recupero (B5.3/B5.4) solo considera carritos sin actividad reciente.
  Sin borrado automático: la limpieza futura
  requerirá tarea de mantenimiento documentada.
- Consecuencia: el abandono se detecta sin infraestructura nueva y el
  recupero (Fase 5) consume estos estados.

## D34 — CheckoutSession sin pedido ni pago (diseño e implementación B5.1)

- Fecha: 2026-10-15. Estado: aceptada (implementada y verificada).
- Contexto: el checkout en 5 pasos (D15) necesita una sesión que prepare la
  compra desde el carrito validado, sin crear pedido (B5.2) ni cobrar
  (Fase 6). El modelo de datos personales (Customer/Address) aún no está
  definido.
- Decisión:
  1. `CheckoutSession` (`tenantId`, `storeId`, `cartId`, `ownerKey`,
     `tokenHash` único, `status` ACTIVE/COMPLETED/EXPIRED/CANCELLED,
     `currentStep` CONTACT→ADDRESS→SHIPPING→PAYMENT→REVIEW,
     `contactJson`/`addressJson`, `shippingMethod`/`paymentMethod`,
     `expiresAt` con `CHECKOUT_TTL_HOURS = 24`). Token de 256 bits
     independiente del carrito, cookie `checkout` HttpOnly/Lax con la
     vigencia de la sesión; solo el hash se persiste.
  2. Una sola ACTIVE por carrito (índice único parcial); creación
     idempotente con adopción ante carreras (P2002); rotación del token si
     se perdió la cookie. `COMPLETED` reservado para B5.2.
  3. Contacto y dirección como JSON validado con Zod (claves ajenas
     recortadas: los importes del cliente nunca se persisten); sin modelos
     Customer/Address (los definirá B5.2 al crear pedidos).
  4. Sin snapshot de precios: totales recalculados del carrito en cada
     lectura y transición; cambios de precio/stock bloquean el avance con
     motivos estructurados. Sin reserva de stock; envío/pago solo
     selección validada, sin tarifas ni cobros.
  5. Pasos sin saltos, validados contra lo persistido (nunca `currentStep`
     del cliente); transiciones en transacción con bloqueo de fila.
     Expiración perezosa en cada operación; expirada/cancelada nunca
     revive (cancelar no invalida el carrito). Acceso por dueño exacto con
     404 genérico; mutaciones con sesión exigen CSRF (`requireCsrfForSession`).
- Consecuencia: B5.2 crea el pedido desde una sesión REVIEW válida; el
  recupero y el panel (B5.3/B5.4) consumen estos estados sin cambios.
- Nota 2026-10-21: B5.2 no definió `Customer`/`Address`; siguen fuera del
  schema y el checkout usa JSON de contacto/dirección.

## D35 — Pedido PENDING sin reserva ni pago (diseño e implementación B5.2a)

- Fecha: 2026-10-15. Estado: aceptada (implementada y verificada).
- Contexto: convertir una sesión REVIEW en pedido sin cobrar ni reservar
  stock, con fotografía inmutable y sin duplicados ante carreras.
- Decisión:
  1. `Order` (`tenantId`, `storeId`, `cartId`, `checkoutId @unique`,
     `ownerKey`, `ownerUserId?`, `number` secuencial por tenant vía
     `Tenant.orderSequence` atómico, `status`/`paymentStatus` en PENDING
     sin transiciones todavía, importes `Decimal(12,2)`,
     `contactJson`/`addressJson` copiados, `shippingTotal = 0`),
     `OrderItem` (IDs + nombres, SKU, precio unitario, cantidad, total de
     línea), `OrderEvent` (`order.created`). Sin Customer/Address (los
     define B5.2b/pedidos al cobrar); sin tarjeta/CVV jamás.
  2. Creación en una transacción: sesión ACTIVE + REVIEW completo +
     carrito totalmente válido (si no, 422 con motivos); el total debe
     coincidir con el revisado (`reviewSubtotal` fijado al avanzar a
     REVIEW; cambio posterior → 422 `CART_CHANGED`); numeración, pedido,
     ítems, evento y sesión→COMPLETED (conversión, no pago) atómicos.
  3. Idempotencia por `checkoutId` único: ante carrera se adopta el pedido
     del ganador (dentro y fuera de la transacción) y el reintento tardío
     lo devuelve con 200; nunca 500 ni filas parciales.
  4. `PENDING` no significa pagado; **no hay reserva de stock**: no
     garantiza disponibilidad futura. El cobro real queda bloqueado hasta
     implementar y auditar reserva + transiciones (B5.2b/Fase 6).
- Consecuencia: B5.2b (reserva) y Fase 6 (pagos) consumen este pedido sin
  cambios de modelo.
- Nota 2026-10-21: superado por D36 en lo referido a reserva de stock. El
  flujo actual sí reserva; el pago sigue sin implementarse.

## D36 — Reserva física de stock al crear el pedido (diseño e implementación B5.2b)

- Fecha: 2026-10-15. Estado: aceptada (implementada y verificada).
- Contexto: los pedidos PENDING (D35) no reservaban stock; el cobro real
  exige disponibilidad garantizada con expiración y liberación auditadas.
- Decisión:
  1. La reserva es un hold físico: al crear el pedido, en la misma
     transacción, cada línea descuenta `ProductVariant.stock` con `UPDATE`
     condicional atómico (`WHERE stock >= qty`), en orden estable de
     variante. Sin stock → rollback total (422 `INSUFFICIENT_STOCK`).
  2. `StockReservation` (`tenantId`, `orderId`, `variantId`, `quantity>0`
     con CHECK, `status` ACTIVE/RELEASED/EXPIRED/CONSUMED,
     `expiresAt`, `@@unique([orderId, variantId])`,
     `@@index([status, expiresAt])`; FK Restrict a variante, Cascade a
     pedido/tenant) es la única fuente de verdad de cada reserva; el
     pedido no duplica su estado (la vista lo deriva por join).
  3. Contabilidad D26 intacta: `RESERVE` (−qty) y `RELEASE` (+qty) con
     anterior/posterior, referencia `order:{id}` y claves
     `reserve:/release:{orderId}:{variantId}`; el consumo futuro será
     `ACTIVE→CONSUMED` sin tocar stock ni movimientos de cantidad cero
     (inválidos por validación). `stock = Σ movimientos`; las reservas no
     se re-suman.
  4. TTL por método real del checkout: 30 min en línea (`mercadopago`),
     60 min manual (`cash`/`transfer`); `RESERVATION_TTL_MINUTES` y
     `RESERVATION_TTL_MANUAL_MINUTES` validados en servidor (enteros
     positivos acotados); `expiresAt` calculado por el servidor.
  5. Expiración perezosa (sin scheduler): `now >= expiresAt` verificado al
     leer/mutar pedidos; `ACTIVE→EXPIRED` + `RELEASE` + stock + pedido
     `PENDING→CANCELLED` + evento, todo en una tx con guarda de estado
     (reintentos = no-op). Cancelación del dueño (`POST
/orders/:number/cancel`, solo PENDING, CSRF, idempotente) libera igual
     con `RELEASED`. Sin re-reserva automática.
  6. Orden de bloqueos en todas las operaciones: pedido → reservas (por
     variante) → variantes (UPDATE condicional); reintentos solo de la tx
     completa ante deadlocks transitorios, nunca de errores de negocio.
- Consecuencia: el cobro (Fase 6) debe re-verificar reserva `ACTIVE` en su
  tx y consumirla sin tocar stock; `paymentStatus` sigue intacto.

## D37 — Tarifa de envío revisada y tokens de abandono (auditoría pre-commit)

- Fecha: 2026-10-21. Estado: aceptada (implementación en código; migración
  aplicada en DEV y TEST el 2026-10-21).
- Contexto: REVIEW solo persistía `reviewSubtotal` y la creación del pedido
  usaba `shippingTotal = 0`; el servicio de envíos dependía de configuración
  inexistente y errores genéricos. El código de recupero de abandonados tenía
  un estado ficticio (`'NONE' as CartStatus`), consumo no acotado por tenant y
  un test simulado que no probaba el comportamiento real.
- Decisión:
  1. `StoreShippingConfig` es la fuente de tarifas por tienda, de solo
     lectura en esta fase. Sin fila, desarrollo y pruebas usan valores
     provisionales (0/5000/10000) y producción responde
     `SHIPPING_UNAVAILABLE` (503); no se crean filas ni backfill. El endpoint
     administrativo queda para B7.2.
  2. REVIEW calcula y persiste en un solo update `reviewSubtotal`,
     `reviewShippingTotal` y `reviewShippingMethod`. La creación del pedido
     exige baseline de envío, recalcula la tarifa vigente, compara método e
     importe en centavos y exige volver a REVIEW con `SHIPPING_CHANGED` (422)
     si falta o cambió. Sin fallback a cero; los importes del pedido se
     persisten como strings de dos decimales.
  3. `AbandonToken` persiste solo el hash SHA-256, vence a las 24 h y tiene
     FKs independientes a carrito y tenant. La coherencia se valida en la
     aplicación: generación acotada por tenant; consumo en transacción con
     reclamo condicional del token y actualización del carrito por
     `id + tenantId`, solo desde `ACTIVE|ABANDONED`. Resultados explícitos
     `SUCCESS/EXPIRED/USED/INVALID`; sin `PENDING` ficticio.
  4. La migración `20261021120000_shipping_abandon_review` está versionada
     (commit `13b39de`) y aplicada en DEV y TEST; ambas bases tienen 15/15
     migraciones y 23 tablas. El índice redundante de `tokenHash` se elimina
     porque el `@unique` ya cubre las búsquedas.
  5. `CheckoutView` expone un objeto nullable `review` con subtotal, envío,
     método y total. El total se calcula en el servidor a partir de los
     centavos persistidos; el frontend solo formatea y muestra `A confirmar`
     cuando falta la tarifa. `SHIPPING_CHANGED` y `SHIPPING_UNAVAILABLE`
     bloquean la confirmación hasta que el comprador vuelva a verificar el
     resumen. La confirmación se deshabilita si no hay total revisado y el
     bloqueo solo se libera con un REVIEW exitoso, no con un reintento
     fallido.
  6. Si el carrito o el tenant desaparecen entre la lectura y el INSERT del
     token de abandono, la FK `P2003` se traduce a `404 CART_NOT_FOUND`; no se
     oculta ningún otro error.
- Consecuencia: la migración ya está aplicada; antes de desplegar hay que
  configurar tarifas reales. Las sesiones REVIEW anteriores carecen de baseline
  de envío y deben volver a REVIEW. La suite API previa reportó 193/193 y no se
  re-ejecutó en la tarea de backups; las pruebas de navegador siguen pendientes.
  El frontend ya muestra subtotal, envío y total revisados sin realizar cálculos
  monetarios propios. Los backups post-migración están registrados en
  `docs/DB_BACKUP_20261021_221923.md`.

## D38 — Envíos manuales por zonas, retiro y configuración por tienda

- Fecha: 2026-10-21. Estado: aceptada (implementada y validada; migración
  **aplicada y verificada solo en el TEST aislado** el 2026-11-25, 16/16;
  DEV y la TEST compartida siguen en 15/15).
- Contexto: las tarifas planas no permitían expresar cobertura geográfica ni
  retiro sin dirección. El negocio confirmó retiro gratuito en Molinedo 2502,
  Lanús Oeste, lunes a sábado de 10:00 a 17:00, y entregas coordinadas. Faltan
  tarifas comerciales y umbral de envío gratis.
- Decisión:
  1. `FulfillmentType` (`PICKUP`/`DELIVERY`) se persiste en la sesión de
     checkout y en el pedido. Pickup no exige dirección; delivery exige la
     dirección validada del checkout.
  2. `StoreShippingConfig` define por tienda dirección/horario de retiro y
     envío gratis (habilitado + umbral positivo). Los datos de retiro
     predeterminados son solo fallback de visualización; no se inventan
     tarifas de entrega. Sin umbral confirmado, el envío gratis no se activa.
  3. `ShippingZone` se acota por `tenantId + storeId`, provincia argentina,
     localidad opcional (clave normalizada) y prefijo postal opcional de hasta
     4 dígitos. La combinación provincia/localidad/prefijo es única por tienda.
     Una localidad no vacía que normaliza a vacío se rechaza: no puede ampliar
     la cobertura a toda la provincia. `ShippingZoneMethod` admite
     `local_delivery` y `standard_shipping`; una tarifa almacenada debe ser
     estrictamente mayor a `0`, y `null` solo se admite para un método inactivo.
     No hay backfill ni conversión silenciosa de `null`/cero a una tarifa.
  4. La cotización es siempre server-side. Pickup vale `0.00`; delivery
     normaliza provincia/localidad/dígitos postales, solo considera zonas y
     métodos activos con tarifa positiva, elige la zona más específica
     (localidad y prefijo; desempate por prefijo más largo y luego antigüedad) y
     nunca usa importes enviados por el cliente. Sin cobertura responde
     `NOT_COVERED`; con zona pero sin tarifa operativa, `RATES_UNAVAILABLE`.
     El total de entrega solo puede ser `0.00` cuando se aplica explícitamente
     el envío gratis con un umbral positivo alcanzado.
  5. El envío gratis se aplica a los métodos de entrega cuando el subtotal de
     mercadería alcanza el umbral. La base definitiva del cálculo (subtotal vs.
     total con descuentos) queda pendiente de confirmación comercial.
  6. REVIEW persiste método y total de envío; la creación del pedido recotiza
     dentro de la transacción, exige que no falte el baseline y responde
     `SHIPPING_CHANGED` si cambió. Mercado Pago se rechaza con
     `PAYMENT_METHOD_UNAVAILABLE` hasta que exista cobro online real.
  7. La administración se expone en
     `GET/PUT /tenants/:tenantId/stores/:storeId/shipping` y
     `POST/PUT .../shipping/zones`, con OWNER/ADMIN, alcance tenant/store, CSRF
     y auditoría. La UI vive en `/envios`; desactivar una zona se hace por
     actualización, no se elimina físicamente.
- Corrección 2026-10-22 (pre-commit, migración sin aplicar): se alinearon
  validación, servicio, check SQL y esta decisión para que delivery use
  `price > 0`; se rechazan localidades normalizadas vacías y el envío gratis
  exige umbral positivo. El checkout permite volver de `SHIPPING` a `ADDRESS`
  para corregir la entrega, sin saltos hacia adelante; al retroceder limpia
  método/total de envío, pago y baseline de revisión. El avance bloquea la
  sesión con `FOR UPDATE` y calcula el baseline de `REVIEW` bajo ese lock. Las
  respuestas de checkout llevan `Cache-Control: no-store`.
- Consecuencias:
  - `20261021130000_shipping_zones` debe autorizarse y aplicarse en DEV/TEST
    antes de desplegar; el código nuevo depende de ella. Hasta entonces
    DEV/TEST siguen en 15/15 y 23 tablas.
  - Las sesiones y pedidos anteriores a la migración conservan
    `fulfillmentType = NULL`. El código lo interpreta como `delivery` solo si
    existe dirección; no se hace backfill ni se inventa un valor retroactivo.
  - Aun sin zonas, retiro sigue disponible; la entrega a domicilio queda no
    disponible o sin tarifa, sin valores simulados.
  - Faltan tarifas reales, base del envío gratis, cupones, seguimiento,
    proveedores logísticos, `SHIPPING.md` y E2E de navegador.
  - Validación local histórica (sesión 34): API 204/204, admin 24/24,
    storefront 58/58, typecheck y build completos, contra una base temporal
    aislada en el puerto 5433.
  - Corrección pre-commit 2026-10-22: typecheck y suites unitarias/frontend
    reejecutados (validation 35/35, API unitarias 43/43, admin 27/27,
    storefront 59/59). El 2026-10-22 se ejecutó una sola corrida dirigida de
    `reservation` (25/25) y `order` (15/15), **40/40**, contra
    `ecommerce_saas_concurrency_test` (16/16, 25 tablas). No se reejecutó la
    suite completa 204/204 ni el E2E; DEV/TEST siguen en 15/15 y 23 tablas y la
    migración 16 sigue sin aplicar allí.

## D39 — Envío gratis deshabilitado y recuperación del checkout

- Fecha: 2026-10-22. Estado: aceptada e implementada (corrige D38).
- Contexto: la política comercial no ofrece envío gratis, pero D38 lo dejaba
  configurable y la API/UI podían habilitarlo. Además, el checkout solo
  reconocía dos de los cinco errores de envío y no permitía volver desde REVIEW
  para corregir la entrega o el método.
- Decisión:
  1. El envío gratis queda deshabilitado por política. La validación rechaza
     `freeShippingEnabled: true`; lectura administrativa, persistencia y
     cotización normalizan a `false/null`. La UI de `/envios` no muestra el
     control y envía siempre la política fija. No se eliminan filas históricas.
  2. Se mantienen el retiro en `0.00` y las tarifas de entrega configuradas por
     zona/método. No se crean tarifas, zonas ni datos por defecto.
  3. El checkout reconoce `SHIPPING_CHANGED`, `SHIPPING_UNAVAILABLE`,
     `SHIPPING_NOT_COVERED`, `SHIPPING_METHOD_INVALID` y
     `SHIPPING_ADDRESS_REQUIRED`, bloquea la confirmación y ofrece verificar el
     resumen, corregir la entrega o elegir otro método según el caso.
  4. Se permite retroceder `REVIEW → ADDRESS` y `REVIEW → SHIPPING` solo para
     corregir esos errores, además de `SHIPPING → ADDRESS`; al retroceder se
     limpian método de pago y baseline de revisión.
- Consecuencias: no hay migración ni cambio de schema/DB. Configuraciones
  históricas con envío gratis habilitado se leen como deshabilitadas y la
  cotización nunca aplica `0.00` a una entrega. Las pruebas de integración y el
  E2E de navegador siguen pendientes.

## D40 — Acciones administrativas de pedidos (B7.3b)

- Fecha: 2026-11-18. Estado: aceptada e implementada; verificación de
  integración PostgreSQL pendiente.
- Contexto: B7.3a permitía consultar pedidos, pero no operar sobre ellos. El
  dominio no tiene `Payment`/`Refund` ni integración de pagos; solo
  `paymentMethod` (`cash`/`transfer`) y `paymentStatus`.
- Decisión:
  1. OWNER/ADMIN pueden cancelar, avanzar estados y confirmar/rechazar
     transferencias con CSRF; STAFF conserva solo lectura.
  2. Cancelación solo de pedidos `PENDING` sin pago `APPROVED`, con motivo
     obligatorio. Reutiliza `releaseReservation` (`ACTIVE→RELEASED`) y registra
     `order.cancelled`; no hay reembolsos.
  3. Transiciones de a un paso:
     `PENDING→CONFIRMED→PREPARING→SHIPPED→DELIVERED`. Al confirmar, las
     reservas pasan `ACTIVE→CONSUMED` sin mover stock. Se protege con
     `SELECT ... FOR UPDATE` y actualización condicional.
  4. Confirmar transferencia es una constatación manual: exige
     `paymentMethod='transfer'` y pedido/pago `PENDING`; deja pago `APPROVED` y
     pedido `CONFIRMED` en la misma transacción. Rechazar exige motivo y deja el
     pedido `PENDING` con pago `REJECTED`, sin liberar stock.
  5. La trazabilidad usa `OrderEvent` con actor, estados, motivo y fecha. No se
     crea otra infraestructura de auditoría.
- Consecuencias: no hay migración ni cambio de schema. No se integran pagos
  reales, webhooks ni reembolsos. La integración PostgreSQL de estas acciones
  queda pendiente de ejecución con Docker y base aislada.

## D41 — Gestión del equipo y protección de la propiedad (B8.1)

- Fecha: 2026-11-23. Estado: aceptada e implementada; verificación de
  integración PostgreSQL pendiente.
- Contexto: el panel ya listaba y agregaba membresías, pero no permitía cambiar
  roles ni dar de baja. El alta puede crear un `OWNER` adicional y no existe un
  flujo de transferencia de propiedad.
- Decisión:
  1. Solo el OWNER muta membresías (alta, cambio de rol y baja); el ADMIN puede
     listarlas y STAFF no accede. El backend autoriza; la UI solo oculta.
  2. El cambio de rol acepta únicamente `ADMIN`/`STAFF`. La membresía `OWNER`
     no se modifica ni se elimina desde este flujo (`422
     MEMBERSHIP_OWNER_PROTECTED`), para no dejar el comercio sin propietario.
  3. Nadie puede cambiar ni quitar su propia membresía (`422
     MEMBERSHIP_SELF_CHANGE`), aunque sea OWNER.
  4. Toda mutación se acota por `tenantId` y verifica la cantidad de filas
     afectadas; una membresía ajena responde 404 y una carrera responde 409.
  5. Se auditan `membership.role_changed` y `membership.revoked` con actor,
     tenant y rol, y todas las respuestas de equipo llevan `no-store`.
- Consecuencias: no hay migración ni cambio de schema. La transferencia de
  propiedad y la baja del propio OWNER quedan fuera de alcance hasta que el
  negocio defina un flujo explícito. El alta sigue aceptando `OWNER` como antes;
  restringirla o agregar transferencia requiere una decisión de negocio. La
  integración PostgreSQL de PATCH/DELETE sigue pendiente.

## D42 — Motor geográfico Geoapify y política de cobertura por distancia

- Fecha: 2026-11-28. Estado: aceptada e implementada con flag apagado; sin
  migraciones ni activación comercial.
- Contexto: la cobertura por distancia de 50 km necesita un proveedor externo,
  configuración validada, caché y controles de resiliencia. La revisión técnica
  detectó riesgo de degradar todas las tiendas ante una configuración
  incompleta (M7) y varios defectos de caché, timeout, mensajes y probador
  administrativo.
- Decisión:
  1. **Proveedor**: Geoapify para geocodificación y ruteo vehicular, detrás de
     las interfaces `GeocodingProvider`/`RoutingProvider`; el dominio de
     checkout no conoce al proveedor. Se puede sustituir sin cambiar precios,
     pedidos ni esquema.
  2. **Aislamiento multi-tenant (M7)**: la cobertura por distancia solo aplica
     a `SHIPPING_DISTANCE_STORE_ID`. Si falta esa tienda con el flag activo, el
     arranque falla con un error de configuración sanitizado y las demás tiendas
     conservan su comportamiento por zonas; nunca se degrada a `CONFIG_MISSING`
     global ni se responde 503 por una configuración ajena.
  3. **Configuración (M8)**: validación Zod estricta de coordenadas, tiempos,
     reintentos, TTL, capacidad, confianza, distancia, tarifas, WhatsApp, tienda
     y clave. Con el flag activo se exigen tienda, origen, clave y al menos una
     tarifa. Los errores de arranque solo nombran variables, nunca valores ni la
     API Key. No hay defaults silenciosos para valores inválidos.
  4. **Caché (M6)**: en memoria, TTL/LRU, clave por tienda y dirección
     normalizada. `RESOLVED` usa el TTL normal; `UNRELIABLE` (baja precisión o
     ambigüedad) usa un TTL corto (5 min por defecto). Los fallos transitorios
     del proveedor no se cachean. Límite de memoria y evicción LRU.
  5. **Resiliencia (M9)**: deadline total compartido por geocodificación y
     ruteo, timeout por solicitud, reintentos acotados con backoff y jitter,
     respeto de `Retry-After`, circuit breaker por instancia de proveedor,
     límite de concurrencia y presupuesto diario. Los errores quedan tipados y
     no exponen URL, clave ni cuerpo del proveedor.
  6. **Regla comercial**: las zonas explícitas tienen prioridad; el retiro es
     ARS 0; dentro del radio se aplica la tarifa configurada; fuera del radio o
     con datos insuficientes se deriva a cotización manual por WhatsApp. El
     backend recalcula siempre; el cliente no envía distancia, cobertura ni
     precio. La cobertura por distancia solo se expresa en ARS.
  7. **Prueba administrativa (M11)**: POST con cuerpo para enviar calle y
     altura, sin PII en query ni logs; permisos OWNER/ADMIN y alcance por tienda.
     Devuelve cobertura, motivo y distancia cuando corresponde.
  8. **Hook de pruebas (B6)**: `setGeoResolverForTests` solo existe en
     `test`/`development`; no puede sustituir el resolutor en producción.
- Consecuencias: no hay migración ni cambio de schema; la caché es local a una
  instancia y el flag sigue apagado. La activación comercial requiere tarifas,
  coordenadas, número de WhatsApp, clave y atribución aprobadas, además de E2E
  en base aislada. Persistencia multi-instancia y auditoría geográfica quedan
  como propuesta futura en `docs/SHIPPING_DISTANCE.md`.
