# Cobertura de envíos por distancia de ruta (50 km)

Estado de esta implementación: **código implementado, feature flag apagado por
defecto, sin migraciones y sin escrituras en DEV ni producción.**

- Proveedor inicial: **Geoapify** (geocodificación + ruteo vehicular).
- Origen: **Molinedo 2502, Lanús Oeste** (coordenadas a configurar).
- Límite automático: **50.000 m inclusive**; más de 50.000 m deriva a
  cotización manual por WhatsApp.
- Las **zonas explícitas** siguen teniendo prioridad absoluta. CABA conserva
  `local_delivery` a **ARS 10.000** y el retiro conserva **ARS 0**.
- El **backend** es la única autoridad: el cliente no puede enviar distancia,
  cobertura ni precio.

## 1. Arquitectura

| Archivo                                                      | Responsabilidad                                                  |
| ------------------------------------------------------------ | ---------------------------------------------------------------- |
| `apps/api/src/modules/geo/types.ts`                          | Contratos (`GeoResolver`, `GeoResolution`, errores tipados).     |
| `apps/api/src/modules/geo/config.ts`                         | Lectura y validación de variables de entorno.                    |
| `apps/api/src/modules/geo/cache.ts`                          | Caché TTL/LRU en memoria.                                        |
| `apps/api/src/modules/geo/geoapify-provider.ts`              | Adaptador HTTP desacoplado (geocoding y routing).                |
| `apps/api/src/modules/geo/resolver.ts`                       | Geocodificación, precisión, ambigüedad, partido de Lanús y ruta. |
| `apps/api/src/modules/geo/coverage.ts`                       | Traduce la resolución a cobertura/tarifa o derivación manual.    |
| `apps/api/src/modules/geo/index.ts`                          | Singleton perezoso e inyección para pruebas.                     |
| `apps/api/src/modules/storefront/shipping-config.service.ts` | Prioridad zonas → distancia, contrato de cotización y errores.   |
| `apps/api/src/modules/storefront/order-service.ts`           | Revalidación dentro de la transacción de pedido (solo caché).    |

El adaptador no conoce checkout, pedidos ni precios. El módulo `geo` no conoce
el esquema de base de datos. Se puede sustituir Geoapify implementando
`GeocodingProvider` y `RoutingProvider`.

## 2. Orden de decisión

1. **Retiro**: `pickup`, ARS 0, sin consultar geolocalización.
2. **Zona explícita activa** que coincida por provincia/ciudad/CP: se respeta
   su método y tarifa. Si la zona existe pero no tiene tarifas válidas, se
   devuelve indisponibilidad y **no** se cae a distancia.
3. **Distancia** (solo si `SHIPPING_DISTANCE_ENABLED=true` y la tienda es la
   configurada):
   - Geocodificación con precisión de edificio/calle y confianza mínima.
   - Detección del **partido de Lanús** por `county`/`city` estructurados del
     proveedor (nunca por el texto que escribió el comprador).
   - Ruta vehicular desde el origen.
   - Si es Lanús: tarifa de Lanús (`SHIPPING_LANUS_PRICE`), o la general si
     aquella falta.
   - Si no es Lanús y la ruta es `<= SHIPPING_MAX_ROUTE_METERS`: tarifa general
     (`SHIPPING_DISTANCE_PRICE`).
   - Si supera el límite: `MANUAL_QUOTE_REQUIRED` (WhatsApp).
   - Si la ubicación es imprecisa/ambigua o falta calle/altura:
     `MANUAL_QUOTE_REQUIRED`.
   - Si el proveedor falla o falta configuración: `RATES_UNAVAILABLE` (sin
     precio automático).
4. **Sin coincidencia**: se conserva el comportamiento anterior
   (`NOT_COVERED` o `RATES_UNAVAILABLE`).

## 3. Variables de entorno

Todas son opcionales y el flag está apagado por defecto. Las claves y el número
de WhatsApp son secretos locales: **no versionar valores reales**.

