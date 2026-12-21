import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrisma } from '../src/lib/prisma.js';
import { hashAbandonToken } from '../src/modules/identity/tokens.js';
import { cartDeps, generateAbandonToken } from '../src/modules/storefront/cart-service.js';
import { recoverCart } from '../src/modules/storefront/recovery-service.js';
import { createOwnedTenantFixture, requireTestDb, uniqueEmail, uniqueTestSlug } from './helpers.js';
import { createIndependentTestClient } from './test-fixtures.js';

const clients: PrismaClient[] = [];
const pools: Pool[] = [];

function independentClient(): PrismaClient {
  const { client, pool } = createIndependentTestClient();
  pools.push(pool);
  clients.push(client);
  return client;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForAdvisoryLockWait(observer: PrismaClient): Promise<boolean> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const rows = await observer.$queryRaw<Array<{ waiting: number }>>`
      SELECT count(*)::integer AS waiting
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND usename = current_user
        AND wait_event_type = 'Lock'
        AND query ILIKE '%pg_advisory_xact_lock%'
        AND pid <> pg_backend_pid()
    `;
    if ((rows[0]?.waiting ?? 0) > 0) {
      return true;
    }
    await sleep(20);
  }
  return false;
}

describe('consumo de tokens con PostgreSQL', () => {
  beforeAll(async () => {
    await requireTestDb();
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.$disconnect()));
    await Promise.all(pools.map((pool) => pool.end()));
  });

  async function fixture() {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const { tenant } = await createOwnedTenantFixture({
      name: 'Tokens PostgreSQL',
      slug: uniqueTestSlug('recovery-token'),
    });
    const store = await db.store.create({
      data: { tenantId: tenant.id, name: 'Tokens', slug: `tokens-${randomUUID()}` },
    });
    const cart = await db.cart.create({
      data: {
        tenantId: tenant.id,
        storeId: store.id,
        ownerKey: `g:${randomUUID()}`,
        status: 'ABANDONED',
      },
    });
    const token = await generateAbandonToken(cartDeps(), cart.id, tenant.id);
    return { tenant, store, cart, token };
  }

  it('consume un token válido una sola vez y distingue usado, inválido y fuera de alcance', async () => {
    const data = await fixture();

    await expect(recoverCart(cartDeps(), data.store, data.token, null)).resolves.toMatchObject({
      result: 'SUCCESS',
      cart: { status: 'ACTIVE' },
    });
    await expect(recoverCart(cartDeps(), data.store, data.token, null)).resolves.toEqual({
      result: 'USED',
    });
    await expect(
      recoverCart(cartDeps(), data.store, `invalid-${randomUUID()}`, null),
    ).resolves.toEqual({ result: 'INVALID' });
    await expect(
      recoverCart(
        cartDeps(),
        { id: `other-${randomUUID()}`, tenantId: data.tenant.id },
        data.token,
        null,
      ),
    ).resolves.toEqual({ result: 'INVALID' });
  });

  it('revalida vencimiento después de esperar el lock de carrito', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture();
    const blocker = independentClient();
    const observer = independentClient();
    const locked = deferred<void>();
    const release = deferred<void>();
    const blockerTransaction = blocker.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(hashtext(${data.cart.id}), hashtext(${data.tenant.id})) IS NULL AS "locked"
      `;
      locked.resolve();
      await release.promise;
    });
    await locked.promise;

    let recover: ReturnType<typeof recoverCart> | null = null;
    try {
      recover = recoverCart(cartDeps(), data.store, data.token, null);
      expect(await waitForAdvisoryLockWait(observer)).toBe(true);
      await db.abandonToken.update({
        where: { tokenHash: hashAbandonToken(data.token) },
        data: { expiresAt: new Date(Date.now() - 1_000) },
      });
    } finally {
      release.resolve();
    }
    await blockerTransaction;
    await expect(recover).resolves.toEqual({ result: 'EXPIRED' });
    expect(
      await db.abandonToken.findUniqueOrThrow({
        where: { tokenHash: hashAbandonToken(data.token) },
      }),
    ).toMatchObject({ used: false });
    expect(await db.cart.findUniqueOrThrow({ where: { id: data.cart.id } })).toMatchObject({
      status: 'ABANDONED',
    });
  });

  it('dos consumos concurrentes del mismo token solo reactivan una vez', async () => {
    const data = await fixture();
    const outcomes = await Promise.all([
      recoverCart(cartDeps(), data.store, data.token, null),
      recoverCart(cartDeps(), data.store, data.token, null),
    ]);

    expect(outcomes.filter((outcome) => outcome.result === 'SUCCESS')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.result === 'USED')).toHaveLength(1);
  });

  it('revierte el claim del token si el cambio de dueño colisiona al actualizar el carrito', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture();
    const user = await db.user.create({
      data: { email: uniqueEmail('token-owner-collision'), passwordHash: 'hash-de-prueba' },
    });
    const blocker = independentClient();
    const observer = independentClient();
    const locked = deferred<void>();
    const release = deferred<void>();
    const blockerTransaction = blocker.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT pg_advisory_xact_lock(hashtext(${data.cart.id}), hashtext(${data.tenant.id})) IS NULL AS "locked"
      `;
      locked.resolve();
      await release.promise;
    });
    await locked.promise;

    let recover: ReturnType<typeof recoverCart> | null = null;
    try {
      recover = recoverCart(cartDeps(), data.store, data.token, user.id);
      expect(await waitForAdvisoryLockWait(observer)).toBe(true);
      await db.cart.create({
        data: {
          tenantId: data.tenant.id,
          storeId: data.store.id,
          ownerUserId: user.id,
          ownerKey: `u:${user.id}`,
          status: 'ACTIVE',
        },
      });
    } finally {
      release.resolve();
    }
    await blockerTransaction;
    await expect(recover).resolves.toEqual({ result: 'UNAVAILABLE' });
    expect(
      await db.abandonToken.findUniqueOrThrow({
        where: { tokenHash: hashAbandonToken(data.token) },
      }),
    ).toMatchObject({ used: false });
    expect(await db.cart.findUniqueOrThrow({ where: { id: data.cart.id } })).toMatchObject({
      status: 'ABANDONED',
      ownerUserId: null,
    });
  });
});
