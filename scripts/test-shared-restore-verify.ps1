# Restauracion de prueba aislada de un backup de la TEST compartida.
# Crea una base descartable storevt_restore_verify_<timestamp>, restaura el dump
# y compara el catalogo+dats contra el snapshot anclado en la evidencia JSON.
# Nunca restaura sobre ecommerce_saas_test, DEV ni PROD. No borra nada solo.
[CmdletBinding()]
param(
  [switch]$Execute,
  [string]$DumpName = '',
  [string]$ExpectedEvidenceSha256 = ''
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'test-shared-db-common.ps1')

if (-not $Execute) {
  Write-Host 'MODO SIMULACION: no se crea, restaura ni elimina ninguna base.'
  Write-Host 'Con -Execute -DumpName <archivo> -ExpectedEvidenceSha256 <sha256> se prepararia:'
  Write-Host '  1. Guard fail-closed, validacion Node, contenedor, identidad y sonda XPath.'
  Write-Host '  2. Validacion de evidencia JSON contra SHA-256 externo y del dump contra evidencia.'
  Write-Host '  3. Verificacion previa de inexistencia de base temporal y temporales del contenedor.'
  Write-Host '  4. Espacio por filesystem de tablespaces y /tmp; createdb aislado.'
  Write-Host '  5. pg_restore --exit-on-error --single-transaction con timeout externo.'
  Write-Host '  6. Snapshot completo de la restauracion y comparacion exacta contra la evidencia.'
  Write-Host '  7. Resultado RESTAURACION_VERIFICADA o aborto conservando base/artefactos.'
  Write-Host 'Requiere autorizacion explicita independiente.'
  exit 0
}

Initialize-TestSessionGuard
Invoke-NodeTestIdentity
Assert-ContainerRunningHealthy
Assert-DbIdentity -DbName $script:SharedTestDbName
Assert-PsqlXpathProbe -DbName $script:SharedTestDbName

if ([string]::IsNullOrWhiteSpace($DumpName) -or $DumpName -notmatch $script:SharedTestBackupNamePattern) {
  throw "ABORT: DumpName invalido o fuera del patron permitido: '$DumpName'."
}
if ([string]::IsNullOrWhiteSpace($ExpectedEvidenceSha256) -or $ExpectedEvidenceSha256 -notmatch '^[0-9A-Fa-f]{64}$') {
  throw 'ABORT: ExpectedEvidenceSha256 debe ser un SHA-256 de 64 hex proveniente de registro externo confiable.'
}

$backupDir = Join-Path $script:SharedTestRepoRoot $script:SharedTestBackupDirRelative
$hostFile = Join-Path $backupDir $DumpName
$evidenceName = [System.IO.Path]::GetFileNameWithoutExtension($DumpName) + '.evidence.json'
$evidencePath = Join-Path $backupDir $evidenceName
if (-not (Test-Path -LiteralPath $hostFile -PathType Leaf)) { throw "ABORT: backup inexistente: $hostFile." }
if (-not (Test-Path -LiteralPath $evidencePath -PathType Leaf)) { throw "ABORT: evidencia inexistente: $evidencePath." }

$evidence = Read-EvidenceValidated -Path $evidencePath -ExpectedSha256 $ExpectedEvidenceSha256 -ExpectedDumpName $DumpName
$sourceSnapshot = $evidence.snapshot
$S = [int64]$evidence.databaseSizeBytes
$dumpMetrics = Get-HostFileMetrics -Path $hostFile
if ($dumpMetrics.Bytes -ne [int64]$evidence.dumpBytes -or $dumpMetrics.Sha256 -ne ([string]$evidence.dumpSha256).ToUpperInvariant()) {
  throw 'ABORT: el archivo dump no coincide en tamano/SHA-256 con la evidencia.'
}

$ts = Get-Date -Format 'yyyyMMdd_HHmmss'
$verifyDb = "storevt_restore_verify_$ts"
if ($verifyDb -notmatch $script:SharedTestVerifyDbPattern) { throw "ABORT: nombre de base temporal invalido: $verifyDb." }
$tmpRestore = "/tmp/restore_$DumpName"
$appName = "storevt_pg_restore_$ts"

