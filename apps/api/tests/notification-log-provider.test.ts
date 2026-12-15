import { afterEach, describe, expect, it, vi } from 'vitest';

const logger = vi.hoisted(() => ({
  info: vi.fn(),
}));

vi.mock('../src/lib/logger.js', () => ({
  getLogger: () => logger,
}));

import { LogNotificationProvider } from '../src/modules/notifications/log-provider.js';

const input = {
  to: 'comprador@example.com',
  storeName: 'Tienda',
  recoveryUrl: 'https://tienda.example/recuperar#token-secreto-64',
  cartId: 'cart-1',
  tenantId: 'tenant-1',
  expiresAt: new Date('2026-12-02T12:00:00.000Z'),
};

afterEach(() => {
  vi.unstubAllEnvs();
  logger.info.mockClear();
});

describe('LogNotificationProvider', () => {
  it('nunca registra el bearer ni la URL en ningún entorno', async () => {
    vi.stubEnv('NODE_ENV', 'development');

    await new LogNotificationProvider().sendRecoveryEmail(input);

    expect(logger.info).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(logger.info.mock.calls);
    expect(logged).not.toContain(input.recoveryUrl);
    expect(logged).not.toContain('token-secreto-64');
  });

  it.each([
    ['test', 'test'],
    ['production', 'production'],
    ['ausente', undefined],
    ['inválido', 'staging'],
    ['vacío', ''],
  ])('nunca registra el bearer con NODE_ENV=%s', async (_label, nodeEnv) => {
    if (nodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      vi.stubEnv('NODE_ENV', nodeEnv);
    }

    await new LogNotificationProvider().sendRecoveryEmail(input);

    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain(input.recoveryUrl);
  });

  it('no publica el email completo en ningún nivel', async () => {
    vi.stubEnv('NODE_ENV', 'development');

    await new LogNotificationProvider().sendRecoveryEmail(input);

    expect(JSON.stringify(logger.info.mock.calls)).not.toContain(input.to);
  });
});
