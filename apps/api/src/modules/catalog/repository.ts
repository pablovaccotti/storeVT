import type { PrismaClient } from '@prisma/client';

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
  };
}

export type CatalogRepository = ReturnType<typeof createCatalogRepository>;
