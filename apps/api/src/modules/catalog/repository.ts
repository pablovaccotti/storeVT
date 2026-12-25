import { Prisma, type PrismaClient, type ProductStatus } from '@prisma/client';

export interface CreateCategoryData {
  tenantId: string;
  name: string;
  slug: string;
  parentId?: string | null;
  position?: number;
  isActive?: boolean;
}

export interface UpdateCategoryData {
  name?: string;
  parentId?: string | null;
  position?: number;
  isActive?: boolean;
}

export function createCatalogRepository(db: PrismaClient) {
  return {
    createCategory(data: CreateCategoryData) {
      return db.category.create({
        data: {
          tenantId: data.tenantId,
          name: data.name,
          slug: data.slug,
          parentId: data.parentId ?? null,
          position: data.position ?? 0,
          isActive: data.isActive ?? true,
        },
      });
    },
    listCategories(tenantId: string) {
      return db.category.findMany({
        where: { tenantId },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      });
    },
    findCategory(tenantId: string, categoryId: string) {
      return db.category.findFirst({ where: { id: categoryId, tenantId } });
    },
    updateCategory(categoryId: string, data: UpdateCategoryData) {
      return db.category.update({ where: { id: categoryId }, data });
    },
    deleteCategory(categoryId: string) {
      return db.category.delete({ where: { id: categoryId } });
    },
    countChildren(categoryId: string) {
      return db.category.count({ where: { parentId: categoryId } });
    },
    findCategoriesInTenant(tenantId: string, categoryIds: string[]) {
      return db.category.findMany({ where: { tenantId, id: { in: categoryIds } } });
    },
    findCategoriesBySlugs(tenantId: string, slugs: string[]) {
      if (slugs.length === 0) {
        return [];
      }
      return db.category.findMany({
        where: { tenantId, slug: { in: slugs } },
        select: { id: true, slug: true },
      });
    },
  };
}

export interface CreateVariantData {
  tenantId: string;
  actorUserId: string;
  name: string;
  sku: string;
  price: string;
  compareAtPrice?: string | null;
  stock?: number;
  lowStockThreshold?: number | null;
  attributes?: Prisma.InputJsonValue | null;
  position?: number;
  isActive?: boolean;
}

export interface UpdateVariantData {
  name?: string;
  price?: string;
  compareAtPrice?: string | null;
  lowStockThreshold?: number | null;
  attributes?: Prisma.InputJsonValue | null;
  position?: number;
  isActive?: boolean;
}

export interface ProductListFilter {
  tenantId: string;
  search: string;
  status?: ProductStatus;
  categoryId?: string;
  order: 'newest' | 'name' | 'price_asc' | 'price_desc';
  skip: number;
  take: number;
}

const productDetailInclude: Prisma.ProductInclude = {
  variants: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
  images: { orderBy: { position: 'asc' } },
  categories: { include: { category: true } },
};

export interface InsertProductGraphData {
  tenantId: string;
  actorUserId: string;
  name: string;
  slug: string;
  description?: string | null;
  brand?: string | null;
  status: ProductStatus;
  categoryIds: string[];
  weightGrams?: number | null;
  heightMm?: number | null;
  widthMm?: number | null;
  depthMm?: number | null;
  specialHandling?: string | null;
  variants: Omit<CreateVariantData, 'tenantId' | 'actorUserId'>[];
}

// Inserta producto + variantes + movimientos iniciales + categorías dentro de
// la transacción dada. Compartido por el alta manual y la importación CSV
// para no duplicar la escritura del grafo.
export async function insertProductGraph(
  tx: Prisma.TransactionClient,
  data: InsertProductGraphData,
): Promise<string> {
  const product = await tx.product.create({
    data: {
      tenantId: data.tenantId,
      name: data.name,
      slug: data.slug,
      description: data.description ?? null,
      brand: data.brand ?? null,
      status: data.status,
      weightGrams: data.weightGrams ?? null,
      heightMm: data.heightMm ?? null,
      widthMm: data.widthMm ?? null,
      depthMm: data.depthMm ?? null,
      specialHandling: data.specialHandling ?? null,
    },
  });
  for (const variant of data.variants) {
    const created = await tx.productVariant.create({
      data: {
        tenantId: data.tenantId,
        productId: product.id,
        name: variant.name,
        sku: variant.sku,
        price: variant.price,
        compareAtPrice: variant.compareAtPrice ?? null,
        stock: variant.stock ?? 0,
        lowStockThreshold: variant.lowStockThreshold ?? null,
        attributes: variant.attributes ?? undefined,
        position: variant.position ?? 0,
        isActive: variant.isActive ?? true,
      },
    });
    // Stock inicial auditado: coherencia saldo = suma de movimientos (D26).
    if ((variant.stock ?? 0) > 0) {
      await tx.inventoryMovement.create({
        data: {
          tenantId: data.tenantId,
          variantId: created.id,
          type: 'INBOUND',
          quantity: variant.stock ?? 0,
          previousStock: 0,
          resultingStock: variant.stock ?? 0,
          reason: 'Stock inicial del producto',
          actorUserId: data.actorUserId,
        },
      });
    }
  }
  if (data.categoryIds.length > 0) {
    await tx.productCategory.createManyAndReturn({
      data: data.categoryIds.map((categoryId) => ({ productId: product.id, categoryId })),
    });
  }
  await refreshMinPrice(tx as unknown as PrismaClient, product.id);
  return product.id;
}

