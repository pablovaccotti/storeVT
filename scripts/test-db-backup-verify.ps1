# Verificación real de un backup TEST antes de la migración 16.
#
# Flujo:
#   1. (Opcional) crea un dump pre-16 del entorno TEST aislado.
#   2. Calcula SHA-256 y tamaño.
#   3. Inspecciona el TOC con `pg_restore -l`.
#   4. Restaura en una base descartable `storevt_restore_verify_<fecha>`.
#   5. Comprueba 15/15 migraciones, 23 tablas, 0 configuraciones, columnas
#      legacy presentes y tablas de zonas ausentes.
#   6. Elimina solo la base descartable y deja evidencia en
#      `uploads-test/db-backups/verify_<fecha>.txt`.
#
# Requisitos:
#   - entorno TEST aislado levantado con `docker-compose.test.yml`;
#   - TEST_DB_PASSWORD y TEST_DB_USER definidos en la sesión;
#   - autorización explícita para crear/restaurar/eliminar la base descartable.
#
# Sin `-Execute` solo muestra el plan y no toca nada.
[CmdletBinding()]
param(
  [switch]$Execute,
  [string]$ExistingBackup = '',
  [string]$BackupDir = 'uploads-test/db-backups',
  [string]$Label = (Get-Date -Format 'yyyyMMdd_HHmmss')
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$dbUser = if ([string]::IsNullOrWhiteSpace($env:TEST_DB_USER)) { 'tienda_test' } else { $env:TEST_DB_USER }
$password = $env:TEST_DB_PASSWORD
if ([string]::IsNullOrWhiteSpace($password)) {
  throw 'TEST_DB_PASSWORD no está definida. Exportala solo en la sesión actual y volvé a intentar.'
}

$backupPath = Join-Path $repoRoot $BackupDir
$composeArgs = @('compose', '-f', 'docker-compose.test.yml')
$tempDb = "storevt_restore_verify_$Label"

if (-not $Execute) {
  Write-Host 'MODO SIMULACIÓN: no se crea, restaura ni elimina nada.'
  Write-Host ''
  Write-Host 'Con -Execute se ejecutarían, contra el stack docker-compose.test.yml:'
  if ([string]::IsNullOrWhiteSpace($ExistingBackup)) {
    Write-Host "  1. pg_dump de ecommerce_saas_test a $BackupDir/ecommerce_saas_test_pre16_$Label.dump"
  } else {
    Write-Host "  1. Verificación del backup existente $BackupDir/$ExistingBackup"
  }
  Write-Host '  2. SHA-256 y tamaño del archivo.'
  Write-Host '  3. pg_restore -l (TOC) dentro del contenedor db-test.'
  Write-Host "  4. createdb $tempDb y pg_restore --exit-on-error --single-transaction."
  Write-Host '  5. Conteos de solo lectura: 15/15, 23 tablas, 0 configuraciones.'
  Write-Host "  6. dropdb $tempDb y evidencia en $BackupDir/verify_$Label.txt."
  exit 0
}

New-Item -ItemType Directory -Force -Path $backupPath | Out-Null

function Invoke-Compose {
  param([string[]]$Arguments)
  & docker @composeArgs @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "docker compose falló (código $LASTEXITCODE): $($Arguments -join ' ')"
  }
}

function Invoke-Psql {
  param([string]$Database, [string]$Sql)
  $output = & docker @composeArgs exec -T db-test psql -U $dbUser -d $Database -tAc $Sql
  if ($LASTEXITCODE -ne 0) {
    throw "psql falló en $Database"
  }
  return (($output | Out-String).Trim())
}

$running = & docker @composeArgs ps --status running --format '{{.Service}}'
if ($LASTEXITCODE -ne 0) {
  throw 'No se pudo consultar el stack TEST. ¿Docker está iniciado y autorizado?'
}
if (($running | Out-String) -notmatch 'db-test') {
  throw 'El servicio db-test no está corriendo. Iniciá docker-compose.test.yml con autorización.'
}

$evidence = [System.Collections.Generic.List[string]]::new()
$evidence.Add("fecha=$Label")
$evidence.Add("base=tienda-saas-test/ecommerce_saas_test")

if ([string]::IsNullOrWhiteSpace($ExistingBackup)) {
  $file = "ecommerce_saas_test_pre16_$Label.dump"
  Invoke-Compose @(
    'exec', '-T', 'db-test', 'pg_dump',
    '-U', $dbUser, '-d', 'ecommerce_saas_test', '-Fc', '-f', "/backups/$file"
  )
  $evidence.Add('origen=dump_nuevo')
} else {
  $file = $ExistingBackup
  if (-not (Test-Path (Join-Path $backupPath $file))) {
    throw "No existe el backup indicado: $BackupDir/$file"
  }
  $evidence.Add('origen=backup_existente')
}

