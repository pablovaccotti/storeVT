import { useEffect, useState } from 'react';
import { Badge, Button, ErrorBox, Field, SelectInput, TextInput } from './ui.js';
import { ApiError } from '../lib/api.js';
import { formatDateTime } from '../lib/format.js';
import * as api from '../lib/resources.js';
import type { OrderDetail, ShipmentStatus } from '../lib/resources.js';

interface ShipmentPanelProps {
  tenantId: string;
  detail: OrderDetail;
  canManage: boolean;
  onUpdated: (detail: OrderDetail) => void;
}

const SHIPMENT_STATUS_LABELS: Record<ShipmentStatus, string> = {
  PENDING_PREPARATION: 'Pendiente de preparación',
  PREPARING: 'En preparación',
  READY_TO_DISPATCH: 'Listo para despachar',
  DISPATCHED: 'Despachado',
  IN_TRANSIT: 'En tránsito',
  OUT_FOR_DELIVERY: 'En distribución',
  DELIVERED: 'Entregado',
  INCIDENT: 'Incidencia',
  CANCELLED: 'Cancelado',
  RETURNED: 'Devuelto',
};

const INITIAL_NEXT_STATUSES: ShipmentStatus[] = ['PREPARING', 'READY_TO_DISPATCH', 'CANCELLED'];

function toDateTimeLocal(iso: string | null): string {
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function safeTrackingUrl(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }
  return /^https?:\/\/[^\s]+$/i.test(url) ? url : null;
}

