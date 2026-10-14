import { describe, expect, it } from 'vitest';
import { clampPageSize, paginate } from '../src/index.js';

describe('clampPageSize', () => {
  it('limita al máximo permitido', () => {
    expect(clampPageSize(1000)).toBe(100);
  });

  it('usa el valor por defecto ante entradas inválidas', () => {
    expect(clampPageSize(0)).toBe(20);
    expect(clampPageSize(Number.NaN)).toBe(20);
  });
});

describe('paginate', () => {
  it('pagina una lista en memoria', () => {
    const result = paginate([1, 2, 3, 4, 5], 2, 2);
    expect(result).toEqual({ items: [3, 4], total: 5, page: 2, pageSize: 2 });
  });
});