$hostFile = Join-Path $backupPath $file
$hash = (Get-FileHash -Algorithm SHA256 -Path $hostFile).Hash
$size = (Get-Item $hostFile).Length
$evidence.Add("archivo=$file")
$evidence.Add("sha256=$hash")
$evidence.Add("bytes=$size")

$toc = & docker @composeArgs exec -T db-test pg_restore -l "/backups/$file"
if ($LASTEXITCODE -ne 0) {
  throw 'pg_restore -l falló: el archivo no es un dump legible.'
}
$tableDataCount = (($toc | Select-String -Pattern 'TABLE DATA public ').Count)
if ($tableDataCount -eq 0) {
  throw 'El TOC no contiene entradas TABLE DATA: no continuar.'
}
$evidence.Add("toc_table_data=$tableDataCount")

$created = $false
$succeeded = $false
try {
  Invoke-Compose @('exec', '-T', 'db-test', 'createdb', '-U', $dbUser, $tempDb)
  $created = $true
  Invoke-Compose @(
    'exec', '-T', 'db-test', 'pg_restore',
    '-U', $dbUser, '-d', $tempDb,
    '--exit-on-error', '--single-transaction', '--no-owner', '--no-privileges',
    "/backups/$file"
  )

  $dbIdentity = Invoke-Psql $tempDb 'SELECT current_database();'
  $migrations = Invoke-Psql $tempDb @'
SELECT count(*) || '/' || count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) || '/' || count(*) FILTER (WHERE finished_at IS NULL) || '/' || count(*) FILTER (WHERE rolled_back_at IS NOT NULL) FROM _prisma_migrations;
'@
  $tables = Invoke-Psql $tempDb "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';"
  $configs = Invoke-Psql $tempDb 'SELECT count(*) FROM store_shipping_configs;'
  $legacy = Invoke-Psql $tempDb "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='store_shipping_configs' AND column_name IN ('pickupTotal','localDeliveryTotal','standardShippingTotal');"
  $zones = Invoke-Psql $tempDb "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('shipping_zones','shipping_zone_methods');"
  $negativeStock = Invoke-Psql $tempDb 'SELECT count(*) FROM product_variants WHERE stock < 0;'

  $evidence.Add("restore_current_database=$dbIdentity")
  $evidence.Add("migrations_total/applied/unfinished/rolled_back=$migrations")
  $evidence.Add("tables=$tables")
  $evidence.Add("shipping_configs=$configs")
  $evidence.Add("legacy_columns=$legacy")
  $evidence.Add("zone_tables=$zones")
  $evidence.Add("negative_stock=$negativeStock")

  if ($dbIdentity -ne 'ecommerce_saas_test' -and $dbIdentity -ne $tempDb) {
    throw "La restauración aterrizó en una base inesperada: $dbIdentity"
  }
  if ($migrations -ne '15/15/0/0') {
    throw "Estado de migraciones inesperado: $migrations (se esperaba 15/15/0/0)."
  }
  if ($tables -ne '23') {
    throw "Cantidad de tablas inesperada: $tables (se esperaban 23)."
  }
  if ($configs -ne '0') {
    throw "store_shipping_configs tiene $configs fila(s); no continuar sin decidir backfill/16A."
  }
  if ($legacy -ne '3') {
    throw "Columnas legacy encontradas: $legacy (se esperaban 3)."
  }
  if ($zones -ne '0') {
    throw "Las tablas de zonas ya existen en el backup ($zones); no es un estado pre-16."
  }
  if ($negativeStock -ne '0') {
    throw "Stock negativo en la restauración: $negativeStock."
  }

  $evidence.Add('resultado=OK')
  $succeeded = $true
} catch {
  $evidence.Add("resultado=FAIL: $($_.Exception.Message)")
  if ($created) {
    $evidence.Add("base_descartable_conservada=$tempDb")
  }
  throw
} finally {
  $evidencePath = Join-Path $backupPath "verify_$Label.txt"
  $evidence | Set-Content -Encoding UTF8 -Path $evidencePath
  if ($created -and $succeeded) {
    & docker @composeArgs exec -T db-test dropdb -U $dbUser --if-exists $tempDb
    if ($LASTEXITCODE -ne 0) {
      Write-Warning "No se pudo eliminar la base descartable $tempDb. Revisarla manualmente."
    }
  } elseif ($created) {
    Write-Warning "La verificación falló; se conserva la base $tempDb para inspección. Eliminarla manualmente cuando termine el diagnóstico."
  }
}

Write-Host "Verificación OK. Evidencia: $backupPath\verify_$Label.txt"
Write-Host "Backup conservado: $hostFile"
