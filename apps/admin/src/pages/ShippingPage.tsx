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
  ShippingGeography,
  ShippingManualQuoteAdmin,
  ShippingManualQuoteDetailAudit,
  ShippingManualQuoteStatus,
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
  INVALID_GEOGRAPHY: 'La provincia, el partido o la localidad de Georef no son válidos.',
  NOT_COVERED: 'Ninguna zona activa cubre esa dirección.',
  RATES_UNAVAILABLE: 'La cobertura no está disponible en este momento.',
  MANUAL_QUOTE_REQUIRED: 'La dirección requiere una cotización manual.',
  PICKUP_DISABLED: 'El retiro en local está deshabilitado.',
  SHIPPING_DISABLED: 'El envío a domicilio está deshabilitado.',
};

const COVERAGE_DRAFT_INITIAL = {
  provinceCode: 'B',
  provinceId: '',
  municipalityId: '',
  localityId: '',
  street: '',
  number: '',
  city: '',
  postalCode: '',
};

const MANUAL_REASON_LABELS: Record<string, string> = {
  OUT_OF_RANGE: 'Fuera del radio de entrega',
  LOW_PRECISION: 'Ubicación imprecisa',
  AMBIGUOUS_ADDRESS: 'Dirección ambigua',
  ADDRESS_INCOMPLETE: 'Dirección incompleta',
  PROVIDER_UNAVAILABLE: 'Proveedor no disponible',
  CONFIG_MISSING: 'Configuración incompleta',
  ZONE_4_MANUAL_QUOTE: 'Zona 4: interior de la provincia de Buenos Aires',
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

const QUOTE_STATUS_LABELS: Record<ShippingManualQuoteStatus, string> = {
  REQUESTED: 'Solicitada',
  QUOTED: 'Cotizada',
  ACCEPTED: 'Aceptada por el cliente',
  CONSUMED: 'Usada en un pedido',
  EXPIRED: 'Vencida',
  INVALIDATED: 'Invalidada',
};

function localDateTimeValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function quoteDestinationLabel(quote: ShippingManualQuoteAdmin): string {
  if (quote.georef) {
    const parts = [
      quote.georef.localityName,
      quote.georef.municipalityName,
      quote.georef.provinceName,
    ].filter(Boolean);
    return `${parts.join(', ')} · ${quote.georef.zone}`;
  }
  const destination = quote.destination ?? {};
  const value = (key: string) =>
    typeof destination[key] === 'string' && destination[key] !== ''
      ? (destination[key] as string)
      : null;
  const text = [value('city'), value('province')].filter(Boolean).join(', ');
  return text || 'Dirección sin datos canónicos';
}

const NO_DATA = 'No disponible';

function customerText(value: string | null | undefined): string {
  return value && value.trim() !== '' ? value : NO_DATA;
}

function quoteDateText(value: string | null | undefined): string {
  if (!value) return NO_DATA;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? NO_DATA : date.toLocaleString('es-AR');
}

function ManualQuotesSection({
  tenantId,
  storeId,
  canManage,
}: {
  tenantId: string;
  storeId: string;
  canManage: boolean;
}) {
  const [items, setItems] = useState<ShippingManualQuoteAdmin[]>([]);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState<'' | ShippingManualQuoteStatus>('');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [detail, setDetail] = useState<ShippingManualQuoteAdmin | null>(null);
  const [audit, setAudit] = useState<ShippingManualQuoteDetailAudit[]>([]);
  const [amount, setAmount] = useState('');
  const [expiresAt, setExpiresAt] = useState(() =>
    localDateTimeValue(new Date(Date.now() + 24 * 60 * 60 * 1000)),
  );
  const [quoteUrl, setQuoteUrl] = useState<string | null>(null);
  const [checkoutTtlHours, setCheckoutTtlHours] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const seq = ++sequence.current;
    setLoading(true);
    setError(null);
    try {
      const result = await api.getShippingQuotes(tenantId, storeId, {
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(appliedSearch.trim() ? { search: appliedSearch.trim() } : {}),
      });
      if (seq !== sequence.current) {
        return;
      }
      setItems(result?.items ?? []);
      setTotal(result?.total ?? 0);
      setCheckoutTtlHours(
        typeof result?.checkoutTtlHours === 'number' ? result.checkoutTtlHours : null,
      );
    } catch (err) {
      if (seq === sequence.current) {
        setError(
          err instanceof ApiError ? err.message : 'No se pudieron cargar las cotizaciones manuales',
        );
      }
    } finally {
      if (seq === sequence.current) {
        setLoading(false);
      }
    }
  }, [tenantId, storeId, statusFilter, appliedSearch]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadDetail = useCallback(
    async (quoteId: string) => {
      setError(null);
      try {
        const result = await api.getShippingQuote(tenantId, storeId, quoteId);
        setDetail(result.quote);
        setAudit(result.audit ?? []);
        setCheckoutTtlHours(
          typeof result.checkoutTtlHours === 'number' ? result.checkoutTtlHours : null,
        );
        setAmount(result.quote.amount ?? '');
        setExpiresAt(
          result.quote.expiresAt
            ? localDateTimeValue(new Date(result.quote.expiresAt))
            : localDateTimeValue(new Date(Date.now() + 24 * 60 * 60 * 1000)),
        );
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'No se pudo cargar la cotización');
      }
    },
    [tenantId, storeId],
  );

  const openQuote = async (quote: ShippingManualQuoteAdmin) => {
    setQuoteUrl(null);
    setNotice(null);
    await loadDetail(quote.id);
  };

  const refreshDetailAudit = async (quoteId: string) => {
    try {
      const result = await api.getShippingQuote(tenantId, storeId, quoteId);
      setDetail(result.quote);
      setAudit(result.audit ?? []);
      setCheckoutTtlHours(
        typeof result.checkoutTtlHours === 'number' ? result.checkoutTtlHours : null,
      );
    } catch {
      // La mutación ya se guardó; la lista se recarga igualmente.
    }
  };

  const saveQuote = async () => {
    if (!detail || !canManage) {
      return;
    }
    const trimmedAmount = amount.trim();
    if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(trimmedAmount) || !/[1-9]/.test(trimmedAmount)) {
      setError('Ingresá un importe positivo en ARS con hasta dos decimales.');
      return;
    }
    const expiry = new Date(expiresAt);
    if (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
      setError('Elegí una vigencia futura para la cotización.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.quoteShippingManualQuote(tenantId, storeId, detail.id, {
        amount: trimmedAmount,
        expiresAt: expiry.toISOString(),
      });
      setQuoteUrl(result.quoteUrl ?? null);
      setNotice('Cotización guardada. El enlace se muestra una sola vez.');
      await refreshDetailAudit(detail.id);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar la cotización');
    } finally {
      setBusy(false);
    }
  };

  const rotateLink = async () => {
    if (!detail || !canManage) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.rotateShippingManualQuoteLink(tenantId, storeId, detail.id);
      setQuoteUrl(result.quoteUrl ?? null);
      setNotice('Enlace regenerado. El anterior queda inválido.');
      await refreshDetailAudit(detail.id);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo regenerar el enlace');
    } finally {
      setBusy(false);
    }
  };

  const invalidateQuote = async () => {
    if (!detail || !canManage) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.invalidateShippingManualQuote(tenantId, storeId, detail.id);
      setDetail(result.quote);
      setQuoteUrl(null);
      setNotice('Cotización invalidada. El enlace ya no puede usarse.');
      await refreshDetailAudit(detail.id);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo invalidar la cotización');
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async () => {
    if (!quoteUrl) {
      return;
    }
    try {
      await navigator.clipboard.writeText(quoteUrl);
      setNotice('Enlace copiado al portapapeles.');
    } catch {
      setNotice('No se pudo copiar automáticamente; copiá el enlace manualmente.');
    }
  };

  const editable =
    detail && (detail.status === 'REQUESTED' || detail.status === 'QUOTED') && canManage;
  const invalidatable =
    detail &&
    canManage &&
    (detail.status === 'REQUESTED' || detail.status === 'QUOTED' || detail.status === 'ACCEPTED');

  return (
    <div className="rounded border bg-white p-4">
      <h2 className="text-lg font-semibold">Cotizaciones manuales Zona 4</h2>
      <p className="mt-1 text-sm text-slate-600">
        Gestioná las solicitudes del interior de Buenos Aires: acordá un importe positivo en ARS,
        definí su vigencia y compartí el enlace de cotización con el comprador. El enlace es válido
        hasta que la cotización se consuma, venza o sea invalidada.
      </p>
      {checkoutTtlHours === 24 && (
        <p role="note" className="mt-2 text-xs text-amber-800">
          Aviso: la compra vence por defecto a las 24 h según la configuración vigente. El
          vencimiento de la cotización es el que se informa en cada solicitud y puede ser distinto.
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <Field label="Estado">
          <SelectInput
            aria-label="Estado de cotizaciones"
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(event.target.value as '' | ShippingManualQuoteStatus)
            }
          >
            <option value="">Todas</option>
            {Object.entries(QUOTE_STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectInput>
        </Field>
        <Field label="Buscar">
          <TextInput
            aria-label="Buscar cotizaciones"
            placeholder="ID de cotización, compra o pedido"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </Field>
        <Button
          variant="secondary"
          disabled={loading}
          onClick={() => setAppliedSearch(searchInput)}
        >
          Buscar
        </Button>
        <Button variant="secondary" disabled={loading} onClick={() => void load()}>
          Actualizar
        </Button>
      </div>

      {error && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-3 text-sm text-green-700">
          {notice}
        </p>
      )}

      <div className="mt-3">
        {loading ? (
          <Spinner label="Cargando cotizaciones manuales" />
        ) : items.length === 0 ? (
          <p className="text-sm text-slate-600">
            No hay cotizaciones manuales para los filtros seleccionados.
          </p>
        ) : (
          <>
            <p className="mb-2 text-xs text-slate-500">{total} cotización(es)</p>
            <ul className="space-y-2">
              {items.map((quote) => (
                <li
                  key={quote.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-3 text-sm"
                >
                  <div>
                    <p className="font-medium">
                      {QUOTE_STATUS_LABELS[quote.status] ?? quote.status}
                      {quote.amount ? ` · $${quote.amount} ARS` : ''}
                    </p>
                    <p className="text-xs text-slate-600">
                      Cliente: {customerText(quote.customer?.name)} ·{' '}
                      {customerText(quote.customer?.email)} · {customerText(quote.customer?.phone)}
                    </p>
                    <p className="text-xs text-slate-600">{quoteDestinationLabel(quote)}</p>
                    <p className="text-xs text-slate-500">
                      Solicitada {quoteDateText(quote.createdAt)} · Compra {quote.checkoutId}
                      {quote.orderId ? ` · Pedido ${quote.orderId}` : ''}
                    </p>
                    <p className="text-xs text-slate-500">
                      Vencimiento cotización: {quoteDateText(quote.expiresAt)} · Vencimiento compra:{' '}
                      {quoteDateText(quote.checkoutExpiresAt)}
                    </p>
                  </div>
                  <Button variant="secondary" disabled={busy} onClick={() => void openQuote(quote)}>
                    Ver detalle
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {detail && (
        <div className="mt-4 space-y-3 rounded border border-slate-300 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Detalle de cotización {detail.id}</h3>
            <Button variant="secondary" onClick={() => setDetail(null)}>
              Cerrar detalle
            </Button>
          </div>
          <p>
            Estado: <strong>{QUOTE_STATUS_LABELS[detail.status] ?? detail.status}</strong>
          </p>
          <div>
            <p className="font-medium">Cliente</p>
            <p>Nombre: {customerText(detail.customer?.name)}</p>
            <p>Correo: {customerText(detail.customer?.email)}</p>
            <p>Teléfono: {customerText(detail.customer?.phone)}</p>
          </div>
          <p>Localidad y destino: {quoteDestinationLabel(detail)}</p>
          <p>Fecha de solicitud: {quoteDateText(detail.createdAt)}</p>
          <p>Vencimiento de la cotización: {quoteDateText(detail.expiresAt)}</p>
          <p>Vencimiento de la compra: {quoteDateText(detail.checkoutExpiresAt)}</p>
          {detail.georef && (
            <p className="text-xs text-slate-600">
              Georef: {detail.georef.provinceName}
              {detail.georef.municipalityName ? ` / ${detail.georef.municipalityName}` : ''} /{' '}
              {detail.georef.localityName}
            </p>
          )}
          <p className="text-xs text-slate-600">
            Compra {detail.checkoutId}
            {detail.orderId ? ` · Pedido ${detail.orderId}` : ''}
          </p>
          {detail.amount && <p>Importe acordado: ${detail.amount} ARS</p>}
          {detail.expiresAt && (
            <p>Vigencia: {new Date(detail.expiresAt).toLocaleString('es-AR')}</p>
          )}

          {editable && (
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Importe acordado (ARS)">
                <TextInput
                  aria-label="Importe acordado (ARS)"
                  inputMode="decimal"
                  value={amount}
                  disabled={busy}
                  onChange={(event) => setAmount(event.target.value)}
                />
              </Field>
              <Field label="Vigencia hasta">
                <TextInput
                  aria-label="Vigencia hasta"
                  type="datetime-local"
                  value={expiresAt}
                  disabled={busy}
                  onChange={(event) => setExpiresAt(event.target.value)}
                />
              </Field>
              <div className="flex items-end gap-2">
                <Button disabled={busy || !canManage} onClick={() => void saveQuote()}>
                  {busy ? 'Guardando…' : 'Guardar cotización y generar enlace'}
                </Button>
              </div>
            </div>
          )}

          {quoteUrl && (
            <div
              role="status"
              className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3"
            >
              <p className="font-medium text-amber-900">
                Enlace de cotización: se muestra una sola vez, guardalo antes de salir. El enlace
                sigue vigente hasta que la cotización se consuma, venza o sea invalidada.
              </p>
              <div className="flex flex-wrap gap-2">
                <input
                  readOnly
                  aria-label="Enlace de cotización"
                  className="min-w-0 flex-1 rounded border border-amber-300 bg-white p-2 text-xs"
                  value={quoteUrl}
                />
                <Button variant="secondary" onClick={() => void copyLink()}>
                  Copiar enlace
                </Button>
                <Button variant="secondary" onClick={() => setQuoteUrl(null)}>
                  Ocultar enlace
                </Button>
              </div>
            </div>
          )}

          {canManage && detail.status === 'QUOTED' && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={busy} onClick={() => void rotateLink()}>
                Regenerar enlace
              </Button>
            </div>
          )}
          {invalidatable && (
            <div>
              <Button variant="secondary" disabled={busy} onClick={() => void invalidateQuote()}>
                Invalidar cotización
              </Button>
            </div>
          )}

          <div>
            <h4 className="font-medium">Auditoría</h4>
            {audit.length === 0 ? (
              <p className="text-xs text-slate-500">Sin eventos registrados.</p>
            ) : (
              <ul aria-label="Auditoría de la cotización" className="mt-1 space-y-1 text-xs">
                {audit.map((event) => (
                  <li key={event.id} className="text-slate-700">
                    {event.action} · {new Date(event.createdAt).toLocaleString('es-AR')}
                    {event.actorUserId ? ` · Usuario ${event.actorUserId}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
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
  const [coverageMode, setCoverageMode] = useState<'georef' | 'legacy'>('georef');
  const [coverageDraft, setCoverageDraft] = useState({ ...COVERAGE_DRAFT_INITIAL });
  const [geography, setGeography] = useState<ShippingGeography | null>(null);
  const [geographyLoading, setGeographyLoading] = useState(false);
  const [geographyError, setGeographyError] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<ShippingCoverage | null>(null);
  const [coverageLoading, setCoverageLoading] = useState(false);
  const [coverageError, setCoverageError] = useState<string | null>(null);
  const loadSequence = useRef(0);
  const saveSequence = useRef(0);
  const coverageSequence = useRef(0);
  const geographySequence = useRef(0);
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
    geographySequence.current += 1;
    setCoverageMode('georef');
    setCoverageDraft({ ...COVERAGE_DRAFT_INITIAL });
    setGeography(null);
    setGeographyLoading(false);
    setGeographyError(null);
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

  const loadGeography = useCallback(async () => {
    const tenantId = activeTenant?.id;
    if (!tenantId || !storeId) {
      return;
    }
    const sequence = ++geographySequence.current;
    setGeographyLoading(true);
    setGeographyError(null);
    try {
      const result = await api.getShippingGeography(tenantId, storeId);
      if (sequence !== geographySequence.current) {
        return;
      }
      setGeography(result.geography);
    } catch (err) {
      if (sequence === geographySequence.current) {
        setGeography(null);
        setGeographyError(
          err instanceof ApiError ? err.message : 'No se pudo cargar el catálogo Georef',
        );
      }
    } finally {
      if (sequence === geographySequence.current) {
        setGeographyLoading(false);
      }
    }
  }, [activeTenant, storeId]);

  useEffect(() => {
    if (!activeLoaded || !activeTenantId || !storeId) {
      return;
    }
    setGeography(null);
    setGeographyError(null);
    void loadGeography();
  }, [activeLoaded, activeTenantId, storeId, loadGeography]);

  const selectedCoverageProvince =
    geography?.provinces.find((province) => province.id === coverageDraft.provinceId) ?? null;
  const coverageRequiresMunicipality = (selectedCoverageProvince?.municipalities.length ?? 0) > 0;
  const selectedCoverageMunicipality =
    selectedCoverageProvince?.municipalities.find(
      (municipality) => municipality.id === coverageDraft.municipalityId,
    ) ?? null;
  const coverageLocalityOptions = coverageRequiresMunicipality
    ? (selectedCoverageMunicipality?.localities ?? [])
    : (selectedCoverageProvince?.localities ?? []);
  const selectedCoverageLocality =
    coverageLocalityOptions.find((locality) => locality.id === coverageDraft.localityId) ?? null;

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
    if ((street === '') !== (number === '')) {
      setCoverage(null);
      setCoverageError('Para probar la cobertura por distancia ingresá calle y altura juntas.');
      return;
    }
    let address: {
      province?: string;
      city?: string;
      postalCode?: string;
      street?: string;
      number?: string;
      provinceId?: string;
      municipalityId?: string;
      localityId?: string;
    } | null = null;
    if (coverageMode === 'georef') {
      if (
        !selectedCoverageProvince ||
        !selectedCoverageLocality ||
        (coverageRequiresMunicipality && !selectedCoverageMunicipality)
      ) {
        setCoverage(null);
        setCoverageError(
          'Elegí provincia, partido o municipio y localidad del catálogo oficial Georef.',
        );
        return;
      }
      address = {
        provinceId: selectedCoverageProvince.id,
        ...(coverageRequiresMunicipality && selectedCoverageMunicipality
          ? { municipalityId: selectedCoverageMunicipality.id }
          : {}),
        localityId: selectedCoverageLocality.id,
        ...(street !== '' ? { street, number } : {}),
      };
    } else {
      if (city === '' || postalCode.length < 3) {
        setCoverage(null);
        setCoverageError('Ingresá una ciudad y un código postal de al menos 3 caracteres.');
        return;
      }
      address = {
        province: coverageDraft.provinceCode,
        city,
        postalCode,
        ...(street !== '' ? { street, number } : {}),
      };
    }
    const targetStoreId = storeId;
    const sequence = ++coverageSequence.current;
    setCoverageLoading(true);
    setCoverageError(null);
    setCoverage(null);
    try {
      const result = await api.getShippingCoverage(tenantId, targetStoreId, address);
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
              geographySequence.current += 1;
              setCoverageMode('georef');
              setCoverageDraft({ ...COVERAGE_DRAFT_INITIAL });
              setGeography(null);
              setGeographyLoading(false);
              setGeographyError(null);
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
              reglas del checkout y no guarda datos. Las localidades se eligen del catálogo oficial
              Georef por IDs (CABA no tiene municipio).
            </p>
            <div className="mt-3 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              <Field label="Modo de prueba">
                <SelectInput
                  aria-label="Modo de prueba de cobertura"
                  value={coverageMode}
                  onChange={(event) => {
                    setCoverageMode(event.target.value as 'georef' | 'legacy');
                    setCoverage(null);
                    setCoverageError(null);
                  }}
                >
                  <option value="georef">Catálogo oficial Georef</option>
                  <option value="legacy">Texto legacy</option>
                </SelectInput>
              </Field>
              {coverageMode === 'georef' ? (
                <>
                  {geographyLoading && !geography && (
                    <p role="status" className="text-sm text-slate-500 md:col-span-2 lg:col-span-3">
                      Cargando catálogo Georef…
                    </p>
                  )}
                  {geographyError && !geography && (
                    <div
                      role="alert"
                      className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 md:col-span-2 lg:col-span-3"
                    >
                      <p>{geographyError}</p>
                      <Button
                        variant="secondary"
                        disabled={geographyLoading}
                        onClick={() => void loadGeography()}
                      >
                        Reintentar catálogo
                      </Button>
                    </div>
                  )}
                  {geography && (
                    <>
                      <Field label="Provincia (Georef)">
                        <SelectInput
                          aria-label="Provincia Georef"
                          value={coverageDraft.provinceId}
                          onChange={(event) => {
                            const provinceId = event.target.value;
                            setCoverageDraft((previous) => ({
                              ...previous,
                              provinceId,
                              municipalityId: '',
                              localityId: '',
                            }));
                            setCoverage(null);
                          }}
                        >
                          <option value="">Elegí una provincia</option>
                          {geography.provinces.map((province) => (
                            <option key={province.id} value={province.id}>
                              {province.name}
                            </option>
                          ))}
                        </SelectInput>
                      </Field>
                      {selectedCoverageProvince && coverageRequiresMunicipality && (
                        <Field label="Partido o municipio">
                          <SelectInput
                            aria-label="Partido o municipio"
                            value={coverageDraft.municipalityId}
                            onChange={(event) => {
                              const municipalityId = event.target.value;
                              setCoverageDraft((previous) => ({
                                ...previous,
                                municipalityId,
                                localityId: '',
                              }));
                              setCoverage(null);
                            }}
                          >
                            <option value="">Elegí un partido o municipio</option>
                            {selectedCoverageProvince.municipalities.map((municipality) => (
                              <option key={municipality.id} value={municipality.id}>
                                {municipality.name}
                              </option>
                            ))}
                          </SelectInput>
                        </Field>
                      )}
                      {selectedCoverageProvince && !coverageRequiresMunicipality && (
                        <p className="self-end text-xs text-slate-500">
                          CABA no tiene municipios ni partidos en Georef: elegí directamente la
                          localidad.
                        </p>
                      )}
                      <Field label="Localidad">
                        <SelectInput
                          aria-label="Localidad"
                          value={coverageDraft.localityId}
                          disabled={
                            !selectedCoverageProvince ||
                            (coverageRequiresMunicipality && !selectedCoverageMunicipality)
                          }
                          onChange={(event) => {
                            const localityId = event.target.value;
                            setCoverageDraft((previous) => ({
                              ...previous,
                              localityId,
                            }));
                            setCoverage(null);
                          }}
                        >
                          <option value="">
                            {!selectedCoverageProvince
                              ? 'Elegí primero la provincia'
                              : coverageRequiresMunicipality && !selectedCoverageMunicipality
                                ? 'Elegí primero el partido o municipio'
                                : 'Elegí una localidad'}
                          </option>
                          {coverageLocalityOptions.map((locality) => (
                            <option key={locality.id} value={locality.id}>
                              {locality.name}
                            </option>
                          ))}
                        </SelectInput>
                      </Field>
                    </>
                  )}
                </>
              ) : (
                <>
                  <Field label="Provincia">
                    <SelectInput
                      aria-label="Provincia legacy"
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
                </>
              )}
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
              <div className="flex items-end">
                <Button disabled={coverageLoading || !canSave} onClick={() => void checkCoverage()}>
                  {coverageLoading ? 'Probando…' : 'Probar'}
                </Button>
              </div>
            </div>
            {coverageMode === 'georef' && (
              <p className="mt-2 text-xs text-slate-500">
                Z1 Lanús, Avellaneda, Lomas y Quilmes: ARS 10.000. Z2 resto de los 31 partidos del
                GBA: ARS 15.000. Z3 CABA: ARS 10.000. Z4 interior de Buenos Aires: cotización
                manual.
              </p>
            )}
            {coverageMode === 'legacy' && (
              <p className="mt-2 text-xs text-slate-500">
                Modo legacy para direcciones anteriores sin IDs Georef: la ciudad y el código postal
                siguen validándose por texto.
              </p>
            )}

            {coverageError && (
              <p role="alert" className="mt-3 text-sm text-red-600">
                {coverageError}
              </p>
            )}

            {coverage && (
              <div role="status" className="mt-3 rounded border border-slate-200 p-3 text-sm">
                <p className="font-medium">{COVERAGE_LABELS[coverage.coverage]}</p>
                {coverage.georef && (
                  <p className="mt-2 text-slate-700">
                    Georef: {coverage.georef.provinceName}
                    {coverage.georef.municipalityName
                      ? ` / ${coverage.georef.municipalityName}`
                      : ''}{' '}
                    / {coverage.georef.localityName} · {coverage.georef.zone}
                  </p>
                )}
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
                    {!coverage.manualQuote.whatsappUrl && coverage.manualQuote.contactEmail && (
                      <a
                        className="inline-block underline"
                        href={`mailto:${coverage.manualQuote.contactEmail}?subject=${encodeURIComponent(
                          'Cotización de envío',
                        )}`}
                      >
                        Contacto alternativo: {coverage.manualQuote.contactEmail}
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

          <ManualQuotesSection
            key={`${activeTenant.id}:${storeId}:quotes`}
            tenantId={activeTenant.id}
            storeId={storeId}
            canManage={canManage}
          />
        </>
      )}
    </section>
  );
}
