import { Link } from 'react-router-dom';
import type { PublicProduct } from '../lib/api.js';
import { formatARS } from '../lib/format.js';

export function ProductCard({ product }: { product: PublicProduct }) {
  const image = product.images[0];
  const from = product.variants.length > 1 ? 'desde ' : '';
  return (
    <Link
      to={`/producto/${product.slug}`}
      className="flex flex-col overflow-hidden rounded border bg-white hover:shadow-md"
    >
      {image ? (
        <img
          src={`/${image.path}`}
          alt={image.alt ?? product.name}
          className="aspect-square w-full object-cover"
          loading="lazy"
        />
      ) : (
        <span className="flex aspect-square w-full items-center justify-center bg-slate-200 text-sm text-slate-500">
          Sin foto
        </span>
      )}
      <div className="flex flex-1 flex-col gap-1 p-3">
        <p className="text-xs uppercase text-slate-500">{product.brand ?? ' '}</p>
        <h3 className="font-medium">{product.name}</h3>
        <p className="mt-auto text-lg font-bold text-emerald-800">
          {from}
          {formatARS(product.minPrice, product.currency)}
        </p>
      </div>
    </Link>
  );
}
