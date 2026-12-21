import { randomUUID } from 'node:crypto';
import type { EmailMessage, EmailSendResult } from '../src/modules/notifications/email-port.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { getPrisma } from '../src/lib/prisma.js';
import { MockEmailProvider } from '../src/modules/notifications/mock-provider.js';
import { setEmailProviderForTests } from '../src/modules/notifications/email-factory.js';
import { UnconfiguredEmailProvider } from '../src/modules/notifications/unconfigured-provider.js';
import { abandonedScanDeps, scanAbandonedCarts } from '../src/modules/abandoned/service.js';
import {
  createNotificationScheduler,
  notificationSchedulerDeps,
  type NotificationSchedulerConfig,
  type SchedulerLogger,
} from '../src/modules/abandoned/notification-scheduler.js';
import { createOwnedTenantFixture, requireTestDb, uniqueEmail, uniqueTestSlug } from './helpers.js';

const CONFIG: NotificationSchedulerConfig = {
  enabled: true,
  intervalMs: 60_000,
  batchSize: 10,
};

const QUIET_LOGGER: SchedulerLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
};

class CountingMockEmailProvider extends MockEmailProvider {
  calls = 0;

  override async send(message: EmailMessage): Promise<EmailSendResult> {
    this.calls += 1;
    return super.send(message);
  }
}

