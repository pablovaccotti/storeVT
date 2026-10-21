import { describe, expect, it } from 'vitest';
import { AppError } from '../src/lib/errors.js';
import { assertShippingReviewMatches } from '../src/modules/storefront/order-service.js';

function reviewed(
  overrides: Partial<{
    reviewShippingMethod: string | null;
    reviewShippingTotal: { toString(): string } | null;
  }> = {},
) {
  return {
    reviewShippingMethod: 'pickup',
    reviewShippingTotal: { toString: () => '0.00' },
    ...overrides,
  };
}

function thrownCode(fn: () => void): string | null {
  try {
    fn();
    return null;
  } catch (err) {
    if (err instanceof AppError) {
      return err.code;
    }
    throw err;
  }
}

describe('assertShippingReviewMatches', () => {
  it('acepta método y tarifa revisados que coinciden con el servidor', () => {
    expect(thrownCode(() => assertShippingReviewMatches(reviewed(), 'pickup', 0))).toBeNull();
  });

  it('compara importes en centavos, sin depender de representación decimal', () => {
    const session = reviewed({
      reviewShippingMethod: 'standard_shipping',
      reviewShippingTotal: { toString: () => '10000.00' },
    });
    expect(
      thrownCode(() => assertShippingReviewMatches(session, 'standard_shipping', 10000)),
    ).toBeNull();
  });

  it('rechaza un método de envío distinto al revisado', () => {
    const session = reviewed({
      reviewShippingMethod: 'standard_shipping',
      reviewShippingTotal: { toString: () => '10000.00' },
    });
    expect(thrownCode(() => assertShippingReviewMatches(session, 'pickup', 0))).toBe(
      'SHIPPING_CHANGED',
    );
  });

  it('rechaza una tarifa vigente distinta a la revisada', () => {
    const session = reviewed({
      reviewShippingMethod: 'standard_shipping',
      reviewShippingTotal: { toString: () => '8000.00' },
    });
    expect(thrownCode(() => assertShippingReviewMatches(session, 'standard_shipping', 10000))).toBe(
      'SHIPPING_CHANGED',
    );
  });

  it('exige la tarifa revisada: una sesión sin baseline no puede crear pedido', () => {
    expect(
      thrownCode(() =>
        assertShippingReviewMatches(reviewed({ reviewShippingTotal: null }), 'pickup', 0),
      ),
    ).toBe('SHIPPING_CHANGED');
    expect(
      thrownCode(() =>
        assertShippingReviewMatches(reviewed({ reviewShippingMethod: null }), 'pickup', 0),
      ),
    ).toBe('SHIPPING_CHANGED');
  });
});
