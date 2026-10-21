# Runbook de migraciones pendientes — StoreVT

Fecha de preparación: 2026-10-21.
Estado: **migraciones no aplicadas; backup creado, restaurado y verificado en
una base descartable**. Ver `docs/DB_BACKUP_20261021_101934.md` y
`docs/DB_RESTORE_TEST_20261021_102719.md`.
Base objetivo: `ecommerce_saas_dev` (PostgreSQL 16.15, contenedor
`tienda-saas-db-1`).

> Este documento es un procedimiento para una futura ventana autorizada. No
> ejecutar los comandos de escritura, backup ni migración sin aprobación
> explícita. No usar `prisma migrate dev`, `reset`, `db push`, seeds ni SQL de
> escritura.

## 1. Estado verificado

### Repositorio

- Rama: `master`.
- Hay cambios locales sin commit de código, tests y documentación (la revisión
  documental del 2026-10-21 actualizó README y documentos de `docs/`), además
  de varios artefactos sin seguimiento. Ejecutar `git status` antes de la
  ventana para obtener el conteo vigente.
- Las seis migraciones pendientes antiguas están versionadas.
- `20261021120000_shipping_abandon_review` está **sin seguimiento** (`??`).
- No se modificaron archivos de migraciones ya aplicadas.
- Checksums locales de las ocho migraciones aplicadas coinciden con la columna
  `checksum` de `_prisma_migrations`.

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

### Estado de la base

- `prisma migrate status`: 15 migraciones encontradas; 7 pendientes.
- `_prisma_migrations`: 8 filas aplicadas, todas con `finished_at`, sin
  `rolled_back_at`, sin logs y sin filas fallidas.
- La base mide aproximadamente `9255 kB`.
- Hay 14 tablas públicas, incluyendo `_prisma_migrations`.
- Datos actuales relevantes: 1 tenant, 1 store, 2 usuarios, 50 productos,
  58 variantes, 0 variantes con stock negativo y 50 movimientos de inventario
  (`INBOUND`). Corrección 2026-10-21: el valor 0 era un error de conteo; la base
  actual y el informe de restauración registran 50.
- `tenants.orderSequence` no existe todavía.
- `MovementType` solo tiene `INBOUND`, `OUTBOUND`, `ADJUSTMENT`.
- No existen los tipos nuevos `CartStatus`, `CheckoutStatus`, `CheckoutStep`,
  `OrderStatus`, `PaymentStatus` ni `ReservationStatus`.
- No existen `carts`, `cart_items`, `checkout_sessions`, `orders`,
  `order_items`, `order_events`, `stock_reservations`,
  `store_shipping_configs` ni `abandon_tokens`.
- No existen las columnas `reviewSubtotal`, `reviewShippingTotal` ni
  `reviewShippingMethod`.
- No existen los índices ni checks de las migraciones pendientes.
- Al momento de la inspección, la única conexión activa a `ecommerce_saas_dev`
  era la propia inspección. Esto no garantiza que no se conecten procesos
  después.

### Migraciones aplicadas comprobadas por `_prisma_migrations`

1. `20261014220843_init_foundation`
2. `20261014224139_auth_sessions_audit`
3. `20261014230106_tenant_stores`
4. `20261014231122_catalog_categories`
5. `20261015000429_catalog_products`
6. `20261015001613_catalog_products_min_price`
7. `20261015003448_inventory_movements`
8. `20261015012933_catalog_imports`

### Migraciones pendientes en orden

1. `20261015190000_cart_persisted`
2. `20261015210000_cart_single_active`
3. `20261015220000_checkout_session`
4. `20261015230000_order_pending`
5. `20261015240000_checkout_review_total`
6. `20261015250000_stock_reservation`
7. `20261021120000_shipping_abandon_review`

Todas las pendientes son posteriores a la última aplicada. No hay migraciones
pendientes con timestamp anterior a una aplicada.

### Hashes de los SQL pendientes

```
20261015190000_cart_persisted 84945f8425b51ece4ac7bc37a08a13094156633999c6d8ad93b9151160a4a8f9
20261015210000_cart_single_active 1d3c8f17c053ec608df691eda57583cf2dba2f1192ba4cc279b50637fe586372
20261015220000_checkout_session 1c41edf4c590f412e07e7854b28fe54ce19fa8a75ed8adbb5cd3c0b56a68858e
20261015230000_order_pending 7a46980400a9585c5c0fd726863154473148d8aadd8411c1418a1d2ea698b99d
20261015240000_checkout_review_total 7a27f7ba1b8f1881b9144f3ad0c3d30b834d62a4f1eabf5df0d028766cb37f51
20261015250000_stock_reservation ef206fcfbec9ea56c7dab4783b733ed191d997f98af992d7ccecd6aac0200474
20261021120000_shipping_abandon_review 20db1ab3f7e7eb9bd4845351a45aff96cb423f29fe3337cd5049fa1dfb25cd88
```

