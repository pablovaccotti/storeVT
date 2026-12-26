import { useState } from 'react';
import { Badge, Button, ErrorBox, Field, SelectInput, TextInput } from './ui.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type {
  CarrierProvider,
  ShippingRateRule,
  ShippingRateRuleBody,
  ShippingRateStrategy,
  ShippingZone,
} from '../lib/resources.js';

interface RateRulesSectionProps {
  tenantId: string;
  storeId: string;
  zones: ShippingZone[];
  rules: ShippingRateRule[];
  canManage: boolean;
  onChanged: () => Promise<unknown>;
}

interface RuleDraft {
  zoneId: string;
  method: 'local_delivery' | 'standard_shipping';
  name: string;
  strategy: ShippingRateStrategy;
  carrierCode: '' | CarrierProvider;
  basePrice: string;
  pricePerKg: string;
  minPrice: string;
  minWeightGrams: string;
  maxWeightGrams: string;
  surcharge: string;
  estimatedDaysMin: string;
  estimatedDaysMax: string;
  priority: string;
  isActive: boolean;
}

const STRATEGY_LABELS: Record<ShippingRateStrategy, string> = {
  FLAT: 'Tarifa fija',
  PER_WEIGHT: 'Por peso',
  WEIGHT_RANGE: 'Rango de peso',
  VOLUMETRIC: 'Peso volumétrico',
};

const METHOD_LABELS: Record<RuleDraft['method'], string> = {
  local_delivery: 'Envío local / rápido',
  standard_shipping: 'Envío estándar',
};

function draftFromRule(rule: ShippingRateRule): RuleDraft {
  return {
    zoneId: rule.zoneId,
    method: rule.method,
    name: rule.name,
    strategy: rule.strategy,
    carrierCode: rule.carrierCode ?? '',
    basePrice: rule.basePrice ?? '',
    pricePerKg: rule.pricePerKg ?? '',
    minPrice: rule.minPrice ?? '',
    minWeightGrams: rule.minWeightGrams === null ? '' : String(rule.minWeightGrams),
    maxWeightGrams: rule.maxWeightGrams === null ? '' : String(rule.maxWeightGrams),
    surcharge: rule.surcharge ?? '',
    estimatedDaysMin: rule.estimatedDaysMin === null ? '' : String(rule.estimatedDaysMin),
    estimatedDaysMax: rule.estimatedDaysMax === null ? '' : String(rule.estimatedDaysMax),
    priority: String(rule.priority),
    isActive: rule.isActive,
  };
}

function emptyDraft(zoneId: string): RuleDraft {
  return {
    zoneId,
    method: 'standard_shipping',
    name: '',
    strategy: 'FLAT',
    carrierCode: '',
    basePrice: '',
    pricePerKg: '',
    minPrice: '',
    minWeightGrams: '',
    maxWeightGrams: '',
    surcharge: '',
    estimatedDaysMin: '',
    estimatedDaysMax: '',
    priority: '0',
    isActive: true,
  };
}

function parseMoneyField(
  raw: string,
  label: string,
  options: { required?: boolean; positive?: boolean } = {},
): { value: string | null; error?: string } {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return options.required
      ? { value: null, error: `Completá el campo ${label.toLowerCase()}.` }
      : { value: null };
  }
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(trimmed)) {
    return {
      value: null,
      error: `El campo ${label.toLowerCase()} debe ser un importe válido, sin negativos y con hasta 2 decimales.`,
    };
  }
  if (options.positive && Number(trimmed) <= 0) {
    return { value: null, error: `El campo ${label.toLowerCase()} debe ser mayor a 0.` };
  }
  return { value: trimmed };
}

function parseIntegerField(
  raw: string,
  label: string,
  options: { required?: boolean; min: number; max: number },
): { value: number | null; error?: string } {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return options.required
      ? { value: null, error: `Completá el campo ${label.toLowerCase()}.` }
      : { value: null };
  }
  if (!/^-?\d+$/.test(trimmed)) {
    return {
      value: null,
      error: `El campo ${label.toLowerCase()} debe ser un número entero, sin decimales.`,
    };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < options.min || parsed > options.max) {
    return {
      value: null,
      error: `El campo ${label.toLowerCase()} debe estar entre ${options.min} y ${options.max}.`,
    };
  }
  return { value: parsed };
}