| Variable                               | Default    | Descripción                                                                           |
| -------------------------------------- | ---------- | ------------------------------------------------------------------------------------- |
| `SHIPPING_DISTANCE_ENABLED`            | `false`    | Activa la cobertura por distancia.                                                    |
| `SHIPPING_DISTANCE_STORE_ID`           | vacío      | Tienda a la que aplica. Obligatoria con el flag activo; no se aplica a otras tiendas. |
| `SHIPPING_ORIGIN_LAT`                  | vacío      | Latitud del origen (Molinedo 2502).                                                   |
| `SHIPPING_ORIGIN_LNG`                  | vacío      | Longitud del origen.                                                                  |
| `SHIPPING_LANUS_PRICE`                 | vacío      | Tarifa automática para todo el partido de Lanús (ARS).                                |
| `SHIPPING_DISTANCE_PRICE`              | vacío      | Tarifa automática general dentro del radio (ARS).                                     |
| `SHIPPING_MAX_ROUTE_METERS`            | `50000`    | Límite exacto de ruta.                                                                |
| `SHIPPING_WHATSAPP_NUMBER`             | vacío      | Número comercial solo dígitos, con código de país. Si falta, no se genera enlace.     |
| `GEOAPIFY_API_KEY`                     | vacío      | Clave del proveedor. Solo backend.                                                    |
| `GEOAPIFY_TIMEOUT_MS`                  | `3000`     | Timeout por solicitud (500–15000).                                                    |
| `GEOAPIFY_MAX_RETRIES`                 | `1`        | Reintentos ante timeout/429/5xx/red (0–3).                                            |
| `GEOAPIFY_RETRY_DELAY_MS`              | `200`      | Espera base entre reintentos.                                                         |
| `GEOAPIFY_MIN_CONFIDENCE`              | `0.8`      | Confianza mínima de geocodificación (0–1).                                            |
| `GEOAPIFY_TOTAL_DEADLINE_MS`           | `8000`     | Deadline total compartido por geocodificación y ruteo.                                |
| `GEOAPIFY_MAX_CONCURRENT`              | `5`        | Solicitudes simultáneas máximas contra el proveedor.                                  |
| `GEOAPIFY_DAILY_CREDIT_BUDGET`         | `3000`     | Créditos máximos por día (se reinicia a las 00:00 UTC).                               |
| `SHIPPING_GEO_CACHE_TTL_MS`            | `86400000` | TTL de caché para resoluciones confiables (24 h por defecto).                         |
| `SHIPPING_GEO_UNRELIABLE_CACHE_TTL_MS` | `300000`   | TTL corto para resoluciones no confiables (5 min por defecto).                        |
| `SHIPPING_GEO_CACHE_MAX_ENTRIES`       | `500`      | Tamaño máximo de caché en memoria.                                                    |

Plantilla sin valores en `.env.example`.

## 4. Geoapify: uso, cuotas y atribución

- Geocodificación: `GET https://api.geoapify.com/v1/geocode/search` con
  `format=json`, filtro `countrycode:ar`, idioma `es` y `bias` hacia el origen.
- Ruta: `GET https://api.geoapify.com/v1/routing` con `mode=drive` y
  `units=metric`; se usa `properties.distance` en metros.
- Cada solicitud de geocodificación o ruteo consume **1 crédito**.
- Plan gratuito de referencia: **3.000 créditos/día** y **5 req/s**.
  Plan pago de referencia: **USD 59/mes por 10.000 créditos/día**.
- **Atribución obligatoria** de Geoapify en la interfaz pública cuando la
  funcionalidad se active (enlace o mención según sus términos vigentes).
- La clave nunca se envía al frontend ni se registra en logs. Los errores
  expuestos no incluyen URL, clave ni cuerpo del proveedor.

Antes de activar en producción, verificar los términos y cuotas vigentes del
proveedor; los valores anteriores son referencia, no una garantía contractual.

## 5. Comportamiento ante fallos

| Situación                                        | Resultado                                                                    |
| ------------------------------------------------ | ---------------------------------------------------------------------------- |
| Flag apagado / otra tienda                       | `DISABLED` → comportamiento por zonas.                                       |
| Flag activo sin tienda objetivo                  | El arranque falla con `GeoConfigError`; las demás tiendas siguen por zonas.  |
| Tienda configurada sin clave, origen o tarifa    | `CONFIG_MISSING` → `RATES_UNAVAILABLE` solo para esa tienda.                 |
| Falta calle o altura                             | `MANUAL_QUOTE_REQUIRED` (`ADDRESS_INCOMPLETE`).                              |
| Baja confianza o precisión de área               | `MANUAL_QUOTE_REQUIRED` (`LOW_PRECISION`).                                   |
| Dos candidatos casi empatados en zonas distintas | `MANUAL_QUOTE_REQUIRED` (`AMBIGUOUS_ADDRESS`).                               |
| Timeout, 429, 5xx, red, JSON inválido            | Reintentos controlados y luego `RATES_UNAVAILABLE` (`PROVIDER_UNAVAILABLE`). |
| Ruta inválida                                    | `RATES_UNAVAILABLE` (`PROVIDER_UNAVAILABLE`).                                |
| Falta tarifa configurada                         | `RATES_UNAVAILABLE` (`CONFIG_MISSING`).                                      |
| Distancia `> 50.000 m`                           | `MANUAL_QUOTE_REQUIRED` (`OUT_OF_RANGE`).                                    |

