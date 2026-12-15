import { useCallback, useEffect, useRef, useState } from 'react';
import { REPORT_MAX_RANGE_DAYS } from '@tienda-saas/validation';
import { useAuth } from '../auth/AuthContext.js';
import {
  Button,
  EmptyState,
  ErrorBox,
  Field,
  SelectInput,
  Spinner,
  TextInput,
} from '../components/ui.js';
import { ApiError } from '../lib/api.js';
import { isoDayRange } from '../lib/date-range.js';
import { formatDateTime, orderStatusLabel, paymentStatusLabel } from '../lib/format.js';
import * as api from '../lib/resources.js';
import type {
  AbandonedCartStatus,
  OperationsReport,
  OrderStatus,
  PaymentStatus,
  StoreSummary,
} from '../lib/resources.js';

const DAY_MS = 24 * 60 * 60 * 1000;

const ORDER_STATUSES: OrderStatus[] = [
  'PENDING',
  'CONFIRMED',
  'PREPARING',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'REFUNDED',
];

const PAYMENT_STATUSES: PaymentStatus[] = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'REFUNDED',
];

const CART_STATUSES: AbandonedCartStatus[] = ['ACTIVE', 'ABANDONED', 'CONVERTED', 'EXPIRED'];

const CART_STATUS_LABELS: Record<AbandonedCartStatus, string> = {
  ACTIVE: 'Activo',
  ABANDONED: 'Abandonado',
  CONVERTED: 'Convertido',
  EXPIRED: 'Vencido',
};

function dayValue(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function initialRange() {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - 29);
  return { from: dayValue(from), to: dayValue(to) };
}

