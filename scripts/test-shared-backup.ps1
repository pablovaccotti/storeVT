# Backup logico verificado de la TEST compartida (ecommerce_saas_test, 5432).
# NO se ejecuta nada sin -Execute -AcknowledgeOperationalWindow.
# No imprime credenciales. No borra artefactos ante fallo.
[CmdletBinding()]
param(
  [switch]$Execute,
  [switch]$AcknowledgeOperationalWindow
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'test-shared-db-common.ps1')

if (-not $Execute) {
  Write-Host 'MODO SIMULACION: no se ejecuta backup ni se toca la base.'
  Write-Host 'Con -Execute -AcknowledgeOperationalWindow se prepararia:'
  Write-Host '  1. Guard fail-closed de TEST_DATABASE_URL (ecommerce_saas_test:5432) y validacion real Node.'
  Write-Host '  2. Preflight de contenedor, identidad, XPath, snapshot, tablespaces y espacio real.'
  Write-Host '  3. Snapshot pre-dump y preflight inmediato de 0 conexiones ajenas.'
  Write-Host '  4. pg_dump custom con timeout externo y verificacion de exit code/artefacto.'
  Write-Host '  5. Snapshot post-dump identico y cadena temporal -> host -> copia de verificacion.'
  Write-Host '  6. SHA-256, TOC sobre copia final del host, datos de _prisma_migrations y evidencia JSON.'
  Write-Host 'No autoriza por si solo la ejecucion: requiere autorizacion explicita independiente.'
  exit 0
}

if (-not $AcknowledgeOperationalWindow) {
  throw 'ABORT: falta -AcknowledgeOperationalWindow. Confirmar ventana sin escritores concurrentes ni procesos automatizados contra TEST.'
}

Initialize-TestSessionGuard
Invoke-NodeTestIdentity
Assert-ContainerRunningHealthy
Assert-DbIdentity -DbName $script:SharedTestDbName
Assert-PsqlXpathProbe -DbName $script:SharedTestDbName

$sourceDb = $script:SharedTestDbName
$S = Get-DatabaseSizeBytes -DbName $sourceDb
$backupDir = Join-Path $script:SharedTestRepoRoot $script:SharedTestBackupDirRelative
Assert-HostDirWritable -Dir $backupDir

$requiredHost = [int64](6 * $S) + [int64](256 * $script:SharedTestMiB)
$hostFree = Get-HostDriveFreeBytes -Path $backupDir
Assert-SpaceAvailable -AvailableBytes $hostFree -RequiredBytes $requiredHost -Label 'host backup dir'

$tmpFree = Get-ContainerFreeKb -Path '/tmp'
$requiredTmp = [int64](3 * $S) + [int64](128 * $script:SharedTestMiB)
Assert-SpaceAvailable -AvailableBytes $tmpFree.AvailableBytes -RequiredBytes $requiredTmp -Label '/tmp del contenedor'

$preSnapshot = Get-TestSnapshot -DbName $sourceDb
$tablespacePlan = @(Get-TablespacePlan -Snapshot $preSnapshot -DbName $sourceDb)
$requiredPerTs = [int64]($S + 128 * $script:SharedTestMiB)
Assert-TablespaceSpace -Plan $tablespacePlan -RequiredPerTablespaceBytes $requiredPerTs

$ts = Get-Date -Format 'yyyyMMdd_HHmmss'
$dumpName = "ecommerce_saas_test_pre_b54c_$ts.dump"
$tmpPath = "/tmp/$dumpName"
$verifyPath = "/tmp/hostverify_$dumpName"
$hostFile = Join-Path $backupDir $dumpName
$evidenceName = [System.IO.Path]::GetFileNameWithoutExtension($dumpName) + '.evidence.json'
$evidencePath = Join-Path $backupDir $evidenceName
$appName = "storevt_pg_dump_$ts"

if (Test-Path -LiteralPath $hostFile) { throw "ABORT: el archivo de backup ya existe: $hostFile." }
if (Test-Path -LiteralPath $evidencePath) { throw "ABORT: el archivo de evidencia ya existe: $evidencePath." }
Assert-ContainerPathAbsent -Path $tmpPath
Assert-ContainerPathAbsent -Path $verifyPath

# Preflight inmediato antes de pg_dump.
Assert-ContainerRunningHealthy
Assert-DbIdentity -DbName $sourceDb
Assert-NoOtherDbConnections -DbName $sourceDb

