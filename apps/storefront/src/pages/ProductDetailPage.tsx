import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useCart } from '../cart/CartContext.js';
import { STORE_SLUG } from '../lib/config.js';
import { ApiError, getProduct } from '../lib/api.js';
import type { PublicProduct } from '../lib/api.js';
import { availabilityLabel, formatARS } from '../lib/format.js';
import { Badge, Button, EmptyState, ErrorBox, SelectInput, Spinner } from '../components/ui.js';

export function ProductDetailPage() {
  const { productSlug = '' } = useParams();
  const { add } = useCart();
  const [product, setProduct] = useState<PublicProduct | null>(null);
  const [variantId, setVariantId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(true);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNotFound(false);
    getProduct(STORE_SLUG, productSlug)
      .then(({ product: current }) => {
        if (!cancelled) {
          setProduct(current);
          setVariantId(current.variants[0]?.id ?? '');
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          if (err instanceof ApiError && err.status === 404) {
            setNotFound(true);
          } else {
            setError(err instanceof ApiError ? err.message : 'No se pudo cargar el producto');
          }
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [productSlug]);

  if (loading) {
    return <Spinner label="Cargando producto…" />;
  }
  if (notFound || !product) {
    return (
      <EmptyState title="Producto no disponible" hint="Puede haberse despublicado o no existir." />
    );
  }
  if (error) {
    return <ErrorBox message={error} onRetry={() => window.location.reload()} />;
  }

  const variant = product.variants.find((v) => v.id === variantId) ?? product.variants[0];
  const image = product.images[0];

  const handleAdd = () => {
    if (!variant || !variant.available) {
      return;
    }
    add(variant.id, quantity);
    setAdded(true);
  };

  return (
    <div className="space-y-4">
      <Link to="/catalogo" className="text-sm text-emerald-800 underline">
        ← Volver al catálogo
      </Link>
      <div className="grid gap-6 md:grid-cols-2">
        <div>
          {image ? (
            <img
              src={`/${image.path}`}
              alt={image.alt ?? product.name}
              className="aspect-square w-full rounded object-cover"
            />
          ) : (
            <span className="flex aspect-square w-full items-center justify-center rounded bg-slate-200 text-slate-500">
              Sin foto
            </span>
          )}
          {product.images.length > 1 && (
            <div className="mt-2 flex gap-2">
              {product.images.map((img) => (
                <img
                  key={img.id}
                  src={`/${img.path}`}
                  alt={img.alt ?? product.name}
                  className="h-16 w-16 rounded object-cover"
                  loading="lazy"
                />
              ))}
            </div>
          )}
        </div>
        <div className="space-y-3">
          {product.brand && <p className="text-sm uppercase text-slate-500">{product.brand}</p>}
          <h1 className="text-2xl font-bold">{product.name}</h1>
          <p className="text-sm text-slate-500">
            Categorías: {product.categories.map((c) => c.name).join(', ') || '—'}
          </p>
          {product.description && <p className="text-slate-700">{product.description}</p>}
          {product.variants.length > 1 && (
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Variante</span>
              <SelectInput value={variantId} onChange={(event) => setVariantId(event.target.value)}>
                {product.variants.map((v) => (
                  <option key={v.id} value={v.id} disabled={!v.available}>
                    {v.name}
                    {!v.available ? ' (sin stock)' : ''}
                  </option>
                ))}
              </SelectInput>
            </label>
          )}
          {variant && (
            <>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-bold text-emerald-800">
                  {formatARS(variant.price, product.currency)}
                </span>
                {variant.compareAtPrice &&
                  Number(variant.compareAtPrice) > Number(variant.price) && (
                    <span className="text-lg text-slate-400 line-through">
                      {formatARS(variant.compareAtPrice, product.currency)}
                    </span>
                  )}
              </div>
              <p>
                <Badge tone={variant.available ? 'green' : 'red'}>
                  {availabilityLabel(variant.available, variant.stock)}
                </Badge>
              </p>
              {variant.attributes && Object.keys(variant.attributes).length > 0 && (
                <dl className="grid grid-cols-2 gap-1 text-sm">
                  {Object.entries(variant.attributes).map(([key, value]) => (
                    <div key={key} className="flex gap-1">
                      <dt className="capitalize text-slate-500">{key}:</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <div className="flex items-center gap-2">
                <label className="text-sm font-medium" htmlFor="cantidad">
                  Cantidad
                </label>
                <input
                  id="cantidad"
                  type="number"
                  min={1}
                  max={Math.min(99, Math.max(variant.stock, 1))}
                  value={quantity}
                  onChange={(event) => setQuantity(Math.max(1, Number(event.target.value) || 1))}
                  className="w-20 rounded border border-slate-300 px-2 py-1"
                />
                <Button disabled={!variant.available} onClick={handleAdd}>
                  Agregar al carrito
                </Button>
              </div>
              {added && (
                <p role="status" className="text-sm text-emerald-700">
                  Agregado al{' '}
                  <Link to="/carrito" className="underline">
                    carrito
                  </Link>
                  . El precio final se confirma al comprar.
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
