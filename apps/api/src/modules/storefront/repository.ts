import type { Prisma, PrismaClient } from '@prisma/client';

const publicVariantSelect = {
  id: true,
  name: true,
  price: true,
  compareAtPrice: true,
  stock: true,
  attributes: true,
  position: true,
};

const publicProductInclude = {
  variants: {
    where: { isActive: true },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    select: publicVariantSelect,
  },
  images: { orderBy: { position: 'asc' } },
  categories: { include: { category: { select: { id: true, name: true, slug: true } } } },
} satisfies Prisma.ProductInclude;

export interface PublicProductFilter {
  tenantId: string;
  search: string;
  categoryId?: string;
  order: 'newest' | 'name' | 'price_asc' | 'price_desc';
  skip: number;
  take: number;
}

export function createStorefrontRepository(db: PrismaClient) {
  return {
    findStoreBySlug(slug: string) {
      return db.store.findFirst({
        where: { slug },
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          currency: true,
          timezone: true,
          themePreset: true,
          tenantId: true,
          tenant: { select: { id: true, name: true, status: true } },
        },
      });
    },
    listPublicCategories(tenantId: string) {
      return db.category.findMany({
        where: { tenantId, isActive: true },
        orderBy: [{ position: 'asc' }, { name: 'asc' }],
        select: { id: true, name: true, slug: true, parentId: true, position: true },
      });
    },
    findPublicCategory(tenantId: string, slug: string) {
      return db.category.findFirst({
        where: { tenantId, slug, isActive: true },
        select: { id: true, name: true, slug: true },
      });
    },
    countPublicProducts(filter: Omit<PublicProductFilter, 'skip' | 'take' | 'order'>) {
      return db.product.count({ where: buildPublicWhere(filter) });
    },
    listPublicProducts(filter: PublicProductFilter) {
      return db.product.findMany({
        where: buildPublicWhere(filter),
        include: publicProductInclude,
        orderBy: buildPublicOrder(filter.order),
        skip: filter.skip,
        take: filter.take,
      });
    },
    findPublicProduct(tenantId: string, slug: string) {
      return db.product.findFirst({
        where: { tenantId, slug, status: 'PUBLISHED' },
        include: publicProductInclude,
      });
    },
    findVariantsForValidation(tenantId: string, variantIds: string[]) {
      if (variantIds.length === 0) {
        return [];
      }
      return db.productVariant.findMany({
        where: { tenantId, id: { in: variantIds } },
        select: {
          id: true,
          name: true,
          sku: true,
          price: true,
          compareAtPrice: true,
          stock: true,
          isActive: true,
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
              status: true,
              images: {
                take: 1,
                orderBy: { position: 'asc' },
                select: { path: true, alt: true },
              },
            },
          },
        },
      });
    },
    findPaymentConfig(storeId: string) {
      return db.storePaymentConfig.findUnique({
        where: { storeId },
        select: {
          cashEnabled: true,
          transferEnabled: true,
          transferAlias: true,
          transferHolder: true,
          transferInstructions: true,
        },
      });
    },
  };
}

export type StorefrontRepository = ReturnType<typeof createStorefrontRepository>;

function buildPublicWhere(filter: Omit<PublicProductFilter, 'skip' | 'take' | 'order'>) {
  return {
    tenantId: filter.tenantId,
    status: 'PUBLISHED' as const,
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

function buildPublicOrder(order: PublicProductFilter['order']) {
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
