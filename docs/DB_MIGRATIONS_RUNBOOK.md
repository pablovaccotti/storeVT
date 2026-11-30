# Runbook de migraciones — StoreVT

> **Estado actual (2026-11-25, envíos por zonas):** DEV quedó en **16/16
> migraciones aplicadas, 0 pendientes, 0 fallidas y 25 tablas públicas** tras la
> ventana autorizada del 2026-11-25. El código desplegado es el commit
> `89aa6f565622441a635059da9947b4ce0b2e7b8f`
> (`feat: implement shipping zones and team management`), con API, admin y
> storefront activos y saludables. La migración
> `20261021130000_shipping_zones` tiene SHA-256
> `3605CADBCC8D7E891389B037D3C41C2DF87B8DCC30778F15DD6BE72CFAAE1AE1`.
> El TEST aislado de `docker-compose.test.yml` (5433) también está **16/16 y 25
> tablas** (preflight 13/13 y suites HTTP 22/22). La TEST compartida de 5432
> sigue en **15/15** y no se tocó en esta ventana.
>
> Backup pre-16 de DEV:
> `backups/ecommerce_saas_dev_pre16_20261125_143453.dump` (86.545 bytes,
> SHA-256 `D36F5BC7F9ABDCD42D4A57CE0E5B635F05E70D10CE0BF28CB6942A82DB56B60D`),
> restaurado y verificado en la base descartable
> `storevt_restore_verify_20261125_143453` antes de migrar. Evidencia en
> `backups/verify_dev_pre16_20261125_143453.txt` y sesión 50 de
> `docs/PROGRESS.md`.
>
> Las secciones 1–4 y 7 conservan la evidencia y el plan históricos; los valores
> previos a la migración están marcados como tales. La sección 2.8 describe la
> migración aplicada y las secciones 5–6 el estado posterior. Para cambios de
> esquema se requiere una migración nueva y una ventana autorizada; no
> reutilizar este plan para `migrate dev` ni `db push`.

Fecha de preparación original: 2026-10-21.
Estado histórico al preparar la ventana 9–15: **migraciones no aplicadas; backup
creado, restaurado y verificado en una base descartable**. Ver
`docs/DB_BACKUP_20261021_101934.md` y `docs/DB_RESTORE_TEST_20261021_102719.md`.
Ese restore no corresponde a los backups actuales ni al estado 15/15.
Base objetivo original: `ecommerce_saas_dev` (PostgreSQL 16.15, contenedor
`tienda-saas-db-1`).

> Este documento es un procedimiento para una futura ventana autorizada. No
> ejecutar los comandos de escritura, backup ni migración sin aprobación
> explícita. No usar `prisma migrate dev`, `reset`, `db push`, seeds ni SQL de
> escritura.

## 1. Estado verificado al preparar (pre-migración)

> Los valores de esta sección son históricos. El estado actual está en el
> bloque superior y en la sección 5.

### Repositorio

- Rama: `master`.
- Al preparar había cambios locales sin commit de código, tests y documentación
  (la revisión documental del 2026-10-21 actualizó README y documentos de
  `docs/`), además de varios artefactos sin seguimiento. Luego se commitearon el
  código y las migraciones; HEAD actual: `756258d`.
- Las seis migraciones antes pendientes ya estaban versionadas.
- `20261021120000_shipping_abandon_review` estaba **sin seguimiento** (`??`);
  luego fue versionada en el commit `13b39de` y aplicada.
- No se modificaron archivos de migraciones ya aplicadas.
- Checksums locales de las ocho migraciones aplicadas entonces coincidían con
  la columna `checksum` de `_prisma_migrations`.

### Herramientas

- Node `v20.20.0`; npm `10.8.2`; Prisma CLI `7.10.0`;
  `@prisma/client` `7.10.0`.
- Host: Windows x64, PowerShell 5.1.
- Contenedor: `postgres:16-alpine`, estado `running`, health `healthy`.
- Servidor: PostgreSQL `16.15`.
- Cliente dentro del contenedor: `pg_dump 16.15`, `pg_restore 16.15`,
  `psql 16.15`.
- Volumen de datos: `tienda-saas_pgdata` montado en
  `/var/lib/postgresql/data`.
- No hay `psql`, `pg_dump` ni `pg_restore` en el PATH del host.
- `backups/` existe y contiene el backup verificado
  `ecommerce_saas_dev_20261021_101934_948.dump`.
- El procedimiento manual está documentado en este runbook; no hay todavía una
  tarea programada, retención automática ni copia fuera del host.

### Conexión y configuración

- `DATABASE_URL`: `postgresql`, host `localhost`, puerto `5432`,
  base `ecommerce_saas_dev`.
- `TEST_DATABASE_URL`: misma instancia, base `ecommerce_saas_test`.
- `SHADOW_DATABASE_URL`: no configurada.
- `DATABASE_URL` identifica la base de desarrollo; `prisma.config.ts` usa
  `DATABASE_URL` como datasource y solo incluye `shadowDatabaseUrl` si está
  definida.
- No se imprimieron contraseñas ni URLs completas. El usuario técnico
  `postgres` es visible en la inspección porque es el owner de la base.
- `prisma migrate status` y `prisma validate` pueden ejecutarse sin shadow DB.
- No se ejecutó `prisma migrate diff`: no hay shadow DB y crear una está
  prohibido. La equivalencia SQL/schema se revisó de forma estática, no con
  `migrate diff`.

### Estado de la base al preparar

- `prisma migrate status` (pre): 15 migraciones encontradas; 8 aplicadas y 7
  pendientes. **Actual: 15/15, 0 pendientes.**
- `_prisma_migrations` (pre): 8 filas aplicadas, todas con `finished_at`, sin
  `rolled_back_at`, sin logs y sin filas fallidas. **Actual: 15 en DEV y 15 en
  TEST, 0 sin terminar y 0 revertidas.**
- La base medía aproximadamente `9255 kB` al preparar.
- Había 14 tablas públicas, incluyendo `_prisma_migrations`. **Actual: 23 en
  cada base.**
- Datos actuales relevantes: 1 tenant, 1 store, 2 usuarios, 50 productos,
  58 variantes, 0 variantes con stock negativo y 50 movimientos de inventario
  (`INBOUND`). Corrección 2026-10-21: el valor 0 era un error de conteo; la base
  actual y el informe de restauración registran 50.
- `tenants.orderSequence` no existía. **Actual: existe.**
- `MovementType` solo tenía `INBOUND`, `OUTBOUND`, `ADJUSTMENT`. **Actual:
  incluye `RESERVE` y `RELEASE`.**
- No existían los tipos nuevos `CartStatus`, `CheckoutStatus`, `CheckoutStep`,
  `OrderStatus`, `PaymentStatus` ni `ReservationStatus`. **Actual: existen.**
- No existían `carts`, `cart_items`, `checkout_sessions`, `orders`,
  `order_items`, `order_events`, `stock_reservations`,
  `store_shipping_configs` ni `abandon_tokens`. **Actual: las 9 existen.**
- No existían las columnas `reviewSubtotal`, `reviewShippingTotal` ni
  `reviewShippingMethod`. **Actual: existen.**
- No existían los índices ni checks de las migraciones entonces pendientes.
  **Actual: están creados.**
- Al momento de la inspección, la única conexión activa a `ecommerce_saas_dev`
  era la propia inspección. Esto no garantiza que no se conecten procesos
  después.

### Migraciones aplicadas al preparar (8)

1. `20261014220843_init_foundation`
2. `20261014224139_auth_sessions_audit`
3. `20261014230106_tenant_stores`
4. `20261014231122_catalog_categories`
5. `20261015000429_catalog_products`
6. `20261015001613_catalog_products_min_price`
7. `20261015003448_inventory_movements`
8. `20261015012933_catalog_imports`

### Migraciones que estaban pendientes (aplicadas el 2026-10-21)

1. `20261015190000_cart_persisted`
2. `20261015210000_cart_single_active`
3. `20261015220000_checkout_session`
4. `20261015230000_order_pending`
5. `20261015240000_checkout_review_total`
6. `20261015250000_stock_reservation`
7. `20261021120000_shipping_abandon_review`

