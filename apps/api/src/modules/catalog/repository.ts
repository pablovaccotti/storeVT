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
  };
}

export interface CreateVariantData {
  tenantId: string;
  name: string;
  sku: string;
  price: string;
  compareAtPrice?: string | null;
  stock?: number;
  attributes?: Prisma.InputJsonValue | null;
  position?: number;
  isActive?: boolean;
}

export interface UpdateVariantData {
  name?: string;
  price?: string;
  compareAtPrice?: string | null;
  stock?: number;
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

export function createProductRepository(db: PrismaClient) {
  return {
    createProduct(data: {
      tenantId: string;
      name: string;
      slug: string;
      description?: string | null;
      brand?: string | null;
      status: ProductStatus;
      categoryIds: string[];
      variants: Omit<CreateVariantData, 'tenantId'>[];
    }) {
      return db.$transaction(async (tx) => {
        const product = await tx.product.create({
          data: {
            tenantId: data.tenantId,
            name: data.name,
            slug: data.slug,
            description: data.description ?? null,
            brand: data.brand ?? null,
            status: data.status,
          },
        });
        for (const variant of data.variants) {
          await tx.productVariant.create({
            data: {
              tenantId: data.tenantId,
              productId: product.id,
              name: variant.name,
              sku: variant.sku,
              price: variant.price,
              compareAtPrice: variant.compareAtPrice ?? null,
              stock: variant.stock ?? 0,
              attributes: variant.attributes ?? undefined,
              position: variant.position ?? 0,
              isActive: variant.isActive ?? true,
            },
          });
        }
        if (data.categoryIds.length > 0) {
          await tx.productCategory.createMany({
            data: data.categoryIds.map((categoryId) => ({ productId: product.id, categoryId })),
          });
        }
        await refreshMinPrice(tx as unknown as PrismaClient, product.id);
        return tx.product.findUniqueOrThrow({
          where: { id: product.id },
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
    updateProduct(
      productId: string,
      data: {
        name?: string;
        description?: string | null;
        brand?: string | null;
        status?: ProductStatus;
      },
    ) {
      return db.product.update({ where: { id: productId }, data });
    },
    setProductCategories(productId: string, categoryIds: string[]) {
      return db.$transaction(async (tx) => {
        await tx.productCategory.deleteMany({ where: { productId } });
        if (categoryIds.length > 0) {
          await tx.productCategory.createMany({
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
            attributes: data.attributes ?? undefined,
            position: data.position ?? 0,
            isActive: data.isActive ?? true,
          },
        });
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
          ...(data.stock !== undefined ? { stock: data.stock } : {}),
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
