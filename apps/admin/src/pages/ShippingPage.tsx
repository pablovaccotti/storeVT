import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { argentinaProvinces } from '@tienda-saas/validation';
import { useAuth } from '../auth/AuthContext.js';
import {
  Badge,
  Button,
  EmptyState,
  ErrorBox,
  Field,
  SelectInput,
  Spinner,
  TextInput,
} from '../components/ui.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import { CarriersSection } from '../components/CarriersSection.js';
import { RateRulesSection } from '../components/RateRulesSection.js';
import type {
  ShippingAdmin,
  ShippingCoverage,
  ShippingCoverageStatus,
  ShippingSettings,
  ShippingZone,
  ShippingZoneBody,
  ShippingZoneMethod,
  StoreSummary,
} from '../lib/resources.js';

const DELIVERY_METHODS: Array<{ method: ShippingZoneMethod['method']; label: string }> = [
  { method: 'local_delivery', label: 'Envío local' },
  { method: 'standard_shipping', label: 'Envío estándar' },
];

const COVERAGE_LABELS: Record<ShippingCoverageStatus, string> = {
  COVERED: 'La dirección está cubierta automáticamente.',
  ADDRESS_REQUIRED: 'Completá provincia, ciudad y código postal para probar la cobertura.',
  INVALID_POSTAL_CODE: 'El código postal o la localidad no son válidos.',
  NOT_COVERED: 'Ninguna zona activa cubre esa dirección.',
  RATES_UNAVAILABLE: 'La cobertura no está disponible en este momento.',
  MANUAL_QUOTE_REQUIRED: 'La dirección requiere una cotización manual.',
  PICKUP_DISABLED: 'El retiro en local está deshabilitado.',
  SHIPPING_DISABLED: 'El envío a domicilio está deshabilitado.',
};

const MANUAL_REASON_LABELS: Record<string, string> = {
  OUT_OF_RANGE: 'Fuera del radio de entrega',
  LOW_PRECISION: 'Ubicación imprecisa',
  AMBIGUOUS_ADDRESS: 'Dirección ambigua',
  ADDRESS_INCOMPLETE: 'Dirección incompleta',
  PROVIDER_UNAVAILABLE: 'Proveedor no disponible',
  CONFIG_MISSING: 'Configuración incompleta',
  MISSING_LOGISTICS_DATA:
    'La regla por peso o volumen necesita productos con peso y medidas cargados; probá desde un carrito real',
  CARRIER_NOT_CONFIGURED: 'El transportista de la regla todavía no está configurado',
  RATE_CONFIG_INCOMPLETE: 'La regla tarifaria está incompleta o daría un total no positivo',
};

interface ZoneDraft {
  name: string;
  provinceCode: string;
  city: string;
  postalCodePrefix: string;
  isActive: boolean;
  methods: Record<ShippingZoneMethod['method'], { price: string; isActive: boolean }>;
}

interface SettingsDraft {
  pickupAddress: string;
  pickupHours: string;
  shippingEnabled: boolean;
  pickupEnabled: boolean;
  pickupInstructions: string;
  originAddress: string;
  originCity: string;
  originProvinceCode: string;
  originPostalCode: string;
  volumetricDivisor: string;
  quoteTtlMinutes: string;
  specialHandlingSurcharge: string;
}

function zoneDraft(zone?: ShippingZone): ZoneDraft {
  const priceOf = (method: ShippingZoneMethod['method']) =>
    zone?.methods.find((candidate) => candidate.method === method);
  return {
    name: zone?.name ?? '',
    provinceCode: zone?.provinceCode ?? 'B',
    city: zone?.city ?? '',
    postalCodePrefix: zone?.postalCodePrefix ?? '',
    isActive: zone?.isActive ?? false,
    methods: {
      local_delivery: {
        price: priceOf('local_delivery')?.price ?? '',
        isActive: priceOf('local_delivery')?.isActive ?? false,
      },
      standard_shipping: {
        price: priceOf('standard_shipping')?.price ?? '',
        isActive: priceOf('standard_shipping')?.isActive ?? false,
      },
    },
  };
}