Al preparar, todas eran posteriores a la última aplicada y no había ninguna con
timestamp anterior a una aplicada. **Fueron aplicadas en DEV y TEST el
2026-10-21; ya no hay pendientes.**

### Hashes de los SQL que estaban pendientes

```
20261015190000_cart_persisted 84945f8425b51ece4ac7bc37a08a13094156633999c6d8ad93b9151160a4a8f9
20261015210000_cart_single_active 1d3c8f17c053ec608df691eda57583cf2dba2f1192ba4cc279b50637fe586372
20261015220000_checkout_session 1c41edf4c590f412e07e7854b28fe54ce19fa8a75ed8adbb5cd3c0b56a68858e
20261015230000_order_pending 7a46980400a9585c5c0fd726863154473148d8aadd8411c1418a1d2ea698b99d
20261015240000_checkout_review_total 7a27f7ba1b8f1881b9144f3ad0c3d30b834d62a4f1eabf5df0d028766cb37f51
20261015250000_stock_reservation ef206fcfbec9ea56c7dab4783b733ed191d997f98af992d7ccecd6aac0200474
20261021120000_shipping_abandon_review 20db1ab3f7e7eb9bd4845351a45aff96cb423f29fe3337cd5049fa1dfb25cd88
```

## 2. Auditoría histórica de las siete migraciones (ya aplicadas)

### 2.1 `20261015190000_cart_persisted`

Crea:

- enum `CartStatus` (`ACTIVE`, `ABANDONED`, `CONVERTED`, `EXPIRED`);
- tablas `carts` y `cart_items`;
- índices de tienda/estado, actividad, dueño, carrito, variante y unicidad
  `(cartId, variantId)`;
- FKs a `tenants`, `stores`, `users`, `products` y `product_variants`.

Dependencias: las cinco tablas referenciadas ya existen. No requiere datos
previos. Las tablas nuevas quedan vacías.

Riesgos: ninguno de datos; las tablas son nuevas. La unicidad
`(cartId, variantId)` obliga a que el código actualice cantidades en lugar de
insertar duplicados. La FK a `users` es `CASCADE`; la de producto/variante es
`RESTRICT`. No hay backfill.

Verificación posterior: tablas, columnas, enum, índices, FKs y cero filas
iniciales.

### 2.2 `20261015210000_cart_single_active`

Modifica:

- elimina el índice único `carts_storeId_ownerKey_status_key`;
- crea el índice no único `carts_storeId_ownerKey_status_idx`;
- crea el índice único parcial `carts_one_active_per_owner` sobre
  `(storeId, ownerKey)` con `WHERE status = 'ACTIVE'`.

Dependencia: `carts` y `CartStatus`.

Riesgos: si la tabla tuviera más de un carrito `ACTIVE` por tienda/dueño, el
índice fallaría. En esta base `carts` se crea vacía en la migración anterior,
por lo que no puede haber duplicados. PostgreSQL 16 soporta índices parciales.
El `DROP INDEX`/`CREATE INDEX` toma locks breves sobre una tabla nueva.

Verificación: comprobar que el índice viejo ya no existe, que el parcial usa
exactamente `status = 'ACTIVE'` y que el índice no único existe.

### 2.3 `20261015220000_checkout_session`

Crea:

- enums `CheckoutStatus` y `CheckoutStep`;
- tabla `checkout_sessions` con contacto/dirección JSONB, token hash, estado,
  paso, vencimiento y auditoría;
- índices de token, tienda/estado, carrito/estado y vencimiento;
- FKs a `tenants`, `stores` y `carts`;
- índice único parcial `checkout_one_active_per_cart` (`cartId`) para sesiones
  `ACTIVE`.

Dependencias: `carts`, `tenants` y `stores`.

Riesgos: tabla nueva vacía; el único parcial no puede fallar por datos. El
token es único. `contactJson`/`addressJson` no tienen validación SQL; la
validación queda en Zod. Las FKs son `CASCADE`.

Verificación: enums, tabla, columnas, FKs, índices y ausencia de filas
iniciales.

### 2.4 `20261015230000_order_pending`

Crea:

- enums `OrderStatus` y `PaymentStatus`;
- columna `tenants.orderSequence INTEGER NOT NULL DEFAULT 0`;
- tablas `orders`, `order_items` y `order_events`;
- índices `checkoutId` único, tienda/estado, dueño, fecha, número por tenant,
  orden/variante y eventos;
- FKs a tenant, store, cart y checkout; ítems/eventos con cascade.

Dependencias: `checkout_sessions`, `carts`, `stores` y `tenants`.

Riesgos: agrega una columna `NOT NULL` con default a la tabla `tenants`, que
tiene 1 fila. PostgreSQL 16 usa default no volátil sin reescritura; el valor
inicial será `0`. No hay pedidos existentes que migrar. `orders.cartId` y
`orders.checkoutId` usan `RESTRICT`: un pedido impide borrar su carrito/checkout
directamente. El número de pedido es único por tenant.

Verificación: columna con default/not null, enums, tablas, FKs, índices,
`orderSequence = 0` para el tenant existente y cero pedidos iniciales.

### 2.5 `20261015240000_checkout_review_total`

Agrega:

- `checkout_sessions.reviewSubtotal DECIMAL(12,2) NULL`.

Dependencia: `checkout_sessions`.

Riesgos: es una columna nullable, sin default ni backfill. Las sesiones
antiguas en REVIEW quedarían sin baseline y deberían volver a REVIEW. En esta
base la tabla se crea en la migración 3 y estará vacía; el riesgo histórico es
para otras bases. No bloquea la migración.

Verificación: tipo `numeric(12,2)`, nullability `YES`, ausencia de default y
conteo de sesiones REVIEW sin subtotal.

### 2.6 `20261015250000_stock_reservation`

Crea/modifica:

- enum `ReservationStatus`;
- valores `RESERVE` y `RELEASE` en `MovementType`;
- tabla `stock_reservations` con check `quantity > 0`;
- índices de estado/vencimiento, tenant y unicidad `(orderId, variantId)`;
- FKs a tenant, order y variante;
- check `product_variants_stock_non_negative` (`stock >= 0`).

Dependencias: `orders`, `tenants`, `product_variants` y el enum
`MovementType`.

Riesgos:

- El check de stock falla si existiera stock negativo. Verificado: mínimo `0`,
  máximo `50`, 58 variantes, cero negativas. La validación escanea
  `product_variants` y toma lock; es una tabla pequeña.
- `ALTER TYPE ... ADD VALUE` es compatible con PostgreSQL 16 dentro de una
  transacción. Los valores nuevos no se usan dentro de esta misma migración;
  solo se agregan.
- Si un proceso escribe stock negativo entre la verificación y la migración,
  el check fallará. Hay que detener la aplicación.
- `stock_reservations` tiene FKs independientes; la coherencia tenant/order se
  valida en la aplicación.

Verificación: valores de enum exactos, check de cantidad, check de stock, FKs,
índices y cero variantes negativas.

### 2.7 `20261021120000_shipping_abandon_review`

Crea/modifica:

- `store_shipping_configs`: id, `storeId` único, tarifas `pickupTotal`,
  `localDeliveryTotal`, `standardShippingTotal`, `updatedAt`, check de tarifas
  no negativas y FK a `stores`;
- `abandon_tokens`: hash único, cartId, tenantId, `used`, vencimiento,
  auditoría, índices y FKs a `carts` y `tenants`;
- agrega `checkout_sessions.reviewShippingTotal DECIMAL(12,2) NULL` y
  `reviewShippingMethod TEXT NULL`.

Dependencias: `carts`, `checkout_sessions`, `stores` y `tenants`.

Riesgos:

- Las tablas son nuevas y no hay backfill. No crea ninguna fila de
  configuración.
- La tienda existente quedará **sin** configuración de envío. En desarrollo y
  pruebas el servicio usa valores provisionales (`0/5000/10000`); en
  producción, sin fila, el checkout responde `503 SHIPPING_UNAVAILABLE`.
- Las columnas de envío son nullables. Las sesiones REVIEW previas a esta
  migración no tienen baseline de envío y deben volver a REVIEW. En esta base
  no hay sesiones porque `checkout_sessions` se crea recién en la migración 3.
