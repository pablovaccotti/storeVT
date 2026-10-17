# Bitácora de progreso

## 2026-10-16 (sesión 25) — Correcciones post-auditoría previas al commit

### Implementado

- `Cache-Control: no-store` en las tres rutas de pedidos
  (`checkout/order`, `orders/:number`, `orders/:number/cancel`): middleware
  `noStore` en `order-controller.ts` fijado antes del handler, por lo que la
  cabecera también cubre los errores de la misma ruta. Las vistas exponen
  contacto y dirección (PII). Sin cambio de contrato.
- Prueba de cabeceras en `order.test.ts` (creación, consulta, 404 y
  cancelación).
- Prueba de expiración parcial multi-variante en `reservation.test.ts`:
  pedido con 2 variantes, una reserva vencida y otra ACTIVA ⇒ solo la
  vencida pasa a EXPIRED, el pedido sigue PENDING, stock = SUM(movimientos)
  por variante, sin doble RELEASE y con cancelación idempotente posterior.
- Aislamiento multi-tenant (repositorios sin `tenantId` en el `where`):
  revisado, **sin vulnerabilidad** — ids globalmente únicos cuyo origen es
  una consulta ya acotada por tienda/tenant, token de checkout de 256 bits y
  revalidación de store/tenant/owner antes de efectos. Riesgo mitigado, sin
  cambio de código (defensa en profundidad queda como mejora futura).

### Comandos y resultados reales

- Suite dirigida: order + reservation, 36/36 (incluye las 2 pruebas nuevas).
- API completa: 14 archivos, **163/163** contra `ecommerce_saas_test`
  (guard D30 intacta).
- Storefront: 9 archivos, 54/54 (sin cambios de código en esta sesión).
- `npm run typecheck`: sin errores. `npx prettier --check .`: conforme.
- No se ejecutaron builds (generan `dist/`); evidencia de B5.4 permanece.

### Pendiente

- Commits B5.0–B5.4: pendientes de autorización explícita.
- Defensa en profundidad (tenantId en repositorios) y sweeper de
  expiración: mejoras futuras, no bloqueantes.

### Próxima tarea concreta

Autorizar y ejecutar el primer commit cohesivo B5.0–B5.4 (opción única de
commit, según análisis de dependencias).

## 2026-10-16 (sesión 24) — B5.4 Validación end-to-end (verificado)

### Implementado

- Corrección mínima: test flaky de precarga en `CheckoutPage.test.tsx`
  (`findByDisplayValue` en vez de assert inmediato; carrera
  presencia-vs-efecto). Sin cambios de código productivo.

### Comandos y resultados reales

- Línea base: `typecheck` limpio, `format:check` verde, `git diff --check`
  sin novedades, `build` api + storefront OK.
- Storefront: 9 archivos, 54/54 (estable 3/3 tras el fix; antes 53/54 por
  el flaky).
- API: 14 archivos, 161/161 contra `ecommerce_saas_test` (puerta D30
  verificada: setup redirige `DATABASE_URL` antes de importar la app).
- E2E real por HTTP (servidor en puerto 3101 con base de pruebas, script
  temporal fuera del repo): 22/22 — registro, tienda, producto, carrito
  invitado con cookie, subtotal server, checkout 5 pasos, pedido PENDING
  con reserva ACTIVE, snapshot, reintento mismo id, cancelación, CSRF 403
  sin token, aislamiento entre dueños (404).
- Desarrollo intacto: 1/2/50/1, 8 migraciones, 0 tablas nuevas.

### Pendiente

- E2E con navegador real (render, responsive, lector de pantalla) y
  comportamiento con cookies de terceros bloqueadas: no verificado.
- Cobro real (Fase 6) sigue bloqueado.

## 2026-10-16 (sesión 23) — B5.3 Integración checkout storefront (verificado)

### Implementado

- Cliente API de pedidos (`createOrder`/`getOrder`/`cancelOrder` + tipos
  `OrderView`/`ReservationView`, vía `cartRequest` con credenciales y CSRF).
- `CheckoutPage`: botón «Confirmar compra» solo en REVIEW (una petición en
  vuelo, navega a `/pedido/:number`, reintento seguro por idempotencia);
  errores mapeados (`CART_CHANGED`, `INSUFFICIENT_STOCK`,
  `CHECKOUT_INCOMPLETE`, `ORDER_NOT_CANCELLABLE`); precarga de contacto y
  dirección desde la sesión. Sin retroceso de pasos: el backend solo admite
  paso actual o siguiente (`INVALID_STEP`).
- `OrderPage` + ruta `/pedido/:number`: número, ítems, totales del
  servidor, estado del pedido, pago («Pendiente, todavía no pagado»),
  reserva (estado + vencimiento) y cancelación con confirmación;
  CANCELLED/expirado sin acciones de pago. Tema oscuro con tokens `--sv-*`.
- Carrito del servidor intacto tras crear el pedido (FK `Restrict`); sin
  tokens en `localStorage`; sin pago simulado.

### Comandos y resultados reales (solo storefront, con mocks)

- Storefront: 9 archivos, 54/54 (12 nuevos: cliente pedidos, confirmar +
  doble clic único + timeout/reintento, navegación, precarga,
  `CART_CHANGED`, consulta 404/ajena, cancelar ok/no-permitida, reserva
  activa/vencida/cancelada, sin indicadores de pago).
- `typecheck` raíz limpio; Prettier conforme; `build` storefront OK;
  `git diff --check` limpio. Sin migraciones ni seeds; backend sin cambios.

## 2026-10-15 (sesión 22) — B5.2b Reservas de inventario (verificado)

### Implementado

- D36 registrada. `StockReservation` + `MovementType` RESERVE/RELEASE +
  CHECKs (`quantity > 0`, `stock >= 0`); migración
  `20261015250000_stock_reservation` aplicada solo en
  `ecommerce_saas_test` (14 migraciones). TTL 30/60 por método
  (`RESERVATION_TTL_MINUTES/_MANUAL_MINUTES` validados).