## 2. Auditoría de las siete migraciones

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
- El archivo de esta migración está sin seguimiento en Git. No aplicarlo sin
  congelar/versionar el artefacto o registrar su hash y obtener aprobación.

Verificación: tablas, columnas, checks, índices, FKs, cero filas de
configuración, cobertura de tiendas y ausencia de sesiones REVIEW incompletas.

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

Antes de migrar, el TOC debe incluir las 14 tablas públicas actuales,
incluyendo `_prisma_migrations`, y las tablas con datos actuales (`products`,
`product_variants`, `tenants`, `stores`, `users`, etc.). Contar tablas del TOC
no alcanza por sí solo; también deben aparecer los `TABLE DATA` de las tablas
relevantes.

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

La restauración correcta esperada del estado actual es: 8 migraciones, 58
variantes y 0 variantes con stock negativo. Si esos números cambian antes del
backup, ajustar la validación a la evidencia del momento.

### 3.1 Restauración verificada (2026-10-21)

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

### 3.2 Vigencia del backup para la próxima ventana (2026-10-21)

Comprobación de solo lectura realizada antes de autorizar una migración:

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
- Conclusión: el backup del `2026-10-21` sigue representando el estado
  observado en `ecommerce_saas_dev`. No se generó un backup nuevo, no se
  restauró y no se escribió en ninguna base. Antes de aplicar, repetir conteos y
  marcas de tiempo; si cambió algo, pedir autorización para un backup nuevo y
  no reutilizar este.

### Recuperación y límites

- Si una migración falla, detenerse. No ejecutar `migrate resolve`, no borrar
  ni editar filas de `_prisma_migrations` y no reintentar a ciegas.
- La opción más segura es restaurar el dump previamente verificado en una base
  nueva y repuntar la aplicación con aprobación, o restaurar sobre desarrollo
  solo como operación destructiva explícitamente aprobada.
- Restaurar el backup revierte las migraciones y **todo cambio posterior al
  backup**. Si se permitieron escrituras después del backup, se perderán. Por
  eso la ventana debe ser sin tráfico.
- Si primeras migraciones quedaron aplicadas y una posterior falló, el backup
  devuelve el estado anterior completo. Una corrección hacia adelante requeriría
  una migración nueva revisada y aprobada, no una edición manual del historial.
- El backup es lógico (base), no incluye `.env`, uploads ni secretos.

## 4. Plan de aplicación

No ejecutar esta sección sin autorización. No combinar con seeds, tarifas,
backfill ni cambios de código.

1. **Congelar y aprobar el artefacto.** Resolver el estado de Git: código y
   migración nueva sin commit. Decidir si se versiona o se registra el hash
   exacto; no aplicar una migración que después no se pueda reproducir.
2. **Preflight de destino.** Confirmar que `DATABASE_URL` apunta a
   `ecommerce_saas_dev` (sin imprimir credenciales), que no hay
   `SHADOW_DATABASE_URL`, que el contenedor está `healthy` y que
   `prisma migrate status` sigue mostrando 8 aplicadas/7 pendientes.
3. **Preflight de datos.** Repetir: 0 variantes con stock negativo, 50
   movimientos de inventario (`INBOUND`) al 2026-10-21, tablas nuevas ausentes,
   1 tenant/1 store.
4. **Detener la aplicación.** API, workers y cualquier proceso que use la base.
   No debe haber conexiones ajenas a la ventana:
   `SELECT pid FROM pg_stat_activity WHERE datname='ecommerce_saas_dev' AND pid <> pg_backend_pid();`
   debe devolver 0 filas.
5. **Backup.** Ya existe un backup verificado y restaurado en una base
   descartable. Si la base cambió desde el 2026-10-21, repetir el procedimiento
   de la sección 3 y verificar TOC, tamaño, checksum y restauración antes de
   aplicar. No continuar sin un backup íntegro.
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
   pendientes; `_prisma_migrations` debe tener 15 filas aplicadas, 0 fallidas y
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

### Condiciones de aborto

- `migrate status` no coincide con 15/7 antes de empezar.
- Checksum local de una migración aplicada no coincide con
  `_prisma_migrations`.
- Falta el backup verificado o el TOC no contiene las tablas esperadas.
- Hay conexiones activas o la aplicación no se pudo detener.
- Alguna variante tiene stock negativo.
- El destino de `DATABASE_URL` no es la base autorizada.
- Aparece una fila fallida en `_prisma_migrations`, un error de lock, una
  constraint que no valida o un conteo distinto al esperado.
