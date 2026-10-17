// Setup global de Vitest (D31): redirige toda la suite a la base de pruebas.
//
// Se ejecuta antes de que cualquier archivo de test importe el código de la
// app, así que el singleton lazy de `getPrisma()` (que lee `DATABASE_URL` en
// su primer uso) queda conectado a `TEST_DATABASE_URL`. Si la variable falta
// o es ambigua, `resolveTestDatabaseUrl` lanza y la suite se aborta sin abrir
// ninguna conexión.
import { resolveTestDatabaseUrl, TEST_DB_GUARD_ENV, testGuardMarker } from './test-db.js';

const testUrl = resolveTestDatabaseUrl();
process.env['DATABASE_URL'] = testUrl;
process.env[TEST_DB_GUARD_ENV] = testGuardMarker();