- Reserva física en la tx de `POST /checkout/order` (descuento condicional
  ordenado + RESERVE + fila ACTIVE); expiración perezosa explícita
  (ACTIVE→EXPIRED + RELEASE + pedido→CANCELLED + evento, una sola vez);
  `POST /orders/:number/cancel` (dueño, idempotente, sin tocar
  `paymentStatus`); vista con `reservation {status, expiresAt, isActive}`.
  Sin re-reserva, scheduler, pagos ni movimientos de cantidad cero.
- Contabilidad: `stock = Σ movimientos` (RESERVE/RELEASE incluidos, sin
  re-sumar holds); consumo futuro = `→CONSUMED` sin tocar stock.

### Comandos y resultados reales (todo contra `ecommerce_saas_test`)

- Puerta D30 verificada antes de migrar. API: 14 archivos, 161/161 (21
  de reservas + 3 de config TTL: matriz 27 cubierta incl. última unidad
  concurrente, orden inverso sin deadlock, doble liberación no-op,
  expiración exacta/límite, cancelación concurrente con expiración,
  TTL 30/60, config inválida, reconciliación SQL, reinicio de instancia,
  cero pagos/ceros). Storefront: 42/42 (sin cambios). Regresión total.
- `typecheck` raíz limpio; `format:check` verde; `build` api OK.
- Desarrollo intacto: 1 tenant, 50 productos, 8 migraciones, 0 tablas
  nuevas, 0 datos tocados.

### Pendiente

- Fase 6: cobro con re-verificación ACTIVE en-tx + `→CONSUMED`; job
  periódico futuro (requisitos documentados). Cobro sigue bloqueado.

## 2026-10-15 (sesión 21) — B5.2a Pedido PENDING (verificado)

### Implementado

- D35 registrada. Modelos `Order`/`OrderItem`/`OrderEvent` +
  `Tenant.orderSequence`; migración `20261015230000_order_pending`
  (+ `20261015240000_checkout_review_total` para el baseline del total
  revisado), aplicadas solo en `ecommerce_saas_test` (13 migraciones).
- `POST /checkout/order` (201 crea, 200 reintento; transacción: sesión
  REVIEW + carrito válido + total = revisado + numeración atómica +
  pedido/ítems/evento + sesión→COMPLETED) y `GET /orders/:number`
  (dueño exacto o 404). Totales solo servidor; `CART_CHANGED` ante cambio
  de precio; CSRF en mutaciones con sesión; sin reserva, pago ni cambios
  de estado.
- Defectos hallados por los tests y corregidos: reintento tardío daba 404
  (fallback por token), carrera daba 404 al perdedor (COMPLETED dentro de
  la tx), precio cambiado no se bloqueaba (baseline `reviewSubtotal`).

### Comandos y resultados reales (todo contra `ecommerce_saas_test`)

- Puerta D30 verificada antes de migrar. API: 12 archivos, 137/137 (13
  nuevos: creación+snapshot, incompleto/vencido/cancelado, vacío/inválido,
  precio cambiado, totales manipulados, numeración por tenant, snapshot
  inmutable, aislamiento, concurrencia real [201+200, 1 pedido/ítem/
  evento, sin huérfanos], reintento, sin parciales, CSRF).
  Storefront: 42/42 (sin cambios). Regresión total verde.
- `typecheck` raíz limpio; `format:check` verde; `build` api/storefront OK.
- Desarrollo intacto: 1/2/50/1, 8 migraciones, sin tablas nuevas.

### Pendiente

- B5.2b: reserva/expiración/liberación de stock + resto de B5.2. Cobro
  real bloqueado hasta reserva auditada (D35).

## 2026-10-15 (sesión 20) — B5.1 CheckoutSession (verificado)

### Implementado

- D34 registrada. Modelo `CheckoutSession` + migración
  `20261015220000_checkout_session` (índice único parcial una ACTIVE por
  carrito; aplicada solo en `ecommerce_saas_test`, 11 migraciones).
- Endpoints por slug: `POST/GET/PATCH/DELETE /checkout` (201 con cookie
  `checkout` HttpOnly/Lax; pasos CONTACT→…→REVIEW sin saltos, contacto y
  dirección como JSON validado con recorte de extras, envío/pago solo
  selección, expiración perezosa 24 h `CHECKOUT_TTL_HOURS`, cancelación sin
  tocar el carrito, `requireCsrfForSession` en mutaciones).
- Sin snapshot de precios (recalculados del carrito), sin reserva de stock,
  sin pedido, sin pago; `COMPLETED` reservado para B5.2. Customer/Address
  quedan para B5.2. Fusión tras login invalida la sesión de invitado.
- Storefront: ruta `/checkout` (resumen server-side, formularios por paso,
  errores y cambios de precio/stock, sin confirmación ni pago) + botón
  «Iniciar compra» en el carrito.
- Corrección: en Zod v4 el `throw` dentro de `transform` escapa del
  `safeParse` (daba 500); se valida con `superRefine` (400) y se recorta
  en el servicio.

### Comandos y resultados reales (todo contra `ecommerce_saas_test`)

- Puerta D30 verificada antes de migrar. API: 11 archivos, 124/124 (18
  nuevos de checkout: creación idempotente, consulta, aislamiento
  tienda/tenant/usuario/invitado, pasos, validaciones, importes
  manipulados, expiración, cancelación, concurrencia, CSRF).
  Storefront: 42/42 (3 nuevos de checkout).
- `typecheck` raíz limpio; `format:check` verde; `build` api/storefront OK.
- Desarrollo intacto: 1/2/50/1, 8 migraciones, sin tablas de
  carrito/checkout.

### Pendiente

- B5.2: pedido pendiente + `Customer`/`Address` + reserva de stock.
- Siguiente recomendado: B5.2 consume sesión REVIEW válida.

## 2026-10-15 (sesión 19) — Auditoría B5.0: 3 defectos confirmados y corregidos

### Defectos y correcciones

