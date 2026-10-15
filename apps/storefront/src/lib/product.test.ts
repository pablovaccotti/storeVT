import { describe, expect, it } from 'vitest';
import {
  discountPercent,
  firstAvailableVariant,
  initials,
  selectCarouselProducts,
} from './product.js';
import type { PublicProduct } from './api.js';

function makeProduct(id: string, variantPrice = '100.00'): PublicProduct {
  return {
    id,
    slug: `p-${id}`,
    name: `Producto ${id}`,
    description: null,
    brand: null,
    currency: 'ARS',
    minPrice: variantPrice,
    images: [],
    variants: [
      {
        id: `v-${id}`,
        name: 'Única',
        price: variantPrice,
        compareAtPrice: null,
        stock: 5,
        available: true,
        attributes: null,
        position: 0,
      },
    ],
    categories: [],
  };
}

describe('initials', () => {
  it('toma las dos primeras iniciales en mayúsculas', () => {
    expect(initials('Ventilador Turbo')).toBe('VT');
    expect(initials('Pava')).toBe('P');
    expect(initials('')).toBe('');
  });
});

describe('discountPercent', () => {
  it('calcula solo con comparativo válido', () => {
    expect(discountPercent({ price: '80.00', compareAtPrice: '100.00' })).toBe(20);
    expect(discountPercent({ price: '100.00', compareAtPrice: null })).toBe(0);
    expect(discountPercent({ price: '100.00', compareAtPrice: '90.00' })).toBe(0);
  });
});

describe('firstAvailableVariant', () => {
  it('devuelve null sin variantes disponibles', () => {
    const product = makeProduct('x');
    product.variants = [];
    expect(firstAvailableVariant(product)).toBeNull();
  });
});

describe('selectCarouselProducts', () => {
  it('filtra sin variantes y no duplica', () => {
    const withVariants = makeProduct('a');
    const empty = makeProduct('b');
    empty.variants = [];
    const selected = selectCarouselProducts([withVariants, empty], 6);
    expect(selected.map((p) => p.id)).toEqual(['a']);
  });

  it('respeta el límite', () => {
    const products = Array.from({ length: 10 }, (_, i) => makeProduct(String(i)));
    expect(selectCarouselProducts(products, 6)).toHaveLength(6);
  });
});
