# Validación de la migración 16 en TEST aislado

Estado: **preparado, no ejecutado**. Ningún servicio, base, restauración ni
migración fue iniciado en esta preparación. Este documento describe el
procedimiento exacto y las condiciones de aborto; la ejecución requiere
autorización explícita.

Migración: `prisma/migrations/20261021130000_shipping_zones/migration.sql`
SHA-256 esperado: `3605cadbcc8d7e891389b037d3c41c2df87b8dcc30778f15dd6be72cfaae1ae1`.

## 1. Componentes preparados

| Archivo                             | Función                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker-compose.test.yml`           | PostgreSQL 16 aislado en `127.0.0.1:5433`, volumen `tienda-saas-test-pgdata`, usuario `tienda_test`, base `ecommerce_saas_test`. Falla si falta `TEST_DB_PASSWORD`. |
| `scripts/test-env.ps1`              | Exporta `DATABASE_URL`/`TEST_DATABASE_URL` a la sesión sin escribir secretos. Rechaza la contraseña de DEV y puertos/host distintos.                                |
| `scripts/preflight-test-16.mjs`     | Preflight de solo lectura y fail-closed para 15/15 y para la verificación 16/16.                                                                                    |
| `scripts/test-db-backup-verify.ps1` | Dump, SHA-256, TOC, restauración real en base descartable y conteos. Sin `-Execute` solo simula.                                                                    |
| `uploads-test/db-backups/`          | Destino ignorado por Git para dumps y evidencia.                                                                                                                    |

No se reutilizan el puerto, volumen, usuario, base ni credenciales de DEV. No
hay secretos en archivos versionados: `TEST_DB_PASSWORD` se toma del entorno.

## 2. Condiciones para iniciar

1. Autorización explícita para iniciar Docker y el contenedor TEST.
2. Autorización explícita para crear/restaurar la base y ejecutar la migración.
3. Migración 16 versionada en un commit reproducible (hoy sigue sin seguimiento).
4. Backup pre-16 existente y restauración verificada, no solo TOC.
5. Ventana sin tráfico y sin otros procesos conectados a la base TEST.

Si falta cualquiera, detenerse.

## 3. Preparar la sesión

```powershell
# Desde la raíz del repositorio. No guardar el secreto en .env ni en Git.
$env:TEST_DB_PASSWORD = '<secreto local exclusivo>'
. .\scripts\test-env.ps1
```

El script no imprime la contraseña. `DATABASE_URL` y `TEST_DATABASE_URL` quedan
apuntando a `127.0.0.1:5433/ecommerce_saas_test`.

La credencial exclusiva de esta ventana está en
`uploads-test/test-db-credentials.txt` (ignorado por Git). Para cargarla en una
sesión nueva:

```powershell
$cred = Get-Content uploads-test/test-db-credentials.txt | ConvertFrom-StringData
$env:TEST_DB_USER = $cred.TEST_DB_USER
$env:TEST_DB_PASSWORD = $cred.TEST_DB_PASSWORD
. .\scripts\test-env.ps1
```

## 4. Iniciar el entorno aislado (requiere autorización)

```powershell
docker compose -f docker-compose.test.yml up -d
docker compose -f docker-compose.test.yml ps
```

Verificar la identidad real de la conexión, no solo el nombre configurado:

```powershell
docker compose -f docker-compose.test.yml exec -T db-test `
  psql -U tienda_test -d ecommerce_saas_test -tAc "SELECT current_database();"
```

Debe devolver exactamente `ecommerce_saas_test`. Si devuelve otra base o falla,
detenerse.

## 5. Restaurar el estado 15/15

El backup TEST disponible es
`uploads-test/db-backups/ecommerce_saas_test_20261021_221923.dump`
(71.316 bytes, SHA-256 `58AFA7EAD9C2BC084A6F940E44A6D738F561F1ED880251824C22FAB8709C44D8`).

Primero verificar que el archivo **realmente restaura** en una base descartable:

```powershell
.\scripts\test-db-backup-verify.ps1 -Execute `
  -ExistingBackup ecommerce_saas_test_20261021_221923.dump
