# Envíos y retiro (estado real)

> Última actualización: 2026-12-25. Documenta B5.2c, B7.1, B7.2, B7.3 y el
> bloque B7 implementado según D66, manteniendo D39. **No hay integración real
> con transportistas**: los adaptadores están pendientes de documentación
> oficial; no hay etiquetas, webhooks ni sincronización automática.

## 1. Alcance actual

- Retiro en local, con instrucciones configurables y disponibilidad por tienda.
- Entrega a domicilio con cobertura por zonas manuales y tarifas por reglas
  (`FLAT`, `PER_WEIGHT`, `WEIGHT_RANGE`, `VOLUMETRIC`) o, si la zona no tiene
  reglas activas para un método, por la tarifa fija histórica del método.
- Cotización, recálculo, vencimiento y validación de importes exclusivamente en
  servidor.
- Logística de productos: peso, medidas y manejo especial.
- Configuración cifrada de credenciales de transportistas y seguimiento manual
  de envíos desde el panel admin.
- Envío gratis **deshabilitado por política comercial** (D39). Ninguna regla
  puede llevar un envío a `0.00`; no existe `freeShippingMinAmount`.

Fuera de alcance: cupones/descuentos, integración real con Andreani o Correo
Argentino, etiquetas, webhooks de proveedores, retiro en sucursal de terceros,
E2E de navegador y uso de la dirección de origen en una API logística.

## 2. Configuración de tienda

`StoreShippingConfig` guarda por tienda:

- `pickupAddress`, `pickupHours`, `pickupEnabled` (default `true`) y
  `pickupInstructions`;
- `shippingEnabled` (default `true`);
- `originAddress`, `originCity`, `originProvinceCode`, `originPostalCode`
  (se guardan para uso futuro; ningún transportista las consume todavía);
- `volumetricDivisor` (default `5000`, rango `1000..20000`) y
  `quoteTtlMinutes` (default `15`, rango `1..240`);
- `specialHandlingSurcharge` (Decimal opcional);
- campos históricos de envío gratis, normalizados siempre a `false/null`.

Si no existe fila, la vista pública usa los valores provisionales de
`apps/api/src/modules/shipping/defaults.ts` para retiro. Son solo de
visualización: no crean filas ni tarifas.

## 3. Productos y logística

`Product` agrega `weightGrams`, `heightMm`, `widthMm`, `depthMm` y
`specialHandling` (`FRAGILE`, `BULKY`, `FRAGILE_BULKY` o `null`). El motor
calcula en centavos:

- peso total (si falta el peso de alguna variante, queda incompleto);
- peso volumétrico: `ceil(totalMm3 / volumetricDivisor)` (si faltan medidas de
  alguna variante, queda incompleto);
- peso facturable: máximo entre peso total y volumétrico;
- unidades y presencia de manejo especial.

Una regla que requiere un dato faltante no se aplica y la cotización informa
`MISSING_LOGISTICS_DATA`.

## 4. Zonas, métodos y tarjetas tarifarias

`ShippingZone` se acota por `tenantId + storeId` (provincia obligatoria,
localidad/prefijo opcionales, combinación única, desactivación lógica).
`ShippingZoneMethod` mantiene `local_delivery` y `standard_shipping` con tarifas
fijas positivas.

`ShippingRateRule` se acota por tienda y zona (`zoneId`) e indica método,
nombre, estrategia, prioridad, estado, recargo, mínimo y días estimados:

- `FLAT`: precio base positivo.
- `PER_WEIGHT`: base opcional y precio por kg positivo; total =
  `base + round(peso * precioKg / 1000)`.
- `WEIGHT_RANGE`: precio base positivo y rango de peso en gramos
  (`max >= min`); se exige peso total y que esté dentro del rango.
- `VOLUMETRIC`: base y precio por kg positivos; se usan peso y medidas, y se
  cobra sobre el peso facturable.
- `carrierCode`: una regla con transportista queda pendiente
  (`CARRIER_NOT_CONFIGURED`) hasta que exista un adaptador real habilitado; no
  hay cotización automática inventada.

