import { describe, expect, it } from 'vitest';
import {
  healthResponseSchema,
  loginSchema,
  paginationSchema,
  registerSchema,
} from '../src/index.js';

describe('paginationSchema', () => {
  it('aplica valores por defecto', () => {
    expect(paginationSchema.parse({})).toEqual({ page: 1, pageSize: 20 });
  });

  it('rechaza página y tamaños inválidos', () => {
    expect(() => paginationSchema.parse({ page: 0 })).toThrow();
    expect(() => paginationSchema.parse({ pageSize: 101 })).toThrow();
  });
});

describe('healthResponseSchema', () => {
  it('acepta una respuesta de salud válida', () => {
    expect(
      healthResponseSchema.parse({ status: 'ok', version: '0.1.0', uptimeSeconds: 3, db: 'up' }),
    ).toBeDefined();
  });

  it('rechaza estados desconocidos', () => {
    expect(() =>
      healthResponseSchema.parse({
        status: 'fail',
        version: '0.1.0',
        uptimeSeconds: 3,
        db: 'up',
      }),
    ).toThrow();
  });
});

describe('registerSchema', () => {
  it('normaliza el email a minúsculas', () => {
    const parsed = registerSchema.parse({
      email: '  COMERCIO@Tienda.LOCAL ',
      password: 'contraseña-segura-123',
    });
    expect(parsed.email).toBe('comercio@tienda.local');
    expect(parsed.name).toBeUndefined();
  });

  it('rechaza email inválido y contraseña corta', () => {
    expect(() =>
      registerSchema.parse({ email: 'no-es-email', password: 'contraseña-segura-123' }),
    ).toThrow();
    expect(() => registerSchema.parse({ email: 'a@b.local', password: 'corta' })).toThrow();
  });
});

describe('loginSchema', () => {
  it('acepta credenciales con formato válido', () => {
    expect(loginSchema.parse({ email: 'a@b.local', password: 'cualquiera-123' })).toBeDefined();
  });

  it('rechaza contraseña vacía', () => {
    expect(() => loginSchema.parse({ email: 'a@b.local', password: '' })).toThrow();
  });
});
