#!/usr/bin/env node
// Preflight de solo lectura para la migración 16 en el entorno TEST aislado.
//
// Falla de forma cerrada: si la conexión no es la base TEST del puerto 5433 o
// si cualquier comprobación no coincide con el estado esperado, termina con
// código 1 y no escribe nada.
//
// Uso:
//   . .\scripts\test-env.ps1
//   node scripts/preflight-test-16.mjs              # estado pre-16 (15/15)
//   node scripts/preflight-test-16.mjs --expect=16  # verificación post-16
//
// No imprime la URL de conexión ni credenciales.
import pg from 'pg';

const { Client } = pg;

const EXPECTED_DATABASE = 'ecommerce_saas_test';
const EXPECTED_PORT = Number(process.env['TEST_DB_PORT'] ?? 5433);
const LEGACY_COLUMNS = ['pickupTotal', 'localDeliveryTotal', 'standardShippingTotal'];
const NEW_TABLES = ['shipping_zones', 'shipping_zone_methods'];

function expectedApplied() {
  const arg = process.argv.find((value) => value.startsWith('--expect='));
  if (!arg) {
    return 15;
  }
  const raw = arg.slice('--expect='.length);
  if (raw === '15') {
    return 15;
  }
  if (raw === '16') {
    return 16;
  }
  throw new Error(`--expect solo admite 15 o 16; recibido: "${raw}"`);
}

const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
}

function fail(message) {
  console.error(`PREFLIGHT FAIL: ${message}`);
  process.exit(1);
}

function parseTarget(raw) {
  if (!raw || raw.trim() === '') {
    fail('DATABASE_URL no está definida. Ejecutá `. .\\scripts\\test-env.ps1` en la sesión.');
  }
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    fail('DATABASE_URL no es una URL válida.');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    fail('DATABASE_URL debe usar protocolo postgres/postgresql.');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (database !== EXPECTED_DATABASE) {
    fail(`La base destino es "${database}"; el preflight solo opera sobre "${EXPECTED_DATABASE}".`);
  }
  const port = Number(url.port || 5432);
  if (port !== EXPECTED_PORT) {
    fail(`El puerto destino es ${port}; el entorno TEST aislado exige ${EXPECTED_PORT}.`);
  }
  if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
    fail(`El host destino es "${url.hostname}"; el preflight solo admite loopback.`);
  }
  return url;
}

async function scalar(client, sql, params = []) {
  const result = await client.query(sql, params);
  return result.rows[0];
}

