# Bitácora de progreso

## 2026-12-28 - A1 + B7.4: coherencia pedido–envío, Georef y cotización manual Zona 4 (implementación local)

- **Alcance**: rama `claude-audit/b7-review`, cambios sin commit ni push;
  **sin ejecutar migraciones, SQL, seeds ni acceso a bases DEV/TEST/PROD
  compartidas**; archivo raíz `{` intacto y excluido de toda operación.
- **A1 implementado localmente**: matriz central en `shipment-policy.ts` para
  transiciones y sincronización pedido–envío; actualización atómica bajo
  transacción/bloqueo del pedido al despachar, entregar, avanzar manualmente o
  cancelar; pedido `DELIVERED` bloquea nuevas operaciones/ediciones de envío
  conservando seguimiento; webhooks duplicados devuelven `{duplicate:true}` sin
  mutar; cancelación/vencimiento no liberan reservas de envíos despachados;
  retiro sin transportista/eventos de proveedor; efectivo pendiente conserva la
  política existente (no se aprueba al crear envío) y cobro permitido en
  `DELIVERED`.
- **B7.4 implementado localmente**: catálogo Georef estático reutilizado para
  resolver provincia/municipio/localidad por IDs y dirección canónica; CABA sin
  municipio; textos libres estrictos solo en flujo legacy; tarifas fijas Z1 ARS
  10.000, Z2 ARS 15.000, Z3 CABA ARS 10.000, Z4 sin tarifa automática; retiro
  gratuito y sin envío gratis (D39). Flujo Z4 completo: solicitud del cliente,
  registro administrativo de precio ARS/vencimiento con enlace único, token de
  256 bits persistido solo como hash SHA-256 en fragmento `#quote=`, aceptación
  explícita con precio bloqueado, snapshot inmutable y consumo atómico
  `ACCEPTED→CONSUMED` al crear el pedido; sin pedido/reserva/stock antes de la
  compra normal. Panel admin con selector progresivo Georef, modo legacy y
  sección de cotizaciones (búsqueda, detalle, precio, vencimiento, enlace una
  sola vez/copia/rotación, invalidación y auditoría).
- **Schema/migración**: `ManualShippingQuote` agregado a `prisma/schema.prisma`
  y migración `prisma/migrations/20261227120000_manual_shipping_quotes/migration.sql`
  **autorada, NO ejecutada**; `prisma generate` se ejecutó localmente. Requiere
  revisión SQL, backup verificado, autorización y aplicación en el entorno
  autorizado antes de desplegar.
- **Pruebas ejecutadas (sin DB)**: API pura `25 archivos/327 tests` (incluye
  `manual-quote-unit` 8, `admin-orders-unit` 49, `georef-shipping` 15,
  `shipping-coverage-unit` 6, `order-shipment-policy` 5); validation
  `2 archivos/80 tests`; admin `ShippingPage.test.tsx` 13/13; storefront
  `CheckoutPage.test.tsx` 28/28. `npm run typecheck` OK en api/admin/storefront/
  shared/validation; Prettier aplicado a TS/TSX tocados.
- **Pruebas autoradas NO ejecutadas**: `apps/api/tests/manual-shipping-quotes.test.ts`
  (flujo Z4 completo, persistencia, hash de token, auditoría, aislamiento,
  rotación/invalidación/expiración, cambio de dirección y solicitudes
  concurrentes) y `georef-checkout.test.ts`/`georef-shipping.test.ts` de
  integración PostgreSQL según corresponda; requieren TEST aislada autorizada.
  No se ejecutaron tests DB, build, E2E ni carga comercial real.
- **Documentación**: actualizados `docs/B7_4_COMMERCIAL_SHIPPING.md`,
  `docs/SHIPPING.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY.md`,
  `docs/DECISIONS.md` (D67), `docs/ROADMAP.md`, `docs/BACKLOG.md` y esta
  bitácora. A1 y B7.4 siguen abiertos hasta aplicar migración y validar
  integración/E2E.

## 2026-12-25 - B7.4: mapeo geográfico oficial Georef/INDEC incorporado (documental)

- **Alcance**: actualización exclusiva de documentación y plantillas B7.4;
  **sin código, Prisma, migraciones, bases de datos, `.env` ni archivo raíz
  `{`**. B7.4 sigue abierto; nada fue cargado en `/envios` ni en base de datos.
- **Fuentes (consulta 2026-12-25)**: Georef API v2.0 (889 localidades de Buenos
  Aires, 49 de CABA, 135 municipios y 135 gobiernos locales bonaerenses) y
  delimitación GBA de INDEC EPH (`aglomerados_eph_json.zip` →
  `aglomerados_eph/aglomerados_eph.json`, feature `id = 66`, 31 departamentos
  de Buenos Aires); CABA es la feature separada `id = 63`. URLs, método y
  limitaciones en `docs/B7_4_COMMERCIAL_SHIPPING.md`.
- **Entregable nuevo**: `docs/templates/B7_4_MAPEO_GEOGRAFICO.csv` (939 líneas
  incluyendo encabezado, 18 columnas, 938 registros: 889 de Buenos Aires y 49
  de CABA) con fuente, URL y fecha de consulta, IDs oficiales de
  provincia/municipio/gobierno local/departamento/localidad, nombres,
  `city_key_normalizado`, categoría, zona comercial, estado de mapeo y
  observaciones. Todos los registros quedaron clasificados; no se agregaron CPA,
  prefijos postales, alias, localidades ni límites inventados.
- **Conteos**: Zona 1 = 4 partidos, 35 localidades, 31 `city_key` únicos (Lanús
  7/7, Avellaneda 10/9, Lomas de Zamora 8/7, Quilmes 10/9); Zona 2 = 27
  partidos INDEC EPH, 234 localidades, 211 claves; Zona 3 = CABA, 49 registros
  de referencia (sin municipios); Zona 4 = 104 partidos, 620 localidades, 596
  claves. En Buenos Aires se cubren los 135 municipios (4 + 27 + 104).
- **Ambigüedades detectadas**: colisiones entre zonas de Buenos Aires
  `SAN FRANCISCO SOLANO` (Quilmes/Zona 1 y Almirante Brown/Zona 2) y
  `LOMA VERDE` (Escobar/Zona 2 y General Paz/Zona 4); `SAAVEDRA` se repite en
  CABA y Zona 4 pero lo separa el código de provincia (`C` vs `B`). Duplicados
  dentro de una misma zona marcados en el CSV: Zona 1, 4 claves; Zona 2, 21
  claves (5 entre municipios); Zona 4, 24 claves (5 entre municipios); CABA, 0.
  Los 31 nombres de partidos GBA existen como localidad en su propio partido.
- **Compatibilidad con el modelo**: el checkout pide “Ciudad”, “Provincia” y
  “Código postal” como texto libre y `normalizeCityKey` compara igualdad
  exacta; `matchZone` elige una única zona por provincia/ciudad/prefijo, sin
  exclusiones ni campo partido, y la unicidad impide dos zonas sólo-ciudad con
  la misma clave. CABA es representable con una zona sólo-provincia `C`.
  Zona 1/Zona 2 no son cargables todavía: falta cobertura total del partido,
  resolver colisiones y no hay fuente postal relevada (un prefijo de 4 dígitos
  no puede ser cobertura única). Zona 4 sigue a cotizar, sin regla `FLAT` ni
  flujo manual implementado.
- **Plantillas y referencias actualizadas**: `B7_4_ZONAS.csv`,
  `B7_4_TARIFAS.csv` y `B7_4_CONFIGURACION.csv` remiten al mapeo oficial sin
  cambiar importes ni marcar cargas; se actualizaron
  `docs/B7_4_COMMERCIAL_SHIPPING.md`, `docs/SHIPPING.md`, `docs/ROADMAP.md` y
  `docs/BACKLOG.md`.
- **Validación**: parseo CSV con Node del mapeo (939 líneas, 18 columnas por
  fila, 938 IDs de localidad únicos, 0 filas sin zona), verificación de conteos
  y consistencia de IDs; plantillas con 8/15/26 columnas por fila;
  `git diff --check` sobre rutas explícitas. No se ejecutaron tests, build,
  typecheck ni pruebas/migraciones de base de datos (sin cambios de código).
- **Próximo paso**: no cargar Zona 1/Zona 2/Zona 4; Zona 3 (CABA) es la única
  con delimitación directa y sigue pendiente de autorización/carga. Definir y
  autorizar un selector controlado con IDs oficiales Georef o una fuente
  verificada de desambiguación/cobertura y el flujo de cotización manual del
  interior; luego cargar y probar en un entorno autorizado.

## 2026-12-25 - B7.4: confirmación geográfica de zonas incorporada (documental)

- **Alcance**: actualización exclusiva de documentación y plantillas B7.4;
  **sin código, Prisma, migraciones, bases de datos, `.env` ni archivo raíz
  `{`**. B7.4 sigue abierto y nada fue cargado en `/envios` ni en base de
  datos.
- **Zonas confirmadas incorporadas**:
  - Zona 1 ARS 10.000: partidos completos de Lanús, Avellaneda, Lomas de Zamora
    y Quilmes.
  - Zona 2 ARS 15.000: resto del Gran Buenos Aires excluyendo los partidos de
    Zona 1.
  - Zona 3 CABA ARS 10.000: Ciudad Autónoma de Buenos Aires, jurisdicción `C`
    separada de Buenos Aires.
  - Zona 4 interior de Buenos Aires: a cotizar, sin tarifa fija, gratuita ni
    automática y sin regla `FLAT`.
  - Retiro gratuito en Lanús; envío gratis promocional deshabilitado (D39).
  - Se mantiene origen en ubicación actual del comercio con actualización
    manual y sin geolocalización.
- **Inspección del modelo geográfico**: `ShippingZone` sólo admite provincia
  obligatoria, `city`/`cityKey` exacta opcional y `postalCodePrefix` de hasta 4
  dígitos; no hay campo partido ni listas de localidades/CP; `matchZone` elige
  una única zona por puntaje (provincia 0, ciudad 4, prefijo 4+largo, ciudad +
  prefijo 10+largo; desempate por prefijo más largo y antigüedad) y no hay
  prioridad explícita ni exclusiones negativas. Los partidos completos de Zona
  1 y Zona 2 requieren mapeo autorizado a ciudad/prefijo y zonas técnicas
  disjuntas; no debe usarse una zona sólo-provincia `B` para Zona 2 porque
  cubriría también el interior. No se inventaron localidades ni códigos
  postales. CABA puede representarse como zona sólo-provincia `C`.
- **Plantillas actualizadas**: `B7_4_CONFIGURACION.csv` (18 líneas),
  `B7_4_ZONAS.csv` (8 líneas, 15 columnas, con `grupo_comercial` y
  `partido_objetivo`) y `B7_4_TARIFAS.csv` (8 líneas, 26 columnas, con fila de
  interior `NO_CARGAR` sin importe); documentación
  `docs/B7_4_COMMERCIAL_SHIPPING.md` y referencias en `docs/SHIPPING.md`,
  `ROADMAP.md` y `BACKLOG.md`.
- **Pendientes**: mapeo geográfico autorizado de partidos completos y resto del
  GBA a ciudad/prefijo; destinos y flujo de cotización manual del interior (no
  implementado); dirección exacta de retiro/origen en base de datos;
  verificación operativa y carga en entorno autorizado.
- **Validación**: estructura de columnas CSV verificada con Node (todas las
  líneas de cada archivo con igual cantidad de columnas), revisión de
  consistencia y `git diff --check` sobre rutas explícitas. No se ejecutaron
  tests/build/typecheck de código ni pruebas de base de datos.

## 2026-12-25 - B7.4: decisiones comerciales confirmadas incorporadas a documentación y plantillas

- **Alcance**: actualización exclusiva de documentación y plantillas B7.4;
  **sin cambios de código, Prisma, migraciones, bases de datos, `.env` ni
  archivo raíz `{`**. B7.4 sigue abierto y nada fue cargado en `/envios` ni en
  base de datos.
- **Decisiones incorporadas**: origen en la ubicación actual del comercio con
  actualización manual (sin geolocalización); cobertura inicial de toda la
  provincia de Buenos Aires con CABA como zona diferenciada y otras provincias
  fuera; envío a domicilio y retiro gratuito en local de Lanús; Lanús y
  alrededores ARS 10.000; CABA ARS 10.000; resto del GBA ARS 15.000; interior de
  Buenos Aires a cotizar (no gratis ni tarifa fija); envío gratis promocional
  deshabilitado (D39).
- **Ambigüedades mantenidas como pendientes**: localidades de “Lanús y
  alrededores”, partidos de “resto del GBA”, destinos del interior aceptados
  para cotización manual, dirección exacta de retiro y origen (mantenida por el
  usuario en base de datos) y gestión operativa/técnica de la cotización manual.
  Se advierte que el modelo B7 no tiene aún estrategia/flujo de cotización
  manual y que no debe crearse una zona sólo-provincia `B` que asigne tarifa
  automática al interior.
- **Archivos actualizados**: `docs/B7_4_COMMERCIAL_SHIPPING.md`,
  `docs/templates/B7_4_CONFIGURACION.csv`, `B7_4_ZONAS.csv`,
  `B7_4_TARIFAS.csv`, más referencias en `docs/SHIPPING.md`, `ROADMAP.md` y
  `BACKLOG.md`.
- **Validación**: conteo estructural de columnas CSV con Node (18 líneas de 8
  columnas; 5 líneas de 13; 5 líneas de 24, incluyendo encabezados), revisión de
  consistencia y `git diff --check` sobre rutas explícitas modificadas. No se
  ejecutaron tests/build/typecheck de código ni pruebas de base de datos.
- **Próximo paso**: definir delimitaciones geográficas y flujo de cotización
  manual del interior; verificar dirección de retiro/origen; luego, en entorno
  autorizado con migraciones aplicadas, cargar por `/envios`, probar cobertura y
  pedido de prueba, y recién después evaluar cierre de B7.4.

## 2026-12-25 - B7.4: preparación documental de zonas y tarifas comerciales

- **Alcance**: revisión focalizada de guías, validación, cotización, reglas,
  transportistas, schema y formularios del panel. Documentación y plantillas
  únicas; **sin cambios de código, sin datos reales, sin pruebas de base de
  datos, sin migraciones, sin tocar `.env` ni archivo raíz `{`**. B7.4 sigue
  abierto.
- **Entregables**:
  - `docs/B7_4_COMMERCIAL_SHIPPING.md`: hechos técnicos confirmados (config
    global, D39 sin envío gratis, zonas por provincia/ciudad/prefijo sin
    exclusiones ni zona país, prioridad por puntaje, fallback legado por método,
    estrategias `FLAT`/`PER_WEIGHT`/`WEIGHT_RANGE`/`VOLUMETRIC`, transportistas
    pendientes y atributo de regla), propuesta comercial a completar, parámetros
    pendientes, limitaciones detectadas, carga desde `/envios`, pendientes de
    integración real y criterio de cierre.
  - `docs/templates/B7_4_CONFIGURACION.csv`, `B7_4_ZONAS.csv` y
    `B7_4_TARIFAS.csv`: plantillas vacías con estado
    `PENDIENTE`/`CONFIRMADO` y fuente de confirmación; no son datos reales ni
    importador CSV. Se documentó que `defaults.ts` sigue provisional/no
    confirmado para uso comercial.
- **Referencias actualizadas**: `docs/SHIPPING.md` (sección 12),
  `docs/ROADMAP.md` y `docs/BACKLOG.md` mantienen B7.4 `[ ]` con enlace a la
  preparación y sin afirmar tarifas reales.
- **Validación**: conteo estructural de columnas de los CSV con Node (filas
  consistentes), `git diff --check` sobre documentación rastreada modificada y
  revisión de estado de las rutas explícitas. No se ejecutaron tests/build de
  código porque no hubo cambios de código.
- **Próximo paso**: obtener del comercio política de cobertura, zona(s),
  tarifas, retiro y origen confirmados; volcarlos en las plantillas y, sólo con
  entorno autorizado/migrado, cargar por `/envios` y validar cobertura/pedido de
  prueba. Integraciones reales Andreani/Correo y E2E siguen pendientes.

## 2026-12-25 - B7: validación PostgreSQL aislada, alineación Prisma/SQL y cierre local

- **Alcance**: cierre local de B7 con la migración de pertenencia alineada entre
  `prisma/schema.prisma` y SQL, y validada en un PostgreSQL 16.15 aislado y
  descartable. No se modificaron DEV, TEST compartida, PROD ni TEST aislado
  anterior `5433`; no se ejecutó despliegue. El contenedor y volumen efímeros de
  validación fueron eliminados al terminar.
- **Alineación Prisma/SQL completada**: `Store`, `Order`, `ShippingZone`,
  `ShippingRateRule`, `StoreCarrierConfig` y `Shipment` representan las claves
  compuestas y relaciones de pertenencia; la migración local
  `20261225120000_b7_shipping_ownership_constraints` reemplaza las FKs simples
  por las compuestas con `ON DELETE CASCADE` y `ON UPDATE CASCADE`, manteniendo
  la unicidad de propiedad de pedidos y envíos.
- **Validación en PostgreSQL 16.15 aislado** (`127.0.0.1:5434/storevt_b7_validation`,
  base vacía): **25/25 migraciones aplicadas desde cero**, 32 tablas públicas y
  25 registros en `_prisma_migrations`. Se verificaron **7 FKs compuestas** y
  **4 índices únicos**; las 7 FKs simples reemplazadas y el índice
  `shipments_orderId_key` están ausentes. Las **7/7 pruebas SQL negativas**
  fueron rechazadas por el constraint esperado (0 filas parciales) y el caso
  positivo completo fue aceptado. El perfil de test `isolated-validation` quedó
  fijado a host/puerto/usuario/base e identidad verificada de clúster y
  contenedor, sin secretos en el repositorio.
- **Pruebas de integración ejecutadas**: **88/88** en el PostgreSQL aislado
  (`order`, `admin-orders` y `shipping-admin`: 3 archivos/58 tests; `checkout` y
  `tenant-isolation`: 2 archivos/30 tests). Guard de base de datos: **9/9**
  durante la validación; tras agregar cobertura de expectativas de esquema por
  perfil, el archivo quedó **10/10**. Se preservó `local-isolated` en 24
  migraciones y se dejó `ci-ephemeral`/`isolated-validation` en 25.
- **Verificación final**: `npx prisma validate --config prisma.config.ts`,
  `npm run typecheck --workspaces --if-present` y `git diff --check` en los
  archivos afectados, sin errores. No se repitió la suite de integración porque
  el único cambio posterior fue documental y de expectativas de test sin impacto
  en el esquema validado.
- **No ejecutado / pendiente**: la migración 25 no fue aplicada a DEV, TEST
  compartida, PROD ni a la TEST aislada 5433; validar datos históricos en el
  entorno destino antes de aplicarla, definir y ejecutar backup/migración/
  rollback, cargar zonas y tarifas comerciales reales (B7.4), integrar realmente
  Andreani y Correo Argentino, implementar etiquetas/webhooks/sincronización
  automática pendientes y ejecutar E2E de navegador. B7 sigue siendo local y no
  está desplegado ni listo para producción.

## 2026-12-25 - Remediación consolidada de auditoría B7

- **Alcance**: correcciones locales sobre código, tests, documentación y una
  migración SQL aditiva de integridad; sin ejecutar SQL/migraciones, sin tocar
  DEV, TEST compartida, PROD, `.env`, seeds, secretos ni el archivo raíz `{`.
- **Correcciones**:
  - Clave y cifrado de transportistas con Base64 canónico estricto, longitudes
    exactas de IV/tag/cifrado, rechazo de valores no textuales y errores
    controlados sin filtrar secretos.
  - Logística de carrito con falla cerrada: verifica existencia y pertenencia
    del carrito a la tienda, exige delegados y no confunde fallos con carrito
    vacío ni cotiza reglas sin cargarlas.
  - Reglas tarifarias: `WEIGHT_RANGE` exige rango de peso coherente en Zod y UI,
    el servicio conserva campos base omitidos, valida el estado fusionado y
    audita dentro de la transacción. Consultas de reglas, transportistas y
    zonas filtran por tenant; configuración de transportista ajena no se pisa.
  - Envíos administrativos acotados por tenant/tienda/pedido y validación de
    origen en la ingesta interna; sin ruta externa nueva.
  - `ProductFormPage` deja de convertir en `null` entradas logísticas inválidas.
  - Migración local `20261225120000_b7_shipping_ownership_constraints`: claves
    compuestas y FKs de pertenencia tenant/tienda/zona/pedido. En esta entrada
    quedó sin aplicar ni verificar; fue validada posteriormente solo en
    PostgreSQL aislado descartable (ver entrada 2026-12-25 posterior). No se
    aplicó a DEV, TEST compartida, PROD ni TEST aislado 5433; requiere backup y
    runbook para entornos persistentes.
- **Verificación local ejecutada**: validation 1 archivo/74 tests; admin 6
  archivos/30 tests focalizados; API unitaria sin DB 8 archivos/108 tests
  (config temporal sin globalSetup); typecheck OK en 5 workspaces; build OK en
  los 5 (solo avisos no bloqueantes de zod y tamaño de bundle). No se
  ejecutaron suites de integración contra PostgreSQL ni E2E.
- **Pendientes**: aplicar/verificar migraciones en entornos autorizados,
  integración real de Andreani/Correo Argentino, tarifas/zonas comerciales
  reales (B7.4), suíte completa API y E2E de navegador.

## 2026-12-25 - B7: allowlist de credenciales, doble envío y verificación focalizada

- **Alcance**: cierre de los pendientes verificables de B7 sobre el WIP local,
  sin tocar `.env`, seeds, DEV, TEST compartida, PROD ni el archivo raíz `{`.
  No se aplicaron migraciones nuevas: la migración B7 sigue aplicada solo en el
  TEST aislado 5433 (24/24 migraciones, 32 tablas).
- **Correcciones**:
  - Allowlist de credenciales de transportistas: `CarrierAdapter` expone
    `credentialKeys` (`andreani`: `username`, `password`, `contractNumber`;
    `correo_argentino`: `username`, `password`, `customerId`). Un payload con
    claves desconocidas responde `400 VALIDATION_ERROR` antes de comprobar
    `CARRIER_CREDENTIALS_KEY` o cifrar; actualizar sin credenciales conserva las
    existentes. Tests añadidos en `shipping-rules-unit` y `shipping-admin`.
  - `apps/storefront/src/pages/CheckoutPage.tsx`: guarda síncrona
    `confirmingRef` para impedir doble `createOrder` antes de que React aplique
    el estado deshabilitado; el test de doble clic pasó.
  - Se limpiaron dos manifiestos de fixtures huérfanos dejados por una corrida
    API concurrente interrumpida (47 filas eliminadas, 0 ausentes; `runId`
    histórico `af2fb0a6-9e14-4c78-8f22-9c4cac8fca4b`) únicamente en el TEST
    aislado 5433. Los IDs y manifiestos ya no existen para inspección, por lo
    que la procedencia de esas 47 filas es **NO VERIFICABLE**; no se repitió
    ninguna limpieza ni se tocó base alguna durante esta remediación.
- **Pruebas ejecutadas**:
  - API contra TEST aislado 5433, cada archivo en proceso separado y en serie:
    `shipping-rules-unit` 11/11, `shipping-config` 12/12, `shipping-settings`
    5/5, `shipping-admin` 20/20, `admin-orders` 21/21, `checkout` 24/24,
    `checkout-transition`, `checkout-view`, `order` 17/17, `shipping-changed`
    5/5, `shipping-distance` 23/23, `shipping-coverage-unit` 6/6,
    `admin-orders-unit` 38/38 y `tenant-isolation` 6/6.
  - `packages/validation`: 1 archivo/74 tests. `apps/storefront`: 11
    archivos/78 tests. `apps/admin`: 22 archivos/132 tests con
    `--no-file-parallelism`; la corrida paralela por defecto bajo carga tuvo
    timeouts de 5 s en `RateRulesSection`, `AbandonedPage` y
    `PaymentSettingsPage`, que pasaron aislados/secuenciales sin omitir pruebas.
  - `npm run typecheck`: OK en los cinco workspaces. `npm run build`: OK (solo
    avisos no bloqueantes de zod y tamaño de bundle admin). Prettier: OK en
    código y documentación tocados (excluidos `.env.example`, `.sql` y
    `prisma/schema.prisma`, sin parser).
- **Pendientes y límites**: integraciones reales de Andreani y Correo Argentino
  pendientes de documentación oficial, acuerdo y credenciales verificadas;
  etiquetas, webhooks y sincronización automática; dirección de origen efectiva
  y tarifas/zonas comerciales reales (B7.4); suite completa de API y E2E de
  navegador; aplicar la migración B7 en DEV/TEST compartida/PROD con runbook y
  verificar paridad; segunda lectura independiente de ChatGPT. Se actualizan
  PROGRESS/ROADMAP/BACKLOG/SHIPPING/DECISIONS y se preparan commits locales B7
  con rutas explícitas, sin push.

## 2026-12-24 - B7: logística, tarifas por reglas y transportistas pendientes

- **Alcance**: implementación y corrección integral de B7 (D66). Se revisaron
  atomicidad y concurrencia, aislamiento por tenant/tienda, permisos
  OWNER/ADMIN, validación Zod, persistencia de reglas y credenciales, cálculo y
  vigencia de cotizaciones, transportistas pendientes y UI administrativa. No
  se tocaron `.env`, migraciones, esquema, bases de datos ni el archivo raíz
  `{`; se preservaron los cambios locales ajenos.
- **Funcionalidad implementada**:
  - Configuración logística por tienda: origen, retiro, envío, divisor
    volumétrico (`1000..20000`), TTL de cotización (`1..240`), recargo por
    manipulación especial y normalización de envío gratis deshabilitado (D39).
  - Zonas y métodos administrables, cobertura de solo lectura y cotización
    server-side con motor tarifario puro en centavos: `FLAT`, `PER_WEIGHT`,
    `WEIGHT_RANGE` y `VOLUMETRIC`, mínimos, recargos y datos logísticos
    faltantes. Desempate de reglas por prioridad descendente, antigüedad
    ascendente y `id` como último criterio estable (D66/`SHIPPING.md`).
  - Reglas tarifarias con creación, edición parcial y desactivación atómicas:
    transacción con bloqueo de tienda (`FOR UPDATE`) y de regla, validación de
    zona dentro de la transacción, fusión de tres estados (`undefined` conserva,
    `null` limpia, valor informa), revalidación del resultado contra
    `shippingRateRuleInputSchema` y auditoría en la misma transacción.
  - Transportistas Andreani y Correo Argentino como adaptadores pendientes
    etiquetados, sin llamadas de red ni tarifas simuladas. Credenciales
    cifradas con AES-256-GCM mediante `CARRIER_CREDENTIALS_KEY` y nunca
    devueltas por la API.
  - Panel administrativo con `RateRulesSection`, `CarriersSection` y
    `ShippingPage`: validación estricta antes de guardar, sincronización de
    formularios y errores de API visibles. Seguimiento manual de envíos con
    transiciones controladas y eventos auditables.
- **Pruebas ejecutadas**:
  - `packages/validation`: 74/74.
  - `apps/admin` focalizado: 19/19 (`RateRulesSection` 6, `CarriersSection` 3,
    `ShippingPage` 10).
  - API contra PostgreSQL TEST aislado (`127.0.0.1:5433`): 7 archivos, 110/110
    (`shipping-admin` 20/20 —incluye PUT parciales concurrentes con `Promise.all`
    y aserciones sobre el estado persistido—, `shipping-rules-unit` 11/11,
    `shipping-config` 12/12, `shipping-settings` 5/5, más `admin-orders`,
    `checkout` y `order`).
  - `npm run typecheck`: OK en los cinco workspaces. `npx prettier --check`:
    OK sobre los archivos tocados.
  - La primera corrida API completa tuvo un timeout aislado no reproducido y un
    error de cleanup `40001`; la corrida limpia posterior terminó 110/110. La
    interleaving exacta del test de concurrencia no está instrumentada.
- **Pendientes y límites**: integraciones reales de Andreani y Correo Argentino
  pendientes de documentación oficial y credenciales verificadas; no se validó
  allowlist de claves de credenciales porque `CarrierAdapter` no expone
  `credentialKeys`. Suite completa del repositorio y E2E de navegador no
  ejecutados. B7.4 (tarifas y zonas comerciales reales, E2E) sigue pendiente. No
  se ejecutaron migraciones, seeds ni operaciones sobre datos preexistentes y no
  se verificó paridad entre entornos.

