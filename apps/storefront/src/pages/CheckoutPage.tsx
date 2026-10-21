import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { STORE_SLUG } from '../lib/config.js';
import { advanceCheckout, ApiError, createOrder, getCheckout, startCheckout } from '../lib/api.js';
import type { CheckoutView } from '../lib/api.js';
import { formatARS } from '../lib/format.js';
import { Button, EmptyState, ErrorBox, SelectInput, Spinner, TextInput } from '../components/ui.js';

const STEPS = ['CONTACT', 'ADDRESS', 'SHIPPING', 'PAYMENT', 'REVIEW'] as const;

const STEP_LABELS: Record<string, string> = {
  CONTACT: 'Contacto',
  ADDRESS: 'Entrega',
  SHIPPING: 'Envío',
  PAYMENT: 'Pago',
  REVIEW: 'Resumen',
};

const SHIPPING_OPTIONS = [
  { value: 'pickup', label: 'Retiro en local' },
  { value: 'local_delivery', label: 'Entrega local' },
  { value: 'standard_shipping', label: 'Envío estándar' },
];

const PAYMENT_OPTIONS = [
  { value: 'mercadopago', label: 'Mercado Pago (próximamente)' },
  { value: 'cash', label: 'Efectivo al retirar' },
  { value: 'transfer', label: 'Transferencia' },
];

function shippingLabel(method: string | null): string {
  return SHIPPING_OPTIONS.find((option) => option.value === method)?.label ?? 'Sin método';
}

function blocksShippingConfirmation(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    (err.code === 'SHIPPING_CHANGED' || err.code === 'SHIPPING_UNAVAILABLE')
  );
}

function errorMessage(err: unknown): string {
  if (err instanceof ApiError && err.code === 'CART_EMPTY') {
    return 'Tu carrito está vacío: agregá productos antes de comprar.';
  }
  if (err instanceof ApiError && err.code === 'CART_INVALID') {
    return 'El carrito cambió (precios o stock): revisá el resumen.';
  }
  if (err instanceof ApiError && err.code === 'CART_CHANGED') {
    return 'Los precios cambiaron desde tu revisión: verificá el resumen antes de confirmar.';
  }
  if (err instanceof ApiError && err.code === 'INSUFFICIENT_STOCK') {
    return 'No hay stock suficiente para completar la compra: volvé al carrito.';
  }
  if (err instanceof ApiError && err.code === 'CHECKOUT_INCOMPLETE') {
    return 'Faltan datos de la compra: completá los pasos anteriores.';
  }
  if (err instanceof ApiError && err.code === 'CHECKOUT_EXPIRED') {
    return 'La compra expiró: volvé a empezarla.';
  }
  if (err instanceof ApiError && err.code === 'SHIPPING_CHANGED') {
    return 'La tarifa o el método de envío cambió: verificá el resumen antes de confirmar.';
  }
  if (err instanceof ApiError && err.code === 'SHIPPING_UNAVAILABLE') {
    return 'No hay una tarifa de envío confirmada para esta tienda: no se puede confirmar la compra.';
  }
  if (err instanceof ApiError && err.code === 'SHIPPING_METHOD_INVALID') {
    return 'El método de envío no es válido: elegí uno disponible.';
  }
  if (err instanceof ApiError && err.code === 'ORDER_NOT_CANCELLABLE') {
    return 'Este pedido ya no se puede cancelar.';
  }
  return err instanceof Error ? err.message : 'No se pudo continuar con la compra';
}

