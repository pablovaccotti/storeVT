import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { STORE_SLUG } from '../lib/config.js';
import { ApiError, cancelOrder, getOrder } from '../lib/api.js';
import type { OrderView } from '../lib/api.js';
import { formatARS } from '../lib/format.js';
import { Button, EmptyState, ErrorBox, Spinner } from '../components/ui.js';

const ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pendiente de pago',
  CONFIRMED: 'Confirmado',
  PREPARING: 'En preparación',
  SHIPPED: 'Enviado',
  DELIVERED: 'Entregado',
  CANCELLED: 'Cancelado',
  REFUNDED: 'Reembolsado',
};

const RESERVATION_LABELS: Record<string, string> = {
  NONE: 'Sin reserva',
  ACTIVE: 'Reserva activa',
  EXPIRED: 'Reserva vencida',
  RELEASED: 'Reserva liberada',
  CONSUMED: 'Reserva aplicada al pago',
};

function safeTrackingUrl(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }
  return /^https?:\/\/[^\s]+$/i.test(url) ? url : null;
}

function formatDate(iso: string | null): string | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
}

export function OrderPage() {
  const { number } = useParams<{ number: string }>();
  const [view, setView] = useState<OrderView | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const parsed = Number(number);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      setError('Número de pedido inválido.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setView(await getOrder(STORE_SLUG, parsed));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ORDER_NOT_FOUND') {
        setError('Pedido no encontrado.');
      } else {
        setError(err instanceof Error ? err.message : 'No se pudo cargar el pedido.');
      }
    } finally {
      setLoading(false);
    }
  }, [number]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCancel = async () => {
    const parsed = Number(number);
    if (!Number.isInteger(parsed) || parsed <= 0 || cancelling) {
      return;
    }
    setCancelling(true);
    setError(null);
    try {
      // El backend es la autoridad: responde la vista actualizada (idempotente).
      setView(await cancelOrder(STORE_SLUG, parsed));
      setConfirmingCancel(false);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ORDER_NOT_CANCELLABLE') {
        setError('Este pedido ya no se puede cancelar.');
      } else if (err instanceof ApiError && err.code === 'ORDER_NOT_FOUND') {
        setError('Pedido no encontrado.');
      } else {
        setError(err instanceof Error ? err.message : 'No se pudo cancelar el pedido.');
      }
      try {
        setView(await getOrder(STORE_SLUG, parsed));
      } catch {
        // Sin red se conserva la vista local hasta el reintento.
      }
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <h1 className="text-3xl font-extrabold tracking-tight">Pedido</h1>
        <Spinner label="Cargando el pedido…" />
      </div>
    );
  }

  if (!view) {
    return (
      <div className="space-y-4">
        <h1 className="text-3xl font-extrabold tracking-tight">Pedido</h1>
        {error && <ErrorBox message={error} onRetry={() => void load()} />}
        <EmptyState title="No hay pedido para mostrar" hint="Volvé al catálogo." />
        <Link to="/catalogo">
          <Button>Ver catálogo</Button>
        </Link>
      </div>
    );
  }

  const { order, items, reservation, payment, shipment } = view;
  const trackingHref = safeTrackingUrl(shipment?.trackingUrl);
  const isPending = order.status === 'PENDING';
  const canCancel = isPending && reservation.isActive;
  const expiredHold = isPending && !reservation.isActive && reservation.status !== 'NONE';
  const awaitingPayment =
    order.paymentStatus === 'PENDING' &&
    order.status !== 'CANCELLED' &&
    order.status !== 'REFUNDED';
  const hasTransferDetails =
    payment.transferAlias !== null ||
    payment.transferHolder !== null ||
    payment.transferInstructions !== null;

  return (
    <div className="space-y-5">
      <h1 className="text-3xl font-extrabold tracking-tight">Pedido #{order.number}</h1>

      {error && <ErrorBox message={error} onRetry={() => void load()} />}

      <section
        aria-label="Estado del pedido"
        className="rounded-[var(--sv-radius-xl)] bg-[var(--sv-space)] p-4 text-white sm:p-6"
        style={{ border: 'var(--sv-border-ghost)' }}
      >
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-[var(--sv-fog)]">Estado del pedido</dt>
            <dd className="font-semibold">{ORDER_STATUS_LABELS[order.status] ?? order.status}</dd>
          </div>
          <div>
            <dt className="text-[var(--sv-fog)]">Pago</dt>
            <dd className="font-semibold">
              {order.paymentStatus === 'PENDING'
                ? 'Pendiente (todavía no pagado)'
                : order.paymentStatus}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--sv-fog)]">Reserva de stock</dt>
            <dd className="font-semibold">
              {RESERVATION_LABELS[reservation.status] ?? reservation.status}
              {reservation.expiresAt && reservation.isActive
                ? ` · vence ${formatDate(reservation.expiresAt) ?? ''}`
                : null}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--sv-fog)]">Creado</dt>
            <dd className="font-semibold">{formatDate(order.createdAt) ?? order.createdAt}</dd>
          </div>
        </dl>
        {expiredHold && (
          <div
            role="alert"
            className="mt-3 rounded-[var(--sv-radius-md)] border border-white/10 bg-white/[0.03] p-3 text-sm text-slate-300"
          >
            <p>
              La reserva de este pedido venció o fue liberada y ya no está activo. No se puede pagar
              en este estado: empezá una nueva compra desde el carrito.
            </p>
            <Link to="/carrito" className="mt-2 inline-block">
              <Button variant="secondary">Volver al carrito</Button>
            </Link>
          </div>
        )}
        {order.status === 'CANCELLED' && (
          <div
            role="alert"
            className="mt-3 rounded-[var(--sv-radius-md)] border border-white/10 bg-white/[0.03] p-3 text-sm text-slate-300"
          >
            <p>Este pedido está cancelado. Podés recorrer el catálogo para una nueva compra.</p>
            <Link to="/catalogo" className="mt-2 inline-block">
              <Button variant="secondary">Ver catálogo</Button>
            </Link>
          </div>
        )}
      </section>

      {awaitingPayment && order.paymentMethod === 'transfer' && (
        <section
          aria-label="Datos para pagar"
          className="rounded-[var(--sv-radius-xl)] bg-[var(--sv-space)] p-4 text-white sm:p-6"
          style={{ border: 'var(--sv-border-ghost)' }}
        >
          <h2 className="text-lg font-bold">Cómo pagar por transferencia</h2>
          {hasTransferDetails ? (
            <dl className="mt-3 space-y-2 text-sm">
              {payment.transferAlias && (
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-[var(--sv-fog)]">Alias / CBU</dt>
                  <dd className="font-semibold">{payment.transferAlias}</dd>
                </div>
              )}
              {payment.transferHolder && (
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-[var(--sv-fog)]">Titular</dt>
                  <dd className="font-semibold">{payment.transferHolder}</dd>
                </div>
              )}
              {payment.transferInstructions && (
                <div>
                  <dt className="text-[var(--sv-fog)]">Instrucciones</dt>
                  <dd className="mt-1 whitespace-pre-line">{payment.transferInstructions}</dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="mt-2 text-sm text-slate-300">
              La tienda te compartirá los datos para transferir el total del pedido.
            </p>
          )}
          <p className="mt-3 text-xs text-[var(--sv-fog)]">
            El pedido sigue pendiente hasta que la tienda confirme la acreditación del pago.
          </p>
        </section>
      )}

      {awaitingPayment && order.paymentMethod === 'cash' && (
        <section
          aria-label="Pago en efectivo"
          className="rounded-[var(--sv-radius-xl)] bg-[var(--sv-space)] p-4 text-white sm:p-6"
          style={{ border: 'var(--sv-border-ghost)' }}
        >
          <h2 className="text-lg font-bold">Pago en efectivo</h2>
          <p className="mt-2 text-sm text-slate-300">
            Pagás el total en efectivo al recibir el pedido o al retirarlo. La tienda registra el
            cobro cuando lo recibe.
          </p>
        </section>
      )}

      <section
        aria-label="Productos del pedido"
        className="rounded-[var(--sv-radius-xl)] bg-[var(--sv-space)] p-4 text-white sm:p-6"
        style={{ border: 'var(--sv-border-ghost)' }}
      >
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.variantId} className="flex justify-between gap-3 text-sm">
              <span className="min-w-0 flex-1">
                {item.productName} · {item.variantName} × {item.quantity}
              </span>
              <span>{formatARS(item.lineTotal, order.currency)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-right text-2xl font-extrabold text-[var(--sv-cyan)]">
          {formatARS(order.total, order.currency)}
        </p>
        <p className="mt-1 text-right text-xs text-[var(--sv-fog)]">
          Total calculado en el servidor al crear el pedido.
        </p>
      </section>

      {shipment && (
        <section
          aria-label="Seguimiento del envío"
          className="space-y-3 rounded-[var(--sv-radius-xl)] bg-[var(--sv-space)] p-4 text-white sm:p-6"
          style={{ border: 'var(--sv-border-ghost)' }}
        >
          <h2 className="text-lg font-bold">Seguimiento del envío</h2>
          <p className="text-sm text-slate-300">
            Estado:{' '}
            <span className="font-semibold text-[var(--sv-cyan)]">{shipment.statusLabel}</span>
          </p>
          {shipment.carrierProvider && (
            <p className="text-sm text-slate-300">Transportista: {shipment.carrierProvider}</p>
          )}
          {shipment.trackingCode && (
            <p className="text-sm text-slate-300">
              Código de seguimiento:{' '}
              {trackingHref ? (
                <a
                  className="underline"
                  href={trackingHref}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {shipment.trackingCode}
                </a>
              ) : (
                <span className="font-mono">{shipment.trackingCode}</span>
              )}
            </p>
          )}
          {shipment.estimatedDeliveryDate && (
            <p className="text-sm text-slate-300">
              Entrega estimada:{' '}
              {formatDate(shipment.estimatedDeliveryDate) ?? shipment.estimatedDeliveryDate}
            </p>
          )}
          {shipment.events.length > 0 && (
            <ul className="space-y-1 text-sm">
              {shipment.events.map((event, index) => (
                <li
                  key={`${event.occurredAt}-${index}`}
                  className="rounded border border-white/10 p-2"
                >
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-medium">{event.statusLabel}</span>
                    <span className="text-xs text-[var(--sv-fog)]">
                      {formatDate(event.occurredAt) ?? event.occurredAt}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--sv-fog)]">{event.sourceLabel}</p>
                  {event.description && (
                    <p className="text-xs text-slate-300">{event.description}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {canCancel && (
        <div className="space-y-3 rounded-[var(--sv-radius-lg)] border border-white/10 p-4">
          {confirmingCancel ? (
            <>
              <p className="text-sm text-slate-300">
                ¿Cancelar el pedido #{order.number}? Se libera la reserva de stock.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  disabled={cancelling}
                  onClick={() => setConfirmingCancel(false)}
                >
                  Volver
                </Button>
                <Button disabled={cancelling} onClick={() => void handleCancel()}>
                  {cancelling ? 'Cancelando…' : 'Sí, cancelar pedido'}
                </Button>
              </div>
            </>
          ) : (
            <Button
              variant="secondary"
              disabled={cancelling}
              onClick={() => setConfirmingCancel(true)}
            >
              Cancelar pedido
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