No existe banda de incertidumbre: `49.999`, `50.000` y `50.001` se evalúan con
el límite exacto.

## 6. Caché y transacciones

- Caché TTL/LRU **en memoria** por proceso; no requiere esquema.
- Clave: tienda + calle + altura + ciudad + provincia + CP normalizados.
- Se cachean resoluciones `RESOLVED` y `UNRELIABLE`; los fallos transitorios no
  se cachean.
- La creación de pedido revalida la cotización **dentro de una transacción**.
  Para no hacer I/O de red con locks abiertos, usa `geoCacheOnly: true`: si la
  resolución no está en caché, falla de forma segura
  (`RATES_UNAVAILABLE`) y no cobra automáticamente. La revisión previa
  (`REVIEW`) deja la resolución en caché.

## 7. Interfaz

- Storefront: si la cobertura es `MANUAL_QUOTE_REQUIRED`, muestra el motivo,
  la distancia estimada cuando existe y un enlace `wa.me` si el número está
  configurado. No se muestra tarifa automática.
- Si no hay número configurado, muestra la indicación de coordinar por
  WhatsApp sin inventar un enlace.
- Admin: el probador envía provincia/ciudad/CP y, cuando se completan juntas,
  calle y altura por `POST` (sin PII en la URL). Muestra cobertura, métodos,
  motivo, distancia y enlace de WhatsApp cuando corresponde.

## 8. Activación y rollback

Activación (solo con autorización explícita y tarifas aprobadas):

1. Configurar `GEOAPIFY_API_KEY` como secreto del entorno.
2. Configurar `SHIPPING_ORIGIN_LAT` / `SHIPPING_ORIGIN_LNG` verificados.
3. Configurar `SHIPPING_DISTANCE_STORE_ID`.
4. Configurar `SHIPPING_LANUS_PRICE` y `SHIPPING_DISTANCE_PRICE` aprobadas.
5. Configurar `SHIPPING_WHATSAPP_NUMBER`.
6. Verificar que CABA y el retiro siguen iguales.
7. Recién entonces `SHIPPING_DISTANCE_ENABLED=true` y reiniciar el proceso.
8. Ejecutar pruebas de aceptación con direcciones controladas.

Rollback:

1. `SHIPPING_DISTANCE_ENABLED=false`.
2. Reiniciar el proceso.
3. No hay migraciones ni datos que revertir.

Con el flag apagado el comportamiento es idéntico al anterior: solo zonas
explícitas y retiro.

## 9. Pruebas ejecutadas en esta etapa

Comandos y resultados reales:

- `npm run typecheck` → código 0 en todos los workspaces.
- API (sin base): `npx vitest run tests/geo-cache.test.ts tests/geo-config.test.ts tests/geo-index.test.ts tests/geo-resolver.test.ts tests/geoapify-provider.test.ts tests/shipping-distance.test.ts tests/shipping-config.test.ts tests/shipping-coverage-unit.test.ts tests/shipping-changed.test.ts`
  → **9 archivos, 117 pruebas aprobadas**.
- Admin: `npx vitest run src/pages/ShippingPage.test.tsx`
  → **9 pruebas aprobadas**.
- Storefront: `npx vitest run src/pages/CheckoutPage.test.tsx src/lib/api.test.ts`
  → **24 pruebas aprobadas**.
- Validación: `npx vitest run` en `packages/validation`
  → **49 pruebas aprobadas**.
- `npx prettier --check` sobre los archivos de código modificados → sin
  diferencias.

Cobertura de las pruebas nuevas:

- Zona CABA con prioridad y ARS 10.000 exactos; retiro ARS 0.
- Lanús por división administrativa; otra localidad no se clasifica como Lanús.
- Límite exacto 49.999 / 50.000 / 50.001 m y formato sin redondeo engañoso.
- Coordenadas inválidas, baja confianza, precisión de área y ambigüedad.
- Timeout por solicitud, deadline total, 429 con `Retry-After`, 500, JSON
  inválido, error de red, aborto durante el cuerpo y falta de clave.