- A1 unicidad: `@@unique([storeId, ownerKey, status])` impedía el segundo
  `EXPIRED` del mismo usuario (P2002→500) y un `ABANDONED` nunca revivía.
  Corrección: migración `20261015210000_cart_single_active` con índice
  único parcial `carts_one_active_per_owner ... WHERE status='ACTIVE'`
  (aplicada solo en pruebas) + revival `ABANDONED→ACTIVE` ante actividad.
- A3 CSRF: mutaciones con sesión no exigían CSRF (la convención sí).
  Corrección: `requireCsrfForSession` en mutaciones del carrito; el
  storefront envía `x-csrf-token` desde la cookie cuando hay sesión.
- A4 concurrencia: el tope de 50 líneas podía superarse en carrera.
  Corrección: touch de la fila al inicio de la transacción (serializa por
  carrito).
- A2 sincronización: sin defecto (reemplazo solo con servidor vacío o
  mutaciones por línea; errores releen el servidor; precios siempre del
  servidor). Se corrigieron 4 bugs de los tests nuevos, no del código.

### Comandos y resultados reales (todo contra `ecommerce_saas_test`)

- Puerta D30 re-verificada (nombres distintos, reservado) antes de migrar
  y probar. Migración parcial aplicada solo en pruebas (índice verificado
  con predicado `WHERE status='ACTIVE'`).
- API: 10 archivos, 106/106 (6 regresiones nuevas: ciclo revive, doble
  expiración, creación concurrente única, tope 50 concurrente, CSRF
  403/200, aislamiento entre usuarios). Storefront: 39/39 (incluye CSRF).
- `typecheck` raíz limpio; `format:check` verde; `build` api/storefront OK.
- Desarrollo intacto: 1/2/50/1, 8 migraciones, sin tablas de carrito.

## 2026-10-15 (sesión 18) — B5.0 Carrito persistido en servidor (verificado)

### Implementado

- D32 (fusión invitado→usuario misma tienda, idempotente) y D33 (ABANDONED
  24 h, EXPIRED 30 días, transiciones perezosas) registradas; resuelven los
  puntos abiertos de D31. B5.0 agregado como prerrequisito de B5.1.
- Modelos `Cart`/`CartItem` + `CartStatus` (migración
  `20261015190000_cart_persisted`, generada por diff sin tocar desarrollo;
  aplicada solo en `ecommerce_saas_test`). `shadowDatabaseUrl` por entorno
  para futuros diffs.
- Endpoints públicos por slug: `GET /cart`, `POST /cart/items`,
  `PUT/DELETE /cart/items/:variantId`, `DELETE /cart`, `POST /cart/sync`,
  `POST /cart/merge` (sesión + CSRF). Cookie `cart` HttpOnly/Lax/30d, solo
  hash SHA-256 persistido. Vista canónica reutiliza `validateCart`.
- `validateCart` ahora devuelve precios con 2 decimales (antes `toString`
  sin ceros; subtotal ya los tenía). Contrato compatible.
- Storefront: `CartContext` sincroniza contra la API (credenciales
  mismas-origen vía proxy), adopta la vista canónica, sube la caché local
  una sola vez; `localStorage` queda como caché. `POST /cart/validate`
  intacto. `CartPage` muestra errores también con carrito vacío.

### Comandos y resultados reales

- Puerta D30: efectiva=`ecommerce_saas_test` ≠ desarrollo; sin fallback;
  helpers destructivos revalidan (incluye limpieza de carritos por FK).
- Migración: test 8→9 migraciones con `carts`/`cart_items`; desarrollo
  intacto (1/2/50 tenants-usuarios-productos-tiendas, 8 migraciones).
- API: 10 archivos, 100/100 (20 nuevos de carrito). Storefront: 38/38.
- `typecheck` raíz sin errores; `format:check` verde; `build` api y
  storefront OK.

### Pendientes / riesgos

- Sin scheduler: transiciones D33 perezosas; futura tarea de mantenimiento
  para limpieza (sin borrado automático).
- `CART_ABANDONED_AFTER_MINUTES`/`CART_EXPIRED_AFTER_DAYS` y
  `SHADOW_DATABASE_URL` documentadas en `.env.example`.
- Siguiente: B5.1 `CheckoutSession` (consume `Cart` sin cambios de diseño).

## 2026-10-15 (sesión 17) — Diseño del carrito server-side (D31, solo docs)

### Documentado

- D31 en `docs/DECISIONS.md`: `Cart`/`CartItem` (modelos nuevos, sin
  equivalentes en el schema), aislamiento por tienda, identidad por sesión o
  token anónimo (hash), `localStorage` solo como apoyo de UI, validación
  server-side con semántica de `validateCart`, sin PII en el carrito;
  `Customer`/`Address` pospuestos al checkout (Fase 5).
- Verificado: 31 decisiones sin huecos; D30 (tests) y D31 (carrito) con
  responsabilidades distintas; sin contradicciones con el roadmap (Fase 4a
  base, Fase 5 consume `Cart`). Sin migraciones ni cambios funcionales.
- Prettier conforme en `docs/DECISIONS.md`.

## 2026-10-15 (sesión 16) — Base de pruebas dedicada para la suite API (D30)

### Implementado

- `TEST_DATABASE_URL` con nombre reservado `ecommerce_saas_test`, distinto
  de desarrollo. `tests/setup.ts` (setupFiles) valida fail-closed y redirige
  `DATABASE_URL`; helpers destructivos revalidan en cada llamada.
- CI usa `POSTGRES_DB=ecommerce_saas_test`; `.env.example` y `.env` local
  actualizados.

### Comandos y resultados reales

- Sin `TEST_DATABASE_URL`: suite aborta fail-closed, 0 tests, sin conexiones.
- Base `ecommerce_saas_test` creada + `migrate deploy` OK.
- Suite completa contra pruebas: 9 archivos, 80/80 en verde.
- Desarrollo intacto antes/después: tenants=1 users=2 products=50 stores=1;
  pruebas con products=0.
- `typecheck` api limpio; Prettier conforme en lo modificado.

## 2026-10-15 (sesión 15) — Carrito con imagen y detalle explicado (verificado)

### Implementado

- `POST /cart/validate` ahora devuelve por ítem `productSlug`,
  `variantName`, `sku` e `image {path, alt}` (datos ya existentes; sin
  cambios de schema ni migraciones).