Se aplican piso `minPrice`, recargo de regla y recargo por manejo especial de
la tienda. Cualquier precio configurado no positivo o total final no positivo se
rechaza. Las reglas se evalúan por prioridad descendente y luego por
antigüedad; se elige la primera válida. Si una zona tiene reglas activas para un
método, la tarifa fija histórica no se usa para ese método.

## 5. Cotización (server-side)

1. `pickup`: disponible si `pickupEnabled`; total `0.00`, sin dirección.
2. `delivery`: disponible si `shippingEnabled` y exige dirección válida
   (provincia, localidad y código postal de 3 a 8 dígitos).
3. Se elige la zona más específica con el mismo criterio histórico
   (localidad/prefijo, largo del prefijo, antigüedad).
4. Para la zona, se evalúan las reglas activas por método; si no hay reglas, se
   usa el método fijo de la zona.
5. Resultados de cobertura: `COVERED`, `ADDRESS_REQUIRED`, `NOT_COVERED`,
   `RATES_UNAVAILABLE`, `INVALID_POSTAL_CODE`, `SHIPPING_DISABLED`,
   `PICKUP_DISABLED`. Métodos fuera de cobertura pueden indicar
   `SHIPPING_DISABLED`, `PICKUP_DISABLED`, `INVALID_POSTAL_CODE`,
   `CARRIER_NOT_CONFIGURED`, `MISSING_LOGISTICS_DATA` o
   `RATE_CONFIG_INCOMPLETE`.
6. La cotización devuelve `quotedAt` y se considera válida durante
   `quoteTtlMinutes`; el navegador solo envía la selección del método.

La prueba de cobertura del panel usa el mismo cálculo con una dirección mínima.
Es solo lectura y no aplica envío gratis.

Errores de checkout: `SHIPPING_ADDRESS_REQUIRED`, `SHIPPING_NOT_COVERED`,
`SHIPPING_UNAVAILABLE` (503), `SHIPPING_METHOD_INVALID`, `SHIPPING_CHANGED`,
`SHIPPING_DISABLED`, `SHIPPING_PICKUP_DISABLED`,
`SHIPPING_INVALID_POSTAL_CODE`, `SHIPPING_CARRIER_NOT_CONFIGURED` (503),
`SHIPPING_MISSING_LOGISTICS_DATA` y `SHIPPING_QUOTE_EXPIRED`.

## 6. Pedido y snapshots

- Avanzar a REVIEW persiste baseline de envío, `shippingQuotedAt` y snapshot;
  antes de continuar se verifica el TTL contra `quoteTtlMinutes`.
- Al crear el pedido se recotiza dentro de la transacción con la logística real
  del carrito, se exige baseline vigente y se guardan snapshot, transportista
  efectivo y días estimados. Si la cotización venció o cambió, el comprador
  debe volver a REVIEW.
- El snapshot incluye proveedor (`storevt` o código de transportista), método,
  etiqueta, tarifa/base/recargo, moneda, destino, pesos, dimensiones, unidades,
  fecha de cotización, zona, regla, estrategia y estimación. `externalId` queda
  `null` mientras no exista integración real.
- El pedido público expone el resumen de envío y el `Shipment` con su historial.

## 7. Transportistas y seguimiento manual

- `StoreCarrierConfig` guarda por tienda y proveedor (`andreani`,
  `correo_argentino`) si está habilitado y las credenciales cifradas con
  AES-256-GCM (`v1:iv:tag:data`). La clave se lee de
  `CARRIER_CREDENTIALS_KEY` (64 hex o base64 de 32 bytes). Sin clave, guardar
  credenciales responde `422 CARRIER_CREDENTIALS_KEY_NOT_CONFIGURED`; las
  credenciales nunca se devuelven en respuestas. Actualizar sin credenciales
  nuevas conserva las existentes; no hay operación de borrado explícito.
- Cada adaptador declara su allowlist de credenciales (`andreani`: `username`,
  `password`, `contractNumber`; `correo_argentino`: `username`, `password`,
  `customerId`). Enviar una clave desconocida responde `400 VALIDATION_ERROR`
  antes de comprobar `CARRIER_CREDENTIALS_KEY` o cifrar; actualizar sin
  credenciales conserva las guardadas.
