import type { StorePaymentSettingsInput } from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import type { RequestContext } from '../../lib/validation.js';
import type { IdentityRepository } from '../identity/repository.js';
import type { PaymentConfigRow, PaymentRepository } from './repository.js';

export function serializePaymentSettings(config: PaymentConfigRow | null) {
  return {
    cashEnabled: config?.cashEnabled ?? true,
    transferEnabled: config?.transferEnabled ?? true,
    transferAlias: config?.transferAlias ?? null,
    transferHolder: config?.transferHolder ?? null,
    transferInstructions: config?.transferInstructions ?? null,
  };
}

async function requireStore(repo: PaymentRepository, tenantId: string, storeId: string) {
  const store = await repo.findStore(tenantId, storeId);
  if (!store) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  return store;
}

export async function getPaymentAdmin(repo: PaymentRepository, tenantId: string, storeId: string) {
  await requireStore(repo, tenantId, storeId);
  const config = await repo.findConfig(storeId);
  return { settings: serializePaymentSettings(config) };
}

export async function updatePaymentSettings(
  repo: PaymentRepository,
  identity: IdentityRepository,
  tenantId: string,
  storeId: string,
  actorUserId: string,
  input: StorePaymentSettingsInput,
  ctx: RequestContext,
) {
  if (!input.cashEnabled && !input.transferEnabled) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Habilitá al menos un método de pago');
  }
  return repo.runTransaction(async (tx) => {
    const store = await repo.findStoreForUpdate(tx, tenantId, storeId);
    if (!store) {
      throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    }
    const settings = await repo.upsertConfigInTx(tx, storeId, {
      cashEnabled: input.cashEnabled,
      transferEnabled: input.transferEnabled,
      transferAlias: input.transferAlias,
      transferHolder: input.transferHolder,
      transferInstructions: input.transferInstructions,
    });
    // Auditoría crítica D55 dentro de la misma transacción: si falla, no queda
    // configuración de pagos modificada sin su evento.
    await identity.insertAuditTx(tx, {
      action: 'payment.settings_updated',
      actorUserId,
      tenantId,
      entity: 'StorePaymentConfig',
      entityId: storeId,
      metadata: {
        cashEnabled: settings.cashEnabled,
        transferEnabled: settings.transferEnabled,
      },
      ipAddress: ctx.ip,
    });
    return serializePaymentSettings(settings);
  });
}
