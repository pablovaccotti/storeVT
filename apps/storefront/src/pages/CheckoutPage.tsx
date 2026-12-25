import { useCallback, useEffect, useRef, useState } from 'react';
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

const SHIPPING_LABELS: Record<string, string> = {
  pickup: 'Retiro en local',
  local_delivery: 'Entrega local',
  standard_shipping: 'Envío estándar',
};

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Efectivo al retirar',
  transfer: 'Transferencia bancaria',
};

function paymentOptions(payment: CheckoutView['payment']) {
  const options: Array<{ value: string; label: string }> = [];
  if (payment.cashEnabled) {
    options.push({ value: 'cash', label: 'Efectivo al retirar' });
  }
  if (payment.transferEnabled) {
    options.push({ value: 'transfer', label: 'Transferencia' });
  }
  return options;
}

function selectedPaymentOf(
  value: string | undefined,
  options: Array<{ value: string; label: string }>,
): string {
  if (value && options.some((option) => option.value === value)) {
    return value;
  }
  return options[0]?.value ?? '';
}

function TransferDetails({ payment }: { payment: CheckoutView['payment'] }) {
  if (!payment.transferAlias && !payment.transferHolder && !payment.transferInstructions) {
    return (
      <p className="text-xs text-slate-400">
        La tienda no cargó datos bancarios todavía: coordiná los datos de transferencia antes de
        pagar.
      </p>
    );
  }
  return (
    <dl className="space-y-1 rounded border border-white/15 p-3 text-sm">
      <p className="font-semibold text-[var(--sv-cyan)]">Datos para transferir</p>
      {payment.transferAlias && (
        <div className="flex justify-between gap-3">
          <dt className="text-slate-400">Alias / CBU</dt>
          <dd>{payment.transferAlias}</dd>
        </div>
      )}
      {payment.transferHolder && (
        <div className="flex justify-between gap-3">
          <dt className="text-slate-400">Titular</dt>
          <dd>{payment.transferHolder}</dd>
        </div>
      )}
      {payment.transferInstructions && (
        <div>
          <dt className="text-slate-400">Instrucciones</dt>
          <dd className="whitespace-pre-line">{payment.transferInstructions}</dd>
        </div>
      )}
    </dl>
  );
}

function shippingLabel(method: string | null): string {
  return (method && SHIPPING_LABELS[method]) ?? 'Sin método';
}

function savedAddressOf(session: CheckoutView['session']): Record<string, string> {
  return typeof session.address === 'object' && session.address !== null
    ? (session.address as Record<string, string>)
    : {};
}

type ShippingRecoveryAction = 'review' | 'address' | 'shipping';

interface ShippingIssue {
  action: ShippingRecoveryAction;
  actionLabel: string;
  message: string;
}