- Circuit breaker con recuperación, límite de concurrencia y presupuesto diario.
- Caché TTL/LRU, TTL corto de resultados no confiables y modo `cacheOnly` en
  transacción; los fallos transitorios no se cachean.
- Aislamiento multi-tenant: otra tienda no hereda `CONFIG_MISSING` ni comparte
  caché; sin tienda objetivo el resolutor queda deshabilitado.
- Cliente intentando imponer distancia, cobertura, precio o subtotal.
- Falta de tarifas → sin precio automático; moneda distinta de ARS conserva
  zonas.
- Integración completa geocodificación → ruta → tarifa con proveedores
  simulados (Lanús y dirección fuera de 50 km).

Las suites que requieren Postgres (`shipping-admin`, `order`, `checkout`) no se
ejecutaron en esta sesión porque no había base levantada; quedan pendientes de
una ventana con la base de pruebas aislada. No se hicieron llamadas reales a
Geoapify.

## 10. Bloqueos y decisiones comerciales pendientes

1. **Tarifas automáticas**: no hay valores aprobados/persistidos para Lanús ni
   para el radio de 50 km. Sin `SHIPPING_LANUS_PRICE` y
   `SHIPPING_DISTANCE_PRICE` la cobertura automática queda indisponible.
2. **Número de WhatsApp**: falta el número comercial; sin él no se genera
   enlace.
3. **Coordenadas del origen**: faltan latitud/longitud verificadas de
   Molinedo 2502.
4. **Clave de Geoapify**: falta configurarla como secreto.
5. **Persistencia y auditoría**: hoy la regla vive en variables de entorno y la
   caché es en memoria. Para multi-instancia y auditoría se propone migración
   (sección 11), no ejecutada.
6. **Probador de cobertura del admin**: ya envía calle y altura por `POST`
   cuando se completan juntas; falta el E2E contra la base aislada.
7. **Atribución**: definir dónde se muestra la atribución de Geoapify antes de
   activar en producción.
8. **E2E**: preparar casos con la base de pruebas aislada y el guard D30/D31
   verificado, sin tocar DEV.

## 11. Propuesta de migración (NO ejecutada)

Objetivo: persistir configuración, caché compartida y auditoría de cobertura.
No se creó ningún archivo de migración ni se modificó el esquema.

### 11.1 Configuración por tienda

Nueva tabla `StoreGeoCoverageConfig` (o columnas equivalentes en
`StoreShippingConfig`):

- `id`, `tenantId`, `storeId` (único).
- `enabled` boolean.
- `provider` enum/texto (`geoapify`).
- `originLat`, `originLng` decimal.
- `lanusPrice`, `distancePrice` decimal(12,2) nullable.
- `maxRouteMeters` integer default 50000.
- `whatsappNumber` text nullable (o mantener en entorno).
- `createdAt`, `updatedAt`.

Ventaja: activar por tienda sin reiniciar y con auditoría de cambios.

### 11.2 Caché compartida

Nueva tabla `ShippingGeoResolutionCache`:

- `id`, `storeId`, `addressKey` (hash normalizado, único por tienda).
- `status`, `reason`, `isLanusPartido`.
- `latitude`, `longitude`, `distanceMeters`.
- `provider`, `resolvedAt`, `expiresAt`.

Ventaja: varias instancias comparten resultados y se reducen créditos.

### 11.3 Auditoría de checkout/pedido

Columnas en `CheckoutSession` y `Order`:

- `coverageSource` (`ZONE` | `DISTANCE` | `MANUAL` | `PICKUP`).
- `distanceMeters` integer nullable.
- `geoProvider` text nullable.
- `geoResolvedAt` timestamp nullable.
- `manualQuoteReason` text nullable.
- `originVersion` text nullable.

Ventaja: revalidar y auditar por qué se aplicó una tarifa, sin recalcular a
ciegas.

### 11.4 Pasos sugeridos

1. Revisar y aprobar el diseño de datos.
2. Crear migración en ventana con backup verificado.
3. Migrar lecturas de configuración de entorno a base con fallback.
4. Migrar caché en memoria a tabla con TTL.
5. Agregar columnas de auditoría y backfill controlado.
6. Ejecutar E2E en base aislada antes de producción.
7. Recién entonces evaluar activar el flag.

Rollback de la propuesta: las columnas/tablas nuevas son aditivas; se pueden
dejar sin uso o revertir con una migración específica en ventana.