- Carrito muestra miniatura 72px adaptada (o inicial si no hay foto),
  nombre enlazado a la ficha, variante + SKU y precios; resto intacto.
- Tests: nuevo caso backend (imagen/slug/SKU) y caso frontend (imagen,
  enlace, variante); mocks actualizados al contrato.

### Comandos y resultados reales

- `typecheck` (api + storefront) limpio; frontend 35/35; `format:check`
  conforme; `build` storefront OK.
- Suite de API no ejecutada (usa DB de desarrollo con `deleteMany`).
- Verificación viva de solo lectura en puerto temporal contra datos
  reales: ítem con imagen, slug, variante y SKU correctos.

## 2026-10-15 (sesión 14) — Imágenes provisorias de prueba (verificado)

### Implementado

- `scripts/seed-dev-images.ts`: adjunta 1 foto por categoría (10 total) vía
  endpoint real `POST .../images` con sesión OWNER (multipart + CSRF).
  Idempotente (omite productos con imagen), dry-run por defecto.
- Fotos genéricas libres (Unsplash License, verificadas por descarga real);
  NO son fotos de los productos: solo para evaluar el diseño en desarrollo
  y **deben eliminarse antes de producción**. Sin imágenes inventadas por IA.

### Comandos y resultados reales

- 9 fotos descargadas y verificadas como JPEG reales; 2ª corrida del
  script: 0 adjuntadas, 10 omitidas (idempotencia probada).
- Verificación: 10/50 productos con imagen en catálogo público; archivo
  servido `HTTP 200 image/jpeg` con bytes completos.
- `tsc --strict` y Prettier en verde. Sin migraciones, sin borrados.

## 2026-10-15 (sesión 18) — Dark UI total en storefront (solo frontend)

### Implementado

- Fondo global negro (`html`/`body`/`#root`, `color-scheme: dark`).
- `.sv-card` y `.sv-placeholder` redefinidos oscuros; `Badge`/`ErrorBox`/
  `EmptyState`/`Spinner`/botón secundario/inputs en variantes translúcidas;
  `SectionHeading` siempre claro (prop `dark` eliminada, sin usos).
- Layout raíz negro; catálogo (panel, filtros, títulos), tarjetas (precio
  cian, textos claros), detalle (inputs oscuros), Home (beneficios/bento),
  carrito (ya oscuro; steppers con nombre único). Sin `!important` nuevos.
- Sin cambios de lógica, rutas, datos, backend, DB ni dependencias.

### Comandos y resultados reales

- `typecheck -w apps/storefront` limpio; `test -w apps/storefront` 34/34;
  `format:check` conforme; `build -w apps/storefront` OK.
- Suite de API no ejecutada (usa DB de desarrollo con `deleteMany`).
- Sin commit (a pedido).

## 2026-10-15 (sesión 17) — Unificación visual StoreVT (solo frontend)

### Implementado

- Detalle en sección oscura (`bg-space`, halo, panel `sv-glass`) con textos
  claros y precio en blanco; galería solo si hay imágenes reales.
- Carrito en sección oscura con líneas en vidrio, steppers +/− accesibles,
  resumen con subtotal cian; misma lógica y revalidación server-side.
- Tarjetas Home (beneficios, bento) y CTAs del carrusel unificados a
  `sv-card`/`sv-cta`; sin `--sv-muted` nuevo (se reutiliza `--sv-fog`).
- Quitado `aria-label` duplicado del grupo de cantidad (un solo nombre
  accesible por control). Sin cambios de rutas, datos, backend ni DB.

### Comandos y resultados reales

- `typecheck -w apps/storefront` limpio; `test -w apps/storefront` 34/34;
  `format:check` conforme; `build -w apps/storefront` OK.
- Suite de API no ejecutada (usa DB de desarrollo con `deleteMany`).
- Solo `apps/storefront/*` modificado. Sin commit (a pedido).

## 2026-10-15 (sesión 16) — Carrusel hero con productos reales (solo frontend)

### Implementado

- `HeroCarousel.tsx` nuevo: hasta 6 productos reales con variante, rotación
  6 s con pausa en hover/foco/pestaña oculta, sin rotación con
  `prefers-reduced-motion`, controles + indicadores accesibles, sin
  duplicar con pocos, fallback elegante sin productos, limpieza de
  intervalos y guardas anti-desmontaje.
- `lib/product.ts` nuevo: `initials`, `firstAvailableVariant`,
  `discountPercent`, `selectCarouselProducts` (+ tests); `ProductCard` y
  detalle reutilizan `initials`.
- `HomePage` usa el carrusel en lugar del hero estático; CSS `.sv-float`
  (solo sin reduced-motion). Sin cambios de backend, rutas ni contratos.

### Comandos y resultados reales

- `typecheck -w apps/storefront` limpio; `test -w apps/storefront` 34/34;
  `format:check` conforme; `build -w apps/storefront` OK.
- Suite de API no ejecutada (usa DB de desarrollo con `deleteMany`).
- Servidor Vite en `http://localhost:5173` responde HTTP 200. Sin commits.

## 2026-10-15 (sesión 15) — Ajuste visual fino StoreVT (solo frontend)

### Implementado

- Tokens nuevos en `index.css` (`--sv-radius-card`, `--sv-shadow-card*`,
  `--sv-cta-*`, `--sv-border-card/ghost`, clases `.sv-hero`, `.sv-bleed`,
  `.sv-card`, `.sv-cta`, `.sv-placeholder`); sin `!important` nuevos, sin
  valores duplicados (se reutiliza `--sv-fog`).
- Header/footer con borde fantasma `rgba(255,255,255,0.05)`; hero con banda
  negra continua (`.sv-bleed`), gradiente `135deg`, radio 24, sombra profunda
  y padding móvil reducido.
- Botones primarios con gradiente cian `#00D2FF→#00FFFF`, texto negro
  (contraste ~11:1), glow controlado, `min-h-[44px]`, disabled gris.