const SHIPPING_ISSUES: Record<string, ShippingIssue> = {
  SHIPPING_CHANGED: {
    action: 'review',
    actionLabel: 'Verificar resumen',
    message: 'La tarifa o el método de envío cambió: verificá el resumen antes de confirmar.',
  },
  SHIPPING_UNAVAILABLE: {
    action: 'address',
    actionLabel: 'Revisar entrega',
    message:
      'No hay una tarifa de envío confirmada para esta tienda: revisá la entrega o elegí retiro en local.',
  },
  SHIPPING_METHOD_INVALID: {
    action: 'shipping',
    actionLabel: 'Elegir otro método',
    message: 'El método de envío no es válido: elegí uno disponible.',
  },
  SHIPPING_ADDRESS_REQUIRED: {
    action: 'address',
    actionLabel: 'Completar dirección',
    message: 'Completá la dirección de entrega para cotizar el envío.',
  },
  SHIPPING_NOT_COVERED: {
    action: 'address',
    actionLabel: 'Cambiar dirección o retirar',
    message:
      'La dirección no está dentro de una zona de entrega habilitada. Podés cambiarla o elegir retiro en local.',
  },
  SHIPPING_MANUAL_QUOTE_REQUIRED: {
    action: 'address',
    actionLabel: 'Coordinar por WhatsApp',
    message: 'La dirección requiere coordinar el envío por WhatsApp antes de confirmar la compra.',
  },
  SHIPPING_QUOTE_EXPIRED: {
    action: 'shipping',
    actionLabel: 'Recotizar envío',
    message: 'La cotización de envío expiró: volvé a elegir el método de envío.',
  },
  SHIPPING_PICKUP_DISABLED: {
    action: 'address',
    actionLabel: 'Elegir entrega',
    message: 'El retiro en el local no está habilitado: elegí otra forma de entrega.',
  },
  SHIPPING_DISABLED: {
    action: 'address',
    actionLabel: 'Elegir retiro',
    message: 'El envío a domicilio no está habilitado: elegí retiro en local si está disponible.',
  },
  SHIPPING_INVALID_POSTAL_CODE: {
    action: 'address',
    actionLabel: 'Corregir código postal',
    message: 'El código postal no es válido: revisá la dirección de entrega.',
  },
  SHIPPING_CARRIER_NOT_CONFIGURED: {
    action: 'shipping',
    actionLabel: 'Elegir otro método',
    message:
      'El transportista seleccionado no está configurado. Elegí otro método disponible o retiro en local.',
  },
  SHIPPING_MISSING_LOGISTICS_DATA: {
    action: 'address',
    actionLabel: 'Revisar productos',
    message:
      'Faltan peso o dimensiones de un producto para cotizar el envío. Escribinos para coordinar la entrega.',
  },
};

function shippingIssueOf(err: unknown): ShippingIssue | null {
  if (!(err instanceof ApiError)) {
    return null;
  }
  return SHIPPING_ISSUES[err.code] ?? null;
}