- `reviewShippingMethod` no tiene CHECK; la aplicación valida los métodos.
- `updatedAt` no tiene default: una inserción manual de configuración debe
  proveerlo; el flujo normal debe usar Prisma/endpoint administrativo.
- Al preparar, el archivo de esta migración estaba sin seguimiento en Git.
  Luego fue versionado en `13b39de` y aplicado; el hash quedó registrado.

Verificación: tablas, columnas, checks, índices, FKs, cero filas de
configuración, cobertura de tiendas y ausencia de sesiones REVIEW incompletas.

> **Superada por 2.8:** las tarifas planas y los defaults provisionales
> `0/5000/10000` ya no existen en el schema. La migración 16 reemplaza esas
> columnas; leer 2.7 solo como historial.

### 2.8 `20261021130000_shipping_zones`

Estado: **pendiente en DEV/TEST**; aplicada y validada solo en una base temporal
aislada. SHA-256 actual del archivo en el árbol de trabajo:
`3605cadbcc8d7e891389b037d3c41c2df87b8dcc30778f15dd6be72cfaae1ae1`.

El valor documentado anteriormente,
`53e6a4b0bfbebb6dd8955f404c54456358a180907ed16b451abf61395b37fb00`, no
coincidía con el archivo actual. Se registra la discrepancia y se usa el hash
real para el preflight; no se modificó la migración para forzar el valor
anterior ni se asume que ese valor fuera correcto.

Crea/modifica:

- reemplaza las tarifas planas de `store_shipping_configs` por
  `pickupAddress`, `pickupHours`, `freeShippingEnabled` y
  `freeShippingThreshold`, con check de umbral positivo si el envío gratis
  estuviera habilitado a nivel SQL; la aplicación rechaza habilitarlo por D39;
- crea `shipping_zones` (provincia, localidad/clave, prefijo postal 0–4 dígitos,
  activa, unicidad por tienda/provincia/localidad/prefijo y FKs);
- crea `shipping_zone_methods` (`local_delivery`/`standard_shipping`, precio
  nullable solo para inactivos, tarifa almacenada `> 0`, activo solo con
  precio, unicidad por zona/método);
- crea el enum `FulfillmentType` (`PICKUP`/`DELIVERY`) y agrega
  `fulfillmentType` nullable a `checkout_sessions` y `orders`.

Dependencias: `stores`, `checkout_sessions` y `orders` de las migraciones 3–6.

Riesgos:

- Elimina las columnas de tarifas planas; no hay backfill de zonas ni
  configuración. La tienda queda sin entrega hasta cargar zonas/tarifas reales;
  retiro sigue disponible.
- No hay defaults comerciales. No insertar filas con tarifas provisionales.
- Las zonas/métodos nuevos quedan vacíos. La verificación debe confirmar 0
  filas y 0 métodos huérfanos.
- `fulfillmentType` es nullable para sesiones/pedidos previos; no inventar un
  valor retroactivo. El código interpreta `NULL` con dirección como delivery y
  `NULL` sin dirección como fulfillment desconocido; no hay backfill.
- Validación local: API 204/204, admin 24/24, storefront 58/58, typecheck y
  build OK. No sustituye la ventana ni el E2E de navegador.

### Orden y dependencias globales

```
carts/cart_items
  -> índice único activo por dueño
  -> checkout_sessions
      -> orders -> order_items/order_events
          -> reviewSubtotal
          -> stock_reservations + checks de stock
              -> reviewShippingTotal/reviewShippingMethod
                  + store_shipping_configs/abandon_tokens
                      -> shipping_zones -> shipping_zone_methods
                      -> fulfillmentType en checkout_sessions/orders
```

No se detectaron objetos duplicados entre migraciones, nombres de constraints
en conflicto ni columnas existentes con el mismo nombre. Todas las tablas
nuevas están vacías y la única modificación sobre datos existentes es el
default de `tenants.orderSequence` y la validación del check de stock.

## 3. Backup previo

No ejecutar sin autorización. El backup debe hacerse con la aplicación detenida
y sin escrituras, inmediatamente antes de la ventana de migración.

### Herramienta y destino propuestos

- Herramienta: `pg_dump` 16.15 dentro de `tienda-saas-db-1`, formato custom.
- Destino usado y existente (ruta relativa a la raíz del repositorio):
  `backups/`.
- Nombre:
  `ecommerce_saas_dev_YYYYMMDD_HHMMSS.dump`.
- No se usan contraseñas en la línea de comandos; se usa la autenticación
  local del contenedor, la misma que permitió ejecutar `psql -U postgres`
  durante la inspección.

### Comando de ejemplo (PowerShell)

```powershell
$ts = Get-Date -Format 'yyyyMMdd_HHmmss'
$dir = Join-Path $PWD 'backups'
New-Item -ItemType Directory -Force -Path $dir | Out-Null

$containerFile = "/tmp/ecommerce_saas_dev_$ts.dump"

docker exec tienda-saas-db-1 pg_dump `
  -U postgres `
  -d ecommerce_saas_dev `
  --format=custom `
  --no-owner `
  --no-privileges `
  --file=$containerFile

if ($LASTEXITCODE -ne 0) { throw 'pg_dump falló' }

docker cp "tienda-saas-db-1:$containerFile" "$dir\ecommerce_saas_dev_$ts.dump"

if ($LASTEXITCODE -ne 0) { throw 'docker cp falló' }

Get-Item "$dir\ecommerce_saas_dev_$ts.dump" |
  Select-Object FullName, Length, LastWriteTime
Get-FileHash -Algorithm SHA256 "$dir\ecommerce_saas_dev_$ts.dump"
```

No usar `>` de PowerShell 5.1 para redirigir el dump: puede alterar el binario.
Por eso el dump se genera dentro del contenedor y se copia con `docker cp`.

### Verificación del archivo

```powershell
# TOC legible: debe listar tablas y datos esperados.
docker exec tienda-saas-db-1 pg_restore -l /tmp/ecommerce_saas_dev_<ts>.dump

# El archivo debe existir y tener tamaño > 0.
Get-Item .\backups\ecommerce_saas_dev_<ts>.dump |
  Select-Object Length, LastWriteTime

# Checksum para registrar en la bitácora de la ventana.
Get-FileHash -Algorithm SHA256 .\backups\ecommerce_saas_dev_<ts>.dump
```

En la ventana pre-migración, el TOC debía incluir las 14 tablas públicas de
entonces, incluyendo `_prisma_migrations`, y las tablas con datos (`products`,
`product_variants`, `tenants`, `stores`, `users`, etc.). Contar tablas del TOC
no alcanza por sí solo; también deben aparecer los `TABLE DATA` de las tablas
relevantes. Los backups post-migración **pre-16** actuales tienen 23/23 tablas y
23/23 entradas `TABLE DATA`; ver `docs/DB_BACKUP_20261021_221923.md`.

### Prueba de restauración sin tocar desarrollo

Solo con autorización y en una base descartable separada. No restaurar sobre
`ecommerce_saas_dev`.

```powershell
$verify = 'ecommerce_saas_restore_verify_' + (Get-Date -Format 'yyyyMMdd_HHmmss')

docker exec tienda-saas-db-1 createdb -U postgres $verify
docker exec tienda-saas-db-1 pg_restore `
  -U postgres `
  -d $verify `
  --exit-on-error `
  --no-owner `
  --no-privileges `
  /tmp/ecommerce_saas_dev_<ts>.dump

# Comprobaciones de solo lectura en la base de verificación.
docker exec tienda-saas-db-1 psql -U postgres -d $verify -P pager=off -c `
  "SELECT count(*) AS migrations FROM _prisma_migrations; SELECT count(*) AS variants FROM product_variants; SELECT count(*) AS negative_stock FROM product_variants WHERE stock < 0;"