## 2026-12-21 - D65: validación de D53+D54 sobre snapshot 22/27 y actualización documental

- **Alcance**: cierre de las observaciones de D64 sin auditoría general ni push.
  El archivo raíz `{` no se abrió, leyó, buscó ni modificó.
- **Validación de D53+D54**: snapshot exacto `d08d65b` extraído con
  `git archive` a una copia temporal y ejecutado contra una base TEST nueva y
  descartable en el TEST aislado (`127.0.0.1:5433`, perfil `local-isolated`).
  `prisma migrate deploy` aplicó 22 migraciones y la verificación confirmó 27
  tablas públicas, sin migración 23 y sin `store_payment_configs`.
- **Pruebas focalizadas (20 archivos)**: 19 archivos completos en verde y
  `checkout.test.ts` con 21/22; total **277/278**. El único fallo fue
  `checkout.test.ts:495` (`serializa avances concurrentes sin dejar un paso
obsoleto`: `expected 'CONTACT' to be 'ADDRESS'`), reproducido también al
  ejecutar ese archivo aislado (21/22). Es una carrera de orden preexistente del
  test, ajena al código de D53+D54 (que solo cambió el slug del fixture en ese
  archivo); no se modificó por estar fuera de alcance. Los archivos propios de
  harness, guards, fixtures, OWNER, triggers, aislamiento y regresión pasaron.
- **Aislamiento y limpieza**: contenedor y volumen temporales identificados por
  `runId` fueron eliminados; el contenedor TEST aislado preexistente quedó
  restaurado y healthy. No se tocaron shared TEST (5432), DEV ni PROD; no se
  ejecutaron seeds, backups ni restores.
- **Documentación**: `docs/DECISIONS.md` actualizado en D52–D58 para reflejar
  los commits locales de D63 (sin push) y la alineación Prisma de D59,
  preservando decisiones, motivos y límites. `docs/ROADMAP.md` y
  `docs/TEST_ENV_MIGRATION_16.md` recibieron notas de actualización D63 para sus
  referencias históricas de estado. Commit documental local de D65 sin push.

## 2026-12-21 - D63: recuperación integral, cierre de bloques y commits locales

- **Alcance**: revisión integral del estado real, corrección de problemas
  detectados, separación de hunks por bloque, verificación focalizada y
  creación de commits locales pequeños. Sin push. No se tocaron shared TEST
  (5432), DEV ni PROD; las pruebas PostgreSQL se ejecutaron solo contra el TEST
  aislado (`127.0.0.1:5433`, `ecommerce_saas_test`, perfil `local-isolated`).
  El archivo raíz `{` no se abrió, leyó, modificó ni incluyó.
- **Commits locales**:
  - `4bacca1` `feat(store): add per-store theme preset (D52)` (19 archivos).
  - `d08d65b` `test(db): harden isolated PostgreSQL harness and enforce store owner invariant (D53-D54)` (41 archivos).
  - `444676f` `feat(payments): add manual payment settings, cash collection and readiness (D55-D56)` (48 archivos).
  - `508d7a2` `fix(cart): bound mutation transaction waits to avoid P2028` (1 archivo).
  - `1ebad26` `feat(abandoned): add recovery dispatch scheduler, locks and tokens (R2/R5)` (26 archivos).
  - `e831f68` `chore(deps): pin Prisma 7.10.1 and update audited lockfile (D57+D59)` (3 archivos).
  - `da8f4fd` `chore(agents): document env and forbidden-file read permissions` (4 archivos).
  - `1722875` `test(admin): stabilize report period test against current date` (1 archivo).
- **Verificaciones reales por bloque**:
  - D52: `npm test -w packages/validation` 68/68; admin `AppearancePage.test.tsx` 4/4; storefront `Layout.test.tsx` 3/3; `npm run typecheck` OK en los 5 workspaces; `npm run build` OK; API `tenants.test.ts` + `storefront-public.test.ts` 15/15 en TEST aislado.
  - D53+D54: `npm run typecheck` OK; API focalizado 20 archivos, 284/284 en TEST aislado (guard, pool, fixtures, owner invariant, reservation, tenants, storefront, memberships, auth, cart, categories, imports, inventory, products, shipping-admin, tenant-isolation, checkout, order, admin-orders, notification-dispatch-postgres). Limitación: el worktree tenía D55 en `global-setup.ts`/`test-fixtures.ts` contra una base 23/28; la copia commiteada queda en 22/27 para el bloque aislado.
  - D55+D56: `npm run typecheck` y `npm run build` OK; validation 68/68; admin 4 archivos 14/14; storefront 2 archivos 27/27; API 8 archivos 129/129 en TEST aislado (payments-admin, production-config, health, admin-orders-unit, checkout-view, checkout, order, admin-orders).
  - P2028: `npm run typecheck` OK; API `cart.test.ts` 26/26.
  - R2/R5: `npm run typecheck` y `npm run build` OK; admin `AbandonedPage.test.tsx` 22/22; API focalizado 11 archivos 245/245 en TEST aislado.
  - D57+D59: `npm ls prisma @prisma/client @prisma/adapter-pg --depth=0` con los tres en 7.10.1; se mantiene la evidencia previa de D59 (typecheck/build/prisma generate) sin repetirla.
  - Estabilización: admin `ReportsPage.test.tsx` 10/10.
- **Separación de cambios**: los hunks de D52, D53+D54, D55+D56 y P2028 se aislaron desde HEAD con edición selectiva de blobs, sin modificar el working tree. Se excluyeron de cada commit los cambios de bloques posteriores (p. ej. `StorePaymentConfig` fuera de D53+D54; scheduler/R2 fuera de D55+D56; P2028 fuera de R2/R5).
- **Pendientes**: no se hizo push; la documentación acumulativa y las fichas de agentes quedaron registradas en commits separados. No se repitieron auditorías D58/D59. El TEST aislado sigue en 23/23 migraciones y 28 tablas; shared TEST (19/19), DEV (16/16) y PROD (no definido) no se tocaron.

## 2026-12-21 - Cierre de observaciones D56/D57: email `none`, hosts locales, concurrencia PostgreSQL y compatibilidad Prisma (D58)

- **Alcance**: cierre acotado de las observaciones del dictamen D56/D57 sin
  reabrir bloques ya auditados. Trabajo local sin commit ni push; sin cambios
  de código de producción, schema, migraciones, `package.json` ni
  `package-lock.json`; shared TEST (5432), DEV y PROD no se tocaron. La
  migración 23 sigue solo en TEST aislado (23/23 migraciones, 28 tablas) y no
  se ejecutaron migraciones, seeds, backups ni restores.
- **Cambios por archivo**:
  - `apps/api/tests/payments-admin.test.ts`: tres pruebas nuevas inversas de
    concurrencia contra PostgreSQL real del TEST aislado (`127.0.0.1:5433`,
    `TEST_DB_PROFILE=local-isolated`, base `ecommerce_saas_test`). Conserva la
    prueba existente donde checkout/pedido con `FOR SHARE` mantienen bloqueado
    el `PUT` de pagos. Las nuevas invierten la carrera: una transacción de
    prueba retiene `FOR UPDATE` sobre `store_payment_configs`; el `PUT` de
    pagos avanza, toma `FOR UPDATE` sobre `stores` y queda esperando en el
    upsert. Verificado en `pg_stat_activity` (`wait_event_type='Lock'`, query
    con `FOR SHARE` sobre `"stores"`), el `PATCH` de checkout en `PAYMENT`, el
    `PATCH` de checkout en `REVIEW` y el `POST /checkout/order` quedan
    esperando sin resolverse. Al liberar, el `PUT` responde `200` y la
    operación pública responde `422 PAYMENT_METHOD_UNAVAILABLE`; en el intento
    a `REVIEW` la sesión queda `ACTIVE`/`currentStep='PAYMENT'`/
    `paymentMethod='cash'`, y en el alta de pedido la sesión queda
    `ACTIVE`/`REVIEW` con 0 pedidos en el tenant. Helpers añadidos:
    `setupLockProduct`, `prepareGuestCheckout`, `withPaymentConfigRowLock`,
    `waitForConfigRowLockWait`, `waitForSharedStoreLockWait`; el fixture
    expone `storeSlug`. Sin cambios en locks de producción.
  - `.env.example`: comentarios de `EMAIL_PROVIDER=none` unificados con el
    comportamiento real (creación `PENDING` con `provider='none'` y
    `errorCode='NO_PROVIDER'`; scheduler con proveedor `none` omite la vuelta
    completa sin lecturas ni escrituras y la fila permanece `PENDING`; si se
    invoca el despacho y el proveedor devuelve `NOT_CONFIGURED`, la
    notificación se cierra `BLOCKED/NO_PROVIDER` con intento `FAILED/FAILED`).
    `mock` sigue prohibido en producción; no hay envío real.
  - `docs/DEPLOYMENT.md`: §3 enumera todos los hosts locales/loopback
    rechazados en producción (`localhost`, `*.localhost`, `localhost.`
    normalizado, IPv4 `127.0.0.0/8`, `0.0.0.0`, IPv6 `::`/`::1`, IPv4
    mapeada/compatible `::ffff:127.0.0.1`/`::127.0.0.1`, con o sin corchetes,
    mayúsculas o punto final) y documenta ambos caminos de email `none`; §7
    registra el residual exacto de `npm audit` y la desalineación Prisma
    pendiente antes del build de producción (no verificado).
  - `docs/OPERATIONS.md`: §2 punto 4 unifica email `none` (sin interpretar
    `PENDING` como envío en curso ni `BLOCKED` como fallo transitorio); §7
    registra residual de `npm audit`, pendiente de alineación Prisma y
    verificación del build.
  - `docs/DECISIONS.md`: corregida la frase histórica de D57 que daba a todo
    `@prisma/*` como 7.10.1 (el cliente generado y CLI quedaron 7.10.1, pero
    `@prisma/client` y `@prisma/adapter-pg` quedaron 7.10.0); agregada **D58**
    con email `none`, hosts locales, evidencia de concurrencia bidireccional,
    conclusión Prisma, residual `npm audit` y límites.
  - `docs/BACKLOG.md` (deuda ítem 5 y encabezado de estado), `docs/ROADMAP.md`
    (Fase 9 y ampliación local D58), `docs/SECURITY.md` (§5 cobertura de
    concurrencia, §6 evidencia y nota Prisma) y `docs/LAUNCH_CHECKLIST.md`
    (evidencia de suite y dependencias/Prisma): referencias obsoletas de
    «7 avisos/vulnerabilidades» reemplazadas por el residual actual y nota de
    alineación Prisma; checkboxes pendientes y «No cumplido» se mantienen.
- **Pruebas ejecutadas con evidencia real (TEST aislado 127.0.0.1:5433)**:
  - `payments-admin.test.ts` con las 2 primeras pruebas nuevas: **11/11** en
    43,49 s (`%TEMP%\b840-payments-admin.txt`, exit 0; fixtures 77/77).
  - Focalizada de 6 archivos afectados (`production-config`, `health`,
    `payments-admin`, `checkout`, `order`, `checkout-view`): **6 archivos /
    71 tests** en 257,77 s (`%TEMP%\b842-focused.txt`).
  - `payments-admin.test.ts` final con las 3 pruebas nuevas (incluye `REVIEW`):
    **12/12** en 19,29 s (`%TEMP%\b845-payments-admin.txt`, exit 0; fixtures
    95/95 eliminados).
  - Suite completa de API (`npx vitest run` en `apps/api`): **57 archivos /
    844 tests** en verde, 450,94 s, exit 0
    (`%TEMP%\b846-api-full.txt`). La corrida previa con las 2 primeras pruebas
    nuevas había dado **57 archivos / 843 tests** en 608,29 s
    (`%TEMP%\b843-api-full.txt`); tras agregar la prueba de `REVIEW` se
    reejecutó la suite completa final.
  - `npm run typecheck`: OK en los 5 workspaces (`@tienda-saas/api`,
    `admin`, `storefront`, `shared`, `validation`; `%TEMP%\b844-typecheck.txt`).
  - `npx prettier --check apps/api/tests/payments-admin.test.ts`: OK
    (`%TEMP%\b844-prettier-ts.txt`). Los `.md` no siguen el formateo de
    Prettier (warnings masivos preexistentes por wrapping); no se
    reformatearon para no introducir diffs ajenos.
  - `npm audit` de solo lectura (sin fix ni cambios de dependencias):
    `--omit=dev` **3 high / 0 critical** (`prisma` → `@prisma/config` →
    `effect`; fix automático propone `prisma@6.12.0`, incompatible, no
    aplicado; `%TEMP%\b841-audit-prod.json`) y completo **6 avisos (2
    critical, 3 high, 1 moderate)**: `vitest`/`tinypool` críticas y
    `@vitest/mocker` moderada (fix propone `vitest@4.1.12`, salto mayor, no
    aplicado; `%TEMP%\b841-audit-full.json`).
- **Conclusión Prisma (`7.10.1` CLI/generado vs `7.10.0` cliente/adapter)**:
  `package.json` declara `prisma`, `@prisma/client` y `@prisma/adapter-pg` con
  `^7.10.0`; la resolución instalada dejó `prisma@7.10.1` (con
  `@prisma/config@7.10.1` y `@prisma/engines@7.10.1`), cliente generado
  `node_modules/.prisma/client@7.10.1` y `@prisma/client@7.10.0` /
  `@prisma/adapter-pg@7.10.0` (con `@prisma/client-runtime-utils@7.10.0` y
  `@prisma/driver-adapter-utils@7.10.0`). El peer `prisma: "*"` de
  `@prisma/client` es opcional y npm no bloquea la instalación. La
  documentación oficial consultada (guía de upgrade a v7 y
  `https://www.prisma.io/docs/versioning-and-support`) indica que los paquetes
  Prisma ORM se liberan juntos y que CLI y cliente deben actualizarse y
  regenerarse en la misma release. Las notas de 7.10.1 corrigen un bug de
  `$transaction` interactivo anidado y actualizan dependencias con avisos de
  seguridad. Dictamen: misma rama 7.10.x y rangos `^7.10.0` son compatibles en
  semver, pero la combinación de parches 7.10.1 (CLI/generado) con 7.10.0
  (cliente/runtime/adapter) **no está soportada ni garantizada oficialmente** y
  no se garantiza que incluya el fix de transacciones anidadas de 7.10.1. No se
  observaron fallos en typecheck ni en las pruebas actuales. Pendiente alinear
  los tres paquetes a 7.10.1 (o mismo parche exacto) con autorización separada,
  actualizar lockfile y ejecutar `prisma generate`, verificando luego el build
  de producción (no verificado con la combinación actual). No se modificaron
  versiones ni se ejecutó `npm audit fix`.
- **Aclaración histórica**: las menciones a «7 avisos/vulnerabilidades» en
  entradas anteriores de esta bitácora (líneas históricas de la línea base
  previa a D57) no describen el estado actual; el residual vigente es el de D57
  verificado arriba (3 high prod / 6 avisos completos). `docs/BACKLOG.md` y
  `docs/ROADMAP.md` ya reflejan el estado actual.
- **Límites y pendientes**: sin E2E de navegador (Playwright no instalado),
  integraciones reales, auditoría independiente, segunda lectura de ChatGPT ni
  commit/push; producción no está lista ni verificada y los entornos shared
  TEST/DEV/PROD no se verificaron en esta tarea.

## 2026-12-20 - Endurecimiento de dependencias con `npm audit` (D57)

- **Alcance**: trabajo local sin commit ni push; no se conectaron shared TEST
  (5432), DEV ni PROD; no se tocó el archivo raíz `{` ni cambios locales ajenos.
  Sin migraciones ni cambios de schema; la 23 sigue solo en TEST aislado
  (23/23 migraciones, 28 tablas). No se agregaron dependencias directas ni se
  modificaron `package.json`; solo `package-lock.json` y `node_modules`.
- **Cambio**: `npm audit fix --omit=dev` y luego `npm audit fix`, **sin
  `--force`**. Parcheados `multer` 2.5.0, `react-router`/`react-router-dom`
  7.18.8, `prisma` CLI y cliente generado 7.10.1 mientras
  `@prisma/client` y `@prisma/adapter-pg` quedaron 7.10.0 (desalineación de
  parche documentada en D58), `body-parser` 2.4.0, `cross-spawn`
  7.1.2, `deepmerge-ts` 8.0.2, `fast-uri` 3.1.9, `mysql2` 3.24.4, `vite`
  7.3.8, `ws` 8.23.4 y `semver` 6.3.2, entre otros; se agregaron
  `@prisma/debug`, `fsevents` y `sql-escaper` y se quitaron `denque`,
  `seq-queue` y `sqlstring`.
- **Riesgo residual**: `npm audit --omit=dev` queda en **3 high / 0 critical**
  (cadena `prisma` → `@prisma/config` → `effect`; la corrección automática
  requiere bajar a `prisma@6.12.0`, incompatible, no aplicada). `npm audit`
  completo queda en **6 (2 critical, 3 high, 1 moderate)**: `vitest` y
  `tinypool` críticas y `@vitest/mocker` moderada, cuya corrección sin
  `--force` exige `vitest@4.1.12` (salto mayor no aplicado). Avisos
  documentados en D57; no se afirma que no queden vulnerabilidades.
- **Evidencia verificada**:
  - `npm install` exit 0; `npx prisma generate` (7.10.1) exit 0; `npm run
typecheck` OK en los 5 workspaces.
  - Validación **68/68**; storefront **11 archivos / 78 tests**; admin completo
    en serie (`--fileParallelism=false`) **20 archivos / 122 tests**. Un pase
    paralelo de admin tuvo 4 fallas en 2 archivos que pasaron focalizadas
    (26/26) y en serie (122/122).
  - API `checkout.test.ts` reejecutada en TEST aislado: **24/24** (80,7 s,
    exit 0) tras un timeout aislado por una pausa de reloj del entorno de
    ~17 min en una corrida anterior.
  - Suite completa de API en TEST aislado (`npx vitest run`): **57 archivos /
    841 tests** en verde (715,82 s, exit 0), posterior a la actualización de
    dependencias y a la última corrección de `package-lock.json`.
- **Pendientes/limitaciones**: sin E2E de navegador (Playwright no instalado y
  requiere decisión), sin auditoría independiente real, segunda lectura de
  ChatGPT ni commit. Producción no está verificada ni lista; shared TEST/DEV/
  PROD no se tocaron.

## 2026-12-20 - Readiness, guarda de producción y correcciones de auditoría D55 (D56)

- **Alcance**: trabajo local sin commit ni push; no se conectaron shared TEST
  (5432), DEV ni PROD; no se tocó el archivo raíz `{` ni cambios locales ajenos.
  No hubo migraciones nuevas: la 23 sigue aplicada solo al TEST aislado
  (`127.0.0.1:5433`, `ecommerce_saas_test`, 23/23 migraciones, 28 tablas).
- **Salud y arranque (D56)**: `/api/v1/health` es liveness sin consulta a la
  base (200, `db` = último estado conocido por `/ready`, inicialmente `down`);
  `/api/v1/ready` sondea PostgreSQL con timeout de 2 s y responde 200/503 sin
  detalles internos; pool sin harness con `connectionTimeoutMillis` 5 s; ambos
  con `Cache-Control: no-store`. Contratos en `shared`/`validation`.
  `assertProductionConfigReady(env)` se ejecuta antes de `createApp()` solo en
  `NODE_ENV=production`: DATABASE_URL PostgreSQL, CORS/storefront HTTPS no
  local, rechazo de `EMAIL_PROVIDER=mock`, sin exponer valores; detección
  robusta de hosts locales (localhost/`*.localhost`, `127.0.0.0/8`, `0.0.0.0`,
  `::`, `::1`, IPv4 mapeada/compatible).
- **Auditoría D55 (dictamen estático «APROBADO CON OBSERVACIONES», 3 MEDIO y 3 BAJO)**:
  - `updatePaymentSettings` ahora ejecuta el lock `FOR UPDATE` de la tienda, el
    upsert y `identity.insertAuditTx` en una sola transacción; un fallo de
    auditoría revierte la configuración.
  - Checkout (`PAYMENT`/`REVIEW`) y creación de pedido (incluida la rama de claim
    fallido) toman `FOR SHARE` sobre la fila de la tienda antes de validar la
    configuración de pagos, serializándose contra el `PUT` concurrente.
  - `/health` ya no espera a la base, `/ready` y `checkDatabase()` tienen timeout
    acotado, pool con timeout de conexión.
  - `EVENT_LABELS` admin incluye `payment.cash_collected`.
  - Pruebas nuevas de rollback de auditoría, STAFF 403/ADMIN permitido y
    serialización por lock.
- **Evidencia verificada**:
  - Prettier exit 0 en archivos tocados; `npm run typecheck` OK (5 workspaces).
  - Limpieza de manifiesto propio de corrida interrumpida: `LIMPIADOS 62
AUSENTES 0`, `MANIFIESTOS ELIMINADOS 1`.
  - API focalizada en TEST aislado (`health`, `production-config`,
    `payments-admin`, `checkout`, `order`, `checkout-view`): **69/69** (6
    archivos); `payments-admin`: 9/9.
  - Suite completa de API en TEST aislado: **57 archivos / 841 tests** en verde
    (`npx vitest run`, 486 s).
  - Admin suite completa en serie (`--fileParallelism=false`): **20 archivos /
    122 tests** en verde; storefront completo: **11 archivos / 78 tests**;
    validación: **68/68**. Un pase paralelo previo de admin tuvo 4 fallas en 2
    archivos que pasaron focalizadas (26/26) y en serie.
- **Pendientes/limitaciones**: sin E2E de navegador (Playwright no instalado y
  requiere decisión), sin proveedor real de pagos/email, sin auditoría
  independiente real, segunda lectura de ChatGPT ni commit. Producción no está
  verificada ni lista; shared TEST/DEV/PROD no se tocaron.

## 2026-12-19 - Cobro en efectivo y configuración de pagos manuales por tienda (D55)

- **Alcance**: trabajo local sin commit ni push; no se conectaron shared TEST
  (5432), DEV ni PROD y no se tocó el archivo raíz `{` ni cambios locales
  ajenos. La migración 23 se aplicó únicamente al TEST aislado
  (`127.0.0.1:5433`, `ecommerce_saas_test`, 23/23 migraciones y 28 tablas).
- **Pagos manuales por tienda (D55)**: modelo `StorePaymentConfig` / tabla
  `store_payment_configs`, migración
  `20261219140000_store_payment_settings`, validación Zod
  `storePaymentSettingsInputSchema`, endpoints admin `GET`/`PUT
/tenants/:tenantId/stores/:storeId/payment` (OWNER/ADMIN, CSRF en `PUT`,
  auditoría `payment.settings_updated`), configuración pública en checkout y
  pedidos, rechazo server-side 422 `PAYMENT_METHOD_UNAVAILABLE` de medios
  deshabilitados en `PAYMENT`, `REVIEW` y creación del pedido, y UI de
  checkout/pedido con alias/CBU, titular e instrucciones sin simular cobros.
  Admin `/pagos` + enlace en navegación, con manejo de respuestas obsoletas y
  errores sin valores por defecto engañosos.
- **Cobro en efectivo**: `AdminOrderActions.canCollectCash`, servicio
  `collectAdminCash` con `FOR UPDATE`, endpoint
  `POST /tenants/:tenantId/orders/:orderId/payment/cash/collect` bajo rol
  `manage`, evento `payment.cash_collected` atómico y confirmación explícita en
  `OrderActionsPanel`; no altera stock ni estado del pedido.
- **Validación ejecutada**:
  - `npx prisma generate` OK y `npm run typecheck` OK en los 5 workspaces.
  - Admin focalizado (`PaymentSettingsPage`, `OrderActionsPanel`,
    `OrderDetailPage`): **12/12** (3 archivos); storefront focalizado
    (`CheckoutPage`, `OrderPage`): **27/27** (2 archivos); validación:
    **66/66**.
  - API focalizada en TEST aislado: `payments-admin` + `checkout-view` +
    `checkout` + `order`: **51/51** (4 archivos);
    `admin-orders-unit` + `admin-orders`: **57/57** (2 archivos).
  - `prisma migrate deploy` sobre TEST aislado: **23/23** migraciones.
- **Pendientes/limitaciones**: Prettier y typecheck se completaron el
  2026-12-20 y la suite API completa se verificó en verde ese día (ver entrada
  siguiente); sin E2E de navegador, proveedor real de pagos/email, auditoría
  independiente ni commit. No se modificó shared TEST/DEV/PROD.

## 2026-12-19 — B8.1-R3: al menos un OWNER por comercio y correcciones de suite

- **Alcance**: trabajo local sin commit ni push; no se conectaron DEV ni PROD,
  no se tocó el archivo raíz `{` ni se reemplazaron cambios locales ajenos. Las
  migraciones 21–22 se aplicaron únicamente al TEST aislado (`127.0.0.1:5433`,
  `ecommerce_saas_test`); shared TEST (5432), DEV y PROD no se tocaron.
- **B8.1-R3 (D54)**: se implementó la opción (b) de D45 con triggers de
  constraint diferidos `tenants_require_owner` y
  `memberships_require_tenant_owner` y la función `enforce_tenant_has_owner()`.
  Al commit, todo tenant existente debe conservar exactamente un OWNER: se
  rechazan alta directa de tenant sin OWNER, eliminación o degradación del
  último OWNER y traslado de membresía que deje sin OWNER al tenant origen. Se
  permiten el alta atómica tenant + OWNER, la transferencia degradar→promover
  y el borrado completo del tenant en cascada. Preflight aborta si hay tenants
  inválidos, sin backfill.
- **Migraciones**: `20261219120000_membership_requires_owner` (21) y
  `20261219130000_fix_owner_trigger_function` (22). La segunda reemplaza solo la
  función porque la primera ya estaba aplicada y evaluaba `OLD`/`NEW` fuera de
  la rama de `UPDATE`, haciendo fallar `INSERT`/`DELETE`. TEST aislado quedó en
  **22/22 migraciones y 27 tablas públicas**; `prisma migrate deploy` terminó
  OK. Preflight en TEST aislado: 2 tenants, 0 inválidos.
- **Fixtures y limpieza**: `createOwnedTenantFixture` crea tenant + usuario +
  OWNER atómicamente; `createLegacyTenantWithoutOwnerFixture` simula un tenant
  legado sin OWNER solo en TEST aislado con `SET LOCAL session_replication_role
= 'replica'` dentro de una transacción y crea la membresía ADMIN legada en la
  misma transacción. La limpieza de `test-fixtures.ts` reconoce por nombre y
  tabla solo los dos triggers verificados y sigue rechazando triggers
  desconocidos. Se actualizaron fixtures de suites de notificaciones,
  recuperación y guard del pool.
- **Correcciones adicionales de suite**:
  - `reservation.test.ts`: las regex de claves `reserve:`/`release:` ahora
    aceptan guiones porque los IDs son UUID; antes rechazaban las claves reales
    generadas por `order-service.ts`. Se conserva el límite de 128 caracteres.
  - `test-fixtures.ts`: `assertSafeUpsert` da el mensaje específico «exactamente
    un selector único conocido» también cuando `where` tiene cantidad distinta
    de un selector (incluido un selector ajeno más un slug propio), sin
    debilitar el rechazo.
- **Validación ejecutada**:
  - 9 archivos PostgreSQL focalizados (tenants, memberships, ownership,
    membership-owner-invariant, membership-unit, dispatch, scheduler,
    recovery-token, test-db-pool): **108/108**; luego
    `membership-owner-invariant` con dos casos nuevos: **34/34**.
  - `reservation.test.ts` + `test-fixtures-unit.test.ts` tras correcciones:
    **29/29** (2 archivos).
  - `npm run typecheck`: **OK** en los 5 workspaces.
  - `npm run build`: **OK** en los 5 workspaces.
  - Prettier: **OK** en los archivos TS tocados.
  - Suite API completa contra TEST aislado: **55 archivos, 811/811 pruebas en
    verde** (`EXIT=0`, duración 500,78 s). La primera ejecución había marcado
    3 fallos (2 regex de `reservation.test.ts` y 1 mensaje de
    `test-fixtures-unit.test.ts`), corregidos antes de esta reejecución.
