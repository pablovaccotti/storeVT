import { Link } from 'react-router-dom';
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
        <h1 className="text-2xl font-bold">Carrito</h1>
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
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Carrito</h1>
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
      <ul className="space-y-2">
        {lines.map((line) => {
          const info = byId.get(line.variantId);
          return (
            <li key={line.variantId} className="rounded border bg-white p-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{info?.name ?? 'Validando…'}</p>
                  {info && !info.ok && info.reason && (
                    <p>
                      <Badge tone="red">{REASON_LABELS[info.reason]}</Badge>
                      {info.stock !== null && (
                        <span className="text-xs"> (stock: {info.stock})</span>
                      )}
                    </p>
                  )}
                  {info?.ok && (
                    <p className="text-sm text-slate-600">
                      {formatARS(info.price ?? '0')} c/u · Subtotal{' '}
                      {formatARS(String(Number(info.price ?? '0') * line.quantity))}
                    </p>
                  )}
                </div>
                <label className="flex items-center gap-1 text-sm">
                  Cant.
                  <input
                    type="number"
                    aria-label={`Cantidad de ${info?.name ?? line.variantId}`}
                    min={1}
                    max={99}
                    value={line.quantity}
                    onChange={(event) =>
                      setQuantity(line.variantId, Number(event.target.value) || 1)
                    }
                    className="w-16 rounded border border-slate-300 px-2 py-1"
                  />
                </label>
                <Button variant="secondary" onClick={() => remove(line.variantId)}>
                  Quitar
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {validation && (
        <div className="rounded border bg-white p-4 text-right">
          <p className="text-sm text-slate-500">
            Subtotal estimado ({validation.okCount} de {validation.totalCount} ítems válidos)
          </p>
          <p className="text-2xl font-bold">
            {formatARS(validation.subtotal, validation.currency)}
          </p>
          <p className="text-xs text-slate-500">Calculado en el servidor con precios vigentes.</p>
        </div>
      )}
      <div className="flex gap-2">
        <Button variant="secondary" onClick={clear}>
          Vaciar carrito
        </Button>
      </div>
    </div>
  );
}
