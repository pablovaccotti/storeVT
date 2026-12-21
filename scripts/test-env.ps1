# Prepara la sesión de PowerShell para el entorno TEST aislado.
#
# Uso (dot-source para conservar las variables en la sesión actual):
#   $env:TEST_DB_PASSWORD = '<secreto local>'
#   . .\scripts\test-env.ps1
#
# No escribe archivos ni imprime credenciales. Falla de forma cerrada si falta
# la contraseña o si se intenta reutilizar la credencial de DEV.
[CmdletBinding()]
param(
  [string]$TestDbUser = 'tienda_test',
  [string]$TestDbHost = '127.0.0.1',
  [int]$TestDbPort = 5433,
  [string]$TestDbName = 'ecommerce_saas_test'
)

if ([string]::IsNullOrWhiteSpace($env:TEST_DB_PASSWORD)) {
  throw 'TEST_DB_PASSWORD no está definida. Exportala solo en la sesión actual; no la guardes en .env ni en archivos versionados.'
}

if ($env:TEST_DB_PASSWORD -eq 'postgres') {
  throw 'TEST_DB_PASSWORD no puede reutilizar la credencial de DEV. Usá una contraseña exclusiva para el entorno TEST aislado.'
}

if ($TestDbName -ne 'ecommerce_saas_test') {
  throw "El entorno TEST aislado solo admite la base 'ecommerce_saas_test'; recibido: '$TestDbName'."
}

if ($TestDbPort -ne 5433) {
  throw "El entorno TEST aislado usa el puerto 5433; recibido: $TestDbPort."
}

if ($TestDbHost -ne '127.0.0.1') {
  throw "El entorno TEST aislado solo admite host 127.0.0.1; recibido: '$TestDbHost'."
}

if ($TestDbUser -ne 'tienda_test') {
  throw "El entorno TEST aislado solo admite el usuario dedicado 'tienda_test'; recibido: '$TestDbUser'."
}

$encodedPassword = [uri]::EscapeDataString($env:TEST_DB_PASSWORD)
$testUrl = "postgresql://${TestDbUser}:${encodedPassword}@${TestDbHost}:${TestDbPort}/${TestDbName}?schema=public"

# `prisma.config.ts` y `apps/api/tests/setup.ts` leen DATABASE_URL; la suite
# exige TEST_DATABASE_URL y la redirige antes de abrir conexiones.
$env:DATABASE_URL = $testUrl
$env:TEST_DATABASE_URL = $testUrl
$env:TEST_DB_USER = $TestDbUser
$env:TEST_DB_HOST = $TestDbHost
$env:TEST_DB_PORT = "$TestDbPort"
$env:TEST_DB_PROFILE = 'local-isolated'

Write-Host "Entorno TEST preparado: base=$TestDbName host=$TestDbHost port=$TestDbPort usuario=$TestDbUser"
Write-Host 'DATABASE_URL y TEST_DATABASE_URL apuntan a la base aislada (valor no mostrado).'
Write-Host 'Siguiente paso (con autorización): docker compose -f docker-compose.test.yml up -d'