- El estado de Git de la migración nueva no está aprobado/registrado.

## 5. Verificación posterior de solo lectura

Ejecutar después de una aplicación autorizada. Todas las consultas son
`SELECT`; no modifican datos.

### 5.0 Inventario global de tablas

Se esperan **23 tablas públicas**: las 14 existentes más las 9 nuevas.

```sql
WITH expected(name) AS (
  VALUES
    ('_prisma_migrations'), ('abandon_tokens'), ('audit_log'), ('cart_items'),
    ('carts'), ('categories'), ('checkout_sessions'), ('inventory_movements'),
    ('memberships'), ('order_events'), ('order_items'), ('orders'),
    ('product_categories'), ('product_images'), ('product_imports'),
    ('product_variants'), ('products'), ('sessions'), ('stock_reservations'),
    ('store_shipping_configs'), ('stores'), ('tenants'), ('users')
)
SELECT count(*) AS expected,
       count(*) FILTER (WHERE to_regclass('public.' || name) IS NOT NULL) AS present,
       array_agg(name ORDER BY name)
         FILTER (WHERE to_regclass('public.' || name) IS NULL) AS missing
FROM expected;
```

Esperado: `23 | 23 | {}`. Si `missing` no está vacío, no continuar.

### 5.1 Objetos esperados

```sql
SELECT x AS object, to_regclass('public.' || x) AS regclass
FROM unnest(ARRAY[
  'carts','cart_items','checkout_sessions','orders','order_items',
  'order_events','stock_reservations','store_shipping_configs','abandon_tokens'
]) AS x
ORDER BY x;
```

Todas las filas deben tener `regclass` no nulo.

### 5.2 Columnas de revisión de envío

```sql
SELECT column_name, data_type, numeric_precision, numeric_scale, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'checkout_sessions'
  AND column_name IN ('reviewSubtotal','reviewShippingTotal','reviewShippingMethod')
ORDER BY column_name;
```

Esperado: los dos importes `numeric(12,2)` nullable; el método `text` nullable.

### 5.3 Enums

```sql
SELECT t.typname, string_agg(e.enumlabel, ', ' ORDER BY e.enumsortorder) AS labels
FROM pg_type t
JOIN pg_enum e ON e.enumtypid = t.oid
JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE n.nspname = 'public'
  AND t.typname IN ('CartStatus','CheckoutStatus','CheckoutStep','OrderStatus',
                    'PaymentStatus','ReservationStatus','MovementType')
GROUP BY t.typname
ORDER BY t.typname;
```

Esperado: los enums nuevos con sus valores y `MovementType` incluyendo
`RESERVE` y `RELEASE` una sola vez.

### 5.4 FKs

```sql
SELECT conrelid::regclass AS source_table, conname,
       pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace
  AND contype = 'f'
  AND conrelid::regclass::text IN (
    'carts','cart_items','checkout_sessions','orders','order_items',
    'order_events','stock_reservations','store_shipping_configs','abandon_tokens'
  )
ORDER BY source_table, conname;
```

Revisar `CASCADE`/`RESTRICT` según cada relación. No deben faltar FKs ni existir
duplicados.

### 5.5 Índices

```sql
SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN (
    'carts','cart_items','checkout_sessions','orders','order_items',
    'order_events','stock_reservations','store_shipping_configs','abandon_tokens'
  )
ORDER BY tablename, indexname;
```

Comprobar especialmente:

- `carts_one_active_per_owner` con `WHERE status = 'ACTIVE'`;
- `checkout_one_active_per_cart` con `WHERE status = 'ACTIVE'`;
- `store_shipping_configs_storeId_key` único;
- `abandon_tokens_tokenHash_key` único;
- `stock_reservations_orderId_variantId_key` único;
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
    'store_shipping_configs_totals_non_negative'
  )
ORDER BY conname;
```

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

Esperado: `15 | 15 | 0 | 0`. Además, `npx prisma migrate status` debe informar
15 migraciones aplicadas y **0 pendientes**. Si hay filas fallidas:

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
       c."pickupTotal", c."localDeliveryTotal", c."standardShippingTotal"
FROM stores s
LEFT JOIN store_shipping_configs c ON c."storeId" = s.id
ORDER BY s.slug;

SELECT count(*) AS orphan_configs
FROM store_shipping_configs c
LEFT JOIN stores s ON s.id = c."storeId"
WHERE s.id IS NULL;

SELECT count(*) AS config_rows
FROM store_shipping_configs;
```

