import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.js';
import { Button, EmptyState, ErrorBox, Pagination, Spinner, TextInput } from '../components/ui.js';
import { ApiError } from '../lib/api.js';
import { auditActionLabel, auditActorLabel, auditMetadataText } from '../lib/audit-display.js';
import { isoDayRange } from '../lib/date-range.js';
import { downloadFile } from '../lib/download.js';
import { formatDateTime } from '../lib/format.js';
import * as api from '../lib/resources.js';
import type { AuditLogFilters, AuditLogEntry, Paginated } from '../lib/resources.js';

const PAGE_SIZE = 20;
const DAY_VALUE = /^\d{4}-\d{2}-\d{2}$/;

export function AuditPage() {
  const { activeTenant, canManage } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const action = searchParams.get('action') ?? '';
  const rawFrom = searchParams.get('from') ?? '';
  const rawTo = searchParams.get('to') ?? '';
  const from = DAY_VALUE.test(rawFrom) ? rawFrom : '';
  const to = DAY_VALUE.test(rawTo) ? rawTo : '';
  const pageParam = Number(searchParams.get('page') ?? '1');
  const page = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;

  const [result, setResult] = useState<Paginated<AuditLogEntry> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const loadSequence = useRef(0);
  const tenantRef = useRef(activeTenant?.id);

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value.trim() === '') {
      next.delete(key);
    } else {
      next.set(key, value);
    }
    next.delete('page');
    setExportNotice(null);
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

  const buildFilters = useCallback((): { filters?: AuditLogFilters; error?: string } => {
    const trimmed = action.trim();
    if (trimmed.length > 100) {
      return { error: 'La acción no puede superar los 100 caracteres.' };
    }
    const range = isoDayRange(from, to);
    if (range.error) {
      return { error: range.error };
    }
    return {
      filters: {
        action: trimmed || undefined,
        from: range.from,
        to: range.to,
        page,
        pageSize: PAGE_SIZE,
      },
    };
  }, [action, from, to, page]);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    if (!activeTenant || !canManage) {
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
      const data = await api.listAuditLogs(activeTenant.id, built.filters);
      if (sequence === loadSequence.current) {
        setResult(data);
      }
    } catch (err) {
      if (sequence === loadSequence.current) {
        setError(
          err instanceof ApiError ? err.message : 'No se pudo cargar la auditoría del comercio',
        );
      }
    } finally {
      if (sequence === loadSequence.current) {
        setLoading(false);
      }
    }
  }, [activeTenant, canManage, buildFilters]);

  useEffect(() => {
    void load();
  }, [load]);

  // Cambiar de comercio invalida la página guardada en la URL.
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

  if (!activeTenant) {
    return <EmptyState title="Seleccioná un comercio" />;
  }

  if (!canManage) {
    return (
      <EmptyState
        title="Acceso restringido"
        hint="Solo dueños y administradores pueden ver la auditoría del comercio."
      />
    );
  }

  const clearFilters = () => {
    setSearchParams(new URLSearchParams(), { replace: true });
    setExportNotice(null);
  };

  // La exportación reutiliza los filtros visibles pero no la paginación. El
  // servidor acota el volumen y avisa si truncó para que se acoten las fechas.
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
      const exported = await api.exportAuditCsv(activeTenant.id, built.filters);
      downloadFile(exported.blob, exported.filename);
      setExportNotice(
        exported.truncated
          ? `El archivo incluye los primeros ${exported.rows ?? 0} eventos. Acotá el período o la acción para exportar el resto.`
          : `Se exportaron ${exported.rows ?? 0} eventos.`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo exportar la auditoría');
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Auditoría</h1>
        <p className="text-sm text-slate-600">
          Acciones administrativas registradas para este comercio. Solo lectura.
        </p>
      </div>

      <div className="grid gap-3 md:grid-cols-4">
        <TextInput
          aria-label="Filtrar por acción"
          placeholder="order.exported"
          value={action}
          onChange={(event) => setFilter('action', event.target.value)}
        />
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
      </div>

      {exportNotice && (
        <p role="status" className="text-sm text-slate-700">
          {exportNotice}
        </p>
      )}

      {error && <ErrorBox message={error} onRetry={() => void load()} />}

      {loading && <Spinner />}

      {!loading && result && result.items.length === 0 && (
        <EmptyState
          title="Sin eventos para los filtros elegidos"
          hint="Probá con otro código de acción o ampliá el período."
        />
      )}

      {!loading && result && result.items.length > 0 && (
        <>
          <div className="overflow-x-auto rounded border bg-white">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-100 text-slate-700">
                <tr>
                  <th className="px-3 py-2 font-semibold">Fecha</th>
                  <th className="px-3 py-2 font-semibold">Acción</th>
                  <th className="px-3 py-2 font-semibold">Actor</th>
                  <th className="px-3 py-2 font-semibold">Entidad</th>
                  <th className="px-3 py-2 font-semibold">IP</th>
                  <th className="px-3 py-2 font-semibold">Detalle</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((entry) => {
                  const metadata = auditMetadataText(entry.metadata);
                  return (
                    <tr key={entry.id} className="border-t align-top">
                      <td className="whitespace-nowrap px-3 py-2">
                        {formatDateTime(entry.createdAt)}
                      </td>
                      <td className="px-3 py-2">
                        <span className="block">{auditActionLabel(entry.action)}</span>
                        <code className="text-xs text-slate-500">{entry.action}</code>
                      </td>
                      <td className="px-3 py-2">{auditActorLabel(entry.actor)}</td>
                      <td className="px-3 py-2">
                        {entry.entity ?? '—'}
                        {entry.entityId && (
                          <span className="block text-xs text-slate-500">{entry.entityId}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">{entry.ipAddress ?? '—'}</td>
                      <td className="px-3 py-2">
                        {metadata ? (
                          <details>
                            <summary className="cursor-pointer text-slate-700">Ver detalle</summary>
                            <pre className="mt-1 max-w-md overflow-x-auto whitespace-pre-wrap text-xs text-slate-600">
                              {metadata}
                            </pre>
                          </details>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  );
                })}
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