async function main() {
  const expect = expectedApplied();
  const target = parseTarget(process.env['DATABASE_URL']);

  const client = new Client({
    connectionString: target.toString(),
    application_name: 'storevt-preflight-16',
    statement_timeout: 10_000,
  });

  await client.connect();
  try {
    const identity = await scalar(client, 'SELECT current_database() AS db');
    record(
      'identidad de la conexión',
      identity.db === EXPECTED_DATABASE,
      `current_database()=${identity.db}`,
    );

    const migrations = await scalar(
      client,
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)::int AS applied_ok,
              count(*) FILTER (WHERE finished_at IS NULL)::int AS unfinished,
              count(*) FILTER (WHERE rolled_back_at IS NOT NULL)::int AS rolled_back
       FROM _prisma_migrations`,
    );
    record(
      `migraciones aplicadas = ${expect}`,
      migrations.applied_ok === expect && migrations.total === expect,
      `total=${migrations.total} applied_ok=${migrations.applied_ok}`,
    );
    record(
      'migraciones incompletas = 0',
      migrations.unfinished === 0,
      `unfinished=${migrations.unfinished}`,
    );
    record(
      'migraciones revertidas = 0',
      migrations.rolled_back === 0,
      `rolled_back=${migrations.rolled_back}`,
    );

    const tables = await scalar(
      client,
      `SELECT count(*)::int AS total
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );
    const expectedTables = expect === 15 ? 23 : 25;
    record(
      `tablas públicas = ${expectedTables}`,
      tables.total === expectedTables,
      `total=${tables.total}`,
    );

    const configs = await scalar(
      client,
      'SELECT count(*)::int AS total FROM store_shipping_configs',
    );
    record('store_shipping_configs sin filas', configs.total === 0, `filas=${configs.total}`);
    if (configs.total > 0) {
      const rows = await client.query(
        'SELECT * FROM store_shipping_configs ORDER BY "storeId" LIMIT 5',
      );
      record('filas heredadas detectadas (detalle)', false, JSON.stringify(rows.rows));
    }

    const legacy = await client.query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'store_shipping_configs'
         AND column_name = ANY($1::text[])
       ORDER BY column_name`,
      [LEGACY_COLUMNS],
    );
    const legacyFound = legacy.rows.map((row) => row.column_name);

    const newTables = await client.query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])
       ORDER BY table_name`,
      [NEW_TABLES],
    );
    const newFound = newTables.rows.map((row) => row.table_name);

    if (expect === 15) {
      record(
        'columnas legacy presentes',
        legacyFound.length === LEGACY_COLUMNS.length,
        `encontradas=${legacyFound.join(',') || '(ninguna)'}`,
      );
      record(
        'tablas de zonas ausentes',
        newFound.length === 0,
        `encontradas=${newFound.join(',') || '(ninguna)'}`,
      );
    } else {
      record(
        'columnas legacy eliminadas',
        legacyFound.length === 0,
        `encontradas=${legacyFound.join(',') || '(ninguna)'}`,
      );
      record(
        'tablas de zonas presentes',
        newFound.length === NEW_TABLES.length,
        `encontradas=${newFound.join(',') || '(ninguna)'}`,
      );

      const freeShipping = await scalar(
        client,
        `SELECT is_nullable, column_default
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'store_shipping_configs'
           AND column_name = 'freeShippingEnabled'`,
      );
      record(
        'freeShippingEnabled NOT NULL con default false',
        freeShipping.is_nullable === 'NO' && (freeShipping.column_default ?? '').includes('false'),
        `is_nullable=${freeShipping.is_nullable} default=${freeShipping.column_default}`,
      );

      const fulfillment = await client.query(
        `SELECT table_name, is_nullable
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name IN ('checkout_sessions', 'orders')
           AND column_name = 'fulfillmentType'
         ORDER BY table_name`,
      );
      record(
        'fulfillmentType nullable en checkout_sessions y orders',
        fulfillment.rows.length === 2 && fulfillment.rows.every((row) => row.is_nullable === 'YES'),
        JSON.stringify(fulfillment.rows),
      );

      const enumRow = await scalar(
        client,
        `SELECT count(*)::int AS total
         FROM pg_type t
         JOIN pg_namespace n ON n.oid = t.typnamespace
         WHERE n.nspname = 'public' AND t.typname = 'FulfillmentType'`,
      );
      record('enum FulfillmentType presente', enumRow.total === 1, `total=${enumRow.total}`);

      const obsoleteCheck = await scalar(
        client,
        `SELECT count(*)::int AS total
         FROM pg_constraint
         WHERE connamespace = 'public'::regnamespace
           AND conname = 'store_shipping_configs_totals_non_negative'`,
      );
      record(
        'constraint legacy eliminada',
        obsoleteCheck.total === 0,
        `total=${obsoleteCheck.total}`,
      );

      const zoneCounts = await scalar(
        client,
        `SELECT (SELECT count(*)::int FROM shipping_zones) AS zones,
                (SELECT count(*)::int FROM shipping_zone_methods) AS methods`,
      );
      record(
        'zonas y métodos sin filas',
        zoneCounts.zones === 0 && zoneCounts.methods === 0,
        `zones=${zoneCounts.zones} methods=${zoneCounts.methods}`,
      );
    }
  } finally {
    await client.end();
  }

  for (const result of results) {
    const status = result.ok ? 'OK  ' : 'FAIL';
    console.log(`[${status}] ${result.name} (${result.detail})`);
  }

  const failed = results.filter((result) => !result.ok);
  if (failed.length > 0) {
    console.error(
      `\nPREFLIGHT FAIL: ${failed.length} comprobación(es) no cumplida(s). No continuar.`,
    );
    process.exit(1);
  }

  console.log(`\nPREFLIGHT OK: base ${EXPECTED_DATABASE} en estado ${expect}/16 esperado.`);
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`PREFLIGHT ERROR: ${message}`);
  process.exit(1);
});