- **Pendientes/limitaciones**: sin auditoría independiente ni revisión final del
  diff; sin E2E de navegador; migraciones 20–22 aplicadas solo en TEST aislado
  (shared TEST 19/19, DEV 16/16, PROD no definido); los triggers pueden ser
  omitidos por superusuario/`session_replication_role = 'replica'`, recurso
  acotado al fixture de TEST; la validación es al commit, no fencing ni RLS.
  Ver `docs/DECISIONS.md` D54, `docs/TEST_ENV_MIGRATION_16.md` §14 y
  `docs/ROADMAP.md`.

## 2026-12-17 — Theming 4b, harness PostgreSQL H1–H3 y estabilidad de carrito

- **Alcance**: trabajo local sin commit ni push; no se conectaron DEV ni PROD,
  no se tocó el archivo raíz `{` ni se reemplazaron cambios locales ajenos. La
  migración 20 se aplicó únicamente al TEST aislado (`127.0.0.1:5433`,
  `ecommerce_saas_test`).
- **Theming 4b (D52)**: `themePreset` controlado (`storevt`/`emerald`/`amber`)
  en `@tienda-saas/validation`, `Store.themePreset` con `CHECK`
  (`20261218120000_store_theme_preset`), DTO público, PATCH OWNER/ADMIN con
  metadato de auditoría, página admin `/apariencia`, `data-theme` y tokens CSS
  en storefront, y corrección del pie de tienda. La migración 20 se aplicó
  directamente con `prisma migrate deploy` sobre TEST aislado (20/20, 27
  tablas), sin backup previo de esa base descartable; shared TEST (5432), DEV
  y PROD no se tocaron.
- **Harness H1–H3 (D53)**: H1 serializa consultas por cliente `pg` y valida el
  lock de control en cada sentencia (con ventana TOCTOU y límites de fencing
  documentados); H2 usa manifiestos por fila, identificadores reales camelCase
  y limpieza con control de relaciones/tenant; H3 cubre rollbacks y
  concurrencia reales con clientes independientes.
- **Cart P2028**: `cart-service.ts` acota `maxWait`/`timeout` de la transacción
  de mutación (10 s/15 s) para evitar el falso 500 por espera de pool bajo
  ráfaga concurrente; sigue habiendo un timeout finito y locks serializados por
  fila.
- **Validación ejecutada**: `npm run typecheck` y `npm run build` OK en los 5
  workspaces; API suite completa contra TEST aislado 55 archivos/804 pruebas
  todas verdes; validación 64/64; admin 18 archivos/115 pruebas; storefront 11
  archivos/72 pruebas; PostgreSQL focalizado H1–H3 42/42 y H1 9/9 tras la
  serialización y el refuerzo contra SQL multi-sentencia; dirigidas
  `tenants`+`storefront-public`+`cart` 41/41; Prettier OK en archivos tocados
  (no aplica a `schema.prisma`).
- **Pendientes/limitaciones**: sin auditoría independiente ni revisión final del
  diff; sin E2E/validación visual de navegador; migración 20 no aplicada en
  shared TEST/DEV/PROD; sin validación en producción ni sandbox externo; el
  scheduler R2 sigue apagado por defecto y B5.3/B5.4c sin cerrar; R2/R5 siguen
  en remediación local. Ver `docs/DECISIONS.md` D52/D53 y
  `docs/ROADMAP.md`.

## 2026-12-14 — B5.4c-R1: remediación de auditoría de preparación de email

- **Alcance**: correcciones de los hallazgos I1–I5 y menores M1–M6 de la
  auditoría de B5.4c-R0. No se integró proveedor real, no se enviaron emails, no
  se crearon credenciales, no se modificaron schema/migraciones, no se ejecutó
  SQL ni se escribió en bases. DEV y PROD no se tocaron.
- **I1**: nueva fuente única `notifications/email-provider-name.ts` con
  `EMAIL_PROVIDER_NAMES`, `EmailProviderName`, `DEFAULT_EMAIL_PROVIDER` y
  `emailProviderSchema`; `env.ts`, `email-config.ts` y `email-factory.ts` la
  importan. `none` sigue por defecto.
- **I2**: sin migración no se agregó `DELIVERED`. Se corrigió la semántica
  visible: `SENT` se muestra como “Aceptada por el proveedor; entrega sin
  confirmar”, `FAILED` como “Rechazada o fallida” y `AMBIGUOUS` como “Ambigua:
  puede estar aceptada”. La UI agrega una nota sobre webhooks y entrega no
  confirmada. Decisión registrada en D50.
- **I3**: `canVerifyWebhooks` exige `capabilities.webhooks` y un
  `webhookVerifier.verify` real; `idempotency` queda documentada como
  informativa y no se usa para omitir envíos.
- **I4**: `EmailWebhookRequest.rawBody` pasó a `Uint8Array`; se agregó `eventId`
  y la ventana `EMAIL_WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS` (300 s) con reglas de
  timestamp/replay. Sin endpoint ni persistencia.
- **I5**: nuevas pruebas DB-free de fuente única, `getEnv()`/`EMAIL_*`, mock en
  producción, guard de webhooks, reconciliación sin capacidad, capacidad sin
  método, proveedor distinto y reconciliación válida con la misma clave y
  `externalId`.
- **Menores**: M1/M2 documentados (mock en producción con/sin `EMAIL_FROM` y
  compatibilidad); M3 corregido en `EMAIL_PROVIDERS.md`; M4 restringe
  `nodeEnv`; M5 normaliza controles del nombre de tienda en el asunto; M6
  clasifica 400/422 como `INVALID_REQUEST` y no como `INVALID_RECIPIENT`.
- **Verificación real**:
  - `npx vitest run tests/email-provider-unit.test.ts tests/notification-dispatch-unit.test.ts`
    en `apps/api`: **73/73**, 2 archivos, exit 0.
  - `npx vitest run src/pages/AbandonedPage.test.tsx` en `apps/admin`: **18/18**,
    exit 0.
  - `npm run typecheck -w apps/api`: exit 0.
  - `npm run typecheck -w apps/admin`: exit 0.
  - `npx prettier --check` sobre código y docs modificados: limpio. `.env.example`
    no tiene parser Prettier; se revisó manualmente.
- **Pendientes**: proveedor real, dominio/SPF/DKIM/DMARC, adaptador HTTP,
  endpoint de webhooks con firma concreta, persistencia/reconciliación de
  eventos, estado `DELIVERED` (requiere schema/migración), scheduler/reintentos.

## 2026-12-13 — B5.4c-R0: preparación del proveedor de email

- **Alcance**: contrato y configuración de email preparados para producción. No
  se eligió ni contrató proveedor, no se enviaron emails reales, no se
  modificaron migraciones/schema y no se ejecutó SQL ni se escribió en ninguna
  base. DEV y PROD no se tocaron.
- **Contrato**: `EmailProvider` ahora declara `capabilities` (`idempotency`,
  `reconciliation`, `webhooks`). `none` y `mock` declaran todas en `false`.
  `canReconcileWithProvider` exige capacidad declarada **y** método
  implementado. Se agregó `acceptanceStatusFromSendResult` para separar
  aceptación (`SENT_CONFIRMED` → `ACCEPTED`) de entrega, rechazo, simulación,
  falta de intento y resultado desconocido.
- **Configuración**: nuevo `readEmailConfig` validado al arranque desde
  `getEnv()`. Valida `EMAIL_PROVIDER` (`none`/`mock`), `EMAIL_FROM` y
  `EMAIL_REPLY_TO`: formato de email si se informan y `EMAIL_FROM` obligatorio
  cuando el proveedor no es `none`. Los errores no repiten direcciones. El mock
  en producción sigue fallando cerrado como `none` (D46) cuando `EMAIL_FROM`
  está presente; sin remitente, el arranque se detiene (ver D50).
- **Webhooks**: nuevo contrato tipado `EmailWebhookPort` para entrega, diferido,
  rebote y queja. Exige verificación de firma sobre el cuerpo crudo, estados
  explícitos `INVALID_SIGNATURE`/`UNSUPPORTED` y solo dominio del destinatario.
  No hay endpoint, firma concreta ni persistencia todavía.
- **Pruebas DB-free**:
  - `tests/email-provider-unit.test.ts`: 43/43, exit 0 (incluye configuración,
    capacidades y aceptación/rechazo/timeout).
  - `tests/notification-dispatch-unit.test.ts`: 18/18, exit 0.
  - Ambas suites juntas: 2 archivos, 61/61, exit 0.
  - `npm run typecheck -w apps/api`: exit 0.
  - Prettier sobre los archivos modificados: limpio.
- **Pendientes**: elegir y contratar proveedor, verificar dominio/SPF/DKIM/DMARC,
  implementar el adaptador HTTP real, el endpoint de webhooks, el
  scheduler/reintentos y la consulta de reconciliación concreta.

## 2026-12-13 — Suite API verde: corrección de los 8 fallos preexistentes

- **Alcance**: solo pruebas y documentación. No se modificó código de
  producción, schema ni migraciones; no se aplicaron migraciones ni SQL, no se
  regeneró Prisma y no se tocaron DEV ni PROD.
- **`tenants.test.ts` (7 fallos 429)**: la causa era compartir un único registro
  de módulos (y por lo tanto un único limiter de `/auth/register`, 20/min) entre
  37 registros. Se separó la suite en tres archivos —`tenants.test.ts`
  (tenants/stores), `memberships.test.ts` (equipo y administración) y
  `memberships-ownership.test.ts` (transferencia de propiedad)— y se extrajeron
  los helpers comunes a `tenant-api-helpers.ts` recibiendo la app por parámetro.
  Cada archivo crea su propia app y queda muy por debajo del límite. No se
  cambió el límite de producción, no se desactivó middleware y se conservaron
  todas las aserciones originales.
- **`admin-orders.test.ts` (1 fallo)**: el test de resumen creaba el pedido con
  la cantidad por defecto 1 y esperaba `240000.00` para un producto de
  `120000.00`. Se pasó cantidad 2 a `startReviewSession`, igual que el test de
  listado, sin tocar cálculos ni reglas comerciales.
- **Resultados reales**:
  - `tenants.test.ts`: 1 archivo, 4/4, exit 0.
  - `admin-orders.test.ts`: 1 archivo, 18/18, exit 0.
  - `memberships.test.ts` + `memberships-ownership.test.ts`: 2 archivos, 15/15,
    exit 0 (8 + 7 pruebas).
  - Suite API completa: 50 archivos, 678/678, exit 0.
  - `npx prettier --write` de los archivos modificados: sin cambios pendientes.
  - `npm run typecheck -w apps/api`: exit 0.
- **Pendientes**: aplicar la migración 19 en DEV/PROD cuando corresponda,
  completar B5.4c (proveedor real de email, scheduler y reconciliación) y
  mantener el baseline verde.

## 2026-12-13 — Cierre B5.4b: M2/L1 ejecutados sobre PostgreSQL real

- **M2 implementado** en `apps/api/tests/notification-dispatch-postgres.test.ts`
  con dos pruebas independientes: `UPDATE` concurrente de `carts.storeId` y
  `DELETE` concurrente del carrito. La resolución manual pausa en el callback
  de auditoría, cuando ya se actualizaron `NotificationLog` y
  `RecoveryAttempt` y la transacción sigue abierta. Una conexión `pg`
  independiente ejecuta la operación competidora con
  `lock_timeout = '250ms'` y recibe SQLSTATE `55P03`; al liberar la
  transacción, la misma operación se completa. Sincronización con promesas
  diferidas y cleanup en `finally`; sin sleeps ni mocks que sustituyan locks.
- **L1 reforzado**: se conserva la aserción `P2003` y se inspeccionan `meta`
  serializado y `message`. Prisma 7.10 con adapter `pg` expone
  `audit_log_tenantId_fkey` en el error; la aserción se mantuvo y pasó en las
  dos ejecuciones de la prueba.
- **Base TEST verificada antes de operar**: `127.0.0.1:5433`,
  `ecommerce_saas_test`, usuario `tienda_test`;
  `DATABASE_URL === TEST_DATABASE_URL`. No se tocaron DEV ni PROD.
- **Backup y restauración**: backup previo
  `uploads-test/db-backups/pre-b54b-20261212_120810.dump` (80.086 bytes,
  SHA-256 `85BC43DEDE348FA055E0C6609A5370F4CD42FE4E3017FF25650E6DBC0F5B0C9B`);
  restauración verificada en una base temporal (16 migraciones / 25 tablas) y
  base temporal eliminada antes de migrar.
- **Migraciones aplicadas solo en TEST** con `npx prisma migrate deploy`, en
  orden: `20261202120000_membership_single_owner`,
  `20261202180000_recovery_attempts`,
  `20261204120000_notification_dispatch_integrity`. Estado final: 19/19
  aplicadas, 0 pendientes, 27 tablas públicas.
- **Resultados reales**:
  - `notification-dispatch-postgres.test.ts`: 1 archivo, 23/23 pruebas, exit 0.
  - Unitarias focalizadas de recuperación y despacho
    (`recovery-repository`, `notification-dispatch-repository`,
    `recovery-attempts`, `notification-dispatch`): 4 archivos, 75/75, exit 0.
  - Resto de pruebas de recuperación/abandonos
    (`notification-log-provider`, `recovery-controller-validation`,
    `abandoned-scan`, `abandoned-list-unit`, `abandon-token`, `recovery`):
    6 archivos, 67/67, exit 0.
  - `npx prettier --check` del archivo modificado: limpio.
  - `npx prisma validate`: schema válido.
  - `npm run typecheck -w apps/api`: exit 0.
  - Suite completa `npm run test -w apps/api`: 48 archivos, 678 pruebas, 670
    pasaron y 8 fallaron. Los 8 fallos son preexistentes y ajenos a B5.4b:
    `tenants.test.ts` (7, respuestas 429 por el límite de 20 registros por
    minuto en un archivo que registra más de 20 usuarios) y
    `admin-orders.test.ts` (1, el resumen espera total `240000.00` para un
    pedido creado con la cantidad por defecto 1 y precio `120000.00`; la
    inconsistencia también está en HEAD). No se modificaron ni desactivaron
    esas pruebas.
- **Pendientes**: corregir los 8 fallos preexistentes de la suite completa
  (fuera de este alcance), aplicar la migración en DEV/PROD cuando
  corresponda y completar la auditoría independiente. El proveedor real de
  email sigue requiriendo reconciliación.

## 2026-12-06 — Corrección final B5.4b: atomicidad de resolución manual + auditoría

- **Causa raíz**: `resolveAmbiguousNotificationManually()` confirmaba la
  resolución de `NotificationLog` y `RecoveryAttempt` y recién después ejecutaba
  `deps.audit()` fuera de la transacción; un fallo de auditoría dejaba una
  resolución sin trazabilidad.
- **Corrección**: `notification-dispatch-repository.resolveAmbiguousManually()`
  abre una única transacción y recibe un callback de auditoría con el mismo
  `Prisma.TransactionClient`. `recovery-repository.resolveAmbiguousNotification()`
  pasa ese callback y usa `identity.insertAuditTx(tx, ...)` para insertar
  `cart.recovery_notification_resolved` dentro de la misma transacción que
  actualiza notificación e intento. No hay transacción anidada ni `deps.audit()`
  posterior al commit.
- **Rollback**: si falla la actualización de `NotificationLog`, la de
  `RecoveryAttempt` o el `INSERT` de `AuditLog`, la transacción se revierte
  completa y no se devuelve `RESOLVED`; los errores de persistencia se mapean a
  `CONFLICT` y los de auditoría se propagan sin ocultarse.
- **Idempotencia/concurrencia**: se conserva el lock `FOR UPDATE` de la
  notificación y los resultados `RESOLVED`/`ALREADY_RESOLVED`/`NOT_FOUND`/
  `CONFLICT`. Solo la resolución que gana inserta auditoría; la segunda no
  escribe ni duplica el evento.
- **Alcance de tienda**: la resolución manual revalida el `Cart` por
  `id + tenantId + storeId` dentro de la transacción con `FOR SHARE`, antes del
  lock de `NotificationLog`. Si el carrito ya no pertenece a la tienda del
  target, devuelve `NOT_FOUND` sin escribir ni auditar. Orden de locks:
  `Cart → NotificationLog`; el despacho mantiene
  `CheckoutSession → NotificationLog` y no hay caminos inversos.
- **Prisma**: se ejecutó `npx prisma generate` con el schema actual; el cliente
  generado incluye `NotificationResolutionOutcome`, `resolutionOutcome`,
  `resolutionReason`, `resolutionActorUserId` y `resolvedAt`.
- **Pruebas preparadas (no ejecutadas)**: harness DB-free que simula una
  transacción con estado en borrador y demuestra commit conjunto y rollback de
  las tres escrituras ante fallo de notificación, intento o auditoría; pruebas
  de idempotencia y concurrencia; prueba PostgreSQL de dos conexiones que
  resuelven manualmente el mismo `AMBIGUOUS` y verifican una sola auditoría.
  Se agregaron pruebas PostgreSQL (no ejecutadas) para: rollback real cuando
  falla la FK de `AuditLog` tras actualizar notificación e intento; `CONFLICT`
  con el intento ya en `FAILED`, sin escritura ni auditoría; y `NOT_FOUND`
  cuando el carrito ya no pertenece a la tienda. También se cubrió el chequeo
  de tienda en el test unitario del repositorio.
- **Verificación**: no se ejecutaron tests PostgreSQL, typecheck, builds,
  migraciones, seeds, escrituras DB, commits ni push. Se ejecutó
  `npx prettier --check` sobre los archivos modificados: el primer intento
  marcó `notification-dispatch-postgres.test.ts`; se corrigió con
  `npx prettier --write` y luego el chequeo quedó limpio. `prisma generate` fue
  el único comando de generación ejecutado previamente (código de salida 0).
- **Pendientes**: ejecutar las pruebas preparadas y el typecheck; aplicar la
  migración en un entorno autorizado.

## 2026-12-04 — Remediación B5.4b-R1/R2 rev. 2: consentimiento canónico, lease y resolución manual

- **Consentimiento canónico**: se agregó
  `apps/api/src/modules/storefront/checkout-session-lock.ts`. Solo la
  `CheckoutSession` ACTIVE del alcance tenant/tienda/carrito aporta
  `contactJson`; se excluyen históricas y no se ordena por `updatedAt`. Si
  falta ACTIVE se falla cerrado y si hay más de una se aborta con
  `CHECKOUT_CONSENT_AMBIGUOUS`. La unicidad ya la impone
  `checkout_one_active_per_cart`.
- **Uso único**: `advanceCheckout`, `claimWithConsent`,
  `runAuthorizedSend`, `recovery-repository` (`latestContact`/`createAttempt`)
  y el barrido de abandonados usan el helper. El orden de locks es
  `CheckoutSession ACTIVE → NotificationLog`; una sesión histórica ya no puede
  autorizar ni revocar.
- **Integridad de lease**: `lockValidClaim` exige `SENDING` con `claimedAt` y
  `leaseExpiresAt` vigentes. `recoverExpiredSending` detecta lease nulo o
  vencido y lo pasa a `AMBIGUOUS` (`SEND_LEASE_MISSING`/`SEND_LEASE_EXPIRED`),
  sin reenvío y manteniendo tenant/carrito/intento/id/tipo.
- **Resolución concurrente**: `resolveAmbiguous` bloquea la notificación con
  `FOR UPDATE`, devuelve `RESOLVED`/`ALREADY_RESOLVED`/`NOT_FOUND` y actualiza
  notificación + intento en la misma transacción.
- **Resolución manual**: nuevo endpoint OWNER/ADMIN con CSRF y motivo
  obligatorio en
  `POST /tenants/:tenantId/stores/:storeId/abandoned-carts/:cartId/recovery-attempts/:attemptId/notifications/:notificationId/resolve`.
  Solo admite `FAILED`; registra actor, motivo, resultado y fecha en
  `NotificationLog` y audita `cart.recovery_notification_resolved`. `SENT`
  solo puede venir de reconciliación del proveedor.
- **Schema y migración**: `NotificationResolutionOutcome`,
  `resolutionOutcome`, `resolutionReason`, `resolutionActorUserId`,
  `resolvedAt` y la relación con `User`. Nueva migración aditiva
  `20261204120000_notification_dispatch_integrity` con CHECKs de lease,
  coherencia estado/resultado y trazabilidad; normalización conservadora de
  `SENDING` inválidos a `AMBIGUOUS` antes de los CHECKs. **No ejecutada.**
- **Pruebas preparadas (no ejecutadas)**: unitarias de sesión ACTIVE,
  ausencia/duplicidad, `latestContact`, lease nulo, resolución concurrente,
  proveedor que ignora `AbortSignal` y escrituras directas inválidas; además
  se ajustaron pruebas de reconciliación y serialización.
- **Verificación**: no se ejecutaron tests, typecheck, builds, migraciones,
  seeds, escrituras en bases de datos, commits ni push. `prisma generate`
  tampoco se ejecutó, por lo que el cliente tipado de Prisma queda
  desactualizado hasta regenerarlo.
- **Pendientes**: regenerar Prisma, aplicar la migración en un entorno
  autorizado, ejecutar las pruebas PostgreSQL de dos conexiones y validar el
  flujo con un proveedor que soporte reconciliación antes de habilitar el
  despacho real.

## 2026-12-04 — Remediación B5.4b-R1/R2: consentimiento, resultados externos e idempotencia

- **Coordinación única**: la revocación de `recoveryOptIn` (en
  `advanceCheckout`) y la autorización final del despacho usan el mismo
  bloqueo de fila PostgreSQL (`SELECT ... FOR UPDATE`) sobre las
  `CheckoutSession` del carrito. Punto de linealización: lock adquirido +
  lectura de `recoveryOptIn === true` en `runAuthorizedSend`.
- **Semántica de carrera**: si la revocación confirma antes, el despacho
  observa `MISSING`, no llama al proveedor y deja `BLOCKED/NO_CONSENT`. Si el
  despacho obtiene el lock primero, la revocación espera; iniciada la solicitud
  externa no hay cancelación retroactiva.
- **Sección crítica acotada**: la llamada externa ocurre con el lock tomado,
  `lock_timeout` 5 s, `statement_timeout` 30 s, timeout de proveedor 10 s,
  `AbortSignal` y lease de 60 s. La autorización bloquea también la fila de
  `NotificationLog` y verifica que siga `SENDING` con lease vigente. Si el
  proceso cae, el lease vence y `recoverExpiredSending` pasa a `AMBIGUOUS`; no
  se reenvía.
- **Contrato externo explícito**: `SENT_CONFIRMED`, `REJECTED_CONFIRMED`,
  `OUTCOME_UNKNOWN`, `NOT_CONFIGURED` y `SIMULATED` solo para mock. Una
  excepción genérica nunca es rechazo; solo `EmailProviderRejection` lo es.
- **Persistencia**: `SENT_CONFIRMED` persiste `SENT` + intento `SENT/SENT` en
  una transacción. Si falla, se devuelve `CONFIRMED_UNPERSISTED`, la fila queda
  `SENDING` y, al vencer el lease, `recoverExpiredSending` la pasa a
  `AMBIGUOUS`; no se presenta éxito. `OUTCOME_UNKNOWN` persiste `AMBIGUOUS` y el
  intento queda `PENDING`.
- **Rechazo definitivo**: solo `REJECTED_CONFIRMED` deja `FAILED/FAILED` con
  código sanitizado. Un fallo de autorización antes de invocar al proveedor
  libera el claim a `PENDING/AUTHORIZATION_FAILED` porque no hubo envío.
- **Idempotencia**: clave estable `recovery-email:<NotificationLog.id>`,
  reutilizada en envío y reconciliación; no depende del token ni de
  `expiresAt`.
- **Reconciliación preparada**: `reconcileRecoveryNotification` y
  `resolveAmbiguous` solo mueven `AMBIGUOUS` a `SENT`/`FAILED` con confirmación
  del proveedor. Sin consulta disponible, permanece `AMBIGUOUS` sin reenvío.
- **Migración**: `NotificationStatus` incorpora `AMBIGUOUS` y `BLOCKED` en
  `schema.prisma` y en la migración `20261202180000_recovery_attempts`, que
  sigue **sin ejecutarse**.
- **Pruebas**: se ampliaron unitarias del despachador, repositorio y proveedor,
  y se prepararon pruebas PostgreSQL con dos conexiones para los órdenes
  revocación/despacho, timeout, lease y rollback. **No se ejecutaron tests,
  typecheck, builds, migraciones, seeds ni escrituras en bases de datos.**
- **Revisión final**: se ajustó el tipado del código de error al persistir un
  resultado externo y la liberación de pools en las pruebas PostgreSQL de dos
  conexiones; tampoco se ejecutaron verificaciones en esta revisión.

## 2026-12-04 — Remediación de auditoría B5.4b-R1

- Se incorporó una comprobación de consentimiento dentro del reclamo atómico:
  el despachador bloquea la sesión de checkout vigente, valida
  `recoveryOptIn`, reclama `PENDING → SENDING` o registra
  `BLOCKED/NO_CONSENT` sin llamar al proveedor.
- NotificationLog y RecoveryAttempt se actualizan en una única transacción.
  `SENT` solo se presenta confirmado si ambas filas se actualizaron con
  `count: 1`; fallos, conteos cero y transacciones fallidas producen
  `AMBIGUOUS/EXTERNAL_OUTCOME_UNPERSISTED` y no un falso SENT.
- `SENDING` incorpora `claimedAt` y `leaseExpiresAt`. Un claim vencido pasa
  de forma transaccional a `AMBIGUOUS` con `SEND_LEASE_EXPIRED`; no se reenvía
  automáticamente ante una confirmación externa desconocida.
- El proveedor de log ya no registra URL, fragmento, token ni hash. Las
  consultas del barrido reciben `tenantId + storeId + cartId`, y
  `hasActiveToken` exige tenant, tienda y relación del carrito.
- Se prepararon pruebas unitarias y PostgreSQL. No se ejecutaron migraciones,
  seeds, bases de datos, builds ni tests en esta sesión.

## 2026-12-04 — B5.4b-R2: infraestructura de email y despacho de recuperación

> Esta entrada describe el estado inicial de R2. El contrato de resultados,
> los estados `AMBIGUOUS`/`BLOCKED` y la serialización consentimiento/despacho
> se actualizaron en la entrada superior de la misma fecha.

### Alcance

- Se implementó la infraestructura de email transaccional independiente del
  proveedor y el despacho de `NotificationLog` con reclamo atómico. **No hay
  proveedor real, envío efectivo, scheduler, reintentos ni webhooks**: el
  adaptador real queda para R3 y la elección de proveedor requiere aprobación.
- La migración `20261202180000_recovery_attempts` se actualizó (enum `SENDING`,
  `SENT` de intento, unicidad `(attemptId, type)` e índice de estado) y sigue
  **sin ejecutarse**. No hubo conexiones a PostgreSQL ni escrituras en
  DEV/TEST/producción; tampoco migraciones, seeds ni E2E.
- Se reutilizan los tokens de recuperación existentes: 256 bits, solo hash
  SHA-256 persistido, vencimiento de 24 h, un solo uso, validación por tenant y
  carrito, y consumo atómico. No se agregaron tokens ni modelos nuevos.

### Funcionalidades

- `email-port.ts`: contrato `EmailProvider`/`EmailMessage`/`EmailSendResult`
  (`SENT`, `SIMULATED`, `FAILED`, `SKIPPED`), códigos de error normalizados y
  `sanitizeEmailError`; ningún mensaje del proveedor se propaga.
- `mock-provider.ts`: solo se habilita con `EMAIL_PROVIDER=mock` en
  `development`/`test`; devuelve `SIMULATED`, nunca `SENT`, y registra únicamente
  el dominio del destinatario.
- `unconfigured-provider.ts` y `email-factory.ts`: sin proveedor devuelven
  `SKIPPED/NOT_CONFIGURED`; en producción o con `NODE_ENV` distinto de
  development/test el mock falla cerrado como `none`.
- `recovery-email.ts`: plantilla de texto y HTML que reutiliza
  `RecoveryEmailInput`/`buildRecoveryUrl`; el token viaja solo en el fragmento
  del enlace, el nombre de tienda se escapa y la clave de idempotencia no
  contiene el token.
- `notification-dispatch.ts` y `notification-dispatch-repository.ts`: reclamo
  `PENDING → SENDING` acotado por `id + tenantId + cartId + attemptId`;
  `SENT` solo se persiste con confirmación del proveedor, `SIMULATED` no
  actualiza el intento, `FAILED` guarda el código sanitizado y la falta de
  proveedor vuelve a `PENDING/NO_PROVIDER`. Un segundo despachador no envía.