function validateRuleDraft(draft: RuleDraft): {
  body?: ShippingRateRuleBody;
  error?: string;
} {
  if (draft.zoneId === '') {
    return { error: 'Elegí una zona para la tarifa.' };
  }
  const name = draft.name.trim();
  if (name === '') {
    return { error: 'El nombre de la tarifa es obligatorio.' };
  }
  if (name.length > 120) {
    return { error: 'El nombre de la tarifa no puede superar los 120 caracteres.' };
  }

  const priority = parseIntegerField(draft.priority, 'Prioridad', {
    required: true,
    min: -1000,
    max: 1000,
  });
  if (priority.error) {
    return { error: priority.error };
  }

  const isOwnRate = draft.carrierCode === '';
  const baseRequired = isOwnRate && draft.strategy !== 'PER_WEIGHT';
  const perKgRequired =
    isOwnRate && (draft.strategy === 'PER_WEIGHT' || draft.strategy === 'VOLUMETRIC');

  // En tarifas de transportista los campos propios están deshabilitados y no
  // se usan: no se validan ni se envían, aunque conserven texto del borrador.
  let basePrice: { value: string | null; error?: string } = { value: null };
  let pricePerKg: { value: string | null; error?: string } = { value: null };
  let minPrice: { value: string | null; error?: string } = { value: null };
  let surcharge: { value: string | null; error?: string } = { value: null };
  let minWeightGrams: { value: number | null; error?: string } = { value: null };
  let maxWeightGrams: { value: number | null; error?: string } = { value: null };

  if (isOwnRate) {
    basePrice = parseMoneyField(draft.basePrice, 'Importe base', {
      required: baseRequired,
      positive: true,
    });
    if (basePrice.error) {
      return { error: basePrice.error };
    }

    pricePerKg = parseMoneyField(draft.pricePerKg, 'Precio por kg', {
      required: perKgRequired,
      positive: true,
    });
    if (pricePerKg.error) {
      return { error: pricePerKg.error };
    }

    minPrice = parseMoneyField(draft.minPrice, 'Importe mínimo');
    if (minPrice.error) {
      return { error: minPrice.error };
    }

    surcharge = parseMoneyField(draft.surcharge, 'Recargo');
    if (surcharge.error) {
      return { error: surcharge.error };
    }

    minWeightGrams = parseIntegerField(draft.minWeightGrams, 'Peso mínimo', {
      min: 0,
      max: 100_000_000,
    });
    if (minWeightGrams.error) {
      return { error: minWeightGrams.error };
    }

    maxWeightGrams = parseIntegerField(draft.maxWeightGrams, 'Peso máximo', {
      min: 0,
      max: 100_000_000,
    });
    if (maxWeightGrams.error) {
      return { error: maxWeightGrams.error };
    }

    if (draft.strategy === 'WEIGHT_RANGE') {
      if (minWeightGrams.value === null) {
        return { error: 'El tramo de peso necesita un peso mínimo.' };
      }
      if (maxWeightGrams.value === null) {
        return { error: 'El tramo de peso necesita un peso máximo.' };
      }
    }

    if (
      minWeightGrams.value !== null &&
      maxWeightGrams.value !== null &&
      maxWeightGrams.value < minWeightGrams.value
    ) {
      return { error: 'El peso máximo no puede ser menor al mínimo.' };
    }
  }

  const estimatedDaysMin = parseIntegerField(draft.estimatedDaysMin, 'Días mínimos', {
    min: 0,
    max: 365,
  });
  if (estimatedDaysMin.error) {
    return { error: estimatedDaysMin.error };
  }

  const estimatedDaysMax = parseIntegerField(draft.estimatedDaysMax, 'Días máximos', {
    min: 0,
    max: 365,
  });
  if (estimatedDaysMax.error) {
    return { error: estimatedDaysMax.error };
  }

  if (
    estimatedDaysMin.value !== null &&
    estimatedDaysMax.value !== null &&
    estimatedDaysMax.value < estimatedDaysMin.value
  ) {
    return { error: 'Los días máximos no pueden ser menores a los mínimos.' };
  }

  return {
    body: {
      zoneId: draft.zoneId,
      method: draft.method,
      name,
      strategy: draft.strategy,
      carrierCode: draft.carrierCode === '' ? null : draft.carrierCode,
      basePrice: basePrice.value,
      pricePerKg: pricePerKg.value,
      minPrice: minPrice.value,
      minWeightGrams: minWeightGrams.value,
      maxWeightGrams: maxWeightGrams.value,
      surcharge: surcharge.value,
      estimatedDaysMin: estimatedDaysMin.value,
      estimatedDaysMax: estimatedDaysMax.value,
      priority: priority.value as number,
      isActive: draft.isActive,
    },
  };
}

