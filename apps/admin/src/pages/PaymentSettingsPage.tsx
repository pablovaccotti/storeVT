import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthContext.js';
import {
  Button,
  EmptyState,
  ErrorBox,
  Field,
  SelectInput,
  Spinner,
  TextArea,
  TextInput,
} from '../components/ui.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { PaymentSettings, StoreSummary } from '../lib/resources.js';

interface PaymentDraft {
  cashEnabled: boolean;
  transferEnabled: boolean;
  transferAlias: string;
  transferHolder: string;
  transferInstructions: string;
}

function paymentDraft(settings: PaymentSettings): PaymentDraft {
  return {
    cashEnabled: settings.cashEnabled,
    transferEnabled: settings.transferEnabled,
    transferAlias: settings.transferAlias ?? '',
    transferHolder: settings.transferHolder ?? '',
    transferInstructions: settings.transferInstructions ?? '',
  };
}

function optionalText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function paymentBody(draft: PaymentDraft): PaymentSettings {
  return {
    cashEnabled: draft.cashEnabled,
    transferEnabled: draft.transferEnabled,
    transferAlias: optionalText(draft.transferAlias),
    transferHolder: optionalText(draft.transferHolder),
    transferInstructions: optionalText(draft.transferInstructions),
  };
}

export function PaymentSettingsPage() {
  const { activeTenant, canManage } = useAuth();
  const [stores, setStores] = useState<StoreSummary[]>([]);
  const [storeId, setStoreId] = useState('');
  const [settings, setSettings] = useState<PaymentDraft | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadSequence = useRef(0);
  const saveSequence = useRef(0);
  const activeTenantId = activeTenant?.id ?? null;
  const activeTenantIdRef = useRef<string | null>(null);
  const storeIdRef = useRef('');

  useEffect(() => {
    activeTenantIdRef.current = activeTenantId;
  }, [activeTenantId]);

  useEffect(() => {
    storeIdRef.current = storeId;
  }, [storeId]);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    const tenantId = activeTenant?.id;
    if (!tenantId || !storeId) {
      setLoading(false);
      return false;
    }
    const key = `${tenantId}:${storeId}`;
    setLoading(true);
    setError(null);
    setSettings(null);
    setLoadedKey(null);
    try {
      const data = await api.getPaymentSettings(tenantId, storeId);
      if (sequence !== loadSequence.current) {
        return false;
      }
      setSettings(paymentDraft(data.settings));
      setLoadedKey(key);
      return true;
    } catch (err) {
      if (sequence !== loadSequence.current) {
        return false;
      }
      setError(
        err instanceof ApiError ? err.message : 'No se pudo cargar la configuración de pagos',
      );
      return false;
    } finally {
      if (sequence === loadSequence.current) {
        setLoading(false);
      }
    }
  }, [activeTenant, storeId]);

  useEffect(() => {
    loadSequence.current += 1;
    saveSequence.current += 1;
    setStores([]);
    setStoreId('');
    setSettings(null);
    setLoadedKey(null);
    setLoading(false);
    setSaving(false);
    setNotice(null);
    setError(null);
    if (!activeTenant) {
      return;
    }
    let cancelled = false;
    api
      .listStores(activeTenant.id)
      .then(({ stores: list }) => {
        if (cancelled) {
          return;
        }
        setStores(list);
        setStoreId((previous) =>
          previous && list.some((store) => store.id === previous) ? previous : (list[0]?.id ?? ''),
        );
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'No se pudieron cargar las tiendas');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeTenant]);

  useEffect(() => {
    void load();
  }, [load]);

  const currentKey = activeTenantId && storeId ? `${activeTenantId}:${storeId}` : null;
  const activeLoaded = currentKey !== null && loadedKey === currentKey;
  const canSave = canManage && activeLoaded && !loading && !saving;

  const saveSettings = async () => {
    const tenantId = activeTenant?.id;
    if (!tenantId || !storeId || !settings || !canSave) {
      return;
    }
    const targetStoreId = storeId;
    const key = `${tenantId}:${targetStoreId}`;
    const sequence = ++saveSequence.current;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const { settings: saved } = await api.updatePaymentSettings(
        tenantId,
        targetStoreId,
        paymentBody(settings),
      );
      if (
        sequence !== saveSequence.current ||
        activeTenantIdRef.current !== tenantId ||
        storeIdRef.current !== targetStoreId
      ) {
        return;
      }
      setSettings(paymentDraft(saved));
      setLoadedKey(key);
      setNotice('Configuración de pagos guardada.');
    } catch (err) {
      if (
        sequence === saveSequence.current &&
        activeTenantIdRef.current === tenantId &&
        storeIdRef.current === targetStoreId
      ) {
        setError(
          err instanceof ApiError ? err.message : 'No se pudo guardar la configuración de pagos',
        );
      }
    } finally {
      if (sequence === saveSequence.current) {
        setSaving(false);
      }
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Pagos</h1>
        <p className="mt-1 text-sm text-slate-600">
          Elegí qué métodos manuales acepta cada tienda y cargá los datos para transferencias.
        </p>
      </div>

      {!activeTenant ? (
        <EmptyState
          title="Sin tienda seleccionada"
          hint="Elegí una tienda desde el encabezado para configurar sus pagos."
        />
      ) : stores.length === 0 ? (
        <EmptyState
          title="No hay tiendas"
          hint="Primero creá una tienda para configurar sus métodos de pago."
        />
      ) : (
        <div className="space-y-4">
          <Field label="Tienda">
            <SelectInput
              value={storeId}
              onChange={(event) => {
                setNotice(null);
                setError(null);
                setStoreId(event.target.value);
              }}
            >
              {stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </SelectInput>
          </Field>

          {loading && <Spinner label="Cargando pagos…" />}
          {error && (
            <ErrorBox
              message={error}
              onRetry={
                error === 'No se pudo cargar la configuración de pagos'
                  ? () => void load()
                  : undefined
              }
            />
          )}
          {notice && (
            <p
              role="status"
              className="rounded border border-green-300 bg-green-50 p-3 text-green-800"
            >
              {notice}
            </p>
          )}

          {settings && activeLoaded && (
            <div className="space-y-4 rounded border bg-white p-4">
              {!canManage && (
                <p className="text-sm text-slate-600">
                  Solo dueños y administradores pueden editar los métodos de pago.
                </p>
              )}
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={settings.cashEnabled}
                    disabled={!canManage}
                    onChange={(event) =>
                      setSettings({ ...settings, cashEnabled: event.target.checked })
                    }
                  />
                  Efectivo al retirar o recibir
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={settings.transferEnabled}
                    disabled={!canManage}
                    onChange={(event) =>
                      setSettings({ ...settings, transferEnabled: event.target.checked })
                    }
                  />
                  Transferencia bancaria
                </label>
                <p className="text-sm text-slate-600">
                  Habilitá al menos un método. Mercado Pago no está disponible.
                </p>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Alias o CBU para transferir">
                  <TextInput
                    value={settings.transferAlias}
                    maxLength={120}
                    disabled={!canManage}
                    onChange={(event) =>
                      setSettings({ ...settings, transferAlias: event.target.value })
                    }
                  />
                </Field>
                <Field label="Titular de la cuenta">
                  <TextInput
                    value={settings.transferHolder}
                    maxLength={120}
                    disabled={!canManage}
                    onChange={(event) =>
                      setSettings({ ...settings, transferHolder: event.target.value })
                    }
                  />
                </Field>
              </div>
              <Field label="Instrucciones para transferir">
                <TextArea
                  value={settings.transferInstructions}
                  maxLength={500}
                  disabled={!canManage}
                  onChange={(event) =>
                    setSettings({ ...settings, transferInstructions: event.target.value })
                  }
                />
              </Field>
              <Button disabled={!canSave} onClick={() => void saveSettings()}>
                Guardar configuración
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
