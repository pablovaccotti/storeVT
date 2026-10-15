import { Link } from 'react-router-dom';
import { useCart } from '../cart/CartContext.js';
import type { PublicProduct } from '../lib/api.js';
import { availabilityLabel, formatARS } from '../lib/format.js';
import { Badge, Button } from './ui.js';

function initials(name: string): string {
  return name
    .split(' ')
    .slice(0, 2)
    .map((word) => word[0] ?? '')
    .join('')
    .toUpperCase();
}

export function ProductCard({ product }: { product: PublicProduct }) {
  const { add } = useCart();
  const image = product.images[0];
  const firstAvailable = product.variants.find((v) => v.available);
  const cheapest =
    product.variants.length > 1 ? `desde ${formatARS(product.minPrice, product.currency)}` : null;
  const discount =
    firstAvailable?.compareAtPrice &&
    Number(firstAvailable.compareAtPrice) > Number(firstAvailable.price)
      ? Math.round((1 - Number(firstAvailable.price) / Number(firstAvailable.compareAtPrice)) * 100)
      : 0;

  return (
    <article className="sv-card sv-card-lift flex flex-col overflow-hidden">
      <Link to={`/producto/${product.slug}`} aria-label={product.name} className="block">
        {image ? (
          <img
            src={`/${image.path}`}
            alt={image.alt ?? product.name}
            className="aspect-square w-full object-cover"
            loading="lazy"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex aspect-square w-full items-center justify-center"
          >
            <span className="sv-placeholder flex h-20 w-20 items-center justify-center rounded-[16px] text-xl">
              {initials(product.name)}
            </span>
          </span>
        )}
      </Link>
      <div className="flex flex-1 flex-col gap-1.5 p-4">
        {product.brand && (
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
            {product.brand}
          </p>
        )}
        <h3 className="font-semibold leading-snug text-white">
          <Link to={`/producto/${product.slug}`} className="hover:underline">
            {product.name}
          </Link>
        </h3>
        <div className="flex items-baseline gap-2">
          <p className="text-xl font-extrabold tracking-tight text-[var(--sv-cyan)]">
            {cheapest ?? formatARS(product.minPrice, product.currency)}
          </p>
          {discount > 0 && <Badge tone="cyan">-{discount}%</Badge>}
        </div>
        <p className="text-xs text-[var(--sv-fog)]">
          {firstAvailable
            ? availabilityLabel(firstAvailable.available, firstAvailable.stock)
            : 'Sin stock'}
        </p>
        <div className="mt-auto pt-2">
          {firstAvailable ? (
            <Button className="w-full" onClick={() => add(firstAvailable.id, 1)}>
              Agregar al carrito
            </Button>
          ) : (
            <Button className="w-full" disabled>
              Sin stock
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}
