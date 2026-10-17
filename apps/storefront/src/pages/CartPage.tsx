import { Link, useNavigate } from 'react-router-dom';
import { useCart } from '../cart/CartContext.js';
import { formatARS } from '../lib/format.js';
import { Badge, Button, EmptyState, ErrorBox, Spinner } from '../components/ui.js';

const REASON_LABELS: Record<string, string> = {
  NOT_FOUND: 'Ya no existe',
  UNAVAILABLE: 'No disponible',
  OUT_OF_STOCK: 'Sin stock',
  INSUFFICIENT_STOCK: 'Stock insuficiente para la cantidad',
};

export function CartPage() {
  const navigate = useNavigate();
  const {
    lines,
    validation,
    validating,
    error,
    setQuantity,
    remove,
    removeUnavailable,
    revalidate,
    clear,
  } = useCart();

  if (lines.length === 0) {
    return (
      <div className="space-y-4">
        <h1 className="text-3xl font-extrabold tracking-tight">Carrito</h1>
        {error && <ErrorBox message={error} onRetry={() => void revalidate()} />}
        <EmptyState title="Tu carrito está vacío" hint="Recorré el catálogo y agregá productos." />
        <Link to="/catalogo">
          <Button>Ver catálogo</Button>
        </Link>
      </div>
    );
  }

  const byId = new Map((validation?.items ?? []).map((item) => [item.variantId, item]));
  const invalidCount = (validation?.items ?? []).filter((item) => !item.ok).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-3xl font-extrabold tracking-tight">Carrito</h1>
        <Button variant="secondary" onClick={() => void revalidate()} disabled={validating}>
          {validating ? 'Revalidando…' : 'Revalidar precios'}
        </Button>
      </div>
      {error && <ErrorBox message={error} onRetry={() => void revalidate()} />}
      {validating && !validation && <Spinner label="Validando precios y stock…" />}
      {invalidCount > 0 && (
        <div
          role="alert"
          className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-800"
        >
          <p>
            {invalidCount} producto(s) cambiaron o ya no están disponibles. Los precios se confirman
            con los valores vigentes del servidor.
          </p>
          <Button variant="secondary" onClick={removeUnavailable} className="mt-2">
            Quitar no disponibles
          </Button>
        </div>
      )}
      <section
        aria-label="Productos en el carrito"
        className="relative overflow-hidden rounded-[var(--sv-radius-xl)] bg-[var(--sv-space)] p-4 text-white sm:p-6"
        style={{ border: 'var(--sv-border-ghost)' }}
      >
        <div aria-hidden="true" className="sv-grid-lines absolute inset-0" />
        <div className="relative">
          <ul className="space-y-3">
            {lines.map((line) => {
              const info = byId.get(line.variantId);
              return (
                <li
                  key={line.variantId}
                  className="sv-glass p-4"
                  style={{ borderRadius: 'var(--sv-radius-card)' }}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      {info?.image ? (
                        <img
                          src={`/${info.image.path}`}
                          alt={info.image.alt ?? info.name ?? 'Producto'}
                          className="h-[72px] w-[72px] shrink-0 rounded-[var(--sv-radius-md)] object-cover"
                          style={{ border: 'var(--sv-border-dark)' }}
                          loading="lazy"
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-[var(--sv-radius-md)] bg-white/[0.04] text-lg font-extrabold text-[var(--sv-fog)]"
                        >
                          {(info?.name ?? '?').slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        {info?.productSlug ? (
                          <Link
                            to={`/producto/${info.productSlug}`}
                            className="font-semibold text-white hover:underline"
                          >
                            {info?.name ?? 'Validando…'}
                          </Link>
                        ) : (
                          <p className="font-semibold text-white">{info?.name ?? 'Validando…'}</p>
                        )}
                        {info?.variantName && (
                          <p className="text-xs text-[var(--sv-fog)]">
                            Variante: {info.variantName}
                            {info.sku ? ` · SKU ${info.sku}` : ''}
                          </p>
                        )}
                        {info && !info.ok && info.reason && (
                          <p>
                            <Badge tone="red">{REASON_LABELS[info.reason]}</Badge>
                            {info.stock !== null && (
                              <span className="text-xs text-[var(--sv-fog)]">
                                {' '}
                                (stock: {info.stock})
                              </span>
                            )}
                          </p>
                        )}
                        {info?.ok && (
                          <p className="text-sm text-[var(--sv-ink-inverse)]">
                            {formatARS(info.price ?? '0')} c/u · Subtotal{' '}
                            {formatARS(String(Number(info.price ?? '0') * line.quantity))}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="dark"
                        aria-label={`Reducir cantidad de ${info?.name ?? line.variantId}`}
                        onClick={() => setQuantity(line.variantId, line.quantity - 1)}
                        className="px-2.5"
                      >
                        −
                      </Button>
                      <input
                        type="number"
                        aria-label={`Cantidad de ${info?.name ?? line.variantId}`}
                        min={1}
                        max={99}
                        value={line.quantity}
                        onChange={(event) =>
                          setQuantity(line.variantId, Number(event.target.value) || 1)
                        }
                        className="w-16 rounded-[var(--sv-radius-md)] border border-white/20 bg-white/10 px-2 py-1.5 text-center text-white"
                      />
                      <Button
                        variant="dark"
                        aria-label={`Aumentar cantidad de ${info?.name ?? line.variantId}`}
                        onClick={() => setQuantity(line.variantId, line.quantity + 1)}
                        className="px-2.5"
                      >
                        +
                      </Button>
                    </div>
                    <Button variant="secondary" onClick={() => remove(line.variantId)}>
                      Quitar
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          {validation && (
            <div className="mt-4 rounded-[var(--sv-radius-lg)] bg-[var(--sv-black)] p-5 text-right md:p-6">
              <p className="text-sm text-[var(--sv-ink-inverse)]">
                Subtotal estimado ({validation.okCount} de {validation.totalCount} ítems válidos)
              </p>
              <p className="mt-1 text-3xl font-extrabold tracking-tight text-[var(--sv-cyan)]">
                {formatARS(validation.subtotal, validation.currency)}
              </p>
              <p className="mt-1 text-xs text-[var(--sv-fog)]">
                Calculado en el servidor con precios vigentes.
              </p>
            </div>
          )}
        </div>
      </section>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={clear}>
          Vaciar carrito
        </Button>
        <Button onClick={() => navigate('/checkout')}>Iniciar compra</Button>
      </div>
    </div>
  );
}