# Destruir SOLO la base descartable, con autorización.
docker exec tienda-saas-db-1 dropdb -U postgres $verify
```

La restauración correcta esperada del backup **pre-migración** era: 8
migraciones, 58 variantes y 0 variantes con stock negativo. El estado actual es
15/15 migraciones, 50 productos, 58 variantes y 0 stock negativo; si esos
números cambian antes de un backup nuevo, ajustar la validación a la evidencia
del momento.

### 3.1 Restauración verificada del backup pre-migración (2026-10-21)

La prueba se ejecutó con autorización explícita y terminó correctamente:

- Backup:
  `backups/ecommerce_saas_dev_20261021_101934_948.dump`, SHA-256
  `7db434fc67555522ce43d873ba2e96741fd35aa9c787ea3e358565d92941839d`.
- Base temporal: `storevt_restore_verify_20261021_102719`.
- `pg_restore --exit-on-error --single-transaction --no-owner
--no-privileges`: código 0.
- Verificación: 14/14 tablas, 8/8 migraciones exitosas, 1 tenant, 1 store,
  2 usuarios, 50 productos, 58 variantes, 0 stock negativo; todos los conteos
  de las 14 tablas coincidieron con desarrollo.
- Limpieza: se eliminó exactamente la base temporal y se confirmó su ausencia.
- `ecommerce_saas_dev` y `ecommerce_saas_test` no fueron modificadas.
- Informe: `docs/DB_RESTORE_TEST_20261021_102719.md`.

Esta evidencia demuestra que el archivo es restaurable en una base nueva. No
demuestra recuperación ante un fallo durante la aplicación de migraciones; para
la ventana real se debe repetir el backup si la base cambió.

### 3.2 Vigencia del backup pre-migración (histórico, 2026-10-21)

Comprobación de solo lectura realizada antes de autorizar la ventana 9–15. Hoy
es evidencia histórica y no representa el estado 15/15:

- Los conteos de las 14 tablas y las 8 migraciones coinciden con el informe de
  restauración y con los datos observados en `ecommerce_saas_dev`.
- No se detectaron escrituras posteriores al backup. La mayor marca de tiempo
  en tablas mutables es `2026-10-17 22:21:13.293` (`audit_log`/`sessions`),
  anterior al backup (`2026-10-21 13:19:34 UTC`). `inventory_movements` tiene
  como máximo `2026-10-15 14:51:24.093` y `_prisma_migrations` como máximo
  `2026-10-15 01:29:33.300383+00`; `product_categories` no tiene timestamps.
- La única conexión a `ecommerce_saas_dev` era la inspección.
- Limitación: no se comparó fila por fila ni se probó una escritura. Si hubo
  cambios sin timestamp, o si el estado cambia antes de la ventana, este backup
  deja de ser suficiente.
- Conclusión histórica: en ese momento el backup del `2026-10-21` representaba
  el estado observado en `ecommerce_saas_dev`. No se generó un backup nuevo, no
  se restauró y no se escribió en ninguna base. Hoy es anterior a las
  migraciones 9–15 y no sirve como rollback del estado actual; antes de la
  ventana 16 hay que crear y verificar un backup nuevo.

### 3.3 Procedimiento de verificación de backups (ejecutado en DEV el 2026-11-25)

Este procedimiento es obligatorio antes de autorizar una migración destructiva.
**Se ejecutó completo en DEV el 2026-11-25**: backup nuevo
`ecommerce_saas_dev_pre16_20261125_143453.dump` (86.545 bytes, SHA-256
`D36F5BC7F9ABDCD42D4A57CE0E5B635F05E70D10CE0BF28CB6942A82DB56B60D`), TOC con 23
tablas y 23 entradas `TABLE DATA`, y restauración real en
`storevt_restore_verify_20261125_143453` con conteos idénticos a DEV
(`1|1|2|50|58|0|2|0|50|91`). Evidencia en
`backups/verify_dev_pre16_20261125_143453.txt`. La base descartable se eliminó.
Para una migración futura, repetir el procedimiento con un backup nuevo. La
versión ejecutable del TEST aislado está en `docs/TEST_ENV_MIGRATION_16.md` y
`scripts/test-db-backup-verify.ps1`.

1. **Backup nuevo y coherente.** Con la aplicación detenida y sin escrituras,
   generar un dump de la base que se va a migrar (DEV y, por separado, TEST si
   corresponde), con timestamp, y registrar ruta, tamaño, fecha y SHA-256.
2. **Verificación del archivo.** Ejecutar `pg_restore -l` y comprobar que el TOC
   incluye `_prisma_migrations` y las **23 tablas** pre-16, con sus entradas
   `TABLE DATA` relevantes. Un TOC válido no demuestra restaurabilidad.
3. **Base descartable aislada.** Crear una base temporal con nombre único, por
   ejemplo `storevt_restore_verify_YYYYMMDD_HHMMSS`, en la misma instancia y
   nunca reutilizar DEV/TEST.
4. **Restauración de prueba.** Copiar el dump al contenedor y ejecutar
   `pg_restore --exit-on-error --single-transaction --no-owner --no-privileges`
   contra la base temporal. Código de salida distinto de 0 aborta la
   verificación.
5. **Comprobaciones de solo lectura.** Confirmar 23 tablas, 15/15 migraciones,
   `_prisma_migrations` sin filas fallidas/revertidas y cero stock negativo.
   Para DEV, los conteos de referencia son 1 tenant, 1 store, 2 usuarios,
   50 productos, 58 variantes, 50 movimientos, 1 carrito y 0 configuraciones/
   zonas/pedidos/checkouts/reservas/abandon tokens. Para TEST, 0 tenants,
   0 stores, 1 usuario, 0 productos, 0 variantes, 0 movimientos y 0
   configuraciones/zonas/pedidos/checkouts/reservas/abandon tokens. Comparar con
   el preflight del momento; si cambió la base, repetir el backup.
6. **Limpieza controlada.** Eliminar **solo** la base temporal creada, después
   de confirmar que es la correcta, y verificar que ya no existe. No eliminar
   dumps ni tocar las bases originales.
7. **Registro y decisión.** Documentar fecha, base, archivo, SHA-256, versión de
   PostgreSQL, resultado del restore, conteos y limpieza. Sin este registro, el
   backup no se considera verificado para rollback.
8. **Qué demuestra y qué no.** Demuestra que el archivo se puede restaurar en una
   base nueva en el estado pre-16. No demuestra que la migración 16 vaya a
   funcionar ni que exista un rollback automático: la migración no tiene `down`
   y restaurar el backup revierte todo cambio posterior. Tras un restore habría
   que volver a desplegar código compatible con 15/15.
9. **Copia externa.** Sigue pendiente. Si se define, verificar también el
   archivo copiado y no asumir que una copia remota es restaurable.

### Recuperación y límites

- Si una migración falla, detenerse. No ejecutar `migrate resolve`, no borrar
  ni editar filas de `_prisma_migrations` y no reintentar a ciegas.
- La migración 16 no tiene `down`. La única recuperación es restaurar un backup
  verificado; no existe rollback automático de Prisma.
- La opción más segura es restaurar el dump previamente verificado en una base
  nueva y repuntar la aplicación con aprobación, o restaurar sobre desarrollo
  solo como operación destructiva explícitamente aprobada.
- Restaurar el backup revierte las migraciones y **todo cambio posterior al
  backup**. Si se permitieron escrituras después del backup, se perderán. Por
  eso la ventana debe ser sin tráfico.
- Si primeras migraciones quedaron aplicadas y una posterior falló, el backup
  devuelve el estado anterior completo. Una corrección hacia adelante requeriría
  una migración nueva revisada y aprobada, no una edición manual del historial.
- Después de restaurar el estado pre-16 hay que volver a desplegar el código
  compatible con 15/15; el código nuevo no arranca contra el esquema anterior.
- Los backups actuales pre-16 fueron verificados por TOC y conteos, pero **no
  restaurados**. Hasta completar la sección 3.3 no se puede afirmar que el
  rollback esté disponible.
- El backup es lógico (base), no incluye `.env`, uploads ni secretos.

## 4. Plan histórico de aplicación (ya ejecutado)

> Las siete migraciones se aplicaron en TEST a las 18:47:50 UTC y en DEV a las
> 19:02:31–32 UTC del 2026-10-21. Esta sección se conserva para auditoría. No
> ejecutarla de nuevo: DEV y TEST están en 15/15.

No ejecutar esta sección sin autorización. No combinar con seeds, tarifas,
backfill ni cambios de código.

1. **Congelar y aprobar el artefacto.** Al preparar, había código y migraciones
   sin commit. Se resolvió para las migraciones 9–15: fueron versionadas en
   `13b39de` y el código quedó en commits posteriores. La migración 16 sigue sin
   commit. No aplicar una migración que no se pueda reproducir.
2. **Preflight de destino.** Confirmar que `DATABASE_URL` apunta a
   `ecommerce_saas_dev` (sin imprimir credenciales), que no hay
   `SHADOW_DATABASE_URL`, que el contenedor está `healthy` y que
   `prisma migrate status` muestra el estado esperado. En la ventana histórica
   era 8 aplicadas/7 pendientes; para una migración futura será 15/15 más la
   nueva pendiente.
3. **Preflight de datos.** Repetir: 0 variantes con stock negativo, 50
   movimientos de inventario (`INBOUND`) al 2026-10-21, tablas nuevas ausentes,
   1 tenant/1 store.
4. **Detener la aplicación.** API, workers y cualquier proceso que use la base.
   No debe haber conexiones ajenas a la ventana:
   `SELECT pid FROM pg_stat_activity WHERE datname='ecommerce_saas_dev' AND pid <> pg_backend_pid();`
   debe devolver 0 filas.
5. **Backup.** En la ventana histórica se usó el backup pre-migración
   restaurado en una base descartable. Hoy existen backups post-migración
   DEV/TEST verificados por TOC (sección superior). Antes de una migración
   futura, generar uno nuevo y verificar TOC, tamaño, checksum y restauración.
   No continuar sin un backup íntegro.
6. **Aplicar.** Desde la raíz del repo y con la configuración apuntando a
   desarrollo:

   ```powershell
   npx prisma migrate deploy
   ```

   Es el mecanismo recomendado por el proyecto/CI. No usar `migrate dev`:
   podría requerir shadow DB y no es el mecanismo de despliegue. `deploy`
   aplica en orden y no ejecuta seeds.

7. **Detenerse ante el primer error.** No reintentar, no resolver a mano, no
   editar `_prisma_migrations`. Preservar logs y pasar a recuperación.
8. **Verificación de historial.** `prisma migrate status` debe informar 0
   pendientes; `_prisma_migrations` debe tener 16 filas aplicadas, 0 fallidas y
   0 revertidas.
9. **Verificación de esquema.** Ejecutar las consultas de la sección 5:
   tablas, columnas, enums, FKs, índices, checks, stock y cobertura de envíos.
10. **Validación de Prisma.** `npx prisma validate`; luego
    `npx prisma generate` (solo escribe artefactos de cliente, no la base).
11. **Validación de aplicación.** `npm run typecheck`,
    `npm run build -w apps/api -w apps/storefront` y las pruebas unitarias que
    no usan base. No ejecutar la suite de integración contra desarrollo: usa
    `ecommerce_saas_test` y requiere su propia migración autorizada.
12. **Cierre.** Registrar checksum del backup, hora, resultado de
    `migrate deploy`, conteos y cualquier incidencia. Recién después evaluar
    tarifas reales/configuración y el cobro de Fase 6, como tareas separadas.

### Orden obligatorio para la migración 16 (ejecutado en DEV el 2026-11-25)

Este orden reemplaza cualquier secuencia abreviada. Se ejecutó completo en DEV
el 2026-11-25 con el commit `89aa6f5`; para la TEST compartida de 5432 sigue sin
ejecutarse. No repetirlo sin autorización expresa.

1. **Aprobar y versionar el artefacto.** La migración 16 y el código compatible
   deben estar revisados y en un commit reproducible. No aplicar desde un árbol
   con la migración sin seguimiento.
2. **Preflight de destino.** Confirmar base autorizada, 15/15 aplicadas y la 16
   pendiente, checksums de las 15 aplicadas, 23 tablas, esquema pre-16 y cero
   stock negativo. Confirmar que no hay procesos ni conexiones ajenas.
3. **Detener la aplicación.** API, workers, tareas y cualquier escritura. La
   migración es destructiva y no admite convivencia con el código viejo.
4. **Backup nuevo y verificación.** Crear el dump, registrar SHA-256, validar
   TOC y ejecutar la restauración de prueba de la sección 3.3 en una base
   descartable. No continuar sin un backup restaurado y documentado.
5. **Aplicar la migración.** Desde la raíz, con la configuración de la base
   autorizada y sin seeds:
   `npx prisma migrate deploy`.
6. **Verificar historial y esquema.** Confirmar 16/16, 0 pendientes/fallidas,
   25 tablas y ejecutar las secciones 5.0–5.13. Ante cualquier diferencia,
   abortar y pasar a recuperación.
7. **Regenerar y verificar el cliente.** Si el despliegue lo requiere, ejecutar
   `npx prisma generate` y `npx prisma validate`; no escribe en la base.
8. **Iniciar código compatible.** Recién después de la verificación, levantar la
   API y la administración con el código nuevo. No iniciar el código nuevo
   contra el esquema 15/15.
9. **Smoke tests.** Ejecutar 5.14 y 5.15 con datos de prueba autorizados o una
   base descartable. No crear fixtures automáticos en DEV/TEST.
10. **Datos comerciales.** No cargar tarifas, zonas ni umbrales de envío gratis
    como parte de la migración. Hacerlo después, como decisión comercial
    separada y con validación manual.
11. **Cerrar o revertir.** Registrar hora, commit, checksum, resultados y
    conteos. Si falla, detenerse, restaurar el backup verificado en una base
    nueva o según aprobación destructiva, y volver al código compatible con
    15/15.
12. **Repetir en TEST.** Si TEST se migra, hacerlo con su propio backup,
    verificación y ventana; no asumir que DEV y TEST son equivalentes.

### Condiciones de aborto

- `migrate status` no coincide con el preflight: 16 encontradas, 15 aplicadas y
  la 16 pendiente antes de aplicar.
- Checksum local de una migración aplicada no coincide con
  `_prisma_migrations`.
- Falta el backup verificado o el TOC no contiene las 23 tablas pre-16 y sus
  `TABLE DATA` relevantes.
- El backup no fue restaurado en una base descartable conforme a la sección
  3.3, o la limpieza/registro no están documentados.
- Hay conexiones activas o la aplicación no se pudo detener.
- Alguna variante tiene stock negativo.
- El destino de `DATABASE_URL` no es la base autorizada.
- Aparece una fila fallida en `_prisma_migrations`, un error de lock, una
  constraint que no valida o un conteo distinto al esperado.
- La verificación post-migración no da 16/16, 25/25, cero filas fallidas y el
  esquema/checks descritos en la sección 5.
- El estado de Git de la migración nueva no está aprobado/registrado.
- Se intenta iniciar el código nuevo antes de completar la migración y la
  verificación, o se mezclan seeds/tarifas con la ventana.
- Falla un smoke test crítico de API, administración, retiro o delivery.

## 5. Verificación posterior de solo lectura

Ejecutar después de una aplicación autorizada. Todas las consultas son
`SELECT`; no modifican datos.

### 5.0 Inventario global de tablas

Se esperan **25 tablas públicas**: las 24 tablas de dominio de
`prisma/schema.prisma` más `_prisma_migrations`. Antes de la migración 16 hay 23;
las dos nuevas previstas son `shipping_zones` y `shipping_zone_methods`.

```sql
WITH expected(name) AS (
  VALUES
    ('_prisma_migrations'), ('abandon_tokens'), ('audit_log'), ('cart_items'),
    ('carts'), ('categories'), ('checkout_sessions'), ('inventory_movements'),
    ('memberships'), ('order_events'), ('order_items'), ('orders'),
    ('product_categories'), ('product_images'), ('product_imports'),
    ('product_variants'), ('products'), ('sessions'), ('shipping_zone_methods'),
    ('shipping_zones'), ('stock_reservations'), ('store_shipping_configs'),
    ('stores'), ('tenants'), ('users')
)
SELECT count(*) AS expected,
       count(*) FILTER (WHERE to_regclass('public.' || name) IS NOT NULL) AS present,
       array_agg(name ORDER BY name)
         FILTER (WHERE to_regclass('public.' || name) IS NULL) AS missing
