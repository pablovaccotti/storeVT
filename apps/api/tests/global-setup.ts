import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { Client } from 'pg';
import type { TestDatabaseIdentity } from '../src/lib/test-db-harness.js';
import {
  expectedSchemaForProfile,
  resolveTestDatabaseTarget,
  type TestDatabaseProfile,
  testDbLockMarker,
  testGuardMarker,
} from './test-db.js';
import { reportInterruptedFixtureManifests } from './test-fixtures.js';
import {
  TEST_DB_ACTIVE_LOCK_OBJECT_ID,
  TEST_DB_ADMISSION_LOCK_OBJECT_ID,
  TEST_DB_LOCK_CLASS_ID,
} from './test-db-pool.js';

function clusterIdentifier(profile: TestDatabaseProfile, containerId: string | null) {
  const command =
    profile === 'local-isolated'
      ? [
          'compose',
          '-f',
          path.resolve(import.meta.dirname, '../../../docker-compose.test.yml'),
          'exec',
          '-T',
          'db-test',
          'pg_controldata',
          '/var/lib/postgresql/data',
        ]
      : ['exec', containerId!, 'pg_controldata', '/var/lib/postgresql/data'];
  let output: string;
  try {
    output = execFileSync('docker', command, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    throw new Error('No se pudo verificar la identidad del clúster PostgreSQL de TEST');
  }
  const identifier = output.match(/Database system identifier:\s*(\d+)/)?.[1];
  if (!identifier) {
    throw new Error('El servicio PostgreSQL TEST no expuso una identidad de clúster verificable');
  }
  return identifier;
}

async function acquireRunLock(
  client: Client,
  state: { admissionHeld: boolean; activeExclusiveHeld: boolean; activeSharedHeld: boolean },
): Promise<void> {
  const admission = await client.query<{ acquired: boolean }>(
    'SELECT pg_try_advisory_lock($1::integer, $2::integer) AS acquired',
    [TEST_DB_LOCK_CLASS_ID, TEST_DB_ADMISSION_LOCK_OBJECT_ID],
  );
  if (admission.rows[0]?.acquired !== true) {
    throw new Error('No se pudo adquirir el lock de admisión de la suite PostgreSQL');
  }
  state.admissionHeld = true;

  const active = await client.query<{ acquired: boolean }>(
    'SELECT pg_try_advisory_lock($1::integer, $2::integer) AS acquired',
    [TEST_DB_LOCK_CLASS_ID, TEST_DB_ACTIVE_LOCK_OBJECT_ID],
  );
  if (active.rows[0]?.acquired !== true) {
    throw new Error('Otra ejecución ya mantiene el lock de la suite PostgreSQL');
  }
  state.activeExclusiveHeld = true;

  await client.query('SELECT pg_advisory_lock_shared($1::integer, $2::integer)', [
    TEST_DB_LOCK_CLASS_ID,
    TEST_DB_ACTIVE_LOCK_OBJECT_ID,
  ]);
  state.activeSharedHeld = true;

  const released = await client.query<{ unlocked: boolean }>(
    'SELECT pg_advisory_unlock($1::integer, $2::integer) AS unlocked',
    [TEST_DB_LOCK_CLASS_ID, TEST_DB_ACTIVE_LOCK_OBJECT_ID],
  );
  if (released.rows[0]?.unlocked !== true) {
    throw new Error('No se pudo transferir el lock exclusivo al lock compartido de TEST');
  }
  state.activeExclusiveHeld = false;

  const admissionReleased = await client.query<{ unlocked: boolean }>(
    'SELECT pg_advisory_unlock($1::integer, $2::integer) AS unlocked',
    [TEST_DB_LOCK_CLASS_ID, TEST_DB_ADMISSION_LOCK_OBJECT_ID],
  );
  if (admissionReleased.rows[0]?.unlocked !== true) {
    throw new Error('No se pudo liberar el lock de admisión de TEST');
  }
  state.admissionHeld = false;
}

async function releaseLocks(
  client: Client,
  state: { admissionHeld: boolean; activeExclusiveHeld: boolean; activeSharedHeld: boolean },
): Promise<void> {
  if (state.activeSharedHeld) {
    await client.query('SELECT pg_advisory_unlock_shared($1::integer, $2::integer)', [
      TEST_DB_LOCK_CLASS_ID,
      TEST_DB_ACTIVE_LOCK_OBJECT_ID,
    ]);
  }
  if (state.activeExclusiveHeld) {
    await client.query('SELECT pg_advisory_unlock($1::integer, $2::integer)', [
      TEST_DB_LOCK_CLASS_ID,
      TEST_DB_ACTIVE_LOCK_OBJECT_ID,
    ]);
  }
  if (state.admissionHeld) {
    await client.query('SELECT pg_advisory_unlock($1::integer, $2::integer)', [
      TEST_DB_LOCK_CLASS_ID,
      TEST_DB_ADMISSION_LOCK_OBJECT_ID,
    ]);
  }
}

export default async function globalSetup({
  provide,
}: {
  provide: (key: string, value: unknown) => void;
}): Promise<() => Promise<void>> {
  if (!process.env['TEST_DB_PROFILE']) {
    if (process.env['TEST_DATABASE_URL']) {
      throw new Error('TEST_DATABASE_URL requiere un perfil TEST explícito');
    }
    return async () => {};
  }

  const target = resolveTestDatabaseTarget();
  const expectedSchema = expectedSchemaForProfile(target.profile);
  reportInterruptedFixtureManifests();
  const serviceIdentifier = clusterIdentifier(target.profile, target.ciServiceContainerId);
  if (
    target.expectedSystemIdentifier !== null &&
    serviceIdentifier !== target.expectedSystemIdentifier
  ) {
    throw new Error('La identidad configurada no coincide con el servicio PostgreSQL TEST');
  }

  const runId = randomUUID();
  const client = new Client({
    connectionString: target.url,
    application_name: `storevt-test-control-${runId}`,
    connectionTimeoutMillis: 5_000,
    query_timeout: 5_000,
  });
  let closing = false;
  let abortRequested = false;
  let locks = {
    admissionHeld: false,
    activeExclusiveHeld: false,
    activeSharedHeld: false,
  };
  const abortRun = (): void => {
    if (closing || abortRequested) return;
    abortRequested = true;
    process.stderr.write('Se perdió la conexión de control TEST; se aborta la ejecución.\n');
    process.kill(process.pid, 'SIGTERM');
  };
  client.on('error', abortRun);
  client.on('end', abortRun);

  try {
    await client.connect();
    await acquireRunLock(client, locks);

    const identity = await client.query<TestDatabaseIdentity>(
      `SELECT current_database() AS database,
              current_user AS username,
              current_schema() AS schema,
              current_setting('search_path') AS "searchPath",
              inet_server_addr()::text AS "serverAddress",
              inet_server_port() AS "serverPort",
              version() AS version,
              current_setting('server_version_num')::integer AS "versionNumber",
              (SELECT system_identifier::text FROM pg_control_system()) AS "systemIdentifier"`,
    );
    const server = identity.rows[0];
    if (
      !server ||
      server.database !== target.database ||
      server.username !== target.username ||
      server.schema !== target.schema ||
      !server.searchPath
        .split(',')
        .some((schema) => schema.trim().replaceAll('"', '') === target.schema) ||
      !server.serverAddress ||
      server.serverPort !== 5432 ||
      !server.version.startsWith('PostgreSQL 16.') ||
      server.versionNumber < 160000 ||
      server.versionNumber >= 170000 ||
      !/^\d+$/.test(server.systemIdentifier) ||
      server.systemIdentifier !== serviceIdentifier
    ) {
      throw new Error('La identidad efectiva del servidor PostgreSQL no coincide con TEST aislado');
    }
    const backend = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    const controlBackendPid = backend.rows[0]?.pid;
    if (!controlBackendPid) {
      throw new Error('No se pudo identificar la conexión de control de TEST');
    }

    const schema = await client.query<{
      migrations: string;
      incomplete: string;
      tables: string;
    }>(
      `SELECT
         (SELECT count(*)::text FROM public."_prisma_migrations"
          WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS migrations,
         (SELECT count(*)::text FROM public."_prisma_migrations"
          WHERE finished_at IS NULL AND rolled_back_at IS NULL) AS incomplete,
         (SELECT count(*)::text FROM information_schema.tables
          WHERE table_schema = 'public' AND table_type = 'BASE TABLE') AS tables`,
    );
    const counts = schema.rows[0];
    if (
      !counts ||
      Number(counts.migrations) !== expectedSchema.migrations ||
      Number(counts.incomplete) !== 0 ||
      Number(counts.tables) !== expectedSchema.publicTables
    ) {
      throw new Error(
        `El esquema TEST no coincide con las ${expectedSchema.migrations} migraciones y ${expectedSchema.publicTables} tablas esperadas`,
      );
    }
    const leftovers = await client.query<{ tenants: string; users: string }>(
      `SELECT
         (SELECT count(*)::text FROM public.tenants
          WHERE slug LIKE 'storevt-%') AS tenants,
         (SELECT count(*)::text FROM public.users
          WHERE email ILIKE '%@storevt.test') AS users`,
    );
    const residue = leftovers.rows[0];
    if (residue && (Number(residue.tenants) > 0 || Number(residue.users) > 0)) {
      console.warn(
        `Se conservan posibles residuos TEST anteriores: tenants ${residue.tenants}, usuarios ${residue.users}.`,
      );
    }

    process.env['DATABASE_URL'] = target.url;
    process.env['TEST_DB_GUARD'] = testGuardMarker(target.profile);
    process.env['TEST_DB_RUN_ID'] = runId;
    process.env['TEST_DB_LOCK'] = testDbLockMarker(target.profile, runId);
    provide('testDbRunId', runId);
    provide('testDbIdentity', server);
    provide('testDbControlPid', controlBackendPid);

    return async () => {
      try {
        const remaining = await client.query<{ tenants: string; users: string }>(
          `SELECT
             (SELECT count(*)::text FROM public.tenants
              WHERE slug LIKE 'storevt-' || $1 || '-%') AS tenants,
             (SELECT count(*)::text FROM public.users
              WHERE email ILIKE '%' || $1 || '%') AS users`,
          [runId],
        );
        const currentResidue = remaining.rows[0];
        if (
          currentResidue &&
          (Number(currentResidue.tenants) > 0 || Number(currentResidue.users) > 0)
        ) {
          console.warn(
            `Se conservan residuos del run TEST ${runId}: tenants ${currentResidue.tenants}, usuarios ${currentResidue.users}.`,
          );
        }
      } finally {
        closing = true;
        try {
          await releaseLocks(client, locks);
        } finally {
          await client.end();
        }
      }
    };
  } catch (error) {
    closing = true;
    try {
      await releaseLocks(client, locks);
    } finally {
      await client.end().catch(() => undefined);
    }
    throw error;
  }
}