describe('scheduler de notificaciones con PostgreSQL', () => {
  beforeAll(async () => {
    await requireTestDb();
  });

  afterEach(() => {
    setEmailProviderForTests(null);
  });

  async function fixture() {
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const runKey = randomUUID();
    const { tenant } = await createOwnedTenantFixture({
      name: 'Scheduler PostgreSQL',
      slug: uniqueTestSlug('scheduler'),
    });
    const store = await db.store.create({
      data: { tenantId: tenant.id, name: 'Scheduler', slug: `scheduler-${runKey}` },
    });
    const cart = await db.cart.create({
      data: {
        tenantId: tenant.id,
        storeId: store.id,
        ownerKey: `g:${runKey}`,
        status: 'ABANDONED',
      },
    });
    await db.checkoutSession.create({
      data: {
        tenantId: tenant.id,
        storeId: store.id,
        cartId: cart.id,
        ownerKey: `g:${runKey}`,
        tokenHash: `scheduler-checkout-${runKey}`,
        expiresAt: new Date(Date.now() + 86_400_000),
        contactJson: {
          name: 'Prueba',
          email: uniqueEmail('scheduler-recipient'),
          phone: '1100000000',
          recoveryOptIn: true,
        },
      },
    });
    const attempt = await db.recoveryAttempt.create({
      data: {
        tenantId: tenant.id,
        cartId: cart.id,
        status: 'PENDING',
        origin: 'MANUAL',
        result: 'PENDING_PROVIDER',
      },
    });
    const notification = await db.notificationLog.create({
      data: {
        tenantId: tenant.id,
        cartId: cart.id,
        attemptId: attempt.id,
        status: 'PENDING',
        provider: 'none',
        errorCode: 'NO_PROVIDER',
      },
    });
    return { tenant, store, cart, attempt, notification };
  }

  function scheduler(tenantId: string) {
    return createNotificationScheduler({
      config: CONFIG,
      deps: notificationSchedulerDeps({ testTenantIds: [tenantId] }),
      logger: QUIET_LOGGER,
    });
  }

  it('provider none omite la vuelta sin reclamar ni mutar la notificación', async () => {
    setEmailProviderForTests(new UnconfiguredEmailProvider());
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture();

    const summary = await scheduler(data.tenant.id).runCycle();

    expect(summary).toMatchObject({
      skipped: 'PROVIDER_NOT_CONFIGURED',
      listed: 0,
      attempted: 0,
      sent: 0,
    });
    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'PENDING', leaseExpiresAt: null });
    expect(
      await db.recoveryAttempt.findUniqueOrThrow({ where: { id: data.attempt.id } }),
    ).toMatchObject({ status: 'PENDING', result: 'PENDING_PROVIDER' });
    expect(await db.abandonToken.count({ where: { tenantId: data.tenant.id } })).toBe(0);
  });

  it('mock procesa solo el tenant propio y conserva SIMULATED distinto de SENT', async () => {
    setEmailProviderForTests(new MockEmailProvider(true));
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture();
    const runner = scheduler(data.tenant.id);

    const first = await runner.runCycle();

    expect(first).toMatchObject({ skipped: null, listed: 1, attempted: 1, sent: 0, failed: 0 });
    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'SIMULATED', provider: 'mock', externalId: null });
    expect(
      await db.recoveryAttempt.findUniqueOrThrow({ where: { id: data.attempt.id } }),
    ).toMatchObject({ status: 'FAILED', result: 'FAILED' });
    expect(
      await db.abandonToken.count({
        where: { tenantId: data.tenant.id, cartId: data.cart.id, used: false },
      }),
    ).toBe(0);

    const second = await runner.runCycle();
    expect(second).toMatchObject({ listed: 0, attempted: 0, sent: 0 });
  });

  it('recupera un lease vencido como AMBIGUOUS y no lo vuelve a despachar', async () => {
    setEmailProviderForTests(new MockEmailProvider(true));
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture();
    const expiredAt = new Date(Date.now() - 60_000);
    await db.notificationLog.update({
      where: { id: data.notification.id },
      data: {
        status: 'SENDING',
        provider: 'mock',
        claimedAt: expiredAt,
        leaseExpiresAt: expiredAt,
      },
    });

    const summary = await scheduler(data.tenant.id).runCycle();

    expect(summary).toMatchObject({ recovered: 1, listed: 0, attempted: 0, sent: 0 });
    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'AMBIGUOUS', errorCode: 'SEND_LEASE_EXPIRED' });
    expect(await db.abandonToken.count({ where: { tenantId: data.tenant.id } })).toBe(0);
  });

  it('dos ciclos concurrentes no envían dos veces la misma notificación', async () => {
    const provider = new CountingMockEmailProvider(true);
    setEmailProviderForTests(provider);
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture();

    const [first, second] = await Promise.all([
      scheduler(data.tenant.id).runCycle(),
      scheduler(data.tenant.id).runCycle(),
    ]);

    expect(first.listed + second.listed).toBeGreaterThanOrEqual(1);
    expect(provider.calls).toBe(1);
    expect(
      await db.notificationLog.findUniqueOrThrow({ where: { id: data.notification.id } }),
    ).toMatchObject({ status: 'SIMULATED', provider: 'mock' });
  });

  it('SCAN crea el intento y la notificación que luego procesa el scheduler', async () => {
    setEmailProviderForTests(new CountingMockEmailProvider(true));
    const db = getPrisma();
    if (!db) throw new Error('Sin conexión a la base de pruebas');
    const data = await fixture();
    await db.notificationLog.delete({ where: { id: data.notification.id } });
    await db.recoveryAttempt.delete({ where: { id: data.attempt.id } });
    const actor = await db.user.create({
      data: { email: uniqueEmail('scheduler-scan-actor'), passwordHash: 'hash-de-prueba' },
    });

    const scan = await scanAbandonedCarts(
      abandonedScanDeps(),
      {
        id: data.store.id,
        tenantId: data.tenant.id,
        slug: data.store.slug,
        name: data.store.name,
      },
      { actorUserId: actor.id, ipAddress: null, limit: 10 },
    );

    expect(scan).toMatchObject({ recoveredGaps: 1, queued: 1, failed: 0 });
    const createdAttempt = await db.recoveryAttempt.findFirstOrThrow({
      where: { tenantId: data.tenant.id, cartId: data.cart.id },
    });
    expect(createdAttempt.origin).toBe('SCAN');

    const summary = await scheduler(data.tenant.id).runCycle();
    expect(summary).toMatchObject({ listed: 1, attempted: 1, sent: 0, failed: 0 });
    expect(
      await db.notificationLog.findFirstOrThrow({
        where: { tenantId: data.tenant.id, cartId: data.cart.id },
      }),
    ).toMatchObject({ status: 'SIMULATED', provider: 'mock' });
  });
});
