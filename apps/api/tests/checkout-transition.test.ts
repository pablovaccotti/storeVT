import { describe, expect, it } from 'vitest';
import { isAllowedCheckoutTransition } from '../src/modules/storefront/checkout-service.js';

describe('transiciones de checkout', () => {
  it('permite avanzar un paso y reenviar el actual', () => {
    expect(isAllowedCheckoutTransition('CONTACT', 'CONTACT')).toBe(true);
    expect(isAllowedCheckoutTransition('CONTACT', 'ADDRESS')).toBe(true);
    expect(isAllowedCheckoutTransition('ADDRESS', 'SHIPPING')).toBe(true);
    expect(isAllowedCheckoutTransition('SHIPPING', 'PAYMENT')).toBe(true);
    expect(isAllowedCheckoutTransition('PAYMENT', 'REVIEW')).toBe(true);
    expect(isAllowedCheckoutTransition('REVIEW', 'REVIEW')).toBe(true);
  });

  it('permite volver a corregir la entrega o el método de envío', () => {
    expect(isAllowedCheckoutTransition('SHIPPING', 'ADDRESS')).toBe(true);
    expect(isAllowedCheckoutTransition('REVIEW', 'ADDRESS')).toBe(true);
    expect(isAllowedCheckoutTransition('REVIEW', 'SHIPPING')).toBe(true);
  });

  it('rechaza saltos y retrocesos que no son correcciones de envío', () => {
    expect(isAllowedCheckoutTransition('CONTACT', 'SHIPPING')).toBe(false);
    expect(isAllowedCheckoutTransition('ADDRESS', 'PAYMENT')).toBe(false);
    expect(isAllowedCheckoutTransition('ADDRESS', 'CONTACT')).toBe(false);
    expect(isAllowedCheckoutTransition('PAYMENT', 'SHIPPING')).toBe(false);
    expect(isAllowedCheckoutTransition('REVIEW', 'PAYMENT')).toBe(false);
    expect(isAllowedCheckoutTransition('REVIEW', 'CONTACT')).toBe(false);
    expect(isAllowedCheckoutTransition('SHIPPING', 'CONTACT')).toBe(false);
  });
});
