import { describe, expect, it } from 'vitest';
import type { CartView } from '../src/modules/storefront/cart-service.js';
import type { CheckoutRow } from '../src/modules/storefront/checkout-repository.js';
import { toCheckoutView } from '../src/modules/storefront/checkout-service.js';

const cart: CartView = {
  cart: null,
  items: [],
  subtotal: '89000.00',
  currency: 'ARS',
  okCount: 1,
  totalCount: 1,
};

function session(overrides: Partial<CheckoutRow> = {}): CheckoutRow {
  return {
    id: 'checkout-1',
    tenantId: 'tenant-1',
    storeId: 'store-1',
    cartId: 'cart-1',
    ownerKey: 'g:guest',
    tokenHash: 'hash',
    status: 'ACTIVE',
    currentStep: 'REVIEW',
    contactJson: null,
    addressJson: null,
    fulfillmentType: null,
    shippingMethod: 'local_delivery',
    paymentMethod: 'cash',
    reviewSubtotal: { toString: () => '89000.00' },
    reviewShippingTotal: { toString: () => '5000.00' },
    reviewShippingMethod: 'local_delivery',
    expiresAt: new Date('2026-10-22T12:00:00.000Z'),
    createdAt: new Date('2026-10-21T12:00:00.000Z'),
    updatedAt: new Date('2026-10-21T12:00:00.000Z'),
    ...overrides,
  };
}

describe('vista de checkout', () => {
  it('expone subtotal, envío y total revisados calculados por el servidor', () => {
    const view = toCheckoutView(session(), cart);

    expect(view.session.review).toEqual({
      subtotal: '89000.00',
      shippingTotal: '5000.00',
      shippingMethod: 'local_delivery',
      total: '94000.00',
    });
  });

  it('no fabrica un total si falta el baseline de envío', () => {
    const view = toCheckoutView(session({ reviewShippingTotal: null }), cart);

    expect(view.session.review).toEqual({
      subtotal: '89000.00',
      shippingTotal: null,
      shippingMethod: 'local_delivery',
      total: null,
    });
  });

  it('expone la configuración de pagos y no expone datos ajenos', () => {
    const view = toCheckoutView(session(), cart);

    expect(view.payment).toEqual({
      cashEnabled: true,
      transferEnabled: true,
      transferAlias: null,
      transferHolder: null,
      transferInstructions: null,
    });
  });

  it('no fabrica un total si falta el subtotal revisado', () => {
    const view = toCheckoutView(session({ reviewSubtotal: null }), cart);

    expect(view.session.review.total).toBeNull();
  });
});