- Los adaptadores de Andreani y Correo Argentino declaran
  `PENDING_OFFICIAL_DOCUMENTATION`: no cotizan ni rastrean, responden 503
  `CARRIER_INTEGRATION_PENDING` y no verifican webhooks. Su estado es
  `NOT_CONFIGURED` o `CONFIGURED_PENDING_EXTERNAL_VALIDATION`.
- `Shipment` es único por pedido y `ShipmentEvent` registra el historial.
  Transiciones permitidas: `PENDING_PREPARATION` → `PREPARING`/
  `READY_TO_DISPATCH`/`CANCELLED`; `PREPARING` → `READY_TO_DISPATCH`/`INCIDENT`/
  `CANCELLED`; `READY_TO_DISPATCH` → `DISPATCHED`/`INCIDENT`/`CANCELLED`;
  `DISPATCHED` → `IN_TRANSIT`/`OUT_FOR_DELIVERY`/`INCIDENT`/`RETURNED`;
  `IN_TRANSIT` → `OUT_FOR_DELIVERY`/`DELIVERED`/`INCIDENT`/`RETURNED`;
  `OUT_FOR_DELIVERY` → `DELIVERED`/`INCIDENT`/`RETURNED`; `INCIDENT` →
  `READY_TO_DISPATCH`/`DISPATCHED`/`IN_TRANSIT`/`OUT_FOR_DELIVERY`/`RETURNED`.
  `DELIVERED`, `CANCELLED` y `RETURNED` son terminales.
- El admin carga transportista, tracking, URL y fecha estimada; `trackingUrl`
  solo acepta `http` o `https`. Los estados se avanzan por eventos manuales; no
  se puede marcar un pedido `CANCELLED`/`REFUNDED`. `ingestShipmentEvent` existe
  como primitiva interna idempotente para futuros proveedores, sin endpoint
  público.

## 8. Administración

Endpoints (OWNER/ADMIN, CSRF en mutaciones, alcance tenant/store, auditoría y
`Cache-Control: no-store`):

- `GET /api/v1/tenants/:tenantId/stores/:storeId/shipping`
- `POST .../shipping/coverage` con cuerpo `{ province, city, postalCode, street?, number? }`
  y CSRF: es solo lectura, pero usa `POST` para no exponer la dirección en
  URL/logs. La prueba no tiene carrito: una regla que dependa de peso o medidas
  responde `RATES_UNAVAILABLE`/`MISSING_LOGISTICS_DATA` como diagnóstico del
  panel, no como falla de la tienda.
- `PUT .../shipping`
- `POST .../shipping/zones` y `PUT .../shipping/zones/:zoneId`
- `POST .../shipping/rates`, `PUT .../shipping/rates/:rateId`,
  `DELETE .../shipping/rates/:rateId` (baja lógica)
- `PUT .../shipping/carriers/:provider`
- `PUT /api/v1/tenants/:tenantId/orders/:orderId/shipment`
- `POST /api/v1/tenants/:tenantId/orders/:orderId/shipment/events`

UI: `/envios` en `apps/admin` con configuración, tarjetas y transportistas; el
detalle de pedido muestra el panel de envío y su historial. La UI solo oculta
acciones; el backend autoriza y un store ajeno al tenant responde 404.

## 9. Estado de migraciones

- `20261021120000_shipping_abandon_review` y `20261021130000_shipping_zones`
  están aplicadas en DEV y TEST según el historial del runbook.
- `20261221150000_b7_shipping_system` está **aplicada y verificada solo en el
  TEST aislado `127.0.0.1:5433/ecommerce_saas_test`** el 2026-12-22: backup
  restaurado en base descartable, 24/24 migraciones y 32 tablas. Evidencia en
  `uploads-test/db-backups/verify_b7_20261222_232504.txt`. En DEV, TEST
  compartida y PROD **no está aplicada**.
