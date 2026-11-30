import { describe, expect, it } from 'vitest';
import { TtlCache } from '../src/modules/geo/cache.js';

describe('TtlCache', () => {
  it('devuelve undefined en una caché vacía', () => {
    const cache = new TtlCache<string>(1_000, 2);
    expect(cache.get('missing')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it('expira por TTL y elimina la entrada', () => {
    let now = 0;
    const cache = new TtlCache<string>(100, 2, () => now);
    cache.set('a', 'value');
    expect(cache.get('a')).toBe('value');
    now = 100;
    expect(cache.get('a')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it('actualiza una clave existente sin expulsar otras entradas', () => {
    const cache = new TtlCache<string>(1_000, 2);
    cache.set('a', 'a1');
    cache.set('b', 'b1');
    cache.set('a', 'a2');
    expect(cache.size).toBe(2);
    expect(cache.get('a')).toBe('a2');
    expect(cache.get('b')).toBe('b1');
  });

  it('evicta solo al agregar una clave nueva por encima de la capacidad', () => {
    const cache = new TtlCache<string>(1_000, 2);
    cache.set('a', 'a');
    cache.set('b', 'b');
    // La consulta mueve `a` al final; `b` queda como la entrada más vieja.
    expect(cache.get('a')).toBe('a');
    cache.set('c', 'c');
    expect(cache.size).toBe(2);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('a');
    expect(cache.get('c')).toBe('c');
  });

  it('acepta un TTL por entrada y conserva el límite de memoria', () => {
    let now = 0;
    const cache = new TtlCache<string>(10_000, 1, () => now);
    cache.set('short', 'value', 50);
    now = 51;
    expect(cache.get('short')).toBeUndefined();
    cache.set('new', 'value');
    expect(cache.size).toBe(1);
  });
});
