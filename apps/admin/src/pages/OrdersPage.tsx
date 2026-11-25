import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.js';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBox,
  Pagination,
  SelectInput,
  Spinner,
  TextInput,
} from '../components/ui.js';
import { ApiError } from '../lib/api.js';
import { isoDayRange } from '../lib/date-range.js';
import { downloadFile } from '../lib/download.js';
import { formatARS, formatDateTime, orderStatusLabel, paymentStatusLabel } from '../lib/format.js';
import { orderTone, paymentTone } from '../lib/order-display.js';
import * as api from '../lib/resources.js';
import type { OrderListItem, Paginated } from '../lib/resources.js';

const PAGE_SIZE = 20;

const ORDER_STATUS_VALUES = new Set([
  'PENDING',
  'CONFIRMED',
  'PREPARING',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'REFUNDED',
]);

const PAYMENT_STATUS_VALUES = new Set(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'REFUNDED']);

const DAY_VALUE = /^\d{4}-\d{2}-\d{2}$/;

type OrderFilterInput = Omit<api.OrderFilters, 'page' | 'pageSize'>;

export function OrdersPage() {
  const { activeTenant } = useAuth();
  // Los filtros viven en la URL: el dashboard y el detalle pueden enlazar a
  // una búsqueda concreta y el operador puede compartir o recargar la vista.
  const [searchParams, setSearchParams] = useSearchParams();
  const rawStatus = searchParams.get('status') ?? '';
  const rawPaymentStatus = searchParams.get('paymentStatus') ?? '';
  const rawFrom = searchParams.get('from') ?? '';
  const rawTo = searchParams.get('to') ?? '';
  const status = ORDER_STATUS_VALUES.has(rawStatus) ? rawStatus : '';
  const paymentStatus = PAYMENT_STATUS_VALUES.has(rawPaymentStatus) ? rawPaymentStatus : '';
  const number = searchParams.get('number') ?? '';
  const search = searchParams.get('search') ?? '';
  const from = DAY_VALUE.test(rawFrom) ? rawFrom : '';
  const to = DAY_VALUE.test(rawTo) ? rawTo : '';
  const pageParam = Number(searchParams.get('page') ?? '1');
  const page = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;

  const [result, setResult] = useState<Paginated<OrderListItem> | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadSequence = useRef(0);
  const tenantRef = useRef(activeTenant?.id);

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value === '') {
      next.delete(key);
    } else {
      next.set(key, value);
    }
    // Cualquier cambio de filtro invalida la página actual.
    next.delete('page');
    setSearchParams(next, { replace: true });
  };

  const setPage = (nextPage: number) => {
    const next = new URLSearchParams(searchParams);
    if (nextPage <= 1) {
      next.delete('page');
    } else {
      next.set('page', String(nextPage));
    }
    setSearchParams(next, { replace: true });
  };

  // Validación compartida por el listado y la exportación: evita que el panel
  // envíe rangos invertidos o búsquedas que la API rechazaría.
  const buildFilters = useCallback((): { filters?: OrderFilterInput; error?: string } => {
    const trimmed = number.trim();
    let orderNumber: number | undefined;
    if (trimmed !== '') {
      const parsed = Number(trimmed);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        return { error: 'Ingresá un número de pedido válido.' };
      }
      orderNumber = parsed;
    }
    const searchText = search.trim();
    if (searchText.length === 1) {
      return { error: 'Ingresá al menos 2 caracteres para buscar por cliente.' };
    }
    const range = isoDayRange(from.trim(), to.trim());
    if (range.error) {
      return { error: range.error };
    }
    return {
      filters: {
        status: status || undefined,
        paymentStatus: paymentStatus || undefined,
        number: orderNumber,
        search: searchText.length >= 2 ? searchText : undefined,
        from: range.from,
        to: range.to,
      },
    };
  }, [status, paymentStatus, number, search, from, to]);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    if (!activeTenant) {
      setLoading(false);
      setResult(null);
      return;
    }
    const built = buildFilters();
    if (!built.filters) {
      setLoading(false);
      setResult(null);
      setError(built.error ?? 'Revisá los filtros.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await api.listOrders(activeTenant.id, {
        ...built.filters,
        page,
        pageSize: PAGE_SIZE,
      });
      if (sequence === loadSequence.current) {
        setResult(data);
      }
    } catch (err) {
      if (sequence === loadSequence.current) {
        setError(err instanceof ApiError ? err.message : 'No se pudieron cargar los pedidos');
      }
    } finally {
      if (sequence === loadSequence.current) {
        setLoading(false);
      }
    }
  }, [activeTenant, buildFilters, page]);

  useEffect(() => {
    void load();
  }, [load]);

  // Al cambiar de comercio se descarta la página guardada en la URL; los
  // filtros se conservan porque siguen siendo válidos para el otro comercio.
  useEffect(() => {
    if (tenantRef.current === activeTenant?.id) {
      return;
    }
    tenantRef.current = activeTenant?.id;
    if (searchParams.has('page')) {
      const next = new URLSearchParams(searchParams);
      next.delete('page');
      setSearchParams(next, { replace: true });
    }
  }, [activeTenant?.id]);

  const handleExport = async () => {
    if (!activeTenant) {
      return;
    }
    const built = buildFilters();
    if (!built.filters) {
      setError(built.error ?? 'Revisá los filtros.');
      return;
    }
    setExporting(true);
    setError(null);
    setExportNotice(null);
    try {
      const exported = await api.exportOrdersCsv(activeTenant.id, built.filters);
      downloadFile(exported.blob, exported.filename);
      setExportNotice(
        exported.truncated
          ? `El archivo incluye los primeros ${exported.rows ?? 0} pedidos. Acotá el período o los filtros para exportar el resto.`
          : `Se exportaron ${exported.rows ?? 0} pedidos.`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo exportar el archivo');
    } finally {
      setExporting(false);
    }
  };

  const clearFilters = () => {
    setSearchParams(new URLSearchParams(), { replace: true });
    setExportNotice(null);
  };

  if (!activeTenant) {
    return <EmptyState title="Seleccioná un comercio" />;
  }

  return (
    <section className="space-y-4">
      <header>
        <h1 className="text-2xl font-bold">Pedidos</h1>
        <p className="mt-1 text-sm text-slate-600">
          Consultá los pedidos del comercio, su estado y el detalle de la compra. La lectura no
          modifica el pedido ni el stock.
        </p>
      </header>

      <div className="grid gap-2 md:grid-cols-3">
        <TextInput
          aria-label="Buscar por cliente"
          placeholder="Cliente, email o teléfono"
          value={search}
          onChange={(event) => setFilter('search', event.target.value)}
        />
        <TextInput
          aria-label="Buscar por número de pedido"
          placeholder="N° de pedido"
          inputMode="numeric"
          value={number}
          onChange={(event) => setFilter('number', event.target.value)}
        />
        <SelectInput
          aria-label="Estado del pedido"
          value={status}
          onChange={(event) => setFilter('status', event.target.value)}
        >
          <option value="">Todos los estados</option>
          <option value="PENDING">Pendiente</option>
          <option value="CONFIRMED">Confirmado</option>
          <option value="PREPARING">En preparación</option>
          <option value="SHIPPED">Despachado</option>
          <option value="DELIVERED">Entregado</option>
          <option value="CANCELLED">Cancelado</option>
          <option value="REFUNDED">Reembolsado</option>
        </SelectInput>
        <SelectInput
          aria-label="Estado del pago"
          value={paymentStatus}
          onChange={(event) => setFilter('paymentStatus', event.target.value)}
        >
          <option value="">Todos los pagos</option>
          <option value="PENDING">Pendiente</option>
          <option value="APPROVED">Aprobado</option>
          <option value="REJECTED">Rechazado</option>
          <option value="CANCELLED">Cancelado</option>
          <option value="REFUNDED">Reembolsado</option>
        </SelectInput>
        <TextInput
          aria-label="Fecha desde"
          type="date"
          value={from}
          onChange={(event) => setFilter('from', event.target.value)}
        />
        <TextInput
          aria-label="Fecha hasta"
          type="date"
          value={to}
          onChange={(event) => setFilter('to', event.target.value)}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => void load()}>
          Actualizar
        </Button>
        <Button
          variant="secondary"
          onClick={() => void handleExport()}
          disabled={exporting || loading}
        >
          {exporting ? 'Exportando…' : 'Exportar CSV'}
        </Button>
        <Button variant="secondary" onClick={clearFilters}>
          Limpiar filtros
        </Button>
      </div>

      {exportNotice && (
        <p role="status" className="text-sm text-slate-700">
          {exportNotice}
        </p>
      )}

      {error && <ErrorBox message={error} onRetry={() => void load()} />}

      {loading ? (
        <Spinner label="Cargando pedidos…" />
      ) : !result || result.items.length === 0 ? (
        <EmptyState
          title="Sin pedidos"
          hint="Los pedidos aparecen acá cuando un comprador confirma el checkout o cuando los filtros no coinciden con ninguno."
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded border bg-white">
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="bg-slate-100 text-left">
                  <th className="p-2">Pedido</th>
                  <th className="p-2">Fecha</th>
                  <th className="p-2">Cliente</th>
                  <th className="p-2">Tienda</th>
                  <th className="p-2">Ítems</th>
                  <th className="p-2">Total</th>
                  <th className="p-2">Estado</th>
                  <th className="p-2">Pago</th>
                  <th className="p-2">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((order) => (
                  <tr key={order.id} className="border-t align-top">
                    <td className="p-2 font-medium">
                      <Link to={`/pedidos/${order.id}`} className="underline">
                        #{order.number}
                      </Link>
                    </td>
                    <td className="p-2">{formatDateTime(order.createdAt)}</td>
                    <td className="p-2">
                      <p>{order.contact.name ?? '—'}</p>
                      {order.contact.email && (
                        <p className="text-xs text-slate-500">{order.contact.email}</p>
                      )}
                    </td>
                    <td className="p-2">{order.store.name}</td>
                    <td className="p-2">{order.itemCount}</td>
                    <td className="p-2">{formatARS(order.total)}</td>
                    <td className="p-2">
                      <Badge tone={orderTone(order.status)}>{orderStatusLabel(order.status)}</Badge>
                    </td>
                    <td className="p-2">
                      <Badge tone={paymentTone(order.paymentStatus)}>
                        {paymentStatusLabel(order.paymentStatus)}
                      </Badge>
                    </td>
                    <td className="p-2">
                      <Link to={`/pedidos/${order.id}`} className="underline">
                        Ver detalle
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={result.page}
            pageSize={result.pageSize}
            total={result.total}
            onPage={setPage}
          />
        </>
      )}
    </section>
  );
}