- Tarjetas `sv-card` (20px, borde 0.05, elevación solo con `hover:hover`) y
  placeholders platino con iniciales discretas; título catálogo editorial
  (`-0.03em`, 3xl→5xl, `#86868B` secundario).
- Tipografía de sistema (sin dependencias nuevas).

### Comandos y resultados reales

- `typecheck -w apps/storefront` limpio; `test -w apps/storefront` 21/21;
  `format:check` conforme; `build -w apps/storefront` OK.
- Suite de API no ejecutada (usa DB de desarrollo con `deleteMany`).
- Diff revisado: solo `apps/storefront/*`; backend/DB intactos. Sin commit.

## 2026-10-15 (sesión 14) — Rediseño visual StoreVT (solo frontend)

### Implementado

- Identidad StoreVT en `apps/storefront`: tokens CSS centralizados
  (`--sv-*`: negro `#000000`, `#0B0C10`, blanco, `#F5F5F7`, cian `#00D2FF`,
  radios 14/24/28/píldora, glass con fallback, `prefers-reduced-motion`).
- Layout con header/footer negros, logo tipográfico, nav real (Inicio,
  Catálogo, Carrito + contador) y título dinámico con nombre de la tienda.
- Home: hero oscuro editorial + panel de vidrio con producto real,
  beneficios solo verificables, destacados, Bento con categorías reales,
  sección innovación abstracta (sin claims de funciones).
- Tarjetas premium con descuento data-driven, detalle y carrito
  reestilados sin cambiar lógica, rutas ni contratos.
- Tipografía de sistema refinada (sin dependencias nuevas); Inter queda
  pendiente de aprobación como dependencia.

### Comandos y resultados reales

- `typecheck` (monorepo) limpio; `test -w apps/storefront` 21/21;
  `test -w apps/admin` 24/24; `shared` 3/3; `validation` 32/32;
  `format:check` conforme; `build` OK (incl. Vite storefront).
- Suite de API **no ejecutada a propósito**: usa la base de desarrollo con
  `deleteMany` y borraría el catálogo (50 productos). Último verde
  registrado: 79/79.
- Servidor Vite verificado en `http://localhost:5173` (HTTP 200).
- Sin cambios de backend, migraciones, DB ni secretos. Sin commit (a pedido).

## 2026-10-15 (sesión 13) — Carga de catálogo de prueba (verificado)

### Implementado

- `scripts/seed-catalog.ts` (tsx): carga 10 categorías + 50 productos (58
  variantes) vía API real con sesión OWNER (login + CSRF + `/tenants/mine`).
  Idempotente (omite slugs/SKUs existentes, reporta conflictos), dry-run por
  defecto, `--apply` para escribir. Sin imágenes (sin fuente, documentado).
- Todos PUBLISHED al crear (flujo admitido: `status` es campo del alta).
  Stock inicial generó movimientos INBOUND (Fase 3c) automáticamente.

### Comandos y resultados reales

- Dry-run limpio (10 cat + 50 prod planeados, 0 conflictos).
- `--apply`: 10 categorías + 50 productos creados; 2ª corrida: 0 creados,
  50 omitidos (idempotencia probada).
- Verificación (solo lectura): 10 categorías, 50 productos, 50 slugs
  únicos, 58 SKUs únicos, todo PUBLISHED, todo con categoría, precios y
  stock válidos, 50 movimientos. Catálogo público `total=50`.
- `tsc --strict` y Prettier del script en verde. Sin migraciones, sin
  borrados, sin tests (vacían tablas), sin tocar el OWNER.

## 2026-10-15 (sesión 11) — Recuperación de acceso OWNER (herramienta lista)

### Diagnóstico (solo lectura)

- DB con 1 usuario residual de tests, sin membresías/tenants/tiendas/productos.
  No hay propietario: el seed nunca se aplicó (o los tests vaciaron todo).
- `.env` sin `OWNER_*` ni `SEED_OWNER_*` (verificado existencia, no valores).
- Confirmado: no existía función de actualización de contraseñas; auth por
  cookie de sesión, rate-limit en login; panel requiere OWNER o ADMIN
  (`canManage`, `requireRole`), por lo que OWNER es suficiente y correcto
  (PLATFORM_ADMIN es solo para el futuro panel global).

### Implementado (sin escribir en la base todavía)

- `apps/api/src/modules/identity/repository.ts`: `updatePasswordHash`
  (acota la actualización solo al hash).
- `scripts/ensure-owner.ts` (tsx, como el seed): lee correo/clave SOLO de
  env local, valida con Zod, modo diagnóstico por defecto, `--apply` para
  crear o actualizar solo el hash + upserts de tenant/membresía OWNER/tienda
  - auditoría. Sin borrados.
- Verificado: `tsc --strict`, Prettier y `typecheck` de la API en verde;
  dry-run rechaza correctamente sin variables (cero contacto con la DB).

### Pendiente

Usuario: definir `OWNER_EMAIL` y `OWNER_PASSWORD` en su `.env` y avisar para
ejecutar con `--apply`, luego login en `:5174/ingresar`.

## 2026-10-15 (sesión 12) — Acceso OWNER habilitado (verificado)

- Usuario configuró credenciales locales; diagnóstico mostró que no existía
  nada (ni usuario, ni tenant, ni tienda, ni membresía).
- Ejecutado `scripts/ensure-owner.ts --apply`: usuario creado, tenant
  `negocio` + membresía OWNER + tienda `tienda` verificados; re-diagnóstico
  confirma los cuatro EXISTE. Sin borrados ni cambios a auth/permisos.
- Sin secretos en código, logs ni Git (solo estados).

## 2026-10-15 (sesión 10) — Fase 4a catálogo público y carrito (verificado)

### Implementado

- API: módulo `storefront` con `GET /public/stores/:slug`,
  `/categories`, `/products` (solo publicados, filtros/orden/paginación),
  `/products/:slug` (borrador → 404), `POST /cart/validate` (subtotal
  server-side, razones por ítem, sin persistir). DTO mínimo + `available`.