```

El script crea `storevt_restore_verify_<fecha>`, restaura, comprueba 15/15,
23 tablas, 0 configuraciones, 3 columnas legacy y ausencia de zonas, y elimina
solo esa base descartable. La evidencia queda en
`uploads-test/db-backups/verify_<fecha>.txt`. Si falla, no continuar.

Luego restaurar en la base TEST aislada (volumen nuevo o base recreada):

```powershell
docker compose -f docker-compose.test.yml exec -T db-test `
  pg_restore -U tienda_test -d ecommerce_saas_test `
  --exit-on-error --single-transaction --no-owner --no-privileges `
  /backups/ecommerce_saas_test_20261021_221923.dump
```

Si `ecommerce_saas_test` ya contiene objetos, la restauración falla: recrear la
base o el volumen con autorización; no usar `--clean` sobre una base con datos
apreciables.

## 6. Preflight pre-16

```powershell
node scripts/preflight-test-16.mjs
```

Comprueba, fail-closed:

- `current_database() = ecommerce_saas_test`;
- 15 migraciones aplicadas, 0 incompletas, 0 revertidas;
- 23 tablas públicas;
- 0 filas en `store_shipping_configs` (si hay filas, imprime el detalle);
- columnas `pickupTotal`, `localDeliveryTotal`, `standardShippingTotal` presentes;
- `shipping_zones` y `shipping_zone_methods` ausentes.

Si `store_shipping_configs` tiene una o más filas, **no aplicar la migración 16**.
Informar los valores y decidir backfill o una migración aditiva nueva.

## 7. Backup pre-16 y migración (requiere autorización)

```powershell
# Dump nuevo + restauración verificada antes de migrar.
.\scripts\test-db-backup-verify.ps1 -Execute

npx prisma migrate status
npx prisma migrate deploy
npx prisma migrate status
node scripts/preflight-test-16.mjs --expect=16
```

`prisma migrate deploy` debe ejecutarse con `DATABASE_URL` apuntando al TEST
aislado y sin `SHADOW_DATABASE_URL`. No usar `migrate dev`, `migrate reset` ni
`db push`.

La verificación post-16 exige: 16/16, 25 tablas, columnas legacy eliminadas,
`shipping_zones`/`shipping_zone_methods` presentes y vacías,
`freeShippingEnabled` NOT NULL default `false`, `fulfillmentType` nullable en
`checkout_sessions` y `orders`, enum `FulfillmentType` presente y constraint
legacy eliminada.

## 8. Pruebas HTTP (solo después de 16/16)

```powershell
Set-Location apps/api
npx vitest run tests/shipping-admin.test.ts tests/tenants.test.ts --reporter=verbose
```

El guard D31 redirige la suite a `TEST_DATABASE_URL` y las limpiezas destructivas
se niegan a correr si la conexión efectiva no es la base de pruebas. No ejecutar
la suite mientras el preflight no esté en verde.

## 9. Rollback

La migración 16 no tiene `down.sql`. Si falla:

1. detener la aplicación y cualquier proceso conectado;
2. restaurar el backup pre-16 verificado en una base limpia o en TEST con
   autorización destructiva explícita;
3. volver a desplegar código compatible con 15/15;
4. verificar 15/15, 23 tablas y conteos;
5. documentar el incidente.

No editar `_prisma_migrations`, no ejecutar `migrate resolve` a ciegas y no
reintentar la migración sin revisar la causa.

## 10. Evidencia de la ventana ejecutada

| Dato                                | Valor                                                                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Fecha y hora                        | 2026-11-25 13:48–13:50 (local)                                                                                                                         |
| Backup usado y SHA-256              | `ecommerce_saas_test_pre16_20261125_134857.dump`, 71.856 bytes, `1875766779379ED510AC9D851690632F20049395F14B847DC1E262447EAE8BD6`                     |
| Resultado del restore descartable   | OK: 15/15, 23 tablas, 0 configuraciones, 3 columnas legacy, 0 tablas de zonas, 0 stock negativo (`uploads-test/db-backups/verify_20261125_134857.txt`) |
| Preflight pre-16                    | OK: identidad `ecommerce_saas_test`, 15/15, 23 tablas, 0 filas en `store_shipping_configs`, columnas legacy presentes, tablas de zonas ausentes        |
| `migrate deploy` (código de salida) | ejecutado, código 0; aplicada `20261021130000_shipping_zones`                                                                                          |
| Preflight post-16                   | OK 13/13: 16/16, 25 tablas, 0 incompletas, 0 revertidas, zonas presentes y sin filas                                                                   |
| Suites HTTP                         | `shipping-admin.test.ts` + `tenants.test.ts`: 2 archivos, 22/22 en verde                                                                               |
| Rollback ejecutado (sí/no)          | no                                                                                                                                                     |

