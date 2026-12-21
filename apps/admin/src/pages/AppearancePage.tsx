import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthContext.js';
import { Button, EmptyState, ErrorBox, Field, SelectInput, Spinner } from '../components/ui.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { StoreSummary, StoreThemePreset } from '../lib/resources.js';

const THEME_OPTIONS: Array<{
  value: StoreThemePreset;
  label: string;
  description: string;
}> = [
  {
    value: 'storevt',
    label: 'StoreVT (cian)',
    description: 'Identidad base StoreVT: negro profundo con acento cian.',
  },
  {
    value: 'emerald',
    label: 'StoreVT Esmeralda',
    description: 'Misma estructura StoreVT con acento verde esmeralda.',
  },
  {
    value: 'amber',
    label: 'StoreVT Ámbar',
    description: 'Misma estructura StoreVT con acento ámbar cálido.',
  },
];

function isStoreThemePreset(value: string | undefined): value is StoreThemePreset {
  return value === 'storevt' || value === 'emerald' || value === 'amber';
}

export function AppearancePage() {
  const { activeTenant, canManage } = useAuth();
  const [stores, setStores] = useState<StoreSummary[]>([]);
  const [storeId, setStoreId] = useState('');
  const [themePreset, setThemePreset] = useState<StoreThemePreset>('storevt');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const sequence = useRef(0);

  const loadStores = useCallback(async () => {
    const current = ++sequence.current;
    if (!activeTenant || !canManage) {
      setStores([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setSaved(null);
    try {
      const { stores: list } = await api.listStores(activeTenant.id);
      if (current !== sequence.current) return;
      setStores(list);
      const first = list[0];
      setStoreId(first?.id ?? '');
      setThemePreset(isStoreThemePreset(first?.themePreset) ? first.themePreset : 'storevt');
    } catch (err) {
      if (current === sequence.current) {
        setError(err instanceof ApiError ? err.message : 'No se pudieron cargar las tiendas');
      }
    } finally {
      if (current === sequence.current) {
        setLoading(false);
      }
    }
  }, [activeTenant, canManage]);

  useEffect(() => {
    void loadStores();
    return () => {
      sequence.current += 1;
    };
  }, [loadStores]);

  const selectStore = (id: string) => {
    setStoreId(id);
    setSaved(null);
    setError(null);
    const selected = stores.find((store) => store.id === id);
    setThemePreset(isStoreThemePreset(selected?.themePreset) ? selected.themePreset : 'storevt');
  };

  const save = async () => {
    if (!activeTenant || !storeId || saving) return;
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      const { store } = await api.updateStore(activeTenant.id, storeId, { themePreset });
      setStores((previous) =>
        previous.map((candidate) =>
          candidate.id === storeId
            ? { ...candidate, themePreset: store.themePreset ?? themePreset }
            : candidate,
        ),
      );
      setSaved('Apariencia guardada. Se aplica en la tienda pública.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar la apariencia');
    } finally {
      setSaving(false);
    }
  };

  if (!activeTenant) {
    return <EmptyState title="Seleccioná un comercio" />;
  }

  if (!canManage) {
    return (
      <EmptyState
        title="Acceso restringido"
        hint="Solo dueños y administradores pueden cambiar la apariencia de la tienda."
      />
    );
  }

  const selectedTheme = THEME_OPTIONS.find((option) => option.value === themePreset);

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Apariencia de la tienda</h1>
        <p className="text-sm text-slate-600">
          Elegí una variante visual de la lista controlada. La tienda pública mantiene la misma
          estructura y accesibilidad; solo cambia el acento de color.
        </p>
      </div>

      {loading && <Spinner label="Cargando tiendas…" />}

      {error && <ErrorBox message={error} onRetry={() => void loadStores()} />}
      {saved && (
        <p className="rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
          {saved}
        </p>
      )}

      {!loading && stores.length === 0 && !error && (
        <EmptyState title="Sin tiendas" hint="Creá una tienda para configurar su apariencia." />
      )}

      {stores.length > 0 && (
        <div className="grid max-w-xl gap-3 rounded border bg-white p-4">
          <Field label="Tienda">
            <SelectInput
              aria-label="Tienda de la tienda pública"
              value={storeId}
              disabled={saving}
              onChange={(event) => selectStore(event.target.value)}
            >
              {stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Variante visual">
            <SelectInput
              aria-label="Apariencia"
              value={themePreset}
              disabled={saving}
              onChange={(event) => {
                const value = event.target.value;
                setThemePreset(isStoreThemePreset(value) ? value : 'storevt');
                setSaved(null);
              }}
            >
              {THEME_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </SelectInput>
          </Field>
          {selectedTheme && <p className="text-sm text-slate-600">{selectedTheme.description}</p>}
          <div>
            <Button type="button" disabled={saving || !storeId} onClick={() => void save()}>
              {saving ? 'Guardando…' : 'Guardar apariencia'}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