- `20261225120000_b7_shipping_ownership_constraints` es la migración aditiva
  local de constraints/FKs compuestas, alineada con `prisma/schema.prisma`. Fue
  **validada desde cero únicamente en un PostgreSQL 16.15 aislado y descartable**
  (`127.0.0.1:5434/storevt_b7_validation`, contenedor y volumen eliminados al
  terminar): **25/25 migraciones**, 32 tablas, **7 FKs compuestas** con
  `ON DELETE CASCADE`/`ON UPDATE CASCADE`, **4 índices únicos**, 7/7 pruebas SQL
  negativas rechazadas por el constraint esperado (0 filas parciales) y el caso
  positivo aceptado. **No está aplicada ni verificada en DEV, TEST compartida,
  PROD ni TEST aislado 5433**; antes de aplicarla deben validarse datos
  históricos inconsistentes, backup, migración y rollback según el runbook. El
  código de servicio ya refuerza la pertenencia por tenant/tienda.
- El código B7 depende de estas migraciones: no desplegar contra DEV/TEST
  compartida antes de autorizar y aplicar el runbook.
- No se cargaron tarifas reales, credenciales de transportistas ni seeds.

## 10. Decisiones pendientes

1. Validar datos históricos en el entorno destino y aplicar
   `20261221150000_b7_shipping_system` en DEV/TEST compartida/PROD con ventana y
   backup autorizados; luego evaluar y aplicar
   `20261225120000_b7_shipping_ownership_constraints` con runbook.
2. Definir y ensayar backup, migración y rollback para el despliegue futuro;
   B7 no está desplegado ni listo para producción.
3. Documentación oficial y acuerdo comercial de Andreani/Correo Argentino para
   reemplazar los adaptadores pendientes.
4. Tarifas comerciales reales, dirección de origen efectiva y política de
   recargos.
5. Etiquetas, webhooks y sincronización automática de seguimiento.
6. E2E de navegador y suite completa posterior al bloque B7.

## 11. Verificación

- 2026-12-22: typecheck de todos los workspaces en verde.
- 2026-12-22: migración B7 aplicada solo en TEST aislado con backup/restore de
  verificación; estado 24/24 migraciones y 32 tablas.
- 2026-12-23 (post-auditoría): typecheck y build de producción (`npm run build`)
  en verde en shared, validation, api, admin y storefront. Pruebas focalizadas
  contra el TEST aislado: `shipping-rules-unit` 10/10, `shipping-config` 12/12,
  `shipping-settings` 5/5, `shipping-admin` 18/18, `admin-orders` 21/21,
  `checkout` 24/24 y `order` en verde. Un timeout de 20 s en `admin-orders`
  durante una corrida conjunta se revirtió al repetir el archivo aislado.
- Correcciones de auditoría: actualización de configuración transaccional con
  lock de tienda y auditoría en la misma transacción para configuración, zonas,
  reglas y transportistas; vigencia de cotización con falla cerrada para
  sesiones sin `shippingQuotedAt` y borde exacto del TTL; validación Zod de
  importes positivos alineada al CHECK de base; etiquetas de diagnóstico de
  cobertura en el panel; contrato real del endpoint de cobertura en este
  documento.
- 2026-12-25: allowlist de credenciales por adaptador implementada y cubierta
  en `shipping-rules-unit` y `shipping-admin`; el rechazo ocurre antes de
  cifrar o exigir la clave de cifrado. `CheckoutPage` agrega una guarda
  síncrona (`confirmingRef`) para impedir un segundo `createOrder` ante doble
  clic; el test de doble clic del storefront pasa.
- 2026-12-25 (TEST aislado 5433, archivos API en serie): `shipping-rules-unit`
  11/11, `shipping-config` 12/12, `shipping-settings` 5/5, `shipping-admin`
  20/20, `admin-orders` 21/21, `checkout` 24/24, `checkout-transition`,
  `checkout-view`, `order` 17/17, `shipping-changed` 5/5, `shipping-distance`
  23/23, `shipping-coverage-unit` 6/6, `admin-orders-unit` 38/38 y
  `tenant-isolation` 6/6. UI/paquetes: `packages/validation` 74/74,
  `apps/storefront` 11 archivos/78 tests y `apps/admin` 22 archivos/132 tests
  con `--no-file-parallelism`. La corrida admin paralela por defecto bajo carga
  tuvo timeouts de 5 s en `RateRulesSection`, `AbandonedPage` y
  `PaymentSettingsPage`; los archivos aislados/secuenciales pasaron y no se
  omitieron pruebas.
