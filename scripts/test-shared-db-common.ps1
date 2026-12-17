# Helpers para backup y restauracion verificada de la TEST compartida (5432).
# Solo lectura/escritura segun el script que lo invoque. Este archivo no ejecuta
# operaciones al ser cargado: solo define constantes y funciones.
# Base objetivo exclusiva: ecommerce_saas_test en tienda-saas-db-1:5432 (PG 16.15).
# No imprime credenciales ni URLs completas.

$script:SharedTestContainer = 'tienda-saas-db-1'
$script:SharedTestDbName = 'ecommerce_saas_test'
$script:SharedTestPgUser = 'postgres'
$script:SharedTestPgVersion = '16.15'
$script:SharedTestRepoRoot = Split-Path -Parent $PSScriptRoot
$script:SharedTestBackupDirRelative = 'uploads-test\db-backups'
$script:SharedTestBackupNamePattern = '^ecommerce_saas_test_pre_b54c_\d{8}_\d{6}\.dump$'
$script:SharedTestVerifyDbPattern = '^storevt_restore_verify_\d{8}_\d{6}$'
$script:SharedTestAllowedPsqlDbPattern = '^(ecommerce_saas_test|postgres|storevt_restore_verify_\d{8}_\d{6})$'
$script:SharedTestControlTimeoutSeconds = 120
$script:SharedTestPgDumpTimeoutSeconds = 600
$script:SharedTestPgRestoreTimeoutSeconds = 1800
$script:SharedTestMiB = [int64](1024 * 1024)

function Format-SanitizedText {
  param([string]$Text)
  if ([string]::IsNullOrWhiteSpace($Text)) { return '' }
  $clean = $Text -replace 'postgres(ql)?://\S+', '[url-omitida]'
  $clean = ($clean -replace '\s+', ' ').Trim()
  if ($clean.Length -gt 600) { $clean = $clean.Substring(0, 600) + '...' }
  return $clean
}