- `apps/storefront` (mismo stack del panel, sin RHF): inicio (marca desde
  la API, categorías, novedades), catálogo, ficha (variante, precio,
  comparativo, atributos, disponibilidad), carrito (`localStorage` con
  ids+cantidades, revalidación, subtotal estimado, inválidos).
- Decisión D29 (slug→tenant en servidor, carrito local temporal, server
  cart en Fase 5). Limpieza de ítems 3d/3e duplicados en ROADMAP.

### Comandos y resultados reales

- `typecheck` limpio; `test` 158/158 (api 79, admin 24, storefront 20,
  shared 3, validation 32); `format:check` conforme; `build` OK.
- 10 tests API (tienda 404, solo publicados/activos, filtros, detalle,
  aislamiento cruzado, subtotales, razones, límites) + 20 frontend
  (cliente sin credenciales, catálogo, detalle, carrito, persistencia).
- Tienda servida en `http://localhost:5173` (HTTP 200 verificado).
- Hallazgos: `include` amplio rompe el narrowing (usar `satisfies`);
  DTO con mapeo explícito (sin `tenantId`, importes con 2 decimales).

### Próxima tarea

4b theming o Fase 5 checkout. 2d email pendiente (no bloquea).

## 2026-10-15 (sesión 9) — Fase 3e panel admin (verificado)

### Implementado

- `apps/admin` (React 19 + Vite 7 + TS + Router + Tailwind + RHF + Zod):
  login, resumen, productos (filtros/orden/paginación, crear/editar con
  variantes/categorías/imágenes, publicar/despublicar), categorías,
  inventario (movimientos, alertas, entradas/salidas/ajustes con manejo de
  `STOCK_CONFLICT`), importación (upload, preview, errores, confirmación).
- Cliente API con cookies + CSRF, sin tokens en storage; tenant en memoria
  desde `/tenants/mine`; acciones ocultas por rol (backend autoriza).
- Decisión D28 (stack compatible con npm 10, sin UI kit, proxy dev).

### Comandos y resultados reales

- `typecheck` limpio; `test` 126/126 (api 69, admin 24, shared 3,
  validation 30); `format:check` conforme; `build` OK (incl. Vite).
- Panel servido en `http://localhost:5174` (HTTP 200 verificado).
- 24 tests frontend: cliente (CSRF, errores, red), formato, UI,
  listados (carga/error/vacío/permisos), inventario, importación.
- Hallazgos: `vitest@5` rompe arborist de npm 10 → Vitest 3; `undici@8`
  no arranca en Node 20 → `jsdom@26` hoisteado a raíz; RTL sin `globals`
  requiere `cleanup` manual; default-import de user-event falla en tipos
  (se usa import nombrado).

### Próxima tarea

Fase 4 storefront (catálogo público + carrito). 2d email pendiente.

## 2026-10-14 (sesión 8) — Fase 3d importación CSV (verificado)

### Implementado

- Schema: `ProductImport` (+`ImportStatus`); migración `catalog_imports`.
- Endpoints `/imports/preview|list|detail|confirm` (OWNER/ADMIN + CSRF).
- Preview sin persistir (errores por fila/columna); confirmación en una
  transacción con reclamo optimista; sin sobrescritura (omitidos informados);
  stock vía movimientos `INBOUND`; reutilización de `insertProductGraph`.
- Dep `csv-parse`; límites `IMPORT_*` en env; formato en `docs/IMPORT_CSV.md`;
  decisión D27; SECURITY actualizado.

### Comandos y resultados reales

- `typecheck` limpio; `test` 102/102 (api 69, shared 3, validation 30);
  `format:check` conforme; `build` OK; `migrate status` al día.
- 15 tests integración + 3 validación: válido, vacío/malformado/extensión,
  cabeceras, filas/columnas, precios, fórmulas, SKU dup/existente, slugs
  omitidos, categorías ajenas, STAFF 403, cross-tenant 404, tamaño/filas,
  confirm OK con movimientos, 422 parcial sin crear, repetida/concurrente
  409, rollback total ante conflicto, expirada 410, listado propio.
- Hallazgos: `findCategoriesInTenant` busca por id (nuevo
  `findCategoriesBySlugs`); replay 200 era expectation del test.

### Próxima tarea

3e: panel admin de catálogo (consume estas APIs) o Fase 4 storefront.
2d email pendiente (no bloquea).

## 2026-10-14 (sesión 7) — Fase 3c inventario (verificado)

### Implementado

- Schema: `InventoryMovement` (+`MovementType`, clave única por tenant),
  `lowStockThreshold` en variante; migración `inventory_movements` aplicada.
- Endpoints `/inventory/{inbound,outbound,adjust,movements,alerts}` con
  roles OWNER/ADMIN + CSRF; `tenantId`/responsable solo de servidor.
- Concurrencia (D26): UPDATE relativo atómico, ajuste optimista (409),
  idempotencia (200 + `replayed`, rollback del perdedor), sin negativos.
- Fin del stock directo por PATCH (cambio de contrato 3b, documentado);
  movimiento inicial en altas con stock; `safeAudit` compartido.
- Decisión D26; ARCHITECTURE/SECURITY actualizados.

### Comandos y resultados reales

- `typecheck` limpio; `test` 84/84 (api 54, shared 3, validation 27);
  `format:check` conforme; `build` OK; `migrate status` al día.
- 12 tests integración: entradas/salidas/ajustes, motivo obligatorio,
  cantidades inválidas, negativo sin movimientos (rollback), coherencia
  saldo = Σ, STAFF 403, cross-tenant 404, idempotencia, 10 paralelas exactas,
  ajustes concurrentes 1×200 + 1×409, filtros/paginación, alertas.
- Hallazgos: 429 de auth en tests → limpieza por dominio (`cleanCatalogTables`,
  sin debilitar rate-limit); P2002 trae constraint (reuso); replay 200.

### Próxima tarea

3d: importación CSV. 2d email pendiente (no bloquea).

## 2026-10-14 (sesión 6) — Fase 3b productos (verificado)

### Implementado

