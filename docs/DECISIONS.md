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

## D43 — Recupero de carritos abandonados (B5.3, parcial)

- Fecha: 2026-11-30. Estado: aceptada e implementada en código; verificación
  PostgreSQL, proveedor real de email y E2E de navegador pendientes.
- Contexto: `AbandonToken` y los servicios de generación/consumo existían desde
  B5.3 sin endpoints, umbral operativo ni notificaciones. Crear
  `RecoveryAttempt`/`NotificationLog` exigiría una migración, que sigue sin
  autorización. El checkout tampoco registraba consentimiento de contacto.
- Decisión:
  1. **Enlace con token en el fragmento**: el email apunta a
     `STOREFRONT_PUBLIC_URL/recuperar#<token>`; el navegador no envía el
     fragmento al servidor, así que el token no aparece en logs de acceso ni en
     `Referer`. La página lo lee en el cliente y lo envía por POST a
     `/public/stores/:storeSlug/cart/recover`. El token se guarda solo como
     SHA-256 y vence a las 24 h.
  2. **Un recupero activo por carrito**: emitir un token nuevo invalida los
     anteriores sin usar dentro de la misma transacción. El consumo es atómico
     y tolera carreras; un token de otro tenant/tienda responde 404 sin
     consumirse. Un carrito `EXPIRED`/`CONVERTED` no se recupera.
  3. **Invitado vs. usuario**: el recupero de un carrito invitado sin sesión
     rota la identidad anónima y entrega una cookie nueva. Si hay sesión
     iniciada, el carrito invitado se asigna al usuario solo cuando no tiene
     otro carrito vigente; si ya tiene uno, no se pisa y responde
     `UNAVAILABLE`. El carrito de un usuario no expone datos sin sesión y
     responde `AUTH_REQUIRED`. El login sigue reactivando el carrito mediante
     `findUsableCart`.
  4. **Consentimiento explícito**: `checkoutContactSchema` acepta
     `recoveryOptIn` booleano opcional. Sin `true` no se envía ningún
     recordatorio; el campo se guarda en `CheckoutSession.contactJson`. La UI
     del checkout lo muestra como checkbox y lo conserva al reanudar.
  5. **Detección sin scheduler**: `POST
/tenants/:tenantId/stores/:storeId/abandoned-carts/scan` (OWNER/ADMIN,
     CSRF, `no-store`) marca como `ABANDONED` los carritos `ACTIVE` inactivos
     con líneas, sin checkout vigente ni pedido no cancelado. El umbral es
     `CART_ABANDONED_AFTER_MINUTES` (24 h por defecto) y el lote está acotado
     (máximo 100). Un scheduler queda para una tarea de infraestructura.
  6. **Notificaciones detrás de un puerto**: `NotificationPort` con adaptador
     `LogNotificationProvider` sanitizado; no hay proveedor transaccional. El
     adaptador no simula un envío: devuelve `SKIPPED/NO_PROVIDER` y el resumen
     lo cuenta como `skippedNoProvider`. No registra el token ni el email
     completo y solo muestra el enlace en `development` a nivel debug.
  7. **Auditoría sin modelos nuevos**: se reutiliza `AuditLog` con
     `cart.abandoned` y `cart.recovery_notified`, incluyendo motivo y proveedor,
     sin PII ni token. `RecoveryAttempt`/`NotificationLog` siguen siendo parte
     de B5.4 y requieren migración.
- Consecuencias: no hay migración ni cambio de schema. B5.3 queda parcial:
  faltan scheduler, proveedor real de email, métricas/panel (B5.4), pruebas de
  integración PostgreSQL y E2E de navegador. El barrido es operativo y
  acotado; no se ejecuta automáticamente. El storefront sirve una sola tienda
  (`STORE_SLUG`), por lo que el barrido debe ejecutarse sobre esa tienda: un
  enlace de otra tienda del mismo tenant no sería recuperable por el storefront
  actual. Servir varias tiendas por despliegue requiere incluir el slug en la
  ruta de recuperación.
  Después de la revisión estática del 2026-12-01, el recupero autenticado quedó
  integrado al reclamo transaccional del token: el consumo y la reactivación
  se confirman juntas y una segunda solicitud devuelve `USED`.
  Se exige además que el `tenantId` del token coincida con el tenant resuelto
  por la tienda pública. El barrido revalida la elegibilidad al actualizar
  `ACTIVE → ABANDONED`, incluyendo tienda, tenant, líneas y operaciones vigentes.

## D44 — Transferencia de propiedad y exportación de auditoría (B8.1-R1)

- Fecha: 2026-12-01. Estado: aceptada e implementada en código; verificación
  ejecutada pendiente.
- Contexto: B8.1 dejó la gestión de equipo sin forma de transferir la propiedad y
  la auditoría sin exportación. `membershipCreateSchema` permitía invitar un
  `OWNER`, lo que podía dejar dos dueños; el cambio de rol excluye `OWNER` a
  propósito. Crear modelos nuevos exigiría una migración, que sigue NO-GO.
- Decisión:
  1. **Alta sin `OWNER`**: `membershipCreateSchema` solo admite `ADMIN`/`STAFF`.
     La propiedad se cede con un flujo explícito, nunca agregando miembros.
  2. **Transferencia atómica**: `POST
/tenants/:tenantId/memberships/:membershipId/ownership` (OWNER, CSRF,
     `no-store`) recibe `{ email }` como confirmación. El servicio exige que el
     destino sea un `ADMIN` del mismo comercio, que no sea uno mismo y que el
     email coincida. El repositorio intercambia los roles en una transacción con
     guardas (`OWNER → ADMIN` y `ADMIN → OWNER`) para que nunca haya cero o dos
     dueños; una carrera responde `409 OWNERSHIP_CONFLICT`. Se audita
     `membership.ownership_transferred` sin datos sensibles.
  3. **Exportación CSV de auditoría**: `GET /tenants/:tenantId/audit/export`
     (OWNER/ADMIN, `no-store`) reutiliza los filtros del listado, sin paginación,
     con tope de 5000 filas y cabeceras `X-Export-Rows`/`X-Export-Truncated`. El
     CSV lleva BOM, fechas ISO y `csvCell` neutraliza fórmulas y comillas; se
     audita `audit.exported` con cantidad, truncamiento y filtros, sin volcar el
     archivo. El helper `csvCell` se comparte con la exportación de pedidos.
- Consecuencias: no hay migración ni cambio de schema. La transferencia deja al
  dueño anterior como `ADMIN` y no se revierte automáticamente. La exportación
  está acotada y el panel avisa cuando truncó. El listado y las métricas de
  carritos abandonados siguen en B5.4.
  La modificación de roles y el evento
  `membership.ownership_transferred` deben ejecutarse en la misma transacción;
  una falla de auditoría crítica revierte la transferencia. `safeAudit` se
  conserva únicamente para eventos secundarios no críticos.

## D45 — Unicidad estructural de OWNER (B8.1-R2)

- Fecha: 2026-12-02; actualizado 2026-12-19. Estado: aceptada e implementada en
  código; migración creada y aplicada solo en TEST aislado (ver D54 para R3);
  shared TEST, DEV y PROD no se migraron.
- Contexto: D44 dejó la transferencia atómica, pero "un solo OWNER por tenant"
  dependía solo del código. `ensureOwnerMembership` hacía `upsert` de `OWNER`
  sin mirar si el comercio ya tenía dueño, `createMembership` aceptaba
  cualquier `Role` en su firma y ningún camino estaba protegido por la base.
  Un seed o una recuperación repetida podían dejar dos dueños.
- Decisión:
  1. **Índice único parcial** `memberships_one_owner_per_tenant` sobre
     `("tenantId") WHERE "role" = 'OWNER'`, en la migración aditiva
     `20261202120000_membership_single_owner`. ADMIN y STAFF siguen sin límite
     y `@@unique([userId, tenantId])` se conserva. Prisma no expresa índices
     parciales: se declara en SQL, como `carts_one_active_per_owner` y
     `checkout_one_active_per_cart`. La migración aborta con un mensaje
     explícito si ya existen duplicados y **no hace backfill**: elegir un
     OWNER histórico en silencio es una decisión operativa, no automática.
  2. **Un solo camino crea OWNER**: `AssignableMembershipRole` =
     `Exclude<Role, 'OWNER'>`. `createMembership` y `updateMembershipRole` lo
     aplican por tipo y por guarda en runtime, para cubrir scripts JS que no
     pasan por Zod.
  3. **`ensureOwnerMembership` seguro**: transacción con `FOR UPDATE` sobre el
     tenant (el mismo bloqueo de R1), idempotente con el mismo dueño,
     `DuplicateOwnerError` si el dueño es otro y promoción/creación solo
     cuando el tenant no tiene OWNER. La regla es explícita: el operador elige
     el email; nunca se adivina un dueño histórico.
  4. **Transferencia R1 intacta**: una sola transacción, `FOR UPDATE`, guardas
     de rol, auditoría crítica adentro y rollback si la auditoría falla. Se
     agregó un conteo de OWNER tras el bloqueo para detectar estados previos
     inconsistentes. El orden degradar→promover es compatible con el índice
     no diferible: en ningún statement hay dos OWNER.
  5. **Errores**: `isOwnerMembershipViolation()` reconoce estrictamente el
     nombre `memberships_one_owner_per_tenant` en el target o mensaje de P2002;
     `tenantId` aislado no identifica el índice y se propaga como ambiguo.
     `isMembershipDuplicateViolation()` reconoce el índice/nombre de la
     unicidad de miembro o el par de columnas `userId` + `tenantId`. El
     repositorio traduce a `DuplicateOwnerError` únicamente cuando el error
     contiene evidencia inequívoca del índice OWNER. Los contratos HTTP no
     cambian: alta duplicada sigue siendo `409 MEMBERSHIP_EXISTS` y un choque
     identificado como OWNER es `409 MEMBERSHIP_CONFLICT`.
  6. **Seed y recuperación**: `prisma/seed.ts` y `scripts/ensure-owner.ts`
     usan `ensureTenantOwner`; el seed valida al OWNER antes de modificar el
     nombre del tenant, crear usuarios o tocar la tienda. Tenant, usuario,
     OWNER y tienda comparten la transacción y un reintento es idempotente. La
     recuperación manual ejecuta passwordHash, tienda y auditoría dentro del
     callback, bajo el mismo `FOR UPDATE` que la transferencia.
  7. **Identidad histórica**: la búsqueda normalizada compara en PostgreSQL
     `LOWER` y espacios exteriores eliminados, coherente con
     `normalizeEmail()` (`trim` + minúsculas). Se reutiliza el usuario sin
     reescribir su email; si hay más de una coincidencia, se aborta antes de
     escribir usuario, membresía o tenant.
  8. **Login, registro y alta de miembros**: los tres flujos usan el mismo
     lookup normalizado. El registro persiste el email canónico y convierte
     carreras contra `@@unique([email])` en `EMAIL_TAKEN`; el login conserva
     `INVALID_CREDENTIALS` para no revelar identidades ambiguas y no crea
     sesión ni evento de auditoría en ese caso. El alta de miembros responde
     `EMAIL_IDENTITY_AMBIGUOUS` sin crear membresía.