function settingsDraft(settings: ShippingSettings): SettingsDraft {
  return {
    pickupAddress: settings.pickupAddress ?? '',
    pickupHours: settings.pickupHours ?? '',
    shippingEnabled: settings.shippingEnabled !== false,
    pickupEnabled: settings.pickupEnabled !== false,
    pickupInstructions: settings.pickupInstructions ?? '',
    originAddress: settings.originAddress ?? '',
    originCity: settings.originCity ?? '',
    originProvinceCode: settings.originProvinceCode ?? '',
    originPostalCode: settings.originPostalCode ?? '',
    volumetricDivisor: String(settings.volumetricDivisor ?? 5000),
    quoteTtlMinutes: String(settings.quoteTtlMinutes ?? 15),
    specialHandlingSurcharge: settings.specialHandlingSurcharge ?? '',
  };
}

function priceValue(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function parseSettingsInteger(
  raw: string,
  label: string,
  min: number,
  max: number,
): { value?: number; error?: string } {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { error: `${label} debe ser un número entero.` };
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    return { error: `${label} debe estar entre ${min} y ${max}.` };
  }
  return { value };
}

function settingsBody(
  draft: SettingsDraft,
  volumetricDivisor: number,
  quoteTtlMinutes: number,
): ShippingSettings {
  const text = (value: string) => (value.trim() === '' ? null : value.trim());
  return {
    pickupAddress: text(draft.pickupAddress),
    pickupHours: text(draft.pickupHours),
    // El envío gratis legado está deshabilitado por política comercial; las
    // reglas nuevas de envío gratis se configuran por tarifa.
    freeShippingEnabled: false,
    freeShippingThreshold: null,
    shippingEnabled: draft.shippingEnabled,
    pickupEnabled: draft.pickupEnabled,
    pickupInstructions: text(draft.pickupInstructions),
    originAddress: text(draft.originAddress),
    originCity: text(draft.originCity),
    originProvinceCode: draft.originProvinceCode === '' ? null : draft.originProvinceCode,
    originPostalCode: text(draft.originPostalCode),
    volumetricDivisor,
    quoteTtlMinutes,
    specialHandlingSurcharge: text(draft.specialHandlingSurcharge),
  };
}

function validateSettingsDraft(draft: SettingsDraft): {
  body?: ShippingSettings;
  error?: string;
} {
  const divisor = parseSettingsInteger(
    draft.volumetricDivisor,
    'El divisor de peso volumétrico',
    1000,
    20000,
  );
  if (divisor.error || divisor.value === undefined) {
    return { error: divisor.error ?? 'Revisá el divisor de peso volumétrico.' };
  }
  const ttl = parseSettingsInteger(draft.quoteTtlMinutes, 'La vigencia de la cotización', 1, 240);
  if (ttl.error || ttl.value === undefined) {
    return { error: ttl.error ?? 'Revisá la vigencia de la cotización.' };
  }
  return { body: settingsBody(draft, divisor.value, ttl.value) };
}

function zoneBody(draft: ZoneDraft): ShippingZoneBody {
  return {
    name: draft.name.trim(),
    provinceCode: draft.provinceCode,
    city: draft.city.trim() === '' ? null : draft.city.trim(),
    postalCodePrefix: draft.postalCodePrefix.trim(),
    isActive: draft.isActive,
    methods: DELIVERY_METHODS.map(({ method }) => ({
      method,
      price: priceValue(draft.methods[method].price),
      isActive: draft.methods[method].isActive,
    })),
  };
}

