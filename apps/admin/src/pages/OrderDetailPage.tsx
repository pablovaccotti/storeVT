import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.js';
import { OrderActionsPanel } from '../components/OrderActionsPanel.js';
import { ShipmentPanel } from '../components/ShipmentPanel.js';
import { Badge, EmptyState, ErrorBox, Spinner } from '../components/ui.js';
import { ApiError } from '../lib/api.js';
import { formatARS, formatDateTime, orderStatusLabel, paymentStatusLabel } from '../lib/format.js';
import {
  addressLines,
  eventLabel,
  eventReason,
  fulfillmentLabel,
  orderTone,
  paymentMethodLabel,
  paymentTone,
  reservationLabel,
  shippingMethodLabel,
} from '../lib/order-display.js';
import * as api from '../lib/resources.js';
import type { OrderDetail } from '../lib/resources.js';

export function OrderDetailPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const { activeTenant, canManage } = useAuth();
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeTenant || !orderId) {
      setLoading(false);
      setDetail(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setDetail(await api.getOrder(activeTenant.id, orderId));
    } catch (err) {
      setDetail(null);
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar el pedido');
    } finally {
      setLoading(false);
    }
  }, [activeTenant, orderId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!activeTenant) {
    return <EmptyState title="Seleccioná un comercio" />;
  }

  if (loading) {
    return <Spinner label="Cargando pedido…" />;
  }

  if (error || !detail) {
    return (
      <div className="space-y-3">
        <Link to="/pedidos" className="text-sm underline">
          Volver a pedidos
        </Link>
        <ErrorBox message={error ?? 'Pedido no encontrado'} onRetry={() => void load()} />
      </div>
    );
  }

  const { order, items, events, reservation } = detail;
  const address = addressLines(order.address);

  return (
    <section className="space-y-5">
      <div>
        <Link to="/pedidos" className="text-sm underline">
          Volver a pedidos
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold">Pedido #{order.number}</h1>
          <Badge tone={orderTone(order.status)}>{orderStatusLabel(order.status)}</Badge>
          <Badge tone={paymentTone(order.paymentStatus)}>
            {paymentStatusLabel(order.paymentStatus)}
          </Badge>
        </div>
        <p className="mt-1 text-sm text-slate-600">
          Creado el {formatDateTime(order.createdAt)} · {order.store.name}
        </p>
      </div>

      {canManage && (
        <OrderActionsPanel tenantId={activeTenant.id} detail={detail} onUpdated={setDetail} />
      )}

      <div className="grid gap-4 rounded border bg-white p-4 md:grid-cols-2">
        <div>
          <h2 className="font-semibold">Cliente</h2>
          <p className="mt-1">{order.contact.name ?? '—'}</p>
          {order.contact.email && <p className="text-sm text-slate-600">{order.contact.email}</p>}
          {order.contact.phone && <p className="text-sm text-slate-600">{order.contact.phone}</p>}
          {order.contact.email && (
            <Link
              to={`/pedidos?search=${encodeURIComponent(order.contact.email)}`}
              className="mt-2 inline-block text-sm underline"
            >
              Ver historial de este cliente
            </Link>
          )}
        </div>
        <div>
          <h2 className="font-semibold">Entrega</h2>
          <p className="mt-1">{fulfillmentLabel(order.fulfillment)}</p>
          {address.length > 0 ? (
            <address className="mt-1 text-sm not-italic text-slate-600">
              {address.map((line) => (
                <span key={line} className="block">
                  {line}
                </span>
              ))}
            </address>
          ) : (
            <p className="mt-1 text-sm text-slate-600">Sin dirección de entrega.</p>
          )}
        </div>
        <div>
          <h2 className="font-semibold">Pago</h2>
          <p className="mt-1">{paymentMethodLabel(order.paymentMethod)}</p>
          <p className="text-sm text-slate-600">{paymentStatusLabel(order.paymentStatus)}</p>
        </div>
        <div>
          <h2 className="font-semibold">Envío</h2>
          <p className="mt-1">{shippingMethodLabel(order.shippingMethod)}</p>
          <p className="text-sm text-slate-600">
            {order.shippingTotal === '0.00' ? 'Sin cargo' : formatARS(order.shippingTotal)}
          </p>
        </div>
      </div>

      <div className="rounded border bg-white p-4">
        <h2 className="font-semibold">Productos</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="bg-slate-100 text-left">
                <th className="p-2">Producto</th>
                <th className="p-2">Variante</th>
                <th className="p-2">SKU</th>
                <th className="p-2">Precio unitario</th>
                <th className="p-2">Cantidad</th>
                <th className="p-2">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t">
                  <td className="p-2">{item.productName}</td>
                  <td className="p-2">{item.variantName}</td>
                  <td className="p-2 font-mono text-xs">{item.sku}</td>
                  <td className="p-2">{formatARS(item.unitPrice)}</td>
                  <td className="p-2">{item.quantity}</td>
                  <td className="p-2">{formatARS(item.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <dl className="mt-4 ml-auto w-full max-w-xs space-y-1 text-sm">
          <div className="flex justify-between gap-4">
            <dt>Subtotal</dt>
            <dd>{formatARS(order.subtotal)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>Envío</dt>
            <dd>{formatARS(order.shippingTotal)}</dd>
          </div>
          <div className="flex justify-between gap-4 border-t pt-1 font-semibold">
            <dt>Total</dt>
            <dd>{formatARS(order.total)}</dd>
          </div>
        </dl>
      </div>

      <ShipmentPanel
        tenantId={activeTenant.id}
        detail={detail}
        canManage={canManage}
        onUpdated={setDetail}
      />

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded border bg-white p-4">
          <h2 className="font-semibold">Reserva de stock</h2>
          <p className="mt-1">{reservationLabel(reservation.status)}</p>
          {reservation.expiresAt && (
            <p className="text-sm text-slate-600">
              Vence el {formatDateTime(reservation.expiresAt)}
            </p>
          )}
          <p className="mt-2 text-sm text-slate-600">
            {reservation.isActive
              ? 'El stock está reservado hasta el vencimiento o la cancelación.'
              : 'No hay stock retenido por este pedido.'}
          </p>
        </div>
        <div className="rounded border bg-white p-4">
          <h2 className="font-semibold">Historial</h2>
          {events.length === 0 ? (
            <p className="mt-1 text-sm text-slate-600">Sin eventos registrados.</p>
          ) : (
            <ul className="mt-2 space-y-1 text-sm">
              {events.map((event) => {
                const reason = eventReason(event.metadata);
                return (
                  <li key={event.id} className="border-t pt-1">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span>{eventLabel(event.action)}</span>
                      <span className="text-slate-600">{formatDateTime(event.createdAt)}</span>
                    </div>
                    {reason && <p className="text-xs text-slate-600">Motivo: {reason}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