function Format-WinArg {
  param([AllowEmptyString()][string]$Value)
  if ($null -eq $Value) { $Value = '' }
  if ($Value.Length -eq 0) { return '""' }
  if ($Value -notmatch '[\s"]') { return $Value }
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  $backslashes = 0
  foreach ($ch in $Value.ToCharArray()) {
    if ($ch -eq '\') {
      $backslashes++
    } elseif ($ch -eq '"') {
      if ($backslashes -gt 0) {
        [void]$sb.Append(('\' * ($backslashes * 2 + 1)))
        $backslashes = 0
      } else {
        [void]$sb.Append('\')
      }
      [void]$sb.Append('"')
    } else {
      if ($backslashes -gt 0) {
        [void]$sb.Append(('\' * $backslashes))
        $backslashes = 0
      }
      [void]$sb.Append($ch)
    }
  }
  if ($backslashes -gt 0) { [void]$sb.Append(('\' * ($backslashes * 2))) }
  [void]$sb.Append('"')
  return $sb.ToString()
}

function Assert-PsqlDbName {
  param([string]$DbName)
  if ([string]::IsNullOrWhiteSpace($DbName) -or $DbName -notmatch $script:SharedTestAllowedPsqlDbPattern) {
    throw "ABORT: nombre de base no permitido para psql: '$DbName'."
  }
}

function Assert-PgApplicationName {
  param([string]$ApplicationName)
  if ([string]::IsNullOrWhiteSpace($ApplicationName) -or $ApplicationName -notmatch '^[A-Za-z0-9_]{1,63}$') {
    throw "ABORT: application_name invalido: '$ApplicationName'."
  }
}

function Invoke-ProcessCapture {
  param(
    [Parameter(Mandatory = $true)][string]$FilePath,
    [string[]]$ArgumentList = @(),
    [AllowNull()][string]$StandardInput = $null,
    [int]$TimeoutSeconds = 120,
    [AllowNull()][string]$TerminateBackendDb = $null,
    [AllowNull()][string]$TerminateBackendApp = $null
  )
  if ($TimeoutSeconds -le 0) { throw 'ABORT: TimeoutSeconds debe ser positivo.' }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $FilePath
  $psi.Arguments = (@($ArgumentList | ForEach-Object { Format-WinArg ([string]$_) }) -join ' ')
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $psi.WorkingDirectory = $script:SharedTestRepoRoot
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $psi.StandardOutputEncoding = $utf8NoBom
  $psi.StandardErrorEncoding = $utf8NoBom

  $process = New-Object System.Diagnostics.Process
  $process.StartInfo = $psi
  if (-not $process.Start()) { throw "ABORT: no se pudo iniciar '$FilePath'." }
  $stdoutTask = $process.StandardOutput.ReadToEndAsync()
  $stderrTask = $process.StandardError.ReadToEndAsync()
  try {
    $writer = New-Object System.IO.StreamWriter($process.StandardInput.BaseStream, $utf8NoBom)
    if ($null -ne $StandardInput) { $writer.Write($StandardInput) }
    $writer.Flush()
    $writer.Dispose()
  } catch {
    try { if (-not $process.HasExited) { $process.Kill() } } catch { }
    $process.Dispose()
    throw "ABORT: no se pudo escribir stdin en '$FilePath'."
  }

  $exited = $process.WaitForExit($TimeoutSeconds * 1000)
  if (-not $exited) {
    $cleanupErrors = New-Object System.Collections.Generic.List[string]
    if (-not [string]::IsNullOrWhiteSpace($TerminateBackendDb) -or -not [string]::IsNullOrWhiteSpace($TerminateBackendApp)) {
      try {
        Stop-PgBackendByApplicationName -DbName $TerminateBackendDb -ApplicationName $TerminateBackendApp
        Assert-PgBackendsAbsent -DbName $TerminateBackendDb -ApplicationName $TerminateBackendApp
      } catch {
        $cleanupErrors.Add((Format-SanitizedText $_.Exception.Message))
      }
    }
    try {
      $null = & taskkill.exe /PID $process.Id /T /F 2>&1
    } catch { }
    Start-Sleep -Milliseconds 500
    try { $process.Refresh() } catch { }
    if (-not $process.HasExited) {
      try { $process.Kill() } catch { }
    }
    $null = $process.WaitForExit(10000)
    try { $process.Refresh() } catch { }
    if (-not $process.HasExited) {
      $cleanupErrors.Add('proceso sigue activo tras taskkill/Kill')
    }
    $stdout = ''
    $stderr = ''
    try { if ($stdoutTask.Wait(5000)) { $stdout = $stdoutTask.Result } } catch { }
    try { if ($stderrTask.Wait(5000)) { $stderr = $stderrTask.Result } } catch { }
    $detail = Format-SanitizedText $stderr
    $msg = "ABORT: timeout externo (${TimeoutSeconds}s) en '$FilePath'."
    if ($detail) { $msg += " stderr=$detail" }
    if ($cleanupErrors.Count -gt 0) { $msg += " cleanup=$($cleanupErrors -join '; ')" }
    $process.Dispose()
    throw $msg
  }

  $process.WaitForExit()
  if (-not $stdoutTask.Wait(15000)) { $process.Dispose(); throw "ABORT: no se pudo leer stdout de '$FilePath'." }
  if (-not $stderrTask.Wait(15000)) { $process.Dispose(); throw "ABORT: no se pudo leer stderr de '$FilePath'." }
  $result = [pscustomobject]@{
    ExitCode = $process.ExitCode
    StdOut = $stdoutTask.Result
    StdErr = $stderrTask.Result
  }
  $process.Dispose()
  return $result
}

function Invoke-PsqlRaw {
  param(
    [Parameter(Mandatory = $true)][string]$DbName,
    [Parameter(Mandatory = $true)][string]$Sql,
    [int]$TimeoutSeconds = $script:SharedTestControlTimeoutSeconds
  )
  Assert-PsqlDbName -DbName $DbName
  $dockerArgs = @('exec', '-i', $script:SharedTestContainer, 'psql', '-U', $script:SharedTestPgUser, '-d', $DbName, '-X', '-q', '-tA', '-v', 'ON_ERROR_STOP=1')
  $res = Invoke-ProcessCapture -FilePath 'docker' -ArgumentList $dockerArgs -StandardInput ($Sql + "`n") -TimeoutSeconds $TimeoutSeconds
  if ($res.ExitCode -ne 0) {
    throw "ABORT: psql fallo en $DbName (codigo $($res.ExitCode)): $(Format-SanitizedText $res.StdErr)"
  }
  return $res.StdOut
}

function Invoke-PsqlJsonLines {
  param(
    [Parameter(Mandatory = $true)][string]$DbName,
    [Parameter(Mandatory = $true)][string]$Sql
  )
  $fullSql = "SET TIME ZONE 'UTC';`nSET search_path = pg_catalog;`n" + $Sql
  $raw = Invoke-PsqlRaw -DbName $DbName -Sql $fullSql
  $normalized = $raw.Replace("`r`n", "`n").Replace("`r", "`n").TrimEnd("`n")
  if ([string]::IsNullOrEmpty($normalized)) { return @() }
  $result = New-Object System.Collections.Generic.List[string]
  foreach ($line in ($normalized -split "`n")) {
    $trimmed = $line.Trim()
    if ([string]::IsNullOrWhiteSpace($trimmed)) {
      throw "ABORT: psql devolvio una linea vacia inesperada para $DbName."
    }
    if (-not ($trimmed.StartsWith('{') -and $trimmed.EndsWith('}'))) {
      throw "ABORT: psql devolvio una linea que no es objeto JSON en $DbName."
    }
    $result.Add($trimmed)
  }
  return $result.ToArray()
}

function Stop-PgBackendByApplicationName {
  param(
    [Parameter(Mandatory = $true)][string]$DbName,
    [Parameter(Mandatory = $true)][string]$ApplicationName
  )
  Assert-PsqlDbName -DbName $DbName
  Assert-PgApplicationName -ApplicationName $ApplicationName
  $sql = "SELECT pg_terminate_backend(pid) FROM pg_catalog.pg_stat_activity WHERE datname = '$DbName' AND application_name = '$ApplicationName' AND pid <> pg_backend_pid();"
  $null = Invoke-PsqlRaw -DbName $DbName -Sql $sql -TimeoutSeconds 30
}

function Assert-PgBackendsAbsent {
  param(
    [Parameter(Mandatory = $true)][string]$DbName,
    [Parameter(Mandatory = $true)][string]$ApplicationName
  )
  Assert-PsqlDbName -DbName $DbName
  Assert-PgApplicationName -ApplicationName $ApplicationName
  $sql = "SELECT count(*)::text FROM pg_catalog.pg_stat_activity WHERE datname = '$DbName' AND application_name = '$ApplicationName' AND pid <> pg_backend_pid();"
  $count = (Invoke-PsqlRaw -DbName $DbName -Sql $sql -TimeoutSeconds 30).Trim()
  if ($count -ne '0') {
    throw "ABORT: quedan backends con application_name='$ApplicationName' en $DbName (cantidad=$count)."
  }
}

function Assert-NoOtherDbConnections {
  param([Parameter(Mandatory = $true)][string]$DbName)
  Assert-PsqlDbName -DbName $DbName
  $sql = 'SELECT count(*)::text FROM pg_catalog.pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid();'
  $count = (Invoke-PsqlRaw -DbName $DbName -Sql $sql -TimeoutSeconds 30).Trim()
  if ($count -ne '0') {
    throw "ABORT: hay conexiones ajenas activas en $DbName (cantidad=$count)."
  }
}

function Invoke-NodeTestIdentity {
  Assert-ContainerRunningHealthy
  $nodeScript = @'
import pg from 'pg';
const fail = (message) => { console.error('FAIL: ' + message); process.exitCode = 1; };
const url = process.env.DATABASE_URL;
if (!url) {
  fail('DATABASE_URL ausente en la sesion');
} else {
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
    const { rows } = await client.query("SELECT current_database() AS db, inet_server_port() AS port, current_setting('server_version') AS version");
    const row = rows[0] || {};
    const db = String(row.db || '');
    const port = Number(row.port);
    const version = String(row.version || '').trim().split(/\s+/)[0];
    if (db !== 'ecommerce_saas_test' || port !== 5432 || version !== '16.15') {
      fail('destino inesperado db=' + db + ' port=' + port + ' version=' + version);
    } else {
      console.log('OK db=' + db + ' port=' + port + ' version=' + version);
    }
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'sin-codigo';
    fail('conexion o consulta fallida (' + code + ')');
  } finally {
    try {
      await client.end();
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'sin-codigo';
      fail('cierre de conexion fallido (' + code + ')');
    }
  }
}
const exitCode = process.exitCode || 0;
process.exit(exitCode);
'@
  $res = Invoke-ProcessCapture -FilePath 'node' -ArgumentList @('--input-type=module', '-') -StandardInput $nodeScript -TimeoutSeconds 60
  if ($res.ExitCode -ne 0) {
    throw "ABORT: validacion real de conexion TEST fallo: $(Format-SanitizedText $res.StdErr)"
  }
  $expected = 'OK db=ecommerce_saas_test port=5432 version=16.15'
  if ($res.StdOut.Trim() -ne $expected) {
    throw "ABORT: salida inesperada de validacion Node: $(Format-SanitizedText $res.StdOut)"
  }
}

function Assert-ContainerRunningHealthy {
  $res = Invoke-ProcessCapture -FilePath 'docker' -ArgumentList @('inspect', '--format', '{{.State.Running}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}', $script:SharedTestContainer) -TimeoutSeconds 30
  if ($res.ExitCode -ne 0) {
    throw "ABORT: no se pudo inspeccionar $($script:SharedTestContainer): $(Format-SanitizedText $res.StdErr)"
  }
  $state = $res.StdOut.Trim()
  if ($state -ne 'true|healthy') {
    throw "ABORT: $($script:SharedTestContainer) no esta running/healthy ($state)."
  }
}

function Initialize-TestSessionGuard {
  $envFile = Join-Path $script:SharedTestRepoRoot '.env'
  if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) {
    throw 'FAIL-CLOSED: no existe .env en la raiz del repositorio.'
  }
  $envLines = @(Get-Content -LiteralPath $envFile -Encoding UTF8)
  $testAssignments = @($envLines | Where-Object { $_ -match '^\s*TEST_DATABASE_URL\s*=' })
  if ($testAssignments.Count -ne 1) {
    throw "FAIL-CLOSED: se esperaba exactamente una TEST_DATABASE_URL activa; encontradas: $($testAssignments.Count)."
  }
  $shadowAssignments = @($envLines | Where-Object { $_ -match '^\s*SHADOW_DATABASE_URL\s*=' })
  if ($shadowAssignments.Count -gt 0) { throw 'FAIL-CLOSED: SHADOW_DATABASE_URL presente en .env.' }
  if (-not [string]::IsNullOrWhiteSpace($env:SHADOW_DATABASE_URL)) {
    throw 'FAIL-CLOSED: SHADOW_DATABASE_URL presente en la sesion.'
  }
  $rawLine = $testAssignments[0]
  $rawValue = (($rawLine -split '=', 2)[1]).Trim()
  if ([string]::IsNullOrWhiteSpace($rawValue)) { throw 'FAIL-CLOSED: TEST_DATABASE_URL vacia.' }
  if ($rawValue.StartsWith('"') -or $rawValue.StartsWith("'")) {
    $quote = [string]$rawValue[0]
    if ($rawValue.Length -lt 2 -or [string]$rawValue[$rawValue.Length - 1] -ne $quote) {
      throw 'FAIL-CLOSED: comillas inconsistentes en TEST_DATABASE_URL.'
    }
    $value = $rawValue.Substring(1, $rawValue.Length - 2)
    if ($value.Contains($quote) -or $value.Contains('\')) {
      throw 'FAIL-CLOSED: comillas o escapes ambiguos en TEST_DATABASE_URL.'
    }
  } else {
    if ($rawValue -match '\s') { throw 'FAIL-CLOSED: espacios o comentario inline en TEST_DATABASE_URL.' }
    $value = $rawValue
  }
  if ([string]::IsNullOrWhiteSpace($value) -or $value -match '\s' -or $value.Contains('#') -or $value.Contains('"') -or $value.Contains("'")) {
    throw 'FAIL-CLOSED: valor de TEST_DATABASE_URL ambiguo.'
  }
  $uri = $null
  try { $uri = [System.Uri]::new($value) } catch { throw 'FAIL-CLOSED: TEST_DATABASE_URL invalida.' }
  if (-not $uri.IsAbsoluteUri) { throw 'FAIL-CLOSED: TEST_DATABASE_URL no absoluta.' }
  if ($uri.Scheme -notin @('postgres', 'postgresql')) { throw 'FAIL-CLOSED: protocolo no permitido.' }
  if ($uri.Host -notin @('localhost', '127.0.0.1')) { throw 'FAIL-CLOSED: host no permitido.' }
  if ($uri.Port -ne 5432) { throw "FAIL-CLOSED: puerto no autorizado ($($uri.Port)); se exige 5432." }
  if (-not [string]::IsNullOrEmpty($uri.Fragment)) { throw 'FAIL-CLOSED: fragmento no permitido.' }
  $rawPath = $uri.AbsolutePath
  if (-not $rawPath.StartsWith('/') -or $rawPath.Length -lt 2) { throw 'FAIL-CLOSED: URL sin nombre de base.' }
  $pathWithoutLeading = $rawPath.Substring(1)
  if ($pathWithoutLeading.Contains('/')) { throw 'FAIL-CLOSED: ruta de base con segmentos adicionales.' }
  $dbName = [System.Uri]::UnescapeDataString($pathWithoutLeading)
  if ($dbName -ne 'ecommerce_saas_test') { throw "FAIL-CLOSED: base no autorizada ($dbName)." }
  $query = $uri.Query
  if (-not [string]::IsNullOrEmpty($query) -and $query -ne '?schema=public') {
    throw 'FAIL-CLOSED: query no permitida en TEST_DATABASE_URL (solo vacia o schema=public).'
  }
  if ($env:TEST_DATABASE_URL -and $env:TEST_DATABASE_URL.Trim() -ne $value) {
    throw 'FAIL-CLOSED: TEST_DATABASE_URL heredada difiere de .env.'
  }
  $env:TEST_DATABASE_URL = $value
  $env:DATABASE_URL = $value
  if ($env:DATABASE_URL -ne $value -or $env:TEST_DATABASE_URL -ne $value) {
    throw 'FAIL-CLOSED: no se pudieron fijar las variables de sesion.'
  }
  Write-Output 'OK guard: TEST_DATABASE_URL validada y fijada en sesion para ecommerce_saas_test:5432'
}

function Assert-DbIdentity {
  param(
    [Parameter(Mandatory = $true)][string]$DbName,
    [string]$ExpectedDbName = ''
  )
  Assert-PsqlDbName -DbName $DbName
  if ([string]::IsNullOrWhiteSpace($ExpectedDbName)) { $ExpectedDbName = $DbName }
  $db = (Invoke-PsqlRaw -DbName $DbName -Sql 'SELECT current_database();' -TimeoutSeconds 30).Trim()
  if ($db -ne $ExpectedDbName) {
    throw "ABORT: current_database()='$db'; se esperaba '$ExpectedDbName'."
  }
  $ver = (Invoke-PsqlRaw -DbName $DbName -Sql "SELECT current_setting('server_version');" -TimeoutSeconds 30).Trim()
  $verShort = ($ver -split '\s+')[0]
  if ($verShort -ne $script:SharedTestPgVersion) {
    throw "ABORT: version PostgreSQL '$verShort'; se esperaba $($script:SharedTestPgVersion)."
  }
}

function Assert-PsqlXpathProbe {
  param([Parameter(Mandatory = $true)][string]$DbName)
  $sql = "SELECT (xpath('/row/row_count/text()', query_to_xml('SELECT 1::text AS row_count', false, true, '')))[1]::text;"
  $value = (Invoke-PsqlRaw -DbName $DbName -Sql $sql -TimeoutSeconds 30).Trim()
  if ($value -ne '1') { throw "ABORT: sonda xpath devolvio '$value' (se esperaba 1)." }
  $xml = Invoke-PsqlRaw -DbName $DbName -Sql "SELECT query_to_xml('SELECT 1::text AS row_count', false, true, '')::text;" -TimeoutSeconds 30
  if ($xml -notmatch '<row' -or $xml -notmatch '<row_count>1</row_count>') {
    throw 'ABORT: sonda query_to_xml no contiene la estructura esperada.'
  }
}

function Get-ContainerPathState {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [ValidateSet('-e', '-d')][string]$TestFlag = '-e'
  )
  if ([string]::IsNullOrWhiteSpace($Path) -or -not $Path.StartsWith('/')) {
    throw "ABORT: ruta de contenedor invalida: '$Path'."
  }
  $sh = 'if [ ' + $TestFlag + ' "$1" ]; then printf STOREVT_PRESENT; else printf STOREVT_ABSENT; exit 1; fi'
  $res = Invoke-ProcessCapture -FilePath 'docker' -ArgumentList @('exec', $script:SharedTestContainer, 'sh', '-c', $sh, 'sh', $Path) -TimeoutSeconds 30
  if ($res.ExitCode -eq 0 -and $res.StdOut -eq 'STOREVT_PRESENT') { return 'present' }
  if ($res.ExitCode -eq 1 -and $res.StdOut -eq 'STOREVT_ABSENT') { return 'absent' }
  throw "ABORT: estado indeterminado para $Path (exit=$($res.ExitCode), err=$(Format-SanitizedText $res.StdErr))."
}

function Assert-ContainerPathAbsent {
  param([Parameter(Mandatory = $true)][string]$Path, [ValidateSet('-e', '-d')][string]$TestFlag = '-e')
  $state = Get-ContainerPathState -Path $Path -TestFlag $TestFlag
  if ($state -ne 'absent') { throw "ABORT: ruta ya existe en contenedor: $Path." }
}

function Assert-ContainerPathPresent {
  param([Parameter(Mandatory = $true)][string]$Path, [ValidateSet('-e', '-d')][string]$TestFlag = '-e')
  $state = Get-ContainerPathState -Path $Path -TestFlag $TestFlag
  if ($state -ne 'present') { throw "ABORT: ruta ausente en contenedor: $Path." }
}

function Get-ContainerFileMetrics {
  param([Parameter(Mandatory = $true)][string]$Path)
  Assert-ContainerPathPresent -Path $Path
  $wc = Invoke-ProcessCapture -FilePath 'docker' -ArgumentList @('exec', $script:SharedTestContainer, 'wc', '-c', $Path) -TimeoutSeconds 30
  if ($wc.ExitCode -ne 0) { throw "ABORT: wc -c fallo para $Path." }
  $tokens = @($wc.StdOut.Trim() -split '\s+')
  if ($tokens.Count -lt 1 -or $tokens[0] -notmatch '^\d+$') { throw "ABORT: tamano invalido para $Path." }
  $bytes = [int64]$tokens[0]
  if ($bytes -le 0) { throw "ABORT: archivo vacio en contenedor: $Path." }
  $sha = Invoke-ProcessCapture -FilePath 'docker' -ArgumentList @('exec', $script:SharedTestContainer, 'sha256sum', $Path) -TimeoutSeconds 60
  if ($sha.ExitCode -ne 0) { throw "ABORT: sha256sum fallo para $Path." }
  $hashToken = @($sha.StdOut.Trim() -split '\s+')[0]
  if ($hashToken -notmatch '^[0-9a-fA-F]{64}$') { throw "ABORT: sha256 invalido para $Path." }
  return [pscustomobject]@{ Bytes = $bytes; Sha256 = $hashToken.ToUpperInvariant() }
}

function Get-HostFileMetrics {
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "ABORT: archivo de host inexistente: $Path." }
  $item = Get-Item -LiteralPath $Path
  if ($item.Length -le 0) { throw "ABORT: archivo de host vacio: $Path." }
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToUpperInvariant()
  if ($hash -notmatch '^[0-9A-F]{64}$') { throw 'ABORT: SHA-256 invalido.' }
  return [pscustomobject]@{ Bytes = [int64]$item.Length; Sha256 = $hash }
}

function Get-FileSha256Hex {
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "ABORT: archivo inexistente: $Path." }
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToUpperInvariant()
  if ($hash -notmatch '^[0-9A-F]{64}$') { throw 'ABORT: SHA-256 invalido.' }
  return $hash
}

function Get-ContainerFreeKb {
  param([Parameter(Mandatory = $true)][string]$Path)
  if ([string]::IsNullOrWhiteSpace($Path) -or -not $Path.StartsWith('/')) { throw "ABORT: ruta invalida para df: '$Path'." }
  $res = Invoke-ProcessCapture -FilePath 'docker' -ArgumentList @('exec', $script:SharedTestContainer, 'sh', '-c', 'df -Pk "$1"', 'sh', $Path) -TimeoutSeconds 30
  if ($res.ExitCode -ne 0) { throw "ABORT: df fallo para ${Path}: $(Format-SanitizedText $res.StdErr)" }
  $lines = @($res.StdOut.Replace("`r`n", "`n").Trim() -split "`n" | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
  if ($lines.Count -lt 2) { throw "ABORT: salida df inesperada para $Path." }
  $match = [regex]::Match($lines[$lines.Count - 1], '^\S+\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+%\s+(.+)$')
  if (-not $match.Success) { throw "ABORT: no se pudo interpretar df para $Path." }
  $availableKb = [int64]$match.Groups[3].Value
  return [pscustomobject]@{ AvailableBytes = ($availableKb * 1024); Filesystem = $match.Groups[4].Value.Trim() }
}

function Get-HostDriveFreeBytes {
  param([Parameter(Mandatory = $true)][string]$Path)
  $full = [System.IO.Path]::GetFullPath($Path)
  $qualifier = Split-Path -Qualifier $full
  if ([string]::IsNullOrWhiteSpace($qualifier)) { throw "ABORT: no se pudo determinar unidad de $Path." }
  $driveName = $qualifier.TrimEnd(':')
  $drive = Get-PSDrive -Name $driveName -ErrorAction Stop
  return [int64]$drive.Free
}

function Assert-HostDirWritable {
  param([Parameter(Mandatory = $true)][string]$Dir)
  if (-not (Test-Path -LiteralPath $Dir -PathType Container)) { throw "ABORT: directorio inexistente: $Dir." }
  $probe = Join-Path $Dir ('.write-probe-' + [Guid]::NewGuid().ToString('N') + '.tmp')
  $stream = $null
  try {
    $stream = [System.IO.File]::Open($probe, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
    $stream.WriteByte(42)
    $stream.Flush()
  } finally {
    if ($null -ne $stream) { $stream.Dispose() }
    if (Test-Path -LiteralPath $probe) {
      Remove-Item -LiteralPath $probe -Force -ErrorAction Stop
    }
  }
  if (Test-Path -LiteralPath $probe) { throw "ABORT: no se pudo retirar la sonda temporal $probe." }
}

function Get-DataDirectory {
  param([Parameter(Mandatory = $true)][string]$DbName)
  Assert-PsqlDbName -DbName $DbName
  $dir = (Invoke-PsqlRaw -DbName $DbName -Sql 'SHOW data_directory;' -TimeoutSeconds 30).Trim()
  if (-not $dir.StartsWith('/')) { throw "ABORT: data_directory invalido: '$dir'." }
  return $dir
}

function Get-DatabaseSizeBytes {
  param([Parameter(Mandatory = $true)][string]$DbName)
  Assert-PsqlDbName -DbName $DbName
  $raw = (Invoke-PsqlRaw -DbName $DbName -Sql 'SELECT pg_database_size(current_database())::text;' -TimeoutSeconds 30).Trim()
  $size = [int64]0
  if (-not [int64]::TryParse($raw, [ref]$size) -or $size -le 0) {
    throw "ABORT: tamano de base invalido para $DbName ('$raw')."
  }
  return $size
}

function Assert-SpaceAvailable {
  param([int64]$AvailableBytes, [int64]$RequiredBytes, [string]$Label)
  if ($RequiredBytes -lt 0) { throw "ABORT: requerimiento negativo para $Label." }
  if ($AvailableBytes -lt $RequiredBytes) {
    $availMb = [math]::Floor($AvailableBytes / $script:SharedTestMiB)
    $reqMb = [math]::Ceiling($RequiredBytes / $script:SharedTestMiB)
    throw "ABORT: espacio insuficiente en $Label (disponible=${availMb}MiB, requerido=${reqMb}MiB)."
  }
}

function Get-TablespacePlan {
  param(
    [Parameter(Mandatory = $true)]$Snapshot,
    [Parameter(Mandatory = $true)][string]$DbName
  )
  Assert-PsqlDbName -DbName $DbName
  $pgData = Get-DataDirectory -DbName $DbName
  Assert-ContainerPathPresent -Path $pgData -TestFlag '-d'
  $records = @($Snapshot.sections.Tablespaces.records)
  if ($records.Count -eq 0) { throw 'ABORT: snapshot sin Tablespaces.' }
  $plan = New-Object System.Collections.Generic.List[object]
  foreach ($recText in $records) {
    $rec = $recText | ConvertFrom-Json
    $name = [string]$rec.name
    $location = [string]$rec.location
    if ([string]::IsNullOrWhiteSpace($name)) { throw 'ABORT: tablespace sin nombre en snapshot.' }
    if (-not [string]::IsNullOrEmpty($location)) {
      if (-not $location.StartsWith('/')) { throw "ABORT: ubicacion invalida de tablespace $name." }
      Assert-ContainerPathPresent -Path $location -TestFlag '-d'
      $fsPath = $location
    } else {
      if ($name -ne 'pg_default' -and $name -ne 'pg_global') {
        throw "ABORT: tablespace $name sin ubicacion externa identificable."
      }
      $fsPath = $pgData
    }
    $free = Get-ContainerFreeKb -Path $fsPath
    $plan.Add([pscustomobject]@{
      Name = $name
      Path = $fsPath
      Filesystem = $free.Filesystem
      AvailableBytes = [int64]$free.AvailableBytes
    })
  }
  return $plan.ToArray()
}

function Assert-TablespaceSpace {
  param(
    [Parameter(Mandatory = $true)]$Plan,
    [int64]$RequiredPerTablespaceBytes
  )
  $entries = @($Plan)
  if ($entries.Count -eq 0) { throw 'ABORT: plan de tablespaces vacio.' }
  $groups = @{}
  foreach ($e in $entries) {
    $key = [string]$e.Filesystem
    if (-not $groups.ContainsKey($key)) { $groups[$key] = New-Object System.Collections.Generic.List[object] }
    $groups[$key].Add($e)
  }
  foreach ($key in $groups.Keys) {
    $list = $groups[$key]
    $minAvail = [int64]::MaxValue
    foreach ($e in $list) { if ($e.AvailableBytes -lt $minAvail) { $minAvail = [int64]$e.AvailableBytes } }
    $required = [int64]($RequiredPerTablespaceBytes * $list.Count)
    Assert-SpaceAvailable -AvailableBytes $minAvail -RequiredBytes $required -Label "filesystem de tablespaces '$key'"
  }
}

$script:SectionSpecs = [ordered]@{
  DatabaseProperties = @{ Keys = @('encoding','collate','ctype','locale_provider','icu_locale','collation_version','default_tablespace'); AllowEmpty = $false; ExactCount = 1 }
  UserSchemas = @{ Keys = @('schema'); AllowEmpty = $false; ExactCount = 1 }
  Tables = @{ Keys = @('schema','table','kind','persistence','options','rls_enabled','rls_forced','replica_identity'); AllowEmpty = $false; ExactCount = $null }
  Columns = @{ Keys = @('schema','relation','relation_kind','attnum','column','data_type','not_null','default_expr','identity','generated','collation','storage','compression','statistics_target'); AllowEmpty = $false; ExactCount = $null }
  Enums = @{ Keys = @('schema','type','sort_order','label'); AllowEmpty = $true; ExactCount = $null }
  Domains = @{ Keys = @('schema','domain','base_type','not_null','default_expr','collation','constraints'); AllowEmpty = $true; ExactCount = $null }
  CompositeTypes = @{ Keys = @('schema','type'); AllowEmpty = $true; ExactCount = $null }
  Indexes = @{ Keys = @('schema','table','index','valid','ready','live','unique','primary','exclusion','definition'); AllowEmpty = $false; ExactCount = $null }
  Constraints = @{ Keys = @('schema','object_kind','object_name','name','type','validated','deferrable','deferred','definition'); AllowEmpty = $false; ExactCount = $null }
  ForeignKeys = @{ Keys = @('schema','table','name','ref_schema','ref_table','validated','update_action','delete_action','match_type','definition'); AllowEmpty = $true; ExactCount = $null }
  SequenceDefinitions = @{ Keys = @('schema','sequence','data_type','start','increment','max','min','cache','cycle','persistence'); AllowEmpty = $true; ExactCount = $null }
  SequenceValues = @{ Keys = @('schema','sequence','last_value','is_called'); AllowEmpty = $true; ExactCount = $null }
  SequenceOwnership = @{ Keys = @('schema','sequence','table_schema','table_name','column_name'); AllowEmpty = $true; ExactCount = $null }
  RowCounts = @{ Keys = @('schema','table','row_count'); AllowEmpty = $false; ExactCount = $null }
  Migrations = @{ Keys = @('id','migration_name','checksum','started_at','finished_at','rolled_back_at','applied_steps_count','logs'); AllowEmpty = $false; ExactCount = $null }
  Views = @{ Keys = @('schema','view','options','definition'); AllowEmpty = $true; ExactCount = $null }
  Functions = @{ Keys = @('schema','name','identity_args','result','kind','language','volatility','strict','security_definer','leakproof','parallel','cost','rows','config','body','binary'); AllowEmpty = $true; ExactCount = $null }
  Aggregates = @{ Keys = @('schema','name','identity_args','kind','num_direct_args','transition_function','final_function','combine_function','serialize_function','deserialize_function','moving_transition_function','moving_inverse_function','moving_final_function','transition_type','transition_space','init_value','moving_transition_type','moving_transition_space','moving_init_value','sort_operator','final_extra','moving_final_extra','final_modify','moving_final_modify'); AllowEmpty = $true; ExactCount = $null }
  Triggers = @{ Keys = @('schema','table','name','enabled','definition'); AllowEmpty = $true; ExactCount = $null }
  Policies = @{ Keys = @('schema','table','name','command','permissive','roles','using_expr','check_expr'); AllowEmpty = $true; ExactCount = $null }
  Rules = @{ Keys = @('schema','table','name','enabled','definition'); AllowEmpty = $true; ExactCount = $null }
  Inheritance = @{ Keys = @('schema','child','parent_schema','parent','sequence','partition_bound'); AllowEmpty = $true; ExactCount = $null }
  PartitionKeys = @{ Keys = @('schema','table','strategy','definition'); AllowEmpty = $true; ExactCount = $null }
  Extensions = @{ Keys = @('name','schema','version'); AllowEmpty = $true; ExactCount = $null }
  Tablespaces = @{ Keys = @('name','location','is_database_default','is_global'); AllowEmpty = $false; ExactCount = $null }
  UnsupportedInventory = @{ Keys = @('kind','object_name'); AllowEmpty = $true; ExactCount = $null }
}

$script:SnapshotSql = [ordered]@{}

$script:SnapshotSql['DatabaseProperties'] = @'
SELECT json_build_object(
  'encoding', pg_encoding_to_char(d.encoding),
  'collate', d.datcollate,
  'ctype', d.datctype,
  'locale_provider', d.datlocprovider::text,
  'icu_locale', COALESCE(d.daticulocale, ''),
  'collation_version', COALESCE(d.datcollversion, ''),
  'default_tablespace', (SELECT t.spcname FROM pg_catalog.pg_tablespace t WHERE t.oid = d.dattablespace)
)::text
FROM pg_catalog.pg_database d
WHERE d.datname = current_database();
'@

$script:SnapshotSql['UserSchemas'] = @'
SELECT json_build_object('schema', n.nspname)::text
FROM pg_catalog.pg_namespace n
WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
  AND n.nspname NOT LIKE 'pg_temp%'
ORDER BY n.nspname;
'@

$script:SnapshotSql['Tables'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'table', c.relname,
  'kind', c.relkind::text,
  'persistence', c.relpersistence::text,
  'options', COALESCE(array_to_string(c.reloptions, E'\n'), ''),
  'rls_enabled', c.relrowsecurity,
  'rls_forced', c.relforcerowsecurity,
  'replica_identity', c.relreplident::text
)::text
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
ORDER BY c.relname;
'@

$script:SnapshotSql['Columns'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'relation', c.relname,
  'relation_kind', c.relkind::text,
  'attnum', a.attnum,
  'column', a.attname,
  'data_type', pg_catalog.format_type(a.atttypid, a.atttypmod),
  'not_null', a.attnotnull,
  'default_expr', COALESCE(pg_catalog.pg_get_expr(ad.adbin, ad.adrelid), ''),
  'identity', a.attidentity::text,
  'generated', a.attgenerated::text,
  'collation', COALESCE(coll.collname, ''),
  'storage', a.attstorage::text,
  'compression', CASE a.attcompression::text
    WHEN '' THEN 'default'
    WHEN 'p' THEN 'pglz'
    WHEN 'l' THEN 'lz4'
    ELSE a.attcompression::text
  END,
  'statistics_target', a.attstattarget
)::text
FROM pg_catalog.pg_attribute a
JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
LEFT JOIN pg_catalog.pg_collation coll ON coll.oid = a.attcollation
WHERE n.nspname = 'public'
  AND c.relkind IN ('r','p','v','c')
  AND a.attnum > 0
  AND NOT a.attisdropped
ORDER BY c.relname, a.attnum;
'@

$script:SnapshotSql['Enums'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'type', t.typname,
  'sort_order', e.enumsortorder,
  'label', e.enumlabel
)::text
FROM pg_catalog.pg_type t
JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
JOIN pg_catalog.pg_enum e ON e.enumtypid = t.oid
WHERE n.nspname = 'public' AND t.typtype = 'e'
ORDER BY t.typname, e.enumsortorder;
'@

$script:SnapshotSql['Domains'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'domain', t.typname,
  'base_type', pg_catalog.format_type(t.typbasetype, t.typtypmod),
  'not_null', t.typnotnull,
  'default_expr', COALESCE(t.typdefault, ''),
  'collation', COALESCE(coll.collname, ''),
  'constraints', COALESCE((
    SELECT json_agg(pg_catalog.pg_get_constraintdef(con.oid) ORDER BY con.conname)
    FROM pg_catalog.pg_constraint con
    WHERE con.contypid = t.oid
  ), '[]'::json)
)::text
FROM pg_catalog.pg_type t
JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
LEFT JOIN pg_catalog.pg_collation coll ON coll.oid = t.typcollation
WHERE n.nspname = 'public' AND t.typtype = 'd'
ORDER BY t.typname;
'@

$script:SnapshotSql['CompositeTypes'] = @'
SELECT json_build_object('schema', n.nspname, 'type', t.typname)::text
FROM pg_catalog.pg_type t
JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
JOIN pg_catalog.pg_class c ON c.oid = t.typrelid
WHERE n.nspname = 'public' AND t.typtype = 'c' AND c.relkind = 'c'
ORDER BY t.typname;
'@

$script:SnapshotSql['Indexes'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'table', tc.relname,
  'index', ic.relname,
  'valid', i.indisvalid,
  'ready', i.indisready,
  'live', i.indislive,
  'unique', i.indisunique,
  'primary', i.indisprimary,
  'exclusion', i.indisexclusion,
  'definition', pg_catalog.pg_get_indexdef(i.indexrelid)
)::text
FROM pg_catalog.pg_index i
JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
JOIN pg_catalog.pg_class tc ON tc.oid = i.indrelid
JOIN pg_catalog.pg_namespace n ON n.oid = ic.relnamespace
WHERE n.nspname = 'public' AND tc.relkind IN ('r','p')
ORDER BY tc.relname, ic.relname;
'@

$script:SnapshotSql['Constraints'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'object_kind', c.relkind::text,
  'object_name', c.relname,
  'name', con.conname,
  'type', con.contype::text,
  'validated', con.convalidated,
  'deferrable', con.condeferrable,
  'deferred', con.condeferred,
  'definition', pg_catalog.pg_get_constraintdef(con.oid)
)::text
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND con.conrelid <> 0
ORDER BY c.relname, con.conname;
'@

$script:SnapshotSql['ForeignKeys'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'table', c.relname,
  'name', con.conname,
  'ref_schema', rn.nspname,
  'ref_table', rc.relname,
  'validated', con.convalidated,
  'update_action', con.confupdtype::text,
  'delete_action', con.confdeltype::text,
  'match_type', con.confmatchtype::text,
  'definition', pg_catalog.pg_get_constraintdef(con.oid)
)::text
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_class rc ON rc.oid = con.confrelid
JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace
WHERE con.contype = 'f' AND n.nspname = 'public'
ORDER BY c.relname, con.conname;
'@

$script:SnapshotSql['SequenceDefinitions'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'sequence', c.relname,
  'data_type', pg_catalog.format_type(s.seqtypid, NULL),
  'start', s.seqstart,
  'increment', s.seqincrement,
  'max', s.seqmax,
  'min', s.seqmin,
  'cache', s.seqcache,
  'cycle', s.seqcycle,
  'persistence', c.relpersistence::text
)::text
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_sequence s ON s.seqrelid = c.oid
WHERE n.nspname = 'public' AND c.relkind = 'S'
ORDER BY c.relname;
'@

$script:SnapshotSql['SequenceValues'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'sequence', c.relname,
  'last_value', COALESCE((xpath('/row/last_value/text()', q.xml_doc))[1]::text, ''),
  'is_called', COALESCE((xpath('/row/is_called/text()', q.xml_doc))[1]::text, '')
)::text
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL (
  SELECT query_to_xml(
    format('SELECT last_value::text AS last_value, is_called::text AS is_called FROM %I.%I', n.nspname, c.relname),
    false, true, ''
  ) AS xml_doc
) q
WHERE n.nspname = 'public' AND c.relkind = 'S'
ORDER BY c.relname;
'@

$script:SnapshotSql['SequenceOwnership'] = @'
SELECT json_build_object(
  'schema', sn.nspname,
  'sequence', sc.relname,
  'table_schema', tn.nspname,
  'table_name', tc.relname,
  'column_name', a.attname
)::text
FROM pg_catalog.pg_class sc
JOIN pg_catalog.pg_namespace sn ON sn.oid = sc.relnamespace
JOIN pg_catalog.pg_depend d ON d.classid = 'pg_catalog.pg_class'::regclass
  AND d.objid = sc.oid
  AND d.refclassid = 'pg_catalog.pg_class'::regclass
  AND d.deptype IN ('a','i')
JOIN pg_catalog.pg_class tc ON tc.oid = d.refobjid
JOIN pg_catalog.pg_namespace tn ON tn.oid = tc.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = tc.oid AND a.attnum = d.refobjsubid
WHERE sc.relkind = 'S' AND sn.nspname = 'public' AND d.refobjsubid > 0
ORDER BY sc.relname, tc.relname, a.attnum;
'@

$script:SnapshotSql['RowCounts'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'table', c.relname,
  'row_count', (xpath('/row/row_count/text()', q.xml_doc))[1]::text
)::text
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL (
  SELECT query_to_xml(
    format('SELECT count(*)::text AS row_count FROM %I.%I', n.nspname, c.relname),
    false, true, ''
  ) AS xml_doc
) q
WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
ORDER BY c.relname;
'@

$script:SnapshotSql['Migrations'] = @'
SELECT json_build_object(
  'id', m.id,
  'migration_name', m.migration_name,
  'checksum', m.checksum,
  'started_at', COALESCE(m.started_at::text, ''),
  'finished_at', COALESCE(m.finished_at::text, ''),
  'rolled_back_at', COALESCE(m.rolled_back_at::text, ''),
  'applied_steps_count', m.applied_steps_count::text,
  'logs', COALESCE(m.logs, '')
)::text
FROM public._prisma_migrations m
ORDER BY m.migration_name;
'@

$script:SnapshotSql['Views'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'view', c.relname,
  'options', COALESCE(array_to_string(c.reloptions, ','), ''),
  'definition', pg_catalog.pg_get_viewdef(c.oid)
)::text
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'v'
ORDER BY c.relname;
'@

$script:SnapshotSql['Functions'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'name', p.proname,
  'identity_args', pg_catalog.pg_get_function_identity_arguments(p.oid),
  'result', COALESCE(pg_catalog.pg_get_function_result(p.oid), ''),
  'kind', p.prokind::text,
  'language', l.lanname,
  'volatility', p.provolatile::text,
  'strict', p.proisstrict,
  'security_definer', p.prosecdef,
  'leakproof', p.proleakproof,
  'parallel', p.proparallel::text,
  'cost', p.procost,
  'rows', p.prorows,
  'config', COALESCE(array_to_string(p.proconfig, E'\n'), ''),
  'body', p.prosrc,
  'binary', COALESCE(p.probin, '')
)::text
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
JOIN pg_catalog.pg_language l ON l.oid = p.prolang
WHERE n.nspname = 'public' AND p.prokind IN ('f','p','w')
ORDER BY p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid);
'@

$script:SnapshotSql['Aggregates'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'name', p.proname,
  'identity_args', pg_catalog.pg_get_function_identity_arguments(p.oid),
  'kind', a.aggkind::text,
  'num_direct_args', a.aggnumdirectargs,
  'transition_function', a.aggtransfn::regproc::text,
  'final_function', a.aggfinalfn::regproc::text,
  'combine_function', a.aggcombinefn::regproc::text,
  'serialize_function', a.aggserialfn::regproc::text,
  'deserialize_function', a.aggdeserialfn::regproc::text,
  'moving_transition_function', a.aggmtransfn::regproc::text,
  'moving_inverse_function', a.aggminvtransfn::regproc::text,
  'moving_final_function', a.aggmfinalfn::regproc::text,
  'transition_type', pg_catalog.format_type(a.aggtranstype, NULL),
  'transition_space', a.aggtransspace,
  'init_value', COALESCE(a.agginitval, ''),
  'moving_transition_type', CASE WHEN a.aggmtranstype = 0 THEN '' ELSE pg_catalog.format_type(a.aggmtranstype, NULL) END,
  'moving_transition_space', a.aggmtransspace,
  'moving_init_value', COALESCE(a.aggminitval, ''),
  'sort_operator', a.aggsortop::regoperator::text,
  'final_extra', a.aggfinalextra,
  'moving_final_extra', a.aggmfinalextra,
  'final_modify', a.aggfinalmodify::text,
  'moving_final_modify', a.aggmfinalmodify::text
)::text
FROM pg_catalog.pg_aggregate a
JOIN pg_catalog.pg_proc p ON p.oid = a.aggfnoid
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
ORDER BY p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid);
'@

$script:SnapshotSql['Triggers'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'table', c.relname,
  'name', t.tgname,
  'enabled', t.tgenabled::text,
  'definition', pg_catalog.pg_get_triggerdef(t.oid)
)::text
FROM pg_catalog.pg_trigger t
JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v') AND NOT t.tgisinternal
ORDER BY c.relname, t.tgname;
'@

$script:SnapshotSql['Policies'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'table', c.relname,
  'name', pol.polname,
  'command', pol.polcmd::text,
  'permissive', pol.polpermissive,
  'roles', COALESCE((
    SELECT string_agg(CASE WHEN u.oid = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(u.oid) END, ',' ORDER BY u.ord)
    FROM unnest(pol.polroles) WITH ORDINALITY AS u(oid, ord)
  ), ''),
  'using_expr', COALESCE(pg_catalog.pg_get_expr(pol.polqual, pol.polrelid), ''),
  'check_expr', COALESCE(pg_catalog.pg_get_expr(pol.polwithcheck, pol.polrelid), '')
)::text
FROM pg_catalog.pg_policy pol
JOIN pg_catalog.pg_class c ON c.oid = pol.polrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
ORDER BY c.relname, pol.polname;
'@

$script:SnapshotSql['Rules'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'table', c.relname,
  'name', r.rulename,
  'enabled', r.ev_enabled::text,
  'definition', pg_catalog.pg_get_ruledef(r.oid)
)::text
FROM pg_catalog.pg_rewrite r
JOIN pg_catalog.pg_class c ON c.oid = r.ev_class
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND r.rulename <> '_RETURN' AND c.relkind IN ('r','p','v')
ORDER BY c.relname, r.rulename;
'@

$script:SnapshotSql['Inheritance'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'child', c.relname,
  'parent_schema', pn.nspname,
  'parent', p.relname,
  'sequence', i.inhseqno,
  'partition_bound', CASE WHEN c.relispartition THEN COALESCE(pg_catalog.pg_get_expr(c.relpartbound, c.oid), '') ELSE '' END
)::text
FROM pg_catalog.pg_inherits i
JOIN pg_catalog.pg_class c ON c.oid = i.inhrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_class p ON p.oid = i.inhparent
JOIN pg_catalog.pg_namespace pn ON pn.oid = p.relnamespace
WHERE n.nspname = 'public'
ORDER BY c.relname, i.inhseqno;
'@

$script:SnapshotSql['PartitionKeys'] = @'
SELECT json_build_object(
  'schema', n.nspname,
  'table', c.relname,
  'strategy', pt.partstrat::text,
  'definition', pg_catalog.pg_get_partkeydef(c.oid)
)::text
FROM pg_catalog.pg_partitioned_table pt
JOIN pg_catalog.pg_class c ON c.oid = pt.partrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
ORDER BY c.relname;
'@

$script:SnapshotSql['Extensions'] = @'
SELECT json_build_object(
  'name', e.extname,
  'schema', n.nspname,
  'version', e.extversion
)::text
FROM pg_catalog.pg_extension e
JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
ORDER BY e.extname;
'@

$script:SnapshotSql['Tablespaces'] = @'
SELECT json_build_object(
  'name', t.spcname,
  'location', COALESCE(pg_catalog.pg_tablespace_location(t.oid), ''),
  'is_database_default', COALESCE((SELECT d.dattablespace = t.oid FROM pg_catalog.pg_database d WHERE d.datname = current_database()), false),
  'is_global', (t.spcname = 'pg_global')
)::text
FROM pg_catalog.pg_tablespace t
WHERE t.oid = (SELECT d.dattablespace FROM pg_catalog.pg_database d WHERE d.datname = current_database())
   OR t.spcname = 'pg_global'
   OR EXISTS (
     SELECT 1
     FROM pg_catalog.pg_class c
     JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE c.reltablespace = t.oid AND n.nspname = 'public'
   )
ORDER BY t.spcname;
'@

$script:SnapshotSql['UnsupportedInventory'] = @'
SELECT json_build_object('kind', u.kind, 'object_name', u.object_name)::text FROM (
  SELECT 'schema'::text AS kind, n.nspname::text AS object_name
  FROM pg_catalog.pg_namespace n
  WHERE n.nspname NOT IN ('pg_catalog','information_schema','public')
    AND n.nspname NOT LIKE 'pg_toast%'
    AND n.nspname NOT LIKE 'pg_temp%'
  UNION ALL
  SELECT 'extension', (n.nspname || '.' || e.extname)::text
  FROM pg_catalog.pg_extension e
  JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname <> 'plpgsql' AND n.nspname <> 'public'
  UNION ALL
  SELECT 'relation', (n.nspname || '.' || c.relname)::text
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind NOT IN ('r','p','v','S','i','I','c')
  UNION ALL
  SELECT 'type', (n.nspname || '.' || t.typname)::text
  FROM pg_catalog.pg_type t
  JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
  WHERE n.nspname = 'public'
    AND t.typtype NOT IN ('c','d','e')
    AND NOT (t.typcategory = 'A' AND t.typelem <> 0)
  UNION ALL
  SELECT DISTINCT 'cast', (c.castsource::text || '->' || c.casttarget::text)::text
  FROM pg_catalog.pg_cast c
  JOIN pg_catalog.pg_type st ON st.oid = c.castsource
  JOIN pg_catalog.pg_namespace sn ON sn.oid = st.typnamespace
  JOIN pg_catalog.pg_type tt ON tt.oid = c.casttarget
  JOIN pg_catalog.pg_namespace tn ON tn.oid = tt.typnamespace
  WHERE sn.nspname = 'public' OR tn.nspname = 'public'
  UNION ALL
  SELECT 'transform', t.oid::text
  FROM pg_catalog.pg_transform t
  JOIN pg_catalog.pg_type ty ON ty.oid = t.trftype
  JOIN pg_catalog.pg_namespace n ON n.oid = ty.typnamespace
  WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'operator', o.oid::text
  FROM pg_catalog.pg_operator o
  JOIN pg_catalog.pg_namespace n ON n.oid = o.oprnamespace
  WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'opclass', oc.oid::text
  FROM pg_catalog.pg_opclass oc
  JOIN pg_catalog.pg_namespace n ON n.oid = oc.opcnamespace
  WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'opfamily', of.oid::text
  FROM pg_catalog.pg_opfamily of
  JOIN pg_catalog.pg_namespace n ON n.oid = of.opfnamespace
  WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'collation', co.oid::text
  FROM pg_catalog.pg_collation co
  JOIN pg_catalog.pg_namespace n ON n.oid = co.collnamespace
  WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'conversion', cv.oid::text
  FROM pg_catalog.pg_conversion cv
  JOIN pg_catalog.pg_namespace n ON n.oid = cv.connamespace
  WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'text_search_config', cfg.oid::text
  FROM pg_catalog.pg_ts_config cfg
  JOIN pg_catalog.pg_namespace n ON n.oid = cfg.cfgnamespace
  WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'text_search_dict', dct.oid::text
  FROM pg_catalog.pg_ts_dict dct
  JOIN pg_catalog.pg_namespace n ON n.oid = dct.dictnamespace
  WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'text_search_parser', prs.oid::text
  FROM pg_catalog.pg_ts_parser prs
  JOIN pg_catalog.pg_namespace n ON n.oid = prs.prsnamespace
  WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'text_search_template', tpl.oid::text
  FROM pg_catalog.pg_ts_template tpl
  JOIN pg_catalog.pg_namespace n ON n.oid = tpl.tmplnamespace
  WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'extended_statistics', st.oid::text
  FROM pg_catalog.pg_statistic_ext st
  JOIN pg_catalog.pg_namespace n ON n.oid = st.stxnamespace
  WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'event_trigger', evt.evtname::text
  FROM pg_catalog.pg_event_trigger evt
  UNION ALL
  SELECT 'publication', pub.pubname::text
  FROM pg_catalog.pg_publication pub
  UNION ALL
  SELECT 'subscription', sub.subname::text
  FROM pg_catalog.pg_subscription sub
  UNION ALL
  SELECT 'foreign_data_wrapper', f.fdwname::text
  FROM pg_catalog.pg_foreign_data_wrapper f
  UNION ALL
  SELECT 'foreign_server', s.srvname::text
  FROM pg_catalog.pg_foreign_server s
  UNION ALL
  SELECT 'user_mapping', um.oid::text
  FROM pg_catalog.pg_user_mapping um
  UNION ALL
  SELECT 'large_object', lo.oid::text
  FROM pg_catalog.pg_largeobject_metadata lo
  UNION ALL
  SELECT 'access_method', am.amname::text
  FROM pg_catalog.pg_am am
  WHERE am.amname NOT IN ('heap','btree','hash','gist','gin','spgist','brin')
  UNION ALL
  SELECT 'language', l.lanname::text
  FROM pg_catalog.pg_language l
  WHERE l.lanname NOT IN ('internal','c','sql','plpgsql')
  UNION ALL
  SELECT 'security_label', sl.objoid::text
  FROM pg_catalog.pg_seclabel sl
  UNION ALL
  SELECT 'shared_security_label', ssl.objoid::text
  FROM pg_catalog.pg_shseclabel ssl
  UNION ALL
  SELECT 'default_acl', da.oid::text
  FROM pg_catalog.pg_default_acl da
  WHERE da.defaclnamespace = 0
     OR da.defaclnamespace = (SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = 'public')
  UNION ALL
  SELECT 'db_role_setting', (COALESCE(ds.setdatabase::text,'0') || ':' || COALESCE(ds.setrole::text,'0'))::text
  FROM pg_catalog.pg_db_role_setting ds
  WHERE ds.setdatabase = 0
     OR ds.setdatabase = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())
) u;
'@

function Sort-Ordinal {
  param([AllowNull()][string[]]$Values)
  $list = New-Object 'System.Collections.Generic.List[string]'
  if ($null -ne $Values) {
    foreach ($v in $Values) { if ($null -ne $v) { $list.Add([string]$v) } }
  }
  $list.Sort([System.StringComparer]::Ordinal)
  return $list.ToArray()
}

function Assert-StringArrayEqual {
  param([AllowNull()]$Expected, [AllowNull()]$Actual, [string]$Label)
  $e = @()
  if ($null -ne $Expected) { $e = @($Expected) }
  $a = @()
  if ($null -ne $Actual) { $a = @($Actual) }
  if ($e.Count -ne $a.Count) {
    throw "ABORT: $Label difiere en cantidad (esperado=$($e.Count), actual=$($a.Count))."
  }
  for ($i = 0; $i -lt $e.Count; $i++) {
    if (-not [string]::Equals([string]$e[$i], [string]$a[$i], [StringComparison]::Ordinal)) {
      throw "ABORT: $Label difiere en indice $i."
    }
  }
}

function Get-ExactPropertyNames {
  param([Parameter(Mandatory = $true)]$Object)
  return @($Object.PSObject.Properties | ForEach-Object { [string]$_.Name })
}

function Assert-KeySet {
  param([Parameter(Mandatory = $true)]$Object, [string[]]$ExpectedKeys, [string]$Label)
  $actual = Sort-Ordinal (Get-ExactPropertyNames $Object)
  $expected = Sort-Ordinal $ExpectedKeys
  Assert-StringArrayEqual -Expected $expected -Actual $actual -Label "$Label claves"
}

function Test-NumericValue {
  param($Value)
  return ($Value -is [int] -or $Value -is [long] -or $Value -is [double] -or $Value -is [decimal] -or $Value -is [single] -or $Value -is [int16] -or $Value -is [byte] -or $Value -is [uint32] -or $Value -is [uint64])
}

function Test-IntegralNumber {
  param($Value)
  if (-not (Test-NumericValue $Value)) { return $false }
  try {
    $d = [decimal]$Value
    return ($d -eq [math]::Truncate($d))
  } catch { return $false }
}

function Assert-NonEmptyString {
  param($Value, [string]$Label)
  if (-not ($Value -is [string]) -or [string]::IsNullOrWhiteSpace([string]$Value)) {
    throw "ABORT: $Label debe ser texto no vacio."
  }
}

function Assert-SectionRecord {
  param([string]$SectionName, [string]$RecordText, [int]$Index)
  $obj = $null
  try { $obj = $RecordText | ConvertFrom-Json -ErrorAction Stop } catch { throw "ABORT: $SectionName registro $Index no es JSON valido." }
  if ($null -eq $obj -or -not ($obj -is [System.Management.Automation.PSCustomObject])) {
    throw "ABORT: $SectionName registro $Index no es objeto JSON."
  }
  $spec = $script:SectionSpecs[$SectionName]
  Assert-KeySet -Object $obj -ExpectedKeys $spec.Keys -Label "$SectionName[$Index]"
  $labelBase = "$SectionName[$Index]"
  foreach ($key in $spec.Keys) {
    $val = $obj.PSObject.Properties[$key].Value
    if ($SectionName -eq 'Domains' -and $key -eq 'constraints') {
      if ($null -ne $val) {
        if (-not ($val -is [System.Array])) { throw "ABORT: $labelBase.constraints debe ser arreglo." }
        foreach ($item in $val) {
          if (-not ($item -is [string])) { throw "ABORT: $labelBase.constraints debe contener textos." }
        }
      }
      continue
    }
    if ($null -eq $val) { throw "ABORT: $labelBase.$key no puede ser null." }
    if ($val -is [string] -or $val -is [bool] -or (Test-NumericValue $val)) { continue }
    throw "ABORT: $labelBase.$key tiene tipo no permitido."
  }
  switch ($SectionName) {
    'DatabaseProperties' {
      foreach ($k in @('encoding','collate','ctype','default_tablespace')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
    }
    'UserSchemas' { Assert-NonEmptyString $obj.schema "$labelBase.schema" }
    'UnsupportedInventory' {
      Assert-NonEmptyString $obj.kind "$labelBase.kind"
      Assert-NonEmptyString $obj.object_name "$labelBase.object_name"
    }
    'Tables' {
      foreach ($k in @('schema','table','kind','persistence','replica_identity')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
      if ($obj.kind -notin @('r','p')) { throw "ABORT: $labelBase.kind invalido." }
      if (-not ($obj.rls_enabled -is [bool]) -or -not ($obj.rls_forced -is [bool])) { throw "ABORT: $labelBase booleanos RLS invalidos." }
    }
    'Columns' {
      foreach ($k in @('schema','relation','relation_kind','column','data_type','storage')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
      if (-not ($obj.compression -is [string]) -or $obj.compression -cnotin @('default','pglz','lz4')) { throw "ABORT: $labelBase.compression invalido." }
      if ($obj.relation_kind -notin @('r','p','v','c')) { throw "ABORT: $labelBase.relation_kind invalido." }
      if (-not (Test-IntegralNumber $obj.attnum) -or [int]$obj.attnum -le 0) { throw "ABORT: $labelBase.attnum invalido." }
      if (-not ($obj.not_null -is [bool])) { throw "ABORT: $labelBase.not_null invalido." }
      if (-not (Test-IntegralNumber $obj.statistics_target)) { throw "ABORT: $labelBase.statistics_target invalido." }
    }
    'Enums' {
      foreach ($k in @('schema','type','label')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
      if (-not (Test-NumericValue $obj.sort_order)) { throw "ABORT: $labelBase.sort_order invalido." }
    }
    'Domains' {
      foreach ($k in @('schema','domain','base_type')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
      if (-not ($obj.not_null -is [bool])) { throw "ABORT: $labelBase.not_null invalido." }
    }
    'CompositeTypes' { Assert-NonEmptyString $obj.schema "$labelBase.schema"; Assert-NonEmptyString $obj.type "$labelBase.type" }
    'Indexes' {
      foreach ($k in @('schema','table','index','definition')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
      foreach ($k in @('valid','ready','live','unique','primary','exclusion')) { if (-not ($obj.PSObject.Properties[$k].Value -is [bool])) { throw "ABORT: $labelBase.$k invalido." } }
    }
    'Constraints' {
      foreach ($k in @('schema','object_kind','object_name','name','type','definition')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
      foreach ($k in @('validated','deferrable','deferred')) { if (-not ($obj.PSObject.Properties[$k].Value -is [bool])) { throw "ABORT: $labelBase.$k invalido." } }
    }
    'ForeignKeys' {
      foreach ($k in @('schema','table','name','ref_schema','ref_table','update_action','delete_action','match_type','definition')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
      if (-not ($obj.validated -is [bool])) { throw "ABORT: $labelBase.validated invalido." }
    }
    'SequenceDefinitions' {
      foreach ($k in @('schema','sequence','data_type','persistence')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
      foreach ($k in @('start','increment','max','min','cache')) { if (-not (Test-IntegralNumber $obj.PSObject.Properties[$k].Value)) { throw "ABORT: $labelBase.$k invalido." } }
      if (-not ($obj.cycle -is [bool])) { throw "ABORT: $labelBase.cycle invalido." }
    }
    'SequenceValues' {
      Assert-NonEmptyString $obj.schema "$labelBase.schema"; Assert-NonEmptyString $obj.sequence "$labelBase.sequence"
      if (-not ($obj.last_value -is [string]) -or $obj.last_value -notmatch '^-?\d+$') { throw "ABORT: $labelBase.last_value invalido." }
      if (-not ($obj.is_called -is [string]) -or $obj.is_called -notmatch '^(true|false)$') { throw "ABORT: $labelBase.is_called invalido." }
    }
    'SequenceOwnership' {
      foreach ($k in @('schema','sequence','table_schema','table_name','column_name')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
    }
    'RowCounts' {
      Assert-NonEmptyString $obj.schema "$labelBase.schema"; Assert-NonEmptyString $obj.table "$labelBase.table"
      if (-not ($obj.row_count -is [string]) -or $obj.row_count -notmatch '^\d+$') { throw "ABORT: $labelBase.row_count invalido." }
    }
    'Migrations' {
      foreach ($k in @('id','migration_name','started_at','finished_at')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
      if (-not ($obj.checksum -is [string]) -or $obj.checksum -notmatch '^[0-9a-fA-F]{64}$') { throw "ABORT: $labelBase.checksum invalido." }
      if (-not ($obj.rolled_back_at -is [string]) -or -not [string]::IsNullOrEmpty([string]$obj.rolled_back_at)) { throw "ABORT: $labelBase.rolled_back_at no esta vacio." }
      if (-not ($obj.applied_steps_count -is [string]) -or $obj.applied_steps_count -notmatch '^\d+$' -or [int]$obj.applied_steps_count -le 0) { throw "ABORT: $labelBase.applied_steps_count invalido." }
    }
    'Views' {
      foreach ($k in @('schema','view','definition')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
    }
    'Functions' {
      foreach ($k in @('schema','name','kind','language','volatility','parallel')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
      foreach ($k in @('strict','security_definer','leakproof')) { if (-not ($obj.PSObject.Properties[$k].Value -is [bool])) { throw "ABORT: $labelBase.$k invalido." } }
      if (-not (Test-NumericValue $obj.cost) -or -not (Test-NumericValue $obj.rows)) { throw "ABORT: $labelBase cost/rows invalidos." }
    }
    'Aggregates' {
      foreach ($k in @('schema','name','kind')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
      if (-not (Test-IntegralNumber $obj.num_direct_args)) { throw "ABORT: $labelBase.num_direct_args invalido." }
      foreach ($k in @('final_extra','moving_final_extra')) { if (-not ($obj.PSObject.Properties[$k].Value -is [bool])) { throw "ABORT: $labelBase.$k invalido." } }
    }
    'Triggers' {
      foreach ($k in @('schema','table','name','enabled','definition')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
    }
    'Policies' {
      foreach ($k in @('schema','table','name','command')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
      if (-not ($obj.permissive -is [bool])) { throw "ABORT: $labelBase.permissive invalido." }
    }
    'Rules' {
      foreach ($k in @('schema','table','name','enabled','definition')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
    }
    'Inheritance' {
      foreach ($k in @('schema','child','parent_schema','parent')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
      if (-not (Test-IntegralNumber $obj.sequence)) { throw "ABORT: $labelBase.sequence invalido." }
    }
    'PartitionKeys' {
      foreach ($k in @('schema','table','strategy','definition')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
    }
    'Extensions' {
      foreach ($k in @('name','schema','version')) { Assert-NonEmptyString $obj.PSObject.Properties[$k].Value "$labelBase.$k" }
    }
    'Tablespaces' {
      Assert-NonEmptyString $obj.name "$labelBase.name"
      if (-not ($obj.location -is [string])) { throw "ABORT: $labelBase.location invalido." }
      if (-not ($obj.is_database_default -is [bool]) -or -not ($obj.is_global -is [bool])) { throw "ABORT: $labelBase booleanos invalidos." }
    }
  }
}

function Assert-SnapshotValid {
  param([Parameter(Mandatory = $true)]$Snapshot, [string]$Label = 'snapshot')
  Assert-KeySet -Object $Snapshot -ExpectedKeys @('sections') -Label $Label
  $sectionsObj = $Snapshot.sections
  if ($null -eq $sectionsObj -or -not ($sectionsObj -is [System.Management.Automation.PSCustomObject])) {
    throw "ABORT: $Label.sections invalido."
  }
  $expectedSections = @($script:SectionSpecs.Keys)
  Assert-KeySet -Object $sectionsObj -ExpectedKeys $expectedSections -Label "$Label.sections"
  $parsed = @{}
  $recordSets = @{}
  foreach ($name in $expectedSections) {
    $spec = $script:SectionSpecs[$name]
    $prop = $sectionsObj.PSObject.Properties[$name]
    if ($null -eq $prop) { throw "ABORT: $Label falta seccion $name." }
    $section = $prop.Value
    Assert-KeySet -Object $section -ExpectedKeys @('captured','count','records') -Label "$Label.$name"
    if (-not ($section.captured -is [bool]) -or $section.captured -ne $true) { throw "ABORT: $Label.$name.captured debe ser true." }
    if (-not (Test-IntegralNumber $section.count) -or [int]$section.count -lt 0) { throw "ABORT: $Label.$name.count invalido." }
    $count = [int]$section.count
    if (-not $spec.AllowEmpty -and $count -eq 0) { throw "ABORT: $Label.$name no puede estar vacia." }
    if ($null -ne $spec.ExactCount -and $count -ne [int]$spec.ExactCount) {
      throw "ABORT: $Label.$name debe tener $($spec.ExactCount) registro(s); tiene $count."
    }
    $recordsRaw = $section.records
    $records = @()
    if ($null -ne $recordsRaw) {
      if (-not ($recordsRaw -is [System.Array])) { throw "ABORT: $Label.$name.records debe ser arreglo." }
      $records = @($recordsRaw)
    }
    if ($records.Count -ne $count) { throw "ABORT: $Label.$name.count no coincide con records." }
    $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
    $sorted = @(Sort-Ordinal ([string[]]$records))
    $list = New-Object System.Collections.Generic.List[object]
    for ($i = 0; $i -lt $records.Count; $i++) {
      $rec = $records[$i]
      if (-not ($rec -is [string])) { throw "ABORT: $Label.$name.records[$i] no es texto." }
      if (-not [string]::Equals([string]$rec, [string]$sorted[$i], [StringComparison]::Ordinal)) {
        throw "ABORT: $Label.$name.records no esta ordenado en forma ordinal."
      }
      if (-not $seen.Add([string]$rec)) { throw "ABORT: $Label.$name contiene registro duplicado." }
      Assert-SectionRecord -SectionName $name -RecordText ([string]$rec) -Index $i
      $list.Add(([string]$rec | ConvertFrom-Json))
    }
    $parsed[$name] = [object[]]$list.ToArray()
    $recordSets[$name] = [string[]]$records
  }

  $userSchemas = @($parsed['UserSchemas'])
  if ($userSchemas.Count -ne 1 -or [string]$userSchemas[0].schema -ne 'public') {
    throw 'ABORT: UserSchemas debe contener unicamente el esquema public.'
  }
  if (@($parsed['UnsupportedInventory']).Count -ne 0) {
    throw 'ABORT: UnsupportedInventory contiene objetos no soportados; no continuar.'
  }

  $tableSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
  foreach ($t in @($parsed['Tables'])) {
    $key = "$($t.schema.Length):$($t.schema):$($t.table.Length):$($t.table)"
    if (-not $tableSet.Add([string]$key)) { throw "ABORT: tabla duplicada en snapshot: $($t.schema).$($t.table)." }
  }
  $rowTableSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
  foreach ($r in @($parsed['RowCounts'])) {
    $key = "$($r.schema.Length):$($r.schema):$($r.table.Length):$($r.table)"
    if (-not $rowTableSet.Add([string]$key)) { throw "ABORT: RowCounts contiene tabla duplicada: $($r.table)." }
  }
  if ($tableSet.Count -ne $rowTableSet.Count -or -not $tableSet.SetEquals($rowTableSet)) {
    throw 'ABORT: RowCounts no corresponde exactamente al conjunto de Tables.'
  }

  $seqSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
  foreach ($s in @($parsed['SequenceDefinitions'])) {
    $key = "$($s.schema.Length):$($s.schema):$($s.sequence.Length):$($s.sequence)"
    if (-not $seqSet.Add([string]$key)) { throw "ABORT: secuencia duplicada en snapshot: $($s.sequence)." }
  }
  $seqValueSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
  foreach ($sv in @($parsed['SequenceValues'])) {
    $key = "$($sv.schema.Length):$($sv.schema):$($sv.sequence.Length):$($sv.sequence)"
    if (-not $seqValueSet.Add([string]$key)) { throw "ABORT: SequenceValues contiene secuencia duplicada: $($sv.sequence)." }
  }
  if ($seqSet.Count -ne $seqValueSet.Count -or -not $seqSet.SetEquals($seqValueSet)) {
    throw 'ABORT: SequenceValues no corresponde exactamente a SequenceDefinitions.'
  }
  foreach ($so in @($parsed['SequenceOwnership'])) {
    $key = "$($so.schema.Length):$($so.schema):$($so.sequence.Length):$($so.sequence)"
    if (-not $seqSet.Contains([string]$key)) { throw "ABORT: SequenceOwnership referencia secuencia ausente: $($so.sequence)." }
  }

  $migIds = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
  $migNames = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
  foreach ($m in @($parsed['Migrations'])) {
    if (-not $migIds.Add([string]$m.id)) { throw "ABORT: id de migracion duplicado: $($m.id)." }
    if (-not $migNames.Add([string]$m.migration_name)) { throw "ABORT: migration_name duplicado: $($m.migration_name)." }
  }

  $tsRecords = @($parsed['Tablespaces'])
  $defaults = @($tsRecords | Where-Object { $_.is_database_default -eq $true })
  $globals = @($tsRecords | Where-Object { $_.is_global -eq $true })
  if ($defaults.Count -ne 1) { throw 'ABORT: debe existir exactamente un tablespace por defecto de la base.' }
  if ($globals.Count -ne 1 -or [string]$globals[0].name -ne 'pg_global') { throw 'ABORT: tablespace global pg_global invalido.' }
  $dbDefaultTs = [string]$parsed['DatabaseProperties'][0].default_tablespace
  if ([string]$defaults[0].name -ne $dbDefaultTs) { throw 'ABORT: default_tablespace no coincide con Tablespaces.' }
  $tsNames = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
  foreach ($ts in $tsRecords) {
    $name = [string]$ts.name
    if (-not $tsNames.Add($name)) { throw "ABORT: tablespace duplicado: $name." }
    $loc = [string]$ts.location
    if ($name -eq 'pg_default' -or $name -eq 'pg_global') {
      if (-not [string]::IsNullOrEmpty($loc)) { throw "ABORT: tablespace built-in $name no puede tener location." }
    } else {
      if ([string]::IsNullOrEmpty($loc) -or -not $loc.StartsWith('/')) { throw "ABORT: tablespace $name requiere location absoluta." }
    }
  }
  if (-not $tsNames.Contains($dbDefaultTs)) { throw 'ABORT: default_tablespace ausente en Tablespaces.' }
}

function Get-TestSnapshot {
  param([Parameter(Mandatory = $true)][string]$DbName)
  Assert-PsqlDbName -DbName $DbName
  Assert-PsqlXpathProbe -DbName $DbName
  foreach ($name in $script:SectionSpecs.Keys) {
    if (-not $script:SnapshotSql.Contains($name)) { throw "ABORT: falta SQL para seccion $name." }
  }
  foreach ($name in $script:SnapshotSql.Keys) {
    if (-not $script:SectionSpecs.Contains($name)) { throw "ABORT: SQL de seccion no declarada: $name." }
  }
  $sections = [ordered]@{}
  foreach ($name in $script:SectionSpecs.Keys) {
    $lines = @(Invoke-PsqlJsonLines -DbName $DbName -Sql $script:SnapshotSql[$name])
    $sorted = @(Sort-Ordinal ([string[]]$lines))
    $sections[$name] = [pscustomobject]@{
      captured = $true
      count = [int]$sorted.Count
      records = [string[]]$sorted
    }
  }
  $snapshot = [pscustomobject]@{ sections = [pscustomobject]$sections }
  Assert-SnapshotValid -Snapshot $snapshot -Label "snapshot($DbName)"
  return $snapshot
}

function Assert-SnapshotEqual {
  param(
    [Parameter(Mandatory = $true)]$Expected,
    [Parameter(Mandatory = $true)]$Actual,
    [string]$Label = 'comparacion'
  )
  Assert-SnapshotValid -Snapshot $Expected -Label "$Label.esperado"
  Assert-SnapshotValid -Snapshot $Actual -Label "$Label.actual"
  foreach ($name in $script:SectionSpecs.Keys) {
    $eRec = @($Expected.sections.PSObject.Properties[$name].Value.records)
    $aRec = @($Actual.sections.PSObject.Properties[$name].Value.records)
    $eSorted = @(Sort-Ordinal ([string[]]$eRec))
    $aSorted = @(Sort-Ordinal ([string[]]$aRec))
    Assert-StringArrayEqual -Expected $eSorted -Actual $aSorted -Label "$Label seccion $name"
  }
}

function Write-Utf8CreateNew {
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][string]$Text)
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  $bytes = $utf8.GetBytes($Text)
  $fs = $null
  try {
    $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
    $fs.Write($bytes, 0, $bytes.Length)
    $fs.Flush()
  } finally {
    if ($null -ne $fs) { $fs.Dispose() }
  }
}

function Read-EvidenceValidated {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$ExpectedSha256,
    [Parameter(Mandatory = $true)][string]$ExpectedDumpName
  )
  if ($ExpectedSha256 -notmatch '^[0-9A-Fa-f]{64}$') { throw 'ABORT: SHA-256 externo de evidencia invalido.' }
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw "ABORT: evidencia inexistente: $Path." }
  $actualSha = Get-FileSha256Hex -Path $Path
  if (-not [string]::Equals($actualSha, $ExpectedSha256.ToUpperInvariant(), [StringComparison]::Ordinal)) {
    throw 'ABORT: SHA-256 de evidencia no coincide con el valor externo confiable.'
  }
  $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
  $ev = $null
  try { $ev = $raw | ConvertFrom-Json -ErrorAction Stop } catch { throw 'ABORT: evidencia no es JSON valido.' }
  if ($null -eq $ev -or -not ($ev -is [System.Management.Automation.PSCustomObject])) { throw 'ABORT: evidencia invalida.' }
  $expectedKeys = @('schemaVersion','database','serverVersion','container','createdAtLocal','dumpFile','dumpBytes','dumpSha256','databaseSizeBytes','snapshot')
  Assert-KeySet -Object $ev -ExpectedKeys $expectedKeys -Label 'evidence'
  if (-not (Test-IntegralNumber $ev.schemaVersion) -or [int]$ev.schemaVersion -ne 1) { throw 'ABORT: schemaVersion de evidencia no soportado.' }
  if ([string]$ev.database -ne $script:SharedTestDbName) { throw 'ABORT: database de evidencia invalido.' }
  if ([string]$ev.serverVersion -ne $script:SharedTestPgVersion) { throw 'ABORT: serverVersion de evidencia invalido.' }
  if ([string]$ev.container -ne $script:SharedTestContainer) { throw 'ABORT: container de evidencia invalido.' }
  Assert-NonEmptyString $ev.createdAtLocal 'evidence.createdAtLocal'
  if ([string]$ev.dumpFile -ne $ExpectedDumpName) { throw 'ABORT: dumpFile de evidencia no coincide con el backup solicitado.' }
  if ([string]$ev.dumpFile -notmatch $script:SharedTestBackupNamePattern) { throw 'ABORT: dumpFile de evidencia no cumple el patron permitido.' }
  if (-not (Test-NumericValue $ev.dumpBytes) -or -not (Test-IntegralNumber $ev.dumpBytes)) { throw 'ABORT: dumpBytes invalido.' }
  $dumpBytes = [int64]$ev.dumpBytes
  if ($dumpBytes -le 0) { throw 'ABORT: dumpBytes debe ser positivo.' }
  if (-not ($ev.dumpSha256 -is [string]) -or $ev.dumpSha256 -notmatch '^[0-9A-Fa-f]{64}$') { throw 'ABORT: dumpSha256 invalido.' }
  if (-not (Test-NumericValue $ev.databaseSizeBytes) -or -not (Test-IntegralNumber $ev.databaseSizeBytes)) { throw 'ABORT: databaseSizeBytes invalido.' }
  if ([int64]$ev.databaseSizeBytes -le 0) { throw 'ABORT: databaseSizeBytes debe ser positivo.' }
  Assert-SnapshotValid -Snapshot $ev.snapshot -Label 'evidence.snapshot'
  return $ev
}

function Assert-TocFromContainerFile {
  param([Parameter(Mandatory = $true)][string]$VerifyPath, [Parameter(Mandatory = $true)]$Snapshot)
  if (-not $VerifyPath.StartsWith('/')) { throw "ABORT: ruta de verificacion invalida: $VerifyPath." }
  Assert-ContainerPathPresent -Path $VerifyPath
  $res = Invoke-ProcessCapture -FilePath 'docker' -ArgumentList @('exec', $script:SharedTestContainer, 'pg_restore', '-l', $VerifyPath) -TimeoutSeconds 120
  if ($res.ExitCode -ne 0) { throw "ABORT: pg_restore -l fallo: $(Format-SanitizedText $res.StdErr)" }
  $tocText = $res.StdOut
  if ($tocText -notmatch [regex]::Escape('TABLE public _prisma_migrations')) {
    throw 'ABORT: TOC sin TABLE public _prisma_migrations.'
  }
  if ($tocText -notmatch [regex]::Escape('TABLE DATA public _prisma_migrations')) {
    throw 'ABORT: TOC sin TABLE DATA public _prisma_migrations.'
  }
  $tables = @($Snapshot.sections.Tables.records)
  foreach ($recText in $tables) {
    $rec = $recText | ConvertFrom-Json
    $tableName = [string]$rec.table
    $pattern = 'TABLE public ' + [regex]::Escape($tableName) + '(?=\s|$)'
    if (-not [regex]::IsMatch($tocText, $pattern)) {
      throw "ABORT: TOC sin la tabla esperada $tableName."
    }
  }
  $tableDataCount = [regex]::Matches($tocText, 'TABLE DATA public ').Count
  if ($tableDataCount -le 0) { throw 'ABORT: TOC sin entradas TABLE DATA.' }
  return [pscustomobject]@{ TableDataCount = $tableDataCount; Tables = $tables.Count }
}

function Assert-DumpMigrationsPreData {
  param([Parameter(Mandatory = $true)][string]$VerifyPath)
  if (-not $VerifyPath.StartsWith('/')) { throw "ABORT: ruta de verificacion invalida: $VerifyPath." }
  $res = Invoke-ProcessCapture -FilePath 'docker' -ArgumentList @('exec', $script:SharedTestContainer, 'pg_restore', '--data-only', '--table=_prisma_migrations', '--file=-', $VerifyPath) -TimeoutSeconds 120
  if ($res.ExitCode -ne 0) { throw "ABORT: pg_restore de datos de _prisma_migrations fallo: $(Format-SanitizedText $res.StdErr)" }
  if ($res.StdOut -notmatch 'COPY public\._prisma_migrations' -and $res.StdOut -notmatch 'INSERT INTO public\._prisma_migrations') {
    throw 'ABORT: el dump no contiene datos reconocibles de public._prisma_migrations.'
  }
}

function Invoke-PgToolWithTimeout {
  param(
    [Parameter(Mandatory = $true)][ValidateSet('pg_dump','pg_restore')][string]$Tool,
    [Parameter(Mandatory = $true)][string[]]$ToolArguments,
    [Parameter(Mandatory = $true)][string]$DbName,
    [Parameter(Mandatory = $true)][string]$ApplicationName,
    [int]$TimeoutSeconds = 600
  )
  Assert-PsqlDbName -DbName $DbName
  Assert-PgApplicationName -ApplicationName $ApplicationName
  $dockerArgs = @('exec', '-e', ("PGAPPNAME=" + $ApplicationName), $script:SharedTestContainer, $Tool) + $ToolArguments
  $res = Invoke-ProcessCapture -FilePath 'docker' -ArgumentList $dockerArgs -TimeoutSeconds $TimeoutSeconds -TerminateBackendDb $DbName -TerminateBackendApp $ApplicationName
  if ($res.ExitCode -ne 0) {
    throw "ABORT: $Tool fallo (codigo $($res.ExitCode)): $(Format-SanitizedText $res.StdErr)"
  }
  Assert-PgBackendsAbsent -DbName $DbName -ApplicationName $ApplicationName
  return $res
}