export function RateRulesSection({
  tenantId,
  storeId,
  zones,
  rules,
  canManage,
  onChanged,
}: RateRulesSectionProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<RuleDraft>(() => emptyDraft(zones[0]?.id ?? ''));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const zoneName = (zoneId: string) => zones.find((zone) => zone.id === zoneId)?.name ?? zoneId;

  const reset = () => {
    setEditingId(null);
    setDraft(emptyDraft(zones[0]?.id ?? ''));
  };

  const save = async () => {
    if (!canManage || saving) {
      return;
    }
    const validation = validateRuleDraft(draft);
    if (validation.error || !validation.body) {
      setError(validation.error ?? 'Revisá los datos de la tarifa.');
      setNotice(null);
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (editingId) {
        await api.updateShippingRateRule(tenantId, storeId, editingId, validation.body);
      } else {
        await api.createShippingRateRule(tenantId, storeId, validation.body);
      }
      await onChanged();
      setNotice(editingId ? 'Tarifa actualizada.' : 'Tarifa creada.');
      reset();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar la tarifa');
    } finally {
      setSaving(false);
    }
  };

  const deactivate = async (ruleId: string) => {
    if (!canManage || saving) {
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.deactivateShippingRateRule(tenantId, storeId, ruleId);
      await onChanged();
      setNotice('Tarifa desactivada.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo desactivar la tarifa');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded border bg-white p-4">
      <h2 className="text-lg font-semibold">Tarifas por zona</h2>
      <p className="mt-1 text-sm text-slate-600">
        Reglas extensibles por zona y método: tarifa fija, por peso, por rango de peso o
        volumétrica, con mínimo y recargos. El envío gratis está deshabilitado por política
        comercial: ninguna regla puede llevar una entrega a importe cero. Sin reglas activas se usan
        las tarifas fijas de la zona.
      </p>
      {zones.length === 0 && (
        <p className="mt-2 text-sm text-amber-700">
          Primero creá una zona de entrega para poder agregar tarifas.
        </p>
      )}
      {error && (
        <div className="mt-3">
          <ErrorBox message={error} />
        </div>
      )}
      {notice && (
        <p
          role="status"
          className="mt-3 rounded border border-green-300 bg-green-50 p-2 text-sm text-green-800"
        >
          {notice}
        </p>
      )}

      {rules.length === 0 ? (
        <p className="mt-3 text-sm text-slate-600">Todavía no hay tarifas por reglas.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {rules.map((rule) => (
            <li
              key={rule.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded border p-3"
            >
              <div className="text-sm">
                <p className="font-medium">
                  {rule.name}{' '}
                  {rule.isActive ? <Badge tone="green">Activa</Badge> : <Badge>Inactiva</Badge>}
                </p>
                <p className="text-slate-600">
                  {zoneName(rule.zoneId)} · {METHOD_LABELS[rule.method]} ·{' '}
                  {STRATEGY_LABELS[rule.strategy]}
                  {rule.carrierCode ? ` · Transportista ${rule.carrierCode}` : ''}
                </p>
                <p className="text-slate-600">
                  {rule.carrierCode
                    ? 'Importe definido por el transportista (integración pendiente).'
                    : `Base: ${rule.basePrice ?? '—'} · Por kg: ${rule.pricePerKg ?? '—'} · Mínimo: ${
                        rule.minPrice ?? '—'
                      } · Recargo: ${rule.surcharge ?? '—'}`}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  disabled={!canManage || saving}
                  onClick={() => {
                    setEditingId(rule.id);
                    setDraft(draftFromRule(rule));
                    setNotice(null);
                    setError(null);
                  }}
                >
                  Editar
                </Button>
                {rule.isActive && (
                  <Button
                    variant="secondary"
                    disabled={!canManage || saving}
                    onClick={() => void deactivate(rule.id)}
                  >
                    Desactivar
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-5 border-t pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{editingId ? 'Editar tarifa' : 'Nueva tarifa'}</h3>
          {editingId && (
            <Button variant="secondary" disabled={saving} onClick={reset}>
              Cancelar edición
            </Button>
          )}
        </div>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <Field label="Zona">
            <SelectInput
              value={draft.zoneId}
              disabled={!canManage || saving}
              onChange={(event) => setDraft({ ...draft, zoneId: event.target.value })}
            >
              <option value="">Elegí una zona</option>
              {zones.map((zone) => (
                <option key={zone.id} value={zone.id}>
                  {zone.name}
                </option>
              ))}
            </SelectInput>
          </Field>
          <Field label="Nombre de la tarifa">
            <TextInput
              value={draft.name}
              maxLength={120}
              disabled={!canManage || saving}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </Field>
          <Field label="Método">
            <SelectInput
              value={draft.method}
              disabled={!canManage || saving}
              onChange={(event) =>
                setDraft({ ...draft, method: event.target.value as RuleDraft['method'] })
              }
            >
              <option value="local_delivery">Envío local / rápido</option>
              <option value="standard_shipping">Envío estándar</option>
            </SelectInput>
          </Field>
          <Field label="Estrategia">
            <SelectInput
              value={draft.strategy}
              disabled={!canManage || saving}
              onChange={(event) =>
                setDraft({ ...draft, strategy: event.target.value as ShippingRateStrategy })
              }
            >
              <option value="FLAT">Tarifa fija</option>
              <option value="PER_WEIGHT">Por peso</option>
              <option value="WEIGHT_RANGE">Rango de peso</option>
              <option value="VOLUMETRIC">Peso volumétrico</option>
            </SelectInput>
          </Field>
          <Field label="Transportista (opcional, tarifa externa)">
            <SelectInput
              value={draft.carrierCode}
              disabled={!canManage || saving}
              onChange={(event) =>
                setDraft({ ...draft, carrierCode: event.target.value as RuleDraft['carrierCode'] })
              }
            >
              <option value="">Sin transportista (tarifa propia)</option>
              <option value="andreani">Andreani</option>
              <option value="correo_argentino">Correo Argentino</option>
            </SelectInput>
          </Field>
          <Field label="Prioridad">
            <TextInput
              value={draft.priority}
              inputMode="numeric"
              disabled={!canManage || saving}
              onChange={(event) => setDraft({ ...draft, priority: event.target.value })}
            />
          </Field>
          <Field label="Importe base (ARS)">
            <TextInput
              value={draft.basePrice}
              inputMode="decimal"
              disabled={!canManage || saving || draft.carrierCode !== ''}
              onChange={(event) => setDraft({ ...draft, basePrice: event.target.value })}
            />
          </Field>
          <Field label="Precio por kg (ARS)">
            <TextInput
              value={draft.pricePerKg}
              inputMode="decimal"
              disabled={!canManage || saving || draft.carrierCode !== ''}
              onChange={(event) => setDraft({ ...draft, pricePerKg: event.target.value })}
            />
          </Field>
          <Field label="Importe mínimo (ARS, opcional)">
            <TextInput
              value={draft.minPrice}
              inputMode="decimal"
              disabled={!canManage || saving || draft.carrierCode !== ''}
              onChange={(event) => setDraft({ ...draft, minPrice: event.target.value })}
            />
          </Field>
          <Field label="Recargo (ARS, opcional)">
            <TextInput
              value={draft.surcharge}
              inputMode="decimal"
              disabled={!canManage || saving || draft.carrierCode !== ''}
              onChange={(event) => setDraft({ ...draft, surcharge: event.target.value })}
            />
          </Field>
          <Field label="Peso mínimo (gramos, opcional)">
            <TextInput
              value={draft.minWeightGrams}
              inputMode="numeric"
              disabled={!canManage || saving || draft.carrierCode !== ''}
              onChange={(event) => setDraft({ ...draft, minWeightGrams: event.target.value })}
            />
          </Field>
          <Field label="Peso máximo (gramos, opcional)">
            <TextInput
              value={draft.maxWeightGrams}
              inputMode="numeric"
              disabled={!canManage || saving || draft.carrierCode !== ''}
              onChange={(event) => setDraft({ ...draft, maxWeightGrams: event.target.value })}
            />
          </Field>
          <Field label="Días estimados mínimos (opcional)">
            <TextInput
              value={draft.estimatedDaysMin}
              inputMode="numeric"
              disabled={!canManage || saving}
              onChange={(event) => setDraft({ ...draft, estimatedDaysMin: event.target.value })}
            />
          </Field>
          <Field label="Días estimados máximos (opcional)">
            <TextInput
              value={draft.estimatedDaysMax}
              inputMode="numeric"
              disabled={!canManage || saving}
              onChange={(event) => setDraft({ ...draft, estimatedDaysMax: event.target.value })}
            />
          </Field>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={draft.isActive}
            disabled={!canManage || saving}
            onChange={(event) => setDraft({ ...draft, isActive: event.target.checked })}
          />
          Tarifa activa
        </label>
        <div className="mt-3">
          <Button disabled={!canManage || saving || zones.length === 0} onClick={() => void save()}>
            {saving ? 'Guardando…' : editingId ? 'Guardar tarifa' : 'Crear tarifa'}
          </Button>
        </div>
      </div>
    </div>
  );
}