FROM expected;
```

Esperado después de la migración 16: `25 | 25 | {}`. Antes de aplicarla debe
devolver `25 | 23 | {shipping_zone_methods,shipping_zones}`. Si `missing`
contiene algo más, no continuar.

### 5.1 Objetos esperados

```sql
SELECT x AS object, to_regclass('public.' || x) AS regclass
FROM unnest(ARRAY[
  '_prisma_migrations','abandon_tokens','audit_log','cart_items','carts',
  'categories','checkout_sessions','inventory_movements','memberships',
  'order_events','order_items','orders','product_categories','product_images',
  'product_imports','product_variants','products','sessions',
  'shipping_zone_methods','shipping_zones','stock_reservations',
  'store_shipping_configs','stores','tenants','users'
]) AS x
ORDER BY x;
```

Las 25 filas deben tener `regclass` no nulo después de migrar. Las dos tablas
nuevas de la migración 16 son `shipping_zone_methods` y `shipping_zones`.

### 5.2 Columnas de configuración, revisión y fulfillment

```sql
SELECT table_name, column_name, data_type, udt_name, numeric_precision,
       numeric_scale, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'store_shipping_configs'
      AND column_name IN (
        'pickupAddress','pickupHours','freeShippingEnabled',
        'freeShippingThreshold'
      ))
    OR (table_name = 'checkout_sessions'
      AND column_name IN (
        'reviewSubtotal','reviewShippingTotal','reviewShippingMethod',
        'fulfillmentType'
      ))
    OR (table_name = 'orders' AND column_name = 'fulfillmentType')
  )