- `config/env.ts` y `.env.example`: `EMAIL_PROVIDER` (`none`/`mock`),
  `EMAIL_FROM` y `EMAIL_REPLY_TO`, sin secretos ni claves de API.
- Admin: tipos y etiquetas para `SENDING` y `SENT` en intentos y notificaciones.

### Archivos

- Nuevos: `apps/api/src/modules/notifications/email-port.ts`,
  `mock-provider.ts`, `unconfigured-provider.ts`, `email-factory.ts`,
  `recovery-email.ts`; `apps/api/src/modules/abandoned/notification-dispatch.ts`
  y `notification-dispatch-repository.ts`;
  `apps/api/tests/email-provider-unit.test.ts`,
  `apps/api/tests/notification-dispatch-unit.test.ts`,
  `apps/api/tests/notification-dispatch-repository-unit.test.ts`;
  `docs/EMAIL_PROVIDERS.md`.
- Modificados: `apps/api/src/modules/notifications/index.ts`,
  `apps/api/src/config/env.ts`, `.env.example`, `prisma/schema.prisma`,
  `prisma/migrations/20261202180000_recovery_attempts/migration.sql`,
  `apps/admin/src/lib/resources.ts`, `apps/admin/src/pages/AbandonedPage.tsx`,
  `docs/DECISIONS.md` (D46), `docs/PROGRESS.md`, `docs/BACKLOG.md` y
  `docs/ROADMAP.md`.

### Comandos y resultados reales

- Tests nuevos sin DB:
  `npx vitest run tests/email-provider-unit.test.ts tests/notification-dispatch-unit.test.ts tests/notification-dispatch-repository-unit.test.ts`
  → **41/41** en verde (25 + 8 + 8).
- Regresión focalizada (10 archivos: email, despacho, repositorio, intentos,
  tokens, barrido, recovery, notificaciones y errores Prisma) → **121/121** en
  verde.
- Suite API completa: **368 passed / 242 skipped**, 31 archivos en verde y 15
  suites fallidas **únicamente** porque requieren PostgreSQL
  (`Tests requieren Postgres en marcha`). No se levantó base ni se relajó la
  guarda de `TEST_DATABASE_URL`.
- `npm run test -w apps/admin` → **106/106** (17 archivos);
  `npm run test -w packages/validation` → **62/62**.
- `npm run typecheck -w apps/api`, `-w apps/admin` y `-w packages/validation`:
  limpios. `npx prisma validate` y `npx prisma generate`: correctos, sin
  conexión a base.
- `npx prettier --check` sobre los TS y el documento nuevos: conforme.
  `git diff --check`: exit 0, solo avisos LF→CRLF de Git.
- No se ejecutaron migraciones, seeds, suites PostgreSQL ni E2E. No se
  modificaron `TEST_DATABASE_URL` ni la migración de B8.1-R2.

### Pendientes y riesgos

- Elegir y contratar proveedor real (recomendación en `docs/EMAIL_PROVIDERS.md`),
  verificar dominio y SPF/DKIM/DMARC, y guardar la clave como secreto.
- Aplicar la migración en una ventana autorizada y verificar en PostgreSQL el
  claim concurrente, el índice parcial, las FKs compuestas y el rollback.
- Definir política para un claim que quede en `SENDING` (sin scheduler ni
  reintentos todavía), webhooks de rebotes/quejas y alertas operativas.
- SendGrid: precios oficiales no verificables desde su página dinámica; quedan
  marcados como pendientes en la comparación.

## 2026-12-04 — Corrección de integridad de B5.4b-R1

### Alcance

- Se endureció B5.4b-R1 sin ampliar su alcance funcional: no hay proveedor real
  de email, envío, scheduler, reintentos, webhooks ni tokens nuevos. La
  migración sigue creada y **no ejecutada**; no hubo conexiones a PostgreSQL ni
  escrituras en DEV/TEST/producción.
- Integridad compuesta en base: `carts(id, tenantId)` y
  `recovery_attempts(id, cartId, tenantId)` como destinos únicos; las FKs de
  `RecoveryAttempt` y `NotificationLog` ahora incluyen tenant y carrito, de modo
  que la base rechaza combinaciones cruzadas entre tenants, carritos e intentos.
- El consentimiento se resuelve dentro de la misma transacción que crea el
  intento y la notificación. Ausencia de contacto, JSON inválido,
  `recoveryOptIn !== true` o revocación producen `MISSING` (falla cerrado) y un
  intento `BLOCKED` / `NO_CONSENT` sin `NotificationLog`.
- Solo el P2002 del índice parcial `recovery_attempts_one_pending_per_cart` se
  traduce a `409 RECOVERY_ATTEMPT_EXISTS`. Un P2002 ambiguo sobre `cartId` o de
  otra restricción se propaga sin ocultarse.
- Se mantiene la atomicidad intento + notificación: si falla el INSERT de la
  notificación, la transacción no devuelve un intento exitoso.

### Archivos

- `prisma/schema.prisma` y
  `prisma/migrations/20261202180000_recovery_attempts/migration.sql`:
  índices únicos compuestos y FKs compuestas.
- `apps/api/src/lib/prisma-errors.ts`: detección específica del índice parcial.
- `apps/api/src/modules/abandoned/recovery.ts` y `recovery-repository.ts`:
  consentimiento dentro de la transacción y traducción acotada de P2002.
- `apps/api/tests/recovery-attempts-unit.test.ts`,
  `apps/api/tests/prisma-errors-unit.test.ts` y
  `apps/api/tests/recovery-repository-unit.test.ts` (nuevo).

### Comandos y resultados reales

- Tests focalizados: `npx vitest run` sobre
  `tests/recovery-attempts-unit.test.ts`,
  `tests/recovery-repository-unit.test.ts` y
  `tests/prisma-errors-unit.test.ts`: **34/34** en verde.
- `npx vitest run` focalizado con `abandoned-list-unit`, `abandoned-scan` y
  `recovery`: **75/75** en verde (6 archivos).
- `npm run typecheck -w apps/api`, `-w apps/admin` y `-w packages/validation`:
  limpios.
- `npx prisma validate` y `npx prisma generate`: schema válido y cliente
  regenerado; sin conexión a base.
- `npx prettier --check` sobre los TS modificados: conforme.
  `git diff --check`: sin errores (solo avisos LF→CRLF de Git).
- No se ejecutaron migraciones, seeds, suites PostgreSQL ni E2E.

### Pendientes

- Aplicar la migración en una ventana autorizada y verificar en PostgreSQL las
  FKs compuestas, el índice parcial, el rollback intento + notificación y la
  carrera concurrente.
- E2E del panel `/abandonados`, proveedor real de email y scheduler/reintentos
  de R2/R3.

## 2026-12-02 — B5.4b-R1: trazabilidad y recuperación de carritos abandonados

### Alcance

- Se implementó B5.4b-R1: registro trazable de intentos manuales de
  recuperación, historial por carrito, control de consentimiento y una
  interfaz operativa en `/abandonados`. R1 no envía emails reales, no tiene
  scheduler ni proveedor transaccional.
- Se crearon los modelos `RecoveryAttempt` y `NotificationLog` y una migración
  aditiva nueva. La migración **no se ejecutó**; no hubo conexiones a DEV, TEST
  ni producción, ni seeds, ni escrituras en bases.
- Se preservó todo el trabajo local previo sin commit. No se hicieron commits ni
  push y no se modificó el archivo raíz `{`.

### Funcionalidades

- `POST /api/v1/tenants/:tenantId/stores/:storeId/abandoned-carts/:cartId/recovery-attempts`:
  registra un intento manual. Exige OWNER/ADMIN, CSRF, `no-store` y carrito
  validado por `id + tenant + tienda`.
- `GET /api/v1/tenants/:tenantId/stores/:storeId/abandoned-carts/:cartId/recovery-attempts`:
  devuelve consentimiento actual, estado del carrito, total de intentos e
  historial con sus notificaciones (hasta los 100 más recientes). Exige
  OWNER/ADMIN y `no-store`.
- El intento manual solo se permite sobre carritos `ABANDONED`; un carrito
  convertido, vencido o activo responde `409 CART_NOT_RECOVERABLE`.
- Un carrito ajeno o inexistente responde `404 CART_NOT_FOUND` sin revelar datos
  de otro comercio.
- Se evita duplicar recuperos activos: el servicio verifica un `PENDING` previo y
  el índice único parcial `recovery_attempts_one_pending_per_cart` cierra la
  carrera entre operadores. El segundo intento responde
  `409 RECOVERY_ATTEMPT_EXISTS`.
- Consentimiento: se reutiliza `checkoutContactSchema` y solo
  `recoveryOptIn === true` habilita una notificación. Sin consentimiento vigente
  se registra un intento `BLOCKED` / `NO_CONSENT` y **no** se crea ninguna
  notificación.
- Con consentimiento se registra un intento `PENDING` / `PENDING_PROVIDER` y una
  `NotificationLog` `PENDING` con `provider = "none"` y
  `errorCode = "NO_PROVIDER"`. La UI lo muestra como pendiente, nunca como
  enviado.
- No se persisten ni se exponen tokens, hashes, email, teléfono ni
  identificadores de compradores. El identificador externo del proveedor queda
  nulo mientras no exista un envío real.
- UI `/abandonados`: botón “Historial” por carrito, panel de intentos y
  notificaciones, consentimiento vigente/no vigente, acción manual (incluido el
  intento bloqueado sin consentimiento), estados de carga/error/vacío, aviso de
  que no hay proveedor y diseño responsive. No se agregaron reenvíos ficticios.

### Modelos y migración

- `RecoveryAttempt`: tenant, carrito, actor opcional, estado, origen, resultado,
  fechas y relación con sus notificaciones. Estados `PENDING`, `BLOCKED`,
  `FAILED`; orígenes `MANUAL`, `SCAN`; resultados `PENDING_PROVIDER`,
  `NO_CONSENT`, `FAILED`.
- `NotificationLog`: tenant, carrito, intento, tipo `RECOVERY_EMAIL`, estado
  `PENDING`/`SIMULATED`/`SENT`/`FAILED`, proveedor, código de error sanitizado,
  identificador externo opcional y fechas.
- Migración creada: `prisma/migrations/20261202180000_recovery_attempts/`.
  Es aditiva y crea enums, tablas, índices, claves foráneas, un `CHECK` que solo
  admite las combinaciones estado/resultado de R1 y el índice único parcial de
  un solo `PENDING` por carrito.
- **La migración no fue ejecutada.** La base sigue sin estas tablas hasta que se
  autorice y aplique el incremento.

### Archivos

- Schema/migración: `prisma/schema.prisma`,
  `prisma/migrations/20261202180000_recovery_attempts/migration.sql` (nuevos
  modelos y migración).
- Backend: `apps/api/src/modules/abandoned/recovery.ts`,
  `recovery-repository.ts`, `controller.ts` y `routes.ts`.
- Validación: `packages/validation/src/index.ts`
  (`recoveryAttemptCreateSchema`).
- Admin: `apps/admin/src/pages/AbandonedPage.tsx`,
  `apps/admin/src/lib/resources.ts`.
- Tests: `apps/api/tests/recovery-attempts-unit.test.ts` (nuevo),
  `apps/admin/src/pages/AbandonedPage.test.tsx`.
- Documentación: `docs/PROGRESS.md`, `docs/BACKLOG.md`, `docs/ROADMAP.md`.
  `docs/DECISIONS.md` no cambió: no surgió una decisión arquitectónica nueva.

### Comandos y resultados reales

- `npx vitest run tests/recovery-attempts-unit.test.ts` en `apps/api`:
  **17/17** en verde. Cubre intento con consentimiento, bloqueo sin
  consentimiento, ausencia de contacto, duplicados, carrito ajeno, estado
  inválido, carrera `P2002`, fallo de persistencia, historial vacío/con datos,
  privacidad y roles.
- `npx vitest run tests/recovery-attempts-unit.test.ts
tests/abandoned-list-unit.test.ts tests/abandoned-scan.test.ts`:
  **42/42** en verde.
- `npm test -w packages/validation`: **62/62** en verde.
- `npx vitest run src/pages/AbandonedPage.test.tsx` en `apps/admin`:
  **17/17** en verde. `npm test -w apps/admin` completo: 17 archivos,
  **106/106** en verde.
- `npm run typecheck -w apps/api`, `-w apps/admin` y
  `-w packages/validation`: limpios.
- `npx prisma generate`: ejecutado para regenerar el cliente local; no abre
  conexiones. `npx prisma validate`: schema válido.
- `npx prettier --check` sobre los archivos del incremento: conforme tras
  formatear los 7 archivos que lo requerían. `git diff --check`: sin errores de
  whitespace; solo avisos de fin de línea LF→CRLF de Git.
- No se ejecutaron suites de integración PostgreSQL, migraciones, seeds ni E2E.

### Pendientes

- Aplicar la migración en una ventana autorizada y verificar claves foráneas,
  índice parcial y aislamiento real en PostgreSQL.
- Pruebas de integración: duplicado concurrente, transacción intento +
  notificación, carrito ajeno y consentimiento leído desde `contactJson`.
- E2E del panel `/abandonados` y del historial de recuperación.
- Proveedor real de email, scheduler/reintentos y transiciones a `SENT` quedan
  expresamente para R2/R3. `SIMULATED` no se usa en R1.
- Revisar índices con volúmenes reales; cualquier índice adicional debe ir en un
  incremento separado con migración.

## 2026-12-02 — B7.3f: reportes operativos por período

### Alcance

- Se implementó B7.3f: reportes de solo lectura por período para OWNER/ADMIN,
  con alcance por tenant y filtro opcional por tienda. No incluye ingresos,
  conversión, ticket promedio ni datos de compradores.
- Sin migraciones, seeds, escrituras ni conexiones a DEV/TEST/producción, sin
  dependencias nuevas y sin commits ni push. Se preservó el trabajo previo sin
  commit (B8.1-R1/R2, B5.3/B5.4a y el resto del árbol).

### Funcionalidades

- `GET /api/v1/tenants/:tenantId/reports/operations?from=&to=&storeId=`:
  reporte agregado del período solicitado.
- Validación compartida: `from`/`to` obligatorios como ISO-8601 con offset,
  `from` anterior a `to`, rango máximo de 90 días y `storeId` opcional no vacío.
  Un rango inválido responde `400 VALIDATION_ERROR`.
- La tienda se resuelve por `id + tenantId`; si no pertenece al comercio
  responde `404 STORE_NOT_FOUND`. Si se omite, el alcance es todo el tenant.
- Roles OWNER/ADMIN exclusivos; STAFF recibe `403 FORBIDDEN`. Todas las
  respuestas llevan `Cache-Control: no-store`.
- Pedidos: total y desglose por `OrderStatus` y `PaymentStatus`, filtrados por
  `createdAt`. Carritos: total y desglose por `CartStatus`, filtrados por
  `lastActivityAt`. Los totales se derivan de las mismas agregaciones (tres
  `groupBy` en paralelo), sin N+1.
- La respuesta incluye período, fecha de generación, alcance
  (`storeId`/`storeName`/`allStores`), resumen de pedidos y resumen de carritos.
  Todos los estados posibles aparecen con cero cuando no hay registros.
- No se devuelve `contactJson`, email, teléfono, `ownerKey` ni identificadores
  de compradores.
- UI `/reportes` para OWNER/ADMIN: selector de tienda (incluye “Todas las
  tiendas”), fechas desde/hasta con cálculo local a ISO, consulta/actualización,
  tarjetas de totales, desgloses por estado, estados de carga/error/vacío,
  validación de fechas y diseño responsive. Sin acciones ficticias.

### Contrato de respuesta

- `period: { from, to }` (ISO), `generatedAt` (ISO) y
  `scope: { storeId, storeName, allStores }`.
- `orders: { total, byStatus, byPaymentStatus }`.
- `carts: { total, byStatus }`.

### Archivos

- Backend: `apps/api/src/modules/reports/repository.ts`,
  `service.ts`, `controller.ts` y `routes.ts` (nuevos);
  `apps/api/src/app.ts`.
- Validación: `packages/validation/src/index.ts`
  (`operationsReportQuerySchema`, `REPORT_MAX_RANGE_DAYS`).
- Admin: `apps/admin/src/pages/ReportsPage.tsx` (nuevo),
  `apps/admin/src/lib/resources.ts`, `App.tsx` y `components/Layout.tsx`.
- Tests: `apps/api/tests/reports-unit.test.ts` (nuevo, unitario sin DB),
  `apps/admin/src/pages/ReportsPage.test.tsx` (nuevo),
  `packages/validation/tests/index.test.ts`.
- Documentación: `docs/PROGRESS.md`, `docs/BACKLOG.md`, `docs/ROADMAP.md`.

### Comandos y resultados reales

- `npx vitest run tests/reports-unit.test.ts` en `apps/api`: **10/10** en verde
  (alcance tenant/tienda, fechas, agregaciones, ceros, aislamiento, ausencia de
  datos personales y roles). El test usa dependencias simuladas y no abre
  conexiones ni escribe en bases.
- `npm test -w packages/validation`: **62/62** en verde, incluidos los casos de
  rango obligatorio, orden, límite de 90 días y tienda vacía.
- `npx vitest run src/pages/ReportsPage.test.tsx` en `apps/admin`: **10/10** en
  verde. `npm test -w apps/admin` completo: 17 archivos, **99/99** en verde.
- `npm run typecheck -w apps/api`, `-w apps/admin` y `-w packages/validation`:
  limpios.
- `npx prettier --check` sobre los archivos del incremento: conforme;
  `git diff --check`: sin errores (solo avisos de fin de línea de Git).
- No se ejecutaron las suites que requieren PostgreSQL ni el E2E.

### Pendientes

- Pruebas de integración PostgreSQL: agregaciones reales, aislamiento
  tenant/tienda, límites inclusivos del rango y tienda ajena.
- E2E del panel `/reportes` con el resto del flujo administrativo.
- Revisar el plan de consultas con volúmenes reales. Si hace falta un índice
  compuesto adicional, debe tratarse como un incremento separado con migración.
- B5.4b (recupero accionable), cupones/descuentos y el resto del panel comercial
  continúan pendientes.

## 2026-12-02 — B5.4a: listado y resumen operativo de carritos abandonados

### Alcance

- Se implementó B5.4a, el corte de solo lectura del panel de abandonados:
  listado paginado y resumen por tienda. No incluye acciones de recuperación,
  reenvíos, proveedor de email, scheduler ni modelos nuevos.
- Sin escrituras en DEV/TEST/producción, sin seeds, sin migraciones, sin
  conexiones a bases de datos, sin builds y sin commits ni push.
- B5.4 se divide: B5.4a (este incremento, métricas y listado) y B5.4b
  (seguimiento de intentos, notificaciones y acciones), todavía pendiente.

### Funcionalidades

- `GET /tenants/:tenantId/stores/:storeId/abandoned-carts`: listado paginado
  por `lastActivityAt` descendente (desempate por `id`), con filtro de estado y
  período ISO. Devuelve id, estado persistido, última actividad, cantidad total
  de artículos, estado/vencimiento del token de recupero y pedido asociado.
- `GET .../abandoned-carts/summary`: total abandonado, conteo por `CartStatus`,
  tokens vigentes/utilizados/vencidos y carritos con al menos un pedido. Las
  agregaciones se resuelven con `groupBy`/`count` y consultas por lote, sin N+1.
- Ambos endpoints exigen OWNER/ADMIN, validan la tienda por `id + tenantId`
  (404 `STORE_NOT_FOUND` si es ajena) y responden con `Cache-Control: no-store`.
- El listado nunca devuelve token, hash, email, teléfono ni `contactJson`. El
  token se representa solo por estado (`ACTIVE`/`USED`/`EXPIRED`/`NONE`) y
  fecha de vencimiento; el pedido solo por id y estado.
- `/abandonados` conserva el selector de tienda y el botón de barrido B5.3;
  agrega indicadores, tabla responsive, filtros de estado/período, paginación,
  refresco y estados de carga, vacío y error. Sin botones de acción ficticios.

### Contrato y decisiones

- El panel usa el `status` persistido por el barrido; no decide por su cuenta si
  un carrito está abandonado ni reconstruye historia que el schema no guarda.
- Los indicadores son exclusivamente operativos: no hay ingresos, conversión ni
  valores comerciales. Tampoco se muestran datos de contacto en esta versión.
- No se agregan `RecoveryAttempt`, `NotificationLog`, proveedor de email ni
  scheduler; quedan para B5.4b junto con las acciones de recuperación.
- `cartsWithOrders` cuenta carritos de la tienda con al menos un pedido; el
  schema actual no registra si ese pedido provino de un abandono.

### Archivos

- Backend: `apps/api/src/modules/abandoned/listing.ts` (nuevo),
  `apps/api/src/modules/abandoned/repository.ts` (nuevo),
  `apps/api/src/modules/abandoned/controller.ts`,
  `apps/api/src/modules/abandoned/routes.ts`.
- Validación: `packages/validation/src/index.ts` (`abandonedCartQuerySchema`).
- Admin: `apps/admin/src/pages/AbandonedPage.tsx`,
  `apps/admin/src/lib/resources.ts`.
- Tests: `apps/api/tests/abandoned-list-unit.test.ts` (nuevo, unitario sin DB),
  `apps/admin/src/pages/AbandonedPage.test.tsx`,
  `packages/validation/tests/index.test.ts`.
- Documentación: `docs/PROGRESS.md`, `docs/BACKLOG.md`, `docs/ROADMAP.md`.

### Comandos y resultados reales

- `npx vitest run tests/abandoned-list-unit.test.ts tests/abandoned-scan.test.ts tests/abandon-token.test.ts`
  en `apps/api`: 3 archivos, **41/41** tests en verde.
- `npx vitest run src/pages/AbandonedPage.test.tsx` en `apps/admin`: 1 archivo,
  **10/10** tests en verde. `npm test -w apps/admin` completo: 16 archivos,
  **89/89** en verde.
- `npx vitest run tests/index.test.ts` en `packages/validation`: **57/57** en
  verde (incluye los casos nuevos de `abandonedCartQuerySchema`).
- `npm run typecheck -w apps/api`, `-w apps/admin` y `-w packages/validation`:
  limpios.
- `npx prettier --check` sobre los archivos modificados: conforme;
  `git diff --check`: sin errores (solo avisos de fin de línea de Git).
- No se ejecutaron las suites que requieren PostgreSQL ni el E2E.

### Pendientes

- Pruebas de integración PostgreSQL del listado/resumen (aislamiento
  tenant/tienda, agregaciones reales, tokens vencidos y pedidos asociados) y E2E
  del panel.
- B5.4b: `RecoveryAttempt` + `NotificationLog`, acciones de recuperación con
  consentimiento, proveedor real de email y scheduler.
- Migración 17 y el árbol de trabajo siguen sin commit, como se solicitó.

## 2026-12-02 — B8.1-R2: recuperación de OWNER atómica

### Cambios

- `ensureTenantOwner()` ahora permite ejecutar una operación adicional dentro
  de su misma transacción y bloqueo de tenant. La recuperación manual valida
  al OWNER y, sin liberar el bloqueo, actualiza la contraseña, asegura la
  tienda y registra la auditoría.
- `prisma/seed.ts` asegura la tienda dentro de la transacción de tenant,
  usuario y OWNER. Un fallo revierte el conjunto; el reintento usa upserts y
  permanece idempotente.
- La normalización de email (`trim` + minúsculas) se comparte entre el
  repositorio y la recuperación manual.
- Tests escritos en `apps/api/tests/membership-owner-invariant.test.ts`: espera
  de una recuperación mientras transfiere el OWNER; rollback ante una
  operación de actualización de contraseña que falla con P2025 porque apunta
  a un usuario inexistente (no simula que falle una escritura de contraseña
  sobre un usuario existente); un fallo de tienda inyectado y una FK inválida
  en auditoría; emails normalizados; seed fallido y reintento repetido sin
  duplicados. Los escenarios de locking, transacción e índice requieren
  PostgreSQL; el fallo de tienda se inyecta con un doble y no demuestra un
  error real del motor al escribir `Store`.
- Nuevos módulos: `apps/api/src/lib/normalize-email.ts`,
  `apps/api/src/modules/tenants/owner-recovery.ts` y
  `apps/api/src/modules/tenants/seed-tenant.ts`.

### Verificación y pendientes

- No ejecutados: tests, typecheck, builds, migraciones, seeds, consultas ni
  conexiones a bases de datos.
- La prueba de concurrencia correlaciona el PID capturado en la transacción de
  transferencia con `pg_blocking_pids()` y filtra además por la consulta de
  lock del tenant; sondea por hasta 1 segundo y drena ambas promesas con
  `Promise.allSettled`. El adaptador/repo no expone el PID de recuperación
  antes del `FOR UPDATE`, por lo que la prueba no identifica su PID
  independientemente; solo inicia esa recuperación como waiter. Aún requiere
  ejecutarse en PostgreSQL antes de considerar R2 verificado.

## 2026-12-02 — Correcciones focalizadas F1–F7 de B8.1-R2

- `isOwnerMembershipViolation()` conserva clasificación estricta: un `P2002`
  con `target: ['tenantId']` no prueba el índice parcial. Los duplicados de
  membresía se reconocen por el nombre de la restricción o el par de columnas;
  errores ambiguos/no-P2002 no se traducen a conflicto de OWNER.
- `ensureTenantOwner()` busca identidades por email normalizado en PostgreSQL.
  Reutiliza emails históricos con mayúsculas/espacios sin reescribirlos y
  aborta de forma segura si hay varias coincidencias. El modo diagnóstico de
  `ensure-owner.ts` usa el mismo lookup.
- `seedTenantWithOwner()` actualiza el nombre configurado del tenant, luego de
  validar al OWNER y en la misma transacción que usuario, membresía y tienda.
- Se agregaron/corrigieron pruebas para la traducción P2002, emails históricos
  y duplicados normalizados, cambio del nombre del tenant, creación directa
  con `ensureTenantOwner()` y recuperaciones concurrentes.
- No se ejecutaron tests ni typecheck; las pruebas de integración requieren
  PostgreSQL con la migración R2 aplicada. Solo queda autorizada la comprobación
  de formato Prettier `--check`.

## 2026-12-02 — Corrección final H1/H2 de B8.1-R2

- H1: la prueba de concurrencia inspecciona el `PromiseSettledResult` de
  recuperación mediante `status` y `reason`; también espera la señal de lock o
  el fallo temprano de transferencia y drena las tareas antes de propagar
  errores.
- H2: login, registro y alta de miembros normalizan el email con
  `normalizeEmail()` y consultan identidades históricas sin reescribirlas.
  Ambigüedad: registro devuelve `EMAIL_IDENTITY_AMBIGUOUS`, login conserva la
  respuesta genérica `INVALID_CREDENTIALS` y alta de miembros devuelve
  `EMAIL_IDENTITY_AMBIGUOUS`; las pruebas comprueban que no se alteren usuarios,
  hashes, sesiones, membresías ni auditoría en esos casos. El P2002 de email
  durante un registro concurrente conserva `EMAIL_TAKEN`.
- Tests agregados: integración PostgreSQL en `auth.test.ts` y `tenants.test.ts`
  para login/registro/alta de miembros, emails históricos, ambigüedad y carrera
  de registros; tests unitarios mockeados en `membership-unit.test.ts` para
  normalización/ambigüedad de `addMember`; el test H1 también requiere
  PostgreSQL y el índice R2.
- Verificación final: `membership-unit.test.ts` + `prisma-errors-unit.test.ts`,
  33/33 tests unitarios mockeados; `npm run typecheck -w apps/api` y Prettier
  `--check` sobre TypeScript modificado pasaron. Las integraciones
  `auth.test.ts`, `tenants.test.ts` y `membership-owner-invariant.test.ts` no
  se ejecutaron porque requieren PostgreSQL.
- Límite: la unicidad DB sigue siendo exacta. La aplicación normaliza antes de
  crear y el índice existente serializa registros canónicos; no se puede
  bloquear una variante histórica insertada por un escritor externo en paralelo
  sin una restricción/índice funcional y una migración no autorizada. Las
  búsquedas posteriores detectan y rechazan ese estado.
- No se ejecutaron builds, migraciones, seeds ni conexiones a bases de datos.

## 2026-12-02 (sesión 53) — B8.1-R2: unicidad estructural de OWNER

### Alcance

- Se implementó B8.1-R2: el invariante "un solo OWNER por tenant" pasa a estar
  garantizado por PostgreSQL (índice único parcial) y por todos los caminos de
  creación, recuperación y modificación de membresías.