- Schema: `Product` (+`minPrice`, `ProductStatus`), `ProductVariant`
  (SKU único por tenant, precio/comparación, stock, atributos),
  `ProductImage`, `ProductCategory`; migraciones `catalog_products` y
  `catalog_products_min_price` aplicadas.
- Módulo `catalog`: CRUD productos (transaccional), variantes (borrado
  bloqueado con stock), imágenes (multer + `StorageProvider` local,
  MIME/tamaño validados, `DELETE` borra archivo), listado con
  búsqueda/filtros/estado/categoría/orden/paginación server-side.
- Decisiones D24 (precio fuente única) y D25 (imágenes locales).
- Refactor: `safeAudit` compartido en `lib/audit.ts` (3 módulos).

### Comandos y resultados reales

- `typecheck` limpio; `test` 67/67 (api 42, shared 3, validation 22);
  `format:check` conforme; `build` OK.
- Hallazgos: P2002 del adapter pg trae el constraint (no `target`) → mapeo
  409 por nombre de índice; Prisma no ordena por agregados → `minPrice`.

### Próxima tarea

3c: stock (movimientos, ajustes con motivo, alertas). 2d email pendiente.

## 2026-10-14 (sesión 5) — Fase 3a categorías (verificado)

### Implementado

- Schema: `Category` (tenant, slug único por tenant, `parentId` con
  `Restrict`, posición, activo); migración `catalog_categories` aplicada.
- Módulo `catalog`: CRUD con `requireTenant`/`requireRole` (OWNER/ADMIN
  mutan, STAFF lee), CSRF en mutaciones, anti-ciclos (caminata de ancestros),
  borrado bloqueado con hijas (409 + red P2003), P2002 → 409, auditoría.
- Tests: 8 integración (CRUD, subcategorías, validación, slugs por tenant,
  mover a raíz, hijas, ciclos, STAFF/aislamiento) + 4 validación.
- Decisión D23 (categorías a nivel tenant). Sin datos de ejemplo en seed.

### Comandos y resultados reales

- `migrate dev --name catalog_categories` aplicada; `migrate status` al día.
- `typecheck` limpio; `test` 53/53 (api 33, shared 3, validation 17);
  `format:check` conforme; `build` OK.

### Próxima tarea

3b: productos (marca, SKU, variantes, imágenes locales, precios, link a
categorías). 2d email sigue pendiente (no bloquea).

## 2026-10-14 (sesión 4) — Fase 2b + 2c verificadas

### Estado

Fase 2 `en curso` (2a/2b/2c verificados; resta 2d email). Commits `b557038`
(2b) y `2c22a35` (2c); historial reordenado en local sin remoto para que 2c
contenga su suite (mismo contenido verificado, sin cambios de código).

### 2b — Tenant, roles, stores, seed

- Schema: `Store` + `StoreStatus`, migración `20261014230106_tenant_stores`.
- `requireTenant` (`:tenantId` + membresía; ajeno → 404; suspendido → 403),
  `requireRole`; endpoints tenants/stores/memberships con CSRF en mutaciones.
- Creación atómica tenant+OWNER (transacción); P2002 → 409.
- Seed idempotente `npx prisma db seed` (tenant+tienda+OWNER; verificado ×2).
- Tests: 6 CRUD + 5 validación; suite api 25 + shared 3 + validation 13 = 41.

### 2c — Aislamiento A-vs-B (6 tests, todos en verde)

Lectura cruzada → 404, escritura cruzada → 404 (A intacto), inexistente →
404, sin sesión → 401, sin CSRF → 403, suspendido → 403.

### Comandos y resultados reales

- `migrate dev --name tenant_stores` aplicada; `migrate status` al día.
- `typecheck` limpio; `test` 41/41; `format:check` conforme; `build` OK.
- Hallazgo: archivos de test en paralelo se pisaban la limpieza → Vitest en
  un solo worker (`singleFork`, documentado en config).

### Próxima tarea

Fase 3: catálogo (categorías, productos, variantes, imágenes, stock).
Resta decidir proveedor de email (2d, no bloquea).

## 2026-10-14 (sesión 3) — Auditoría + pivote a negocio propio (plan)

### Verificación del estado real (ejecutada)

- Rama `master`, 3 commits, árbol limpio; DB `running healthy`.
- `prisma migrate status` → al día (2 migraciones, sin alterar).
- `npm run typecheck` → sin errores. `npm run test` → 24/24
  (api 13, shared 3, validation 8).
- Confirmado: 2a verificado (identity: 7 archivos, auth/CSRF/auditoría);
  **2b y 2c sin empezar** (solo enum `Role` + modelo `Membership`; sin
  `Store`, sin middlewares, sin suite de aislamiento); 2d pendiente.
- Limpieza: eliminada sección duplicada y obsoleta de Fase 2 en BACKLOG.

### Plan actualizado (pivote D18–D22, sin código nuevo esta sesión)

- Se conserva: stack, monorepo, auth/sesiones/CSRF/auditoría, migraciones,
  tenant isolation como base, decisiones D01–D17.
- Se ajusta: ROADMAP (tienda propia primero, Fase 8 reducida, servicios y
  SaaS en post-lanzamiento), BACKLOG, ARCHITECTURE (§1, §3, §5, §6),
  README, DECISIONS D18–D22 (cuenta MP propia, compra sin registro,
  `NotificationPort`, seed + aislamiento igual verificado).
- No se revierte ningún commit ni se toca ninguna migración.

### Próxima tarea concreta

2b: `requireTenant`/`requireRole` + CRUD Tenant/Store + membresías + seed
del negocio (bloquea Fase 3). Riesgos: guest checkout (D20) y MP sandbox
llegan después; 7 avisos de `npm audit` siguen pendientes.

## 2026-10-14 (sesión 2) — Fase 2a auth base (verificado)

### Fase actual

Fase 2 `en curso` (2a verificado; siguen 2b tenant/roles, 2c aislamiento,
2d recuperación/email).

### Alcance ampliado (sin tocar Fases 0/1)

- `ARCHITECTURE.md` §9: entidades comerciales (Cart, CheckoutSession, Order,
  Payment, Shipment, recupero, promociones), máquinas de estado y reglas de
  consistencia, política de abandono.