ORDER BY table_name, column_name;

SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'store_shipping_configs'
  AND column_name IN (
    'pickupTotal','localDeliveryTotal','standardShippingTotal'
  )
ORDER BY column_name;
```

Esperado en `store_shipping_configs`: `pickupAddress` y `pickupHours` `text`
nullable; `freeShippingEnabled` `boolean` no nulo; `freeShippingThreshold`
`numeric(12,2)` nullable. En `checkout_sessions` y `orders`, `fulfillmentType`
debe ser el enum `FulfillmentType`, nullable. Los dos importes de revisión deben
ser `numeric(12,2)` nullable y `reviewShippingMethod` `text` nullable. La segunda
consulta debe devolver **0 filas**: las columnas planas anteriores fueron
eliminadas por la migración 16.

### 5.3 Enums

```sql
SELECT t.typname, string_agg(e.enumlabel, ', ' ORDER BY e.enumsortorder) AS labels
FROM pg_type t
JOIN pg_enum e ON e.enumtypid = t.oid
JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE n.nspname = 'public'
  AND t.typname IN ('CartStatus','CheckoutStatus','CheckoutStep','OrderStatus',
                    'PaymentStatus','ReservationStatus','MovementType',
                    'FulfillmentType')
GROUP BY t.typname
ORDER BY t.typname;
```

Esperado: los enums existentes con sus valores, `MovementType` incluyendo
`RESERVE` y `RELEASE` una sola vez, y `FulfillmentType` con exactamente
`PICKUP` y `DELIVERY`.

### 5.4 FKs

```sql
SELECT conrelid::regclass AS source_table, conname,
       pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace
  AND contype = 'f'
  AND conrelid::regclass::text IN (
    'carts','cart_items','checkout_sessions','orders','order_items',
    'order_events','shipping_zone_methods','shipping_zones',
    'stock_reservations','store_shipping_configs','abandon_tokens'
  )
ORDER BY source_table, conname;
```

Revisar `CASCADE`/`RESTRICT` según cada relación. En particular,
`shipping_zones.storeId` referencia `stores` y `shipping_zone_methods.zoneId`
referencia `shipping_zones`; ambas deben estar presentes. No deben faltar FKs ni
existir duplicados.

### 5.5 Índices

```sql
SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN (
    'carts','cart_items','checkout_sessions','orders','order_items',
    'order_events','shipping_zone_methods','shipping_zones',
    'stock_reservations','store_shipping_configs','abandon_tokens'
  )
ORDER BY tablename, indexname;
```

Comprobar especialmente:

- `carts_one_active_per_owner` con `WHERE status = 'ACTIVE'`;
- `checkout_one_active_per_cart` con `WHERE status = 'ACTIVE'`;
- `store_shipping_configs_storeId_key` único;
- `abandon_tokens_tokenHash_key` único;
- `stock_reservations_orderId_variantId_key` único;
- `shipping_zones_scope_key` único por
  `(storeId, provinceCode, cityKey, postalCodePrefix)`;
- `shipping_zones_tenant_store_idx` y `shipping_zones_store_active_idx`;
- `shipping_zone_methods_zoneId_method_key` único por `(zoneId, method)`;
- ausencia del viejo `carts_storeId_ownerKey_status_key`.

### 5.6 Checks

```sql
SELECT conrelid::regclass AS table_name, conname,
       pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace
  AND contype = 'c'
  AND conname IN (
    'product_variants_stock_non_negative',
    'stock_reservations_quantity_positive',
    'store_shipping_configs_free_shipping_check',
    'shipping_zones_province_check',
    'shipping_zones_postal_prefix_check',
    'shipping_zone_methods_method_check',
    'shipping_zone_methods_price_check',
    'shipping_zone_methods_active_price_check'
  )
ORDER BY conname;

SELECT count(*) AS obsolete_checks
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace
  AND conname = 'store_shipping_configs_totals_non_negative';
```

Esperado: las ocho constraints presentes y `obsolete_checks = 0`. La constraint
`store_shipping_configs_totals_non_negative` fue eliminada por la migración 16
junto con las columnas planas; no debe seguir existiendo.

### 5.7 Stock

```sql
SELECT count(*) AS variants,
       count(*) FILTER (WHERE stock < 0) AS negative_stock,
       min(stock) AS min_stock,
       max(stock) AS max_stock
FROM product_variants;
```

`negative_stock` debe ser 0.

### 5.8 Historial de migraciones

```sql
SELECT count(*) AS total,
       count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS applied_ok,
       count(*) FILTER (WHERE finished_at IS NULL) AS unfinished,
       count(*) FILTER (WHERE rolled_back_at IS NOT NULL) AS rolled_back
FROM _prisma_migrations;
```

Esperado después de la migración 16: `16 | 16 | 0 | 0`. Además,
`npx prisma migrate status` debe informar 16 migraciones aplicadas y
**0 pendientes**. Antes de aplicarla, el valor esperado es `15 | 15 | 0 | 0` y
la 16 debe figurar como pendiente. Si hay filas fallidas:

```sql
SELECT migration_name, started_at, finished_at, rolled_back_at,
       logs IS NOT NULL AS has_logs
FROM _prisma_migrations
WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL;
```

No borrar ni editar esas filas.

### 5.9 Configuración de envío sin crear filas

```sql
SELECT s.id, s.slug,
       (c.id IS NOT NULL) AS has_config,
       c."pickupAddress", c."pickupHours",
       c."freeShippingEnabled", c."freeShippingThreshold"
FROM stores s
LEFT JOIN store_shipping_configs c ON c."storeId" = s.id
ORDER BY s.slug;

SELECT count(*) AS orphan_configs
FROM store_shipping_configs c
LEFT JOIN stores s ON s.id = c."storeId"
WHERE s.id IS NULL;

SELECT count(*) AS config_rows FROM store_shipping_configs;
SELECT count(*) AS zones FROM shipping_zones;
SELECT count(*) AS zone_methods FROM shipping_zone_methods;

