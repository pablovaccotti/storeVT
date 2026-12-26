import { describe, expect, it } from 'vitest';
import { optionalInt, validateOptionalInt } from './ProductFormPage.js';

describe('validación numérica logística de ProductFormPage', () => {
  it('convierte vacío a null y enteros válidos a número', () => {
    expect(optionalInt('', 1_000_000)).toBeNull();
    expect(optionalInt(' 250 ', 3000)).toBe(250);
    expect(optionalInt('3000', 3000)).toBe(3000);
  });

  it('no convierte silenciosamente valores inválidos en null', () => {
    for (const invalid of ['0', '-3', '12.5', '1e3', 'abc', '3001']) {
      expect(() => optionalInt(invalid, 3000)).toThrow('Ingresá un entero entre 1 y 3000');
      expect(validateOptionalInt(invalid, 3000)).not.toBe(true);
    }
    expect(validateOptionalInt('', 3000)).toBe(true);
    expect(validateOptionalInt('12', 3000)).toBe(true);
  });
});