- `ROADMAP.md`: Fase 2 por incrementos; Fases 4–7 con checkout por etapas,
  ciclo de vida, abandonados y panel comercial.
- `BACKLOG.md`: B2–B7 detallados; Fase 1 marcada verificada.
- `DECISIONS.md`: D13 (scrypt) a D17 (tests con DB).
- Nuevo `docs/SECURITY.md` (base de Fase 2).

### Archivos creados/modificados (código)

- `prisma/schema.prisma`: `Session`, `AuditLog` (+relaciones); migración
  `20261014224139_auth_sessions_audit` aplicada (`sessions`, `audit_log`).
- `apps/api/src/modules/identity/`: `password.ts` (scrypt),
  `tokens.ts`, `repository.ts`, `service.ts`, `controller.ts`, `routes.ts`,
  `auth.ts` (`requireAuth`, `requireCsrf`, tipado `req.auth`).
- `apps/api/src/{app.ts (cookie-parser + router), lib/prisma.ts
(requireDb), config/env.ts (SESSION_TTL_DAYS)}`.
- `apps/api/tests/{auth.test.ts (10 tests), helpers.ts}`.
- `apps/api/vitest.config.ts`: carga `.env` raíz (ver hallazgo).
- `packages/validation`: `registerSchema`/`loginSchema` + 4 tests.
- `packages/shared`: `CurrentUser`.
- Deps api: `cookie-parser`, `@types/cookie-parser`.
- `.env.example`: `SESSION_TTL_DAYS`; CI con servicio Postgres +
  `migrate deploy`.

### Comandos y resultados reales

- `npx prisma migrate dev --name auth_sessions_audit`: aplicada;
  `migrate status` → al día.
- `npm run typecheck`: sin errores (3 workspaces).
- `npm run test`: 24/24 en verde (api 13, shared 3, validation 8).
- `npm run format:check`: conforme. `npm run build`: OK.

### Hallazgos corregidos

- @types/node no acepta 4 args en scrypt promisificado → wrapper con
  promesa manual y parámetros explícitos.
- `import.meta.dirname` no resolvió bien en `tests/setup.ts` bajo Vitest;
  el `.env` se carga en `vitest.config.ts` (dirname probado por los alias).

### Pendientes / próxima tarea

- 2b: `requireTenant`/`requireRole` + CRUD Tenant/Store + membresías.
- 2c: suite de aislamiento A-vs-B. 2d: proveedor de email (tu decisión).
- `npm audit`: 7 avisos heredados siguen pendientes.

## 2026-10-14 — Fase 0 + Fase 1 (verificada)

### Fase actual

Fase 1 `verificada`. Próxima: Fase 2 (identidad y aislamiento multi-tenant).

### Archivos creados

- Docs: `docs/PROJECT_AUDIT.md`, `ARCHITECTURE.md`, `ROADMAP.md`,
  `DECISIONS.md` (D01–D12), `BACKLOG.md`, `AGENTS.md`, `README.md`.
- Raíz: `package.json`, `tsconfig.base.json`, `prisma.config.ts`,
  `docker-compose.yml`, `.env.example`, `.gitignore`, `.prettierrc`,
  `.github/workflows/ci.yml`.
- Prisma: `prisma/schema.prisma` (Tenant, User, Membership, Role,
  TenantStatus), `prisma/migrations/20261014220843_init_foundation/`,
  `migration_lock.toml`.
- API: `apps/api/src/{index,app.ts,config/env.ts,lib/{logger,errors,prisma}.ts,
routes/health.ts}`, `tests/health.test.ts`, `vitest.config.ts`,
  `tsconfig{,.check}.json`.
- Paquetes: `packages/shared` (tipos, `paginate`, tests),
  `packages/validation` (Zod: paginación, health; tests).
- Placeholders: `apps/{storefront,admin,platform-admin}/README.md`.
- `scripts/db-smoke.mjs` (chequeo de tablas vía Prisma).
- `.env` local creado desde el ejemplo (no versionado).

### Funcionalidades terminadas

- Health `GET /api/v1/health` → `{status, version, uptimeSeconds, db}`.
- 404 JSON + middleware de errores sin detalles internos.
- Migración inicial aplicada (tablas `tenants`, `users`, `memberships`).

### Comandos ejecutados y resultados reales

- `npm install`: OK, 317 paquetes (aviso EBADENGINE de
  `@prisma/streams-local`, solo warning; CLI operativo).
- `docker compose up -d db`: Postgres 16 `healthy`.
- `npx prisma generate`: cliente v7.10.0 generado.
- `npx prisma migrate dev --name init_foundation`: aplicada;
  `migrate status` → "Database schema is up to date".
- `npm run typecheck`: sin errores (3 workspaces).
- `npm run test`: 10/10 en verde (api 3, shared 3, validation 4).
- `npx prettier --check .`: conforme.
- `npm run build`: OK (paquetes + api).
- Servidor compilado en vivo: respondió
  `{"status":"ok","version":"0.1.0","uptimeSeconds":2,"db":"up"}`.
- `node scripts/db-smoke.mjs`: tablas
  `_prisma_migrations, memberships, tenants, users`.

### Hallazgo corregido

Prisma 7 exige driver adapter (`PrismaClientInitializationError` sin él).
Instalados `@prisma/adapter-pg` + `pg` y cableado en `lib/prisma.ts` (D12).

### Pendientes / deuda

- `npm audit`: 7 vulnerabilidades heredadas (1 moderada, 4 altas, 2 críticas)
  en dependencias transitivas; evaluar en Fase 2 sin `audit fix --force`.
- ESLint semántico y OpenAPI: Fase 2 (D10, B1.7/B1.8).
- Proveedor de email, RLS, cobro SaaS, dominios: ver BACKLOG "Deuda".
- `.env` contiene solo valores locales de desarrollo.

### Próxima tarea concreta

Fase 2: hash de contraseñas + registro/login/logout con sesiones en cookie
segura y CSRF, `requireTenant`, y suite de aislamiento A-vs-B en rojo/verde.
