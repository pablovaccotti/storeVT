import { useEffect, useState } from 'react';
import { Badge, Button, ErrorBox, Field, TextInput } from './ui.js';
import { ApiError } from '../lib/api.js';
import * as api from '../lib/resources.js';
import type { CarrierProvider, ShippingCarrierStatus } from '../lib/resources.js';

interface CarriersSectionProps {
  tenantId: string;
  storeId: string;
  carriers: ShippingCarrierStatus[];
  encryptionConfigured: boolean;
  canManage: boolean;
  onChanged: () => Promise<unknown>;
}

const CREDENTIAL_FIELDS: Record<
  CarrierProvider,
  Array<{ key: string; label: string; secret?: boolean }>
> = {
  andreani: [
    { key: 'username', label: 'Usuario' },
    { key: 'password', label: 'Contraseña', secret: true },
    { key: 'contractNumber', label: 'Número de contrato' },
  ],
  correo_argentino: [
    { key: 'username', label: 'Usuario' },
    { key: 'password', label: 'Contraseña', secret: true },
    { key: 'customerId', label: 'Identificador de cliente' },
  ],
};

function CarrierCard({
  tenantId,
  storeId,
  carrier,
  encryptionConfigured,
  canManage,
  onChanged,
}: {
  tenantId: string;
  storeId: string;
  carrier: ShippingCarrierStatus;
  encryptionConfigured: boolean;
  canManage: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const [enabled, setEnabled] = useState(carrier.enabled);
  useEffect(() => {
    setEnabled(carrier.enabled);
  }, [carrier.enabled]);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fields = CREDENTIAL_FIELDS[carrier.provider];

  const save = async () => {
    if (!canManage || saving) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const cleaned: Record<string, string> = {};
      for (const [key, value] of Object.entries(credentials)) {
        if (value.trim() !== '') {
          cleaned[key] = value.trim();
        }
      }
      await api.updateShippingCarrier(tenantId, storeId, carrier.provider, {
        enabled,
        ...(Object.keys(cleaned).length > 0 ? { credentials: cleaned } : {}),
      });
      setCredentials({});
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar el transportista');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{carrier.displayName}</h3>
        {carrier.configured ? (
          <Badge tone="green">Configurado (pendiente de validación externa)</Badge>
        ) : (
          <Badge>NO CONFIGURADO</Badge>
        )}
      </div>
      <p className="mt-1 text-sm text-slate-600">{carrier.message}</p>
      <p className="mt-1 text-xs text-slate-500">
        Estado de integración: {carrier.integrationStatus}. No se cotizan tarifas ni se consulta
        seguimiento automático hasta contar con documentación oficial y validación externa.
      </p>
      {!encryptionConfigured && (
        <p className="mt-2 text-xs text-amber-700">
          Para guardar credenciales cifradas, configurá CARRIER_CREDENTIALS_KEY en el servidor.
        </p>
      )}
      {error && (
        <div className="mt-2">
          <ErrorBox message={error} />
        </div>
      )}
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={enabled}
          disabled={!canManage || saving}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        Transportista habilitado
      </label>
      <div className="mt-2 grid gap-3 md:grid-cols-3">
        {fields.map((field) => (
          <Field key={field.key} label={field.label}>
            <TextInput
              type={field.secret ? 'password' : 'text'}
              autoComplete="off"
              value={credentials[field.key] ?? ''}
              placeholder={carrier.credentialsSaved ? 'Guardado (no se muestra)' : 'Sin configurar'}
              disabled={!canManage || saving || !encryptionConfigured}
              onChange={(event) =>
                setCredentials({ ...credentials, [field.key]: event.target.value })
              }
            />
          </Field>
        ))}
      </div>
      <div className="mt-3">
        <Button disabled={!canManage || saving} onClick={() => void save()}>
          {saving ? 'Guardando…' : 'Guardar transportista'}
        </Button>
      </div>
    </div>
  );
}

export function CarriersSection({
  tenantId,
  storeId,
  carriers,
  encryptionConfigured,
  canManage,
  onChanged,
}: CarriersSectionProps) {
  return (
    <div className="rounded border bg-white p-4">
      <h2 className="text-lg font-semibold">Transportistas</h2>
      <p className="mt-1 text-sm text-slate-600">
        Configuración de adaptadores de transportistas. Las credenciales son de solo escritura: se
        guardan cifradas y nunca se devuelven al panel ni se registran en logs.
      </p>
      <div className="mt-3 space-y-3">
        {carriers.map((carrier) => (
          <CarrierCard
            key={`${storeId}:${carrier.provider}`}
            tenantId={tenantId}
            storeId={storeId}
            carrier={carrier}
            encryptionConfigured={encryptionConfigured}
            canManage={canManage}
            onChanged={onChanged}
          />
        ))}
      </div>
    </div>
  );
}
