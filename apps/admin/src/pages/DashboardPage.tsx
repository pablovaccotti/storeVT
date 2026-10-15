import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import { formatARS, formatDateTime } from '../lib/format.js';
import { EmptyState, ErrorBox, Spinner } from '../components/ui.js';

interface Summary {
  publishedTotal: number;
  productsTotal: number;
  outOfStock: number;
  lowStock: number;
  recentImports: api.ImportJob[];
  recentMovements: api.Movement[];
}

export function DashboardPage() {
  const { activeTenant } = useAuth();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!activeTenant) {
        return;
      }
      setError(null);
      try {
        const [published, all, alerts, imports, movements] = await Promise.all([
          api.listProducts(activeTenant.id, { status: 'PUBLISHED', pageSize: 1 }),
          api.listProducts(activeTenant.id, { pageSize: 1 }),
          api.stockAlerts(activeTenant.id),
          api.listImports(activeTenant.id),
          api.listMovements(activeTenant.id, { pageSize: 5 }),
        ]);
        if (!cancelled) {
          setSummary({
            publishedTotal: published.total,
            productsTotal: all.total,
            outOfStock: alerts.outOfStock.length,
            lowStock: alerts.lowStock.length,
            recentImports: imports.imports.slice(0, 5),
            recentMovements: movements.items,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'No se pudo cargar el resumen');
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeTenant]);

  if (!activeTenant) {
    return <EmptyState title="Sin comercio asignado" hint="Pedí acceso al dueño del negocio." />;
  }
  if (error) {
    return <ErrorBox message={error} onRetry={() => window.location.reload()} />;
  }
  if (!summary) {
    return <Spinner label="Cargando resumen…" />;
  }

  const cards = [
    { label: 'Productos publicados', value: String(summary.publishedTotal) },
    { label: 'Productos totales', value: String(summary.productsTotal) },
    { label: 'Sin stock', value: String(summary.outOfStock) },
    { label: 'Stock bajo', value: String(summary.lowStock) },
  ];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Resumen del catálogo</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map((card) => (
          <div key={card.label} className="rounded border bg-white p-4">
            <p className="text-2xl font-bold">{card.value}</p>
            <p className="text-sm text-slate-600">{card.label}</p>
          </div>
        ))}
      </div>
      <section className="rounded border bg-white p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-bold">Últimos movimientos</h2>
          <Link to="/inventario" className="text-sm text-slate-700 underline">
            Ver inventario
          </Link>
        </div>
        {summary.recentMovements.length === 0 ? (
          <EmptyState title="Sin movimientos todavía" />
        ) : (
          <ul className="divide-y text-sm">
            {summary.recentMovements.map((m) => (
              <li key={m.id} className="flex justify-between gap-2 py-1.5">
                <span>
                  {m.type === 'INBOUND' ? '+' : ''}
                  {m.quantity} · {m.variant.sku}
                </span>
                <span className="text-slate-500">{formatDateTime(m.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="rounded border bg-white p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-bold">Últimas importaciones</h2>
          <Link to="/importacion" className="text-sm text-slate-700 underline">
            Ver importación
          </Link>
        </div>
        {summary.recentImports.length === 0 ? (
          <EmptyState title="Sin importaciones todavía" />
        ) : (
          <ul className="divide-y text-sm">
            {summary.recentImports.map((job) => (
              <li key={job.id} className="flex justify-between gap-2 py-1.5">
                <span>{job.filename}</span>
                <span className="text-slate-500">
                  {job.status} · {formatDateTime(job.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-sm text-slate-500">
        Ventas del día: {formatARS(0)} (sin pedidos registrados todavía).
      </p>
    </div>
  );
}
