import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrisma } from '../src/lib/prisma.js';
import {
  cleanIdentityTables,
  createOwnedTenantFixture,
  requireTestDb,
  testRunId,
  uniqueEmail,
  uniqueTestSlug,
} from './helpers.js';
import { createIndependentTestClient, createIndependentTestPool } from './test-fixtures.js';
import { createIdentityRepository } from '../src/modules/identity/repository.js';
import { createNotificationDispatchRepository } from '../src/modules/abandoned/notification-dispatch-repository.js';
import { createRecoveryRepository } from '../src/modules/abandoned/recovery-repository.js';
import type { RecoveryNotificationTarget } from '../src/modules/abandoned/notification-dispatch.js';
import type { EmailSendResult } from '../src/modules/notifications/email-port.js';

// Estas pruebas requieren PostgreSQL con la migración de recuperación aplicada.
// No se ejecutan sin autorización ni se conectan a DEV/TEST desde esta sesión.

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

describe('despacho de recuperación con PostgreSQL', () => {
  beforeAll(async () => {
    await requireTestDb();
    await cleanIdentityTables();
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.$disconnect()));
    // `$disconnect` no siempre cierra un pool externo; se libera explícitamente
    // para que la suite no quede con handles abiertos.
    await Promise.all(pools.map((pool) => pool.end().catch(() => undefined)));
    await cleanIdentityTables();
  });

  async function fixture(suffix: string, optedIn = true) {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const fixtureKey = `${testRunId()}-${suffix}`;
    const { tenant } = await createOwnedTenantFixture({
      name: `Tenant ${suffix}`,
      slug: uniqueTestSlug(`dispatch-${suffix}`),
    });
    const store = await db.store.create({
      data: { tenantId: tenant.id, name: `Store ${suffix}`, slug: `store-${suffix}` },
    });
    const cart = await db.cart.create({
      data: {
        tenantId: tenant.id,
        storeId: store.id,
        ownerKey: `g:${fixtureKey}`,
        status: 'ABANDONED',
      },
    });
    const checkout = await db.checkoutSession.create({
      data: {
        tenantId: tenant.id,
        storeId: store.id,
        cartId: cart.id,
        ownerKey: `g:${fixtureKey}`,
        tokenHash: `checkout-${fixtureKey}`,
        expiresAt: new Date(Date.now() + 86_400_000),
        contactJson: {
          name: 'Ana',
          email: `ana-${fixtureKey}@example.test`,
          phone: '1100000000',
          recoveryOptIn: optedIn,
        },
      },
    });
    const attempt = await db.recoveryAttempt.create({
      data: {
        tenantId: tenant.id,
        cartId: cart.id,
        origin: 'MANUAL',
        status: 'PENDING',
        result: 'PENDING_PROVIDER',
      },
    });
    const notification = await db.notificationLog.create({
      data: {
        tenantId: tenant.id,
        cartId: cart.id,
        attemptId: attempt.id,
        type: 'RECOVERY_EMAIL',
        status: 'PENDING',
        provider: 'none',
        errorCode: 'NO_PROVIDER',
      },
    });
    return {
      tenant,
      store,
      cart,
      checkout,
      attempt,
      notification,
      target: {
        id: notification.id,
        tenantId: tenant.id,
        storeId: store.id,
        cartId: cart.id,
        attemptId: attempt.id,
      },
    };
  }

  it('revierte Attempt y NotificationLog ante fallo posterior a ambas escrituras reales', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const fixtureKey = `${testRunId()}-rollback-${randomUUID()}`;
    const { tenant } = await createOwnedTenantFixture({
      name: 'Rollback transaccional',
      slug: uniqueTestSlug('recovery-rollback'),
    });
    const store = await db.store.create({
      data: { tenantId: tenant.id, name: 'Rollback', slug: `rollback-${randomUUID()}` },
    });
    const cart = await db.cart.create({
      data: {
        tenantId: tenant.id,
        storeId: store.id,
        ownerKey: `g:${fixtureKey}`,
        status: 'ABANDONED',
      },
    });
    await db.checkoutSession.create({
      data: {
        tenantId: tenant.id,
        storeId: store.id,
        cartId: cart.id,
        ownerKey: `g:${fixtureKey}`,
        tokenHash: `checkout-${fixtureKey}`,
        expiresAt: new Date(Date.now() + 86_400_000),
        contactJson: {
          name: 'Prueba',
          email: `rollback-${fixtureKey}@example.test`,
          phone: '1100000000',
          recoveryOptIn: true,
        },
      },
    });
    const actor = await db.user.create({
      data: { email: uniqueEmail('recovery-rollback-actor'), passwordHash: 'hash-de-prueba' },
    });

    const sentinel = new Error('rollback sentinel after notification create');
    let injected = false;
    const repositoryClient = independentClient().$extends({
      query: {
        $allModels: {
          async $allOperations({ model, operation, args, query }) {
            const result = await query(args);
            const data = (args as { data?: { cartId?: string } }).data;
            if (model === 'NotificationLog' && operation === 'create' && data?.cartId === cart.id) {
              injected = true;
              throw sentinel;
            }
            return result;
          },
        },
      },
    });
    const repository = createRecoveryRepository(repositoryClient as PrismaClient);

    await expect(
      repository.createAttempt({
        tenantId: tenant.id,
        storeId: store.id,
        cartId: cart.id,
        actorUserId: actor.id,
        origin: 'MANUAL',
      }),
    ).rejects.toBe(sentinel);
    expect(injected).toBe(true);

    const verifier = independentClient();
    expect(
      await verifier.recoveryAttempt.count({ where: { tenantId: tenant.id, cartId: cart.id } }),
    ).toBe(0);
    expect(
      await verifier.notificationLog.count({ where: { tenantId: tenant.id, cartId: cart.id } }),
    ).toBe(0);
  });

  function revokeContact(
    client: PrismaClient,
    data: Awaited<ReturnType<typeof fixture>>,
    optedIn = false,
  ) {
    return client.checkoutSession.updateMany({
      where: {
        tenantId: data.tenant.id,
        storeId: data.store.id,
        cartId: data.cart.id,
      },
      data: {
        contactJson: {
          name: 'Ana',
          email: 'ana-revocada@example.test',
          phone: '1100000000',
          recoveryOptIn: optedIn,
        },
      },
    });
  }

  function historicalSession(
    client: PrismaClient,
    data: Awaited<ReturnType<typeof fixture>>,
    suffix: string,
    status: 'EXPIRED' | 'CANCELLED' | 'COMPLETED',
    optedIn: boolean,
  ) {
    return client.checkoutSession.create({
      data: {
        tenantId: data.tenant.id,
        storeId: data.store.id,
        cartId: data.cart.id,
        ownerKey: `g:${suffix}`,
        tokenHash: `historical-${suffix}`,
        status,
        expiresAt: new Date(Date.now() - 86_400_000),
        contactJson: {
          name: 'Ana',
          email: `historica-${suffix}@example.test`,
          phone: '1100000000',
          recoveryOptIn: optedIn,
        },
      },
    });
  }

  async function markAmbiguous(
    repo: ReturnType<typeof createNotificationDispatchRepository>,
    target: RecoveryNotificationTarget,
  ) {
    const now = new Date();
    await repo.claimWithConsent(target, new Date(now.getTime() - 120_000), 60_000);
    await repo.recoverExpiredSending(target, now);
  }

  it('usa solo la sesión ACTIVE e ignora una histórica más reciente', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('active-canonical', true);
    // La histórica se crea después y tiene un `updatedAt` mayor: no debe
    // prevalecer por fecha ni por ser la última fila.
    await historicalSession(db, data, 'active-canonical-old', 'EXPIRED', false);

    const repo = createNotificationDispatchRepository(independentClient());
    await expect(repo.claimWithConsent(data.target, new Date(), 60_000)).resolves.toBe('GRANTED');

    const send = vi.fn(async (): Promise<EmailSendResult> => ({
      status: 'SENT_CONFIRMED',
      provider: 'test',
      externalId: 'ext-active',
    }));
    await expect(repo.runAuthorizedSend(data.target, send, { timeoutMs: 1_000 })).resolves.toEqual({
      kind: 'SENT',
      provider: 'test',
      externalId: 'ext-active',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('si no hay sesión ACTIVE falla cerrado aunque exista una histórica con consentimiento', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('no-active', true);
    await db.checkoutSession.update({
      where: { id: data.checkout.id },
      data: { status: 'EXPIRED' },
    });
    await historicalSession(db, data, 'no-active-old', 'CANCELLED', true);

    const repo = createNotificationDispatchRepository(independentClient());
    await expect(repo.claimWithConsent(data.target, new Date(), 60_000)).resolves.toBe('MISSING');

    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'BLOCKED', errorCode: 'NO_CONSENT' });
    expect(
      await db.recoveryAttempt.findUniqueOrThrow({ where: { id: data.attempt.id } }),
    ).toMatchObject({ status: 'BLOCKED', result: 'NO_CONSENT' });
  });

  it('una revocación sobre una sesión histórica no bloquea el despacho', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('historical-revoke', true);
    const old = await historicalSession(db, data, 'historical-revoke-old', 'EXPIRED', true);
    // Revocar la histórica no cambia la ACTIVE.
    await db.checkoutSession.update({
      where: { id: old.id },
      data: {
        contactJson: {
          name: 'Ana',
          email: 'historica-revocada@example.test',
          phone: '1100000000',
          recoveryOptIn: false,
        },
      },
    });

    const repo = createNotificationDispatchRepository(independentClient());
    await expect(repo.claimWithConsent(data.target, new Date(), 60_000)).resolves.toBe('GRANTED');
    const send = vi.fn(async (): Promise<EmailSendResult> => ({
      status: 'SENT_CONFIRMED',
      provider: 'test',
      externalId: 'ext-historical',
    }));
    await expect(
      repo.runAuthorizedSend(data.target, send, { timeoutMs: 1_000 }),
    ).resolves.toMatchObject({ kind: 'SENT' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('un target de otra tienda no encuentra una ACTIVE y no autoriza', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('other-store', true);
    const repo = createNotificationDispatchRepository(independentClient());

    await expect(
      repo.claimWithConsent({ ...data.target, storeId: 'store-ajeno' }, new Date(), 60_000),
    ).resolves.toBe('MISSING');
    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'BLOCKED', errorCode: 'NO_CONSENT' });
  });

  it('la base impide dos sesiones ACTIVE para el mismo carrito', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('two-active');

    await expect(
      db.checkoutSession.create({
        data: {
          tenantId: data.tenant.id,
          storeId: data.store.id,
          cartId: data.cart.id,
          ownerKey: 'g:two-active-2',
          tokenHash: 'checkout-two-active-2',
          expiresAt: new Date(Date.now() + 86_400_000),
          contactJson: { recoveryOptIn: true },
        },
      }),
    ).rejects.toBeDefined();
  });

  it('dos conexiones solo permiten reclamar una notificación', async () => {
    const data = await fixture('concurrent');
    const repoA = createNotificationDispatchRepository(independentClient());
    const repoB = createNotificationDispatchRepository(independentClient());
    const now = new Date();

    const outcomes = await Promise.all([
      repoA.claimWithConsent(data.target, now, 60_000),
      repoB.claimWithConsent(data.target, now, 60_000),
    ]);
    expect(outcomes.filter((outcome) => outcome === 'GRANTED')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome === 'SKIPPED')).toHaveLength(1);
  });

  it('revocación confirmada antes del claim bloquea sin invocar al proveedor', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('consent-before');
    await revokeContact(db, data);

    const repo = createNotificationDispatchRepository(independentClient());
    const send = vi.fn();
    await expect(repo.claimWithConsent(data.target, new Date(), 60_000)).resolves.toBe('MISSING');

    const notification = await db.notificationLog.findUniqueOrThrow({
      where: { id: data.notification.id },
    });
    expect(notification).toMatchObject({ status: 'BLOCKED', errorCode: 'NO_CONSENT' });
    expect(
      await db.recoveryAttempt.findUniqueOrThrow({ where: { id: data.attempt.id } }),
    ).toMatchObject({ status: 'BLOCKED', result: 'NO_CONSENT' });
    expect(send).not.toHaveBeenCalled();
  });

  it('si la revocación tiene el lock, el despacho espera y luego se bloquea', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('revocation-waits');
    const repo = createNotificationDispatchRepository(independentClient());
    const revoker = independentClient();

    // Claim previo: el lock de autorización se prueba por separado.
    await expect(repo.claimWithConsent(data.target, new Date(), 60_000)).resolves.toBe('GRANTED');

    const revocationHoldsLock = deferred<void>();
    const releaseRevocation = deferred<void>();
    const revocation = revoker.$transaction(async (tx) => {
      await tx.checkoutSession.updateMany({
        where: {
          tenantId: data.tenant.id,
          storeId: data.store.id,
          cartId: data.cart.id,
        },
        data: {
          contactJson: {
            name: 'Ana',
            email: 'ana-revocada@example.test',
            phone: '1100000000',
            recoveryOptIn: false,
          },
        },
      });
      revocationHoldsLock.resolve();
      await releaseRevocation.promise;
    });

    await revocationHoldsLock.promise;
    const send = vi.fn();
    const dispatch = repo.runAuthorizedSend(data.target, send, { timeoutMs: 5_000 });

    // El despacho no puede adquirir el lock mientras la revocación no confirme.
    await expect(
      Promise.race([dispatch.then(() => 'done'), sleep(100).then(() => 'waiting')]),
    ).resolves.toBe('waiting');

    releaseRevocation.resolve();
    await revocation;
    await expect(dispatch).resolves.toEqual({ kind: 'BLOCKED' });

    expect(send).not.toHaveBeenCalled();
    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'BLOCKED', errorCode: 'NO_CONSENT' });
  });

  it('si el despacho autoriza primero, la revocación espera y no cancela el envío', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('dispatch-first');
    const repo = createNotificationDispatchRepository(independentClient());
    const revoker = independentClient();

    await expect(repo.claimWithConsent(data.target, new Date(), 60_000)).resolves.toBe('GRANTED');

    const sendStarted = deferred<void>();
    const releaseSend = deferred<void>();
    const send = vi.fn(async (): Promise<EmailSendResult> => {
      sendStarted.resolve();
      await releaseSend.promise;
      return { status: 'SENT_CONFIRMED', provider: 'test', externalId: 'ext-1' };
    });

    const dispatch = repo.runAuthorizedSend(data.target, send, { timeoutMs: 5_000 });
    await sendStarted.promise;

    const revocation = revokeContact(revoker, data);
    // La revocación no puede confirmar mientras el despacho mantiene el lock.
    await expect(
      Promise.race([revocation.then(() => 'done'), sleep(100).then(() => 'waiting')]),
    ).resolves.toBe('waiting');

    releaseSend.resolve();
    await expect(dispatch).resolves.toEqual({
      kind: 'SENT',
      provider: 'test',
      externalId: 'ext-1',
    });
    await revocation;

    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'SENT', externalId: 'ext-1' });
    expect(
      await db.recoveryAttempt.findUniqueOrThrow({ where: { id: data.attempt.id } }),
    ).toMatchObject({ status: 'SENT', result: 'SENT' });
    // La revocación se aplicó después: no hay cancelación retroactiva.
    const contact = await db.checkoutSession.findFirstOrThrow({
      where: { tenantId: data.tenant.id, cartId: data.cart.id },
      select: { contactJson: true },
    });
    expect(contact.contactJson).toMatchObject({ recoveryOptIn: false });
  });

  it('un timeout del proveedor deja AMBIGUOUS y no permite reenvío automático', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('timeout');
    const repo = createNotificationDispatchRepository(independentClient());
    await expect(repo.claimWithConsent(data.target, new Date(), 60_000)).resolves.toBe('GRANTED');

    const send = vi.fn(() => new Promise<EmailSendResult>(() => undefined));
    await expect(repo.runAuthorizedSend(data.target, send, { timeoutMs: 5 })).resolves.toEqual({
      kind: 'AMBIGUOUS',
      provider: 'unknown',
      errorCode: 'TIMEOUT',
    });

    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'AMBIGUOUS', errorCode: 'TIMEOUT' });
    expect(
      await db.recoveryAttempt.findUniqueOrThrow({ where: { id: data.attempt.id } }),
    ).toMatchObject({ status: 'PENDING', result: 'PENDING_PROVIDER' });
    await expect(repo.claimWithConsent(data.target, new Date(), 60_000)).resolves.toBe('SKIPPED');
  });

  it('si el proveedor ignora AbortSignal y confirma tarde, el resultado inicial sigue AMBIGUOUS', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('late-signal');
    const repo = createNotificationDispatchRepository(independentClient());
    await expect(repo.claimWithConsent(data.target, new Date(), 60_000)).resolves.toBe('GRANTED');

    const send = vi.fn(
      () =>
        new Promise<EmailSendResult>((resolve) => {
          // Ignora por completo la señal de abort y responde después del timeout.
          setTimeout(
            () =>
              resolve({
                status: 'SENT_CONFIRMED',
                provider: 'late',
                externalId: 'late-1',
              }),
            100,
          );
        }),
    );

    await expect(repo.runAuthorizedSend(data.target, send, { timeoutMs: 5 })).resolves.toEqual({
      kind: 'AMBIGUOUS',
      provider: 'unknown',
      errorCode: 'TIMEOUT',
    });

    // La promesa tardía no puede sobrescribir el estado terminal ni provocar
    // un segundo envío.
    await sleep(150);
    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'AMBIGUOUS', errorCode: 'TIMEOUT', externalId: null });
    expect(
      await db.recoveryAttempt.findUniqueOrThrow({ where: { id: data.attempt.id } }),
    ).toMatchObject({ status: 'PENDING', result: 'PENDING_PROVIDER' });
    await expect(repo.claimWithConsent(data.target, new Date(), 60_000)).resolves.toBe('SKIPPED');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('dos conexiones resuelven el mismo AMBIGUOUS: una gana y la otra detecta el estado final', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('resolve-race');
    const first = createNotificationDispatchRepository(independentClient());
    const second = createNotificationDispatchRepository(independentClient());
    await markAmbiguous(first, data.target);

    const outcomes = await Promise.all([
      first.resolveAmbiguous(data.target, {
        kind: 'SENT',
        provider: 'test',
        externalId: 'ext-race',
      }),
      second.resolveAmbiguous(data.target, {
        kind: 'REJECTED',
        provider: 'test',
        errorCode: 'INVALID_RECIPIENT',
      }),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'RESOLVED')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === 'ALREADY_RESOLVED')).toHaveLength(1);

    const notification = await db.notificationLog.findUniqueOrThrow({
      where: { id: data.notification.id },
    });
    const attempt = await db.recoveryAttempt.findUniqueOrThrow({ where: { id: data.attempt.id } });
    expect(['SENT', 'FAILED']).toContain(notification.status);
    expect(notification.resolutionOutcome).toBe(notification.status);
    expect(notification.resolvedAt).toBeInstanceOf(Date);
    expect(attempt.status).toBe(notification.status);
    expect(attempt.result).toBe(notification.status);
  });

  it('dos conexiones resuelven manualmente el mismo AMBIGUOUS: una gana y solo la ganadora audita', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('manual-race');
    const actor = await db.user.create({
      data: { email: uniqueEmail('manual-race'), passwordHash: 'hash-de-prueba' },
    });
    await db.notificationLog.update({
      where: { id: data.notification.id },
      data: { status: 'AMBIGUOUS', errorCode: 'TIMEOUT', externalId: null },
    });

    const first = createRecoveryRepository(independentClient());
    const second = createRecoveryRepository(independentClient());
    const input = {
      tenantId: data.tenant.id,
      storeId: data.store.id,
      cartId: data.cart.id,
      attemptId: data.attempt.id,
      notificationId: data.notification.id,
      actorUserId: actor.id,
      reason: 'El proveedor confirmó que no aceptó el mensaje',
      ipAddress: '127.0.0.1',
    };

    const outcomes = await Promise.all([
      first.resolveAmbiguousNotification(input),
      second.resolveAmbiguousNotification(input),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'RESOLVED')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === 'ALREADY_RESOLVED')).toHaveLength(1);

    // La resolución y la auditoría se confirman juntas, una sola vez.
    const notification = await db.notificationLog.findUniqueOrThrow({
      where: { id: data.notification.id },
    });
    expect(notification).toMatchObject({
      status: 'FAILED',
      errorCode: 'MANUAL_CONFIRMED_NOT_SENT',
      resolutionOutcome: 'FAILED',
      resolutionActorUserId: actor.id,
      resolutionReason: input.reason,
    });
    expect(notification.resolvedAt).toBeInstanceOf(Date);
    expect(
      await db.recoveryAttempt.findUniqueOrThrow({ where: { id: data.attempt.id } }),
    ).toMatchObject({ status: 'FAILED', result: 'FAILED' });

    const audits = await db.auditLog.findMany({
      where: {
        action: 'cart.recovery_notification_resolved',
        entityId: data.notification.id,
      },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: actor.id,
      tenantId: data.tenant.id,
      entity: 'NotificationLog',
    });
  });

  it('un fallo real de AuditLog revierte notificación, intento y auditoría', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('audit-rollback');
    const actor = await db.user.create({
      data: { email: uniqueEmail('audit-rollback'), passwordHash: 'hash-de-prueba' },
    });
    const repo = createNotificationDispatchRepository(independentClient());
    const identity = createIdentityRepository(db);
    await markAmbiguous(repo, data.target);

    const insideTransaction: Array<{ notificationStatus: string; attemptStatus: string }> = [];
    let failure: unknown;
    try {
      await repo.resolveAmbiguousManually(
        data.target,
        {
          actorUserId: actor.id,
          reason: 'El proveedor confirmó que no aceptó el mensaje',
        },
        async (tx, resolution) => {
          // Las actualizaciones de notificación e intento ya ocurrieron en
          // esta misma transacción; se verifica antes de forzar el fallo.
          const notification = await tx.notificationLog.findUniqueOrThrow({
            where: { id: data.notification.id },
            select: { status: true },
          });
          const attempt = await tx.recoveryAttempt.findUniqueOrThrow({
            where: { id: data.attempt.id },
            select: { status: true },
          });
          insideTransaction.push({
            notificationStatus: notification.status,
            attemptStatus: attempt.status,
          });

          // Tenant inexistente: viola solo la FK de `audit_log`; la
          // notificación y el intento usan el tenant real ya actualizado.
          await identity.insertAuditTx(tx, {
            action: 'cart.recovery_notification_resolved',
            actorUserId: actor.id,
            tenantId: 'tenant-inexistente-audit-rollback',
            entity: 'NotificationLog',
            entityId: data.notification.id,
            metadata: { resolvedAt: resolution.resolvedAt.toISOString() },
            ipAddress: '127.0.0.1',
          });
        },
      );
    } catch (err) {
      failure = err;
    }

    expect(failure).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    const knownFailure = failure as Prisma.PrismaClientKnownRequestError;
    expect(knownFailure.code).toBe('P2003');
    // El actor es real y el único FK inválido es el tenant de `audit_log`.
    // Prisma 7.10 con el adapter de pg conserva el nombre de la constraint en
    // `meta.field_name` y también en el mensaje; se acepta cualquiera de los
    // dos para no acoplar la prueba a una sola representación.
    const failureDetail = `${JSON.stringify(knownFailure.meta ?? {})} ${knownFailure.message}`;
    expect(failureDetail).toContain('audit_log_tenantId_fkey');
    expect(insideTransaction).toEqual([{ notificationStatus: 'FAILED', attemptStatus: 'FAILED' }]);

    // Otra conexión observa el rollback completo de las tres escrituras.
    const notification = await db.notificationLog.findUniqueOrThrow({
      where: { id: data.notification.id },
    });
    expect(notification).toMatchObject({
      status: 'AMBIGUOUS',
      errorCode: 'SEND_LEASE_EXPIRED',
      resolutionOutcome: null,
      resolutionReason: null,
      resolutionActorUserId: null,
      resolvedAt: null,
    });
    expect(
      await db.recoveryAttempt.findUniqueOrThrow({ where: { id: data.attempt.id } }),
    ).toMatchObject({ status: 'PENDING', result: 'PENDING_PROVIDER' });
    expect(
      await db.auditLog.count({
        where: {
          action: 'cart.recovery_notification_resolved',
          entityId: data.notification.id,
        },
      }),
    ).toBe(0);
  });

  it('un intento que ya no está PENDING devuelve CONFLICT sin escribir ni auditar', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('attempt-conflict');
    const actor = await db.user.create({
      data: { email: uniqueEmail('attempt-conflict'), passwordHash: 'hash-de-prueba' },
    });
    const setup = createNotificationDispatchRepository(independentClient());
    await markAmbiguous(setup, data.target);
    await db.recoveryAttempt.update({
      where: { id: data.attempt.id },
      data: { status: 'FAILED', result: 'FAILED' },
    });

    const repo = createRecoveryRepository(independentClient());
    const outcome = await repo.resolveAmbiguousNotification({
      tenantId: data.tenant.id,
      storeId: data.store.id,
      cartId: data.cart.id,
      attemptId: data.attempt.id,
      notificationId: data.notification.id,
      actorUserId: actor.id,
      reason: 'El proveedor confirmó que no aceptó el mensaje',
      ipAddress: '127.0.0.1',
    });

    expect(outcome).toEqual({ status: 'CONFLICT' });

    // El UPDATE de la notificación se revirtió junto con la transacción; el
    // intento conserva su estado previo y no se escribió auditoría.
    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({
      status: 'AMBIGUOUS',
      errorCode: 'SEND_LEASE_EXPIRED',
      resolutionOutcome: null,
      resolutionReason: null,
      resolutionActorUserId: null,
      resolvedAt: null,
    });
    expect(
      await db.recoveryAttempt.findUniqueOrThrow({ where: { id: data.attempt.id } }),
    ).toMatchObject({ status: 'FAILED', result: 'FAILED' });
    expect(
      await db.auditLog.count({
        where: {
          action: 'cart.recovery_notification_resolved',
          entityId: data.notification.id,
        },
      }),
    ).toBe(0);
  });

  it('la resolución manual revalida la tienda del carrito dentro de la transacción', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('store-revalidation');
    const actor = await db.user.create({
      data: { email: uniqueEmail('store-revalidation'), passwordHash: 'hash-de-prueba' },
    });
    const otherStore = await db.store.create({
      data: {
        tenantId: data.tenant.id,
        name: 'Otra tienda',
        slug: 'store-revalidation-2',
      },
    });
    const setup = createNotificationDispatchRepository(independentClient());
    await markAmbiguous(setup, data.target);
    // El carrito deja de pertenecer a la tienda del target. La validación del
    // servicio ya no lo vería, así que se prueba el repositorio directamente
    // para verificar la comprobación intra-transaccional.
    await db.cart.update({
      where: { id: data.cart.id },
      data: { storeId: otherStore.id },
    });

    const repo = createRecoveryRepository(independentClient());
    await expect(
      repo.resolveAmbiguousNotification({
        tenantId: data.tenant.id,
        storeId: data.store.id,
        cartId: data.cart.id,
        attemptId: data.attempt.id,
        notificationId: data.notification.id,
        actorUserId: actor.id,
        reason: 'El proveedor confirmó que no aceptó el mensaje',
        ipAddress: '127.0.0.1',
      }),
    ).resolves.toEqual({ status: 'NOT_FOUND' });

    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'AMBIGUOUS', resolutionOutcome: null });
    expect(
      await db.auditLog.count({
        where: {
          action: 'cart.recovery_notification_resolved',
          entityId: data.notification.id,
        },
      }),
    ).toBe(0);
  });

  it('la resolución manual mantiene FOR SHARE y bloquea un UPDATE concurrente de tienda', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('lock-cart-share-update');
    const actor = await db.user.create({
      data: { email: uniqueEmail('lock-cart-share-update'), passwordHash: 'hash-de-prueba' },
    });
    const setup = createNotificationDispatchRepository(independentClient());
    await markAmbiguous(setup, data.target);

    const otherStore = await db.store.create({
      data: {
        tenantId: data.tenant.id,
        name: 'Otra tienda lock update',
        slug: 'store-lock-cart-share-update-2',
      },
    });

    const repo = createNotificationDispatchRepository(independentClient());
    const identity = createIdentityRepository(db);
    const insideTransaction: Array<{ notificationStatus: string; attemptStatus: string }> = [];
    const entered = deferred<void>();
    const release = deferred<void>();

    const pending = repo.resolveAmbiguousManually(
      data.target,
      {
        actorUserId: actor.id,
        reason: 'El proveedor confirmó que no aceptó el mensaje',
      },
      async (tx, resolution) => {
        // A esta altura `lockCartScope` ya tomó FOR SHARE y los UPDATE de
        // NotificationLog/RecoveryAttempt ya se ejecutaron, pero la transacción
        // sigue abierta. Se verifica el estado intra-transacción y se mantiene
        // el lock hasta que la prueba libere explícitamente.
        const notification = await tx.notificationLog.findUniqueOrThrow({
          where: { id: data.notification.id },
          select: { status: true },
        });
        const attempt = await tx.recoveryAttempt.findUniqueOrThrow({
          where: { id: data.attempt.id },
          select: { status: true },
        });
        insideTransaction.push({
          notificationStatus: notification.status,
          attemptStatus: attempt.status,
        });

        entered.resolve();
        await release.promise;

        await identity.insertAuditTx(tx, {
          action: 'cart.recovery_notification_resolved',
          actorUserId: actor.id,
          tenantId: data.tenant.id,
          entity: 'NotificationLog',
          entityId: data.notification.id,
          metadata: { resolvedAt: resolution.resolvedAt.toISOString() },
          ipAddress: '127.0.0.1',
        });
      },
    );

    await entered.promise;

    // La transacción todavía no confirmó: otra conexión ve los estados previos.
    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'AMBIGUOUS', resolutionOutcome: null });
    expect(
      await db.recoveryAttempt.findUniqueOrThrow({ where: { id: data.attempt.id } }),
    ).toMatchObject({ status: 'PENDING', result: 'PENDING_PROVIDER' });

    const pool = createIndependentTestPool();
    const client = await pool.connect();
    try {
      await client.query("SET lock_timeout = '250ms'");
      await expect(
        client.query('UPDATE "carts" SET "storeId" = $1 WHERE "id" = $2', [
          otherStore.id,
          data.cart.id,
        ]),
      ).rejects.toMatchObject({ code: '55P03' });

      // El carrito conserva su tienda mientras el FOR SHARE sigue vigente.
      expect((await db.cart.findUniqueOrThrow({ where: { id: data.cart.id } })).storeId).toBe(
        data.store.id,
      );
    } finally {
      client.release();
      await pool.end();
      release.resolve();
    }

    await expect(pending).resolves.toMatchObject({ status: 'RESOLVED', outcome: 'FAILED' });
    expect(insideTransaction).toEqual([{ notificationStatus: 'FAILED', attemptStatus: 'FAILED' }]);

    // Liberada la transacción, la misma operación competidora se completa.
    await expect(
      db.cart.update({ where: { id: data.cart.id }, data: { storeId: otherStore.id } }),
    ).resolves.toMatchObject({ storeId: otherStore.id });

    expect(
      await db.auditLog.count({
        where: {
          action: 'cart.recovery_notification_resolved',
          entityId: data.notification.id,
        },
      }),
    ).toBe(1);
  });

  it('la resolución manual mantiene FOR SHARE y bloquea un DELETE concurrente del carrito', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('lock-cart-share-delete');
    const actor = await db.user.create({
      data: { email: uniqueEmail('lock-cart-share-delete'), passwordHash: 'hash-de-prueba' },
    });
    const setup = createNotificationDispatchRepository(independentClient());
    await markAmbiguous(setup, data.target);

    const repo = createNotificationDispatchRepository(independentClient());
    const identity = createIdentityRepository(db);
    const insideTransaction: Array<{ notificationStatus: string; attemptStatus: string }> = [];
    const entered = deferred<void>();
    const release = deferred<void>();

    const pending = repo.resolveAmbiguousManually(
      data.target,
      {
        actorUserId: actor.id,
        reason: 'El proveedor confirmó que no aceptó el mensaje',
      },
      async (tx, resolution) => {
        const notification = await tx.notificationLog.findUniqueOrThrow({
          where: { id: data.notification.id },
          select: { status: true },
        });
        const attempt = await tx.recoveryAttempt.findUniqueOrThrow({
          where: { id: data.attempt.id },
          select: { status: true },
        });
        insideTransaction.push({
          notificationStatus: notification.status,
          attemptStatus: attempt.status,
        });

        entered.resolve();
        await release.promise;

        await identity.insertAuditTx(tx, {
          action: 'cart.recovery_notification_resolved',
          actorUserId: actor.id,
          tenantId: data.tenant.id,
          entity: 'NotificationLog',
          entityId: data.notification.id,
          metadata: { resolvedAt: resolution.resolvedAt.toISOString() },
          ipAddress: '127.0.0.1',
        });
      },
    );

    await entered.promise;

    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'AMBIGUOUS', resolutionOutcome: null });

    const pool = createIndependentTestPool();
    const client = await pool.connect();
    try {
      await client.query("SET lock_timeout = '250ms'");
      await expect(
        client.query('DELETE FROM "carts" WHERE "id" = $1', [data.cart.id]),
      ).rejects.toMatchObject({ code: '55P03' });
    } finally {
      client.release();
      await pool.end();
      release.resolve();
    }

    await expect(pending).resolves.toMatchObject({ status: 'RESOLVED', outcome: 'FAILED' });
    expect(insideTransaction).toEqual([{ notificationStatus: 'FAILED', attemptStatus: 'FAILED' }]);

    // Liberada la transacción, el borrado se completa (y cascadea sus hijos).
    await expect(db.cart.delete({ where: { id: data.cart.id } })).resolves.toBeTruthy();
    await expect(db.cart.findUnique({ where: { id: data.cart.id } })).resolves.toBeNull();
  });

  it('un claim vencido se recupera como AMBIGUOUS y no se reenvía', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('lease');
    const repo = createNotificationDispatchRepository(independentClient());
    const now = new Date();

    await repo.claimWithConsent(data.target, new Date(now.getTime() - 120_000), 60_000);
    await expect(repo.recoverExpiredSending(data.target, now)).resolves.toBe(true);
    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'AMBIGUOUS', errorCode: 'SEND_LEASE_EXPIRED' });
    await expect(repo.claimWithConsent(data.target, now, 60_000)).resolves.toBe('SKIPPED');
  });

  it('una confirmación con persistencia fallida no deja SENT y no permite reenvío', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('rollback');
    const repo = createNotificationDispatchRepository(independentClient());
    await repo.claimWithConsent(data.target, new Date(), 60_000);

    await db.recoveryAttempt.update({
      where: { id: data.attempt.id },
      data: { status: 'FAILED', result: 'FAILED' },
    });

    const send = vi.fn(async (): Promise<EmailSendResult> => ({
      status: 'SENT_CONFIRMED',
      provider: 'test',
      externalId: 'ext-1',
    }));
    await expect(repo.runAuthorizedSend(data.target, send, { timeoutMs: 1_000 })).resolves.toEqual({
      kind: 'CONFIRMED_UNPERSISTED',
      provider: 'test',
      externalId: 'ext-1',
    });

    // La transacción revirtió: la fila sigue en SENDING (claim confirmado).
    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'SENDING' });
    await expect(repo.claimWithConsent(data.target, new Date(), 60_000)).resolves.toBe('SKIPPED');
  });

  it('una FK compuesta rechaza combinaciones de otro tenant', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('cross-tenant');
    const { tenant: other } = await createOwnedTenantFixture({
      name: 'Otro tenant',
      slug: uniqueTestSlug('dispatch-other-tenant'),
    });

    await expect(
      db.notificationLog.create({
        data: {
          tenantId: other.id,
          cartId: data.cart.id,
          attemptId: data.attempt.id,
          type: 'RECOVERY_EMAIL',
        },
      }),
    ).rejects.toBeDefined();
  });

  it('los CHECK impiden escrituras directas de SENDING sin lease y resoluciones incoherentes', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('integrity-checks');
    const where = { id: data.notification.id };

    await expect(
      db.notificationLog.update({
        where,
        data: { status: 'SENDING', claimedAt: new Date(), leaseExpiresAt: null },
      }),
    ).rejects.toBeDefined();

    await expect(
      db.notificationLog.update({
        where,
        data: { status: 'SENDING', claimedAt: null, leaseExpiresAt: new Date() },
      }),
    ).rejects.toBeDefined();

    await expect(
      db.notificationLog.update({
        where,
        data: { status: 'SENT', leaseExpiresAt: new Date(Date.now() + 60_000) },
      }),
    ).rejects.toBeDefined();

    await expect(
      db.notificationLog.update({
        where,
        data: { status: 'PENDING', leaseExpiresAt: new Date(Date.now() + 60_000) },
      }),
    ).rejects.toBeDefined();

    await expect(
      db.notificationLog.update({
        where,
        data: { status: 'FAILED', resolutionOutcome: 'FAILED', resolvedAt: null },
      }),
    ).rejects.toBeDefined();

    await expect(
      db.notificationLog.update({
        where,
        data: { status: 'FAILED', resolvedAt: new Date(), resolutionOutcome: null },
      }),
    ).rejects.toBeDefined();
  });

  it('el CHECK y la unicidad pendientes impiden estados ambiguos y duplicados', async () => {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture('constraints');

    await expect(
      db.recoveryAttempt.create({
        data: {
          tenantId: data.tenant.id,
          cartId: data.cart.id,
          origin: 'MANUAL',
          status: 'PENDING',
          result: 'FAILED',
        },
      }),
    ).rejects.toBeDefined();

    await expect(
      db.notificationLog.create({
        data: {
          tenantId: data.tenant.id,
          cartId: data.cart.id,
          attemptId: data.attempt.id,
          type: 'RECOVERY_EMAIL',
        },
      }),
    ).rejects.toBeDefined();

    await expect(
      db.recoveryAttempt.create({
        data: {
          tenantId: data.tenant.id,
          cartId: data.cart.id,
          origin: 'MANUAL',
          status: 'PENDING',
          result: 'PENDING_PROVIDER',
        },
      }),
    ).rejects.toBeDefined();
  });
});