- Límite de concurrencia: el índice actual solo protege igualdad exacta del
  email. Las escrituras de la aplicación normalizan antes de crear y quedan
  cubiertas por esa unicidad, pero un escritor externo que inserte en paralelo
  una variante histórica (mayúsculas/espacios) puede crear una equivalencia
  ambigua. Sin una restricción/índice funcional aditivo no se puede impedir
  esa carrera a nivel de base; las búsquedas posteriores fallan de forma
  cerrada. La búsqueda normalizada tampoco tiene índice funcional y puede
  requerir optimización cuando crezca el volumen.
- Garantías y límites:
  - Garantizado por PostgreSQL **una vez aplicada la migración**: como máximo
    un OWNER por tenant.
  - **Al menos un OWNER**: originalmente no garantizado por esta migración;
    desde B8.1-R3 (D54) lo garantizan los triggers de constraint diferidos
    `tenants_require_owner` y `memberships_require_tenant_owner` al commit. Un
    `DELETE` directo de la última membresía OWNER, degradarla o crear un tenant
    sin OWNER falla en base; el borrado completo del tenant en la misma
    transacción se permite.
  - Alternativas evaluadas en D45: (a) `Tenant.ownerUserId` con FK `NOT NULL`:
    exige migración de datos, cambia la fuente de verdad y obliga a reescribir
    alta y transferencia; (b) trigger de constraint diferible: adoptada e
    implementada en D54, compatible con el orden degradar→promover de R1;
    (c) RLS o `CHECK` no sirven: la regla es de existencia entre filas.
  - B8.1-R3 quedó implementado en D54 con la opción (b), sin `Tenant.ownerUserId`
    ni backfill automático.
- Consecuencias: la migración 17 se aplicó solo en TEST aislado y el TEST
  compartido alcanzó 19/19 en la ejecución R3 del 2026-12-16; los tests de
  integración requieren PostgreSQL con el índice aplicado y fallan con un
  mensaje explícito si no existe. Ningún endpoint cambia de contrato.
  `docs/DB_MIGRATIONS_RUNBOOK.md` no se modificó.

## D46 - Infraestructura de email y estados de notificación (B5.4b-R2)

- Fecha: 2026-12-04. Estado: aceptada e implementada en código; proveedor real,
  aplicación de la migración y verificación PostgreSQL pendientes.
- Contexto: B5.4b-R1 registra intentos y notificaciones, pero no tiene un
  adaptador de email desacoplado ni un flujo que distinga un envío real de una
  simulación o de la falta de proveedor. Tampoco hay un reclamo atómico para
  evitar envíos duplicados entre despachadores concurrentes.
- Decisión:
  1. **Puerto `EmailProvider`**: interfaz interna (`send`, `EmailMessage`,
     `EmailSendResult`) independiente de Resend, Brevo o SendGrid. El contrato
     explícito es `SENT_CONFIRMED`, `REJECTED_CONFIRMED`, `OUTCOME_UNKNOWN`,
     `NOT_CONFIGURED` y, solo para el mock, `SIMULATED`. Una excepción genérica
     nunca se interpreta como rechazo: solo `EmailProviderRejection` es un
     rechazo definitivo. Los errores se normalizan a códigos seguros y nunca
     exponen el mensaje original, el token ni el email completo.
  2. **Adaptador mock y falta de proveedor**: `EMAIL_PROVIDER=mock` solo se
     habilita en `development`/`test`; el mock devuelve `SIMULATED` y nunca
     `SENT_CONFIRMED`. Sin proveedor (`none`) se devuelve `NOT_CONFIGURED`. En
     producción, un mock mal configurado falla cerrado como `none`.
  3. **Estado de notificación**: se agrega `SENDING` como reclamo atómico
     `PENDING → SENDING` y `AMBIGUOUS` como estado terminal de resultado externo
     desconocido. `SENT` solo se persiste con `SENT_CONFIRMED`; `SIMULATED` es
     una prueba y no actualiza el intento a enviado; `FAILED` registra un rechazo
     definitivo sanitizado; `BLOCKED` registra falta de consentimiento;
     `AMBIGUOUS` cubre timeout, desconexión, respuesta ilegible o caída tras una
     posible aceptación. El intento usa `SENT/SENT` solo cuando la notificación
     fue confirmada y persistida; ante un resultado ambiguo permanece `PENDING`
     para reconciliación.
  4. **Concurrencia e idempotencia**: el reclamo es un `updateMany` acotado por
     tenant, carrito, intento y estado. Se agrega unicidad `(attemptId, type)`
     para que un intento no tenga dos notificaciones del mismo tipo. El
     despachador que no gana el reclamo no envía. La clave de idempotencia se
     deriva del `NotificationLog.id` persistente (`recovery-email:<id>`), es
     estable entre reintentos/reconciliaciones y no contiene el token.
  5. **Seguridad de recuperación**: se reutilizan los tokens existentes
     (256 bits, solo hash SHA-256, vencimiento de 24 h, un solo uso, alcance por
     tenant/tienda y consumo atómico). No se agregan modelos ni tokens nuevos.
  6. **Alcance**: no se elige ni contrata proveedor, no se implementan webhooks,
     scheduler ni reintentos automáticos. El despachador queda listo para que
     R3 lo conecte al proveedor elegido.
- Consecuencias: la migración `20261202180000_recovery_attempts` se actualiza
  (enum `SENDING`, `AMBIGUOUS`, `BLOCKED`, `SENT` de intento, unicidad de
  notificación) pero sigue sin ejecutarse. El flujo manual sigue registrando
  intención y no envía emails. La verificación real de concurrencia, rollback y
  estados requiere PostgreSQL. La comparación de proveedores queda en
  `docs/EMAIL_PROVIDERS.md`; la elección definitiva requiere aprobación y
  credenciales.

## D47 - Serialización consentimiento/despacho y clasificación externa (B5.4b-R1/R2)

- Fecha: 2026-12-04. Estado: aceptada e implementada en código; migración y
  pruebas PostgreSQL preparadas pero no ejecutadas.
- Contexto: el dictamen de auditoría observó que el claim confirmaba `SENDING`
  antes de la llamada externa y que la relectura de consentimiento no estaba
  serializada con una revocación concurrente. También observó que cualquier
  excepción o error HTTP se clasificaba como rechazo definitivo, y que la clave
  de idempotencia dependía de `expiresAt`, por lo que podía cambiar al reemitir
  el token.
- Decisión:
  1. **Un único mecanismo de coordinación**: revocación y despacho usan el
     bloqueo de fila PostgreSQL (`SELECT ... FOR UPDATE`) sobre las
     `CheckoutSession` del carrito. La revocación lo toma en
     `advanceCheckout` antes de escribir `contactJson`; el despacho bloquea
     todas las sesiones del carrito antes de leer el consentimiento.
  2. **Punto de linealización**: la adquisición exitosa de ese bloqueo en
     `runAuthorizedSend` seguida de la lectura de `recoveryOptIn === true`. Si
     la revocación confirma antes, el despacho observa `MISSING` y no invoca al
     proveedor. Si el despacho obtiene primero el bloqueo, la revocación espera
     hasta que termine la sección crítica. Una vez iniciada la solicitud
     externa no existe cancelación retroactiva: la revocación se aplica después
     y no altera el resultado ya confirmado.
  3. **Sección crítica acotada**: la llamada externa ocurre dentro de la
     transacción que mantiene el lock, con `lock_timeout` de 5 s,
     `statement_timeout` de 30 s, timeout del proveedor de 10 s y
     `AbortSignal`. La autorización final bloquea también la fila de
     `NotificationLog` y verifica que el claim siga en `SENDING` con lease
     vigente antes de invocar; si no, no envía. El lease del claim es de 60 s.
     Si el proceso cae antes de persistir, el lease vence y
     `recoverExpiredSending` marca `AMBIGUOUS`; no se reenvía automáticamente.
  4. **Resultado confirmado no persistido**: si el proveedor confirma
     `SENT_CONFIRMED` pero la transacción no puede actualizar notificación e
     intento, se devuelve `CONFIRMED_UNPERSISTED`. La fila queda en `SENDING`
     (claim ya confirmado) hasta que se invoque `recoverExpiredSending` tras
     vencer el lease, que la pasa a `AMBIGUOUS`; no se presenta `SENT` ni se
     reenvía.
  5. **Rechazo definitivo y ambiguo**: solo `REJECTED_CONFIRMED` produce
     `FAILED/FAILED` con código sanitizado. Timeout, desconexión, caída,
     respuesta ilegible o cualquier excepción no tipada produce `AMBIGUOUS`, no
     `SENT`, no `PENDING` y sin reintento automático.
  6. **Fallo antes del envío**: si la autorización falla antes de invocar al
     proveedor, se libera el claim a `PENDING` con `AUTHORIZATION_FAILED` porque
     está demostrado que no hubo envío. Si la liberación no es posible, la fila
     queda en `SENDING` y el lease la clasifica como `AMBIGUOUS` de forma
     conservadora.
  7. **Reconciliación**: se prepara `reconcileRecoveryNotification` y
     `resolveAmbiguous`. Sin proveedor con consulta, `AMBIGUOUS` permanece y no
     se reenvía. La clave estable se reutiliza en la reconciliación.