export function CheckoutPage() {
  const navigate = useNavigate();
  const [view, setView] = useState<CheckoutView | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [shippingNeedsReview, setShippingNeedsReview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Reanuda si hay sesión vigente; si no, la crea del carrito.
      const resumed = await getCheckout(STORE_SLUG).catch((err: unknown) => {
        if (err instanceof ApiError && err.code === 'CHECKOUT_NOT_FOUND') {
          return null;
        }
        throw err;
      });
      setView(resumed ?? (await startCheckout(STORE_SLUG)));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Precarga formularios con lo ya guardado en el servidor (al reanudar o
  // recargar). No pisa lo que el usuario ya escribió ni guarda tokens.
  useEffect(() => {
    const contact = view?.session.contact;
    const address = view?.session.address;
    if (!contact && !address) {
      return;
    }
    setForm((previous) => {
      const next = { ...previous };
      let changed = false;
      for (const [key, value] of Object.entries({
        ...(typeof contact === 'object' && contact !== null ? contact : {}),
        ...(typeof address === 'object' && address !== null ? address : {}),
      } as Record<string, unknown>)) {
        if ((next[key] ?? '') === '' && typeof value === 'string' && value !== '') {
          next[key] = value;
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [view]);

  const setField = (name: string, value: string) =>
    setForm((previous) => ({ ...previous, [name]: value }));

  const submitStep = async (step: string, data: unknown) => {
    setSaving(true);
    // El formulario se conserva ante errores recuperables (no se limpia).
    try {
      const updated = await advanceCheckout(STORE_SLUG, step, data);
      setView(updated);
      setError(null);
      if (step === 'REVIEW') {
        setShippingNeedsReview(false);
      }
    } catch (err) {
      setError(errorMessage(err));
      // Solo un REVIEW exitoso renueva el baseline; un fallo no debe
      // desbloquear la confirmación si el envío seguía pendiente.
      if (step === 'REVIEW' && blocksShippingConfirmation(err)) {
        setShippingNeedsReview(true);
      }
      // Relee la sesión para reflejar el estado canónico del servidor.
      try {
        setView(await getCheckout(STORE_SLUG));
      } catch {
        // Sin red se conserva la vista local hasta el reintento.
      }
    } finally {
      setSaving(false);
    }
  };

  // Confirmar compra: una sola petición en vuelo; el backend es idempotente
  // (reintento seguro ante timeout: devuelve el pedido existente). No se
  // crea otra sesión ni se limpia el carrito antes de la confirmación.
  const confirmOrder = async () => {
    if (confirming || shippingNeedsReview || view?.session.review.total == null) {
      return;
    }
    setConfirming(true);
    setError(null);
    try {
      const created = await createOrder(STORE_SLUG);
      navigate(`/pedido/${created.order.number}`);
    } catch (err) {
      setError(errorMessage(err));
      if (blocksShippingConfirmation(err)) {
        setShippingNeedsReview(true);
      }
      try {
        setView(await getCheckout(STORE_SLUG));
      } catch {
        // Sin red se conserva la vista local hasta el reintento.
      }
    } finally {
      setConfirming(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <h1 className="text-3xl font-extrabold tracking-tight">Compra</h1>
        <Spinner label="Preparando tu compra…" />
      </div>
    );
  }

  if (!view) {
    return (
      <div className="space-y-4">
        <h1 className="text-3xl font-extrabold tracking-tight">Compra</h1>
        {error && <ErrorBox message={error} onRetry={() => void load()} />}
        <EmptyState title="No hay compra en curso" hint="Empezá desde tu carrito." />
        <Link to="/carrito">
          <Button>Volver al carrito</Button>
        </Link>
      </div>
    );
  }

  const { session, cart } = view;
  const stepIndex = STEPS.indexOf(session.currentStep as (typeof STEPS)[number]);
  const invalidItems = cart.items.filter((item) => !item.ok);

  return (
    <div className="space-y-5">
      <h1 className="text-3xl font-extrabold tracking-tight">Compra</h1>
      <ol className="flex flex-wrap gap-2" aria-label="Pasos de la compra">
        {STEPS.map((step, index) => (
          <li
            key={step}
            aria-current={index === stepIndex ? 'step' : undefined}
            className={`rounded-full px-3 py-1 text-sm ${
              index < stepIndex
                ? 'bg-[var(--sv-cyan)] text-black'
                : index === stepIndex
                  ? 'border border-[var(--sv-cyan)] text-white'
                  : 'border border-white/15 text-slate-400'
            }`}
          >
            {STEP_LABELS[step]}
          </li>
        ))}
      </ol>

      {error && <ErrorBox message={error} onRetry={() => void load()} />}

      {invalidItems.length > 0 && (
        <div
          role="alert"
          className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-800"
        >
          <p>
            Algunos productos cambiaron o ya no están disponibles. Actualizalos en el{' '}
            <Link to="/carrito" className="underline">
              carrito
            </Link>{' '}
            para continuar.
          </p>
        </div>
      )}

      <section
        aria-label="Resumen de la compra"
        className="rounded-[var(--sv-radius-xl)] bg-[var(--sv-space)] p-4 text-white sm:p-6"
        style={{ border: 'var(--sv-border-ghost)' }}
      >
        <ul className="space-y-2">
          {cart.items.map((item) => (
            <li key={item.variantId} className="flex justify-between gap-3 text-sm">
              <span className="min-w-0 flex-1">
                {item.name ?? item.variantId} × {item.quantity}
                {!item.ok && item.reason && (
                  <span className="ml-2 text-amber-300">({item.reason})</span>
                )}
              </span>
              <span className="text-right">
                {item.price ? formatARS(item.price, cart.currency) : '—'}
                <span className="block text-xs text-slate-400">c/u</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-right text-xs uppercase tracking-wide text-slate-400">
          Subtotal de productos
        </p>
        <p className="mt-1 text-right text-2xl font-extrabold text-[var(--sv-cyan)]">
          {formatARS(cart.subtotal, cart.currency)}
        </p>
        <p className="mt-1 text-right text-xs text-[var(--sv-fog)]">
          Calculado en el servidor con precios vigentes.
        </p>
        {session.currentStep === 'REVIEW' && (
          <dl
            aria-label="Totales revisados"
            className="mt-4 space-y-2 border-t border-white/10 pt-3 text-sm"
          >
            <div className="flex justify-between gap-3">
              <dt className="text-slate-300">Subtotal revisado</dt>
              <dd>
                {session.review.subtotal === null
                  ? '—'
                  : formatARS(session.review.subtotal, cart.currency)}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-slate-300">
                Envío ({shippingLabel(session.review.shippingMethod)})
              </dt>
              <dd>
                {session.review.shippingTotal === null
                  ? 'A confirmar'
                  : formatARS(session.review.shippingTotal, cart.currency)}
              </dd>
            </div>
            <div className="flex justify-between gap-3 text-base font-bold">
              <dt>Total</dt>
              <dd>
                {session.review.total === null
                  ? 'A confirmar'
                  : formatARS(session.review.total, cart.currency)}
              </dd>
            </div>
          </dl>
        )}
        {session.currentStep === 'REVIEW' && session.review.total === null && (
          <p role="status" className="mt-3 text-xs text-amber-300">
            La tarifa de envío todavía no está confirmada. Verificá el resumen para obtenerla.
          </p>
        )}
      </section>

      {session.currentStep === 'CONTACT' && (
        <form
          aria-label="Datos de contacto"
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submitStep('CONTACT', {
              name: form['name'] ?? '',
              email: form['email'] ?? '',
              phone: form['phone'] ?? '',
            });
          }}
        >
          <TextInput
            aria-label="Nombre y apellido"
            placeholder="Nombre y apellido"
            value={form['name'] ?? ''}
            onChange={(event) => setField('name', event.target.value)}
          />
          <TextInput
            aria-label="Correo"
            placeholder="Correo"
            type="email"
            value={form['email'] ?? ''}
            onChange={(event) => setField('email', event.target.value)}
          />
          <TextInput
            aria-label="Teléfono"
            placeholder="Teléfono"
            value={form['phone'] ?? ''}
            onChange={(event) => setField('phone', event.target.value)}
          />
          <Button type="submit" disabled={saving}>
            {saving ? 'Guardando…' : 'Continuar'}
          </Button>
        </form>
      )}

      {session.currentStep === 'ADDRESS' && (
        <form
          aria-label="Dirección de entrega"
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submitStep('ADDRESS', {
              street: form['street'] ?? '',
              number: form['number'] ?? '',
              city: form['city'] ?? '',
              province: form['province'] ?? '',
              postalCode: form['postalCode'] ?? '',
            });
          }}
        >
          <TextInput
            aria-label="Calle"
            placeholder="Calle"
            value={form['street'] ?? ''}
            onChange={(event) => setField('street', event.target.value)}
          />
          <TextInput
            aria-label="Altura"
            placeholder="Altura"
            value={form['number'] ?? ''}
            onChange={(event) => setField('number', event.target.value)}
          />
          <TextInput
            aria-label="Ciudad"
            placeholder="Ciudad"
            value={form['city'] ?? ''}
            onChange={(event) => setField('city', event.target.value)}
          />
          <TextInput
            aria-label="Provincia"
            placeholder="Provincia"
            value={form['province'] ?? ''}
            onChange={(event) => setField('province', event.target.value)}
          />
          <TextInput
            aria-label="Código postal"
            placeholder="Código postal"
            value={form['postalCode'] ?? ''}
            onChange={(event) => setField('postalCode', event.target.value)}
          />
          <Button type="submit" disabled={saving}>
            {saving ? 'Guardando…' : 'Continuar'}
          </Button>
        </form>
      )}

      {session.currentStep === 'SHIPPING' && (
        <form
          aria-label="Método de envío"
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submitStep('SHIPPING', { method: form['shipping'] ?? 'pickup' });
          }}
        >
          <SelectInput
            aria-label="Método de envío"
            value={form['shipping'] ?? 'pickup'}
            onChange={(event) => setField('shipping', event.target.value)}
          >
            {SHIPPING_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectInput>
          <Button type="submit" disabled={saving}>
            {saving ? 'Guardando…' : 'Continuar'}
          </Button>
        </form>
      )}

      {session.currentStep === 'PAYMENT' && (
        <form
          aria-label="Método de pago"
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void submitStep('PAYMENT', { method: form['payment'] ?? 'mercadopago' });
          }}
        >
          <SelectInput
            aria-label="Método de pago"
            value={form['payment'] ?? 'mercadopago'}
            onChange={(event) => setField('payment', event.target.value)}
          >
            {PAYMENT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectInput>
          <Button type="submit" disabled={saving}>
            {saving ? 'Guardando…' : 'Continuar'}
          </Button>
        </form>
      )}

      {session.currentStep === 'REVIEW' && (
        <div className="space-y-3 rounded-[var(--sv-radius-lg)] border border-white/10 p-4">
          <p className="text-sm text-slate-300">
            Revisá tu compra: al confirmar se crea el pedido pendiente de pago. Todavía no se
            confirmó ninguna compra ni se realizó ningún pago.
          </p>
          {shippingNeedsReview && (
            <p role="status" className="text-sm text-amber-300">
              La tarifa de envío cambió. Verificá el resumen nuevamente para poder confirmar.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={saving || confirming}
              onClick={() => void submitStep('REVIEW', {})}
            >
              {saving ? 'Verificando…' : 'Verificar resumen'}
            </Button>
            <Button
              disabled={
                saving || confirming || shippingNeedsReview || session.review.total === null
              }
              onClick={() => void confirmOrder()}
            >
              {confirming ? 'Confirmando…' : 'Confirmar compra'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
