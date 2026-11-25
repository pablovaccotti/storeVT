import { describe, expect, it } from 'vitest';
import { isoDayRange } from './date-range.js';

describe('isoDayRange', () => {
  it('convierte días locales en un rango ISO inclusivo', () => {
    const range = isoDayRange('2026-11-01', '2026-11-30');

    expect(range.error).toBeUndefined();
    expect(range.from).toBe(new Date(2026, 10, 1, 0, 0, 0, 0).toISOString());
    expect(range.to).toBe(new Date(2026, 10, 30, 23, 59, 59, 999).toISOString());
  });

  it('omite los extremos vacíos', () => {
    expect(isoDayRange('', '')).toEqual({});
    expect(isoDayRange('2026-11-01', '')).toEqual({
      from: new Date(2026, 10, 1).toISOString(),
    });
    expect(isoDayRange('', '2026-11-30')).toEqual({
      to: new Date(2026, 10, 30, 23, 59, 59, 999).toISOString(),
    });
  });

  it('rechaza fechas inexistentes o con formato incorrecto', () => {
    expect(isoDayRange('2026-02-31', '')).toEqual({ error: 'La fecha desde no es válida.' });
    expect(isoDayRange('', '2026-13-01')).toEqual({ error: 'La fecha hasta no es válida.' });
    expect(isoDayRange('01/11/2026', '')).toMatchObject({ error: expect.any(String) });
  });

  it('rechaza un rango invertido sin convertirlo', () => {
    expect(isoDayRange('2026-11-30', '2026-11-01')).toEqual({
      error: 'La fecha desde no puede ser posterior a la fecha hasta.',
    });
  });

  it('acepta un único día', () => {
    const range = isoDayRange('2026-11-18', '2026-11-18');
    expect(range.from).toBe(new Date(2026, 10, 18, 0, 0, 0, 0).toISOString());
    expect(range.to).toBe(new Date(2026, 10, 18, 23, 59, 59, 999).toISOString());
  });
});