- Consecuencias: el despachador mantiene un lock durante I/O externo acotado,
  lo que serializa la revocación a costa de latencia. El intento de una
  notificación `AMBIGUOUS` permanece `PENDING`, por lo que el índice de un solo
  intento pendiente por carrito impide crear otro hasta resolverlo; es una
  limitación deliberada para no duplicar envíos. La verificación real requiere
  aplicar la migración y ejecutar las pruebas de dos conexiones.

## D48 — Consentimiento canónico, integridad de lease y resolución manual (B5.4b-R1/R2 rev. 2)

- **Supersesión de orden (D51):** los órdenes de locks registrados en los
  puntos 2 y 8 se conservan como historial de B5.4b. Para los flujos de
  recuperación de carritos de B5.4c-R2 y sus remediaciones, D51 reemplaza
  expresamente esos órdenes; las demás decisiones de consentimiento, leases y
  resolución de D48 siguen vigentes.
- Fecha: 2026-12-04. Estado inicial de esa fecha: aceptada e implementada en
  código; migración aditiva creada y **no ejecutada**; pruebas y typecheck
  **no ejecutados**. La ejecución posterior quedó registrada en el addendum de
  verificación del 2026-12-13 al final de esta decisión: migración aplicada
  solo en TEST (19/19), 23/23 pruebas PostgreSQL, 75/75 unitarias focalizadas
  y typecheck limpio. Se conserva el estado inicial como historial.
  Sustituye los puntos de D47 que hablaban de bloquear "todas las sesiones"
  del carrito y de ordenar por `updatedAt`.
- Contexto: el dictamen NO APROBADO de B5.4b-R1/R2 exigió que revocación y
  despacho compartan **exactamente la misma fila canónica**, que no se pueda
  autorizar un envío con una sesión histórica, que `SENDING` sea siempre un
  claim íntegro y que la resolución de `AMBIGUOUS` sea segura, concurrente e
  idempotente.
- Decisión:
  1. **Fuente única de consentimiento**: solo la `CheckoutSession` con
     `status = 'ACTIVE'` del alcance `tenantId + storeId + cartId` aporta
     `contactJson.recoveryOptIn`. `CANCELLED`, `EXPIRED` y `COMPLETED` son
     históricas y no participan. No se usa `updatedAt` para decidir
     prevalencia. Si no hay ACTIVE, el resultado es `MISSING` y se falla
     cerrado (`BLOCKED/NO_CONSENT`); si aparecieran dos ACTIVE, se aborta con
     `CHECKOUT_CONSENT_AMBIGUOUS` sin escribir un estado inventado. La base ya
     impide dos ACTIVE por carrito con el índice parcial
     `checkout_one_active_per_cart` de `20261015220000_checkout_session`; no
     se crea tabla ni índice nuevo.
  2. **Orden histórico de B5.4b, reemplazado para recuperación de carritos por
     D51**: revocación (`advanceCheckout`), reclamo, despacho, historial de
     recuperación y alta de intento manual usan
     `lockActiveCheckoutSession`/`findActiveCheckoutSession`. El orden de
     bloqueos de esos caminos era `CheckoutSession ACTIVE → NotificationLog`
     (la resolución manual agregaba `Cart → NotificationLog`, ver punto 8).
     Una sesión histórica no puede escribir consentimiento ni autorizar un
     envío.
  3. **Integridad de lease**: `SENDING` implica `claimedAt` y
     `leaseExpiresAt` no nulos; cualquier otro estado no conserva lease. Se
     agrega un CHECK PostgreSQL y una detección defensiva en el repositorio.
     Un `SENDING` con lease o claim nulo se reclasifica como `AMBIGUOUS`
     (`SEND_LEASE_MISSING`), nunca como `PENDING`/`FAILED`, y no se reenvía;
     la recuperación conserva tenant, carrito, intento, id y tipo.
  4. **Resolución de `AMBIGUOUS`**: `resolveAmbiguous` bloquea la notificación
     con `FOR UPDATE` y devuelve `RESOLVED`, `ALREADY_RESOLVED` o `NOT_FOUND`.
     Dos conexiones no pueden sobrescribirse: la segunda observa el estado
     terminal y no escribe. El intento pasa a `SENT/SENT` o `FAILED/FAILED`
     en la misma transacción; si el intento ya no está `PENDING`, se revierte
     con conflicto.
  5. **Resolución manual controlada**: solo OWNER/ADMIN, con CSRF, motivo
     obligatorio y auditoría. La única resolución manual admitida es
     `FAILED` (`MANUAL_CONFIRMED_NOT_SENT`): un operador no puede inventar una
     confirmación de envío. `SENT` queda reservado a la reconciliación del
     proveedor. Se registran `resolutionOutcome`, `resolutionReason`,
     `resolutionActorUserId` y `resolvedAt` en `NotificationLog` (columnas
     aditivas, sin tabla nueva). **Atomicidad (corrección 2026-12-06)**: la
     notificación, el intento y el `AuditLog`
     `cart.recovery_notification_resolved` se escriben dentro de una única
     transacción Prisma. La auditoría recibe el mismo `Prisma.TransactionClient`
     que actualiza las otras dos filas; si falla cualquier escritura, incluida
     la auditoría, la transacción se revierte completa y no se devuelve
     `RESOLVED`. Una segunda resolución encuentra el estado terminal y no
     duplica la auditoría.
  6. **Requisito para proveedor real**: antes de habilitar el despacho
     automático con un proveedor real, este debe ofrecer una reconciliación
     compatible con el contrato (`capabilities.reconciliation` y `reconcile`). Sin esa capacidad,
     un `AMBIGUOUS` permanece así, no se reenvía y bloquea la unicidad del
     intento pendiente hasta una resolución válida.
  7. **Migración**: nueva migración aditiva
     `20261204120000_notification_dispatch_integrity`. No modifica migraciones
     históricas, no se ejecuta en esta sesión (estado inicial; ver addendum de
     verificación del 2026-12-13) y no hace backfills destructivos:
     normaliza de forma conservadora `SENDING` inválidos a `AMBIGUOUS` y
     limpia leases residuales antes de agregar los CHECK. Un conflicto con
     datos DEV solo puede aparecer si existen filas `SENDING` sin claim/lease;
     se resuelve con esa normalización, no borrando datos.
  8. **Revalidación de tienda en la resolución manual (2026-12-06)**:
     `resolveAmbiguousManually` toma `FOR SHARE` sobre el `Cart` por
     `id + tenantId + storeId` antes de bloquear `NotificationLog`. Cierra la
     ventana entre la validación previa del servicio (`findCart`) y los UPDATE,
     e impide que un `UPDATE`/`DELETE` concurrente mueva la tienda o elimine
     el carrito durante la resolución. Si el carrito ya no pertenece al
     alcance, se falla cerrado como `NOT_FOUND` sin escribir ni auditar. El
     orden de locks era `Cart → NotificationLog` en resolución manual y
     `CheckoutSession → NotificationLog` en despacho; este último queda
     reemplazado para B5.4c por D51. La
     reconciliación del proveedor no revalida tienda porque su `target` puede
     no incluir `storeId`; sigue acotada por tenant/carrito/intento.
- Consecuencias: el consentimiento deja de depender de la sesión "más
  reciente". La resolución concurrente es segura y la auditoría no puede quedar
  separada de la resolución. La resolución manual además revalida la tienda del
  carrito dentro de la misma transacción, sin cambiar el alcance de la
  reconciliación del proveedor. El cliente Prisma se regeneró el 2026-12-06 con
  el schema actual (incluye `NotificationResolutionOutcome` y los campos de
  resolución); el typecheck, los tests y la migración real siguen sin
  ejecutarse en esta sesión (estado inicial; ver addendum de verificación del
  2026-12-13). La aplicación de la migración y todas las pruebas PostgreSQL
  siguen pendientes en el estado inicial.
- Verificación (2026-12-13): la migración
  `20261204120000_notification_dispatch_integrity` se aplicó junto con las
  migraciones 17 y 18 en la base TEST aislada (19/19). Las 23 pruebas
  PostgreSQL de despacho, incluidas las de concurrencia real de
  `lockCartScope()` con `FOR SHARE` (`UPDATE`/`DELETE` bloqueados con SQLSTATE
  `55P03`) y el rollback por `audit_log_tenantId_fkey` (`P2003`), pasaron;
  también 75 unitarias focalizadas y el typecheck de API. DEV y PROD no se
  tocaron. La auditoría independiente emitió APROBADO CON OBSERVACIONES el
  2026-12-13 y B5.4b quedó técnicamente cerrado.

## D49 — Preparación del proveedor de email para producción (B5.4c-R0)

- Fecha: 2026-12-13. Estado: preparación aceptada e implementada; **no hay
  proveedor elegido ni contratado**, no se enviaron emails reales y no se
  modificaron migraciones, schema ni datos persistidos.
- Contexto: B5.4b cerró con despacho con consentimiento canónico, claim atómico,
  leases, estados `AMBIGUOUS` y auditoría transaccional, pero el único
  adaptador real era la ausencia de proveedor (`none`) y el mock de
  development/test. Faltaba formalizar el contrato de producción, la
  configuración validada y los puntos de extensión para entrega y webhooks.
