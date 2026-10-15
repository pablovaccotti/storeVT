import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useAuth } from '../auth/AuthContext.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { AlertVariant, Movement, Paginated } from '../lib/resources.js';
import { formatDateTime, statusLabel } from '../lib/format.js';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBox,
  Field,
  Pagination,
  SelectInput,
  Spinner,
  TextInput,
} from '../components/ui.js';

interface StockForm {
  sku: string;
  quantity: string;
  reason: string;
  target: string;
}

async function resolveVariantId(tenantId: string, sku: string): Promise<string> {
  const trimmed = sku.trim();
  if (!trimmed) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Ingresá el SKU de la variante');
  }
  const found = await api.listProducts(tenantId, { search: trimmed, pageSize: 20 });
  for (const product of found.items) {
    const variant = product.variants.find((v) => v.sku === trimmed);
    if (variant) {
      return variant.id;
    }
  }
  throw new ApiError(404, 'NOT_FOUND', `No hay variante con SKU ${trimmed}`);
}

export function InventoryPage() {
  const { activeTenant, canManage } = useAuth();
  const [alerts, setAlerts] = useState<{
    outOfStock: AlertVariant[];
    lowStock: AlertVariant[];
  } | null>(null);
  const [movements, setMovements] = useState<Paginated<Movement> | null>(null);
  const [type, setType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<StockForm>({
    defaultValues: { sku: '', quantity: '', reason: '', target: '' },
  });

  const load = useCallback(async () => {
    if (!activeTenant) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [alertData, movementData] = await Promise.all([
        api.stockAlerts(activeTenant.id),
        api.listMovements(activeTenant.id, {
          type: type || undefined,
          from: from || undefined,
          to: to || undefined,
          page,
          pageSize: 20,
        }),
      ]);
      setAlerts(alertData);
      setMovements(movementData);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar');
    } finally {
      setLoading(false);
    }
  }, [activeTenant, type, from, to, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async (kind: 'inbound' | 'outbound' | 'adjust', values: StockForm) => {
    if (!activeTenant) {
      return;
    }
    setNotice(null);
    setConflict(null);
    setError(null);
    try {
      const variantId = await resolveVariantId(activeTenant.id, values.sku);
      if (kind === 'inbound') {
        const quantity = Number(values.quantity);
        if (!Number.isInteger(quantity) || quantity <= 0) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Cantidad entera mayor a 0');
        }
        await api.inboundStock(activeTenant.id, { variantId, quantity });
        setNotice(`Entrada de ${quantity} registrada.`);
      } else if (kind === 'outbound') {
        const quantity = Number(values.quantity);
        if (!Number.isInteger(quantity) || quantity <= 0) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Cantidad entera mayor a 0');
        }
        if (!values.reason.trim()) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'El motivo es obligatorio en salidas');
        }
        await api.outboundStock(activeTenant.id, {
          variantId,
          quantity,
          reason: values.reason.trim(),
        });
        setNotice(`Salida de ${quantity} registrada.`);
      } else {
        const target = Number(values.target);
        if (!Number.isInteger(target) || target < 0) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Objetivo entero mayor o igual a 0');
        }
        if (!values.reason.trim()) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'El motivo es obligatorio en ajustes');
        }
        await api.adjustStock(activeTenant.id, {
          variantId,
          targetStock: target,
          reason: values.reason.trim(),
        });
        setNotice(`Stock ajustado a ${target}.`);
      }
      reset();
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'STOCK_CONFLICT') {
        setConflict(
          'El stock cambió mientras ajustabas. Se actualizaron los datos: revisá y reintentá.',
        );
        await load();
      } else {
        setError(err instanceof ApiError ? err.message : 'No se pudo registrar');
      }
    }
  };

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Inventario</h1>
      {notice && (
        <p role="status" className="rounded border border-green-300 bg-green-50 p-2 text-green-800">
          {notice}
        </p>
      )}
      {conflict && (
        <div
          role="alert"
          className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-800"
        >
          <p>{conflict}</p>
          <Button variant="secondary" onClick={() => void load()} className="mt-2">
            Actualizar datos
          </Button>
        </div>
      )}
      {error && <ErrorBox message={error} onRetry={() => void load()} />}
      {loading || !alerts ? (
        <Spinner label="Cargando inventario…" />
      ) : (
        <>
          <section className="grid gap-3 md:grid-cols-2">
            <div className="rounded border bg-white p-4">
              <h2 className="font-bold">Sin stock ({alerts.outOfStock.length})</h2>
              {alerts.outOfStock.length === 0 ? (
                <p className="text-sm text-slate-500">Ninguna variante en cero.</p>
              ) : (
                <ul className="mt-2 space-y-1 text-sm">
                  {alerts.outOfStock.slice(0, 10).map((v) => (
                    <li key={v.id}>
                      <span className="font-mono">{v.sku}</span> · {v.name} ({v.productName})
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded border bg-white p-4">
              <h2 className="font-bold">Stock bajo ({alerts.lowStock.length})</h2>
              {alerts.lowStock.length === 0 ? (
                <p className="text-sm text-slate-500">Ninguna variante bajo su umbral.</p>
              ) : (
                <ul className="mt-2 space-y-1 text-sm">
                  {alerts.lowStock.slice(0, 10).map((v) => (
                    <li key={v.id}>
                      <span className="font-mono">{v.sku}</span> · stock {v.stock} (umbral{' '}
                      {v.lowStockThreshold})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          {canManage && (
            <section className="rounded border bg-white p-4">
              <h2 className="font-bold">Registrar movimiento</h2>
              <form className="mt-2 grid gap-2 md:grid-cols-4">
                <Field label="SKU de variante">
                  <TextInput placeholder="VT-B-001" {...register('sku', { required: true })} />
                </Field>
                <Field label="Cantidad (entrada/salida)">
                  <TextInput inputMode="numeric" placeholder="5" {...register('quantity')} />
                </Field>
                <Field label="Motivo (salida/ajuste)">
                  <TextInput placeholder="Merma, conteo…" {...register('reason')} />
                </Field>
                <Field label="Objetivo (solo ajuste)">
                  <TextInput inputMode="numeric" placeholder="20" {...register('target')} />
                </Field>
              </form>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  disabled={isSubmitting}
                  onClick={() => void handleSubmit((values) => submit('inbound', values))()}
                >
                  Entrada
                </Button>
                <Button
                  variant="secondary"
                  disabled={isSubmitting}
                  onClick={() => void handleSubmit((values) => submit('outbound', values))()}
                >
                  Salida
                </Button>
                <Button
                  variant="secondary"
                  disabled={isSubmitting}
                  onClick={() => void handleSubmit((values) => submit('adjust', values))()}
                >
                  Ajustar a objetivo
                </Button>
              </div>
              <p className="mt-2 text-xs text-slate-500">
                Todo cambio queda en el historial; el stock nunca se edita directo.
              </p>
            </section>
          )}

          <section className="space-y-2">
            <h2 className="font-bold">Movimientos</h2>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
              <SelectInput
                aria-label="Tipo"
                value={type}
                onChange={(event) => {
                  setPage(1);
                  setType(event.target.value);
                }}
              >
                <option value="">Todos</option>
                <option value="INBOUND">Entradas</option>
                <option value="OUTBOUND">Salidas</option>
                <option value="ADJUSTMENT">Ajustes</option>
              </SelectInput>
              <TextInput
                aria-label="Desde"
                type="date"
                value={from}
                onChange={(event) => {
                  setPage(1);
                  setFrom(event.target.value);
                }}
              />
              <TextInput
                aria-label="Hasta"
                type="date"
                value={to}
                onChange={(event) => {
                  setPage(1);
                  setTo(event.target.value);
                }}
              />
              <Button variant="secondary" onClick={() => void load()}>
                Actualizar
              </Button>
            </div>
            {!movements ? (
              <Spinner />
            ) : movements.items.length === 0 ? (
              <EmptyState title="Sin movimientos" />
            ) : (
              <>
                <div className="overflow-x-auto rounded border bg-white">
                  <table className="w-full min-w-[680px] text-sm">
                    <thead>
                      <tr className="bg-slate-100 text-left">
                        <th className="p-2">Fecha</th>
                        <th className="p-2">Tipo</th>
                        <th className="p-2">Variante</th>
                        <th className="p-2">Cantidad</th>
                        <th className="p-2">Anterior → Resultante</th>
                        <th className="p-2">Motivo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {movements.items.map((m) => (
                        <tr key={m.id} className="border-t">
                          <td className="p-2">{formatDateTime(m.createdAt)}</td>
                          <td className="p-2">
                            <Badge
                              tone={
                                m.type === 'OUTBOUND'
                                  ? 'amber'
                                  : m.type === 'ADJUSTMENT'
                                    ? 'blue'
                                    : 'green'
                              }
                            >
                              {statusLabel(m.type)}
                            </Badge>
                          </td>
                          <td className="p-2">
                            <span className="font-mono text-xs">{m.variant.sku}</span>{' '}
                            {m.variant.product.name}
                          </td>
                          <td className="p-2">
                            {m.quantity > 0 ? '+' : ''}
                            {m.quantity}
                          </td>
                          <td className="p-2">
                            {m.previousStock} → {m.resultingStock}
                          </td>
                          <td className="p-2">{m.reason ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  page={movements.page}
                  pageSize={movements.pageSize}
                  total={movements.total}
                  onPage={setPage}
                />
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