- 2026-12-25: `npm run typecheck` (cinco workspaces), `npm run build` y
  Prettier sobre código/documentación tocados, en verde. Dos manifiestos de
  fixtures huérfanos de una corrida API interrumpida se limpiaron solo en el
  TEST aislado 5433 (47 filas eliminadas, 0 ausentes); no se tocaron DEV, TEST
  compartida ni PROD. Suite completa de API y E2E de navegador siguen sin
  ejecutarse.
- 2026-12-25 (validación PostgreSQL 16.15 aislada y descartable,
  `127.0.0.1:5434/storevt_b7_validation`): alineación Prisma/SQL completada para
  la migración de pertenencia; **25/25 migraciones desde cero**, 32 tablas,
  **7 FKs compuestas** verificadas en catálogo (todas `CASCADE` en delete/update
  y validadas), **4 índices únicos**, ausencia de las 7 FKs simples reemplazadas
  y del índice `shipments_orderId_key`; **7/7 pruebas SQL negativas** rechazadas
  con SQLSTATE 23503/23505 (0 filas parciales) y caso positivo aceptado.
  Integración: **88/88 tests** (`order`, `admin-orders`, `shipping-admin`: 3
  archivos/58; `checkout`, `tenant-isolation`: 2 archivos/30). Guard: **9/9**
  durante la validación y **10/10** tras agregar cobertura de expectativas de
  esquema por perfil (`local-isolated` 24, `ci-ephemeral` e
  `isolated-validation` 25). `prisma validate`, typecheck de 5 workspaces y
  `git diff --check` en verde. El contenedor/volumen temporal fue eliminado; no
  se tocaron DEV, TEST compartida, PROD ni TEST aislado 5433, y no hubo
  despliegue.
- No se ejecutó E2E de navegador, suite completa ni verificación independiente
  de otro modelo (la auditoría técnica fue un subagente del mismo modelo y
  proveedor).

## 12. B7.4: Georef, tarifas fijas y cotización manual Zona 4 (implementación local)

El 2026-12-25 se preparó `docs/B7_4_COMMERCIAL_SHIPPING.md` con la estructura
comercial, las limitaciones del modelo de entonces y los pasos de carga desde
`/envios`, junto con las plantillas de captura/control manual en
`docs/templates/B7_4_CONFIGURACION.csv`, `B7_4_ZONAS.csv`,
`B7_4_TARIFAS.csv` y el mapeo oficial de referencia
`docs/templates/B7_4_MAPEO_GEOGRAFICO.csv` (no son un importador CSV y la
aplicación no los consume). La remediación local del 2026-12-28 reutiliza ese
mapeo como catálogo estático para el checkout y el panel, sin cargar zonas
comerciales en base de datos.

Decisiones comerciales confirmadas e incorporadas a la documentación y
plantillas, **sin cargar en la base de datos ni en el panel**:

- Origen en la ubicación actual del comercio con actualización manual (sin
  geolocalización); otras provincias fuera de esta etapa.
- Retiro gratuito en el local de Lanús (no es zona ni regla de delivery).
- Envío a domicilio con **Zona 1 ARS 10.000**: partidos completos de Lanús,
  Avellaneda, Lomas de Zamora y Quilmes.
- **Zona 2 ARS 15.000**: resto del Gran Buenos Aires, excluyendo los partidos
  de Zona 1.
- **Zona 3 CABA ARS 10.000**: Ciudad Autónoma de Buenos Aires, jurisdicción `C`
  separada de Buenos Aires; **Zona 4 interior de Buenos Aires a cotizar**, sin
  tarifa fija, gratuita ni automática y sin regla `FLAT`.
- Envío gratis promocional deshabilitado (D39).

Mapeo geográfico oficial incorporado (consulta 2026-12-25):

- **Fuentes:** Georef API v2.0 (`localidades`, `municipios` y `gobiernos-locales`
  para provincia `06`; `localidades` para provincia `02`) y delimitación GBA del
  INDEC EPH `aglomerados_eph.json`, feature `id = 66` (31 partidos de Buenos
  Aires; CABA es feature separada `id = 63`). URLs y método en
  `docs/B7_4_COMMERCIAL_SHIPPING.md`.