- Decisión:
  1. **Contrato tipado**: `EmailProvider` expone `send`, un resultado explícito
     (`SENT_CONFIRMED`, `REJECTED_CONFIRMED`, `OUTCOME_UNKNOWN`, `SIMULATED`,
     `NOT_CONFIGURED`) y `capabilities` con `idempotency`, `reconciliation` y
     `webhooks`. Una excepción genérica nunca prueba que el envío no ocurrió:
     solo `EmailProviderRejection` es un rechazo definitivo.
  2. **Aceptación ≠ entrega**: `acceptanceStatusFromSendResult` distingue
     `ACCEPTED`, `REJECTED`, `SIMULATED`, `NOT_ATTEMPTED` y `UNKNOWN`.
     `SENT_CONFIRMED` significa que el proveedor aceptó el mensaje para su
     procesamiento; no implica entrega en la bandeja. La entrega, el rebote y la
     queja solo podrán confirmarse por webhook o reconciliación.
  3. **Adaptador `none` seguro por defecto**: `EMAIL_PROVIDER` sigue admitiendo
     solo `none` y `mock`. `none` devuelve `NOT_CONFIGURED` sin llamada externa;
     `mock` devuelve `SIMULATED` y solo se habilita en development/test. En
     producción, un mock mal configurado sigue fallando cerrado como `none`
     (D46). No se agregó ningún adaptador real. **Aclaración B5.4c-R1 (D50):**
     esto aplica si `EMAIL_FROM` está presente y es válido; sin `EMAIL_FROM`, el
     arranque se detiene en `readEmailConfig`.
  4. **Configuración validada al arranque**: `readEmailConfig` valida
     `EMAIL_PROVIDER`, `NODE_ENV`, `EMAIL_FROM` y `EMAIL_REPLY_TO`. Un remitente
     o respuesta con formato inválido detiene el arranque; un proveedor distinto
     de `none` exige `EMAIL_FROM`. Los mensajes de error solo nombran variables y
     reglas, nunca repiten direcciones ni credenciales. Sumar un proveedor real
     requiere ampliar el enum y declarar sus capacidades en el adaptador.
  5. **Idempotencia**: la protección principal sigue siendo local (claim atómico,
     unicidad `(attemptId, type)` y una notificación pendiente por carrito) y la
     clave estable `recovery-email:<NotificationLog.id>`. La deduplicación en el
     proveedor solo existe si su adaptador declara `capabilities.idempotency` y
     la respeta dentro de su ventana; no se asume. No se implementaron reintentos
     automáticos.
  6. **Reconciliación y webhooks**: `reconcile` sigue siendo opcional y solo se
     invoca con `capabilities.reconciliation` **y** método implementado
     (`canReconcileWithProvider`). Se agregó el contrato tipado
     `EmailWebhookPort` para entrega, diferido, rebote y queja: exige verificar
     la firma sobre el cuerpo crudo, devolver `INVALID_SIGNATURE`/`UNSUPPORTED`
     explícitos y no incluir la dirección completa del destinatario. No hay
     endpoint, firma concreta ni escritura en base todavía.
  7. **Garantías**: las garantías locales no dependen del proveedor. Las
     garantías de deduplicación en origen, entrega, rebote, queja y
     reconciliación son dependientes del proveedor elegido y quedan documentadas
     en `docs/EMAIL_PROVIDERS.md`.
- Consecuencias: el dominio sigue sin conocer proveedores concretos y ninguna
  garantía de B5.4b se alteró. La suite DB-free cubre configuración, capacidades,
  aceptación/rechazo/timeout y reconciliación. Siguen pendientes la elección y
  contratación del proveedor, el dominio verificado, las credenciales, el
  adaptador HTTP real, el endpoint de webhooks, el scheduler/reintentos y la
  consulta de reconciliación concreta.

## D50 — Remediación de auditoría de preparación de email (B5.4c-R1)

- Fecha: 2026-12-14. Estado: aceptada e implementada; sin proveedor real, sin
  envíos, sin cambios de schema/migraciones y sin tocar bases.
- Contexto: la auditoría de B5.4c-R0 emitió APROBADO CON OBSERVACIONES. Las
  observaciones importantes eran la duplicación del enum de proveedores, la
  separación aceptación/entrega no visible, la coherencia incompleta de
  capacidades, el cuerpo crudo de webhooks como string y la falta de pruebas del
  wiring de producción.
- Decisión:
  1. **Fuente única de proveedores**: `email-provider-name.ts` define
     `EMAIL_PROVIDER_NAMES`, `EmailProviderName`, `DEFAULT_EMAIL_PROVIDER` y
     `emailProviderSchema`. `env.ts`, `email-config.ts` y `email-factory.ts`
     importan esa fuente; agregar un proveedor real no requiere enums
     independientes. `none` sigue siendo el default.
  2. **Aceptación ≠ entrega visible**: sin migración no se puede persistir
     `DELIVERED`. Se corrigió la semántica visible: `SENT` se muestra como
     “Aceptada por el proveedor; entrega sin confirmar”, `FAILED` como
     “Rechazada o fallida” y `AMBIGUOUS` como “Ambigua: puede estar aceptada”.
     Se agregó una nota operativa que aclara que la entrega, rebotes y quejas
     requieren webhooks. No se creó un estado nuevo ni se simuló entrega.
  3. **Capacidades y métodos**: `canReconcileWithProvider` ya exigía capacidad y
     método; se agregó `canVerifyWebhooks`, que exige
     `capabilities.webhooks` y `webhookVerifier.verify`. `idempotency` queda
     documentada como informativa: el sistema no la usa para omitir envíos ni
     para afirmar deduplicación externa. `none` y `mock` siguen con todo `false`.
  4. **Webhooks**: `rawBody` pasa a `Uint8Array` para verificar sobre los bytes
     originales. El contrato incorpora `eventId` para deduplicar y fija una
     ventana de tolerancia de 300 s. No se crea endpoint ni persistencia; no se
     aceptan eventos sin firma válida.
  5. **Clasificación HTTP**: `400` y `422` ya no se atribuyen a
     `INVALID_RECIPIENT`; se normalizan como `INVALID_REQUEST`. Solo un adaptador
     que conozca el error puede emitir `INVALID_RECIPIENT`.
  6. **Plantilla**: el nombre de tienda se normaliza eliminando controles
     (CR/LF incluidos) antes de usarlo en el asunto/cabeceras. Se agregó prueba.
  7. **Compatibilidad**: `mock` exige `EMAIL_FROM`; en production, mock con
     remitente válido degrada a `none` y mock sin remitente detiene el arranque.
     Se documentó el cambio para development/test.
- Consecuencias: se eliminan las observaciones importantes sin tocar el flujo de
  consentimiento, atomicidad, auditoría, leases ni idempotencia local. Siguen
  pendientes la elección/contratación del proveedor, el adaptador real, el
  endpoint de webhooks con firma concreta, la persistencia de eventos, el estado
  de entrega (requiere schema/migración) y la reconciliación real.

## D51 — Orden común de locks de recuperación (B5.4c-R2-R4)

- Fecha: 2026-12-17 (actualizado 2026-12-31 con el binding B7.4 de cotizaciones
  manuales al carrito). Estado: implementada en código y validada con pruebas
  deterministas sobre PostgreSQL temporal aislado; la migración
  `20261229120000_manual_quote_cart_binding` (columnas nullable
  `cartSnapshotJson` y `cartFingerprint` en `manual_shipping_quotes`) queda
  pendiente de aplicación en entornos compartidos (DEV/PROD/TEST).
- Supersede, únicamente para el orden de locks de los flujos de recuperación
  de carritos, los órdenes históricos de D48 (puntos 2 y 8). D48 conserva el
  resto de sus decisiones.
- Decisión: las operaciones que compiten por un carrito de recuperación
  adquieren los locks en este orden: advisory `hashtext(cartId), hashtext(tenantId)`,
  fila `Cart`, `CheckoutSession ACTIVE`, `NotificationLog` y `AbandonToken`.
  Cada flujo toma solo el sufijo que necesita. La creación de intentos SCAN y
  manual, el claim/despacho y la rotación/consumición de tokens comparten el
  advisory y la fila Cart como prefijo. La resolución manual toma `Cart` antes
  de `NotificationLog`. La recuperación de leases y la reconciliación toman
  solo filas de notificación/intento y no adquieren después locks anteriores.
  Las transiciones de carrito ajenas al token toman únicamente `Cart`; los
  avances de checkout toman `Cart` antes de `CheckoutSession` (actualización
  B7.4: también la cotización manual, la creación de pedido y la fusión de
  invitado siguen `Cart` → `CheckoutSession`; la fusión toma advisory + `Cart`
  de ambos carritos ordenados por `id` antes de sesiones y cotizaciones). La
  revocación del consentimiento se ejecuta en `advanceCheckout`, por lo que
  también toma `Cart` antes de `CheckoutSession ACTIVE` y escribe `contactJson`
  bajo ambos locks; el lock de `CheckoutSession ACTIVE` sigue siendo el punto
  de linealización frente al despacho (D47).
- Consecuencias: una fila Cart `FOR SHARE` mantiene estable `status`, tenant y
  tienda hasta terminar la creación o el despacho; el consumo toma `FOR UPDATE`
  antes de reclamar `AbandonToken`. Los registros de intento y notificación se
  insertan en la misma transacción; al insertar un par nuevo no existe una fila
  de notificación previa que otro flujo pueda bloquear en orden inverso.
  `SKIPPED_ACTIVE_TOKEN` revalida carrito y consentimiento antes de devolver la
  notificación a `PENDING`, limpia el claim y el lease, y usa `ACTIVE_TOKEN`
  como motivo; el scheduler difiere la fila mientras el token esté vigente y
  vuelve a evaluarla al vencer. Las pruebas unitarias DB-free verifican las
  llamadas y transiciones, pero no demuestran el comportamiento de locks, MVCC
  ni ausencia de deadlocks. Esa garantía la aportan las pruebas deterministas
  de concurrencia con PostgreSQL aislado y locks externos
  (`cart-lock-order.test.ts`), que cubren las carreras de fusión, mutación,
  checkout, pedido, recuperación y despacho; requieren PostgreSQL aislado y
  autorizado. No hay ciclo entre los flujos descritos: los caminos que toman
  `NotificationLog` no solicitan después `Cart`/advisory; los locks compartidos
  de `Cart` son compatibles entre despacho y resolución manual; y los caminos
  de checkout o cambios de carrito no solicitan `Cart` después de
  `CheckoutSession`.

## D52 — Apariencia controlada por tienda (Fase 4b)

- Fecha: 2026-12-17. Estado: implementada localmente y consolidada en D63
  (commit local `4bacca1`, sin push), sin auditoría independiente; migración 20
  aplicada **solo en el TEST aislado de 5433**.
- Contexto: la tienda pública no tenía forma de variar su acento visual por
  tienda y el pie anunciaba un checkout «próximamente» pese a estar operativo.