Con el estado actual, la tienda existente aparecerá con `has_config = false` y
`config_rows = 0`; no crear filas durante la verificación. En desarrollo/pruebas
la aplicación usa defaults provisionales; en producción no hay checkout hasta
configurar una fila. No interpretar `0/5000/10000` como tarifas comerciales
confirmadas.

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
porque la tabla se crea vacía. Si otra base tuviera sesiones previas, las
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
  (SELECT count(*) FROM abandon_tokens) AS abandon_tokens;
```

Inmediatamente tras migrar, las tablas nuevas deben estar vacías. No usar estos
conteos como validación si ya se permitió tráfico.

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

Deben existir ambas bases. Esta consulta es de solo lectura y no se debe
conectar a `ecommerce_saas_test`, migrarla, limpiarla ni ejecutar la suite de
integración durante la ventana sin autorización y sin verificar su destino. La
existencia de la base no demuestra que su esquema esté actualizado.

## 6. Bloqueantes y decisiones pendientes

1. **Migración nueva sin seguimiento en Git.** No aplicar hasta decidir cómo se
   versiona/registra.
2. **Código actual sin commit y dependiente del esquema nuevo.** Iniciar la API
   antes de migrar puede fallar por tablas/columnas ausentes. El orden de
   despliegue debe ser migración primero y luego código, dentro de una ventana
   controlada.
3. **Backup verificado.** El respaldo del 2026-10-21 fue restaurado con éxito
   en una base descartable y la base temporal fue eliminada. Al 2026-10-21 no
   se detectaron escrituras posteriores (sección 3.2). Si la base cambia antes
   de la ventana, el backup debe repetirse.
4. **Restauración probada.** La prueba cubrió las 14 tablas y los conteos del
   estado actual; no cubre un fallo ocurrido durante `migrate deploy`.
5. **Sin `SHADOW_DATABASE_URL`.** No se puede ejecutar `migrate diff`; no crear
   una shadow DB para este fin.
6. **Sin filas de configuración de envío.** La migración no las crea. En
   producción, sin configuración, el checkout responde 503. Las tarifas
   `0/5000/10000` son provisionales de desarrollo/pruebas, no una decisión
   comercial.
7. **Sin endpoint/UI de configuración de envíos.** Crear la fila real requiere
   una tarea separada y autorizada (B7.2).
8. **`reviewShippingMethod` sin CHECK.** La integridad depende de la validación
   de aplicación. Decidir si se agrega una defensa SQL en una migración futura.
9. **Suite de integración pendiente.** `ecommerce_saas_test` no fue migrada ni
   inspeccionada en esta tarea; no ejecutar tests de integración contra
   desarrollo.
10. **Cobro real pendiente.** Mercado Pago/Fase 6 no forma parte de esta
    migración; no simular pagos.

## 7. Evidencia de comandos ejecutados

La preparación inicial (sesión 28) fue de solo inspección. El backup y la
restauración se ejecutaron después, con autorización expresa. Resultados
reales:

- `npx prisma migrate status`: 15 migraciones, 7 pendientes; datasource
  `ecommerce_saas_dev` en `localhost:5432`.
- `npx prisma -v`: Prisma 7.10.0, cliente 7.10.0, Node 20.20.0.
- `prisma validate`: schema válido.
- Consulta a `_prisma_migrations`: 8 aplicadas, todas finalizadas, sin rollback
  ni logs.
- Checksums SHA-256 de las 8 migraciones aplicadas: coinciden todas.
- `docker exec ... psql`: base `ecommerce_saas_dev`, servidor `16.15`.
- `pg_dump --version` / `pg_restore --version` / `psql --version` dentro del
  contenedor: `16.15`.
- Consultas `information_schema`/`pg_catalog`: objetos pendientes ausentes;
  `tenants.orderSequence` ausente; enums nuevos ausentes.
- Conteos: 1 tenant, 1 store, 2 usuarios, 50 productos, 58 variantes, 0 stock
  negativo y 50 movimientos de inventario (`INBOUND`). Corrección 2026-10-21:
  el informe de restauración y la base actual registran 50.
- `pg_stat_activity`: sin conexiones ajenas a la inspección en el momento.
- `git status`: árbol sucio; migración nueva sin seguimiento.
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
- No se aplicaron migraciones ni se modificó ninguna fila de
  `_prisma_migrations` en `ecommerce_saas_dev` o `ecommerce_saas_test`.

## 8. Próximo paso único recomendado

Revisar y aprobar el estado de Git del código y de
`20261021120000_shipping_abandon_review`; después autorizar una ventana de
mantenimiento y aplicar las siete migraciones con `npx prisma migrate deploy`,
seguidas de la verificación de la sección 5. No configurar tarifas ni ejecutar
seeds en la misma ventana.
