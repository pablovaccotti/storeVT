import { describe, expect, it } from 'vitest';
import { healthResponseSchema, paginationSchema } from '../src/index.js';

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
