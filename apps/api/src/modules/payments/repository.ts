import type { Prisma, PrismaClient } from '@prisma/client';
import type { StorePaymentSettingsInput } from '@tienda-saas/validation';

const paymentConfigSelect = {
  cashEnabled: true,
  transferEnabled: true,
  transferAlias: true,
  transferHolder: true,
  transferInstructions: true,
} satisfies Prisma.StorePaymentConfigSelect;

export interface PaymentConfigRow {
  cashEnabled: boolean;
  transferEnabled: boolean;
  transferAlias: string | null;
  transferHolder: string | null;
  transferInstructions: string | null;
}

export function createPaymentRepository(db: PrismaClient) {
  return {
    findStore(tenantId: string, storeId: string) {
      return db.store.findFirst({
        where: { id: storeId, tenantId },
        select: { id: true, name: true },
      });
    },
    findConfig(storeId: string) {
      return db.storePaymentConfig.findUnique({
        where: { storeId },
        select: paymentConfigSelect,
      });
    },
    runTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
      return db.$transaction(fn);
    },
    async findStoreForUpdate(
      tx: Prisma.TransactionClient,
      tenantId: string,
      storeId: string,
    ): Promise<{ id: string; name: string } | null> {
      const rows = await tx.$queryRaw<Array<{ id: string; name: string }>>`
        SELECT "id", "name" FROM "stores"
        WHERE "id" = ${storeId} AND "tenantId" = ${tenantId}
        FOR UPDATE
      `;
      return rows[0] ?? null;
    },
    upsertConfigInTx(
      tx: Prisma.TransactionClient,
      storeId: string,
      data: StorePaymentSettingsInput,
    ) {
      return tx.storePaymentConfig.upsert({
        where: { storeId },
        create: { storeId, ...data },
        update: data,
        select: paymentConfigSelect,
      });
    },
  };
}

export type PaymentRepository = ReturnType<typeof createPaymentRepository>;