- Decisión:
  1. **Lista cerrada de variantes**: `storeThemePresetSchema` en
     `@tienda-saas/validation` acepta únicamente `storevt`, `emerald` y `amber`.
     `storeUpdateSchema` suma `themePreset` opcional y exige al menos un campo.
  2. **Persistencia**: `Store.themePreset` es `TEXT NOT NULL DEFAULT 'storevt'`
     con `CHECK` `stores_themePreset_check` en la migración
     `20261218120000_store_theme_preset`. No se aceptan CSS, HTML, URLs ni
     nombres libres. Una escritura directa fuera de la lista falla en base.
  3. **API y permisos**: `PATCH /api/v1/tenants/:tenantId/stores/:storeId`
     mantiene auth, tenant, CSRF y rol OWNER/ADMIN; reenvía `themePreset` y
     agrega `themePreset` como metadato de auditoría `store.updated` cuando se
     envía en la petición. El DTO público `store` expone solo el identificador
     controlado.
  4. **Admin**: nueva página `/apariencia` (solo OWNER/ADMIN, enlace oculto a
     STAFF), con selector de tienda y de variante, estados de carga/error/
     reintento/guardado. No permite editar colores ni subir recursos.
  5. **Storefront**: `data-theme` en el contenedor raíz; `index.css` define
     las variantes como sobrescritura de tokens existentes (`--sv-cyan`,
     `--sv-cyan-bright`, gradiente CTA, sombras y brillos). Un valor ausente o
     desconocido cae a `storevt`. El pie ahora informa checkout online con
     envío o retiro en local.
- Consecuencias: la estructura, el contraste de texto negro sobre acento y los
  componentes no cambian; solo el acento. Queda pendiente la validación visual/
  E2E en navegador y decidir si tres presets alcanzan o se requiere más
  alcance. Shared TEST (5432), DEV y PROD no se migraron; cada entorno requiere
  autorización y runbook propios.

## D53 — Garantías y límites del harness PostgreSQL de TEST (H1/H2/H3)

- Fecha: 2026-12-17. Estado: mejoras implementadas y validadas en el TEST
  aislado de 5433; consolidadas localmente en D63 (commit local `d08d65b`,
  junto con D54, sin push), sin auditoría independiente ni validación en shared
  TEST/CI/PROD.
- Decisión:
  1. **H1 control lock por sentencia**: el pool de tests envuelve cada
     `PoolClient` con un Proxy que serializa las consultas por cliente e
     intercepta las formas promesa y callback de `.query()`. Antes de reenviar
     SQL de usuario verifica base/usuario actuales y que la conexión de control
     siga sosteniendo el lock de admisión compartido; omite las sentencias de
     control de transacción (`BEGIN`, `START TRANSACTION`, `SET TRANSACTION`,
     `ROLLBACK`, `SAVEPOINT`, `RELEASE SAVEPOINT`), tolera transacciones
     abortadas (`25P02`), verifica `COMMIT` y destruye el cliente al perder el
     lock. Solo omite una sentencia de control aislada: si el SQL contiene más
     de una sentencia (`BEGIN; INSERT ...`) se verifica igual. La prueba
     `test-db-pool-postgres.test.ts` simula la pérdida de lock y comprueba que
     ni una escritura directa ni un intento multi-sentencia persisten.
  2. **Límites honestos de H1**: existe una ventana TOCTOU pequeña entre la
     consulta de guardia y la sentencia reenviada; sentencias o locks ya en
     vuelo pueden completar; no es un fencing impuesto por la base ni reemplaza
     aislamiento real de red. Se documenta antes de declarar cerrado el bloque.
  3. **H2 limpieza por manifiesto**: `test-fixtures.ts` registra claves propias
     por ejecución, usa los identificadores reales camelCase citados de la base,
     conserva los modelos de identidad/tienda/auditoría en los scopes de
     catálogo y genera slugs válidos sin recortar el runId. Las suites de
     auth/cart ya no dependen de conteos globales ni de `findFirstOrThrow({})`.
  4. **H3 rollback/concurrencia real**: las pruebas PostgreSQL usan clientes
     Prisma independientes y fallas reales de la base (rollback de
     `NotificationLog` con testigo, falla de FK de `AuditLog`, tokens,
     concurrencia y orden de locks) en lugar de simular el rollback.
- Validación registrada: 5 archivos PostgreSQL focalizados (42/42) y, tras la
  serialización H1, 2 archivos H1 (9/9); la suite API completa se reejecuta
  contra TEST aislado al cerrar la sesión. Nada de esto afirma comportamiento
  equivalente en shared TEST, CI efímero o PROD.

## D54 — Al menos un OWNER por comercio (B8.1-R3)

- Fecha: 2026-12-19. Estado: implementada localmente y validada contra
  PostgreSQL real en el TEST aislado (`127.0.0.1:5433`, `ecommerce_saas_test`);
  consolidada en D63 (commit local `d08d65b`, junto con D53, sin push), sin
  auditoría independiente. Migraciones
  `20261219120000_membership_requires_owner` y
  `20261219130000_fix_owner_trigger_function` aplicadas solo en ese TEST
  aislado (22/22 migraciones, 27 tablas públicas); shared TEST, DEV y PROD no
  se tocaron.
- Contexto: D45 garantizaba como máximo un OWNER por tenant con el índice
  parcial `memberships_one_owner_per_tenant`, pero no impedía que un comercio
  quedara sin ninguno. Los caminos de aplicación lo evitaban, pero un `DELETE`,
  una degradación o un `INSERT` directo podían dejar el tenant huérfano.
- Decisión:
  1. **Opción (b) de D45 — triggers de constraint diferidos**: la función
     `enforce_tenant_has_owner()` valida en COMMIT que todo tenant existente
     conserve exactamente un OWNER. Se crean `tenants_require_owner`
     (`AFTER INSERT ON tenants`) y `memberships_require_tenant_owner`
     (`AFTER INSERT OR UPDATE OR DELETE ON memberships`), ambos
     `DEFERRABLE INITIALLY DEFERRED`. No se agrega `Tenant.ownerUserId` ni se
     cambia la fuente de verdad.
  2. **Compatibilidad transaccional**: la validación al commit permite crear
     tenant y OWNER en la misma transacción y conserva el orden degradar→
     promover de la transferencia R1. Si el tenant fue eliminado en la misma
     transacción, el trigger no exige OWNER y el borrado en cascada completo
     sigue funcionando. Un `UPDATE` que mueva una membresía entre tenants
     verifica tanto el tenant origen como el destino.
  3. **Preflight sin backfill**: la migración aborta con un mensaje explícito
     (`ERRCODE check_violation`) si existe algún tenant sin exactamente un
     OWNER. En el TEST aislado la comprobación pasó con 2 tenants y 0
     inválidos. No se elige un OWNER histórico automáticamente.
  4. **Corrección de función**: la primera migración evaluó `OLD`/`NEW` fuera
     de la rama segura para `INSERT`/`DELETE`, lo que hizo fallar las pruebas
     de membresías. Como la migración 21 ya estaba aplicada, la migración 22
     reemplaza únicamente `enforce_tenant_has_owner()` con la misma lógica
     limitada a `TG_OP = 'UPDATE'`; conserva triggers y nombres. Ambas se
     aplican en orden en una base nueva.
  5. **Errores y defensa en profundidad**: la violación usa
     `ERRCODE = 'check_violation'` (SQLSTATE `23514`) y la restricción
     declarada `tenant_requires_owner`; el mensaje de negocio es «El comercio
     <id> debe conservar exactamente un OWNER». Los servicios que ya impedían
     borrar/degradar al último OWNER no cambian de contrato; la base es la
     garantía estructural ante escrituras directas o carreras.
  6. **Fixtures de TEST**: los datos que solo necesitan un comercio usan
     `createOwnedTenantFixture` (tenant + usuario + OWNER atómicos). Las pruebas
     de recuperación de un tenant legado sin OWNER usan exclusivamente
     `createLegacyTenantWithoutOwnerFixture`, que dentro de una transacción
     ejecuta `SET LOCAL session_replication_role = 'replica'` y crea tenant y,
     si corresponde, la membresía ADMIN legada; requiere el rol privilegiado
     del contenedor TEST descartable y no se usa en código de aplicación, seed
     ni migraciones. La limpieza de fixtures reconoce por nombre y tabla solo
     estos dos triggers verificados y sigue rechazando triggers desconocidos.
  7. **Pruebas PostgreSQL reales**: se agregaron casos para tenant creado sin
     OWNER rechazado al commit, creación atómica válida, borrado/degradación
     del último OWNER rechazados, borrado en cascada del tenant permitido,
     reemplazo transitorio del OWNER dentro de una transacción, metadatos de
     triggers diferidos y compatibilidad con transferencia/concurrencia
     existentes. La suite focalizada de membresías/tenants/recuperación/
     notificaciones/guarda pasó 108/108 (9 archivos), el archivo de membresías
     34/34 y la suite API completa 811/811 (55 archivos) en TEST aislado; el
     detalle se registra en `docs/PROGRESS.md`.
- Límites: es una garantía de base mientras los triggers estén habilitados; un
  superusuario o `session_replication_role = 'replica'` puede omitirlos, por eso
  ese recurso queda acotado al fixture de TEST aislado. La validación es de
  commit, no de sentencia: un estado intermedio sin OWNER es válido si se
  corrige antes del commit. No es RLS ni fencing entre conexiones; las
  operaciones de transferencia siguen serializadas por el bloqueo `FOR UPDATE`
  de la aplicación y el índice parcial sigue impidiendo dos OWNER. Migrar
  shared TEST/DEV/PROD requiere resolver antes cualquier tenant sin OWNER y
  seguir el runbook con autorización y backup.
- Consecuencias: no hay cambios de schema Prisma ni de endpoints; el esquema
  suma una función y dos triggers, y las migraciones pasan de 20 a 22. Al
  2026-12-19 las migraciones no se aplicaron fuera del TEST aislado y no hay
  auditoría independiente todavía.

## D55 — Pagos manuales configurables por tienda y registro del cobro en efectivo

- **Contexto**: hasta D54 el checkout ofrecía siempre efectivo y transferencia,
  aunque el comercio no pudiera cobrar uno de los medios o necesitara compartir
  alias/CBU e instrucciones. Además, un pedido en efectivo confirmado quedaba
  con `paymentStatus = 'PENDING'` para siempre porque no existía una acción
  administrativa para registrar el cobro. Mercado Pago sigue rechazado como
  medio no verificado.
