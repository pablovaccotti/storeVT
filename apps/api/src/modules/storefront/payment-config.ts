import type { Prisma } from '@prisma/client';
import { AppError } from '../../lib/errors.js';

export interface StorePaymentConfigView {
  cashEnabled: boolean;
  transferEnabled: boolean;
  transferAlias: string | null;
  transferHolder: string | null;
  transferInstructions: string | null;
}

type PaymentConfigRow = {
  cashEnabled: boolean;
  transferEnabled: boolean;
  transferAlias: string | null;
  transferHolder: string | null;
  transferInstructions: string | null;
};

export function defaultStorePaymentConfig(): StorePaymentConfigView {
  return {
    cashEnabled: true,
    transferEnabled: true,
    transferAlias: null,
    transferHolder: null,
    transferInstructions: null,
  };
}

export function toStorePaymentConfigView(row: PaymentConfigRow | null): StorePaymentConfigView {
  if (!row) {
    return defaultStorePaymentConfig();
  }
  return {
    cashEnabled: row.cashEnabled,
    transferEnabled: row.transferEnabled,
    transferAlias: row.transferAlias,
    transferHolder: row.transferHolder,
    transferInstructions: row.transferInstructions,
  };
}

export function isPaymentMethodEnabled(
  config: StorePaymentConfigView,
  method: string | null | undefined,
): boolean {
  if (method === 'cash') {
    return config.cashEnabled;
  }
  if (method === 'transfer') {
    return config.transferEnabled;
  }
  return false;
}

// Serializa la validación de un método de pago contra una actualización
// concurrente de la configuración de la tienda: `PUT .../payment` toma la fila
// de `stores` con FOR UPDATE dentro de su transacción y este lock compartido
// espera a que termine o impide que empiece hasta que el checkout/pedido cierre.
export async function lockStorePaymentConfigShared(
  tx: Prisma.TransactionClient,
  tenantId: string,
  storeId: string,
): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "stores"
    WHERE "id" = ${storeId} AND "tenantId" = ${tenantId}
    FOR SHARE
  `;
  if (rows.length === 0) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
}

// Ausencia de fila = comportamiento previo: ambos métodos manuales habilitados
// sin datos bancarios. El comprador nunca puede forzar un método deshabilitado.
export async function loadStorePaymentConfig(
  db: Pick<Prisma.TransactionClient, 'storePaymentConfig'>,
  storeId: string,
): Promise<StorePaymentConfigView> {
  const row = await db.storePaymentConfig.findUnique({
    where: { storeId },
    select: {
      cashEnabled: true,
      transferEnabled: true,
      transferAlias: true,
      transferHolder: true,
      transferInstructions: true,
    },
  });
  return toStorePaymentConfigView(row);
}