function MetricCard({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="rounded border bg-white p-4">
      <p className="text-2xl font-bold">{value}</p>
      <p className="text-sm text-slate-600">{label}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

function Breakdown({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ label: string; value: number }>;
}) {
  return (
    <div className="rounded border bg-white">
      <h3 className="border-b px-3 py-2 text-sm font-semibold">{title}</h3>
      <dl className="divide-y">
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
          >
            <dt className="text-slate-700">{row.label}</dt>
            <dd className="font-medium">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// Reporte operativo (B7.3f): solo lectura y solo conteos. No muestra ingresos,
// conversión, ticket promedio ni datos de compradores. Los pedidos se cuentan
// por fecha de creación y los carritos por última actividad, tal como los
// agrupa el servidor.
export function ReportsPage() {
  const { activeTenant, canManage } = useAuth();
  const [stores, setStores] = useState<StoreSummary[]>([]);
  const [loadingStores, setLoadingStores] = useState(false);
  const [selection, setSelection] = useState<{ tenantId: string; storeId: string }>({
    tenantId: '',
    storeId: '',
  });
  const [range, setRange] = useState(initialRange);
  const [report, setReport] = useState<OperationsReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const storesSequence = useRef(0);
  const reportSequence = useRef(0);

  // La tienda elegida solo vale para el comercio activo. Así, al cambiar de
  // tenant, el reporte vuelve de inmediato al alcance global sin conservar un
  // identificador ajeno.
  const storeId = activeTenant && selection.tenantId === activeTenant.id ? selection.storeId : '';

  const loadStores = useCallback(async () => {
    const current = ++storesSequence.current;
    if (!activeTenant || !canManage) {
      setStores([]);
      setLoadingStores(false);
      return;
    }
    setLoadingStores(true);
    try {
      const { stores: list } = await api.listStores(activeTenant.id);
      if (current === storesSequence.current) {
        setStores(list);
      }
    } catch (err) {
      if (current === storesSequence.current) {
        setError(err instanceof ApiError ? err.message : 'No se pudieron cargar las tiendas');
      }
    } finally {
      if (current === storesSequence.current) {
        setLoadingStores(false);
      }
    }
  }, [activeTenant, canManage]);

  useEffect(() => {
    storesSequence.current += 1;
    reportSequence.current += 1;
    setStores([]);
    setSelection({ tenantId: '', storeId: '' });
    setReport(null);
    setError(null);
    setValidationError(null);
    setLoading(false);
    void loadStores();
  }, [loadStores]);

  const loadReport = useCallback(async () => {
    if (!activeTenant || !canManage) {
      setLoading(false);
      return;
    }

    const current = ++reportSequence.current;
    const isoRange = isoDayRange(range.from, range.to);
    if (isoRange.error) {
      setValidationError(isoRange.error);
      setReport(null);
      setLoading(false);
      return;
    }
    if (!isoRange.from || !isoRange.to) {
      setValidationError('Indicá la fecha desde y la fecha hasta.');
      setReport(null);
      setLoading(false);
      return;
    }
    const span = new Date(isoRange.to).getTime() - new Date(isoRange.from).getTime();
    if (span > REPORT_MAX_RANGE_DAYS * DAY_MS) {
      setValidationError(
        `El período no puede superar los ${REPORT_MAX_RANGE_DAYS} días. Ajustá las fechas.`,
      );
      setReport(null);
      setLoading(false);
      return;
    }

    setValidationError(null);
    setError(null);
    setLoading(true);
    try {
      const data = await api.getOperationsReport(activeTenant.id, {
        from: isoRange.from,
        to: isoRange.to,
        ...(storeId ? { storeId } : {}),
      });
      if (current === reportSequence.current) {
        setReport(data);
      }
    } catch (err) {
      if (current === reportSequence.current) {
        setError(err instanceof ApiError ? err.message : 'No se pudo cargar el reporte');
      }
    } finally {
      if (current === reportSequence.current) {
        setLoading(false);
      }
    }
  }, [activeTenant, canManage, range.from, range.to, storeId]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  if (!activeTenant) {
    return <EmptyState title="Seleccioná un comercio" />;
  }

  if (!canManage) {
    return (
      <EmptyState
        title="Acceso restringido"
        hint="Solo dueños y administradores pueden consultar los reportes operativos."
      />
    );
  }

  const scopeLabel = report
    ? report.scope.allStores
      ? 'Todas las tiendas del comercio'
      : (report.scope.storeName ?? 'Tienda seleccionada')
    : '';

  const noActivity = report !== null && report.orders.total === 0 && report.carts.total === 0;

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Reportes operativos</h1>
        <p className="text-sm text-slate-600">
          Consultá la actividad de un período por estado de pedido, estado de pago y estado de
          carrito. Los pedidos se cuentan por fecha de creación y los carritos por última actividad.
          El reporte solo incluye conteos: no muestra ingresos, conversión, ticket promedio ni datos
          de compradores.
        </p>
      </div>

      {loadingStores && <Spinner label="Cargando tiendas…" />}

      <div className="grid gap-3 rounded border bg-white p-4 md:grid-cols-4">
        <Field label="Tienda">
          <SelectInput
            aria-label="Tienda del reporte"
            value={storeId}
            onChange={(event) =>
              setSelection({ tenantId: activeTenant.id, storeId: event.target.value })
            }
          >
            <option value="">Todas las tiendas</option>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </SelectInput>
        </Field>
        <Field label="Pedidos creados desde">
          <TextInput
            aria-label="Período desde"
            type="date"
            value={range.from}
            onChange={(event) =>
              setRange((previous) => ({ ...previous, from: event.target.value }))
            }
          />
        </Field>
        <Field label="Pedidos creados hasta">
          <TextInput
            aria-label="Período hasta"
            type="date"
            value={range.to}
            onChange={(event) => setRange((previous) => ({ ...previous, to: event.target.value }))}
          />
        </Field>
        <div className="flex items-end">
          <Button type="button" disabled={loading} onClick={() => void loadReport()}>
            {loading ? 'Consultando…' : 'Consultar'}
          </Button>
        </div>
      </div>

      {validationError && (
        <p
          role="alert"
          className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          {validationError}
        </p>
      )}

      {error && <ErrorBox message={error} onRetry={() => void loadReport()} />}

      {loading && <Spinner label={report ? 'Actualizando reporte…' : 'Cargando reporte…'} />}

      {report && (
        <>
          <p className="text-sm text-slate-600">
            Período: {formatDateTime(report.period.from)} — {formatDateTime(report.period.to)} ·
            Alcance: {scopeLabel} · Generado: {formatDateTime(report.generatedAt)}
          </p>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <MetricCard
              label="Pedidos creados"
              value={report.orders.total}
              hint="Según fecha de creación"
            />
            <MetricCard
              label="Carritos con actividad"
              value={report.carts.total}
              hint="Según última actividad"
            />
          </div>

          {noActivity ? (
            <EmptyState
              title="Sin actividad en el período"
              hint="No hay pedidos creados ni carritos con actividad para el alcance elegido."
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-3">
              <Breakdown
                title="Pedidos por estado"
                rows={ORDER_STATUSES.map((status) => ({
                  label: orderStatusLabel(status),
                  value: report.orders.byStatus[status],
                }))}
              />
              <Breakdown
                title="Pagos por estado"
                rows={PAYMENT_STATUSES.map((status) => ({
                  label: paymentStatusLabel(status),
                  value: report.orders.byPaymentStatus[status],
                }))}
              />
              <Breakdown
                title="Carritos por estado"
                rows={CART_STATUSES.map((status) => ({
                  label: CART_STATUS_LABELS[status],
                  value: report.carts.byStatus[status],
                }))}
              />
            </div>
          )}
        </>
      )}

      <p className="text-sm text-slate-500">
        Los conteos se calculan en el servidor con el alcance del comercio autenticado. Los
        indicadores son operativos y no reemplazan una liquidación comercial.
      </p>
    </section>
  );
}
