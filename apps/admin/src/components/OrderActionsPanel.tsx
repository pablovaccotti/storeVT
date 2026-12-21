import { useState } from 'react';
import { Button, Field, TextArea } from './ui.js';
import { ApiError } from '../lib/api.js';
import { orderStatusLabel } from '../lib/format.js';
import * as api from '../lib/resources.js';
import type { OrderDetail } from '../lib/resources.js';

type ActionKind = 'cancel' | 'status' | 'confirm' | 'reject' | 'collect';

interface Props {
  tenantId: string;
  detail: OrderDetail;
  onUpdated: (detail: OrderDetail) => void;
}

// Las acciones visibles provienen del backend (`detail.actions`). React solo
// las presenta y ejecuta; no replica reglas de estado ni de pago.
export function OrderActionsPanel({ tenantId, detail, onUpdated }: Props) {
  const { order, actions } = detail;
  const [cancelReason, setCancelReason] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [armed, setArmed] = useState<ActionKind | null>(null);
  const [busy, setBusy] = useState<ActionKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const hasActions =
    actions.canCancel ||
    actions.canConfirmTransfer ||
    actions.canRejectTransfer ||
    actions.canCollectCash ||
    actions.statusTransitions.length > 0;

  if (!hasActions && !success && !error) {
    return null;
  }

  async function run(
    kind: ActionKind,
    action: () => Promise<OrderDetail>,
    message: string,
  ): Promise<void> {
    setBusy(kind);
    setError(null);
    setSuccess(null);
    try {
      const next = await action();
      setArmed(null);
      setCancelReason('');
      setRejectReason('');
      onUpdated(next);
      setSuccess(message);
    } catch (err) {
      setArmed(null);
      setError(err instanceof ApiError ? err.message : 'No se pudo completar la acción');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-3 rounded border bg-white p-4">
      <h2 className="text-lg font-semibold">Acciones del pedido</h2>

      {error && (
        <div
          role="alert"
          className="rounded border border-red-300 bg-red-50 p-2 text-sm text-red-800"
        >
          {error}
        </div>
      )}
      {success && (
        <div
          role="status"
          className="rounded border border-green-300 bg-green-50 p-2 text-sm text-green-800"
        >
          {success}
        </div>
      )}
      {busy && (
        <p role="status" className="text-sm text-slate-600">
          Procesando…
        </p>
      )}

      {actions.statusTransitions.length > 0 && (
        <div className="space-y-2 border-t pt-3">
          <h3 className="font-semibold">Cambiar estado</h3>
          <p className="text-sm text-slate-600">
            El pedido solo avanza al siguiente estado; no se permiten saltos ni retrocesos.
          </p>
          <div className="flex flex-wrap gap-2">
            {actions.statusTransitions.map((target) => (
              <Button
                key={target}
                disabled={busy !== null}
                onClick={() =>
                  void run(
                    'status',
                    () => api.changeAdminOrderStatus(tenantId, order.id, target),
                    `Pedido actualizado a ${orderStatusLabel(target)}.`,
                  )
                }
              >
                Marcar como {orderStatusLabel(target)}
              </Button>
            ))}
          </div>
        </div>
      )}

      {actions.canCollectCash && (
        <div className="space-y-2 border-t pt-3">
          <h3 className="font-semibold">Registrar cobro en efectivo</h3>
          <p className="text-sm text-slate-600">
            Confirmá solo si recibiste el efectivo. El pago quedará aprobado sin cambiar el estado
            del pedido.
          </p>
          {armed === 'collect' ? (
            <div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-2 text-sm">
              <p className="font-medium text-amber-900">¿Confirmás que recibiste el efectivo?</p>
              <div className="flex gap-2">
                <Button
                  disabled={busy !== null}
                  onClick={() =>
                    void run(
                      'collect',
                      () => api.collectOrderCash(tenantId, order.id),
                      'Cobro en efectivo registrado.',
                    )
                  }
                >
                  Sí, registrar cobro
                </Button>
                <Button variant="secondary" onClick={() => setArmed(null)}>
                  No
                </Button>
              </div>
            </div>
          ) : (
            <Button disabled={busy !== null} onClick={() => setArmed('collect')}>
              Registrar cobro en efectivo
            </Button>
          )}
        </div>
      )}

      {actions.canConfirmTransfer && (
        <div className="space-y-2 border-t pt-3">
          <h3 className="font-semibold">Confirmar transferencia</h3>
          <p className="text-sm text-slate-600">
            Confirmá solo si verificaste la acreditación. El pago quedará aprobado y el pedido
            confirmado.
          </p>
          {armed === 'confirm' ? (
            <div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-2 text-sm">
              <p className="font-medium text-amber-900">
                ¿Confirmás que la transferencia fue acreditada?
              </p>
              <div className="flex gap-2">
                <Button
                  disabled={busy !== null}
                  onClick={() =>
                    void run(
                      'confirm',
                      () => api.confirmOrderTransfer(tenantId, order.id),
                      'Transferencia confirmada y pedido confirmado.',
                    )
                  }
                >
                  Sí, confirmar
                </Button>
                <Button variant="secondary" onClick={() => setArmed(null)}>
                  No
                </Button>
              </div>
            </div>
          ) : (
            <Button disabled={busy !== null} onClick={() => setArmed('confirm')}>
              Confirmar transferencia
            </Button>
          )}
        </div>
      )}

      {actions.canRejectTransfer && (
        <div className="space-y-2 border-t pt-3">
          <h3 className="font-semibold">Rechazar transferencia</h3>
          <Field label="Motivo del rechazo">
            <TextArea
              aria-label="Motivo del rechazo"
              value={rejectReason}
              onChange={(event) => {
                setArmed(null);
                setRejectReason(event.target.value);
              }}
            />
          </Field>
          <p className="text-xs text-slate-500">Mínimo 3 caracteres.</p>
          {armed === 'reject' ? (
            <div className="space-y-2 rounded border border-red-300 bg-red-50 p-2 text-sm">
              <p className="font-medium text-red-900">¿Confirmás el rechazo de la transferencia?</p>
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  disabled={busy !== null || rejectReason.trim().length < 3}
                  onClick={() =>
                    void run(
                      'reject',
                      () => api.rejectOrderTransfer(tenantId, order.id, rejectReason.trim()),
                      'Transferencia rechazada.',
                    )
                  }
                >
                  Sí, rechazar
                </Button>
                <Button variant="secondary" onClick={() => setArmed(null)}>
                  No
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="danger"
              disabled={busy !== null || rejectReason.trim().length < 3}
              onClick={() => setArmed('reject')}
            >
              Rechazar transferencia
            </Button>
          )}
        </div>
      )}

      {actions.canCancel && (
        <div className="space-y-2 border-t pt-3">
          <h3 className="font-semibold">Cancelar pedido</h3>
          <p className="text-sm text-slate-600">
            La cancelación libera el stock reservado y no se puede deshacer.
          </p>
          <Field label="Motivo de cancelación">
            <TextArea
              aria-label="Motivo de cancelación"
              value={cancelReason}
              onChange={(event) => {
                setArmed(null);
                setCancelReason(event.target.value);
              }}
            />
          </Field>
          <p className="text-xs text-slate-500">Mínimo 3 caracteres.</p>
          {armed === 'cancel' ? (
            <div className="space-y-2 rounded border border-red-300 bg-red-50 p-2 text-sm">
              <p className="font-medium text-red-900">
                ¿Confirmás la cancelación? Se liberará el stock reservado.
              </p>
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  disabled={busy !== null || cancelReason.trim().length < 3}
                  onClick={() =>
                    void run(
                      'cancel',
                      () => api.cancelAdminOrder(tenantId, order.id, cancelReason.trim()),
                      'Pedido cancelado y stock liberado.',
                    )
                  }
                >
                  Sí, cancelar
                </Button>
                <Button variant="secondary" onClick={() => setArmed(null)}>
                  No
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="danger"
              disabled={busy !== null || cancelReason.trim().length < 3}
              onClick={() => setArmed('cancel')}
            >
              Cancelar pedido
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
