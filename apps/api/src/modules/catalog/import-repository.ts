import type { Prisma, PrismaClient } from '@prisma/client';
import { insertProductGraph, type InsertProductGraphData } from './repository.js';

export type ImportStatus = 'PENDING' | 'CONFIRMED' | 'FAILED' | 'EXPIRED';

export interface CreateImportData {
  tenantId: string;
  createdByUserId: string;
  filename: string;
  rowCount: number;
  validCount: number;
  invalidCount: number;
  skippedCount: number;
  payload: Prisma.InputJsonValue;
  errors: Prisma.InputJsonValue;
  expiresAt: Date;
}

export function createImportRepository(db: PrismaClient) {
  return {
    createImport(data: CreateImportData) {
      return db.productImport.create({ data });
    },
    findImport(tenantId: string, importId: string) {
      return db.productImport.findFirst({ where: { id: importId, tenantId } });
    },
    listImports(tenantId: string, take: number) {
      return db.productImport.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take,
        select: {
          id: true,
          status: true,
          filename: true,
          rowCount: true,
          validCount: true,
          invalidCount: true,
          skippedCount: true,
          expiresAt: true,
          confirmedAt: true,
          createdAt: true,
        },
      });
    },
    markExpired(importId: string) {
      return db.productImport.update({
        where: { id: importId },
        data: { status: 'EXPIRED' },
      });
    },
    markFailed(importId: string) {
      return db.productImport.update({
        where: { id: importId },
        data: { status: 'FAILED' },
      });
    },
    // Confirmación atómica en UNA transacción: reclamo optimista del job
    // (solo si sigue PENDING y vigente) + inserciones + cierre. Ante una
    // confirmación concurrente, el reclamo afecta 0 filas → 409.
    // Ante un conflicto de unicidad (carrera con un alta manual), todo hace
    // rollback y el job queda FAILED.
    async confirmImport(
      tenantId: string,
      importId: string,
      actorUserId: string,
      products: InsertProductGraphData[],
    ): Promise<{ claimed: true; productIds: string[] } | { claimed: false }> {
      return db.$transaction(async (tx) => {
        const claimed = await tx.$queryRaw<Array<{ id: string }>>`
          UPDATE "product_imports" SET "status" = 'CONFIRMED'
          WHERE "id" = ${importId} AND "tenantId" = ${tenantId}
            AND "status" = 'PENDING' AND "expiresAt" > NOW()
          RETURNING "id"`;
        if (claimed.length === 0) {
          return { claimed: false as const };
        }
        const productIds: string[] = [];
        for (const product of products) {
          productIds.push(await insertProductGraph(tx, { ...product, actorUserId }));
        }
        return { claimed: true as const, productIds };
      });
    },
    finalizeImport(
      importId: string,
      result: { createdProducts: number; createdVariants: number; skippedExisting: string[] },
    ) {
      return db.productImport.update({
        where: { id: importId },
        data: { result: result as unknown as Prisma.InputJsonValue, confirmedAt: new Date() },
      });
    },
  };
}

export type ImportRepository = ReturnType<typeof createImportRepository>;