- Sin escrituras en DEV/TEST/producción, sin seeds, sin migraciones ejecutadas,
  sin conexión a bases, sin builds/typecheck/tests, sin Docker y sin commits ni
  push.
- La migración nueva quedó creada en el repo para aplicarse en una sesión con
  base autorizada.

### Funcionalidades

- Migración aditiva `20261202120000_membership_single_owner`: índice único
  parcial `memberships_one_owner_per_tenant` sobre
  `("tenantId") WHERE "role" = 'OWNER'`. Aborta con un mensaje explícito si
  existen tenants con más de un OWNER y no hace backfill.
- `assignable` de roles: `AssignableMembershipRole = Exclude<Role, 'OWNER'>`.
  `createMembership` y `updateMembershipRole` lo aplican por tipo y en runtime.
- `ensureOwnerMembership` transaccional con `FOR UPDATE` sobre el tenant:
  idempotente con el mismo dueño, `DuplicateOwnerError` si el dueño es otro y
  promoción/creación solo cuando el tenant no tiene OWNER.
- `prisma/seed.ts`: un seed repetido no crea otro OWNER; un comercio con otro
  dueño termina con mensaje claro y código 1 sin crear un segundo dueño.
- `scripts/ensure-owner.ts`: diagnostica el OWNER actual, se niega a escribir si
  el comercio pertenece a otro usuario y recién actualiza la contraseña cuando
  la propiedad quedó verificada.
- `lib/prisma-errors.ts`: traducción centralizada de P2002 (índice de OWNER vs.
  miembro duplicado). Contratos HTTP sin cambios.
- Transferencia R1 conservada: transacción única, `FOR UPDATE`, auditoría
  crítica adentro, rollback ante fallo y conteo de OWNER como guarda previa.

### Archivos

- Backend: `apps/api/src/lib/membership-invariants.ts` (nuevo),
  `apps/api/src/lib/prisma-errors.ts` (nuevo),
  `apps/api/src/modules/tenants/{repository,service}.ts`,
  `apps/api/src/modules/identity/repository.ts`.
- Base: `prisma/migrations/20261202120000_membership_single_owner/migration.sql`
  (nueva), `prisma/schema.prisma` (solo comentario del invariante).
- Scripts: `prisma/seed.ts`, `scripts/ensure-owner.ts`.
- Tests escritos (no ejecutados): `apps/api/tests/prisma-errors-unit.test.ts`
  (nuevo), `apps/api/tests/membership-owner-invariant.test.ts` (nuevo, requiere
  Postgres con la migración), `apps/api/tests/membership-unit.test.ts`,
  `apps/api/tests/helpers.ts`.
- Documentación: `docs/DECISIONS.md` (D45), `docs/ROADMAP.md`,
  `docs/BACKLOG.md`, este archivo.

### Decisiones

- El índice es la garantía de "como máximo un OWNER"; "al menos un OWNER" queda
  fuera de R2 y se documenta como candidato B8.1-R3 (D45).
- No se hace backfill de duplicados: la migración se detiene y el caso se
  resuelve con una transferencia explícita.
- `ensureOwnerMembership` puede promover un ADMIN/STAFF existente a OWNER solo
  si el tenant no tiene dueño; nunca reemplaza a un OWNER existente.

### Verificación

- `npx prettier --check` ejecutado sobre los archivos de código modificados:
  **pasa** (se corrigió el formato con `--write` y se repitió el check). Los
  `.md` y el SQL de migración no se reformatearon: el check de Markdown ya
  fallaba en `HEAD` (deuda previa) y Prettier no tiene parser para SQL/Prisma.
- **No ejecutado** por restricción de la sesión: migraciones, seeds, tests,
  typecheck, builds, Docker y cualquier conexión/escritura a bases de datos.
- Los tests de integración nuevos detectan la ausencia del índice y fallan con
  un mensaje explícito que indica aplicar la migración.

### Pendientes / deuda

- Aplicar `20261202120000_membership_single_owner` en TEST/DEV antes de correr
  `membership-owner-invariant.test.ts`; revisar el estado de `_prisma_migrations`.
- Decidir B8.1-R3 ("al menos un OWNER") según D45.
- Re-verificar la suite de aislamiento (E2E 9) y la transferencia R1 en el TEST
  aislado, incluida la auditoría.

### Próxima tarea concreta

Aplicar la migración en la base de pruebas, correr
`membership-owner-invariant.test.ts` y `tenants.test.ts`, y luego
`npm run typecheck` (el formato ya quedó verificado con Prettier).

## 2026-12-01 (sesión 52) — Cierre de B5.3 y B8.1 resto (código)

### Alcance

- Se cerraron las inconsistencias de B5.3 y se integró el barrido en el panel.
- Se implementó el resto de B8.1: transferencia de propiedad y exportación CSV
  de auditoría, sin migraciones ni cambios de schema.
- Sin escrituras en DEV/TEST/producción, sin seeds/backfills, sin despliegues,
  sin cambios de `.env`/secretos y sin commits ni push.
- No se ejecutaron tests, typecheck, builds ni instalaciones: los tests quedan
  escritos y la verificación pendiente por restricción de la sesión.

### Funcionalidades

- B5.3 corregido:
  - `AUTH_REQUIRED` responde `recovered: false` (antes decía `true`).
  - Revivir un carrito de usuario que ya tiene otro `ACTIVE` captura `P2002` y
    responde `UNAVAILABLE`, sin 500 ni carrito pisado.
  - `/recuperar` navega al carrito aunque falle la relectura local; un fallo de
    `revalidate` ya no se muestra como error del enlace.
  - Panel `/abandonados` (OWNER/ADMIN, ítem de navegación `manageOnly`): selector
    de tienda, botón de escaneo, resumen real del servidor, aviso de proveedor
    ausente y estados de error/carga. No lista carritos ni inventa métricas.
- B8.1 resto:
  - `POST /tenants/:tenantId/memberships/:membershipId/ownership`: el OWNER
    actual cede la propiedad a un `ADMIN` del comercio confirmando el email. El
    intercambio es atómico, deja un solo `OWNER`, audita
    `membership.ownership_transferred` y responde 404/422/409 según el caso.
  - `membershipCreateSchema` ya no acepta `OWNER`: la única vía de propiedad es
    la transferencia explícita.
  - Página `/equipo`: botón “Transferir propiedad” en filas `ADMIN`, formulario
    con email de confirmación y `window.confirm`.
  - `GET /tenants/:tenantId/audit/export`: CSV con los filtros del listado, tope
    5000, BOM, fechas ISO, escape de fórmulas, `no-store` y cabeceras
    `X-Export-Rows`/`X-Export-Truncated`; audita `audit.exported`.
  - Página `/auditoria`: botón “Exportar CSV”, descarga real y aviso de
    truncamiento.
  - `apps/api/src/lib/csv.ts` comparte `csvCell` con la exportación de pedidos.

### Archivos

- Backend: `apps/api/src/lib/csv.ts`,
  `apps/api/src/modules/audit/{repository,service,controller,routes}.ts`,
  `apps/api/src/modules/tenants/{repository,service,controller,routes}.ts`,
  `apps/api/src/modules/admin-orders/service.ts`,
  `apps/api/src/modules/storefront/{recovery-service,cart-controller}.ts`.
- Validación: `packages/validation/src/index.ts`
  (`membershipOwnershipTransferSchema`, `auditLogExportQuerySchema`,
  `membershipCreateSchema` sin `OWNER`).
- Admin: `apps/admin/src/App.tsx`, `components/Layout.tsx`,
  `lib/resources.ts`, `lib/audit-display.ts`, `pages/AbandonedPage.tsx`,
  `pages/TeamPage.tsx`, `pages/AuditPage.tsx`.
- Storefront: `apps/storefront/src/pages/RecoveryPage.tsx`.
- Tests escritos (no ejecutados): `apps/api/tests/membership-unit.test.ts`,
  `apps/api/tests/tenants.test.ts`, `apps/api/tests/audit-unit.test.ts`,
  `apps/api/tests/recovery.test.ts`, `packages/validation/tests/index.test.ts`,
  `apps/admin/src/pages/AbandonedPage.test.tsx`,
  `apps/admin/src/pages/TeamPage.test.tsx`,
  `apps/admin/src/pages/AuditPage.test.tsx`,
  `apps/storefront/src/pages/RecoveryPage.test.tsx`.
- Documentación: `docs/DECISIONS.md` (D44), `docs/BACKLOG.md`,
  `docs/ROADMAP.md`, este archivo.

### Decisiones

- La propiedad se transfiere solo a un `ADMIN` existente y con confirmación por
  email; no se crea un `OWNER` por invitación.
- La exportación de auditoría replica el patrón de pedidos: límite 5000,
  truncamiento explícito y auditoría del evento.
- El barrido de abandonados queda como acción manual del panel; el scheduler y
  las métricas/listado siguen en B5.4 (requieren modelos nuevos/migración).

### Verificación pendiente

- `npm run typecheck` y `npx prettier --check` sobre lo modificado.
- API: `membership-unit`, `tenants`, `audit-unit`, `recovery`,
  `abandoned-scan`, `abandon-token`; validación; admin (`AbandonedPage`,
  `TeamPage`, `AuditPage`); storefront (`RecoveryPage`, `CheckoutPage`).
- Integración PostgreSQL de transferencia/exportación y E2E de navegador.

### Estado Git

- Rama `master`, HEAD `378a48e75d13eb5c2322c33dfd7e6393de9fd611` al iniciar.
- Sin commits ni push en esta sesión. Se preservan los artefactos no rastreados.
- No se tocó la migración 16 (sigue NO-GO) ni 16A.

### Revisión técnica estática posterior

- Se corrigió el recupero de carritos asociados a usuarios: ahora consume el
  token y reactiva el carrito dentro de la misma transacción, en vez de cambiar
  el estado fuera del reclamo. Esto evita reutilizaciones posteriores y conserva
  la protección P2002 contra otro carrito `ACTIVE`.
- Se reforzó el aislamiento del recupero comparando también el `tenantId`
  almacenado en `AbandonToken`, no solo el del carrito.
- El barrido volvió a comprobar el estado elegible al momento de marcar el
  carrito: tienda, tenant, líneas, checkout vigente y pedido no cancelado.
- Se endureció `csvCell` para neutralizar fórmulas con espacios iniciales o
  caracteres de control, además de los prefijos existentes.
- El adaptador de log usa `getEnv().NODE_ENV` para decidir si registra el
  enlace de recuperación; ya no trata una variable `NODE_ENV` ausente como
  desarrollo en el proveedor de logs.
- Se ampliaron las pruebas escritas con reutilización de token de usuario,
  descarga CSV normal/vacía/formula de auditoría y ejecución de
  `RecoveryPage` bajo StrictMode.
- La corrección y los tests nuevos no fueron ejecutados en esta tarea.

#### Remediación focalizada de seguridad CSV/logging

- Revisados y corregidos únicamente `apps/api/src/lib/csv.ts` y
  `apps/api/src/modules/notifications/log-provider.ts`.
- `csvCell` ahora neutraliza U+0000–U+001F, U+007F–U+009F, U+2028 y U+2029,
  conserva números negativos válidos y mantiene la protección de fórmulas.
- `LogNotificationProvider` ya no consulta `getEnv()`; solo muestra el enlace
  de recuperación con `NODE_ENV === 'development'`. Los entornos test,
  producción, ausente e inválido no registran el bearer.
- Agregados tests unitarios específicos de CSV y del proveedor de logs.
- Verificados localmente el 2026-12-01:
  - API unitarias focalizadas: 23/23 (csv, notification-log-provider,
    audit-unit).
  - `npm run typecheck -w apps/api`.
  - Prettier check de los archivos modificados.

#### Auditoría atómica B8.1-R1

- Implementada la transferencia de propiedad dentro de una única transacción.
- Las validaciones, los cambios de roles y la inserción de
  `membership.ownership_transferred` usan el mismo `Prisma.TransactionClient`.
- El repositorio de identidad acepta `PrismaClient | Prisma.TransactionClient`
  y permite pasar el cliente transaccional explícitamente a `insertAudit`.
- Un fallo al insertar la auditoría crítica propaga la excepción y hace rollback
  de la transferencia. `safeAudit` sigue reservado para eventos secundarios.
- Se eliminó el método antiguo `transferOwnership()` del repositorio de tenants,
  que podía abrir una transacción separada sin insertar la auditoría crítica.
- Las transferencias bloquean por fila el tenant durante el intercambio de roles.
- Tests unitarios/HTTP ampliados; no se ejecutaron en esta implementación.

#### Correcciones posteriores B8.1-R2

- El seed ahora delega la decisión de tenant/usuario/OWNER a una transacción
  que bloquea el tenant existente y verifica el OWNER antes de crear usuarios
  o modificar datos.
- La clasificación P2002 ya no trata cualquier `meta.target: ['tenantId']`
  como conflicto de OWNER. OWNER solo se identifica por el nombre real del
  índice o por un mensaje inequívoco que lo nombra.
- Se agregaron pruebas unitarias e integración para tenant nuevo, tenant con
  otro OWNER, seed idempotente y formatos P2002 ambiguos.

## 2026-11-30 (sesión 51) — B5.3 recupero de carritos abandonados (código)

### Alcance

- Incremento implementado: B5.3 parcial (recupero + detección/notificación).
- Sin migraciones, sin escrituras en DEV/TEST/producción, sin despliegues, sin
  cambios de `.env`/secretos y sin commits ni push.
- No se ejecutaron tests, typecheck, builds, instalaciones ni seeds: la
  verificación queda pendiente por restricción de la sesión.

### Funcionalidades

- `POST /public/stores/:storeSlug/cart/recover`: consume un `AbandonToken` de
  un solo uso (SHA-256, 24 h), valida tenant/tienda y reactiva el carrito. Un
  invitado sin sesión recibe una cookie nueva; con sesión, el carrito invitado
  se asigna al usuario si no tiene otro vigente. Un carrito de usuario sin
  sesión responde `AUTH_REQUIRED` sin exponer datos. Token vencido/usado/ajeno
  responde 410/409/404.
- Emisión de token: un nuevo enlace invalida los anteriores sin usar en la
  misma transacción.
- `POST /tenants/:tenantId/stores/:storeId/abandoned-carts/scan`: barrido
  operativo OWNER/ADMIN con CSRF y `no-store`. Marca `ABANDONED` los carritos
  `ACTIVE` inactivos con líneas, sin checkout vigente ni pedido no cancelado;
  umbral `CART_ABANDONED_AFTER_MINUTES` y lote máximo 100.
- Consentimiento `recoveryOptIn` en el paso CONTACT del checkout; sin `true` no
  se envía recordatorio. Se conserva al reanudar el checkout.
- `NotificationPort` + `LogNotificationProvider` sanitizado (sin proveedor real
  de email). El adaptador no simula un envío: devuelve `SKIPPED/NO_PROVIDER` y
  el barrido lo reporta como `skippedNoProvider`. Auditoría en `AuditLog` con
  `cart.abandoned` y `cart.recovery_notified`, sin token ni PII.
- Storefront: página `/recuperar` que lee el token del fragmento, lo envía por
  POST y navega al carrito; protección contra respuestas viejas del carrito.

### Archivos

- `packages/validation/src/index.ts`: `recoveryOptIn`, `cartRecoverSchema`,
  `abandonedScanSchema`.
- `apps/api/src/config/env.ts`, `.env.example`: `STOREFRONT_PUBLIC_URL`.
- `apps/api/src/modules/notifications/{port,log-provider,index}.ts`.
- `apps/api/src/modules/abandoned/{service,controller,routes}.ts`.
- `apps/api/src/modules/storefront/{cart-service,cart-repository,cart-controller,routes,recovery-service}.ts`.
- `apps/api/src/app.ts`: montaje del router de abandonados.
- `apps/storefront/src/pages/RecoveryPage.tsx`, `App.tsx`, `lib/api.ts`,
  `cart/CartContext.tsx`, `pages/CheckoutPage.tsx`.
- Tests escritos (no ejecutados): `apps/api/tests/recovery.test.ts`,
  `apps/api/tests/abandoned-scan.test.ts`, `apps/api/tests/abandon-token.test.ts`,
  `apps/storefront/src/pages/RecoveryPage.test.tsx`,
  `apps/storefront/src/pages/CheckoutPage.test.tsx`,
  `packages/validation/tests/index.test.ts`.
- Documentación: `docs/DECISIONS.md` (D43), `docs/BACKLOG.md`,
  `docs/ROADMAP.md`, este archivo.

### Decisiones

- Token de recupero en el fragmento (`#`) para que no llegue al servidor ni a
  logs; se envía por POST.
- Barrido sin scheduler: endpoint administrativo acotado, idempotente por token
  activo y estado `ABANDONED`.
- Sin `RecoveryAttempt`/`NotificationLog`: crear modelos exigiría migración, que
  sigue NO-GO. Se audita con `AuditLog`.
- El proveedor real de email queda detrás de `NotificationPort`; el adaptador de
  log no registra el enlace completo salvo en desarrollo (debug).

### Verificación pendiente

- `npm run typecheck`.
- `npx prettier --check` sobre los archivos modificados.
- `apps/api`: `recovery.test.ts`, `abandoned-scan.test.ts`,
  `abandon-token.test.ts`; `packages/validation`; `apps/storefront`:
  `RecoveryPage.test.tsx`, `CheckoutPage.test.tsx`, `CartPage.test.tsx`.
- Integración PostgreSQL (barrido, token, carreras) y E2E de navegador.
- Scheduler/ejecución periódica y proveedor transaccional real.

### Estado Git

- Rama `master`, HEAD `378a48e75d13eb5c2322c33dfd7e6393de9fd611` al iniciar.
- Sin commits ni push en esta sesión; los 11 artefactos no rastreados previos se
  preservan. No se tocó la migración 16 (sigue NO-GO) ni 16A.

## 2026-11-25 (sesión 50) — Migración 16 aplicada en DEV y smoke tests

### Alcance autorizado

- Ventana completa de DEV autorizada por el usuario: detener aplicaciones,
  backup y restauración de prueba, migración 16, verificación, arranque del
  código `89aa6f5` y smoke tests.
- Sin producción, sin TEST compartida, sin seeds, sin SQL de esquema, sin
  cambios de credenciales ni de `.env`.
- Sin commit nuevo: la documentación de esta sesión queda sin versionar.

### Ejecutado por fase

- **Fase 0 (identidad):** repositorio
  `C:\Users\pablovt\Desktop\proyectos\tienda_shopify`, rama `master`, HEAD
  `89aa6f565622441a635059da9947b4ce0b2e7b8f`; 0 staged, 0 unstaged y los 11
  artefactos no rastreados intactos. Base `ecommerce_saas_dev`, usuario
  `postgres`, sin recovery, puerto 5432; 15/15 migraciones aplicadas, 0
  incompletas/revertidas, 1 pendiente (`20261021130000_shipping_zones`),
  checksums 15/15 coincidentes, 23 tablas, 0 stock negativo, 0 configuraciones
  y 3 columnas legacy. Datos: 1 tenant, 1 store, 2 usuarios, 50 productos, 58
  variantes, 0 pedidos, 2 carritos, 0 checkouts, 50 movimientos y 91 auditorías.
- **Fase 1 (congelamiento):** `docker compose stop admin api storefront` con
  código 0. PostgreSQL quedó corriendo. `pg_stat_activity` sin conexiones
  ajenas antes ni después.
- **Fase 2 (backup):** `backups/ecommerce_saas_dev_pre16_20261125_143453.dump`,
  86.545 bytes, SHA-256
  `D36F5BC7F9ABDCD42D4A57CE0E5B635F05E70D10CE0BF28CB6942A82DB56B60D`. TOC
  legible con 23 tablas, 23 entradas `TABLE DATA` y 15 filas de
  `_prisma_migrations`.
- **Fase 3 (restauración de prueba):** base descartable
  `storevt_restore_verify_20261125_143453` restaurada con
  `pg_restore --exit-on-error --single-transaction --no-owner --no-privileges`
  (código 0). Resultado: 15/15 migraciones, 23 tablas, 0 incompletas/revertidas,
  0 stock negativo, 0 configuraciones, 3 columnas legacy, 0 tablas de zonas y
  conteos idénticos a DEV (`1|1|2|50|58|0|2|0|50|91`). Evidencia en
  `backups/verify_dev_pre16_20261125_143453.txt`. La base descartable se eliminó
  y no se reutilizó.
- **Fase 4 (preflight):** `prisma migrate status` con 16 migraciones
  encontradas, exactamente la 16 pendiente; checksums 15/15, esquema
  `23|3|0|0|0|0|0` (tablas, legacy, zonas, `fulfillmentType`, enum, stock
  negativo, configuraciones) y 0 conexiones ajenas.
