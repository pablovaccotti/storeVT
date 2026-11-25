# Envíos y retiro (estado real)

> Última actualización: 2026-11-23. Documenta lo implementado en B5.2c, B7.1,
> B7.2 (incluida la prueba de cobertura) y las correcciones D38/D39. **No**
> describe una integración logística terminada: no hay proveedores, seguimiento
> ni etiquetas.

## 1. Alcance actual

- Retiro en local sin dirección y sin cargo.
- Entrega a domicilio con cobertura por zonas manuales y tarifas fijas por
  método.
- Cotización y validación del importe exclusivamente en el servidor.
- Administración por tienda de los datos de retiro y de las zonas/tarifas.
- Envío gratis **deshabilitado por política comercial** (D39). No se ofrece
  ni se reactiva desde la API o la UI.

Fuera de alcance por ahora: cupones/descuentos, seguimiento, transportistas,
etiquetas, cálculo por peso/volumen, retiro en sucursal de terceros y E2E de
navegador.

## 2. Datos de retiro

`StoreShippingConfig` guarda por tienda:

- `pickupAddress` y `pickupHours` configurables;
- campos históricos de envío gratis, que se leen y escriben normalizados a
  `false/null`.

Si todavía no existe fila, la vista pública usa los valores provisionales de
`apps/api/src/modules/shipping/defaults.ts` (dirección y horario de retiro).
Esos valores son solo de visualización: no crean filas ni tarifas.

## 3. Zonas y métodos

`ShippingZone` se acota por `tenantId + storeId`:

- provincia argentina obligatoria (código normalizado);
- localidad opcional (clave normalizada; una localidad no vacía que normaliza a
  vacío se rechaza);
- prefijo postal opcional de hasta 4 dígitos;
- combinación provincia/localidad/prefijo única por tienda;
- desactivación por actualización (`isActive = false`), sin borrado físico.

`ShippingZoneMethod` admite `local_delivery` y `standard_shipping`. Una tarifa
activa debe ser estrictamente mayor a `0`; `null` solo se admite si el método
está inactivo.

## 4. Cotización (server-side)

1. `pickup`: siempre disponible, total `0.00`, sin dirección.
2. `delivery`: exige una dirección válida del checkout.
3. Se normalizan provincia, localidad y dígitos postales; solo se consideran
   zonas activas de la tienda y métodos activos con precio positivo.
4. Se elige la zona más específica: localidad y prefijo suman; desempate por
   prefijo más largo y luego por antigüedad.
5. Resultados:
   - `COVERED` con métodos y totales calculados;
   - `ADDRESS_REQUIRED`;
   - `NOT_COVERED`;
   - `RATES_UNAVAILABLE`.
6. El navegador solo envía la selección del método. Nunca fija precios,
   descuentos ni totales.

La prueba de cobertura del panel usa exactamente este mismo cálculo con una
dirección mínima (provincia, ciudad y código postal). Es solo lectura: no crea
zonas, no modifica tarifas y no aplica envío gratis.

Errores del checkout asociados: `SHIPPING_ADDRESS_REQUIRED`,
`SHIPPING_NOT_COVERED`, `SHIPPING_UNAVAILABLE` (503), `SHIPPING_METHOD_INVALID`
y `SHIPPING_CHANGED` cuando la tarifa o el método cambiaron desde REVIEW.

## 5. Pedido y reserva

- Al avanzar a REVIEW se persisten método, subtotal y total de envío
  revisados.
- Al crear el pedido se recotiza dentro de la transacción y se exige que el
  baseline siga vigente; si cambió, el comprador debe volver a REVIEW.
- El importe del pedido se guarda con dos decimales; el stock se reserva en la
  misma transacción (D36).
- Los pedidos anteriores a la migración conservan `fulfillmentType = NULL`; se
  interpretan como entrega solo si tienen dirección. No hay backfill.

## 6. Administración

Endpoints (OWNER/ADMIN, CSRF en mutaciones, alcance tenant/store y auditoría;
todas las respuestas llevan `Cache-Control: no-store`):

- `GET /api/v1/tenants/:tenantId/stores/:storeId/shipping`
- `GET /api/v1/tenants/:tenantId/stores/:storeId/shipping/coverage?province&city&postalCode`
  (solo lectura, sin CSRF)
- `PUT /api/v1/tenants/:tenantId/stores/:storeId/shipping`
- `POST /api/v1/tenants/:tenantId/stores/:storeId/shipping/zones`
- `PUT /api/v1/tenants/:tenantId/stores/:storeId/shipping/zones/:zoneId`

UI: `/envios` en `apps/admin`, con administración de retiro/zonas y formulario
“Probar cobertura” que muestra métodos, tarifas y zona. El backend autoriza; la
UI solo oculta acciones. Un store ajeno al tenant responde 404.

## 7. Estado de la migración (bloqueante operativo)

- `20261021120000_shipping_abandon_review` está aplicada en DEV y TEST.
- `20261021130000_shipping_zones` está **aplicada y verificada solo en el TEST
  aislado de 5433** el 2026-11-25 (16/16 migraciones, 25 tablas, preflight
  13/13 y suites HTTP 22/22). En DEV y en la TEST compartida **no está
  aplicada** (15/15).
- El código actual depende de las tablas de esa migración. **No desplegar**
  contra DEV/TEST compartida antes de autorizar y aplicar la migración con el
  runbook (`docs/DB_MIGRATIONS_RUNBOOK.md`).
- No se cargaron tarifas reales ni se ejecutaron seeds.

## 8. Decisiones pendientes (no inventar valores)

1. Autorización y oportunidad para aplicar `20261021130000_shipping_zones` en
   DEV y en la TEST compartida (ya validada en el TEST aislado).
2. Tarifas comerciales reales por zona y método.
3. Base definitiva de un eventual envío gratis (subtotal vs. total con
   descuentos), si alguna vez se aprueba. Hoy está deshabilitado.
4. Transportistas, seguimiento, etiquetas y acuerdos logísticos.
5. E2E de navegador del recorrido retiro/entrega.

## 9. Verificación

- Pruebas de cotización y administración de envíos en la suite API (histórica
  204/204 contra base aislada con 16/16 migraciones).
- Suites dirigidas de reservas/pedidos 40/40 el 2026-10-22 en base candidata.
- 2026-11-23: corrida dirigida API 22/22 (cobertura, configuración de envíos y
  gestión de equipo) y suite de admin 73/73; typecheck, Prettier y build OK.
- 2026-11-25: en el TEST aislado se aplicó la migración 16 (16/16) y se
  ejecutaron `shipping-admin.test.ts` + `tenants.test.ts`: 22/22 en verde,
  incluida la cobertura HTTP de `GET .../shipping/coverage`.
- La suite completa y el E2E de navegador no se reejecutaron después de la
  última corrección. Cualquier prueba que requiera PostgreSQL sigue pendiente.
