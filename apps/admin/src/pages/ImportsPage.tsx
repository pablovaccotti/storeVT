import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { ImportJob } from '../lib/resources.js';
import { formatDateTime, statusLabel } from '../lib/format.js';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBox,
  Field,
  Spinner,
  TextInput,
} from '../components/ui.js';

export function ImportsPage() {
  const { activeTenant, canManage } = useAuth();
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [selected, setSelected] = useState<ImportJob | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const load = useCallback(async () => {
    if (!activeTenant) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.listImports(activeTenant.id);
      setJobs(res.imports);
      if (selected) {
        const detail = await api.getImport(activeTenant.id, selected.id);
        setSelected(detail.import);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar');
    } finally {
      setLoading(false);
    }
  }, [activeTenant, selected]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenant]);

  const upload = async (file: File) => {
    if (!activeTenant) {
      return;
    }
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const preview = await api.previewImport(activeTenant.id, file);
      setSelected({
        ...(await api.getImport(activeTenant.id, preview.job.id)).import,
      });
      setNotice(
        `Vista previa lista: ${preview.job.validCount} válidas, ${preview.job.invalidCount} con errores, ${preview.job.skippedCount} omitidas.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo previsualizar');
    } finally {
      setUploading(false);
    }
  };

  const confirm = async (job: ImportJob) => {
    if (!activeTenant) {
      return;
    }
    setConfirming(true);
    setError(null);
    try {
      const result = await api.confirmImport(activeTenant.id, job.id);
      setNotice(
        `Importación confirmada: ${result.result.createdProducts} productos, ${result.result.createdVariants} variantes, ${result.result.movementsCreated} movimientos.`,
      );
      const detail = await api.getImport(activeTenant.id, job.id);
      setSelected(detail.import);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo confirmar');
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Importación CSV</h1>
      {notice && (
        <p role="status" className="rounded border border-green-300 bg-green-50 p-2 text-green-800">
          {notice}
        </p>
      )}
      {error && <ErrorBox message={error} onRetry={() => void load()} />}
      {canManage && (
        <div className="rounded border bg-white p-4">
          <Field label="Archivo CSV (máx. 2 MB, 500 filas)">
            <TextInput
              type="file"
              accept=".csv,text/csv"
              disabled={uploading}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  void upload(file);
                  event.target.value = '';
                }
              }}
            />
          </Field>
          {uploading && <p className="mt-2 text-sm text-slate-500">Validando archivo…</p>}
          <p className="mt-2 text-xs text-slate-500">
            La vista previa no crea productos. Solo se confirma el contenido validado.
          </p>
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded border bg-white p-4">
          <h2 className="font-bold">Historial</h2>
          {loading ? (
            <Spinner />
          ) : jobs.length === 0 ? (
            <EmptyState title="Sin importaciones" />
          ) : (
            <ul className="mt-2 divide-y text-sm">
              {jobs.map((job) => (
                <li key={job.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(job)}
                    className={`flex w-full justify-between gap-2 py-1.5 text-left hover:bg-slate-50 ${selected?.id === job.id ? 'font-bold' : ''}`}
                  >
                    <span>{job.filename}</span>
                    <Badge
                      tone={
                        job.status === 'CONFIRMED'
                          ? 'green'
                          : job.status === 'PENDING'
                            ? 'blue'
                            : 'red'
                      }
                    >
                      {statusLabel(job.status)}
                    </Badge>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="rounded border bg-white p-4">
          <h2 className="font-bold">Detalle</h2>
          {!selected ? (
            <EmptyState title="Elegí una importación" />
          ) : (
            <div className="mt-2 space-y-2 text-sm">
              <p>
                {selected.filename} · filas {selected.rowCount} · válidas {selected.validCount} ·
                errores {selected.invalidCount} · omitidas {selected.skippedCount}
              </p>
              <p>Vence: {formatDateTime(selected.expiresAt)}</p>
              {selected.errors && selected.errors.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[320px] text-xs">
                    <thead>
                      <tr className="bg-slate-100 text-left">
                        <th className="p-1">Fila</th>
                        <th className="p-1">Columna</th>
                        <th className="p-1">Mensaje</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selected.errors.slice(0, 50).map((rowError, index) => (
                        <tr key={index} className="border-t">
                          <td className="p-1">{rowError.row}</td>
                          <td className="p-1 font-mono">{rowError.column || '—'}</td>
                          <td className="p-1">{rowError.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {selected.result && (
                <p>
                  Resultado: {selected.result.createdProducts} productos,{' '}
                  {selected.result.createdVariants} variantes, {selected.result.movementsCreated}{' '}
                  movimientos. Omitidos: {selected.result.skippedExisting.join(', ') || '—'}
                </p>
              )}
              {canManage && selected.status === 'PENDING' && (
                <Button disabled={confirming} onClick={() => void confirm(selected)}>
                  {confirming ? 'Confirmando…' : 'Confirmar importación'}
                </Button>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
