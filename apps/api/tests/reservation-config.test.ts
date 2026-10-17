import { afterEach, describe, expect, it, vi } from 'vitest';

// Validación de TTL de reservas (B5.2b §6): la configuración inválida debe
// fallar claro, sin convertir a cero. `getEnv` valida al llamarse (lazy) y
// cachea por módulo: se reimporta con el entorno ya fijado.
describe('configuración TTL de reservas', () => {
  const valid = { online: '30', manual: '60' };

  afterEach(() => {
    process.env['RESERVATION_TTL_MINUTES'] = valid.online;
    process.env['RESERVATION_TTL_MANUAL_MINUTES'] = valid.manual;
    vi.resetModules();
  });

  async function loadTtl(online: string, manual: string): Promise<unknown> {
    process.env['RESERVATION_TTL_MINUTES'] = online;
    process.env['RESERVATION_TTL_MANUAL_MINUTES'] = manual;
    vi.resetModules();
    const mod = (await import('../src/config/env.js')) as {
      getEnv: () => { RESERVATION_TTL_MINUTES: number };
    };
    return mod.getEnv();
  }

  it('rechaza cero y negativos', async () => {
    await expect(loadTtl('0', valid.manual)).rejects.toThrow();
    await expect(loadTtl('-5', valid.manual)).rejects.toThrow();
    await expect(loadTtl(valid.online, '0')).rejects.toThrow();
  });

  it('rechaza no numéricos', async () => {
    await expect(loadTtl('abc', valid.manual)).rejects.toThrow();
  });

  it('acepta los valores documentados', async () => {
    process.env['RESERVATION_TTL_MINUTES'] = valid.online;
    process.env['RESERVATION_TTL_MANUAL_MINUTES'] = valid.manual;
    vi.resetModules();
    const mod = (await import('../src/config/env.js')) as {
      getEnv: () => { RESERVATION_TTL_MINUTES: number; RESERVATION_TTL_MANUAL_MINUTES: number };
    };
    const env = mod.getEnv();
    expect(env.RESERVATION_TTL_MINUTES).toBe(30);
    expect(env.RESERVATION_TTL_MANUAL_MINUTES).toBe(60);
  });
});