$existsSql = "SELECT count(*)::text FROM pg_database WHERE datname = '$verifyDb';"
$exists = (Invoke-PsqlRaw -DbName 'postgres' -Sql $existsSql -TimeoutSeconds 30).Trim()
if ($exists -ne '0') { throw "ABORT: la base temporal $verifyDb ya existe." }
Assert-ContainerPathAbsent -Path $tmpRestore

$sourcePlan = @(Get-TablespacePlan -Snapshot $sourceSnapshot -DbName $script:SharedTestDbName)
$requiredPerTs = [int64](3 * $S) + [int64](128 * $script:SharedTestMiB)
Assert-TablespaceSpace -Plan $sourcePlan -RequiredPerTablespaceBytes $requiredPerTs
$tmpFree = Get-ContainerFreeKb -Path '/tmp'
$requiredTmp = [int64](2 * $S) + [int64](64 * $script:SharedTestMiB)
Assert-SpaceAvailable -AvailableBytes $tmpFree.AvailableBytes -RequiredBytes $requiredTmp -Label '/tmp del contenedor'

$cpArgs = @('cp', $hostFile, ($script:SharedTestContainer + ':' + $tmpRestore))
$cpRes = Invoke-ProcessCapture -FilePath 'docker' -ArgumentList $cpArgs -TimeoutSeconds 120
if ($cpRes.ExitCode -ne 0) { throw "ABORT: docker cp del dump para restauracion fallo: $(Format-SanitizedText $cpRes.StdErr)" }
$tmpMetrics = Get-ContainerFileMetrics -Path $tmpRestore
if ($tmpMetrics.Bytes -ne [int64]$evidence.dumpBytes -or $tmpMetrics.Sha256 -ne ([string]$evidence.dumpSha256).ToUpperInvariant()) {
  throw 'ABORT: el dump copiado al contenedor no coincide con la evidencia.'
}

$createdArgs = @('exec', $script:SharedTestContainer, 'createdb', '-U', $script:SharedTestPgUser, $verifyDb)
$createdRes = Invoke-ProcessCapture -FilePath 'docker' -ArgumentList $createdArgs -TimeoutSeconds 60
if ($createdRes.ExitCode -ne 0) { throw "ABORT: createdb fallo: $(Format-SanitizedText $createdRes.StdErr)" }

Assert-NoOtherDbConnections -DbName $verifyDb
$restoreArgs = @(
  '-U', $script:SharedTestPgUser,
  '-d', $verifyDb,
  '--exit-on-error',
  '--single-transaction',
  '--no-owner',
  '--no-privileges',
  $tmpRestore
)
$null = Invoke-PgToolWithTimeout -Tool pg_restore -ToolArguments $restoreArgs -DbName $verifyDb -ApplicationName $appName -TimeoutSeconds $script:SharedTestPgRestoreTimeoutSeconds

Assert-DbIdentity -DbName $verifyDb
$restoredSnapshot = Get-TestSnapshot -DbName $verifyDb
Assert-SnapshotEqual -Expected $sourceSnapshot -Actual $restoredSnapshot -Label 'restauracion vs evidencia'

$tableCount = [int]$restoredSnapshot.sections.Tables.count
$migrationCount = [int]$restoredSnapshot.sections.Migrations.count
Write-Output 'RESTAURACION_VERIFICADA'
Write-Output ("base_restaurada=" + $verifyDb)
Write-Output ("dump=" + $DumpName)
Write-Output ("dump_sha256=" + ([string]$evidence.dumpSha256).ToUpperInvariant())
Write-Output ("evidencia_sha256=" + $ExpectedEvidenceSha256.ToUpperInvariant())
Write-Output ("secciones_comparadas=" + $script:SectionSpecs.Count)
Write-Output ("tablas=" + $tableCount)
Write-Output ("migraciones=" + $migrationCount)
Write-Output ("temporal_contenedor=" + $tmpRestore)
Write-Output ("base_temporal_conservada=" + $verifyDb)