- **Schema y migración**: nuevo modelo `StorePaymentConfig` (tabla
  `store_payment_configs`, relación 1:0..1 con `Store`, borrado en cascada),
  campos `cashEnabled`/`transferEnabled` con default `true` y
  `transferAlias`/`transferHolder`/`transferInstructions` opcionales. La
  migración `20261219140000_store_payment_settings` (23) se creó y se aplicó
  **solo** al TEST aislado (`127.0.0.1:5433`, `ecommerce_saas_test`, 23/23
  migraciones, 28 tablas públicas). La ausencia de fila equivale a ambos medios
  habilitados y sin datos bancarios, conservando el comportamiento previo. No se
  migraron shared TEST, DEV ni PROD.
- **Validación y API admin**: `storePaymentSettingsInputSchema` normaliza
  textos vacíos a `null`, limita longitudes (alias/titular 120, instrucciones 500) y rechaza con 400 ambos medios deshabilitados
  (`Habilitá al menos un método de pago`). `GET` y `PUT
/api/v1/tenants/:tenantId/stores/:storeId/payment` requieren OWNER/ADMIN y
  aislamiento por tenant; el `PUT` exige CSRF y audita
  `payment.settings_updated` sobre `StorePaymentConfig` (`entityId` = tienda),
  sin incluir los datos bancarios en metadatos de auditoría.
- **Storefront**: la vista de checkout y el pedido exponen la configuración
  pública de pagos de la tienda; los pasos `PAYMENT`/`REVIEW` y la creación del
  pedido rechazan un medio deshabilitado con 422
  `PAYMENT_METHOD_UNAVAILABLE` (misma protección ante carreras de
  configuración). La UI de checkout solo ofrece medios habilitados, muestra
  alias/titular/instrucciones para transferencia y bloquea la continuidad si no
  hay ninguno. La página de pedido muestra instrucciones de pago solo mientras
  el pago está pendiente y el pedido no está cancelado; no simula cobros ni
  pagos reales.
- **Cobro en efectivo**: `OrderActions` incorpora `canCollectCash` (efectivo,
  pago `PENDING`, estado `CONFIRMED`/`PREPARING`/`SHIPPED`/`DELIVERED`) y el
  endpoint `POST /api/v1/tenants/:tenantId/orders/:orderId/payment/cash/collect`
  registra el cobro con lock `FOR UPDATE`, validación de medio/estado, guarda
  contra carreras y evento `payment.cash_collected` en la misma transacción; no
  modifica stock, reservas ni el estado del pedido. El panel admin exige
  confirmación explícita antes de llamar a la API.
- **Evidencia verificada**: `npm run typecheck` OK (5 workspaces); admin
  focalizado 12/12 (3 archivos); storefront focalizado 27/27 (2 archivos);
  validación 66/66; API `payments-admin` + `checkout-view` + `checkout` +
  `order` 51/51 contra TEST aislado; `admin-orders-unit` + `admin-orders`
  57/57 contra TEST aislado. La suite API completa se ejecuta por separado y su
  resultado se registra en `docs/PROGRESS.md`.
- **Límites**: no hay integración de pagos reales, proveedor de email ni E2E de
  navegador. Sin auditoría independiente ni segunda lectura; consolidada
  localmente en D63 (commit local `444676f`, junto con D56, sin push). La
  configuración vive por tienda y no cambia la política de reservas vencidas ni
  reembolsos.

## D56 — Salud liveness/readiness, guarda de arranque de producción y correcciones de auditoría D55

- **Contexto**: antes `/health` consultaba PostgreSQL sin timeout y podía
  colgarse si la base no respondía; no existía `/ready`; el arranque productivo
  no validaba configuración mínima. Una auditoría estática de D55 (modelo
  DeepSeek V4.1 Flash 1214 Free, proveedor opencode; declaró posible no
  independencia si el implementador usó el mismo modelo/proveedor; no ejecutó
  pruebas) emitió dictamen «APROBADO CON OBSERVACIONES» con 3 hallazgos MEDIO y
  3 BAJO, sin CRÍTICO/ALTO.
- **Salud y arranque**:
  - `GET /api/v1/health` es liveness: responde `200` sin consultar la base con
    `{status:'ok',version,uptimeSeconds,db}`; `db` es el último estado conocido
    por `/ready` (`down` al arrancar hasta la primera comprobación).
  - `GET /api/v1/ready` es readiness: sondea la base con timeout acotado
    (`DB_HEALTH_TIMEOUT_MS = 2 s`) y responde `200` con
    `{status:'ready',version,db:'up'}` o `503` con
    `{status:'not_ready',version,db:'down'}` sin exponer errores internos. El
    pool sin harness usa `connectionTimeoutMillis: 5 s`.
  - Ambas respuestas usan `Cache-Control: no-store`. Contratos en
    `packages/shared` (`HealthResponse`, `ReadinessResponse`) y
    `packages/validation` (`readinessResponseSchema`).
  - `assertProductionConfigReady(env)` se ejecuta antes de `createApp()` en
    `apps/api/src/index.ts` solo con `NODE_ENV=production`: exige
    `DATABASE_URL` PostgreSQL válida y `CORS_ORIGIN`/`STOREFRONT_PUBLIC_URL`
    HTTPS no locales, rechaza `EMAIL_PROVIDER=mock` (`none` permitido) y no
    expone valores en los mensajes. La detección de host local normaliza
    mayúsculas, corchetes y punto final, y rechaza `localhost`, `*.localhost`,
    `127.0.0.0/8`, `0.0.0.0`, `::`, `::1` e IPv4 mapeada/compatible local
    (por ejemplo `::ffff:127.0.0.1`).
- **Correcciones de auditoría D55**:
  - La actualización de configuración de pagos toma `FOR UPDATE` sobre la fila
    de la tienda, hace el upsert y registra `payment.settings_updated` con
    `identity.insertAuditTx` dentro de la misma transacción; si falla la
    auditoría se revierte la configuración. Se quitó `safeAudit` de ese flujo.
  - Checkout (pasos `PAYMENT` y `REVIEW`) y creación de pedido (incluida la rama
    de claim fallido) toman `FOR SHARE` sobre la fila de la tienda antes de leer
    y validar `StorePaymentConfig`, serializándose contra el `PUT` concurrente.
  - `EVENT_LABELS` admin incorpora `payment.cash_collected: 'Cobro en efectivo
registrado'`.
- **Evidencia verificada (2026-12-20)**:
  - Prettier exit 0 en los archivos tocados; `npm run typecheck` OK (5
    workspaces).
  - Limpieza del manifiesto propio de la corrida interrumpida anterior:
    `LIMPIADOS 62 AUSENTES 0`, `MANIFIESTOS ELIMINADOS 1`.
  - API focalizada en TEST aislado (`health`, `production-config`,
    `payments-admin`, `checkout`, `order`, `checkout-view`): **69/69** (6
    archivos); `payments-admin` **9/9** incluye rollback por fallo de auditoría,
    STAFF 403 / ADMIN permitido y espera del `PUT` bloqueado por `FOR SHARE`.
  - Suite completa de API en TEST aislado (`npx vitest run`): **57 archivos /
    841 tests** en verde, 486 s.
  - Admin: focalizado 14/14 (4 archivos); suite completa en serie
    (`--fileParallelism=false`) **20 archivos / 122 tests** en verde. Un pase
    paralelo previo tuvo 4 fallas por contención en 2 archivos que pasaron
    focalizadas (26/26) y en serie. Storefront completo **11 archivos / 78
    tests**; validación **68/68**.
- **Límites**: las observaciones se corrigieron y tienen pruebas, pero no hubo
  segunda ronda de auditoría independiente ni lectura de ChatGPT; el dictamen
  fue estático. No hubo migraciones nuevas (la 23 sigue solo en TEST aislado,
  23/23 y 28 tablas) ni se tocaron shared TEST (5432), DEV o PROD. Sin E2E de
  navegador, infraestructura/TLS/backups/monitoreo; consolidada localmente en
  D63 (commit local `444676f`, junto con D55, sin push). `/health` informa
  `db:'down'` hasta el primer `/ready` y puede quedar desactualizado si no se
  consulta readiness.

## D57 — Endurecimiento de dependencias con `npm audit` (sin `--force`)

- **Motivo**: al revisar las dependencias del monorepo, `npm audit --omit=dev`
  reportó 11 vulnerabilidades de producción (1 crítica, 9 altas, 1 moderada) y
  `npm audit` completo 17 (4 críticas, 10 altas, 3 moderadas), incluidas
  `multer`, `react-router-dom`, `prisma`, `body-parser`, `cross-spawn`,
  `vite`, `vitest`, `tinypool`, `ws` y `semver`.
- **Cambio**: se actualizó únicamente `package-lock.json` (y `node_modules`)
  aplicando `npm audit fix --omit=dev` y luego `npm audit fix`, **sin
  `--force`**; no se agregaron dependencias directas ni se modificó ningún
  `package.json`, schema o migración. Quedaron parcheados, entre otros:
  `multer` 2.5.0, `react-router`/`react-router-dom` 7.18.8, `prisma` CLI y
  cliente generado 7.10.1 mientras `@prisma/client` y `@prisma/adapter-pg`
  quedaron en 7.10.0 (`prisma generate` OK; desalineación documentada en D58),
  `body-parser` 2.4.0,
  `cross-spawn` 7.1.2, `deepmerge-ts` 8.0.2, `fast-uri` 3.1.9, `mysql2`
  3.24.4, `vite` 7.3.8, `ws` 8.23.4 y `semver` 6.3.2; se agregaron
  `@prisma/debug`, `fsevents` y `sql-escaper` y se quitaron `denque`,
  `seq-queue` y `sqlstring`.
- **Riesgo residual documentado**: tras los cambios, `npm audit --omit=dev`
  queda en **3 high / 0 critical** (cadena `prisma` → `@prisma/config` →
  `effect`; la corrección automática bajaría a `prisma@6.12.0`, cambio
  incompatible que no se aplicó). `npm audit` completo queda en **6
  vulnerabilidades (2 critical, 3 high, 1 moderate)**: `vitest` y `tinypool`
  críticas y `@vitest/mocker` moderada, cuya corrección sin `--force` requiere
  un salto mayor a `vitest@4.1.12`; no se aplicó ni se ocultó el aviso. Revisar
  esos upgrades mayores con el usuario antes de forzarlos.