SELECT count(*) AS orphan_zones
FROM shipping_zones z
LEFT JOIN stores s ON s.id = z."storeId"
WHERE s.id IS NULL;
```

Inmediatamente después de migrar, con los datos actuales, la tienda existente
aparecerá con `has_config = false`, `config_rows = 0`, `zones = 0` y
`zone_methods = 0`; no crear filas durante la verificación. No interpretar
valores provisionales como tarifas comerciales, no inventar tarifas y no crear
fixtures en DEV/TEST. El retiro puede operar sin configuración; la entrega
requiere zonas y métodos activos con precio. La tarifa local, la tarifa estándar
y la base de cálculo siguen siendo una decisión comercial pendiente; el envío
gratis está deshabilitado por D39 y no se configura.

### 5.10 Baselines de checkout

```sql
SELECT count(*) AS review_sessions,
       count(*) FILTER (
         WHERE "reviewSubtotal" IS NULL
            OR "reviewShippingTotal" IS NULL
            OR "reviewShippingMethod" IS NULL
       ) AS incomplete_review_baselines
FROM checkout_sessions
WHERE "currentStep" = 'REVIEW';
```

Inmediatamente después de migrar, con la base actual, ambas cifras deben ser 0
porque `checkout_sessions` está vacía. Si otra base tuviera sesiones previas, las
incompletas deben volver a REVIEW.

### 5.11 Tenant y tablas nuevas

```sql
SELECT count(*) AS tenants,
       count(*) FILTER (WHERE "orderSequence" = 0) AS sequence_zero
FROM tenants;

SELECT
  (SELECT count(*) FROM carts) AS carts,
  (SELECT count(*) FROM checkout_sessions) AS checkouts,
  (SELECT count(*) FROM orders) AS orders,
  (SELECT count(*) FROM stock_reservations) AS reservations,
  (SELECT count(*) FROM store_shipping_configs) AS shipping_configs,
  (SELECT count(*) FROM shipping_zones) AS shipping_zones,
  (SELECT count(*) FROM shipping_zone_methods) AS shipping_zone_methods,
  (SELECT count(*) FROM abandon_tokens) AS abandon_tokens;
```

Inmediatamente tras migrar, `store_shipping_configs`, `shipping_zones` y
`shipping_zone_methods` deben estar vacías porque la migración no hace backfill.
Con los datos actuales, DEV puede conservar su carrito existente y debe seguir
con 0 checkouts, pedidos, reservas y abandon tokens; TEST debe seguir con 0 en
todas esas tablas. No esperar que `carts` esté en 0 ni usar estos conteos como
validación si ya se permitió tráfico.

### 5.12 Tienda y catálogo preservados

```sql
SELECT (SELECT count(*) FROM stores) AS stores,
       (SELECT count(*) FROM products) AS products,
       (SELECT count(*) FROM product_variants) AS product_variants,
       (SELECT count(*) FROM product_variants WHERE stock < 0) AS negative_stock;
```

Esperado al 2026-10-21: `1 | 50 | 58 | 0`. Si la base autorizada cambió antes
de la ventana, ajustar la expectativa con la evidencia del backup y del
preflight, no con valores inventados.

### 5.13 Estado de la base de pruebas

```sql
SELECT datname
FROM pg_database
WHERE datname IN ('ecommerce_saas_dev', 'ecommerce_saas_test')
ORDER BY datname;
```

Ambas bases existen. Al cierre de esta preparación (2026-10-22) DEV y TEST
siguen con **15/15 migraciones, 0 pendientes y 23 tablas**. El schema versionado
tiene 16 migraciones y 25 tablas; la 16
(`20261021130000_shipping_zones`) está pendiente en DEV/TEST, se validó solo en
una base temporal aislada y sigue **sin commit**. No afirmar que DEV/TEST ya
tienen el esquema nuevo: después de una ventana autorizada deben quedar en 16/16
y 25 tablas, y TEST debe verificarse por separado. TEST está vacío salvo un
usuario; no crear fixtures ni datos comerciales en bases compartidas. Esta
consulta es de solo lectura; no limpiar ni ejecutar pruebas destructivas. La
suite API reportó 204/204 en la base aislada; no se re-ejecutó contra DEV/TEST.

> **2026-11-25 (segunda ventana):** el TEST aislado de
> `docker-compose.test.yml` (puerto 5433) fue respaldado en
> `ecommerce_saas_test_pre16_20261125_134857.dump` (71.856 bytes, SHA-256
> `1875766779379ED510AC9D851690632F20049395F14B847DC1E262447EAE8BD6`),
> restaurado en una base descartable y migrado con `prisma migrate deploy`
> (código 0). El preflight post-16 pasó 13/13 (16/16, 25 tablas) y las suites
> `shipping-admin.test.ts` + `tenants.test.ts` pasaron 22/22. La TEST compartida
> de 5432 y DEV no se modificaron y siguen en 15/15. La migración 16 está en el
> índice Git **sin commit**. Ver `docs/TEST_ENV_MIGRATION_16.md`.

### 5.14 Smoke tests de API y administración (previstos)

Estos controles deben ejecutarse después de migrar y de desplegar el código
compatible. No se ejecutaron en esta preparación. Usar una base descartable
aislada o datos de prueba expresamente autorizados; no crear fixtures
automáticos en DEV/TEST.

- **Salud y arranque:** la API responde en health y arranca con el cliente Prisma
  generado; no hay errores de tablas/columnas faltantes.
- **Administración:** sesión autenticada con rol autorizado; `/envios` carga la
  configuración de la tienda y permite guardar retiro, zonas y métodos. El
  envío gratis no se ofrece ni se configura (D39).
- **Aislamiento de tenant:** un usuario de otro tenant no puede leer ni modificar
  la configuración, zonas o métodos ajenos.
- **Retiro:** con retiro habilitado, el checkout ofrece `PICKUP`, no cobra envío
  y persiste `fulfillmentType = PICKUP`.
- **Delivery sin zona:** sin zona/método activo, la cotización responde
  `503 SHIPPING_UNAVAILABLE`; no se inventa una tarifa.
- **Delivery con zona:** una zona activa con método y precio cotiza el importe
  guardado, el checkout lo recalcula en servidor y persiste
  `fulfillmentType = DELIVERY`.
- **Envío gratis:** la API debe rechazar `freeShippingEnabled: true` con
  `VALIDATION_ERROR`; no se prueban umbrales ni se espera envío 0 por subtotal.
- **Pago:** con delivery y Mercado Pago no habilitado, la API rechaza el medio
  con `PAYMENT_METHOD_UNAVAILABLE`; no se simula un pago.
- **Errores:** una zona/método inactivo, precio inválido o dirección fuera de
  cobertura devuelve un error controlado, sin fuga de detalles internos.

### 5.15 Smoke tests de navegador (previstos)

No hay E2E de navegador ejecutado. Antes de considerar la ventana cerrada,
recorrer en un navegador real:

1. Admin: iniciar sesión, abrir `/envios`, guardar retiro y una zona con método
   local y estándar.
2. Storefront: agregar un producto, iniciar checkout, elegir retiro, confirmar
   que no se cobra envío y completar el pedido.
3. Storefront: repetir con delivery dentro de la zona, verificar la tarifa y el
   total; probar una dirección fuera de cobertura.
4. Verificar el pedido en admin y que el fulfillment mostrado coincida con la
   elección.
5. Verificar que la administración no ofrece envío gratis y que la API rechaza
   habilitarlo, sin probar umbrales.

Registrar navegador, URL, tienda y resultado. Si no se ejecutan, dejar
constancia explícita y mantener el estado pendiente.

## 6. Bloqueantes y pendientes actuales

1. **TEST compartida pendiente.** `20261021130000_shipping_zones` ya está
   aplicada en DEV (16/16) con el commit `89aa6f5`, pero la TEST compartida de
   5432 sigue en 15/15. No desplegar allí el código nuevo antes de repetir la
   ventana. No usar `migrate dev`, `reset`, `db push` ni seeds.
2. **Sin zonas ni tarifas reales.** La configuración, zonas y métodos nuevos no
   se cargaron como datos comerciales. DEV quedó con 0 zonas y 0 métodos tras
   limpiar los smoke tests; sin entrega configurada, retiro sigue disponible y
   la API responde `503 SHIPPING_UNAVAILABLE` para delivery. No usar tarifas
   provisionales ni crear fixtures en bases compartidas. La tarifa local, la
   tarifa estándar y la base de cálculo requieren una decisión comercial
   (B7.1/B7.2); el envío gratis está deshabilitado por D39.
3. **UI/API administrativas implementadas, sin datos comerciales.** `/envios`
   permite configurar retiro, zonas y tarifas, pero falta la decisión y carga de
   tarifas reales (B7.1/B7.2); el envío gratis no se configura (D39).
4. **Suite API/E2E.** API 204/204 en base aislada; admin 24/24 y storefront
   58/58 en esa misma ventana. El 2026-11-25 se ejecutaron 30/30 smoke tests
   HTTP contra DEV (admin, envíos, storefront y checkout con entrega). El E2E de
   navegador sigue pendiente y no se creó un pedido real por falta de un flujo
   de limpieza verificable.
5. **Backups sin copia externa ni retención.** El backup pre-16 de DEV fue
   creado y restaurado en una base descartable, pero no se probó una restauración
   sobre DEV ni existe copia externa, cifrado o retención. No afirmar que el
   rollback de DEV está garantizado: la migración no tiene `down.sql` y una
   reversión exige restaurar el dump y volver al código `5b2f943`.
6. **`reviewShippingMethod` sin CHECK.** La integridad depende de la validación
   de aplicación. Decidir si se agrega una defensa SQL en una migración futura.
7. **Sin `SHADOW_DATABASE_URL`.** No se puede ejecutar `migrate diff`; no crear
   una shadow DB para este fin.
8. **Cobro real pendiente.** Mercado Pago/Fase 6 no forma parte de esta
   migración; el checkout solo permite efectivo/transferencia y no simula
   pagos.
9. **Cambios de esquema futuros.** Requieren una migración nueva, backup y
   ventana autorizada.

## 7. Evidencia de comandos ejecutados

La preparación inicial (sesión 28) fue de solo inspección. El backup y la
restauración se ejecutaron después, con autorización expresa. Resultados
reales:

- **Post-migración (2026-10-21):** DEV y TEST con 15/15 migraciones, 0
  pendientes, 0 fallidas y 23 tablas públicas; `_prisma_migrations` con 15
  filas en cada base.
- **Backups post-migración:** DEV `86.320` bytes / SHA-256
  `b589ab5cb9a92bd9ceab1ea62450dc251e336d33ea74aaa951d5e2ec78066002`; TEST
  `71.316` bytes / SHA-256
  `58afa7ead9c2bc084a6f940e44a6d738f561f1ed880251824c22fab8709c44d8`;
  TOC 23/23 tablas y 23/23 `TABLE DATA` en ambos.
- **Suite API:** no se re-ejecutó en la tarea de backups; el resultado previo
  reportado es 193/193.
- **Envíos (sesión 34):** base temporal aislada con 16/16 migraciones, API
  204/204, admin 24/24, storefront 58/58, typecheck y build completos. El
  contenedor temporal se detuvo; DEV/TEST no se modificaron. E2E de navegador
  no ejecutado.
- **Pre-migración:** `npx prisma migrate status` mostraba 15 migraciones, 8
  aplicadas y 7 pendientes; datasource `ecommerce_saas_dev` en
  `localhost:5432`.
- `npx prisma -v`: Prisma 7.10.0, cliente 7.10.0, Node 20.20.0.
- `prisma validate`: schema válido.
- Consulta a `_prisma_migrations` (pre): 8 aplicadas, todas finalizadas, sin
  rollback ni logs.
- Checksums SHA-256 de las 8 migraciones aplicadas entonces: coincidían todas.
- `docker exec ... psql`: base `ecommerce_saas_dev`, servidor `16.15`.
- `pg_dump --version` / `pg_restore --version` / `psql --version` dentro del
  contenedor: `16.15`.
- Consultas `information_schema`/`pg_catalog` (pre): objetos pendientes
  ausentes; `tenants.orderSequence` ausente; enums nuevos ausentes. **Actual
  pre-16: los 23 objetos y los enums de las migraciones 9–15 están presentes;
  las tablas, el enum `FulfillmentType` y las columnas de la 16 siguen
  ausentes.**
- Conteos: 1 tenant, 1 store, 2 usuarios, 50 productos, 58 variantes, 0 stock
  negativo y 50 movimientos de inventario (`INBOUND`). Corrección 2026-10-21:
  el informe de restauración y la base actual registran 50.
- `pg_stat_activity`: sin conexiones ajenas a la inspección en el momento.
- `git status` (pre): árbol sucio; migración nueva sin seguimiento. **Actual:
  HEAD `756258d`; la migración 15 está en el commit `13b39de`; la migración 16
  sigue sin seguimiento. Quedan el cambio previo de `.gitignore`, los artefactos
  locales y la documentación de envíos sin commit.**
- En la sesión 28 no se ejecutaron `migrate deploy/dev/reset`, `db push`,
  seeds, backfills, backups ni SQL de escritura.
- En la sesión 30 se creó y eliminó exclusivamente
  `storevt_restore_verify_20261021_102719`; no se modificaron bases
  preexistentes.
- Backup (sesión 29): `pg_dump` custom, hash
  `7db434fc67555522ce43d873ba2e96741fd35aa9c787ea3e358565d92941839d`
  y 14/14 tablas en el TOC.
- Restauración (sesión 30): `pg_restore` con código 0, 14/14 tablas, 8/8
  migraciones, conteos coincidentes y limpieza de la base temporal.
- Vigencia del backup (sesión 31): los 14 conteos y 8 migraciones coinciden;
  las máximas marcas de tiempo de tablas mutables son del `2026-10-17