- **Fase 5 (migración):** `npx prisma migrate deploy` aplicó
  `20261021130000_shipping_zones` con código 0 ("All migrations have been
  successfully applied").
- **Fase 6 (verificación):** `prisma migrate status` → "Database schema is up to
  date!"; 16/16 aplicadas, 0 incompletas/revertidas, 25 tablas,
  `shipping_zones` y `shipping_zone_methods` presentes, 0 columnas legacy, enum
  `FulfillmentType` presente, `fulfillmentType` nullable en `checkout_sessions`
  y `orders`, `freeShippingEnabled` NOT NULL con default `false`, constraint
  legacy eliminada, 0 stock negativo, 0 zonas/métodos y datos comerciales
  preservados (`1|1|2|50|58|0|2|0|50|91`). Checksums 16/16 coincidentes,
  incluida la 16 con SHA-256
  `3605CADBCC8D7E891389B037D3C41C2DF87B8DCC30778F15DD6BE72CFAAE1AE1`.
- **Fase 7 (arranque):** `docker compose up -d api admin storefront`; los tres
  contenedores quedaron `running|healthy` y PostgreSQL no se reinició. El
  cliente Prisma de la imagen ya contenía `ShippingZone` y `FulfillmentType`;
  no hizo falta regenerar ni modificar archivos.
- **Fase 8 (smoke tests):** 30/30 comprobaciones HTTP en verde:
  - Admin: login 200, `/auth/me` 200, tenant OWNER, tienda `tienda`, 50
    productos, detalle de producto, 50 movimientos, alertas (8 sin stock y 8
    bajo stock), resumen/listado de pedidos (0), auditoría y configuración de
    envíos inicial (0 zonas).
  - Envíos: configuración de retiro 200; envío gratis rechazado con 400; alta
    de zona `SMOKE-*` 201; cobertura `COVERED` con `local_delivery` a
    `1500.00`.
  - Storefront: tienda, catálogo, ficha con variante disponible (stock 20),
    carrito con subtotal `9999.00`.
  - Checkout: inicio 201, contacto, dirección con `fulfillment=delivery`,
    envío `local_delivery` (cobertura `COVERED`, `1500.00`), pago `cash`,
    REVIEW con subtotal `9999.00`, envío `1500.00` y total `11499.00`;
    transición inválida rechazada con 422; cancelación de checkout 200 y
    carrito vaciado 200.
  - No se creó pedido: el flujo disponible no permite aislarlo y limpiarlo sin
    dejar pedidos, reservas ni movimientos persistentes. Se omitió y se informa
    como pendiente de E2E.
- **Limpieza de datos de prueba:** se eliminaron por ID la zona/método, la
  configuración de envíos, el carrito y la sesión de checkout creados por las
  pruebas. Estado final: 2 carritos (los previos), 0 checkouts, 0 zonas, 0
  métodos, 0 configuraciones, 0 pedidos, 50 productos, 58 variantes y 0 stock
  negativo.
- **Datos persistentes inevitables:** `audit_log` pasó de 91 a 104 entradas por
  los inicios de sesión y las acciones de envíos de los smoke tests. No se
  borraron porque la auditoría es append-only. Las sesiones de login también
  quedan registradas.
- **Logs:** sin errores en API, admin ni storefront durante la ventana.

### Estado actual

- DEV: **16/16 migraciones, 25 tablas**, esquema 16 verificado, datos
  comerciales preservados y servicios `api`, `admin` y `storefront` activos y
  saludables con el código `89aa6f5`.
- Commit `89aa6f5` en `master`; sin cambios staged ni unstaged relacionados con
  la implementación. Los 11 artefactos no rastreados siguen intactos.
- Rollback: existe backup pre-16 restaurado y verificado; la migración no tiene
  `down.sql`, por lo que una reversión exige restaurar ese dump y volver al
  código `5b2f943`.

### Próxima tarea concreta

- Versionar esta documentación en un commit posterior (no autorizado en esta
  sesión).
- Cargar tarifas comerciales reales, definir zonas y ejecutar el E2E de compra
  completo, incluida la creación y confirmación de un pedido de prueba con
  alcance de limpieza definido.
- Aplicar la misma ventana a la TEST compartida de 5432 si se decide mantenerla
  alineada.

## 2026-11-25 (sesión 49) — Migración 16 aplicada y verificada en TEST aislado

### Alcance autorizado

- Solo entorno TEST aislado (`127.0.0.1:5433`, base `ecommerce_saas_test`,
  contenedor `tienda-saas-test-db-test-1`). No se tocó DEV, la TEST compartida
  de 5432 ni producción.
- Sin commits ni cambio de rama. La migración 16 y los archivos relacionados
  quedaron preparados en el índice Git.

### Ejecutado

- SHA-256 de `prisma/migrations/20261021130000_shipping_zones/migration.sql`
  verificado: `3605CADBCC8D7E891389B037D3C41C2DF87B8DCC30778F15DD6BE72CFAAE1AE1`;
  coincide con el valor acordado y el contenido no se modificó.
- Identidad confirmada antes de operar: `DATABASE_URL` apunta a
  `127.0.0.1:5433/ecommerce_saas_test` y `SELECT current_database()` devuelve
  `ecommerce_saas_test`.
- Backup pre-16 nuevo `ecommerce_saas_test_pre16_20261125_134857.dump`:
  71.856 bytes, SHA-256
  `1875766779379ED510AC9D851690632F20049395F14B847DC1E262447EAE8BD6`, TOC con
  23 entradas `TABLE DATA`. Restore en la base descartable
  `storevt_restore_verify_20261125_134857`: OK (15/15 migraciones, 23 tablas,
  0 configuraciones, 3 columnas legacy, 0 tablas de zonas, 0 stock negativo);
  la base descartable se eliminó. Evidencia en
  `uploads-test/db-backups/verify_20261125_134857.txt`.
- `npx prisma migrate status`: 16 migraciones encontradas, exactamente una
  pendiente (`20261021130000_shipping_zones`), sin incompletas ni revertidas.
- `npx prisma migrate deploy`: aplicó `20261021130000_shipping_zones` con
  código 0; salida "All migrations have been successfully applied."
- `node scripts/preflight-test-16.mjs --expect=16`: 13/13 comprobaciones OK
  (16/16 migraciones, 25 tablas, 0 incompletas, 0 revertidas, columnas legacy
  eliminadas, tablas de zonas presentes, `freeShippingEnabled` NOT NULL con
  default `false`, `fulfillmentType` nullable en sesiones y pedidos, enum
  `FulfillmentType` presente, constraint legacy eliminada).
- `npx vitest run tests/shipping-admin.test.ts tests/tenants.test.ts
--reporter=verbose` desde `apps/api`: 2 archivos y **22/22 pruebas** en verde
  contra TEST aislado.
- Tras las suites, el preflight 16 detectó residuos de fixture (1 zona y 2
  métodos) creados por el último test, porque la limpieza corre en
  `beforeEach`. Se eliminaron solo esas filas de prueba en TEST y el preflight
  final volvió a 16/16. No se modificaron pruebas para ocultar el hallazgo.
- `npx prisma migrate status` final: "Database schema is up to date!".

### Estado actual

- TEST aislado: **16/16 migraciones, 25 tablas**, 0 filas en
  `store_shipping_configs` y 0 zonas/métodos tras limpiar fixtures.
- DEV y la TEST compartida de 5432: sin cambios, 15/15.
- Migración 16 y archivos relacionados en el índice Git, **sin commit**.
- E2E de navegador, tarifas comerciales reales y despliegue a DEV/producción
  siguen pendientes.

### Próxima tarea concreta

Con autorización: commit del conjunto preparado, aplicar la migración 16 en
DEV y en la TEST compartida con el runbook, cargar tarifas reales y ejecutar el
E2E de navegador.

## 2026-11-25 (sesión 48) — TEST aislado levantado y backup 15/15 restaurado

### Alcance autorizado

- Solo preparación y restauración del entorno TEST aislado de
  `docker-compose.test.yml`.
- No se aplicó la migración 16, no se ejecutó `prisma migrate deploy`, no se
  ejecutaron pruebas HTTP y no se tocó DEV ni producción.

### Ejecutado

- Docker Desktop iniciado; daemon `29.8.2` disponible.
- Levantado únicamente `tienda-saas-test-db-test-1` (`postgres:16-alpine`) en
  `127.0.0.1:5433->5432/tcp`, estado `healthy`.
- Creado y conservado el volumen exclusivo `tienda-saas-test-pgdata`; no se
  eliminó al finalizar.
- Credencial TEST exclusiva generada y guardada en
  `uploads-test/test-db-credentials.txt`, ignorado por Git. No se modificó
  `.env` ni ninguna credencial de DEV.
- Identidad confirmada con `SELECT current_database()` antes de operar:
  `ecommerce_saas_test`.
- Backup `ecommerce_saas_test_20261021_221923.dump` verificado: 71.316 bytes y
  SHA-256 `58AFA7EAD9C2BC084A6F940E44A6D738F561F1ED880251824C22FAB8709C44D8`.
- Restauración real de prueba en `storevt_restore_verify_20261125_120746`:
  `pg_restore` OK, 23 entradas `TABLE DATA`, 15/15 migraciones, 23 tablas, 0
  configuraciones, 3 columnas legacy, 0 tablas de zonas y 0 stock negativo. La
  base descartable se eliminó después de comprobar.
- Restauración real en `ecommerce_saas_test`: `pg_restore --exit-on-error
--single-transaction --no-owner --no-privileges` terminó con código 0.
- Preflight `node scripts/preflight-test-16.mjs`: todas las comprobaciones en
  verde (15/15, 23 tablas, 0 incompletas, 0 revertidas, 0 filas en
  `store_shipping_configs`, columnas legacy presentes y tablas de zonas
  ausentes).

### Corrección menor

- `scripts/test-db-backup-verify.ps1` usaba el patrón de TOC
  `TABLE DATA public.` y `pg_restore -l` emite `TABLE DATA public <tabla>`. Se
  corrigió a `TABLE DATA public ` y se repitió la verificación. El backup nunca
  se modificó y la primera detención ocurrió antes de crear la base descartable.

### Estado actual

- Contenedor TEST aislado corriendo y saludable; volumen conservado.
- Base `ecommerce_saas_test` en 15/15 migraciones y 23 tablas.
- Migración 16 sigue sin seguimiento Git y sin aplicar.
- DEV y la TEST compartida de 5432 no fueron modificadas.
- Al iniciar Docker Desktop se reanudaron contenedores preexistentes con
  `restart: unless-stopped` (`tienda-saas-db-1` de DEV en 5432, admin y
  contenedores de otros proyectos). No se ejecutó ninguna operación contra
  ellos ni se modificó DEV.

### Próxima tarea concreta

Con autorización explícita: versionar la migración 16, crear un backup pre-16
nuevo del entorno aislado, aplicar `prisma migrate deploy`, ejecutar
`node scripts/preflight-test-16.mjs --expect=16` y luego las suites HTTP
`shipping-admin.test.ts` y `tenants.test.ts`.

## 2026-11-25 (sesión 47) — Entorno TEST aislado preparado para la migración 16

### Alcance

- Se preparó la validación de `20261021130000_shipping_zones` sin iniciar
  Docker, PostgreSQL ni WSL, y sin conectarse a ninguna base.
- No se modificaron la migración 16, `schema.prisma`, DEV, TEST ni producción.
  El SHA-256 de la migración sigue siendo
  `3605cadbcc8d7e891389b037d3c41c2df87b8dcc30778f15dd6be72cfaae1ae1`.
- ROADMAP y BACKLOG no cambian de estado: B7.2/B8.1 siguen con la integración
  PostgreSQL pendiente hasta ejecutar la ventana autorizada.

### Preparado

- `docker-compose.test.yml`: PostgreSQL 16 aislado en `127.0.0.1:5433`, volumen
  `tienda-saas-test-pgdata`, usuario `tienda_test` y base `ecommerce_saas_test`.
  Falla de forma explícita si falta `TEST_DB_PASSWORD`; no reutiliza puerto,
  volumen, usuario, base ni credenciales de DEV. Monta
  `uploads-test/db-backups` (ignorado por Git) para dumps y evidencia.
- `scripts/test-env.ps1`: exporta `DATABASE_URL` y `TEST_DATABASE_URL` a la
  sesión sin imprimir el secreto; rechaza contraseña `postgres`, puertos
  distintos de 5433, hosts no locales y bases distintas de la reservada.
- `scripts/preflight-test-16.mjs`: preflight de solo lectura y fail-closed.
  Comprueba identidad real (`current_database()`), 15/15 migraciones, 0
  incompletas/revertidas, 23 tablas, 0 filas en `store_shipping_configs`,
  columnas legacy presentes y tablas de zonas ausentes. Con `--expect=16`
  verifica 16/16, 25 tablas, columnas legacy eliminadas, tablas y enum nuevos,
  `fulfillmentType` nullable, constraint legacy eliminada y zonas/métodos vacíos.
- `scripts/test-db-backup-verify.ps1`: dump, SHA-256, TOC, restauración real en
  `storevt_restore_verify_<fecha>`, conteos 15/15/23/0 y limpieza de solo esa
  base. Sin `-Execute` solo simula; con error conserva la base para inspección.
- `docs/TEST_ENV_MIGRATION_16.md`: procedimiento completo (identidad de la
  conexión, restauración, preflight, migración, post-verificación, pruebas HTTP,
  rollback y evidencia). Estado explícito: preparado, no ejecutado.
- `.env.example`: documenta `TEST_DB_USER`, `TEST_DB_PASSWORD` y la URL TEST del
  puerto 5433 con placeholder, sin credenciales reales.
- Pruebas HTTP revisadas y ampliadas sin ejecutarlas:
  - `shipping-admin.test.ts`: STAFF recibe 403 en panel/cobertura/mutaciones,
    validación de la dirección mínima, zonas inactivas no cotizadas y edición de
    una zona de otra tienda/tenant devuelve 404.
  - `tenants.test.ts`: STAFF no puede listar el equipo, membresías de otro tenant
    devuelven 404, el OWNER no se elimina (422), rol OWNER rechazado en el borde
    (400), respuestas `no-store`, 401 sin sesión y 403 sin CSRF.
  - El guard D31/D30 no se modificó ni se debilitó.

### Comandos ejecutados y resultados reales

- `node --check scripts/preflight-test-16.mjs`: OK.
- `npm run typecheck`: OK en los 5 workspaces.
- `npx vitest run tests/membership-unit.test.ts
tests/shipping-coverage-unit.test.ts tests/shipping-settings.test.ts
tests/shipping-config.test.ts` en `apps/api`: 25/25.
- `npm test -w packages/validation`: 49/49.
- `npx prettier --check` sobre los archivos nuevos/modificados: conforme.
- Preflight sin `DATABASE_URL`, con la URL de DEV y con la base TEST en puerto
  5432: los tres casos fallan con código 1 y mensaje explícito, sin conectar.
- `scripts/test-env.ps1` sin contraseña: falla; con contraseña ficticia: exporta
  puerto 5433 y no imprime el secreto.
- `docker compose -f docker-compose.test.yml config --quiet`: falla sin
  `TEST_DB_PASSWORD`; con un valor ficticio valida y renderiza puerto 5433,
  volumen `tienda-saas-test-pgdata`. `config` no inicia servicios.
- `scripts/test-db-backup-verify.ps1` sin `-Execute`: modo simulación, sin
  efectos. Parseo sintáctico de ambos `.ps1`: OK.
- No se iniciaron contenedores, no se creó ninguna base, no se restauró ningún
  backup y no se ejecutó ninguna migración, seed ni suite HTTP.

### Verificaciones no ejecutadas

- Restauración real del backup 15/15 y preflight contra PostgreSQL.
- `prisma migrate deploy`, verificación post-16 y suites HTTP de B7.2/B8.1.
- Rollback por restauración.

Todas quedan bloqueadas hasta la autorización explícita de la ventana TEST.

### Bloqueos concretos

- La migración 16 sigue sin seguimiento Git y no debe aplicarse sin commit
  reproducible.
- No existe `down.sql`; la única recuperación es un backup verificado.
- El backup TEST existente fue validado por TOC/conteos, pero todavía no
  restaurado.
- Docker y PostgreSQL permanecen detenidos.

### Próxima tarea concreta

Solicitar autorización para iniciar `docker-compose.test.yml`, restaurar el
backup TEST 15/15 en el volumen aislado y ejecutar
`node scripts/preflight-test-16.mjs` antes de decidir la migración.

## 2026-11-23 (sesión 46) — Cobertura de envíos y gestión completa del equipo

### Alcance

- B7.4 sigue bloqueado por la migración `20261021130000_shipping_zones`; no se
  tocaron schema, migraciones, seeds ni bases de datos.
- Se completaron dos incrementos independientes que no requieren migración:
  prueba de cobertura de envíos en el panel (reutiliza la cotización real del
  checkout) y cierre de la gestión de equipo (cambio de rol y baja) con
  autorización por tenant y auditoría.

### Implementado

- **Cobertura de envíos (B7.2, sin migración).**
  - `shippingQuoteAddressSchema` en `packages/validation` valida solo
    provincia, ciudad y código postal; `shippingCoveragePreviewSchema` lo
    reutiliza. La dirección completa del checkout conserva su validación.
  - `getShippingQuote` valida la dirección con ese schema mínimo, sin cambiar
    ninguna regla de zonas, tarifas ni envío gratis (D39).
  - `GET /api/v1/tenants/:tenantId/stores/:storeId/shipping/coverage`
    (OWNER/ADMIN, solo lectura, sin CSRF) devuelve `coverage` y los métodos
    cotizados con etiqueta, total y `zoneId`. No persiste ni audita.
  - Todas las rutas de `shipping` llevan `Cache-Control: no-store`.
  - Panel `/envios`: formulario de provincia/ciudad/código postal, validación
    local mínima, descarte de respuestas viejas al cambiar de tienda y al
    guardar zonas, error visible y resultado con el nombre de la zona.
- **Gestión de equipo (B8.1).**
  - `membershipRoleUpdateSchema` admite ADMIN/STAFF; no transfiere la
    propiedad (OWNER).
  - Repositorio con alcance obligatorio por `tenantId`: listar, buscar,
    actualizar rol y borrar membresías. Las mutaciones usan `updateMany`/
    `deleteMany` y verifican la cantidad afectada.
  - Servicio: 404 si la membresía no pertenece al tenant; 422
    `MEMBERSHIP_OWNER_PROTECTED` para el OWNER; 422 `MEMBERSHIP_SELF_CHANGE`
    para la propia membresía; 409 `MEMBERSHIP_CONFLICT` si cambió durante la
    operación. Audita `membership.role_changed` y `membership.revoked`.
  - Rutas GET/POST/PATCH/DELETE con `no-store`; solo el OWNER muta, el ADMIN
    puede listar. `listMemberships` dejó de consultar Prisma en el controller.
  - Panel `/equipo`: selector de rol y botón "Quitar" con confirmación,
    errores por fila y sin acciones sobre el OWNER ni sobre uno mismo. Un
    ADMIN ve el equipo en modo lectura.

### Comandos ejecutados y resultados reales

- `npm test -w packages/validation`: 49/49.
- `npx vitest run tests/membership-unit.test.ts
tests/shipping-coverage-unit.test.ts tests/shipping-config.test.ts`
  en `apps/api`: 22/22.
- `npx vitest run --testTimeout=15000` en `apps/admin`: 73/73 en 15 archivos.
- `npm run typecheck`: sin errores en los 5 workspaces.
- `npx prettier --check` sobre los archivos de código modificados: conforme.
  Los documentos arrastran formato previo no conforme a Prettier; no se
  reformatearon para no reescribir el historial.
- `npm run build`: OK (paquetes, API, admin y storefront).
- No se ejecutaron migraciones, seeds, Docker ni escrituras en DEV/TEST. Las
  pruebas de integración con PostgreSQL (cobertura HTTP y PATCH/DELETE de
  membresías) siguen pendientes.

### Pendientes / próxima tarea

- B7.4: autorización y aplicación de `20261021130000_shipping_zones` en
  DEV/TEST con el runbook, tarifas reales y E2E de navegador.
- Ejecutar en PostgreSQL las pruebas HTTP de cobertura y de gestión de equipo;
  los casos unitarios cubren las reglas, no el cableado con la base. Las
  pruebas HTTP ya están escritas en `shipping-admin.test.ts` y
  `tenants.test.ts`, pero no se ejecutaron.
- La transferencia de propiedad (OWNER) quedó resuelta en la sesión 52 con D44
  (flujo explícito OWNER→ADMIN, atómico y con auditoría).
- Pagos, reembolsos, confirmación de efectivo y Mercado Pago continúan
  bloqueados por decisiones de negocio.

## 2026-11-18 (sesión 45) — B7.3c/d/e y B8.1: pedidos, exportación y auditoría visible

### Alcance

- B7.4 sigue bloqueado por la migración `20261021130000_shipping_zones`; no se
  tocó schema, migraciones, seeds ni bases.
- Se continuó B7.3 con tres incrementos independientes y verificables sin
  PostgreSQL: filtros comerciales, exportación CSV e integración del panel con
  URLs compartibles y enlaces desde el dashboard/detalle.
- Al quedar el panel comercial sin más incrementos que no requieran decisiones
  de negocio, se adelantó B8.1 en su parte de solo lectura: visor de auditoría
  del comercio con datos reales de `AuditLog`.

### Implementado

- **B7.3c — filtros por cliente y período.**
  - `adminOrderQuerySchema` acepta `search` (2–100 caracteres) y `from`/`to`
    como ISO-8601 con offset. El rango se rechaza si está invertido.
  - El repositorio busca en `contactJson` (nombre y email sin distinguir
    mayúsculas, teléfono literal) siempre acotado por `tenantId`, y filtra
    `createdAt` con `gte`/`lte`.
  - El panel agrega búsqueda por cliente y fechas. El rango se calcula en el
    navegador con `isoDayRange` (inicio y fin del día local) para no depender
    del huso del servidor; los desbordes como `2026-02-31` se rechazan.
- **B7.3d — exportación CSV.**
  - `GET /api/v1/tenants/:tenantId/orders/export` reutiliza los filtros y los
    roles de lectura (OWNER/ADMIN/STAFF), responde `text/csv; charset=utf-8`
    con BOM, fechas ISO y códigos canónicos de estado.
  - Límite de 5.000 filas; se pide una fila extra y se informa truncamiento y
    cantidad por `X-Export-Truncated`/`X-Export-Rows`. Nunca se escriben
    archivos en el servidor.
  - Celdas con forma de fórmula (`=`, `@`, signos seguidos de texto) se
    neutralizan con apóstrofo; los importes y teléfonos numéricos se conservan.
  - Panel: botón “Exportar CSV” con los filtros activos, descarga local,
    aviso de truncamiento y error visible. `apiDownload` agregado al cliente.
  - Cada exportación registra `order.exported` en `AuditLog` con actor,
    tenant, IP, cantidad y truncamiento. El texto buscado no se guarda porque
    puede ser un email o teléfono: solo se indica si el filtro existió.
- **B7.3e — URLs compartibles y navegación comercial.**
  - Los filtros y la página del listado viven en la URL
    (`status`, `paymentStatus`, `number`, `search`, `from`, `to`, `page`), se
    sanean al leerlos y se actualizan con `replace` para no llenar el
    historial. Cambiar un filtro descarta la página.
  - Las tarjetas del dashboard enlazan a listados filtrados (pendientes, en
    preparación, entregados, pagos pendientes/aprobados).
  - El detalle agrega “Ver historial de este cliente”, que busca por el email
    del pedido en el listado.
- **Endurecimiento:** todas las rutas de `admin-orders` (lectura y mutación)
  ahora llevan `Cache-Control: no-store` porque devuelven datos personales.
- **B8.1 — auditoría visible (solo lectura).**
  - Nuevo módulo `audit` con `GET /api/v1/tenants/:tenantId/audit`, exclusivo
    para OWNER/ADMIN (STAFF recibe 403) y con `no-store`.
  - Filtros por acción exacta y período ISO con offset; paginación estable por
    `createdAt` + `id` y límite de 100 por página. El `tenantId` es obligatorio
    en la consulta y los eventos globales de autenticación no se exponen.
  - Devuelve actor (`name`/`email`), entidad, IP, fecha y metadatos JSON.
  - Panel: página `/auditoria` con filtros reflejados en la URL, etiquetas en
    español para las acciones conocidas (código canónico visible), detalle de
    metadatos plegable y acceso restringido para STAFF. El enlace del menú solo
    aparece a OWNER/ADMIN.

### Archivos principales

- `packages/validation/src/index.ts`, `packages/validation/tests/index.test.ts`.
- `apps/api/src/modules/admin-orders/{repository,service,controller,routes}.ts`.
- `apps/api/tests/admin-orders-unit.test.ts`,
  `apps/api/tests/admin-orders.test.ts` (integración escrita, no ejecutada).
- `apps/admin/src/pages/{OrdersPage,DashboardPage,OrderDetailPage}.tsx` y sus
  pruebas.
- `apps/admin/src/lib/{api,resources,date-range,download}.ts` y pruebas de
  `api`/`date-range`.
- Módulo `apps/api/src/modules/audit/{repository,service,controller,routes}.ts`
  y `apps/api/tests/audit-unit.test.ts`; ruta registrada en `app.ts`.
- `apps/admin/src/pages/AuditPage.tsx`, `apps/admin/src/lib/audit-display.ts` y
  sus pruebas; `App.tsx`, `Layout.tsx` y `resources.ts`.

### Validaciones ejecutadas

- `npm test -w packages/validation`: **46/46**.
- `npx vitest run tests/admin-orders-unit.test.ts tests/audit-unit.test.ts` en
  `apps/api`: **38/38** (35 + 3, sin conexión a PostgreSQL).
- `npm test -w apps/admin`: **64/64** en 14 archivos, incluidos los casos nuevos
  de auditoría (roles, URL, rango invertido, error y metadatos).
- `npm run typecheck`: OK en los cinco workspaces.
- `npm run build`: OK, exit 0 (solo advertencias de Rollup por comentarios
  internos de `zod`; el pipeline de PowerShell las muestra como stderr).
- `npx prettier --check` sobre los archivos modificados/nuevos: OK tras
  formatear cinco archivos.
- `git diff --check`: sin errores de whitespace; solo avisos LF/CRLF.
- No se ejecutaron migraciones, seeds, escrituras en DEV/TEST, Docker, commits
  ni despliegues.

### Pendientes y riesgos

- `apps/api/tests/admin-orders.test.ts` incorpora la búsqueda por nombre/email,
  el rango de fechas, el rechazo de rango invertido y la exportación con
  `no-store` y alcance por tenant, pero **no se ejecutó**: Docker no está
  disponible y no hay autorización para bases.
- La búsqueda en JSON no usa un índice específico; con volúmenes altos puede
  requerir un índice funcional o una tabla de clientes, decisión que no se tomó
  en esta sesión.
- La exportación incluye datos personales: debe tratarse como archivo sensible
  por parte del comercio. La auditoría registra quién exportó y con qué filtros
  activos, pero no conserva el archivo ni el texto buscado.
- La auditoría visible expone IPs y metadatos históricos a OWNER/ADMIN. No hay
  política de retención, exportación ni alertas; definirlas requiere decisión
  del negocio. Los metadatos de eventos previos no se reescriben.
- `apps/api/tests/admin-orders.test.ts` ahora también cubre el alta del evento
  `order.exported` y el listado de auditoría, pero sigue **sin ejecutarse** por
  falta de PostgreSQL.
- Siguen pendientes las decisiones de cobro en efectivo, reembolsos, Mercado
  Pago, vencimiento parcial y migraciones 16/16A.

### Próxima tarea concreta

Con Docker y autorización explícita, ejecutar `admin-orders.test.ts` en una
base aislada. Después continuar B8.1 solo con lo que no inventa reglas: la
gestión de usuarios del equipo y la invitación de miembros requieren definir
roles y flujos; la retención de auditoría, una decisión de negocio.

## 2026-11-18 (sesión 44) — B7.3b-R1: integridad de reservas y resumen real

### Hallazgos

- La confirmación administrativa consumía reservas sin verificar su vigencia.
  Un pedido con reservas vencidas podía quedar `CONFIRMED` y, además, el stock
  ya no se liberaba porque la reserva se marcaba `CONSUMED`.
- También se podía confirmar un pedido sin ninguna reserva `ACTIVE` (pedido
  legacy o reservas liberadas manualmente), dejando una venta sin hold válido.
- La expiración perezosa pública no bloqueaba la fila del pedido, por lo que
  podía competir con una confirmación administrativa.
- El dashboard mostraba el texto ficticio “Ventas del día: $0” sin datos que lo
  respaldaran.

### Correcciones

- `expireOrderReservationsLocked` centraliza la expiración dentro de una
  transacción que ya tiene el pedido bloqueado con `FOR UPDATE`. Libera solo
  reservas vencidas, registra `order.expired` y cancela el pedido `PENDING` si
  no queda ninguna `ACTIVE`.
- `claimReservationsForConfirmation` exige al menos una reserva activa antes de
  confirmar, consume exactamente las activas y verifica que la cantidad
  consumida coincida. Si hubo expiración, el servicio confirma primero la
  liberación y luego responde `409 ORDER_RESERVATION_EXPIRED`.
- Nuevos errores de dominio: `409 ORDER_RESERVATION_EXPIRED`,
  `422 RESERVATION_REQUIRED` y `409 ORDER_CONFLICT` ante inconsistencia entre
  reservas activas y consumo.
- `releaseReservation` y todas las escrituras administrativas filtran también
  por `tenantId` como defensa adicional.
- Nuevo `GET /api/v1/tenants/:tenantId/orders/summary`: conteos por estado y
  pago del tenant y últimos 5 pedidos. La ruta se declara antes de
  `GET /orders/:orderId`.
- Dashboard del admin con pedidos reales (conteos y últimos pedidos) y sin
  importes de venta inventados; estado vacío cuando todavía no hay pedidos.
- `docs/SHIPPING.md` documenta el alcance real de envíos, la migración
  pendiente y las decisiones comerciales que faltan.
- En este incremento no se modificaron `prisma/schema.prisma`, migraciones,
  seeds ni bases; no se hicieron commits ni despliegues.

### Validaciones ejecutadas

- `npx vitest run tests/admin-orders-unit.test.ts tests/reservation-config.test.ts tests/test-db-guard.test.ts`
  en `apps/api`: **42/42** (26 unitarios de pedidos + 3 de configuración de
  reservas + 13 del guard de base de test). Incluye un caso de vencimiento
  parcial que bloquea la confirmación sin cancelar el pedido.
- `npm test -w apps/admin`: **41/41** en 11 archivos, incluidos los 2 tests
  nuevos de `DashboardPage`.
- `npm test -w packages/validation`: **39/39**.
- `npm test -w apps/storefront`: **62/62** en 9 archivos (sin cambios de
  frontend en este incremento; confirma que el flujo de pedido sigue en verde).
- `npm run typecheck`: OK en los cinco workspaces.
- `npm run build`: OK completo (shared, validation, API, admin y storefront).
- `npx prettier --check` sobre los archivos modificados: OK.

### Pendientes y riesgos

- `apps/api/tests/admin-orders.test.ts` incluye las regresiones de reservas
  vencidas, transferencia vencida, pedido sin reservas y resumen, pero **no se
  ejecutó**: Docker no está disponible y no hay autorización para iniciar
  bases ni escribir en DEV/TEST. No se declara verificado el flujo de
  integración.
- Vencimiento parcial: si algunas reservas vencen y otras siguen activas, la
  confirmación se bloquea con `ORDER_RESERVATION_EXPIRED`, pero el pedido no se
  cancela automáticamente; el operador debe revisar y resolver.
- El efectivo sigue `paymentStatus = PENDING` al confirmar (cobro al retirar) y
  no existe una acción para registrar su cobro. Falta una decisión de negocio.
- No hay modelo `Payment`, webhooks, conciliación ni reembolsos; Mercado Pago
  sigue sin aprobación administrativa.
- B7.4 continúa bloqueado por la migración `20261021130000_shipping_zones`.

### Próxima tarea concreta

Con Docker y autorización explícita, ejecutar
`apps/api/tests/admin-orders.test.ts` en una base aislada. Después, retomar el
resto del panel comercial (clientes, reportes por período) sin inventar
métricas comerciales.

## 2026-11-18 (sesión 43) — B7.3b-R1: corrección del flujo de confirmación

### Hallazgos

- El endpoint genérico `POST .../orders/:orderId/status` solo bloqueaba
  transferencias con pago pendiente. Un pedido con `paymentMethod`
  `mercadopago`, `null` o desconocido y `paymentStatus = PENDING` podía pasar a
  `CONFIRMED` y consumir sus reservas. No existía un endpoint para aprobar
  Mercado Pago, pero la regla era incompleta y dependía del nombre del método.
- No se encontraron otros escritores de `paymentStatus` fuera de
  `admin-orders`. El checkout solo acepta `cash`/`transfer` y rechaza
  `mercadopago` en PAYMENT/REVIEW. No existen modelos `Payment` ni `Refund`.
- Confirmar efectivo no marcaba el pago como aprobado, lo cual es correcto
  (cobro al retirar). El problema era la confirmación de métodos no efectivos
  con pago pendiente.

### Correcciones

- `paymentAllowsOrderConfirmation` centraliza la regla: solo habilita
  `PENDING → CONFIRMED` para efectivo con pago `PENDING` o para cualquier
  método con pago ya `APPROVED` por su mecanismo específico.
- `statusTransitionsFor` usa esa regla, por lo que el detalle deja de ofrecer
  la transición y el `POST` responde `422 PAYMENT_REQUIRED` sin actualizar el
  pedido ni consumir reservas.
- Se mantiene la separación: la transferencia se aprueba solo por su endpoint
  específico; Mercado Pago no tiene aprobación administrativa ni webhooks y
  queda pendiente hasta una verificación futura del proveedor.
- Pruebas de regresión unitarias para `mercadopago`, `credit_card`, `null`,
  efectivo y pagos ya aprobados. Prueba de integración escrita para simular un
  pedido legacy con Mercado Pago/null y verificar que no se confirma ni se
  consumen reservas.

### Validaciones ejecutadas

- `npx vitest run tests/admin-orders-unit.test.ts`: **19/19**.
- `npm test -w apps/admin`: **39/39**.
- `npm run typecheck`: OK en los cinco workspaces.
- `npm run build -w apps/admin`: OK.
- `npx prettier --check`: OK sobre los archivos modificados.

### Pendientes

- `apps/api/tests/admin-orders.test.ts` sigue **sin ejecutarse** por falta de
  Docker y autorización; incluye ahora la regresión de Mercado Pago/null.
- Persisten como riesgos futuros: aprobación de Mercado Pago sin proveedor,
  cancelación/expiración de un `PENDING` con pago `APPROVED` si en el futuro
  se separara la aprobación del cambio de estado, y la ausencia de reembolsos.

### Próxima tarea concreta

Ejecutar la integración de pedidos en base aislada cuando haya Docker y
autorización. Después, retomar el siguiente incremento del panel comercial.

## 2026-11-18 (sesión 42) — B7.3b: acciones administrativas de pedidos

### Ejecutado

- Backend extendido en `apps/api/src/modules/admin-orders/`:
  - `POST /api/v1/tenants/:tenantId/orders/:orderId/cancel` con motivo
    obligatorio.
  - `POST /api/v1/tenants/:tenantId/orders/:orderId/status` limitado a
    `CONFIRMED`, `PREPARING`, `SHIPPED` y `DELIVERED`.
  - `POST /api/v1/tenants/:tenantId/orders/:orderId/payment/transfer/confirm`.
  - `POST /api/v1/tenants/:tenantId/orders/:orderId/payment/transfer/reject`
    con motivo obligatorio.
- Matriz: OWNER/ADMIN mutan con CSRF; STAFF conserva solo lectura. El detalle
  devuelve `actions` calculado en servidor para que React no replique reglas.
- Cancelación solo de pedidos `PENDING` sin pago `APPROVED` (no hay
  reembolsos). Usa `releaseReservation` existente con guarda `ACTIVE→RELEASED`
  para evitar doble liberación y registra `order.cancelled` con actor, motivo y
  fecha.
- Transiciones `PENDING→CONFIRMED→PREPARING→SHIPPED→DELIVERED`, sin saltos ni
  retrocesos, con bloqueo `FOR UPDATE`, actualización condicional y evento
  `order.status_changed`. Al confirmar, las reservas pasan `ACTIVE→CONSUMED`
  sin tocar stock (ya descontado al reservar).
- Transferencias: confirmar exige `paymentMethod=transfer` y pedido/pago
  `PENDING`; deja pago `APPROVED` y pedido `CONFIRMED` en la misma transacción.
  Rechazar exige motivo, deja pedido `PENDING` y pago `REJECTED`, sin liberar
  stock. Eventos `payment.transfer_confirmed` y `payment.transfer_rejected`.
- Validaciones nuevas en `packages/validation`: `adminOrderCancelSchema`,
  `adminOrderStatusChangeSchema` y `adminOrderTransferRejectSchema`.
- Panel: `OrderActionsPanel` con motivos, confirmaciones destructivas, mensajes
  de éxito/error, actualización del detalle e historial legible; STAFF no ve
  acciones.
- Sin cambios de schema, migraciones, seeds ni escrituras en DEV/TEST. Sin
  commits.

### Validaciones ejecutadas

- `npm run typecheck`: OK en los cinco workspaces.
- `npm test -w apps/admin`: **39/39** en 10 archivos, incluidos 4 tests de
  `OrderActionsPanel` y 3 de `OrderDetailPage`.
- `npx vitest run tests/admin-orders-unit.test.ts` en `apps/api`: **17/17**,
  con `TEST_DATABASE_URL` apuntando a un puerto sin servicio (no abre
  conexión). Cubren serialización, reglas de acciones, caminos exitosos de
  cancelación/transición/transferencias y rechazos.
- `npm test -w packages/validation`: **39/39**.
- `npm run build -w apps/admin`: OK; solo warnings de Rollup por comentarios
  internos de Zod.
- `npx prettier --check` sobre los archivos modificados: OK tras formatear
  siete archivos.

### Bloqueantes y pendientes

- `apps/api/tests/admin-orders.test.ts` ampliado con cancelación, doble
  liberación, transiciones, transferencias, STAFF/ADMIN, aislamiento e
  historial, pero **no ejecutado**: Docker Desktop no está disponible y no hay
  autorización para iniciar bases ni escribir en ellas. B7.3b queda
  **implementado y pendiente de verificación de integración**.
- Confirmar una transferencia es una constatación manual del administrador: no
  hay integración de pagos, webhooks, conciliación ni reembolsos. Rechazar una
  transferencia no cancela el pedido ni libera stock por sí solo.
- Sigue pendiente la decisión sobre las migraciones 16/16A y la verificación
  en DEV/TEST.

### Próxima tarea concreta

Con Docker disponible y autorización explícita, ejecutar
`admin-orders.test.ts` en una base aislada. Luego definir el siguiente
incremento del panel comercial o retomar la decisión de envíos.

## 2026-11-18 (sesión 41) — B7.3a: lectura administrativa de pedidos

### Ejecutado

- Backend nuevo en `apps/api/src/modules/admin-orders/` con capas
  `routes → controller → service → repository`. Endpoints:
  - `GET /api/v1/tenants/:tenantId/orders` con filtros `status`,
    `paymentStatus`, `number`, `page` y `pageSize` (máximo 100).
  - `GET /api/v1/tenants/:tenantId/orders/:orderId` con ítems, eventos y
    resumen de reserva de stock.
- Alcance obligatorio por `tenantId` en todas las consultas; un pedido ajeno
  responde 404. Roles habilitados: `OWNER`, `ADMIN` y `STAFF` (solo lectura).
- Validación en `packages/validation`: `orderStatusSchema`,
  `paymentStatusSchema` y `adminOrderQuerySchema`; sin campos de importes ni
  de tenant aceptados desde el cliente.
- Panel admin: `/pedidos` con filtros, tabla, badges y paginación; detalle en
  `/pedidos/:orderId` con cliente, entrega, pago, ítems, totales, reserva e
  historial. Enlace “Pedidos” agregado a la navegación.
- Helpers de presentación en `apps/admin/src/lib/order-display.ts` y etiquetas
  de estados en `apps/admin/src/lib/format.ts`.
- Sin cambios de schema, migraciones, seeds ni bases de datos. Sin commits.

### Validaciones ejecutadas

- `npm run typecheck`: OK en los cinco workspaces.
- `npm test -w packages/validation`: **36/36**.
- `npx vitest run tests/admin-orders-unit.test.ts` en `apps/api`: **5/5**, con
  `TEST_DATABASE_URL` apuntando a un puerto sin servicio; son pruebas unitarias
  y no abren conexión.
- `npm test -w apps/admin`: **34/34** en 9 archivos, incluidos 6 tests nuevos
  de listado y detalle.
- `npm run build -w apps/admin`: OK; solo warnings de Rollup por comentarios
  internos de Zod.
- `npx prettier --check` sobre los archivos modificados: OK tras formatear
  cuatro archivos.

### Bloqueantes y pendientes

- `apps/api/tests/admin-orders.test.ts` (integración con PostgreSQL) quedó
  escrito pero **no ejecutado**: Docker Desktop no está disponible y no hay
  autorización para iniciar bases ni escribir en ellas. Falta verificar
  aislamiento A/B, filtros, detalle y permisos contra una base de pruebas.
- La suite completa de API no se reejecutó.
- Sigue pendiente la decisión sobre las migraciones 16/16A y la verificación
  en DEV/TEST.

### Próxima tarea concreta

Con Docker disponible y autorización explícita, ejecutar
`admin-orders.test.ts` en una base aislada. Luego definir B7.3b (acciones
administrativas de pedidos) o retomar la decisión de envíos.

## 2026-10-23 (sesión 40) — Docker Compose de desarrollo

### Ejecutado

- Se agregó `Dockerfile` multi-stage (`api`, `admin`, `storefront`) sobre
  `node:22-bookworm-slim`, con `npm ci`, OpenSSL, Prisma Client y los binarios
  Linux de Rollup, esbuild, Tailwind oxide y lightningcss.
- Se agregó `.dockerignore` para excluir `.env`, backups, uploads, docs,
  `node_modules`, `dist` y artefactos locales del contexto de build.
- `docker-compose.yml`: se preservaron `name`, servicio `db`, imagen, puertos,
  healthcheck, volumen `tienda-saas_pgdata` y hash. Se agregaron `api`,
  `admin` y `storefront` con hot reload, healthchecks y dependencias.
- Los servicios montan solo `apps/` y `packages/`; `.env`, la raíz, docs y
  backups no se montan. `node_modules` usa volúmenes anónimos y
  `apps/api/uploads` se conserva a través del montaje de `apps/`.
- Los proxies de Vite usan `VITE_API_PROXY_TARGET`; Compose inyecta
  `http://api:3001` y el default local sigue siendo `http://localhost:3001`.
- Se documentó la operación en `README.md`, incluida la advertencia de no
  ejecutar `docker compose down -v` y de no incluir `db` al renovar volúmenes
  anónimos.
- El usuario autorizó detener `urbano_frontend` (proyecto `tienda-virtual`)
  para liberar el puerto 5173. El contenedor quedó detenido.

### Validaciones ejecutadas

- `docker compose config --quiet`: OK.
- `docker compose config --hash=db`: sin cambios
  (`43e12fb1d23e65d3edf40ed42f251560420dfe21d1bedd84d4a1c818ba261822`).
- `docker compose build`: OK para las tres imágenes; Prisma Client 7.10.0.
- `docker compose up -d --build`: los cuatro servicios quedaron `healthy`.
- API directa y proxies de admin/storefront: `GET /api/v1/health` → 200 con
  `db: "up"`. Storefront y admin: 200. Uploads: 200 directo y vía proxy.
- Hot reload comprobado con cambios de mtime: Vite recargó storefront/admin y
  `tsx watch` reinició la API.
- `npm run typecheck`: OK en los cinco workspaces.
- Prettier sobre README/Compose/Vite: OK. `git diff --check`: solo avisos
  LF/CRLF.
- Datos preservados: la API pública devolvió 50 productos y el tenant
  `tienda`; no se ejecutaron migraciones ni seeds.
- `docker compose up -d --build` repetido: el ID del contenedor `db` no cambió.

### Incidencia

- Para renovar los volúmenes anónimos se ejecutó una vez
  `docker compose up -d --build --renew-anon-volumes` sin limitar servicios.
  Eso recreó el contenedor `tienda-saas-db-1`, aunque mantuvo el volumen
  nombrado `tienda-saas_pgdata` y el mismo hash de configuración. Los logs de
  PostgreSQL indicaron `Skipping initialization` y la API devolvió los 50
  productos existentes; no hubo migraciones, seeds ni pérdida de datos. El
  README quedó corregido para renovar solo `api admin storefront`.

### Bloqueantes y pendientes

- `urbano_frontend` sigue detenido; si se reinicia, volverá a ocupar 5173 y
  entrará en conflicto con el storefront.
- El lockfile generado en Windows no incluye los paquetes opcionales Linux;
  el Dockerfile los agrega por versión. Si se regenera el lockfile de forma
  multiplataforma, revisar ese workaround.
- No se ejecutaron tests de integración/E2E ni se modificaron migraciones,
  schema o datos. No se hizo stage, commit, push ni deploy.

### Próxima tarea concreta

Revisar el diff de Docker/README, decidir si se reinicia `urbano_frontend` en
otro puerto o se deja detenido, y versionar los cambios cuando se autorice.

## 2026-10-23 (sesión 39) — Cierre documental D39 y checksum de migración 16

### Ejecutado

- Se alinearon README, README de admin, ARCHITECTURE y el runbook con D39:
  el envío gratis figura como deshabilitado por política comercial y no como
  una opción configurable. Las zonas y tarifas siguen siendo configuración
  separada y no se cargaron datos comerciales.
- Se reconcilió el SHA-256 de la migración 16: el archivo actual es
  `3605cadbcc8d7e891389b037d3c41c2df87b8dcc30778f15dd6be72cfaae1ae1`. El valor
  anterior `53e6a4b0bfbebb6dd8955f404c54456358a180907ed16b451abf61395b37fb00`
  no coincidía; la discrepancia quedó documentada en el runbook. No se
  modificó la migración para forzar el hash antiguo.

### Validaciones ejecutadas

- `git diff --check`: OK (solo avisos LF/CRLF de Git).
- Prettier sobre los documentos modificados: OK.
- SHA-256 recalculado antes y después: `3605cadb...` sin cambios.
- No se conectó a PostgreSQL ni se ejecutaron tests, migraciones o seeds; no
  se hizo stage, commit ni deploy.

### Bloqueantes y pendientes

- La migración 16 sigue sin versionar, sin backup 15/15 restaurado y sin
  autorización para aplicarse; permanece en **NO-GO**.
- La suite de integración/E2E sigue pendiente.

### Próxima tarea concreta

Revisar y versionar la migración y el código compatible, preparar una base
aislada, ejecutar la suite de integración/E2E y completar la restauración de
prueba del backup antes de abrir la ventana de migración.

### Continuación: verificación local y preparación de integración

- Estado Git al retomar: rama `master`, HEAD `756258d`, sin staged; 40 archivos
  tracked modificados y 25 archivos untracked preexistentes. No se alteró ese
  conjunto.
- `npm run typecheck`: OK en los cinco workspaces.
- `npm run build`: OK, exit 0. Solo warnings de Rollup por comentarios de
  `zod`; admin y storefront generaron sus bundles.
- Tests seguros ejecutados: admin 28/28, storefront 62/62, shared 3/3,
  validation 36/36 y 8 archivos unitarios de API 56/56. Total: 185/185 en
  26 archivos.
- Los 8 archivos unitarios de API se ejecutaron con `DATABASE_URL` y
  `TEST_DATABASE_URL` apuntando a `127.0.0.1:1/ecommerce_saas_test` para
  satisfacer el setup fail-closed sin permitir una conexión real; no hubo
  acceso a PostgreSQL.
- No se ejecutaron 175 tests de API en 14 archivos que requieren PostgreSQL o
  el harness de DB; 13 archivos hacen limpieza destructiva. Cuatro archivos
  (69 tests) requieren además la migración 16: `checkout`, `order`,
  `reservation` y `shipping-admin`.
- No hay E2E de navegador configurado (sin Playwright/Cypress). No se
  ejecutaron los smoke tests 5.14/5.15.
- `git diff --check`: OK, solo avisos LF/CRLF. Prettier de los cinco documentos:
  OK. SHA-256 de la migración 16 sin cambios.
- Plan: (1) autorización para una base descartable y exclusiva; (2) versionar
  migración 16 y código compatible; (3) base 15/15 con backup y restauración de
  prueba; (4) aplicar 16; (5) verificación 5.x y suite API completa; (6)
  E2E/smoke autorizados. DEV/TEST no se usan.

## 2026-10-22 (sesión 38) — Envío gratis bloqueado y recuperación de checkout

### Ejecutado

- Envío gratis: la validación rechaza `freeShippingEnabled: true`; la lectura
  administrativa, la persistencia y la cotización normalizan a `false/null`.
  La UI de `/envios` eliminó el control y guarda la política fija. Las filas
  históricas no se modifican.
- Checkout: recuperación centralizada para `SHIPPING_CHANGED`,
  `SHIPPING_UNAVAILABLE`, `SHIPPING_NOT_COVERED`, `SHIPPING_METHOD_INVALID` y
  `SHIPPING_ADDRESS_REQUIRED`. La confirmación queda bloqueada y se ofrece
  verificar el resumen, corregir la entrega o elegir otro método.
- Backend: `isAllowedCheckoutTransition` permite `REVIEW → ADDRESS` y
  `REVIEW → SHIPPING` solo como recuperación; se mantiene `SHIPPING → ADDRESS`.
- Tests actualizados/agregados: validación de settings, cotización sin envío
  gratis, servicio administrativo, transiciones, UI admin y UI storefront.
  `shipping-admin.test.ts` se adaptó a la política fija, pero es integración con
  PostgreSQL y no se ejecutó.
- Documentación: se agregó D39 y se actualizaron las notas de Fase 7.

### Validaciones ejecutadas

- `npm run typecheck`: OK en los cinco workspaces.
- `packages/validation/tests/index.test.ts`: 36/36.
- API unitarias dirigidas: `shipping-config` 10/10, `checkout-transition` 3/3 y
  `shipping-settings` 3/3; total 16/16.
- `apps/admin/src/pages/ShippingPage.test.tsx`: 4/4.
- `apps/storefront/src/pages/CheckoutPage.test.tsx`: 15/15.
- Prettier sobre archivos modificados: OK. `git diff --check`: solo avisos de
  conversión LF/CRLF, sin errores de whitespace.
- No se ejecutaron tests de integración ni E2E, `npm test` completo, migraciones,
  seeds, escrituras de base ni builds.

### Bloqueantes y pendientes

- La prueba de integración del admin de envíos y la suite API completa siguen
  sin ejecutarse; el E2E de navegador sigue pendiente.
- `20261021130000_shipping_zones` continúa sin aplicar en DEV/TEST; esta tarea
  no modificó schema, migraciones ni datos.
- No se hizo `git add`, commit, push ni deploy.

### Próxima tarea concreta

Revisar el diff y, con autorización, ejecutar la integración/E2E pendientes y el
runbook de la migración 16. No declarar el flujo verificado de punta a punta
hasta completar esas pruebas.

## 2026-10-22 (sesión 37) — Resultados reales del arnés de concurrencia

### Ejecutado

- Corrección exclusiva del arnés de pruebas, sin cambios en código de
  producción: `apps/api/tests/reservation.test.ts` y
  `apps/api/vitest.config.ts`.
- Se reemplazó la detección frágil de locks por `pg_blocking_pids()`, se
  incorporó un deadline compartido para ambas esperas y se aseguró el drenaje
  de operaciones y la liberación de locks en `finally`.
- Se fijaron límites explícitos de Vitest en 20 s (`testTimeout` y
  `hookTimeout`). No se modificó el timeout de producción de Prisma.
- La suite dirigida de `reservation.test.ts` y `order.test.ts` se ejecutó una
  sola vez, sin reintentos, contra `ecommerce_saas_concurrency_test` (16
  migraciones aplicadas y 25 tablas).
- No se ejecutaron pruebas de carga o estrés, suite API completa ni E2E de
  navegador.

### Validaciones ejecutadas

- `apps/api/tests/reservation.test.ts`: **25/25**.
- `apps/api/tests/order.test.ts`: **15/15**.
- Total: **40/40** en una sola ejecución.
- `typecheck` de `apps/api`: OK. Prettier sobre los archivos modificados: OK.
- Comprobación posterior: DEV y TEST conservaron **15/15 migraciones, 23
  tablas** y cero filas en `orders`, `stock_reservations` y
  `checkout_sessions`; la candidata quedó con 16/16 y 25 tablas.
- No se aplicaron migraciones, seeds ni escrituras fuera de la base candidata.
  `SHADOW_DATABASE_URL` sigue sin configurar.

### Bloqueantes y pendientes

- `20261021130000_shipping_zones` sigue **sin aplicar** en DEV y TEST; no se
  declara aprobada para DEV, TEST ni producción.
- La suite API completa (204/204 histórica) y el E2E de navegador siguen sin
  reejecutarse; la corrida dirigida 40/40 no reemplaza ese criterio.
- Faltan tarifas comerciales, la restauración real de los backups
  post-migración y las pruebas E2E de navegador.
- No se hizo `git add`, commit, push ni deploy. La base candidata no se eliminó
  ni se limpió.

### Próxima tarea concreta

Versionar y aplicar `20261021130000_shipping_zones` con autorización y el
runbook; después reejecutar la suite API completa y el E2E de navegador. No
declarar aprobada la migración para DEV, TEST ni producción hasta completar esa
ventana.

## 2026-10-22 (sesión 36) — Correcciones pre-commit de checkout, envíos y concurrencia

### Ejecutado

- Checkout: se permite únicamente el retroceso `SHIPPING → ADDRESS` para
  corregir la entrega (además de reenviar el paso actual o avanzar uno). Al
  retroceder se limpian método/total de envío, pago y baseline de revisión.
  La regla quedó en `isAllowedCheckoutTransition` con prueba unitaria.
- Concurrencia: `advanceCheckout` bloquea la fila de `CheckoutSession` con
  `SELECT ... FOR UPDATE` dentro de la transacción y calcula el baseline de
  `REVIEW` bajo ese lock. La prueba específica de avances simultáneos no se
  ejecutó en esta sesión; la corrida dirigida de la sesión 37 cubrió
  `reservation`/`order`, no ese flujo.
- Storefront: cuando no hay tarifas de entrega, la UI ofrece volver a
  `ADDRESS` o elegir retiro en local; el reintento usa la dirección persistida
  o `{ fulfillment: 'pickup' }`.
- Admin de envíos: guardas de secuencia y tenant/tienda descartan respuestas
  de carga y guardados obsoletos; el formulario solo se muestra con datos
  vigentes de la tienda activa.
- Regla de precios: check SQL `price > 0`; validación, administración y
  cotización rechazan/descartan tarifas nulas, cero o negativas. `0.00` de
  entrega solo se acepta con envío gratis explícito y umbral positivo.
- Validación: una localidad no vacía que normaliza a cadena vacía se rechaza
  (no puede ampliar cobertura a toda la provincia).
- `noStore` pasó a `apps/api/src/lib/no-store.ts` y se aplica a las cuatro
  rutas de checkout antes de auth/CSRF; se agregaron asserts de
  `Cache-Control: no-store` en los tests de integración.
- Tests nuevos/actualizados: transición de checkout, recuperación sin tarifas
  en storefront, carreras de carga/guardado en admin, tarifas no positivas y
  concurrencia de avances (estos últimos de integración, no ejecutados).
- Documentación: D38 y runbook alineados con `price > 0`, ciudad inválida,
  umbral positivo, lock/retroceso y lectura del legado `fulfillmentType NULL`.

### Validaciones ejecutadas

- `npm run typecheck`: OK en los 5 workspaces.
- `npx prettier --check` sobre los seis archivos señalados y sobre todos los
  `.ts`/`.tsx` modificados/nuevos: conforme.
- `git diff --check`: sin errores de whitespace; solo avisos LF/CRLF.
- `packages/validation`: 35/35. Storefront: 9 archivos, 59/59. Admin:
  7 archivos, 27/27. API unitarias seleccionadas: 7 archivos, 43/43.
- No se ejecutó la suite de integración de API: el servidor PostgreSQL de
  `localhost:5432` no estaba disponible (`P1001`) y la migración 16 sigue sin
  aplicar; no se inició ni migró ninguna base. No se ejecutó E2E de navegador.
- No hubo escrituras en base, migraciones, seeds, commits ni push.

### Bloqueantes y pendientes

- `20261021130000_shipping_zones` sigue sin seguimiento Git y sin aplicar. La
  última verificación conocida de DEV/TEST es 15/15 migraciones y 23 tablas;
  el código nuevo no debe desplegarse antes de migrar.
- La suite de integración (204/204 en la base aislada de la sesión 34) y el
  E2E de navegador deben reejecutarse después de aplicar la migración.
- Faltan tarifas reales, base definitiva del envío gratis, restauración de
  backups y smoke tests de la ventana de migración.

### Próxima tarea concreta

Versionar el conjunto exacto con autorización, iniciar la base, aplicar la
migración 16 con el runbook y reejecutar la suite API completa y el E2E del
recorrido pickup/delivery antes de considerar el incremento desplegable.

## 2026-10-22 (sesión 35) — Preparación controlada de la migración 16 (sin aplicarla)

### Ejecutado

- Preflight de solo lectura: rama `master`, HEAD
  `756258d38f00f12e0fc6cca14b5046dafa1756f8`; 35 archivos modificados y 16
  entradas sin seguimiento, sin stage ni commits nuevos.
- Inventario para versionado: migración 16, schema, validación, módulo API de
  envíos, cambios de checkout/order, UI de admin, storefront, tests y
  documentación. Se identificaron como artefactos locales excluidos
  `cart-service.ts.bak`, `test-vitest-import.ts`, `check_db.js`, `test_db.cjs`,
  scripts `.bat/.cmd`, `estructura.txt` y `{`.
- Recuento estático: `prisma/schema.prisma` define 24 modelos de dominio; con
  `_prisma_migrations` el esquema versionado esperado es de 25 tablas.
- Runbook actualizado: 16/16 y 25 tablas como expectativa post-migración (sin
  afirmar que DEV/TEST ya las tengan), tablas/columnas/enum/FKs/índices/checks
  nuevos, eliminación de columnas planas y constraint anterior, smoke tests
  API/admin y navegador, orden obligatorio de ventana y condiciones de aborto.
- Agregado el procedimiento futuro 3.3 de verificación de backups: dump nuevo,
  hash/TOC, restore en base descartable, conteos, limpieza y limitaciones; no se
  ejecutó. Se aclara que los backups actuales no están restaurados y que la
  migración no tiene `down`.
- README: se aclaró que los backups están verificados por TOC/conteos pero no
  restaurados, y que una base nueva aplica las migraciones versionadas.
- No se modificaron código, migración ni schema; no se aplicaron migraciones, no
  se crearon/restauraron backups, no se escribió en la base y no se ejecutaron
  pruebas ni seeds.

### Validaciones ejecutadas

- `npx prettier --check docs/DB_MIGRATIONS_RUNBOOK.md README.md`: OK.
- `git diff --check`: sin errores de whitespace; solo avisos LF/CRLF.
- Escaneo de secretos en código, schema, migración y documentación: sin
  hallazgos. `test_db.cjs` sigue excluido y contiene credenciales locales.
- No se ejecutaron suites de tests en esta sesión por ser documental.

### Bloqueantes y pendientes

- La migración 16 sigue **sin seguimiento Git** y no debe aplicarse sin un commit
  reproducible y autorización.
- Los backups actuales no fueron restaurados; el procedimiento 3.3 sigue
  pendiente y no existe copia externa verificada.
- Faltan tarifas/umbral comercial, smoke tests de API/admin y E2E de navegador.
- Estado final de la preparación: **NO-GO**. DEV/TEST siguen en 15/15 y 23
  tablas; no se afirmó lo contrario.

### Próxima tarea concreta

Revisar el conjunto exacto y, con autorización explícita, versionarlo por rutas
explícitas en un commit reproducible. Después completar el restore de prueba de
la sección 3.3 y recién entonces evaluar una ventana de migración.

## 2026-10-21 (sesión 34) — Envíos por zonas, retiro y administración

### Ejecutado

- Schema/migración `20261021130000_shipping_zones`: configuración de retiro y
  envío gratis por tienda, `ShippingZone`/`ShippingZoneMethod`, enum
  `FulfillmentType` y `fulfillmentType` en checkout/pedido. No hay backfill ni
  tarifas comerciales inventadas.
- `packages/validation`: provincias argentinas, normalización de localidad y
  código postal, schemas de pickup/delivery, configuración y zonas.
- API admin `GET/PUT /tenants/:tenantId/stores/:storeId/shipping` y
  `POST/PUT .../shipping/zones`: OWNER/ADMIN, alcance tenant/store, CSRF,
  validación Zod y auditoría. Duplicados de zona responden
  `409 SHIPPING_ZONE_EXISTS`.
- Cotización server-side: retiro gratuito con dirección/horario configurables;
  entrega por zona activa; ranking por provincia, localidad y prefijo postal;
  envío gratis por umbral; `SHIPPING_ADDRESS_REQUIRED`,
  `SHIPPING_NOT_COVERED`, `SHIPPING_UNAVAILABLE` y
  `SHIPPING_METHOD_INVALID`.
- Checkout: pickup sin dirección, delivery con dirección, método cotizado y
  baseline de REVIEW. Pedido: recotización transaccional, comparación de
  método/total (`SHIPPING_CHANGED`), persistencia de fulfillment y bloqueo de
  Mercado Pago (`PAYMENT_METHOD_UNAVAILABLE`).
- Admin: página `/envios` con selector de tienda, retiro, envío gratis y
  creación/edición de zonas. Storefront: selección pickup/delivery, dirección
  de retiro, métodos y totales del servidor, pago efectivo/transferencia.
- Pruebas: suite de envíos admin nueva, cotización reescrita con doble de DB,
  checkout/order/reservation actualizados y helpers que limpian zonas/config.

### Validaciones ejecutadas

- `npx prisma format` y `npx prisma generate`: OK; Prisma Client 7.10.0.
- `npm run typecheck`: OK en los 5 workspaces.
- Base aislada: contenedor temporal `tienda-saas-shipping-test` en
  `localhost:5433`, sin volumen; `npx prisma migrate deploy` aplicó **16/16**
  migraciones. No se tocaron DEV ni TEST.
- Suite API con `TEST_DATABASE_URL` aislado: **19 archivos, 204/204 pruebas**.
  La corrida focalizada previa de checkout/order/shipping-admin fue **41/41**.
- Admin: **6 archivos, 24/24 pruebas**. Storefront: **9 archivos, 58/58
  pruebas**. Se mantienen advertencias `act(...)` en `HeroCarousel`.
- `npm run build`: OK para paquetes, API, admin y storefront. Rollup advirtió
  comentarios de zod que elimina del bundle, sin fallo.
- La revisión de formato de los seis archivos de código de esta corrección
  quedó incompleta: la afirmación original de `prettier --check` OK no era
  válida para todos ellos y se corrigió en la sesión 36.
- Cierre documental: D38, ROADMAP, BACKLOG, ARCHITECTURE, SECURITY, README,
  READMEs de admin/storefront y runbook sincronizados. `prettier --check` sobre
  los documentos modificados y `git diff --check`: OK (solo avisos LF/CRLF).
- Contenedor temporal detenido al cierre. No se ejecutó E2E de navegador.

### Bloqueantes y pendientes

- La migración nueva está aplicada solo en la base aislada; DEV y TEST siguen
  en **15/15 migraciones y 23 tablas**. Requiere autorización antes de aplicar y
  el código nuevo no debe desplegarse allí antes de migrar.
- Faltan tarifa local, tarifa estándar y umbral reales; la base del envío gratis
  (subtotal de mercadería) sigue pendiente de confirmación (D38).
- No hay integración con proveedores de envío, cupones, seguimiento ni
  `SHIPPING.md`; no hay E2E de navegador.
- No se hizo `git add`, commit, push ni deploy. No se modificaron datos,
  `.env` ni bases DEV/TEST.

### Próxima tarea concreta

Definir las tarifas y el umbral reales, autorizar la aplicación de
`20261021130000_shipping_zones` con el runbook y ejecutar E2E de navegador del
recorrido pickup/delivery. Los pendientes de backups, pagos y abandono de la
sesión 33 siguen vigentes.

## 2026-10-21 (sesión 33) — Backups post-migración y cierre documental

### Ejecutado

- Preflight de solo lectura: rama `master`, HEAD
  `756258d38f00f12e0fc6cca14b5046dafa1756f8`; DEV y TEST con **15/15
  migraciones, 0 sin terminar, 0 con rollback y 23 tablas públicas**.
  `prisma migrate status` en DEV: “Database schema is up to date!”.
- Backups nuevos con `pg_dump --format=custom`, sin detener ni reiniciar
  aplicaciones y sin escribir en las bases:
  - `backups/ecommerce_saas_dev_20261021_221923.dump`: 86.320 bytes,
    SHA-256 `b589ab5cb9a92bd9ceab1ea62450dc251e336d33ea74aaa951d5e2ec78066002`.
  - `uploads-test/db-backups/ecommerce_saas_test_20261021_221923.dump`:
    71.316 bytes, SHA-256
    `58afa7ead9c2bc084a6f940e44a6d738f561f1ed880251824c22fab8709c44d8`.
- Verificación: `pg_restore -l` con código 0; encabezados `dbname` correctos;
  TOC de 194 líneas; 23/23 tablas y 23/23 entradas `TABLE DATA` en ambos;
  `_prisma_migrations` con 15 filas; hashes del contenedor iguales a los del
  host. Los conteos del dump coinciden con DEV (1 tenant, 1 tienda, 2 usuarios,
  50 productos, 58 variantes, 50 movimientos) y TEST (0, 0, 1, 0, 0, 0).
- Nuevo `docs/DB_BACKUP_20261021_221923.md` con preflight, ventana, rutas,
  tamaños, hashes, TOC, conteos, estado Git, históricos y limitaciones.
- Documentación sincronizada: `README.md`, `docs/ROADMAP.md`,
  `docs/BACKLOG.md`, `docs/DB_MIGRATIONS_RUNBOOK.md`,
  `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/DECISIONS.md` (D37) y
  `apps/storefront/README.md`. Se anotaron los informes históricos
  `docs/DB_BACKUP_20261021_101934.md` y
  `docs/DB_RESTORE_TEST_20261021_102719.md` para aclarar que describen el
  estado pre-migración.
- Se corrigieron las afirmaciones de “8 aplicadas/7 pendientes”, “14 tablas”,
  “migración sin seguimiento” y “TEST sin migrar”. La migración
  `20261021120000_shipping_abandon_review` está en el commit `13b39de` y el
  estado actual es 15/15 en ambas bases.
- No se modificó código funcional, schema, `.env`, datos ni backups históricos.
  No se restauraron dumps, no se borraron backups y no se hizo `git add`,
  commit, push ni deploy.

### Validaciones ejecutadas

- `npx prettier --check` sobre los 11 documentos modificados/nuevos: OK.
- `git diff --check`: sin errores de whitespace (solo avisos LF/CRLF).
- Verificación de enlaces relativos en los documentos modificados: OK.
- Búsqueda de secretos, URLs con credenciales y rutas absolutas personales:
  sin hallazgos.
- `git check-ignore -v` confirmó `backups/` y `uploads-test/`; `git ls-files`
  no lista ninguno de los dos dumps nuevos.
- No se ejecutó la suite API completa ni E2E de navegador. El último resultado
  reportado es **193/193** y no se re-ejecutó en esta tarea.

### Bloqueantes y pendientes

- `store_shipping_configs` está vacía: sin tarifas reales, el checkout de
  producción responde `503 SHIPPING_UNAVAILABLE`. Falta el endpoint/UI de
  configuración (B7.2).
- La suite API/E2E no se re-ejecutó; las pruebas de navegador siguen pendientes.
- Los backups nuevos no se restauraron y no hay copia externa ni retención
  verificada.
- No hay pagos reales; B5.3 sigue sin endpoints, scheduler ni notificaciones.
- Quedan el cambio previo de `.gitignore` y artefactos sin seguimiento ajenos a
  esta tarea.

### Próxima tarea concreta

Configurar tarifas reales de envío mediante una tarea autorizada (B7.2), volver
a ejecutar la suite API y el E2E de navegador, y definir una copia externa de
los backups. Estos pendientes reemplazan el estado de las sesiones 28–32.

## 2026-10-21 (sesión 32) — Actualización integral de documentación

### Ejecutado

- Reescrito `README.md` como puerta de entrada: estado 2026-10-21, alcance,
  arquitectura, instalación, variables, base/migraciones (8 aplicadas/7
  pendientes), pruebas, limitaciones, próximos pasos e índice documental.
- Sincronizados `docs/ROADMAP.md` (Fase 3 verificada, Fase 4 duplicada
  eliminada, estados B5.2c/B5.3/B5.4), `docs/BACKLOG.md` (B5.2/B5.3/B5.4,
  B7.2, deuda de dependencias) y `docs/DECISIONS.md` (notas de estado en
  D15/D16/D19/D20/D21/D29/D31/D34/D35; se conservaron las decisiones
  históricas).
- Reescrito `docs/ARCHITECTURE.md` con la implementación real (módulos,
  aplicaciones, modelo con 14 tablas actuales y 9 pendientes, flujos de
  carrito/checkout/pedido/reserva, límites y desviaciones del diseño original).
- Actualizado `docs/SECURITY.md` con carrito, checkout, pedidos, reservas,
  abandono y pendientes de pago/RLS/backups; ajustados los README de
  `apps/storefront`, `apps/admin` y `apps/platform-admin`.
- Anotada la sesión 29 para indicar que la restauración del backup sí se
  verificó en la sesión 30; actualizado el estado de Git del runbook para que
  no dependa de un conteo fijo de archivos.
- No se modificó código funcional, schema, `.env`, backups ni datos. No se
  ejecutaron migraciones, seeds, restauraciones ni SQL de escritura. No se
  hizo `git add`, commit ni push.

### Validaciones ejecutadas

- `npm run typecheck`: OK en los 5 workspaces.
- `npx prisma validate`: schema válido.
- Tests API focalizados (`abandon-token`, `checkout-view`, `shipping-changed`,
  `shipping-config`): 4 archivos, **30/30** pruebas con mocks.
- `npm run test -w apps/storefront`: 9 archivos, **58/58** pruebas; se
  mantienen advertencias `act(...)` en `HeroCarousel`.
- `npx prettier --check` sobre los 11 documentos modificados: OK.
- Verificación propia de enlaces relativos en los documentos modificados: OK.
- No se ejecutó la suite de integración de API ni E2E de navegador; no se
  migró `ecommerce_saas_test`.

### Bloqueantes y pendientes

- El código, los tests y la migración nueva siguen sin versionar/commitear.
- `ecommerce_saas_dev` sigue con 8 migraciones aplicadas y 7 pendientes; la
  migración `20261021120000_shipping_abandon_review` continúa sin seguimiento.
- Sin tarifas reales en `store_shipping_configs`, el checkout de producción no
  puede confirmarse.
- No hay pagos reales, endpoints/scheduler de recupero, panel de abandonados,
  E2E de navegador ni copia externa de backups.

### Próxima tarea concreta

Revisar esta documentación y decidir el versionado del código y la migración;
autorizar la ventana de migración con el runbook y, después, migrar
`ecommerce_saas_test` para volver a ejecutar la suite de integración.

## 2026-10-21 (sesión 31) — Cierre de preparación previo a migrar

### Ejecutado

- Auditoría de solo lectura del estado previo: 14 tablas, 8 migraciones
  aplicadas y 7 pendientes, 0 fallidas. Se confirmaron los hashes de las 8
  aplicadas y de las 7 pendientes contra el runbook.
- Se corrigieron las referencias que afirmaban 0 movimientos de inventario:
  la base actual y el informe de restauración registran **50** movimientos
  `INBOUND` (sesión 28 en esta bitácora y secciones 1, 4 y 7 del runbook).
- Backup: hash, 14 conteos y 8 migraciones coinciden con el informe de
  restauración. Las marcas de tiempo máximas de las tablas mutables son del
  `2026-10-17 22:21:13.293` o anteriores, previas al backup
  (`2026-10-21 13:19:34 UTC`). No se detectaron escrituras posteriores; no se
  generó un backup nuevo ni se restauró.
- Se documentó la vigencia del backup y las verificaciones posteriores en el
  runbook: 23 tablas, 15/15 migraciones y 0 pendientes, 9 tablas nuevas,
  enums/índices/FKs/checks, stock, tienda/productos, ausencia de filas de
  configuración de envío y estado de `ecommerce_saas_test` sin conectarse.
- Código dependiente de la migración nueva: `storeShippingConfig`,
  `reviewShipping*`, `abandonToken` y los tipos de reserva coinciden con el
  schema y el SQL. No se modificó código. Se detectaron comentarios residuales
  que aún dicen “sin reserva de stock” en `order-service.ts`, `order-controller.ts`,
  `routes.ts` y `schema.prisma`; son documentación obsoleta, no un fallo de
  ejecución, y no se tocaron por la restricción de esta tarea.
- Clasificación de archivos: A (código/migración: módulos storefront,
  `prisma/schema.prisma`, `prisma.config.ts`, migración nueva), B (tests y docs
  funcionales), C (backup e informes operativos), D (artefactos previos:
  `.bak`, `test-vitest-import.ts`, scripts sueltos y `{`). No se agregó nada a
  Git, no se hizo commit ni push.
- No se ejecutaron migraciones, `db push`, seeds, backfills, restauraciones ni
  SQL de escritura. `ecommerce_saas_dev` y `ecommerce_saas_test` quedaron
  intactas.

### Validaciones ejecutadas

- `npm run typecheck`: OK en los 5 workspaces.
- Tests API targeted (`abandon-token`, `checkout-view`, `shipping-changed`,
  `shipping-config`): 4 archivos, **30/30** pruebas; usan mocks y no abren
  conexiones de escritura.
- `npm run test -w apps/storefront`: 9 archivos, **58/58** pruebas; solo
  advertencias de `act(...)` en `HeroCarousel`, sin fallos.
- `npx prisma validate`: schema válido.
- Queries 5.0/5.12/5.13 del runbook probadas en solo lectura: 23 esperadas/14
  presentes/9 faltantes; `1 | 50 | 58 | 0`; ambas bases existentes.
- `npx prettier --check docs/PROGRESS.md docs/DB_MIGRATIONS_RUNBOOK.md`: OK.
- No se ejecutó la suite de integración de API ni E2E; no se migró ni modificó
  `ecommerce_saas_test`.

### Bloqueantes y pendientes

- Migración nueva y código dependiente siguen sin versionar/commitear; requiere
  decisión y autorización antes de la ventana.
- Backup local sin copia externa; si se detectan cambios antes de migrar,
  repetirlo con autorización.
- Sin `SHADOW_DATABASE_URL`: no se ejecutó `migrate diff`.
- Sin filas en `store_shipping_configs`; el checkout de producción responde
  `503` hasta configurar tarifas reales.
- La suite de integración sigue pendiente y `ecommerce_saas_test` no fue
  migrada.

### Próxima tarea concreta

Revisar y aprobar el estado de Git de la migración y del código; autorizar la
ventana, repetir el preflight, aplicar las 7 migraciones con
`npx prisma migrate deploy` y ejecutar las consultas de la sección 5 del
runbook. No combinar con seeds, tarifas ni cambios de código.

## 2026-10-21 (sesión 30) — Restauración aislada del backup verificada

### Ejecutado

- Prechecks: archivo exacto, `52628` bytes, SHA-256
  `7db434fc67555522ce43d873ba2e96741fd35aa9c787ea3e358565d92941839d`
  coincidente, `pg_restore -l` legible, contenedor healthy y PostgreSQL
  16.15.
- Base temporal única `storevt_restore_verify_20261021_102719`, creada desde
  `template0` en UTF8. Se confirmó que no existía y que no era
  `ecommerce_saas_dev` ni `ecommerce_saas_test`.
- Restauración con `pg_restore --exit-on-error --single-transaction
--no-owner --no-privileges`: código de salida **0**, sin errores.
- Verificación: 14/14 tablas, `_prisma_migrations` 8/8 exitosas, 1 tenant,
  1 store, 2 usuarios, 50 productos, 58 variantes y 0 stock negativo. Los
  conteos de las 14 tablas coinciden con `ecommerce_saas_dev`.
- Limpieza: `dropdb` sobre el nombre exacto
  `storevt_restore_verify_20261021_102719`; la base temporal ya no existe.
- `ecommerce_saas_dev` conserva 14 tablas, 8 migraciones y los mismos
  conteos; `ecommerce_saas_test` sigue existiendo. El hash del backup no
  cambió.
- Informe completo: `docs/DB_RESTORE_TEST_20261021_102719.md`.

### Estado posterior

- Restauración del backup **probada**; no se aplicaron migraciones.
- No se escribió en `ecommerce_saas_dev` ni en `ecommerce_saas_test`; solo se
  creó y eliminó la base temporal autorizada.
- No se hicieron commits, push ni deploy.

### Limitaciones

- No se ejecutaron tests de integración ni E2E.
- `ecommerce_saas_test` no fue migrada ni inspeccionada.
- El backup sigue en el mismo host y sin copia externa verificada.
- Un primer bucle de conteo por tabla falló por comillas de PowerShell; fue
  solo lectura y se repitió correctamente sin impacto en las bases.

### Próxima tarea concreta

Aprobar el estado de Git del código y de `20261021120000_shipping_abandon_review`;
después autorizar la ventana de mantenimiento y aplicar las siete migraciones
con `npx prisma migrate deploy`, sin seeds ni tarifas en la misma ventana.

## 2026-10-21 (sesión 29) — Backup verificado previo a migraciones

### Ejecutado

- Hash SHA-256 de `20261021120000_shipping_abandon_review/migration.sql`
  confirmado sin cambios:
  `20db1ab3f7e7eb9bd4845351a45aff96cb423f29fe3337cd5049fa1dfb25cd88`.
  La migración sigue sin seguimiento en Git y no fue modificada.
- Preflight: contenedor `tienda-saas-db-1` healthy, PostgreSQL y `pg_dump`
  16.15, destino `ecommerce_saas_dev`, 8 migraciones aplicadas/7 pendientes,
  0 conexiones ajenas, 0 stock negativo.
- Backup lógico custom con `pg_dump` dentro del contenedor y copia con
  `docker cp`:
  `backups/ecommerce_saas_dev_20261021_101934_948.dump`.
- Tamaño: `52628` bytes. SHA-256:
  `7db434fc67555522ce43d873ba2e96741fd35aa9c787ea3e358565d92941839d`;
  el hash del archivo dentro del contenedor coincide.
- `pg_restore -l` leyó el archivo sin errores: formato CUSTOM, gzip, 100
  entradas de TOC, 14/14 tablas y 14/14 entradas `TABLE DATA`, incluida
  `_prisma_migrations`.
- Informe completo: `docs/DB_BACKUP_20261021_101934.md`.

### Estado posterior

- `prisma migrate status` sigue en 15/8/7; `_prisma_migrations` conserva 8
  filas. El backup no alteró el esquema.
- Git conserva los cambios previos; `backups/` y el informe nuevo quedan sin
  seguimiento. No se hicieron commits.

### No ejecutado / limitaciones

- No se restauró el backup en ninguna base, ni siquiera descartable; la
  restauración no está probada.
  > Actualización (sesión 30, 2026-10-21): la restauración sí se completó en
  > una base temporal y quedó verificada en
  > `docs/DB_RESTORE_TEST_20261021_102719.md`. Esta limitación ya no aplica.
- No se aplicaron migraciones ni se ejecutó SQL de escritura.
- `pg_restore -l` valida el índice del archivo, no los conteos ni la integridad
  lógica de las filas.
- El backup está en el mismo host que el contenedor; no hay copia externa ni
  política de retención verificada.

### Próxima tarea concreta

Solicitar autorización para restaurar este backup en una base descartable
separada y verificar conteos. No tocar `ecommerce_saas_dev` ni aplicar
migraciones hasta completar esa prueba.

## 2026-10-21 (sesión 28) — Preparación de migraciones pendientes (solo lectura)

### Verificado

- `npx prisma migrate status`: 15 migraciones, 8 aplicadas y 7 pendientes.
  `_prisma_migrations` confirma las 8 aplicadas con `finished_at`, sin rollback
  ni logs; los checksums SHA-256 locales de esas 8 coinciden con la base.
- Base `ecommerce_saas_dev` en PostgreSQL `16.15`; 14 tablas públicas, 1 tenant,
  1 tienda, 2 usuarios, 50 productos y 58 variantes; 0 variantes con stock
  negativo y 50 movimientos de inventario (`INBOUND`). Corrección 2026-10-21:
  el valor 0 era un error de conteo; el informe de restauración y la base actual
  registran 50.
- Las 9 tablas nuevas, los 6 enums nuevos, `tenants.orderSequence`, las columnas
  `reviewShipping*` y los índices/checks pendientes no existen todavía.
- Contenedor `tienda-saas-db-1` (`postgres:16-alpine`) `running/healthy`;
  `pg_dump`, `pg_restore` y `psql` 16.15 disponibles dentro del contenedor; no
  hay cliente PostgreSQL en el PATH del host.
- `SHADOW_DATABASE_URL` no está configurada; por eso no se ejecutó
  `prisma migrate diff`. El datasource apunta a `ecommerce_saas_dev`; la base
  de pruebas es `ecommerce_saas_test`.

### Documentación preparada

- Nuevo `docs/DB_MIGRATIONS_RUNBOOK.md`: auditoría de las 7 migraciones, orden
  y dependencias, riesgos, backup con `pg_dump` custom dentro del contenedor,
  validación de restauración en base descartable, plan con
  `prisma migrate deploy`, condiciones de aborto, recuperación y consultas SQL
  de verificación de solo lectura.
- No se ejecutó el backup, no se aplicó ninguna migración y no se escribió en
  ninguna base.
- La migración `20261021120000_shipping_abandon_review` está sin seguimiento en
  Git; el código actual ya depende del esquema nuevo y no debe iniciarse contra
  desarrollo antes de migrar.

### Comandos y resultados reales

- `npx prisma migrate status`: 15/8/7 y destino `ecommerce_saas_dev`.
- Consultas de solo lectura a `_prisma_migrations`, `pg_class`,
  `information_schema`, `pg_constraint`, `pg_indexes`, `pg_type` y conteos de
  datos: sin objetos pendientes ni stock negativo.
- `docker exec ... psql`: servidor `16.15`; `pg_dump`/`pg_restore` `16.15`.
- No se ejecutaron `migrate deploy/dev/reset`, `db push`, seeds, backfills ni
  SQL de escritura.

### Bloqueantes y pendientes

- Aprobar/versionar la migración nueva y el estado del árbol de trabajo.
- Autorizar y ejecutar el backup; probar la restauración en una base separada.
- No hay configuración de envío para la tienda: en producción el checkout
  responde `503 SHIPPING_UNAVAILABLE` hasta cargar tarifas reales (B7.2).
- La suite de integración de API sigue sin ejecutarse; `ecommerce_saas_test` no
  fue migrada ni inspeccionada en esta sesión.

### Próxima tarea concreta

Revisar y aprobar la migración nueva y la ventana de mantenimiento; ejecutar el
backup verificado; aplicar las 7 migraciones con `npx prisma migrate deploy` y
correr la verificación de la sección 5 del runbook. No combinar con seeds,
tarifas ni cambios de código.

## 2026-10-21 (sesión 27) — Cierre integral del checkout: revisión de envío y UI

### Implementado

- `CheckoutView` expone `session.review` nullable con `subtotal`,
  `shippingTotal`, `shippingMethod` y `total`. El total se calcula en el
  servidor a partir de los centavos persistidos; las sesiones sin baseline
  devuelven `null` y no se inventa un importe.
- Storefront: `CheckoutPage` muestra subtotal revisado, método/costo de envío
  y total; antes de REVIEW conserva el subtotal server-side del carrito.
  Mapea `SHIPPING_CHANGED`, `SHIPPING_UNAVAILABLE` y
  `SHIPPING_METHOD_INVALID`. Ante cambio o falta de tarifa bloquea
  “Confirmar compra” hasta que “Verificar resumen” renueve el baseline; un
  fallo al reverificar no libera el bloqueo y solo un REVIEW exitoso lo
  renueva. Sin total revisado la confirmación también queda deshabilitada. Los precios de
  línea se muestran unitarios (`c/u`), sin multiplicar dinero en el frontend.
  `CartPage` también dejó de calcular el subtotal de línea: muestra el precio
  unitario y el subtotal canónico del servidor.
- `generateAbandonToken` traduce la violación de FK `P2003` (carrito/tenant
  borrado entre lectura e INSERT) a `404 CART_NOT_FOUND`; cualquier otro error
  se propaga. Se agregaron pruebas para `P2003` y para no ocultar fallos.
- `shipping-config.service`: los valores provisionales (0/5000/10000) se
  permiten en `development` y `test`; producción sin fila sigue respondiendo
  `503 SHIPPING_UNAVAILABLE`. Se actualizó la documentación del servicio y de
  la migración.
- Tests nuevos: `checkout-view.test.ts` (3) y `shipping-config.test.ts` (6);
  `abandon-token.test.ts` pasó de 14 a 16 casos; `CheckoutPage.test.tsx` pasó
  de 7 a 11 casos (incluye que un fallo al reverificar no desbloquee la
  confirmación).

### Auditoría de migraciones

- Revisión estática de las 7 migraciones pendientes: `cart_persisted`,
  `cart_single_active`, `checkout_session`, `order_pending`,
  `checkout_review_total`, `stock_reservation` y
  `shipping_abandon_review`. No se detectaron tablas, columnas, enums ni
  índices duplicados; el orden respeta dependencias (carts → checkout →
  orders → reservations → shipping/abandon).
- La migración nueva agrega tablas/columnas aditivas, FKs cascade coherentes,
  unique de `storeId` y `tokenHash`, CHECKs de tarifas no negativas y ningún
  backfill.
- Consulta de solo lectura a `ecommerce_saas_dev`: 0 variantes con
  `stock < 0` (el CHECK de la migración de reservas no debería fallar por
  datos existentes); `store_shipping_configs` y `abandon_tokens` no existen y
  las columnas `reviewShipping*` aún no están en `checkout_sessions`. No se
  escribió ni migró nada.

### Comandos y resultados reales

- `npm run typecheck` (raíz, 5 workspaces): OK.
- `npx vitest run tests/abandon-token.test.ts tests/shipping-config.test.ts
tests/shipping-changed.test.ts tests/checkout-view.test.ts`: 4 archivos,
  **30/30** (16 + 6 + 5 + 3).
- `npm run test -w apps/storefront`: 9 archivos, **58/58**.
- `npm run build -w apps/api -w apps/storefront`: OK; Vite transformó 56
  módulos y generó el bundle de producción.
- `npx prisma validate`: schema válido. `npx prisma migrate status`: 15
  migraciones, 7 pendientes; ninguna aplicada.
- `npx prettier --write` sobre los archivos modificados: conforme (el SQL no
  tiene parser de Prettier). `git diff --check`: sin errores de whitespace.
- No hubo escrituras en base, migraciones, commits, push ni deploy.

### Limitaciones y pendientes

- Suite de integración de API **no ejecutada**: escribe en
  `ecommerce_saas_test` y requiere la migración aplicada. No se tocó esa base.
- Migración nueva no aplicada; desarrollo sigue sin las tablas nuevas. Antes
  de desplegar hay que aplicarla y configurar tarifas reales por tienda.
- No hay endpoint administrativo de tarifas ni UI de configuración (B7.2).
  Sin fila, producción responde `SHIPPING_UNAVAILABLE`.
- El cobro real (Mercado Pago) sigue en Fase 6: la opción se muestra como
  “próximamente” y el pedido queda PENDING; no se simula un pago aprobado.
- Persisten artefactos sin seguimiento previos (`.bak`, `.bat`, `check_db.js`,
  `estructura.txt`, etc.); no se modificaron ni eliminaron.
- No se ejecutó E2E con navegador real ni suite API completa.

### Próxima tarea concreta

Aplicar la migración con autorización, configurar tarifas reales y ejecutar la
suite de integración completa; después implementar el endpoint/UI
administrativo de envíos (B7.2) y el cobro real (Fase 6).

## 2026-10-21 (sesión 26) — Auditoría pre-commit: envío en REVIEW y tokens de abandono

### Implementado

- `StoreShippingConfig` + servicio de lectura (`getStoreShippingConfig`,
  `getShippingTotal`, `getShippingRates`) con `AppError`: `503
SHIPPING_UNAVAILABLE` sin configuración fuera de desarrollo y `422
SHIPPING_METHOD_INVALID` para métodos desconocidos. Tarifas provisionales
  solo para desarrollo (0/5000/10000), sin filas ni backfill.
- `CheckoutSession.reviewShippingTotal`/`reviewShippingMethod` y
  `CheckoutRepository.setReview` atómico. REVIEW exige método de envío y
  persiste subtotal + tarifa + método calculados en servidor; se eliminó el
  fallback a envío cero y la escritura directa desde el servicio.
- `assertShippingReviewMatches` en `order-service`: exige baseline de envío,
  compara método e importe en centavos y responde `422 SHIPPING_CHANGED` si
  cambió. La creación del pedido valida envío antes de incrementar
  `Tenant.orderSequence`; subtotal, envío y total se persisten con dos
  decimales.
- `AbandonToken` (hash único, TTL 24 h, FKs cascade) y servicios de
  generación/consumo: generación acotada por tenant, consumo transaccional con
  reclamo del token y reactivación del carrito acotada por `tenantId` y estados
  `ACTIVE|ABANDONED`; resultados `SUCCESS|EXPIRED|USED|INVALID`.
  `ensureAbandonedStatus` ya no inventa `'NONE' as CartStatus`, persiste
  `ABANDONED` y `EXPIRED`, y no usa una conexión sin uso.
- `prisma.config.ts`: `shadowDatabaseUrl` se omite si está vacío (fix P1013);
  `AbandonToken` sin índice redundante sobre `tokenHash`; schema formateado.
- Migración nueva `20261021120000_shipping_abandon_review` **preparada, no
  aplicada**: crea `store_shipping_configs` y `abandon_tokens`, agrega las dos
  columnas de revisión de envío y CHECKs de tarifas no negativas.
- Tests unitarios reescritos: `abandon-token.test.ts` (14) y
  `shipping-changed.test.ts` (5), sin acceso a base real.

### Comandos y resultados reales

- `npm run typecheck` (raíz, 5 workspaces) y `npm run typecheck -w apps/api`:
  OK, sin errores (antes y después del formateo final).
- `npx prisma format`: schema formateado; `npx prisma validate`: “The schema
  at prisma\schema.prisma is valid”.
- `npx prisma migrate status`: 15 migraciones, 7 pendientes (las 6 previas +
  `20261021120000_shipping_abandon_review`); no se aplicó ninguna.
- `npx vitest run tests/abandon-token.test.ts tests/shipping-changed.test.ts`:
  2 archivos, **19/19** en verde.
- `npx prettier --check` sobre los archivos modificados: conforme.
- `git diff --check`: sin errores de whitespace (solo avisos LF→CRLF de Git).

### Limitaciones y pendientes

- Suite de integración de API y storefront **no ejecutada** en esta sesión:
  escribe en `ecommerce_saas_test`; no se tocó ninguna base.
- Migración no aplicada; el desarrollo sigue con 8 migraciones y sin las
  tablas nuevas. Antes de desplegar hay que aplicarla y configurar una fila de
  envíos por tienda.
- No hay endpoint administrativo de tarifas ni backfill; sin fila, producción
  responde `SHIPPING_UNAVAILABLE`.
- El storefront aún no muestra la tarifa revisada (`CheckoutView` no expone
  `reviewShippingTotal`) y no mapea `SHIPPING_CHANGED`.
- `generateAbandonToken` valida tenant pero no usa transacción; queda una
  carrera menor ante borrado concurrente del carrito.
- Artefactos sin seguimiento previos (`.bak`, scripts `.bat`, `check_db.js`,
  etc.) no fueron modificados ni eliminados.

### Próxima tarea concreta

Aplicar la migración en el entorno correspondiente (con autorización),
configurar tarifas reales y ejecutar la suite de integración completa; luego
exponer la tarifa de envío y `SHIPPING_CHANGED` en el storefront.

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