- **Evidencia verificada (2026-12-20, TEST aislado)**: `npm install` y
  `npx prisma generate` (7.10.1) exit 0; `npm run typecheck` OK en los 5
  workspaces. Validación **68/68**; storefront **11 archivos / 78 tests**;
  admin completo en serie **20 archivos / 122 tests** (un pase paralelo previo
  tuvo 4 fallas en 2 archivos, luego focalizadas 26/26 y en serie 122/122).
  API focalizada `checkout.test.ts` **24/24**; suite completa de API en TEST
  aislado **57 archivos / 841 tests** en verde (715,82 s, exit 0). Una corrida
  previa de la suite tras actualizar dependencias tuvo un único timeout en
  `checkout.test.ts` tras una pausa de reloj del entorno de ~17 min; la
  reejecución focalizada (24/24) y la corrida final (841/841) pasaron.
- **Límites**: sin E2E de navegador, sin auditoría independiente ni segunda
  lectura; consolidada localmente en D63 (commit local `e831f68`, junto con
  D59, sin push); shared TEST (5432), DEV y PROD no se tocaron; no hay
  migraciones nuevas (la 23 sigue solo en TEST aislado, 23/23 y 28 tablas).
  Los avisos residuales de `npm audit` no hacen afirmar que el proyecto esté
  libre de vulnerabilidades. Posteriormente D59 fijó `prisma`, `@prisma/client`
  y `@prisma/adapter-pg` en `7.10.1` exactos y actualizó el lockfile.

## D58 — Cierre de observaciones D56/D57: email `none`, hosts locales, concurrencia y compatibilidad Prisma

- **Contexto**: cierre acotado de observaciones del dictamen D56/D57 sin
  reabrir bloques ya auditados. Sin cambios de código de producción, schema,
  migraciones, `package.json` ni `package-lock.json`; shared TEST (5432), DEV
  y PROD no se tocaron.
- **Email `EMAIL_PROVIDER=none` (documentación unificada)**: el comportamiento
  real queda documentado igual en `docs/DEPLOYMENT.md`, `docs/OPERATIONS.md` y
  `.env.example`, sin cambiar código: al crear una notificación de recuperación
  se inserta `PENDING` con `provider='none'` y `errorCode='NO_PROVIDER'`; con
  proveedor `none` el scheduler omite la vuelta completa sin lecturas ni
  escrituras (`PROVIDER_NOT_CONFIGURED`) y la fila permanece `PENDING`; si se
  invoca el despacho y `UnconfiguredEmailProvider.send()` devuelve
  `NOT_CONFIGURED`, la notificación se cierra `BLOCKED/NO_PROVIDER` y el
  intento `FAILED/FAILED`, sin reintentos indefinidos. No hay envío real.
- **Hosts locales en producción (documentación)**: `src/config/production.ts`
  ya rechazaba `localhost`, `*.localhost` (incluido `localhost.` normalizado),
  IPv4 `127.0.0.0/8`, `0.0.0.0`, IPv6 `::`/`::1` e IPv4 mapeada/compatible
  (`::ffff:127.0.0.1`, `::127.0.0.1`), con o sin corchetes, mayúsculas o punto
  final, además de exigir `https://` en `CORS_ORIGIN` y
  `STOREFRONT_PUBLIC_URL`. `docs/DEPLOYMENT.md` §3 ahora enumera la lista
  completa; los casos están cubiertos por `tests/production-config.test.ts`.
- **Concurrencia PostgreSQL real (`payments-admin.test.ts`)**: se conserva la
  prueba existente donde un `FOR SHARE` de checkout/pedido mantiene bloqueado
  el `PUT` de pagos. Se agregaron tres pruebas inversas contra PostgreSQL real
  del TEST aislado: con una transacción de prueba que retiene `FOR UPDATE`
  sobre `store_payment_configs`, el `PUT` queda esperando tras tomar
  `FOR UPDATE` sobre `stores`; mientras tanto se verifica en
  `pg_stat_activity` (`wait_event_type='Lock'`, query con `FOR SHARE` sobre
  `"stores"`) que `PATCH /checkout` (`PAYMENT`), `PATCH /checkout` (`REVIEW`) y
  `POST /checkout/order` quedan bloqueados sin resolverse hasta liberar el
  `PUT`. Al liberar, el `PUT` responde `200` y la operación pública
  `422 PAYMENT_METHOD_UNAVAILABLE`: en `PAYMENT` la sesión conserva el paso y el
  método elegido, en `REVIEW` queda en `PAYMENT` con `paymentMethod: cash`, y en
  el pedido la sesión queda `ACTIVE`/`REVIEW` y no se crea ningún pedido.
  Evidencia: `payments-admin.test.ts` **12/12** (`%TEMP%\b845-payments-admin.txt`),
  focalizada de 6 archivos afectados **71/71** (`%TEMP%\b842-focused.txt`) y
  suite completa de API en TEST aislado **57 archivos / 844 tests** en verde,
  450,94 s, exit 0 (`%TEMP%\b846-api-full.txt`); ver `docs/PROGRESS.md`.
- **Compatibilidad Prisma (`7.10.1` CLI/generado vs `7.10.0` cliente/adapter)**:
  `package.json` declara `prisma`, `@prisma/client` y `@prisma/adapter-pg` con
  `^7.10.0`; la resolución instalada dejó `prisma@7.10.1` (con
  `@prisma/config@7.10.1` y `@prisma/engines@7.10.1`), cliente generado
  `node_modules/.prisma/client@7.10.1`, y `@prisma/client@7.10.0` /
  `@prisma/adapter-pg@7.10.0` (con `@prisma/client-runtime-utils@7.10.0` y
  `@prisma/driver-adapter-utils@7.10.0`); el peer `prisma: "*"` de
  `@prisma/client` es opcional y npm no bloquea la instalación. La documentación
  oficial consultada el 2026-12-20 (guía de upgrade a v7 y
  `https://www.prisma.io/docs/versioning-and-support`) indica que los paquetes
  Prisma ORM se liberan juntos y que CLI y cliente deben actualizarse y
  regenerarse en la misma release; las notas de 7.10.1 corrigen un bug de
  `$transaction` interactivo anidado y dependencias con avisos de seguridad.
  Dictamen: misma rama 7.10.x y rangos `^7.10.0` son compatibles en semver,
  pero la combinación de parches 7.10.1 (CLI/generado) con 7.10.0
  (cliente/runtime/adapter) **no está soportada ni garantizada oficialmente**;
  el fix de transacciones anidadas de 7.10.1 no está garantizado en el runtime
  7.10.0. No se observaron fallos en typecheck ni en la suite actual, pero al
  cierre de D58 quedaba pendiente alinear los tres paquetes al mismo parche
  (7.10.1 o exacto) con autorización, actualizar el lockfile y ejecutar
  `prisma generate`, verificando luego el build de producción. D59 (consolidado
  en D63, commit local `e831f68`, sin push) resolvió esa alineación fijando los
  tres paquetes en `7.10.1` exactos. No se ejecutó ninguna actualización ni
  `npm audit fix` en esta tarea. Esta nota corrige la afirmación de D57 que
  daba a todo `@prisma/*` como 7.10.1.
- **`npm audit` residual verificado (2026-12-20)**: `npm audit --omit=dev`
  queda en **3 high / 0 critical** (`prisma` → `@prisma/config` → `effect`;
  fix automático propone `prisma@6.12.0`, incompatible, no aplicado) y
  `npm audit` completo en **6 avisos (2 critical, 3 high, 1 moderate)**:
  `vitest`/`tinypool` críticas y `@vitest/mocker` moderada (fix automático
  propone `vitest@4.1.12`, salto mayor, no aplicado). Evidencia:
  `%TEMP%\b841-audit-prod.json` y `%TEMP%\b841-audit-full.json`. Las menciones
  históricas a «7 avisos/vulnerabilidades» en `docs/PROGRESS.md` corresponden
  a la línea base anterior a D57, no al estado actual; `docs/BACKLOG.md` y
  `docs/ROADMAP.md` se actualizaron al residual vigente.
- **Límites**: sin E2E de navegador, integraciones reales, auditoría
  independiente real ni segunda lectura; producción no está verificada ni lista.
  Los cambios de D58 quedaron consolidados en los commits locales de D63
  (D55+D56 `444676f`, R2/R5 `1ebad26` y documentación `abbd9e9`, sin push).

## D66 — Sistema de envíos B7: logística, tarifas por reglas, transportistas pendientes y seguimiento manual

- **Contexto**: implementación local del bloque B7 sobre el WIP del 2026-12-21.
  Se conserva D39: el envío gratis sigue deshabilitado por política comercial.
- **D39 (envío gratis)**: se eliminó `freeShippingMinAmount` del schema, la
  migración, el motor, la validación, la API y la UI. Las reglas nunca llevan una
  entrega a `0.00`; un total calculado no positivo se rechaza como configuración
  incompleta (`RATE_CONFIG_INCOMPLETE`). Los campos históricos
  `freeShippingEnabled`/`freeShippingThreshold` se siguen normalizando a
  `false/null`.
- **Logística de productos**: `Product` agrega peso (gramos), medidas (mm) y
  manejo especial (`FRAGILE`, `BULKY`, `FRAGILE_BULKY`); validados en Zod y
  persistidos por catálogo. El resumen logístico calcula peso total, peso
  volumétrico (`ceil(mm3 / divisor)`, divisor por tienda `1000..20000`, default
  5000), peso facturable y faltantes. Si faltan datos requeridos por una regla,
  la cotización informa `MISSING_LOGISTICS_DATA`.
- **Tarjetas tarifarias**: `ShippingRateRule` por tienda/zona/método, con
  estrategias `FLAT`, `PER_WEIGHT`, `WEIGHT_RANGE` y `VOLUMETRIC`, precios
  positivos, mínimos/recargos, recargo por manejo especial de tienda, prioridad
  (mayor primero, desempate por antigüedad) y días estimados. Todo se recalcula
  en servidor; el navegador solo elige método. `StoreShippingConfig` agrega
  `shippingEnabled`, `pickupEnabled`, instrucciones de retiro, origen (guardado
  para uso futuro, no consumido por transportistas) y `quoteTtlMinutes`
  (default 15).