$dumpArgs = @(
  '-U', $script:SharedTestPgUser,
  '-d', $sourceDb,
  '-w',
  '--format=custom',
  '--no-owner',
  '--no-privileges',
  '--lock-wait-timeout=10s',
  "--file=$tmpPath"
)
$null = Invoke-PgToolWithTimeout -Tool pg_dump -ToolArguments $dumpArgs -DbName $sourceDb -ApplicationName $appName -TimeoutSeconds $script:SharedTestPgDumpTimeoutSeconds

$origMetrics = Get-ContainerFileMetrics -Path $tmpPath
$postSnapshot = Get-TestSnapshot -DbName $sourceDb
Assert-SnapshotEqual -Expected $preSnapshot -Actual $postSnapshot -Label 'snapshot pre/post dump'

if (Test-Path -LiteralPath $hostFile) { throw "ABORT: el destino host aparecio antes de docker cp: $hostFile." }
$cpRes = Invoke-ProcessCapture -FilePath 'docker' -ArgumentList @('cp', ($script:SharedTestContainer + ':' + $tmpPath), $hostFile) -TimeoutSeconds 120
if ($cpRes.ExitCode -ne 0) { throw "ABORT: docker cp al host fallo: $(Format-SanitizedText $cpRes.StdErr)" }
$hostMetrics = Get-HostFileMetrics -Path $hostFile
if ($hostMetrics.Bytes -ne $origMetrics.Bytes -or $hostMetrics.Sha256 -ne $origMetrics.Sha256) {
  throw 'ABORT: tamano/SHA-256 del archivo host no coincide con el dump temporal original.'
}

Assert-ContainerPathAbsent -Path $verifyPath
$cp2Res = Invoke-ProcessCapture -FilePath 'docker' -ArgumentList @('cp', $hostFile, ($script:SharedTestContainer + ':' + $verifyPath)) -TimeoutSeconds 120
if ($cp2Res.ExitCode -ne 0) { throw "ABORT: docker cp de verificacion fallo: $(Format-SanitizedText $cp2Res.StdErr)" }
$verifyMetrics = Get-ContainerFileMetrics -Path $verifyPath
if ($verifyMetrics.Bytes -ne $origMetrics.Bytes -or $verifyMetrics.Sha256 -ne $origMetrics.Sha256) {
  throw 'ABORT: tamano/SHA-256 de la copia de verificacion no coincide con el temporal original.'
}

$tocInfo = Assert-TocFromContainerFile -VerifyPath $verifyPath -Snapshot $preSnapshot
Assert-DumpMigrationsPreData -VerifyPath $verifyPath

$evidence = [pscustomobject]@{
  schemaVersion = 1
  database = $sourceDb
  serverVersion = $script:SharedTestPgVersion
  container = $script:SharedTestContainer
  createdAtLocal = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss zzz')
  dumpFile = $dumpName
  dumpBytes = [int64]$origMetrics.Bytes
  dumpSha256 = [string]$origMetrics.Sha256
  databaseSizeBytes = [int64]$S
  snapshot = $preSnapshot
}
$evidenceJson = $evidence | ConvertTo-Json -Depth 20
Write-Utf8CreateNew -Path $evidencePath -Text $evidenceJson
$evidenceSha = Get-FileSha256Hex -Path $evidencePath
$null = Read-EvidenceValidated -Path $evidencePath -ExpectedSha256 $evidenceSha -ExpectedDumpName $dumpName

Write-Output '--- BACKUP TEST COMPARTIDA ---'
Write-Output ("fecha_local=" + $ts)
Write-Output ("base=" + $sourceDb)
Write-Output ("servidor=PostgreSQL " + $script:SharedTestPgVersion)
Write-Output ("contenedor=" + $script:SharedTestContainer)
Write-Output ("archivo=" + $hostFile)
Write-Output ("bytes=" + $origMetrics.Bytes)
Write-Output ("sha256=" + $origMetrics.Sha256)
Write-Output ("tablas_catalogo=" + $tocInfo.Tables)
Write-Output ("entradas_table_data_en_toc=" + $tocInfo.TableDataCount)
Write-Output ("temporal_contenedor=" + $tmpPath)
Write-Output ("copia_verificacion_contenedor=" + $verifyPath)
Write-Output ("evidencia=" + $evidencePath)
Write-Output ("EVIDENCE_SHA256=" + $evidenceSha)
Write-Output 'resultado=PENDIENTE_DE_RESTAURACION_DE_PRUEBA'
