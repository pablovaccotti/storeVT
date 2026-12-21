import { randomUUID } from 'node:crypto';
import { Client, type PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';
import { getPrisma } from '../src/lib/prisma.js';
import { getTestDatabaseHarness } from '../src/lib/test-db-harness.js';
import { createOwnedTenantFixture, uniqueTestSlug } from './helpers.js';
import {
  GuardedTestPool,
  TEST_DB_ACTIVE_LOCK_OBJECT_ID,
  TEST_DB_LOCK_CLASS_ID,
} from './test-db-pool.js';

describe('GuardedTestPool con PostgreSQL', () => {
  it('rechaza nuevas sentencias en un cliente ya abierto si la conexión de control pierde el lock', async () => {
    const harness = getTestDatabaseHarness();
    const url = process.env['DATABASE_URL'];
    if (!harness || !url) {
      throw new Error('Falta el harness de la base TEST');
    }
    const db = getPrisma();
    if (!db) {
      throw new Error('Sin conexión a la base de pruebas');
    }

    const control = new Client({ connectionString: url });
    await control.connect();
    const pidResult = await control.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    const controlPid = pidResult.rows[0]?.pid;
    if (!controlPid) {
      throw new Error('No se pudo identificar la conexión de control de prueba');
    }
    await control.query('SELECT pg_advisory_lock_shared($1::integer, $2::integer)', [
      TEST_DB_LOCK_CLASS_ID,
      TEST_DB_ACTIVE_LOCK_OBJECT_ID,
    ]);

    const pool = new GuardedTestPool(url, harness.identity, controlPid);
    let client: PoolClient | undefined;
    let bypassClient: PoolClient | undefined;
    let tenantId: string | undefined;
    try {
      const { tenant } = await createOwnedTenantFixture({
        name: 'Pool guard probe',
        slug: uniqueTestSlug('pool-guard'),
      });
      tenantId = tenant.id;
      client = await pool.connect();
      bypassClient = await pool.connect();
      const read = await client.query<{ id: string }>(
        'SELECT "id" FROM "tenants" WHERE "id" = $1',
        [tenant.id],
      );
      expect(read.rows).toEqual([{ id: tenant.id }]);

      await control.end();

      await expect(client.query('SELECT 1')).rejects.toThrow(
        'La conexión de control TEST perdió su lock de ejecución',
      );

      const probeSlug = uniqueTestSlug('pool-blocked');
      const probeId = randomUUID();
      await expect(
        client.query('INSERT INTO "tenants" ("id", "name", "slug") VALUES ($1, $2, $3)', [
          probeId,
          'Pool blocked write',
          probeSlug,
        ]),
      ).rejects.toThrow();
      expect(await db.tenant.count({ where: { id: probeId } })).toBe(0);

      const bypassId = randomUUID();
      const bypassSlug = uniqueTestSlug('pool-bypass');
      await expect(
        bypassClient.query(
          `BEGIN; INSERT INTO "tenants" ("id", "name", "slug") VALUES ('${bypassId}', 'Pool bypass write', '${bypassSlug}'); COMMIT;`,
        ),
      ).rejects.toThrow('La conexión de control TEST perdió su lock de ejecución');
      expect(await db.tenant.count({ where: { id: bypassId } })).toBe(0);
    } finally {
      await control.end().catch(() => undefined);
      client?.release();
      bypassClient?.release();
      await pool.end().catch(() => undefined);
      // La prueba crea su propio tenant para que la fila exista antes de leerla;
      // se elimina siempre para no dejar residuo en la base TEST.
      if (tenantId) {
        await db.tenant.deleteMany({ where: { id: tenantId } }).catch(() => undefined);
      }
    }
  });
});