export function createProductRepository(db: PrismaClient) {
  return {
    createProduct(data: InsertProductGraphData) {
      return db.$transaction(async (tx) => {
        const productId = await insertProductGraph(tx, data);
        return tx.product.findUniqueOrThrow({
          where: { id: productId },
          include: productDetailInclude,
        });
      });
    },
    countProducts(filter: Omit<ProductListFilter, 'skip' | 'take' | 'order'>) {
      return db.product.count({ where: buildProductWhere(filter) });
    },
    listProducts(filter: ProductListFilter) {
      return db.product.findMany({
        where: buildProductWhere(filter),
        include: productDetailInclude,
        orderBy: buildProductOrder(filter.order),
        skip: filter.skip,
        take: filter.take,
      });
    },
    findProduct(tenantId: string, productId: string) {
      return db.product.findFirst({
        where: { id: productId, tenantId },
        include: productDetailInclude,
      });
    },
    findProductsBySlugs(tenantId: string, slugs: string[]) {
      if (slugs.length === 0) {
        return [];
      }
      return db.product.findMany({
        where: { tenantId, slug: { in: slugs } },
        select: { slug: true },
      });
    },
    findVariantsBySkus(tenantId: string, skus: string[]) {
      if (skus.length === 0) {
        return [];
      }
      return db.productVariant.findMany({
        where: { tenantId, sku: { in: skus } },
        select: { sku: true },
      });
    },
    updateProduct(
      productId: string,
      data: {
        name?: string;
        description?: string | null;
        brand?: string | null;
        status?: ProductStatus;
        weightGrams?: number | null;
        heightMm?: number | null;
        widthMm?: number | null;
        depthMm?: number | null;
        specialHandling?: string | null;
      },
    ) {
      return db.product.update({ where: { id: productId }, data });
    },
    setProductCategories(productId: string, categoryIds: string[]) {
      return db.$transaction(async (tx) => {
        await tx.productCategory.deleteMany({ where: { productId } });
        if (categoryIds.length > 0) {
          await tx.productCategory.createManyAndReturn({
            data: categoryIds.map((categoryId) => ({ productId, categoryId })),
          });
        }
      });
    },
    deleteProduct(productId: string) {
      return db.product.delete({ where: { id: productId } });
    },
    findVariant(tenantId: string, productId: string, variantId: string) {
      return db.productVariant.findFirst({ where: { id: variantId, productId, tenantId } });
    },
    findVariantInTenant(tenantId: string, variantId: string) {
      return db.productVariant.findFirst({ where: { id: variantId, tenantId } });
    },
    createVariant(productId: string, data: CreateVariantData) {
      return db.$transaction(async (tx) => {
        const variant = await tx.productVariant.create({
          data: {
            tenantId: data.tenantId,
            productId,
            name: data.name,
            sku: data.sku,
            price: data.price,
            compareAtPrice: data.compareAtPrice ?? null,
            stock: data.stock ?? 0,
            lowStockThreshold: data.lowStockThreshold ?? null,
            attributes: data.attributes ?? undefined,
            position: data.position ?? 0,
            isActive: data.isActive ?? true,
          },
        });
        if ((data.stock ?? 0) > 0) {
          await tx.inventoryMovement.create({
            data: {
              tenantId: data.tenantId,
              variantId: variant.id,
              type: 'INBOUND',
              quantity: data.stock ?? 0,
              previousStock: 0,
              resultingStock: data.stock ?? 0,
              reason: 'Stock inicial de la variante',
              actorUserId: data.actorUserId,
            },
          });
        }
        await refreshMinPrice(tx as unknown as PrismaClient, productId);
        return variant;
      });
    },
    updateVariant(variantId: string, productId: string, data: UpdateVariantData) {
      return db.$transaction(async (tx) => {
        // Valores ya validados en el servicio; el cast evita la fricción del
        // union generado para Json nullable (DbNull = limpiar el campo).
        const updateData = {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.price !== undefined ? { price: data.price } : {}),
          ...(data.compareAtPrice !== undefined
            ? { compareAtPrice: data.compareAtPrice ?? Prisma.DbNull }
            : {}),
          ...(data.lowStockThreshold !== undefined
            ? { lowStockThreshold: data.lowStockThreshold }
            : {}),
          ...(data.attributes !== undefined
            ? { attributes: data.attributes ?? Prisma.DbNull }
            : {}),
          ...(data.position !== undefined ? { position: data.position } : {}),
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        } as Prisma.ProductVariantUpdateInput;
        const variant = await tx.productVariant.update({
          where: { id: variantId },
          data: updateData,
        });
        await refreshMinPrice(tx as unknown as PrismaClient, productId);
        return variant;
      });
    },
    deleteVariant(variantId: string, productId: string) {
      return db.$transaction(async (tx) => {
        await tx.productVariant.delete({ where: { id: variantId } });
        await refreshMinPrice(tx as unknown as PrismaClient, productId);
      });
    },
    countImages(productId: string) {
      return db.productImage.count({ where: { productId } });
    },
    createImage(data: { productId: string; path: string; alt?: string | null; position: number }) {
      return db.productImage.create({ data });
    },
    findImage(productId: string, imageId: string) {
      return db.productImage.findFirst({ where: { id: imageId, productId } });
    },
    deleteImage(imageId: string) {
      return db.productImage.delete({ where: { id: imageId } });
    },
  };
}