La migración 16 quedó aplicada y verificada **solo en el TEST aislado de
5433**. DEV y la TEST compartida de 5432 siguen en 15/15 y no se tocaron.

## 11. Ejecución del 2026-11-25 (preparación y restore)

- Docker Desktop iniciado; único servicio levantado:
  `tienda-saas-test-db-test-1` (`postgres:16-alpine`), `healthy`,
  `127.0.0.1:5433->5432/tcp`. Al iniciar Docker Desktop se reanudaron
  contenedores preexistentes con `restart: unless-stopped` (`tienda-saas-db-1`
  de DEV en 5432 y contenedores de otros proyectos); no se ejecutó ninguna
  operación contra ellos.
- Volumen `tienda-saas-test-pgdata` creado y conservado; no se eliminó.
- Identidad confirmada antes de operar: `SELECT current_database()` devolvió
  `ecommerce_saas_test`.
- Backup verificado por SHA-256 y 71.316 bytes.
- Restore de prueba en `storevt_restore_verify_20261125_120746`: OK; la base
  descartable se eliminó después de las comprobaciones.
- Restore real en `ecommerce_saas_test`: `pg_restore --exit-on-error
--single-transaction --no-owner --no-privileges` terminó con código 0.
- Preflight pre-16: 15/15 migraciones, 0 incompletas, 0 revertidas, 23 tablas,
  0 filas en `store_shipping_configs`, 3 columnas legacy y 0 tablas de zonas.
- No se aplicó la migración 16, no se ejecutó `prisma migrate deploy` y no se
  ejecutaron las pruebas HTTP.
- La contraseña TEST exclusiva quedó en `uploads-test/test-db-credentials.txt`,
  ignorado por Git. No se modificó `.env` ni ninguna credencial de DEV.

Pendiente para la próxima autorización: versionar la migración 16, crear un
backup pre-16 nuevo del entorno aislado, aplicar `prisma migrate deploy`,
ejecutar `node scripts/preflight-test-16.mjs --expect=16` y recién después las
suites HTTP.

## 12. Ejecución del 2026-11-25 (migración 16 y suites)

- SHA-256 de la migración 16 verificado:
  `3605CADBCC8D7E891389B037D3C41C2DF87B8DCC30778F15DD6BE72CFAAE1AE1`; el
  archivo no se modificó.
- Identidad reconfirmada: `DATABASE_URL` en
  `127.0.0.1:5433/ecommerce_saas_test` y `current_database()` devuelve
  `ecommerce_saas_test`.
- Backup pre-16 nuevo: `ecommerce_saas_test_pre16_20261125_134857.dump`,
  71.856 bytes, SHA-256
  `1875766779379ED510AC9D851690632F20049395F14B847DC1E262447EAE8BD6`, 23
  entradas `TABLE DATA`. Restore en `storevt_restore_verify_20261125_134857`:
  OK (15/15, 23 tablas, 0 configuraciones, 3 columnas legacy, 0 tablas de zonas,
  0 stock negativo). Base descartable eliminada. Evidencia en
  `uploads-test/db-backups/verify_20261125_134857.txt`.
- `npx prisma migrate status`: una sola pendiente,
  `20261021130000_shipping_zones`; sin incompletas ni revertidas.
- `npx prisma migrate deploy`: código 0; migración 16 aplicada.
- `node scripts/preflight-test-16.mjs --expect=16`: 13/13 OK (16/16, 25 tablas,
  0 incompletas, 0 revertidas, columnas legacy eliminadas, tablas de zonas
  presentes, `freeShippingEnabled` NOT NULL con default `false`,
  `fulfillmentType` nullable en `checkout_sessions` y `orders`, enum
  `FulfillmentType` presente, constraint legacy eliminada).