- **Cotización y snapshots**: la cotización incluye logística, zona/regla,
  transportista y vencimiento. En REVIEW y al crear el pedido se verifica el TTL
  y se recalcula en servidor; vencido responde `422 SHIPPING_QUOTE_EXPIRED`. La
  vigencia falla cerrada: una sesión sin `shippingQuotedAt` (anterior a B7)
  equivale a vencida y el borde exacto del TTL (`>=`) también. Se persiste
  `shippingQuoteJson`, transportista y días estimados en sesión/pedido.
  Códigos de checkout: `SHIPPING_DISABLED`, `SHIPPING_PICKUP_DISABLED`,
  `SHIPPING_INVALID_POSTAL_CODE`, `SHIPPING_CARRIER_NOT_CONFIGURED`,
  `SHIPPING_MISSING_LOGISTICS_DATA`, además de los existentes.
- **Transportistas (sin integración real)**: configuración cifrada por tienda y
  proveedor (`andreani`, `correo_argentino`) con AES-256-GCM usando
  `CARRIER_CREDENTIALS_KEY` (64 hex o base64 de 32 bytes; ausente/vacía permitida
  mientras la integración esté pendiente). El secreto nunca se devuelve; una
  actualización sin credenciales nuevas conserva las existentes. Los adaptadores
  exponen una allowlist explícita de claves (`andreani`: `username`, `password`,
  `contractNumber`; `correo_argentino`: `username`, `password`, `customerId`);
  cualquier conjunto con claves desconocidas se rechaza con
  `400 VALIDATION_ERROR` antes de cifrar o exigir `CARRIER_CREDENTIALS_KEY`. Los
  adaptadores son explícitamente `Mock`/pendientes de documentación oficial: no
  inventan endpoints ni capacidades, cotización/seguimiento responden 503
  `CARRIER_INTEGRATION_PENDING` y el estado queda
  `PENDING_OFFICIAL_DOCUMENTATION`/`CONFIGURED_PENDING_EXTERNAL_VALIDATION`.
  No hay etiquetas, webhooks ni sincronización automática.
- **Seguimiento manual de envíos**: `Shipment` (único por pedido) y
  `ShipmentEvent`; estados `PENDING_PREPARATION`, `PREPARING`,
  `READY_TO_DISPATCH`, `DISPATCHED`, `IN_TRANSIT`, `OUT_FOR_DELIVERY`,
  `DELIVERED`, `INCIDENT`, `CANCELLED`, `RETURNED` con transiciones validadas;
  `DELIVERED`/`CANCELLED`/`RETURNED` son terminales. El admin actualiza
  tracking/transportista/fecha/descripción y avanza estados por endpoints
  `PUT .../orders/:orderId/shipment` y `POST .../shipment/events`
  (OWNER/ADMIN, CSRF, orden bloqueado `FOR UPDATE`, auditoría y eventos de
  pedido). `trackingUrl` solo acepta `http/https`. El pedido público expone el
  envío y su historial. `ingestShipmentEvent` queda como primitiva interna para
  futuros proveedores, sin ruta pública.
- **Atomicidad y límites de integridad**: la configuración de envíos se
  actualiza con lectura, merge y escritura en una transacción con lock de la
  tienda (`SELECT ... FOR UPDATE`) para que dos `PUT` parciales concurrentes no
  se pisen; zonas, reglas tarifarias y transportistas escriben su cambio y la
  auditoría (`insertAuditTx`) en la misma transacción. Las FK de la migración
  son simples (tenant/store/zone/order): la coherencia cruzada de pertenencia se
  valida en el servicio y no se garantiza a nivel de SQL directo. La migración
  no crea constraints compuestas para no ampliar el alcance ya aplicado en TEST.
- **Esquema y migración**: nuevas tablas con FK de tenant/store/order/zona,
  checks de enums/rangos y relaciones de tenant; migración
  `20261221150000_b7_shipping_system`. **Aplicada solo en el TEST aislado
  `127.0.0.1:5433/ecommerce_saas_test`** el 2026-12-22, con backup verificado en
  restauración descartable (`uploads-test/db-backups/ecommerce_saas_test_pre_b7_20261222_232504.dump`,
  evidencia `verify_b7_20261222_232504.txt`): 24/24 migraciones, 32 tablas.
  DEV, TEST compartida y PROD no se tocaron. No desplegar contra DEV/TEST
  compartida sin aplicar la migración con el runbook.
- **Seguridad/config**: `CARRIER_CREDENTIALS_KEY` documentada en `.env.example`;
  en producción se valida formato si está definida. Endpoints admin de tarifas,
  transportistas y envíos exigen OWNER/ADMIN, alcance tenant/store y CSRF.
- **Verificación (2026-12-25)**: contra el TEST aislado 5433 y con los archivos
  API ejecutados en serie: `shipping-rules-unit` 11/11, `shipping-config` 12/12,
  `shipping-settings` 5/5, `shipping-admin` 20/20, `admin-orders` 21/21,
  `checkout` 24/24, `checkout-transition`, `checkout-view`, `order` 17/17,
  `shipping-changed` 5/5, `shipping-distance` 23/23, `shipping-coverage-unit`
  6/6, `admin-orders-unit` 38/38 y `tenant-isolation` 6/6. También pasaron
  `packages/validation` 74/74, `apps/storefront` 11 archivos/78 tests y
  `apps/admin` 22 archivos/132 tests con `--no-file-parallelism`; la corrida
  admin paralela por defecto bajo carga tuvo timeouts de 5 s en
  `RateRulesSection`, `AbandonedPage` y `PaymentSettingsPage`, que pasaron
  aislados/secuenciales. `npm run typecheck`, `npm run build` y Prettier sobre
  código/documentación tocados: en verde.
- **Límites y pendientes**: integración oficial de transportistas (requiere
  documentación/acuerdo), etiquetas, webhooks y sincronización; uso real de
  direcciones de origen; tarifas comerciales reales; suite completa y E2E de
  navegador; aplicar la migración B7 en DEV/TEST compartida/PROD con runbook y
  verificar paridad. El cierre documental de PROGRESS/ROADMAP/BACKLOG y los
  commits locales B7 se prepararon el 2026-12-25 sin push. Auditoría técnica
  posterior con subagente del mismo modelo y proveedor (no independiente): sin
  hallazgos críticos ni altos; los dos medios y los bajos dentro de B7 se
  corrigieron o documentaron. Sigue pendiente la segunda lectura de ChatGPT.

## D67. Coherencia pedido–envío A1 y cotización manual Zona 4 con Georef (2026-12-28)

- **Estado**: implementación local en rama `claude-audit/b7-review`, sin commit,
  sin migraciones ejecutadas y sin acceso a bases compartidas. No cierra A1 ni
  B7.4: faltan aplicar la migración autorada en un entorno autorizado, ejecutar
  tests PostgreSQL de integración/concurrencia, E2E y carga comercial real.
- **A1 (coherencia pedido–envío)**: `shipment-policy.ts` centraliza la matriz de
  transiciones y sincronización. Un pedido `SHIPPED`/`DELIVERED` exige un envío
  compatible o lo actualiza atómicamente dentro de la transacción con bloqueo
  del pedido; los eventos de envío despachado/entregado sincronizan el pedido;
  un pedido `DELIVERED` bloquea nuevas operaciones de envío y ediciones
  operativas; la cancelación y el vencimiento no liberan reservas de envíos
  despachados; retiro conserva su flujo sin transportista/eventos de proveedor;
  efectivo pendiente mantiene la política existente y el cobro en `DELIVERED`
  sigue permitido. Los webhooks reintentados deduplican antes de validar
  mutabilidad. No se infiere pago aprobado al crear un envío.
- **B7.4 (Georef y Zona 4)**: se reutiliza el catálogo estático oficial
  `georef-2026-12-25` (938 localidades, 135 municipios de Buenos Aires, 49 de
  CABA). Con IDs válidos el servidor resuelve y persiste nombres canónicos
  (provincia/municipio/localidad; CABA sin municipio); sin IDs se mantiene la
  validación legacy de textos. Tarifas comerciales fijas sin cambio: Z1 ARS
  10.000, Z2 ARS 15.000, Z3 CABA ARS 10.000, Z4 interior sin tarifa automática,
  retiro gratuito, sin envío gratis (D39), moneda ARS y ningún envío pago en
  cero. El panel `/envios` incorpora selector progresivo Georef con modo legacy
  y gestión de cotizaciones Z4.
- **Flujo Z4 y token**: el cliente solicita cotización desde el checkout Z4; el
  administrador registra precio positivo ARS y vencimiento sobre la solicitud
  vinculada a tienda/sesión/cliente/destino canónico, con auditoría y enlace
  mostrado una sola vez. Se usa token aleatorio de 256 bits; solo se guarda su
  hash SHA-256, el enlace lo lleva en el fragmento `#quote=` y el cliente lo
  valida por POST con CSRF si hay sesión y rate-limit. La aceptación explícita
  solo pasa `QUOTED→ACCEPTED` sin crear pedido, reserva ni movimiento; el
  precio aceptado queda bloqueado en la cotización autoritativa del checkout y
  se incluye en el snapshot inmutable del pedido. La creación del pedido
  revalida y consume `ACCEPTED→CONSUMED` atómicamente con la reserva y auditoría;
  si falla, revierte todo. Cambios de destino/retiro, expiración, invalidación
  o rotación de enlace invalidan el acceso previo. La dirección pública no
  expone `tokenHash` ni la dirección completa.
- **Esquema/migración**: se agregó `ManualShippingQuote` al schema Prisma y la
  migración `20261227120000_manual_shipping_quotes` (enum de estados, checks de
  importe/ARS/token, unique de token/pedido, única cotización viva por checkout
  y FKs de pertenencia). Está **autorada y no ejecutada**; requiere revisión
  SQL, copia de seguridad y aplicación autorizada en el entorno correspondiente.
- **Verificación local**: pasaron tests unitarios puros de API (25 archivos/327
  tests), `packages/validation` (80), `ShippingPage` admin (13),
  `CheckoutPage` storefront (28), `npm run typecheck` y Prettier sobre archivos
  tocados. Los tests PostgreSQL nuevos (`manual-shipping-quotes.test.ts`,
  `georef-checkout.test.ts`, etc.) quedaron autorados pero **no ejecutados**;
  no hubo build ni E2E.