22:21:13.293` o anteriores, previas al backup del `2026-10-21 13:19:34 UTC`.
  No se generó backup nuevo ni se restauró.
- Verificación de código (sesión 31): `storeShippingConfig`, `reviewShipping*`,
  `abandonToken` y los tipos `RESERVE`/`RELEASE` coinciden con schema/SQL; no
  se modificó código.
- Validaciones (sesión 31): `npm run typecheck` OK en 5 workspaces; tests API
  targeted 30/30 con mocks; storefront 58/58; `prisma validate` OK; Prettier OK.
  No se ejecutó la suite de integración.
- Queries de verificación probadas en modo lectura antes de migrar: la 5.0
  devolvió 23 esperadas, 14 presentes y las 9 nuevas en `missing`; la 5.12
  devolvió `1 | 50 | 58 | 0`; la 5.13 devolvió ambas bases existentes.
- Corrección documental (sesión 31): se reemplazó “0 movimientos de
  inventario” por “50 movimientos `INBOUND`” en esta bitácora y en el runbook,
  con la fecha y el contexto de la corrección.
- En las sesiones 28–31 no se aplicaron migraciones ni se modificó ninguna fila
  de `_prisma_migrations`. La ventana posterior aplicó las 7 pendientes en TEST
  (18:47:50 UTC) y DEV (19:02:31–32 UTC); no se restauraron dumps ni se
  borraron backups.
- **Preparación de la migración 16 (sesión 35, 2026-10-22):** inventario de
  archivos y recuento estático de 24 modelos + `_prisma_migrations` = 25 tablas;
  runbook corregido a 16/16, 25 tablas, objetos/checks nuevos, orden de ventana,
  rollback por backup, smoke tests y procedimiento 3.3 de verificación de
  backups. No se aplicó la migración, no se creó ni restauró ningún backup, no
  se ejecutaron pruebas ni SQL de escritura y no se hizo stage/commit. DEV/TEST
  siguen en 15/15 y 23 tablas; la 16 sigue sin seguimiento.

## 8. Próximo paso recomendado

La migración 16 ya fue aplicada y verificada en el **TEST aislado de 5433**
(16/16, preflight 13/13, suites HTTP 22/22) y está preparada en el índice Git
sin commit. Para DEV y la TEST compartida sigue en **NO-GO**: antes de una
ventana autorizada hay que commitear la migración y el código compatible,
crear un backup nuevo y completar su restauración de prueba (sección 3.3), y
definir las tarifas reales con una decisión comercial; el envío gratis sigue
deshabilitado
por D39. Después, ejecutar el orden
obligatorio de la sección 4, los smoke tests de 5.14–5.15 y el E2E de navegador.
Para un cambio de esquema futuro, crear una migración nueva, un backup nuevo y
una ventana autorizada; no reutilizar el plan histórico ni ejecutar seeds junto
con la migración.
