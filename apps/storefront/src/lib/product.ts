import type { PublicProduct, PublicVariant } from './api.js';

// Lógica de presentación compartida (sin datos inventados, todo deriva real).
export function initials(name: string): string {
  return name
    .split(' ')
    .slice(0, 2)
    .map((word) => word[0] ?? '')
    .join('')
    .toUpperCase();
}

export function firstAvailableVariant(product: PublicProduct): PublicVariant | null {
  return product.variants.find((variant) => variant.available) ?? null;
}

export function discountPercent(variant: Pick<PublicVariant, 'price' | 'compareAtPrice'>): number {
  if (!variant.compareAtPrice) {
    return 0;
  }
  const price = Number(variant.price);
  const compare = Number(variant.compareAtPrice);
  if (!Number.isFinite(price) || !Number.isFinite(compare) || compare <= price) {
    return 0;
  }
  return Math.round((1 - price / compare) * 100);
}

// Productos aptos para el carrusel: con al menos una variante navegable.
// Sin duplicar ni inventar: si hay pocos, se muestran los que hay.
export function selectCarouselProducts(products: PublicProduct[], limit = 6): PublicProduct[] {
  return products.filter((product) => product.variants.length > 0).slice(0, Math.max(1, limit));
}