export type ProductRepository = ReturnType<typeof createProductRepository>;

function buildProductWhere(filter: Omit<ProductListFilter, 'skip' | 'take' | 'order'>) {
  return {
    tenantId: filter.tenantId,
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.search
      ? {
          OR: [
            { name: { contains: filter.search, mode: 'insensitive' as const } },
            { brand: { contains: filter.search, mode: 'insensitive' as const } },
            {
              variants: {
                some: { sku: { contains: filter.search, mode: 'insensitive' as const } },
              },
            },
          ],
        }
      : {}),
    ...(filter.categoryId ? { categories: { some: { categoryId: filter.categoryId } } } : {}),
  };
}

function buildProductOrder(order: ProductListFilter['order']) {
  switch (order) {
    case 'name':
      return [{ name: 'asc' as const }];
    case 'price_asc':
      return [{ minPrice: 'asc' as const }];
    case 'price_desc':
      return [{ minPrice: 'desc' as const }];
    case 'newest':
    default:
      return [{ createdAt: 'desc' as const }];
  }
}

// Precio mínimo desnormalizado para ordenar con paginación (Prisma no ordena
// por agregados de relación). Fuente de verdad del precio: la variante (D24);
// minPrice es solo un índice de ordenamiento y se recalcula en cada cambio.
async function refreshMinPrice(db: PrismaClient, productId: string): Promise<void> {
  const agg = await db.productVariant.aggregate({
    where: { productId, isActive: true },
    _min: { price: true },
  });
  await db.product.update({
    where: { id: productId },
    data: { minPrice: agg._min.price ?? 0 },
  });
}

export type CatalogRepository = ReturnType<typeof createCatalogRepository>;

export type MovementType = 'INBOUND' | 'OUTBOUND' | 'ADJUSTMENT';

export interface CreateMovementData {
  tenantId: string;
  variantId: string;
  type: MovementType;
  quantity: number;
  previousStock: number;
  resultingStock: number;
  reason?: string | null;
  reference?: string | null;
  idempotencyKey?: string | null;
  actorUserId?: string | null;
}

export interface MovementListFilter {
  tenantId: string;
  variantId?: string;
  productId?: string;
  type?: MovementType;
  from?: Date;
  to?: Date;
  skip: number;
  take: number;
}

export interface AlertVariant {
  id: string;
  sku: string;
  name: string;
  stock: number;
  lowStockThreshold: number | null;
  productId: string;
  productName: string;
}

const movementDetailInclude = {
  variant: {
    select: {
      id: true,
      sku: true,
      name: true,
      product: { select: { id: true, name: true } },
    },
  },
} as const;