function fromDateTimeLocal(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function ShipmentPanel({ tenantId, detail, canManage, onUpdated }: ShipmentPanelProps) {
  const shipment = detail.shipment ?? null;
  const trackingHref = safeTrackingUrl(shipment?.trackingUrl);
  const terminal =
    shipment?.status === 'DELIVERED' ||
    shipment?.status === 'CANCELLED' ||
    shipment?.status === 'RETURNED';
  const editable = canManage && !terminal;
  const [carrierProvider, setCarrierProvider] = useState(shipment?.carrierProvider ?? '');
  const [trackingCode, setTrackingCode] = useState(shipment?.trackingCode ?? '');
  const [trackingUrl, setTrackingUrl] = useState(shipment?.trackingUrl ?? '');
  const [estimatedDate, setEstimatedDate] = useState(
    toDateTimeLocal(shipment?.estimatedDeliveryDate ?? null),
  );
  const nextStatuses = shipment ? shipment.allowedNextStatuses : INITIAL_NEXT_STATUSES;
  const [nextStatus, setNextStatus] = useState<ShipmentStatus | ''>(nextStatuses[0] ?? '');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const current = detail.shipment ?? null;
    setCarrierProvider(current?.carrierProvider ?? '');
    setTrackingCode(current?.trackingCode ?? '');
    setTrackingUrl(current?.trackingUrl ?? '');
    setEstimatedDate(toDateTimeLocal(current?.estimatedDeliveryDate ?? null));
    const allowed = current ? current.allowedNextStatuses : INITIAL_NEXT_STATUSES;
    setNextStatus(allowed[0] ?? '');
  }, [detail.shipment]);

  const saveTracking = async () => {
    if (!editable || saving) {
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.updateOrderShipment(tenantId, detail.order.id, {
        carrierProvider: carrierProvider.trim() === '' ? null : carrierProvider.trim(),
        trackingCode: trackingCode.trim() === '' ? null : trackingCode.trim(),
        trackingUrl: trackingUrl.trim() === '' ? null : trackingUrl.trim(),
        estimatedDeliveryDate: fromDateTimeLocal(estimatedDate),
      });
      onUpdated(updated);
      setNotice('Datos del envío guardados.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar el envío');
    } finally {
      setSaving(false);
    }
  };

  const addManualEvent = async () => {
    if (!editable || saving || nextStatus === '') {
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.addOrderShipmentEvent(tenantId, detail.order.id, {
        status: nextStatus,
        ...(description.trim() === '' ? {} : { description: description.trim() }),
      });
      onUpdated(updated);
      setDescription('');
      setNextStatus('');
      setNotice('Estado del envío actualizado.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar el envío');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded border bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Envío y seguimiento</h2>
        {shipment ? (
          <Badge tone={terminal ? 'slate' : 'blue'}>{shipment.statusLabel}</Badge>
        ) : (
          <Badge>Sin envío registrado</Badge>
        )}
      </div>
      <p className="mt-1 text-sm text-slate-600">
        Seguimiento administrativo. Las actualizaciones manuales quedan diferenciadas de las
        respuestas del transportista; no se declara entregado automáticamente.
      </p>

      {error && (
        <div className="mt-3">
          <ErrorBox message={error} />
        </div>
      )}
      {notice && (
        <p
          role="status"
          className="mt-3 rounded border border-green-300 bg-green-50 p-2 text-sm text-green-800"
        >
          {notice}
        </p>
      )}

      {shipment && (
        <div className="mt-3 grid gap-3 text-sm md:grid-cols-2">
          <div>
            <p>
              <span className="text-slate-600">Transportista: </span>
              {shipment.carrierProvider ?? 'Sin asignar'}
            </p>
            <p>
              <span className="text-slate-600">Código de seguimiento: </span>
              {trackingHref ? (
                <a
                  href={trackingHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  {shipment.trackingCode ?? shipment.trackingUrl}
                </a>
              ) : (
                (shipment.trackingCode ?? 'Sin código')
              )}
            </p>
          </div>
          <div>
            <p>
              <span className="text-slate-600">Método: </span>
              {shipment.method ?? 'Sin método'}
            </p>
            <p>
              <span className="text-slate-600">Entrega estimada: </span>
              {shipment.estimatedDeliveryDate
                ? formatDateTime(shipment.estimatedDeliveryDate)
                : 'Sin fecha estimada'}
            </p>
            <p>
              <span className="text-slate-600">Origen del seguimiento: </span>
              {shipment.isManual ? 'Gestión manual' : 'Transportista'}
            </p>
          </div>
        </div>
      )}

      {editable && (
        <div className="mt-4 space-y-4 border-t pt-4">
          <div>
            <h3 className="font-medium">Datos de seguimiento</h3>
            <div className="mt-2 grid gap-3 md:grid-cols-2">
              <Field label="Transportista">
                <TextInput
                  value={carrierProvider}
                  maxLength={60}
                  placeholder="andreani, correo_argentino u operador"
                  disabled={saving}
                  onChange={(event) => setCarrierProvider(event.target.value)}
                />
              </Field>
              <Field label="Código de seguimiento">
                <TextInput
                  value={trackingCode}
                  maxLength={120}
                  disabled={saving}
                  onChange={(event) => setTrackingCode(event.target.value)}
                />
              </Field>
              <Field label="URL de seguimiento (opcional)">
                <TextInput
                  value={trackingUrl}
                  maxLength={500}
                  disabled={saving}
                  onChange={(event) => setTrackingUrl(event.target.value)}
                />
              </Field>
              <Field label="Entrega estimada (opcional)">
                <TextInput
                  type="datetime-local"
                  value={estimatedDate}
                  disabled={saving}
                  onChange={(event) => setEstimatedDate(event.target.value)}
                />
              </Field>
            </div>
            <div className="mt-3">
              <Button disabled={saving} onClick={() => void saveTracking()}>
                {saving ? 'Guardando…' : 'Guardar seguimiento'}
              </Button>
            </div>
          </div>

          <div className="border-t pt-4">
            <h3 className="font-medium">Registrar avance manual</h3>
            <div className="mt-2 grid gap-3 md:grid-cols-2">
              <Field label="Nuevo estado">
                <SelectInput
                  value={nextStatus}
                  disabled={saving}
                  onChange={(event) => setNextStatus(event.target.value as ShipmentStatus | '')}
                >
                  <option value="">Elegí un estado</option>
                  {nextStatuses.map((status) => (
                    <option key={status} value={status}>
                      {SHIPMENT_STATUS_LABELS[status]}
                    </option>
                  ))}
                </SelectInput>
              </Field>
              <Field label="Observación (opcional)">
                <TextInput
                  value={description}
                  maxLength={300}
                  disabled={saving}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </Field>
            </div>
            <div className="mt-3">
              <Button disabled={saving || nextStatus === ''} onClick={() => void addManualEvent()}>
                {saving ? 'Guardando…' : 'Registrar estado'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {shipment && shipment.events.length > 0 && (
        <div className="mt-4 border-t pt-4">
          <h3 className="font-medium">Historial del envío</h3>
          <ul className="mt-2 space-y-2 text-sm">
            {shipment.events.map((event) => (
              <li key={event.id} className="rounded border p-2">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-medium">{event.statusLabel}</span>
                  <span className="text-slate-600">{formatDateTime(event.occurredAt)}</span>
                </div>
                <p className="text-xs text-slate-600">{event.sourceLabel}</p>
                {event.description && <p className="text-xs text-slate-600">{event.description}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
