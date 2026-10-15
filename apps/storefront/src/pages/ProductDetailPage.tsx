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
    <div className="space-y-5">
      <Link
        to="/catalogo"
        className="text-sm font-medium text-slate-300 underline underline-offset-4 hover:text-white"
      >
        ← Volver al catálogo
      </Link>
      <section
        aria-label={`Detalle de ${product.name}`}
        className="relative overflow-hidden rounded-[var(--sv-radius-xl)] bg-[var(--sv-space)] text-white"
        style={{ border: 'var(--sv-border-ghost)' }}
      >
        <div aria-hidden="true" className="sv-grid-lines absolute inset-0" />
        <div aria-hidden="true" className="sv-glow absolute -right-24 -top-24 h-96 w-96" />
        <div className="relative grid gap-6 p-5 sm:p-8 md:grid-cols-2 md:gap-10 md:p-10">
          <div>
            {image ? (
              <img
                src={`/${image.path}`}
                alt={image.alt ?? product.name}
                className="aspect-square w-full rounded-[var(--sv-radius-lg)] bg-white/[0.04] object-cover"
                style={{ border: 'var(--sv-border-dark)' }}
              />
            ) : (
              <span className="flex aspect-square w-full items-center justify-center rounded-[var(--sv-radius-lg)] bg-white/[0.04]">
                <span className="sv-placeholder flex h-24 w-24 items-center justify-center rounded-[16px] text-3xl">
                  {product.name
                    .split(' ')
                    .slice(0, 2)
                    .map((word) => word[0] ?? '')
                    .join('')
                    .toUpperCase()}
                </span>
              </span>
            )}
            {product.images.length > 1 && (
              <div className="mt-3 flex gap-2">
                {product.images.map((img) => (
                  <img
                    key={img.id}
                    src={`/${img.path}`}
                    alt={img.alt ?? product.name}
                    className="h-16 w-16 rounded-[var(--sv-radius-md)] object-cover"
                    style={{ border: 'var(--sv-border-dark)' }}
                    loading="lazy"
                  />
                ))}
              </div>
            )}
          </div>
          <div className="sv-glass rounded-[var(--sv-radius-lg)] p-6 md:p-8">
            <div className="space-y-4">
              {product.brand && (
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-[var(--sv-cyan)]">
                  {product.brand}
                </p>
              )}
              <h1 className="text-3xl font-extrabold tracking-tight md:text-4xl">{product.name}</h1>
              <p className="text-sm text-[var(--sv-ink-inverse)]">
                Categorías: {product.categories.map((c) => c.name).join(', ') || '—'}
              </p>
              {product.description && (
                <p className="leading-relaxed text-[var(--sv-ink-inverse)]">
                  {product.description}
                </p>
              )}
              {product.variants.length > 1 && (
                <label className="block">
                  <span className="mb-1 block text-sm font-medium">Variante</span>
                  <SelectInput
                    value={variantId}
                    onChange={(event) => setVariantId(event.target.value)}
                  >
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
                  <div className="flex items-baseline gap-3">
                    <span className="text-4xl font-extrabold tracking-tight text-white">
                      {formatARS(variant.price, product.currency)}
                    </span>
                    {variant.compareAtPrice &&
                      Number(variant.compareAtPrice) > Number(variant.price) && (
                        <span className="text-xl text-[var(--sv-fog)] line-through">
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
                          <dt className="capitalize text-[var(--sv-fog)]">{key}:</dt>
                          <dd className="text-white">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <label className="text-sm font-medium" htmlFor="cantidad">
                      Cantidad
                    </label>
                    <input
                      id="cantidad"
                      type="number"
                      min={1}
                      max={Math.min(99, Math.max(variant.stock, 1))}
                      value={quantity}
                      onChange={(event) =>
                        setQuantity(Math.max(1, Number(event.target.value) || 1))
                      }
                      className="w-20 rounded-[var(--sv-radius-md)] border border-white/20 bg-white/10 px-2 py-2 text-center text-white"
                    />
                    <Button
                      disabled={!variant.available}
                      onClick={handleAdd}
                      className="px-6 py-2.5"
                    >
                      Agregar al carrito
                    </Button>
                  </div>
                  {added && (
                    <p role="status" className="text-sm font-medium text-[var(--sv-cyan)]">
                      Agregado al{' '}
                      <Link to="/carrito" className="underline underline-offset-4">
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
      </section>
    </div>
  );
}