export function createInventoryRepository(db: PrismaClient) {
  return {
    findMovementByKey(tenantId: string, idempotencyKey: string) {
      return db.inventoryMovement.findUnique({
        where: { tenantId_idempotencyKey: { tenantId, idempotencyKey } },
        include: movementDetailInclude,
      });
    },
    findMovement(tenantId: string, movementId: string) {
      return db.inventoryMovement.findFirst({
        where: { id: movementId, tenantId },
        include: movementDetailInclude,
      });
    },
    // UPDATE atómico relativo: el incremento lo aplica la base, sin
    // read-modify-write, por lo que nunca se pierden movimientos (D26).
    // Devuelve el stock resultante o null si no aplicó (inexistente o
    // violaría el piso de stock).
    applyRelativeDelta(
      tx: Prisma.TransactionClient,
      tenantId: string,
      variantId: string,
      delta: number,
      forbidNegative: boolean,
    ) {
      if (forbidNegative) {
        return tx.$queryRaw<Array<{ stock: number }>>`
          UPDATE "product_variants" SET "stock" = "stock" + ${delta}, "updatedAt" = NOW()
          WHERE "id" = ${variantId} AND "tenantId" = ${tenantId} AND "stock" + ${delta} >= 0
          RETURNING "stock"`;
      }
      return tx.$queryRaw<Array<{ stock: number }>>`
        UPDATE "product_variants" SET "stock" = "stock" + ${delta}, "updatedAt" = NOW()
        WHERE "id" = ${variantId} AND "tenantId" = ${tenantId}
        RETURNING "stock"`;
    },
    // Ajuste absoluto optimista: solo aplica si el stock sigue siendo el
    // leído (0 filas = conflicto concurrente → 409 para reintentar).
    applyAbsoluteSet(
      tx: Prisma.TransactionClient,
      tenantId: string,
      variantId: string,
      expectedPrevious: number,
      target: number,
    ) {
      return tx.$queryRaw<Array<{ stock: number }>>`
        UPDATE "product_variants" SET "stock" = ${target}, "updatedAt" = NOW()
        WHERE "id" = ${variantId} AND "tenantId" = ${tenantId} AND "stock" = ${expectedPrevious}
        RETURNING "stock"`;
    },
    createMovement(tx: Prisma.TransactionClient, data: CreateMovementData) {
      return tx.inventoryMovement.create({
        data: {
          tenantId: data.tenantId,
          variantId: data.variantId,
          type: data.type,
          quantity: data.quantity,
          previousStock: data.previousStock,
          resultingStock: data.resultingStock,
          reason: data.reason ?? null,
          reference: data.reference ?? null,
          idempotencyKey: data.idempotencyKey ?? null,
          actorUserId: data.actorUserId ?? null,
        },
        include: movementDetailInclude,
      });
    },
    countMovements(filter: Omit<MovementListFilter, 'skip' | 'take'>) {
      return db.inventoryMovement.count({ where: buildMovementWhere(filter) });
    },
    listMovements(filter: MovementListFilter) {
      return db.inventoryMovement.findMany({
        where: buildMovementWhere(filter),
        include: movementDetailInclude,
        orderBy: { createdAt: 'desc' },
        skip: filter.skip,
        take: filter.take,
      });
    },
    outOfStock(tenantId: string) {
      return db.$queryRaw<AlertVariant[]>`
        SELECT v."id", v."sku", v."name", v."stock", v."lowStockThreshold", v."productId", p."name" AS "productName"
        FROM "product_variants" v JOIN "products" p ON p."id" = v."productId"
        WHERE v."tenantId" = ${tenantId} AND v."stock" = 0
        ORDER BY v."updatedAt" DESC`;
    },
    lowStock(tenantId: string) {
      return db.$queryRaw<AlertVariant[]>`
        SELECT v."id", v."sku", v."name", v."stock", v."lowStockThreshold", v."productId", p."name" AS "productName"
        FROM "product_variants" v JOIN "products" p ON p."id" = v."productId"
        WHERE v."tenantId" = ${tenantId} AND v."stock" > 0
          AND v."lowStockThreshold" IS NOT NULL AND v."stock" <= v."lowStockThreshold"
        ORDER BY v."stock" ASC`;
    },
  };
}

export type InventoryRepository = ReturnType<typeof createInventoryRepository>;

function buildMovementWhere(filter: Omit<MovementListFilter, 'skip' | 'take'>) {
  return {
    tenantId: filter.tenantId,
    ...(filter.variantId ? { variantId: filter.variantId } : {}),
    ...(filter.productId ? { variant: { productId: filter.productId } } : {}),
    ...(filter.type ? { type: filter.type } : {}),
    ...(filter.from || filter.to
      ? {
          createdAt: {
            ...(filter.from ? { gte: filter.from } : {}),
            ...(filter.to ? { lte: filter.to } : {}),
          },
        }
      : {}),
  };
}