- `npx vitest run tests/shipping-admin.test.ts tests/tenants.test.ts --reporter=verbose`
  desde `apps/api`: 2 archivos, 22/22 en verde.
- El preflight posterior a las suites detectó 1 zona y 2 métodos de fixture
  creados por el último test (la limpieza corre en `beforeEach`). Se eliminaron
  solo esas filas en el TEST aislado y el preflight final volvió a 16/16; no se
  alteraron las pruebas.
- `npx prisma migrate status` final: "Database schema is up to date!".
- DEV y la TEST compartida de 5432 no se tocaron y siguen en 15/15.

## 13. Addendum 2026-12-17: migración 20 (tema de tienda) y harness H1–H3

- **TEST aislado (5433):** se aplicó `prisma migrate deploy` para
  `20261218120000_store_theme_preset` (D52), pasando a **20/20 migraciones y 27
  tablas públicas**. La aplicación fue directa, sin dump/restauración previa
  de esta base descartable; no se tocaron shared TEST (5432, 19/19), DEV
  (última evidencia 16/16) ni PROD (no definido). No hay backup de la
  migración 20 para esos entornos.
- **Cambio de schema:** `stores.themePreset TEXT NOT NULL DEFAULT 'storevt'`
  con `CHECK (themePreset IN ('storevt','emerald','amber'))`. La API pública
  expone el preset controlado; el admin lo edita en `/apariencia` con rol
  OWNER/ADMIN y auditoría `store.updated`.
- **Harness PostgreSQL H1/H2/H3 (D53):** validación focalizada en TEST aislado
  con 5 archivos PostgreSQL (42/42) y, tras agregar serialización por cliente
  al guard H1, 2 archivos H1 (9/9). H1 mantiene una ventana TOCTOU entre la
  verificación del lock de control y la sentencia reenviada, y no es fencing
  de base; H2 usa manifiestos por fila y conserva identidad/tienda/auditoría
  en scopes de catálogo; H3 cubre rollback y concurrencia reales. No se validó
  en shared TEST, CI efímero ni PROD.
- **Estado al 2026-12-17:** cambios locales sin commit ni auditoría
  independiente pendiente de cierre. **Actualización D63 (2026-12-21):**
  consolidados en el commit local `d08d65b` (junto con D54), sin push. Ver
  `docs/PROGRESS.md` y `docs/ROADMAP.md`.

## 14. Addendum 2026-12-19: migraciones 21–22 (al menos un OWNER, B8.1-R3)

- **TEST aislado (5433):** se aplicaron `20261219120000_membership_requires_owner`
  y `20261219130000_fix_owner_trigger_function` (D54), pasando a **22/22
  migraciones y 27 tablas públicas**. Ambas se aplicaron solo al TEST aislado,
  que es descartable; no se tocaron shared TEST (5432, 19/19), DEV (última
  evidencia 16/16) ni PROD (no definido). No hay backup de estas migraciones
  para esos entornos porque no se aplicaron allí.
- **Migración 21:** preflight aborta si algún tenant no tiene exactamente un
  OWNER (en TEST aislado: 2 tenants, 0 inválidos); crea
  `enforce_tenant_has_owner()` y los triggers de constraint diferidos
  `tenants_require_owner` y `memberships_require_tenant_owner`. El alta
  atómica tenant + OWNER y la transferencia degradar→promover siguen válidas;
  el borrado completo del tenant se permite.
- **Migración 22:** corrige la función de la migración 21 para no evaluar
  `OLD`/`NEW` en ramas ajenas a `UPDATE`; no cambia triggers ni datos. Se
  mantuvo como migración separada porque la 21 ya estaba aplicada.
- **Validación:** pruebas PostgreSQL focalizadas (9 archivos, 108/108; archivo
  de membresías 34/34) y suite API completa (55 archivos, 811/811, `EXIT=0`)
  en TEST aislado; además `reservation` + `test-fixtures-unit` 29/29 tras
  corregir las tres fallas iniciales. Ver `docs/PROGRESS.md`. Sigue sin haber
  auditoría independiente ni validación en shared TEST/CI/PROD.