function shippingIssueHint(action: ShippingRecoveryAction): string {
  if (action === 'address') {
    return 'Corregí la entrega para poder confirmar la compra.';
  }
  if (action === 'shipping') {
    return 'Elegí un método de envío disponible para poder confirmar la compra.';
  }
  return 'La tarifa de envío cambió. Verificá el resumen nuevamente para poder confirmar.';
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
  const shippingIssue = shippingIssueOf(err);
  if (shippingIssue) {
    return shippingIssue.message;
  }
  if (err instanceof ApiError && err.code === 'PAYMENT_METHOD_UNAVAILABLE') {
    return 'El método de pago elegido no está disponible: elegí otra opción.';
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
  const confirmingRef = useRef(false);
  const [shippingIssue, setShippingIssue] = useState<ShippingIssue | null>(null);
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
      // El consentimiento de recuperación es booleano en el servidor y el
      // formulario lo maneja como checkbox ('on'/''). Al reanudar se refleja
      // el valor guardado para no revocarlo sin querer al reenviar.
      if (
        typeof contact === 'object' &&
        contact !== null &&
        (contact as { recoveryOptIn?: unknown }).recoveryOptIn === true &&
        (next['recoveryOptIn'] ?? '') === ''
      ) {
        next['recoveryOptIn'] = 'on';
        changed = true;
      }
      return changed ? next : previous;
    });
  }, [view]);

  // La selección de envío debe existir en la cotización vigente: si cambió la
  // zona o el fulfillment, se elige el primer método disponible del servidor.
  useEffect(() => {
    if (!view) {
      return;
    }
    const methods = view.shipping?.methods.map((method) => method.method) ?? [];
    setForm((previous) => {
      const next = { ...previous };
      let changed = false;
      if (!next['fulfillment'] && view.session.fulfillment) {
        next['fulfillment'] = view.session.fulfillment;
        changed = true;
      }
      if (methods.length > 0 && !methods.some((method) => method === next['shipping'])) {
        next['shipping'] = methods[0] as string;
        changed = true;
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
      setShippingIssue(null);
    } catch (err) {
      setError(errorMessage(err));
      // Solo un avance exitoso renueva el baseline; un fallo no debe
      // desbloquear la confirmación si el envío seguía pendiente.
      const issue = shippingIssueOf(err);
      if (issue) {
        setShippingIssue(issue);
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
    if (confirmingRef.current || shippingIssue || view?.session.review.total == null) {
      return;
    }
    confirmingRef.current = true;
    setConfirming(true);
    setError(null);
    try {
      const created = await createOrder(STORE_SLUG);
      navigate(`/pedido/${created.order.number}`);
    } catch (err) {
      setError(errorMessage(err));
      const issue = shippingIssueOf(err);
      if (issue) {
        setShippingIssue(issue);
      }
      try {
        setView(await getCheckout(STORE_SLUG));
      } catch {
        // Sin red se conserva la vista local hasta el reintento.
      }
    } finally {
      confirmingRef.current = false;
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

  const { session, cart, shipping, payment } = view;
  const availablePaymentOptions = paymentOptions(payment);
  const selectedPayment = selectedPaymentOf(form['payment'], availablePaymentOptions);
  const stepIndex = STEPS.indexOf(session.currentStep as (typeof STEPS)[number]);
  const invalidItems = cart.items.filter((item) => !item.ok);

  // Salida de SHIPPING: el servidor valida el destino y conserva la dirección
  // ya guardada; el cliente nunca puede saltarse pasos.
  const returnToAddress = (fulfillment?: 'pickup' | 'delivery') => {
    const next = fulfillment ?? (session.fulfillment === 'pickup' ? 'pickup' : 'delivery');
    if (next === 'pickup') {
      setForm((previous) => ({ ...previous, fulfillment: 'pickup' }));
      void submitStep('ADDRESS', { fulfillment: 'pickup' });
      return;
    }
    const saved = savedAddressOf(session);
    setForm((previous) => ({ ...previous, fulfillment: 'delivery' }));
    void submitStep('ADDRESS', {
      fulfillment: 'delivery',
      street: form['street'] || saved['street'] || '',
      number: form['number'] || saved['number'] || '',
      floor: form['floor'] || saved['floor'] || null,
      city: form['city'] || saved['city'] || '',
      province: form['province'] || saved['province'] || '',
      postalCode: form['postalCode'] || saved['postalCode'] || '',
      notes: form['notes'] || saved['notes'] || null,
    });
  };

  const recoverShipping = () => {
    if (!shippingIssue) {
      return;
    }
    if (shippingIssue.action === 'review') {
      void submitStep('REVIEW', {});
      return;
    }
    if (shippingIssue.action === 'address') {
      returnToAddress();
      return;
    }
    const method = form['shipping'] || shipping?.methods[0]?.method;
    if (!method) {
      returnToAddress();
      return;
    }
    void submitStep('SHIPPING', { method });
  };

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
              <dt className="text-slate-300">Entrega</dt>
              <dd>{session.fulfillment === 'pickup' ? 'Retiro en local' : 'Envío a domicilio'}</dd>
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
              // Consentimiento explícito (D16/D21): sin marcar, no se envía
              // ningún recordatorio de carrito abandonado.
              recoveryOptIn: form['recoveryOptIn'] === 'on',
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
          <label className="flex items-start gap-2 text-sm text-slate-300">
            <input
              type="checkbox"
              className="mt-1"
              checked={form['recoveryOptIn'] === 'on'}
              onChange={(event) => setField('recoveryOptIn', event.target.checked ? 'on' : '')}
            />
            <span>Quiero recibir un recordatorio por email si dejo mi carrito sin terminar.</span>
          </label>
          <Button type="submit" disabled={saving}>
            {saving ? 'Guardando…' : 'Continuar'}
          </Button>
        </form>
      )}

      {session.currentStep === 'ADDRESS' && (
        <form
          aria-label="Entrega"
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const fulfillment = form['fulfillment'] ?? 'delivery';
            void submitStep(
              'ADDRESS',
              fulfillment === 'pickup'
                ? { fulfillment: 'pickup' }
                : {
                    fulfillment: 'delivery',
                    street: form['street'] ?? '',
                    number: form['number'] ?? '',
                    city: form['city'] ?? '',
                    province: form['province'] ?? '',
                    postalCode: form['postalCode'] ?? '',
                  },
            );
          }}
        >
          <SelectInput
            aria-label="Forma de entrega"
            value={form['fulfillment'] ?? 'delivery'}
            onChange={(event) => setField('fulfillment', event.target.value)}
          >
            <option value="delivery">Envío a domicilio</option>
            <option value="pickup">Retiro en local (sin cargo)</option>
          </SelectInput>

          {(form['fulfillment'] ?? 'delivery') === 'pickup' ? (
            <div className="space-y-1 rounded border border-white/15 p-3 text-sm">
              <p className="font-semibold text-[var(--sv-cyan)]">
                {shipping?.pickup.address ?? 'Molinedo 2502, Lanús Oeste'}
              </p>
              <p className="text-slate-300">
                {shipping?.pickup.hours ?? 'Lunes a sábado, de 10:00 a 17:00'}
              </p>
              {shipping?.pickup.instructions && (
                <p className="text-xs text-slate-200">{shipping.pickup.instructions}</p>
              )}
              <p className="text-xs text-[var(--sv-fog)]">
                {shipping?.pickup.coordinationNote ??
                  'Coordinamos la entrega por teléfono antes de despachar.'}{' '}
                El retiro es gratuito.
              </p>
            </div>
          ) : (
            <>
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
            </>
          )}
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
            void submitStep('SHIPPING', { method: form['shipping'] ?? '' });
          }}
        >
          {shipping?.methods.length ? (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-slate-300">
                Opciones disponibles para tu compra
              </legend>
              {shipping.methods.map((method) => (
                <label
                  key={method.method}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded border border-white/15 p-3 text-sm"
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="shipping"
                      value={method.method}
                      checked={(form['shipping'] ?? '') === method.method}
                      onChange={(event) => setField('shipping', event.target.value)}
                    />
                    <span>
                      {method.label}
                      {method.freeShippingApplied && (
                        <span className="ml-2 text-xs text-[var(--sv-cyan)]">Envío gratis</span>
                      )}
                      {(method.estimatedDaysMin != null || method.estimatedDaysMax != null) && (
                        <span className="block text-xs text-[var(--sv-fog)]">
                          Tiempo estimado:{' '}
                          {method.estimatedDaysMin != null && method.estimatedDaysMax != null
                            ? `${method.estimatedDaysMin} a ${method.estimatedDaysMax} días hábiles`
                            : `${method.estimatedDaysMin ?? method.estimatedDaysMax} días hábiles`}
                        </span>
                      )}
                    </span>
                  </span>
                  <span>{formatARS(method.total, cart.currency)}</span>
                </label>
              ))}
            </fieldset>
          ) : shipping?.coverage === 'MANUAL_QUOTE_REQUIRED' ? (
            <div
              role="status"
              className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800"
            >
              <p>
                {shipping.manualQuote?.message ??
                  'La dirección requiere coordinar el envío por WhatsApp antes de confirmar la compra.'}
              </p>
              {shipping.manualQuote?.whatsappUrl ? (
                <a
                  className="inline-block underline"
                  href={shipping.manualQuote.whatsappUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Coordinar envío por WhatsApp
                </a>
              ) : (
                <p>
                  Escribinos por WhatsApp para coordinar el envío. También podés elegir retiro en
                  local.
                </p>
              )}
            </div>
          ) : (
            <p
              role="status"
              className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800"
            >
              {shipping?.coverage === 'NOT_COVERED'
                ? 'No hay entrega a domicilio para esa dirección. Podés volver y elegir retiro en local.'
                : shipping?.coverage === 'ADDRESS_REQUIRED'
                  ? 'Falta la dirección de entrega: volvé al paso anterior.'
                  : shipping?.coverage === 'INVALID_POSTAL_CODE'
                    ? 'El código postal no es válido o no corresponde a la provincia. Volvé a revisar la dirección.'
                    : shipping?.coverage === 'SHIPPING_DISABLED'
                      ? 'El envío a domicilio no está habilitado en esta tienda. Podés elegir retiro en local.'
                      : shipping?.coverage === 'PICKUP_DISABLED'
                        ? 'El retiro en local no está habilitado. Elegí envío a domicilio.'
                        : shipping?.unavailableReason === 'MISSING_LOGISTICS_DATA'
                          ? 'Faltan peso o dimensiones de un producto para cotizar el envío. Escribinos para coordinar la entrega.'
                          : shipping?.unavailableReason === 'CARRIER_NOT_CONFIGURED'
                            ? 'El transportista seleccionado no está configurado. Podés elegir retiro en local.'
                            : 'La tienda todavía no tiene una tarifa de entrega operativa para esta dirección. Podés elegir retiro en local.'}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={saving || !shipping?.methods.length}>
              {saving ? 'Guardando…' : 'Continuar'}
            </Button>
            <Button variant="secondary" disabled={saving} onClick={() => returnToAddress()}>
              Volver a entrega
            </Button>
            {!shipping?.methods.length && (
              <Button
                variant="secondary"
                disabled={saving}
                onClick={() => returnToAddress('pickup')}
              >
                Elegir retiro en local
              </Button>
            )}
          </div>
        </form>
      )}

      {session.currentStep === 'PAYMENT' && (
        <form
          aria-label="Método de pago"
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (selectedPayment) {
              void submitStep('PAYMENT', { method: selectedPayment });
            }
          }}
        >
          {availablePaymentOptions.length === 0 ? (
            <p role="alert" className="text-sm text-amber-300">
              La tienda no tiene métodos de pago habilitados en este momento.
            </p>
          ) : (
            <SelectInput
              aria-label="Método de pago"
              value={selectedPayment}
              onChange={(event) => setField('payment', event.target.value)}
            >
              {availablePaymentOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </SelectInput>
          )}
          {selectedPayment === 'transfer' && <TransferDetails payment={payment} />}
          <Button type="submit" disabled={saving || availablePaymentOptions.length === 0}>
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
          {session.paymentMethod && (
            <p className="text-sm text-slate-300">
              Método de pago:{' '}
              <span className="font-semibold text-white">
                {PAYMENT_LABELS[session.paymentMethod] ?? session.paymentMethod}
              </span>
            </p>
          )}
          {session.paymentMethod === 'transfer' && <TransferDetails payment={payment} />}
          {session.paymentMethod === 'cash' && (
            <p className="text-xs text-[var(--sv-fog)]">
              El pago en efectivo se abona al retirar el pedido o al recibirlo. La tienda registra
              el cobro al entregarlo.
            </p>
          )}
          {shippingIssue && (
            <p role="status" className="text-sm text-amber-300">
              {shippingIssueHint(shippingIssue.action)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {(!shippingIssue || shippingIssue.action === 'review') && (
              <Button
                variant="secondary"
                disabled={saving || confirming}
                onClick={() => void submitStep('REVIEW', {})}
              >
                {saving ? 'Verificando…' : 'Verificar resumen'}
              </Button>
            )}
            {shippingIssue && shippingIssue.action !== 'review' && (
              <Button variant="secondary" disabled={saving || confirming} onClick={recoverShipping}>
                {shippingIssue.actionLabel}
              </Button>
            )}
            <Button
              disabled={
                saving || confirming || shippingIssue !== null || session.review.total === null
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