export function ShippingPage() {
  const { activeTenant, canManage } = useAuth();
  const [stores, setStores] = useState<StoreSummary[]>([]);
  const [storeId, setStoreId] = useState('');
  const [admin, setAdmin] = useState<ShippingAdmin | null>(null);
  const [settings, setSettings] = useState<SettingsDraft | null>(null);
  const [draft, setDraft] = useState<ZoneDraft>(() => zoneDraft());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [coverageDraft, setCoverageDraft] = useState({
    provinceCode: 'B',
    street: '',
    number: '',
    city: '',
    postalCode: '',
  });
  const [coverage, setCoverage] = useState<ShippingCoverage | null>(null);
  const [coverageLoading, setCoverageLoading] = useState(false);
  const [coverageError, setCoverageError] = useState<string | null>(null);
  const loadSequence = useRef(0);
  const saveSequence = useRef(0);
  const coverageSequence = useRef(0);
  const activeTenantId = activeTenant?.id ?? null;
  const activeTenantIdRef = useRef<string | null>(null);
  const storeIdRef = useRef('');

  useEffect(() => {
    activeTenantIdRef.current = activeTenantId;
  }, [activeTenantId]);

  useEffect(() => {
    storeIdRef.current = storeId;
  }, [storeId]);

  const provinceName = useMemo(() => {
    const map = new Map<string, string>(
      argentinaProvinces.map((province) => [province.code, province.name]),
    );
    return (code: string) => map.get(code) ?? code;
  }, []);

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
    // Nunca dejar visible el formulario de otra tienda mientras carga.
    setAdmin(null);
    setSettings(null);
    setLoadedKey(null);
    try {
      const data = await api.getShipping(tenantId, storeId);
      if (sequence !== loadSequence.current) {
        return false;
      }
      setAdmin(data);
      setSettings(settingsDraft(data.settings));
      setLoadedKey(key);
      return true;
    } catch (err) {
      if (sequence !== loadSequence.current) {
        return false;
      }
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar la configuración');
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
    setAdmin(null);
    setSettings(null);
    setLoadedKey(null);
    setLoading(false);
    setSaving(false);
    setNotice(null);
    setError(null);
    setEditingId(null);
    setDraft(zoneDraft());
    coverageSequence.current += 1;
    setCoverageDraft({ provinceCode: 'B', street: '', number: '', city: '', postalCode: '' });
    setCoverage(null);
    setCoverageLoading(false);
    setCoverageError(null);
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
    const validation = validateSettingsDraft(settings);
    if (validation.error || !validation.body) {
      setError(validation.error ?? 'Revisá la configuración de envíos.');
      setNotice(null);
      return;
    }
    const targetStoreId = storeId;
    const key = `${tenantId}:${targetStoreId}`;
    const sequence = ++saveSequence.current;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const { settings: saved } = await api.updateShippingSettings(
        tenantId,
        targetStoreId,
        validation.body,
      );
      if (
        sequence !== saveSequence.current ||
        activeTenantIdRef.current !== tenantId ||
        storeIdRef.current !== targetStoreId
      ) {
        return;
      }
      setSettings(settingsDraft(saved));
      setLoadedKey(key);
      setNotice('Configuración de retiro guardada.');
    } catch (err) {
      if (
        sequence === saveSequence.current &&
        activeTenantIdRef.current === tenantId &&
        storeIdRef.current === targetStoreId
      ) {
        setError(err instanceof ApiError ? err.message : 'No se pudo guardar la configuración');
      }
    } finally {
      if (sequence === saveSequence.current) {
        setSaving(false);
      }
    }
  };

  const saveZone = async () => {
    const tenantId = activeTenant?.id;
    if (!tenantId || !storeId || !canSave) {
      return;
    }
    const targetStoreId = storeId;
    const sequence = ++saveSequence.current;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (editingId) {
        await api.updateShippingZone(tenantId, targetStoreId, editingId, zoneBody(draft));
      } else {
        await api.createShippingZone(tenantId, targetStoreId, zoneBody(draft));
      }
      if (
        sequence !== saveSequence.current ||
        activeTenantIdRef.current !== tenantId ||
        storeIdRef.current !== targetStoreId
      ) {
        return;
      }
      const reloaded = await load();
      if (
        reloaded &&
        sequence === saveSequence.current &&
        activeTenantIdRef.current === tenantId &&
        storeIdRef.current === targetStoreId
      ) {
        setNotice(editingId ? 'Zona actualizada.' : 'Zona creada.');
        setDraft(zoneDraft());
        setEditingId(null);
        // Las tarifas pueden haber cambiado: la prueba anterior deja de valer.
        coverageSequence.current += 1;
        setCoverage(null);
        setCoverageError(null);
        setCoverageLoading(false);
      }
    } catch (err) {
      if (
        sequence === saveSequence.current &&
        activeTenantIdRef.current === tenantId &&
        storeIdRef.current === targetStoreId
      ) {
        setError(err instanceof ApiError ? err.message : 'No se pudo guardar la zona');
      }
    } finally {
      if (sequence === saveSequence.current) {
        setSaving(false);
      }
    }
  };

  const editZone = (zone: ShippingZone) => {
    setEditingId(zone.id);
    setDraft(zoneDraft(zone));
    setNotice(null);
    setError(null);
  };

  const checkCoverage = async () => {
    const tenantId = activeTenant?.id;
    if (!tenantId || !storeId || !activeLoaded) {
      return;
    }
    const street = coverageDraft.street.trim();
    const number = coverageDraft.number.trim();
    const city = coverageDraft.city.trim();
    const postalCode = coverageDraft.postalCode.trim();
    if (city === '' || postalCode.length < 3) {
      setCoverage(null);
      setCoverageError('Ingresá una ciudad y un código postal de al menos 3 caracteres.');
      return;
    }
    if ((street === '') !== (number === '')) {
      setCoverage(null);
      setCoverageError('Para probar la cobertura por distancia ingresá calle y altura juntas.');
      return;
    }
    const targetStoreId = storeId;
    const sequence = ++coverageSequence.current;
    setCoverageLoading(true);
    setCoverageError(null);
    setCoverage(null);
    try {
      const result = await api.getShippingCoverage(tenantId, targetStoreId, {
        province: coverageDraft.provinceCode,
        city,
        postalCode,
        ...(street !== '' ? { street, number } : {}),
      });
      if (
        sequence !== coverageSequence.current ||
        activeTenantIdRef.current !== tenantId ||
        storeIdRef.current !== targetStoreId
      ) {
        return;
      }
      setCoverage(result);
    } catch (err) {
      if (
        sequence === coverageSequence.current &&
        activeTenantIdRef.current === tenantId &&
        storeIdRef.current === targetStoreId
      ) {
        setCoverageError(err instanceof ApiError ? err.message : 'No se pudo probar la cobertura');
      }
    } finally {
      if (sequence === coverageSequence.current) {
        setCoverageLoading(false);
      }
    }
  };

  const zoneNameOf = (zoneId: string | null): string | null =>
    zoneId === null ? null : (admin?.zones.find((zone) => zone.id === zoneId)?.name ?? null);

  if (!activeTenant) {
    return <EmptyState title="Seleccioná un comercio" />;
  }

  return (
    <section className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold">Envíos</h1>
        <p className="mt-1 text-sm text-slate-600">
          Definí el retiro en local y las zonas de entrega. Los importes se recalculan en el
          servidor al confirmar la compra.
        </p>
      </header>

      {error && <ErrorBox message={error} onRetry={() => void load()} />}
      {notice && (
        <p role="status" className="rounded border border-green-300 bg-green-50 p-3 text-green-800">
          {notice}
        </p>
      )}

      <div className="rounded border bg-white p-4">
        <Field label="Tienda">
          <SelectInput
            value={storeId}
            onChange={(event) => {
              loadSequence.current += 1;
              saveSequence.current += 1;
              setStoreId(event.target.value);
              setAdmin(null);
              setSettings(null);
              setLoadedKey(null);
              setLoading(true);
              setSaving(false);
              setEditingId(null);
              setDraft(zoneDraft());
              setNotice(null);
              setError(null);
              coverageSequence.current += 1;
              setCoverageDraft({
                provinceCode: 'B',
                street: '',
                number: '',
                city: '',
                postalCode: '',
              });
              setCoverage(null);
              setCoverageLoading(false);
              setCoverageError(null);
            }}
          >
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </SelectInput>
        </Field>
      </div>

      {loading && <Spinner label="Cargando configuración de envíos" />}

      {!loading && activeLoaded && admin && settings && (
        <>
          <div className="rounded border bg-white p-4">
            <h2 className="text-lg font-semibold">Retiro en local</h2>
            <p className="mb-3 mt-1 text-sm text-slate-600">
              Si dejás los campos vacíos se muestran los datos predeterminados:{' '}
              {admin.defaults.pickupAddress} · {admin.defaults.pickupHours}. El retiro siempre es
              sin cargo.
            </p>
            <p className="mb-3 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              El envío gratis no está disponible por política comercial. Las entregas se cobran
              según la zona y el método configurados.
            </p>
            <div className="mb-4 flex flex-wrap gap-6">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.shippingEnabled}
                  disabled={!canManage}
                  onChange={(event) =>
                    setSettings({ ...settings, shippingEnabled: event.target.checked })
                  }
                />
                Envío a domicilio habilitado
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.pickupEnabled}
                  disabled={!canManage}
                  onChange={(event) =>
                    setSettings({ ...settings, pickupEnabled: event.target.checked })
                  }
                />
                Retiro en local habilitado
              </label>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Dirección de retiro">
                <TextInput
                  value={settings.pickupAddress}
                  placeholder={admin.defaults.pickupAddress}
                  maxLength={200}
                  disabled={!canManage}
                  onChange={(event) =>
                    setSettings({ ...settings, pickupAddress: event.target.value })
                  }
                />
              </Field>
              <Field label="Horario de retiro">
                <TextInput
                  value={settings.pickupHours}
                  placeholder={admin.defaults.pickupHours}
                  maxLength={200}
                  disabled={!canManage}
                  onChange={(event) =>
                    setSettings({ ...settings, pickupHours: event.target.value })
                  }
                />
              </Field>
              <Field label="Instrucciones para retirar (opcional)">
                <TextInput
                  value={settings.pickupInstructions}
                  maxLength={500}
                  disabled={!canManage}
                  onChange={(event) =>
                    setSettings({ ...settings, pickupInstructions: event.target.value })
                  }
                />
              </Field>
              <Field label="Dirección de origen de los envíos (opcional)">
                <TextInput
                  value={settings.originAddress}
                  maxLength={200}
                  disabled={!canManage}
                  onChange={(event) =>
                    setSettings({ ...settings, originAddress: event.target.value })
                  }
                />
              </Field>
              <Field label="Ciudad de origen (opcional)">
                <TextInput
                  value={settings.originCity}
                  maxLength={120}
                  disabled={!canManage}
                  onChange={(event) => setSettings({ ...settings, originCity: event.target.value })}
                />
              </Field>
              <Field label="Provincia de origen (opcional)">
                <SelectInput
                  value={settings.originProvinceCode}
                  disabled={!canManage}
                  onChange={(event) =>
                    setSettings({ ...settings, originProvinceCode: event.target.value })
                  }
                >
                  <option value="">Sin especificar</option>
                  {argentinaProvinces.map((province) => (
                    <option key={province.code} value={province.code}>
                      {province.name}
                    </option>
                  ))}
                </SelectInput>
              </Field>
              <Field label="Código postal de origen (opcional)">
                <TextInput
                  value={settings.originPostalCode}
                  maxLength={10}
                  disabled={!canManage}
                  onChange={(event) =>
                    setSettings({ ...settings, originPostalCode: event.target.value })
                  }
                />
              </Field>
              <Field label="Divisor de peso volumétrico (cm³/kg)">
                <TextInput
                  value={settings.volumetricDivisor}
                  inputMode="numeric"
                  disabled={!canManage}
                  onChange={(event) =>
                    setSettings({ ...settings, volumetricDivisor: event.target.value })
                  }
                />
              </Field>
              <Field label="Vigencia de la cotización (minutos)">
                <TextInput
                  value={settings.quoteTtlMinutes}
                  inputMode="numeric"
                  disabled={!canManage}
                  onChange={(event) =>
                    setSettings({ ...settings, quoteTtlMinutes: event.target.value })
                  }
                />
              </Field>
              <Field label="Recargo por manipulación especial (ARS, opcional)">
                <TextInput
                  value={settings.specialHandlingSurcharge}
                  inputMode="decimal"
                  disabled={!canManage}
                  onChange={(event) =>
                    setSettings({ ...settings, specialHandlingSurcharge: event.target.value })
                  }
                />
              </Field>
            </div>
            <div className="mt-4">
              <Button disabled={!canSave} onClick={() => void saveSettings()}>
                Guardar configuración
              </Button>
            </div>
          </div>

          <div className="rounded border bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Zonas de entrega</h2>
              {editingId && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setEditingId(null);
                    setDraft(zoneDraft());
                  }}
                >
                  Cancelar edición
                </Button>
              )}
            </div>
            <p className="mt-1 text-sm text-slate-600">
              Provincia es obligatoria. Ciudad y prefijo postal son opcionales y permiten ajustar la
              cobertura. Una zona sin ciudad ni prefijo cubre toda la provincia.
            </p>

            {admin.zones.length === 0 ? (
              <div className="mt-4">
                <EmptyState
                  title="Todavía no hay zonas"
                  hint="Sin zonas activas, las entregas a domicilio no están disponibles."
                />
              </div>
            ) : (
              <ul className="mt-4 space-y-2">
                {admin.zones.map((zone) => (
                  <li
                    key={zone.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded border p-3"
                  >
                    <div>
                      <p className="font-medium">
                        {zone.name}{' '}
                        {zone.isActive ? (
                          <Badge tone="green">Activa</Badge>
                        ) : (
                          <Badge>Inactiva</Badge>
                        )}
                      </p>
                      <p className="text-sm text-slate-600">
                        {provinceName(zone.provinceCode)}
                        {zone.city ? ` · ${zone.city}` : ' · toda la provincia'}
                        {zone.postalCodePrefix ? ` · CP ${zone.postalCodePrefix}…` : ''}
                      </p>
                      <p className="text-sm text-slate-600">
                        {zone.methods
                          .map(
                            (method) =>
                              `${DELIVERY_METHODS.find((item) => item.method === method.method)?.label ?? method.method}: ${
                                method.price === null ? 'sin tarifa' : `$${method.price}`
                              }${method.isActive ? '' : ' (inactivo)'}`,
                          )
                          .join(' · ')}
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      disabled={!canManage}
                      onClick={() => editZone(zone)}
                    >
                      Editar
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-6 border-t pt-4">
              <h3 className="font-semibold">{editingId ? 'Editar zona' : 'Nueva zona'}</h3>
              <div className="mt-3 grid gap-4 md:grid-cols-2">
                <Field label="Nombre">
                  <TextInput
                    value={draft.name}
                    maxLength={120}
                    disabled={!canManage}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  />
                </Field>
                <Field label="Provincia">
                  <SelectInput
                    value={draft.provinceCode}
                    disabled={!canManage}
                    onChange={(event) => setDraft({ ...draft, provinceCode: event.target.value })}
                  >
                    {argentinaProvinces.map((province) => (
                      <option key={province.code} value={province.code}>
                        {province.name}
                      </option>
                    ))}
                  </SelectInput>
                </Field>
                <Field label="Ciudad o localidad (opcional)">
                  <TextInput
                    value={draft.city}
                    maxLength={120}
                    disabled={!canManage}
                    onChange={(event) => setDraft({ ...draft, city: event.target.value })}
                  />
                </Field>
                <Field label="Prefijo postal (hasta 4 dígitos, opcional)">
                  <TextInput
                    value={draft.postalCodePrefix}
                    maxLength={4}
                    inputMode="numeric"
                    disabled={!canManage}
                    onChange={(event) =>
                      setDraft({ ...draft, postalCodePrefix: event.target.value })
                    }
                  />
                </Field>
              </div>

              <div className="mt-4 space-y-3">
                {DELIVERY_METHODS.map(({ method, label }) => (
                  <div key={method} className="grid items-end gap-3 md:grid-cols-3">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={draft.methods[method].isActive}
                        disabled={!canManage}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            methods: {
                              ...draft.methods,
                              [method]: {
                                ...draft.methods[method],
                                isActive: event.target.checked,
                              },
                            },
                          })
                        }
                      />
                      {label} activo
                    </label>
                    <Field label={`Tarifa ${label.toLowerCase()} (ARS)`}>
                      <TextInput
                        inputMode="decimal"
                        value={draft.methods[method].price}
                        disabled={!canManage}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            methods: {
                              ...draft.methods,
                              [method]: { ...draft.methods[method], price: event.target.value },
                            },
                          })
                        }
                      />
                    </Field>
                  </div>
                ))}
              </div>

              <label className="mt-4 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={draft.isActive}
                  disabled={!canManage}
                  onChange={(event) => setDraft({ ...draft, isActive: event.target.checked })}
                />
                Zona activa (requiere al menos un método activo con tarifa)
              </label>

              <div className="mt-4">
                <Button disabled={!canSave} onClick={() => void saveZone()}>
                  {editingId ? 'Guardar zona' : 'Crear zona'}
                </Button>
              </div>
            </div>
          </div>

          <RateRulesSection
            key={`${activeTenant.id}:${storeId}:rules`}
            tenantId={activeTenant.id}
            storeId={storeId}
            zones={admin.zones}
            rules={admin.rateRules ?? []}
            canManage={canManage}
            onChanged={load}
          />

          <CarriersSection
            key={`${activeTenant.id}:${storeId}:carriers`}
            tenantId={activeTenant.id}
            storeId={storeId}
            carriers={admin.carriers ?? []}
            encryptionConfigured={admin.carrierEncryptionConfigured === true}
            canManage={canManage}
            onChanged={load}
          />

          <div className="rounded border bg-white p-4">
            <h2 className="text-lg font-semibold">Probar cobertura</h2>
            <p className="mt-1 text-sm text-slate-600">
              Verificá con qué zona y tarifa se cotiza una dirección. La prueba usa las mismas
              reglas del checkout y no guarda datos.
            </p>
            <div className="mt-3 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              <Field label="Provincia">
                <SelectInput
                  value={coverageDraft.provinceCode}
                  onChange={(event) =>
                    setCoverageDraft({ ...coverageDraft, provinceCode: event.target.value })
                  }
                >
                  {argentinaProvinces.map((province) => (
                    <option key={province.code} value={province.code}>
                      {province.name}
                    </option>
                  ))}
                </SelectInput>
              </Field>
              <Field label="Calle (opcional)">
                <TextInput
                  value={coverageDraft.street}
                  maxLength={120}
                  onChange={(event) =>
                    setCoverageDraft({ ...coverageDraft, street: event.target.value })
                  }
                />
              </Field>
              <Field label="Altura (opcional)">
                <TextInput
                  value={coverageDraft.number}
                  maxLength={20}
                  onChange={(event) =>
                    setCoverageDraft({ ...coverageDraft, number: event.target.value })
                  }
                />
              </Field>
              <Field label="Ciudad o localidad">
                <TextInput
                  value={coverageDraft.city}
                  maxLength={120}
                  onChange={(event) =>
                    setCoverageDraft({ ...coverageDraft, city: event.target.value })
                  }
                />
              </Field>
              <Field label="Código postal">
                <TextInput
                  value={coverageDraft.postalCode}
                  maxLength={10}
                  inputMode="numeric"
                  onChange={(event) =>
                    setCoverageDraft({ ...coverageDraft, postalCode: event.target.value })
                  }
                />
              </Field>
              <div className="flex items-end">
                <Button disabled={coverageLoading || !canSave} onClick={() => void checkCoverage()}>
                  {coverageLoading ? 'Probando…' : 'Probar'}
                </Button>
              </div>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Con calle y altura se prueba la cobertura automática por distancia. Sin ellas solo se
              verifican las zonas explícitas y la respuesta puede requerir cotización manual.
            </p>

            {coverageError && (
              <p role="alert" className="mt-3 text-sm text-red-600">
                {coverageError}
              </p>
            )}

            {coverage && (
              <div role="status" className="mt-3 rounded border border-slate-200 p-3 text-sm">
                <p className="font-medium">{COVERAGE_LABELS[coverage.coverage]}</p>
                {coverage.coverage === 'COVERED' && (
                  <ul className="mt-2 space-y-1 text-slate-700">
                    {coverage.methods.map((method) => {
                      const zoneName = zoneNameOf(method.zoneId);
                      return (
                        <li key={method.method}>
                          {method.label}: ${method.total}
                          {zoneName ? ` · Zona ${zoneName}` : ''}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {coverage.coverage === 'COVERED' && coverage.distanceMeters !== null && (
                  <p className="mt-2 text-slate-700">
                    Distancia por ruta: {coverage.distanceMeters.toLocaleString('es-AR')} m
                  </p>
                )}
                {coverage.coverage === 'MANUAL_QUOTE_REQUIRED' && coverage.manualQuote && (
                  <div className="mt-2 space-y-1 text-slate-700">
                    <p>
                      Motivo:{' '}
                      {MANUAL_REASON_LABELS[coverage.manualQuote.reason] ??
                        coverage.manualQuote.reason}
                    </p>
                    {coverage.manualQuote.distanceMeters !== null && (
                      <p>
                        Distancia por ruta:{' '}
                        {coverage.manualQuote.distanceMeters.toLocaleString('es-AR')} m
                      </p>
                    )}
                    <p>{coverage.manualQuote.message}</p>
                    {coverage.manualQuote.whatsappUrl && (
                      <a
                        className="inline-block underline"
                        href={coverage.manualQuote.whatsappUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Coordinar por WhatsApp
                      </a>
                    )}
                  </div>
                )}
                {coverage.coverage === 'RATES_UNAVAILABLE' && coverage.unavailableReason && (
                  <p className="mt-2 text-slate-700">
                    Motivo:{' '}
                    {MANUAL_REASON_LABELS[coverage.unavailableReason] ?? coverage.unavailableReason}
                  </p>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
