import type { Prisma } from '@prisma/client';

export interface AbandonmentCartScope {
  cartId: string;
  tenantId: string;
  storeId?: string;
}

export type CartRowLockMode = 'SHARE' | 'UPDATE';

// All token/recovery workflows acquire the per-cart advisory lock before any
// row lock. The cart row is next, followed by checkout, notification, and token
// rows when those records are part of the operation.
export async function lockAbandonmentCart(
  tx: Prisma.TransactionClient,
  scope: AbandonmentCartScope,
  mode: CartRowLockMode = 'SHARE',
): Promise<{ id: string; status: string; storeId: string } | null> {
  // pg_advisory_xact_lock returns void, which Prisma adapter-pg no puede
  // deserializar. IS NULL conserva la evaluación de la función y devuelve un
  // boolean tipado sin dejar la columna void en el resultado.
  await tx.$queryRaw`
    SELECT pg_advisory_xact_lock(hashtext(${scope.cartId}), hashtext(${scope.tenantId})) IS NULL AS "locked"
  `;

  const rows =
    mode === 'UPDATE'
      ? await tx.$queryRaw<Array<{ id: string; status: string; storeId: string }>>`
          SELECT "id", "status", "storeId"
          FROM "carts"
          WHERE "id" = ${scope.cartId} AND "tenantId" = ${scope.tenantId}
          FOR UPDATE
        `
      : await tx.$queryRaw<Array<{ id: string; status: string; storeId: string }>>`
          SELECT "id", "status", "storeId"
          FROM "carts"
          WHERE "id" = ${scope.cartId} AND "tenantId" = ${scope.tenantId}
          FOR SHARE
        `;

  const row = rows[0];
  return row && (!scope.storeId || row.storeId === scope.storeId) ? row : null;
}
