import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthContext.js';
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
import { ApiError } from '../lib/api.js';
import { isoDayRange } from '../lib/date-range.js';
import { formatDateTime, orderStatusLabel } from '../lib/format.js';
import * as api from '../lib/resources.js';
import type {
  AbandonedCartListItem,
  AbandonedCartStatus,
  AbandonedCartSummary,
  AbandonedScanSummary,
  Paginated,
  RecoveryAttemptResult,
  RecoveryAttemptStatus,
  RecoveryHistory,
  RecoveryNotificationStatus,
  RecoveryResolutionOutcome,
  StoreSummary,
} from '../lib/resources.js';

const PAGE_SIZE = 20;

const STATUS_OPTIONS: Array<{ value: AbandonedCartStatus; label: string }> = [
  { value: 'ABANDONED', label: 'Abandonado' },
  { value: 'CONVERTED', label: 'Convertido' },
  { value: 'EXPIRED', label: 'Vencido' },
  { value: 'ACTIVE', label: 'Activo' },
];

const STATUS_LABELS: Record<AbandonedCartStatus, string> = {
  ABANDONED: 'Abandonado',
  CONVERTED: 'Convertido',
  EXPIRED: 'Vencido',
  ACTIVE: 'Activo',
};

const STATUS_TONES: Record<AbandonedCartStatus, 'amber' | 'green' | 'red' | 'blue'> = {
  ABANDONED: 'amber',
  CONVERTED: 'green',
  EXPIRED: 'red',
  ACTIVE: 'blue',
};

const RECOVERY_LABELS: Record<AbandonedCartListItem['recovery']['state'], string> = {
  ACTIVE: 'Token vigente',
  USED: 'Token utilizado',
  EXPIRED: 'Token vencido',
  NONE: 'Sin token',
};

const RESOLUTION_OUTCOME_LABELS: Record<RecoveryResolutionOutcome, string> = {
  FAILED: 'Resuelta: no enviada',
  SENT: 'Resuelta: enviada',
};

const ATTEMPT_STATUS_LABELS: Record<RecoveryAttemptStatus, string> = {
  PENDING: 'Pendiente',
  BLOCKED: 'Bloqueado',
  FAILED: 'Rechazado o fallido',
  SENT: 'Aceptado por el proveedor',
};

const ATTEMPT_STATUS_TONES: Record<RecoveryAttemptStatus, 'amber' | 'green' | 'red' | 'blue'> = {
  PENDING: 'amber',
  BLOCKED: 'red',
  FAILED: 'red',
  SENT: 'green',
};

const ATTEMPT_RESULT_LABELS: Record<RecoveryAttemptResult, string> = {
  PENDING_PROVIDER: 'Pendiente de proveedor',
  NO_CONSENT: 'Sin consentimiento',
  FAILED: 'Falló el registro',
  SENT: 'Aceptado por el proveedor; entrega no confirmada',
};

const NOTIFICATION_STATUS_LABELS: Record<RecoveryNotificationStatus, string> = {
  PENDING: 'Pendiente',
  SENDING: 'Enviando',
  SIMULATED: 'Simulada (prueba)',
  SENT: 'Aceptada por el proveedor; entrega sin confirmar',
  FAILED: 'Rechazada o fallida',
  AMBIGUOUS: 'Ambigua: puede estar aceptada',
  BLOCKED: 'Bloqueada por consentimiento',
};

const NOTIFICATION_STATUS_TONES: Record<
  RecoveryNotificationStatus,
  'amber' | 'green' | 'red' | 'blue'
> = {
  PENDING: 'amber',
  SENDING: 'blue',
  SIMULATED: 'blue',
  SENT: 'green',
  FAILED: 'red',
  AMBIGUOUS: 'amber',
  BLOCKED: 'red',
};

const SCAN_COUNTERS: Array<{ key: keyof AbandonedScanSummary; label: string }> = [
  { key: 'scanned', label: 'Carritos analizados' },
  { key: 'abandoned', label: 'Marcados como abandonados' },
  { key: 'notified', label: 'Recordatorios aceptados' },
  { key: 'queued', label: 'Trabajos pendientes de despacho' },
  { key: 'recoveredGaps', label: 'Huecos abandonados recuperados' },
  { key: 'skippedNoProvider', label: 'Sin proveedor de email' },
  { key: 'skippedNoConsent', label: 'Sin consentimiento' },
  { key: 'skippedExistingToken', label: 'Con enlace vigente' },
  { key: 'failed', label: 'Fallidos' },
];

function SummaryCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded border bg-white p-4">
      <p className="text-2xl font-bold">{value}</p>
      <p className="text-sm text-slate-600">{label}</p>
    </div>
  );
}

function CartStatusBadge({ status }: { status: AbandonedCartStatus }) {
  return <Badge tone={STATUS_TONES[status]}>{STATUS_LABELS[status]}</Badge>;
}

// Panel operativo de B5.3/B5.4a. El barrido se conserva tal como estaba; el
// listado y el resumen son de solo lectura y usan el estado persistido, sin
// reconstruir historia ni mostrar datos de contacto.
export function AbandonedPage() {
  const { activeTenant, canManage } = useAuth();
  const [stores, setStores] = useState<StoreSummary[]>([]);
  const [storeId, setStoreId] = useState('');
  const [loadingStores, setLoadingStores] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [scanSummary, setScanSummary] = useState<AbandonedScanSummary | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [summary, setSummary] = useState<AbandonedCartSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [result, setResult] = useState<Paginated<AbandonedCartListItem> | null>(null);
  const [loadingList, setLoadingList] = useState(false);

  const [status, setStatus] = useState<AbandonedCartStatus>('ABANDONED');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);

  const [error, setError] = useState<string | null>(null);

  const [selectedCartId, setSelectedCartId] = useState<string | null>(null);
  const [history, setHistory] = useState<RecoveryHistory | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [attemptError, setAttemptError] = useState<string | null>(null);
  const [recordingAttempt, setRecordingAttempt] = useState(false);
  const [resolvingNotificationId, setResolvingNotificationId] = useState<string | null>(null);
  const [resolutionDraft, setResolutionDraft] = useState('');
  const [resolutionError, setResolutionError] = useState<string | null>(null);
  const [resolutionSubmitting, setResolutionSubmitting] = useState(false);

  const storesSequence = useRef(0);
  const scanSequence = useRef(0);
  const listSequence = useRef(0);
  const summarySequence = useRef(0);
  const historySequence = useRef(0);
  const attemptSequence = useRef(0);
  const resolutionSequence = useRef(0);

  const loadStores = useCallback(async () => {
    const current = ++storesSequence.current;
    if (!activeTenant || !canManage) {
      setLoadingStores(false);
      return;
    }
    setLoadingStores(true);
    setError(null);
    try {
      const { stores: list } = await api.listStores(activeTenant.id);
      if (current !== storesSequence.current) {
        return;
      }
      setStores(list);
      setStoreId((previous) =>
        previous && list.some((store) => store.id === previous) ? previous : (list[0]?.id ?? ''),
      );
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

  const loadSummary = useCallback(async () => {
    if (!activeTenant || !canManage || !storeId) {
      setSummary(null);
      setLoadingSummary(false);
      return;
    }
    const current = ++summarySequence.current;
    setLoadingSummary(true);
    try {
      const data = await api.getAbandonedSummary(activeTenant.id, storeId);
      if (current === summarySequence.current) {
        setSummary(data);
      }
    } catch (err) {
      if (current === summarySequence.current) {
        setError(err instanceof ApiError ? err.message : 'No se pudo cargar el resumen operativo');
      }
    } finally {
      if (current === summarySequence.current) {
        setLoadingSummary(false);
      }
    }
  }, [activeTenant, canManage, storeId]);

  const loadList = useCallback(async () => {
    if (!activeTenant || !canManage || !storeId) {
      setResult(null);
      setLoadingList(false);
      return;
    }
    const range = isoDayRange(from, to);
    if (range.error) {
      setResult(null);
      setLoadingList(false);
      setError(range.error);
      return;
    }
    const current = ++listSequence.current;
    setLoadingList(true);
    setError(null);
    try {
      const data = await api.listAbandonedCarts(activeTenant.id, storeId, {
        status,
        ...(range.from ? { from: range.from } : {}),
        ...(range.to ? { to: range.to } : {}),
        page,
        pageSize: PAGE_SIZE,
      });
      if (current === listSequence.current) {
        setResult(data);
      }
    } catch (err) {
      if (current === listSequence.current) {
        setError(err instanceof ApiError ? err.message : 'No se pudieron cargar los carritos');
      }
    } finally {
      if (current === listSequence.current) {
        setLoadingList(false);
      }
    }
  }, [activeTenant, canManage, storeId, status, from, to, page]);

  const loadHistory = useCallback(
    async (cartId: string) => {
      if (!activeTenant || !canManage || !storeId || !cartId) {
        setHistory(null);
        setLoadingHistory(false);
        return;
      }
      const current = ++historySequence.current;
      setLoadingHistory(true);
      setHistoryError(null);
      try {
        const data = await api.getRecoveryHistory(activeTenant.id, storeId, cartId);
        if (current === historySequence.current) {
          setHistory(data);
        }
      } catch (err) {
        if (current === historySequence.current) {
          setHistoryError(err instanceof ApiError ? err.message : 'No se pudo cargar el historial');
        }
      } finally {
        if (current === historySequence.current) {
          setLoadingHistory(false);
        }
      }
    },
    [activeTenant, canManage, storeId],
  );

  useEffect(() => {
    storesSequence.current += 1;
    scanSequence.current += 1;
    listSequence.current += 1;
    summarySequence.current += 1;
    historySequence.current += 1;
    attemptSequence.current += 1;
    resolutionSequence.current += 1;
    setStores([]);
    setStoreId('');
    setScanSummary(null);
    setSummary(null);
    setResult(null);
    setError(null);
    setNotice(null);
    setScanning(false);
    setPage(1);
    setStatus('ABANDONED');
    setFrom('');
    setTo('');
    setSelectedCartId(null);
    setHistory(null);
    setHistoryError(null);
    setAttemptError(null);
    setRecordingAttempt(false);
    setResolvingNotificationId(null);
    setResolutionDraft('');
    setResolutionError(null);
    setResolutionSubmitting(false);
    void loadStores();
  }, [loadStores]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  if (!activeTenant) {
    return <EmptyState title="Seleccioná un comercio" />;
  }

  if (!canManage) {
    return (
      <EmptyState
        title="Acceso restringido"
        hint="Solo dueños y administradores pueden ver los carritos abandonados y ejecutar el barrido."
      />
    );
  }

  const handleStoreChange = (value: string) => {
    historySequence.current += 1;
    attemptSequence.current += 1;
    resolutionSequence.current += 1;
    setStoreId(value);
    setPage(1);
    setSummary(null);
    setResult(null);
    setScanSummary(null);
    setNotice(null);
    setError(null);
    setSelectedCartId(null);
    setHistory(null);
    setHistoryError(null);
    setAttemptError(null);
    setRecordingAttempt(false);
    setResolvingNotificationId(null);
    setResolutionDraft('');
    setResolutionError(null);
    setResolutionSubmitting(false);
  };

  const refresh = () => {
    void loadSummary();
    void loadList();
    if (selectedCartId) {
      void loadHistory(selectedCartId);
    }
  };

  const openHistory = (cartId: string) => {
    resolutionSequence.current += 1;
    setSelectedCartId(cartId);
    setHistory(null);
    setHistoryError(null);
    setAttemptError(null);
    setResolvingNotificationId(null);
    setResolutionDraft('');
    setResolutionError(null);
    setResolutionSubmitting(false);
    void loadHistory(cartId);
  };

  const closeHistory = () => {
    historySequence.current += 1;
    attemptSequence.current += 1;
    resolutionSequence.current += 1;
    setSelectedCartId(null);
    setHistory(null);
    setHistoryError(null);
    setAttemptError(null);
    setRecordingAttempt(false);
    setResolvingNotificationId(null);
    setResolutionDraft('');
    setResolutionError(null);
    setResolutionSubmitting(false);
  };

  const handleCreateAttempt = async () => {
    if (!activeTenant || !storeId || !selectedCartId) {
      return;
    }
    const current = ++attemptSequence.current;
    setRecordingAttempt(true);
    setAttemptError(null);
    setNotice(null);
    try {
      const created = await api.createRecoveryAttempt(activeTenant.id, storeId, selectedCartId);
      if (current !== attemptSequence.current) {
        return;
      }
      setNotice(
        created.consent === 'GRANTED'
          ? 'Intento registrado. La notificación quedó pendiente: todavía no hay un proveedor de email configurado.'
          : 'Intento registrado como bloqueado: el comprador no dio consentimiento para recibir recordatorios.',
      );
      await loadHistory(selectedCartId);
      void loadSummary();
    } catch (err) {
      if (current === attemptSequence.current) {
        setAttemptError(err instanceof ApiError ? err.message : 'No se pudo registrar el intento');
      }
    } finally {
      if (current === attemptSequence.current) {
        setRecordingAttempt(false);
      }
    }
  };

  const handleResolveAmbiguous = async (attemptId: string, notificationId: string) => {
    if (!activeTenant || !storeId || !selectedCartId) {
      return;
    }
    const reason = resolutionDraft.trim();
    if (reason.length < 10 || reason.length > 500) {
      setResolutionError('El motivo debe tener entre 10 y 500 caracteres.');
      return;
    }
    const current = ++resolutionSequence.current;
    setResolutionSubmitting(true);
    setResolutionError(null);
    setNotice(null);
    try {
      await api.resolveAmbiguousNotification(
        activeTenant.id,
        storeId,
        selectedCartId,
        attemptId,
        notificationId,
        reason,
      );
      if (current !== resolutionSequence.current) {
        return;
      }
      setNotice(
        'Notificación resuelta como no enviada. No se declaró SENT ni se reenvió el recordatorio.',
      );
      setResolvingNotificationId(null);
      setResolutionDraft('');
      await loadHistory(selectedCartId);
    } catch (err) {
      if (current === resolutionSequence.current) {
        setResolutionError(
          err instanceof ApiError ? err.message : 'No se pudo resolver la notificación',
        );
      }
    } finally {
      if (current === resolutionSequence.current) {
        setResolutionSubmitting(false);
      }
    }
  };

  const clearFilters = () => {
    setStatus('ABANDONED');
    setFrom('');
    setTo('');
    setPage(1);
  };

  const handleScan = async () => {
    if (!storeId) {
      return;
    }
    const current = ++scanSequence.current;
    setScanning(true);
    setError(null);
    setNotice(null);
    setScanSummary(null);
    try {
      const resultSummary = await api.scanAbandonedCarts(activeTenant.id, storeId);
      if (current !== scanSequence.current) {
        return;
      }
      setScanSummary(resultSummary);
      setNotice(
        resultSummary.abandoned === 0
          ? 'No hay carritos que cumplan el umbral en este momento.'
          : `Se marcaron ${resultSummary.abandoned} carritos como abandonados.`,
      );
      refresh();
    } catch (err) {
      if (current !== scanSequence.current) {
        return;
      }
      setError(err instanceof ApiError ? err.message : 'No se pudo ejecutar el barrido');
    } finally {
      if (current === scanSequence.current) {
        setScanning(false);
      }
    }
  };

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Carritos abandonados</h1>
        <p className="text-sm text-slate-600">
          El barrido revisa los carritos activos inactivos de la tienda y los marca como
          abandonados. El umbral y el lote los define el servidor; no se envían recordatorios sin
          consentimiento explícito del comprador. El listado y el resumen usan el estado persistido
          y no muestran datos de contacto.
        </p>
      </div>

      {loadingStores && <Spinner label="Cargando tiendas…" />}

      {!loadingStores && stores.length === 0 && !error && (
        <EmptyState
          title="Sin tiendas disponibles"
          hint="El comercio necesita una tienda para ejecutar el barrido y consultar carritos."
        />
      )}

      {!loadingStores && stores.length > 0 && (
        <div className="grid gap-3 rounded border bg-white p-4 md:grid-cols-[2fr_auto]">
          <Field label="Tienda">
            <SelectInput
              aria-label="Tienda para el barrido"
              value={storeId}
              onChange={(event) => handleStoreChange(event.target.value)}
            >
              {stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </SelectInput>
          </Field>
          <div className="flex items-end">
            <Button type="button" disabled={scanning || !storeId} onClick={() => void handleScan()}>
              {scanning ? 'Escaneando…' : 'Escanear ahora'}
            </Button>
          </div>
        </div>
      )}

      {error && <ErrorBox message={error} onRetry={refresh} />}

      {notice && (
        <p role="status" className="text-sm text-slate-700">
          {notice}
        </p>
      )}

      {scanSummary && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">Resultado del último barrido</h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {SCAN_COUNTERS.map((counter) => (
              <SummaryCard
                key={counter.key}
                label={counter.label}
                value={scanSummary[counter.key]}
              />
            ))}
          </div>
          {scanSummary.skippedNoProvider > 0 && (
            <p className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              Hay {scanSummary.skippedNoProvider} recordatorios omitidos porque todavía no hay un
              proveedor de email configurado.
            </p>
          )}
        </div>
      )}

      {storeId && (
        <>
          <div className="space-y-3">
            <h2 className="text-lg font-semibold">Resumen operativo</h2>
            {loadingSummary && <Spinner label="Cargando resumen…" />}
            {summary && (
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
                <SummaryCard label="Total abandonados" value={summary.totalAbandoned} />
                <SummaryCard label="Abandonados" value={summary.byStatus.ABANDONED} />
                <SummaryCard label="Convertidos" value={summary.byStatus.CONVERTED} />
                <SummaryCard label="Vencidos" value={summary.byStatus.EXPIRED} />
                <SummaryCard label="Activos" value={summary.byStatus.ACTIVE} />
                <SummaryCard label="Tokens vigentes" value={summary.tokens.active} />
                <SummaryCard label="Tokens utilizados" value={summary.tokens.used} />
                <SummaryCard label="Tokens vencidos" value={summary.tokens.expired} />
                <SummaryCard label="Carritos con pedidos" value={summary.cartsWithOrders} />
              </div>
            )}
          </div>

          <div className="grid gap-3 md:grid-cols-4">
            <Field label="Estado">
              <SelectInput
                aria-label="Filtrar por estado"
                value={status}
                onChange={(event) => {
                  setStatus(event.target.value as AbandonedCartStatus);
                  setPage(1);
                }}
              >
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Última actividad desde">
              <TextInput
                aria-label="Última actividad desde"
                type="date"
                value={from}
                onChange={(event) => {
                  setFrom(event.target.value);
                  setPage(1);
                }}
              />
            </Field>
            <Field label="Última actividad hasta">
              <TextInput
                aria-label="Última actividad hasta"
                type="date"
                value={to}
                onChange={(event) => {
                  setTo(event.target.value);
                  setPage(1);
                }}
              />
            </Field>
            <div className="flex items-end gap-2">
              <Button variant="secondary" onClick={refresh}>
                Actualizar
              </Button>
              <Button variant="secondary" onClick={clearFilters}>
                Limpiar filtros
              </Button>
            </div>
          </div>

          {loadingList && <Spinner label="Cargando carritos…" />}

          {!loadingList && result && result.items.length === 0 && (
            <EmptyState
              title="Sin carritos para los filtros elegidos"
              hint="Probá con otro estado o ampliá el período de última actividad."
            />
          )}

          {!loadingList && result && result.items.length > 0 && (
            <>
              <div className="overflow-x-auto rounded border bg-white">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Identificador</th>
                      <th className="px-3 py-2 font-semibold">Estado</th>
                      <th className="px-3 py-2 font-semibold">Última actividad</th>
                      <th className="px-3 py-2 font-semibold">Artículos</th>
                      <th className="px-3 py-2 font-semibold">Recuperación</th>
                      <th className="px-3 py-2 font-semibold">Pedido asociado</th>
                      <th className="px-3 py-2 font-semibold">Intentos</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.items.map((item) => (
                      <tr key={item.id} className="border-t align-top">
                        <td className="px-3 py-2">
                          <code className="text-xs text-slate-600">{item.id}</code>
                        </td>
                        <td className="px-3 py-2">
                          <CartStatusBadge status={item.status} />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          {formatDateTime(item.lastActivityAt)}
                        </td>
                        <td className="px-3 py-2">{item.itemCount}</td>
                        <td className="px-3 py-2">
                          <span>{RECOVERY_LABELS[item.recovery.state]}</span>
                          {item.recovery.expiresAt && (
                            <span className="block text-xs text-slate-500">
                              Vence {formatDateTime(item.recovery.expiresAt)}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {item.order ? (
                            <>
                              <span>{orderStatusLabel(item.order.status)}</span>
                              <code className="block text-xs text-slate-500">{item.order.id}</code>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <Button variant="secondary" onClick={() => openHistory(item.id)}>
                            Historial
                          </Button>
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

          {selectedCartId && (
            <section
              className="space-y-3 rounded border bg-white p-4"
              aria-label="Historial de recuperación"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold">Historial de recuperación</h2>
                  <p className="text-xs text-slate-600">
                    Carrito <code>{selectedCartId}</code>
                  </p>
                </div>
                <Button variant="secondary" onClick={closeHistory}>
                  Cerrar
                </Button>
              </div>

              {loadingHistory && <Spinner label="Cargando historial…" />}

              {historyError && (
                <ErrorBox message={historyError} onRetry={() => void loadHistory(selectedCartId)} />
              )}

              {!loadingHistory && history && (
                <>
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <span>Consentimiento:</span>
                    <Badge tone={history.consent === 'GRANTED' ? 'green' : 'red'}>
                      {history.consent === 'GRANTED' ? 'Vigente' : 'No vigente'}
                    </Badge>
                    <span className="text-slate-600">
                      {history.total} intento(s) registrado(s).
                    </span>
                  </div>

                  {history.consent === 'MISSING' && (
                    <p className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                      No hay consentimiento vigente para enviar recordatorios. Un intento manual
                      queda registrado como bloqueado y no crea ninguna notificación.
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      disabled={recordingAttempt || history.cartStatus !== 'ABANDONED'}
                      onClick={() => void handleCreateAttempt()}
                    >
                      {recordingAttempt
                        ? 'Registrando…'
                        : history.consent === 'GRANTED'
                          ? 'Registrar intento manual'
                          : 'Registrar intento bloqueado'}
                    </Button>
                    {history.cartStatus !== 'ABANDONED' && (
                      <span className="text-sm text-slate-600">
                        Solo los carritos abandonados admiten intentos nuevos.
                      </span>
                    )}
                  </div>

                  {attemptError && (
                    <ErrorBox message={attemptError} onRetry={() => void handleCreateAttempt()} />
                  )}

                  {history.items.length === 0 ? (
                    <EmptyState
                      title="Sin intentos registrados"
                      hint="Todavía no se registró ninguna acción de recuperación para este carrito."
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="min-w-full text-left text-sm">
                        <thead className="bg-slate-100 text-slate-700">
                          <tr>
                            <th className="px-3 py-2 font-semibold">Fecha</th>
                            <th className="px-3 py-2 font-semibold">Estado</th>
                            <th className="px-3 py-2 font-semibold">Resultado</th>
                            <th className="px-3 py-2 font-semibold">Notificaciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {history.items.map((attempt) => (
                            <tr key={attempt.id} className="border-t align-top">
                              <td className="whitespace-nowrap px-3 py-2">
                                {formatDateTime(attempt.createdAt)}
                              </td>
                              <td className="px-3 py-2">
                                <Badge tone={ATTEMPT_STATUS_TONES[attempt.status]}>
                                  {ATTEMPT_STATUS_LABELS[attempt.status]}
                                </Badge>
                              </td>
                              <td className="px-3 py-2">{ATTEMPT_RESULT_LABELS[attempt.result]}</td>
                              <td className="px-3 py-2">
                                {attempt.notifications.length === 0 ? (
                                  '—'
                                ) : (
                                  <ul className="space-y-1">
                                    {attempt.notifications.map((notification) => (
                                      <li key={notification.id}>
                                        <Badge
                                          tone={NOTIFICATION_STATUS_TONES[notification.status]}
                                        >
                                          {NOTIFICATION_STATUS_LABELS[notification.status]}
                                        </Badge>
                                        <span className="ml-2 text-slate-700">
                                          {notification.type === 'RECOVERY_EMAIL'
                                            ? 'Recordatorio por email'
                                            : notification.type}
                                        </span>
                                        {notification.provider && (
                                          <span className="block text-xs text-slate-500">
                                            Proveedor: {notification.provider}
                                          </span>
                                        )}
                                        {notification.errorCode && (
                                          <span className="block text-xs text-slate-500">
                                            Código: {notification.errorCode}
                                          </span>
                                        )}
                                        {notification.resolutionOutcome &&
                                          notification.resolvedAt && (
                                            <div className="mt-1 space-y-0.5 rounded border border-slate-200 bg-slate-50 p-2 text-xs text-slate-700">
                                              <p className="font-medium">
                                                {
                                                  RESOLUTION_OUTCOME_LABELS[
                                                    notification.resolutionOutcome
                                                  ]
                                                }
                                              </p>
                                              {notification.resolutionReason && (
                                                <p>Motivo: {notification.resolutionReason}</p>
                                              )}
                                              <p>
                                                Resuelta: {formatDateTime(notification.resolvedAt)}
                                              </p>
                                            </div>
                                          )}
                                        {notification.status === 'AMBIGUOUS' && (
                                          <div className="mt-2 space-y-2">
                                            {resolvingNotificationId === notification.id ? (
                                              <>
                                                <label className="block text-xs font-medium text-slate-700">
                                                  Motivo de la resolución manual
                                                  <textarea
                                                    aria-label="Motivo de la resolución manual"
                                                    rows={2}
                                                    maxLength={500}
                                                    value={resolutionDraft}
                                                    disabled={resolutionSubmitting}
                                                    onChange={(event) => {
                                                      setResolutionDraft(event.target.value);
                                                      setResolutionError(null);
                                                    }}
                                                    className="mt-1 block w-full rounded border border-slate-300 px-2 py-1 text-sm"
                                                  />
                                                </label>
                                                <p className="text-xs text-slate-500">
                                                  Entre 10 y 500 caracteres. Indica por qué
                                                  verificaste que el proveedor no envió el mensaje.
                                                </p>
                                                {resolutionError && (
                                                  <p role="alert" className="text-xs text-red-700">
                                                    {resolutionError}
                                                  </p>
                                                )}
                                                <div className="flex flex-wrap gap-2">
                                                  <Button
                                                    type="button"
                                                    disabled={
                                                      resolutionSubmitting ||
                                                      resolutionDraft.trim().length < 10
                                                    }
                                                    onClick={() =>
                                                      void handleResolveAmbiguous(
                                                        attempt.id,
                                                        notification.id,
                                                      )
                                                    }
                                                  >
                                                    {resolutionSubmitting
                                                      ? 'Resolviendo…'
                                                      : 'Confirmar que no se envió'}
                                                  </Button>
                                                  <Button
                                                    type="button"
                                                    variant="secondary"
                                                    disabled={resolutionSubmitting}
                                                    onClick={() => {
                                                      setResolvingNotificationId(null);
                                                      setResolutionDraft('');
                                                      setResolutionError(null);
                                                    }}
                                                  >
                                                    Cancelar
                                                  </Button>
                                                </div>
                                              </>
                                            ) : (
                                              <>
                                                <Button
                                                  type="button"
                                                  variant="secondary"
                                                  onClick={() => {
                                                    setResolvingNotificationId(notification.id);
                                                    setResolutionDraft('');
                                                    setResolutionError(null);
                                                  }}
                                                >
                                                  Resolver manualmente
                                                </Button>
                                                <p className="text-xs text-slate-500">
                                                  Sólo confirma que el mensaje no se envió; nunca lo
                                                  marca como enviado ni lo reenvía.
                                                </p>
                                              </>
                                            )}
                                          </div>
                                        )}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <p className="rounded border border-slate-300 bg-slate-50 p-3 text-sm text-slate-700">
                    «Aceptada por el proveedor» significa que el proveedor recibió el mensaje para
                    procesarlo, pero no confirma que haya llegado a la bandeja. La entrega
                    confirmada, los rebotes y las quejas requieren webhooks, todavía no
                    implementados. Un estado ambiguo puede haberse aceptado y no se reenvía
                    automáticamente.
                  </p>

                  <p className="text-sm text-slate-500">
                    Mientras no haya un proveedor real configurado, una notificación pendiente no se
                    envía. Los registros no incluyen contacto, token ni hash.
                  </p>
                </>
              )}
            </section>
          )}

          <p className="text-sm text-slate-500">
            Los indicadores son operativos: no muestran ingresos, conversiones ni valores
            comerciales. «Carritos con pedidos» cuenta carritos con al menos un pedido; el esquema
            actual no reconstruye si ese carrito pasó por abandono.
          </p>
        </>
      )}
    </section>
  );
}