- **`B7_4_MAPEO_GEOGRAFICO.csv`:** 938 registros oficiales (889 Buenos Aires +
  49 CABA), 18 columnas, con IDs de provincia/municipio/gobierno
  local/departamento/localidad, nombres, `city_key_normalizado`, zona comercial,
  estado y observaciones. Todos los registros quedaron clasificados.
- **Conteos:** Zona 1 = 4 partidos, 35 localidades, 31 `city_key` únicos;
  Zona 2 = 27 partidos INDEC EPH, 234 localidades, 211 claves; Zona 3 = CABA,
  49 registros de referencia (sin municipios); Zona 4 = 104 partidos fuera del
  GBA, 620 localidades, 596 claves.
- **Ambigüedades entre zonas de Buenos Aires:** `SAN FRANCISCO SOLANO`
  (Quilmes/Zona 1 y Almirante Brown/Zona 2) y `LOMA VERDE` (Escobar/Zona 2 y
  General Paz/Zona 4) comparten `city_key`; `SAAVEDRA` se repite en CABA y
  Zona 4 pero lo separa el código de provincia (`C` vs `B`). Los duplicados
  dentro de una misma zona están marcados en el CSV.

**Implementación local (2026-12-28, pendiente de migración aplicada y E2E):**

- **Georef canónico:** el catálogo estático `georef-2026-12-25` (938 registros;
  135 municipios bonaerenses; 49 localidades de CABA, sin municipio) se resuelve
  en servidor por IDs de provincia/municipio/localidad. Con IDs válidos, los
  textos de provincia/localidad pueden omitirse y la dirección canónica
  resuelta se usa en el mensaje de WhatsApp, la vista previa administrativa, la
  cotización y el snapshot del pedido. IDs inválidos o cruzados se rechazan
  (`SHIPPING_GEOGRAPHY_INVALID`); el flujo legacy sin IDs conserva la validación
  estricta de textos y la resolución por zonas/reglas existente.
- **Tarifas comerciales fijas en servidor:** Zona 1 (Lanús, Avellaneda, Lomas de
  Zamora y Quilmes) ARS 10.000; Zona 2 (resto de los 31 partidos GBA) ARS
  15.000; Zona 3 (CABA) ARS 10.000; retiro gratuito; envío gratis deshabilitado
  (D39). Zona 4 no tiene tarifa automática ni consulta Geoapify/zonas/reglas.
- **Cotización manual Zona 4:** el checkout informa
  `MANUAL_QUOTE_REQUIRED`, permite solicitar la cotización y muestra el contacto
  del comercio. El administrador registra el importe positivo en ARS y el
  vencimiento desde `/envios`; el sistema devuelve una única URL con el token en
  fragmento (`/checkout#quote=<token>`) y solo persiste su hash SHA-256. El
  cliente valida tienda/sesión/destino/vencimiento, ve el precio bloqueado y lo
  acepta explícitamente; la aceptación no crea pedido ni reserva stock. Al
  confirmar la compra normal, el pedido guarda el snapshot inmutable con el
  acuerdo, consume la cotización de forma atómica y audita cada paso. Cambios
  de dirección o retiro invalidan la cotización viva.
- **Panel:** `/envios` incorpora selector progresivo Georef
  provincia→municipio→localidad (CABA omite municipio), mantiene el modo legacy
  de prueba y suma búsqueda/listado/detalle de cotizaciones con registro de
  precio, vencimiento, enlace de un solo uso, rotación/invalidación y auditoría.

**B7.4 sigue abierto:** la migración
`20261227120000_manual_shipping_quotes` está autorada pero **no ejecutada**; no
se corrieron tests PostgreSQL nuevos, E2E, carga comercial real ni validación de
datos/backup en un entorno autorizado. Las zonas comerciales Georef se resuelven
por código en servidor; no se cargaron tarifas/zonas en la base. Próximo paso:
revisar y autorizar la migración en un entorno aislado con backup, ejecutar los
tests DB autorados, validar el flujo E2E de Z4 y definir la carga operativa.
