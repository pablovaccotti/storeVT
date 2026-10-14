import { Prisma } from '@prisma/client';
import type { CategoryCreateInput, CategoryUpdateInput } from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import { getLogger } from '../../lib/logger.js';
import type { RequestContext } from '../../lib/validation.js';
import type { IdentityRepository } from '../identity/repository.js';
import type { CatalogRepository } from './repository.js';

async function safeAudit(
  repo: IdentityRepository,
  data: Parameters<IdentityRepository['insertAudit']>[0],
): Promise<void> {
  try {
    await repo.insertAudit(data);
  } catch (err) {
    getLogger().warn({ err, action: data.action }, 'No se pudo registrar el evento de auditoría');
  }
}

function isUniqueConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

function isReferenceConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003';
}

async function requireParentInTenant(repo: CatalogRepository, tenantId: string, parentId: string) {
  const parent = await repo.findCategory(tenantId, parentId);
  if (!parent) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  return parent;
}

// Camina los ancestros para impedir ciclos al mover una categoría.
async function assertNoCycle(
  repo: CatalogRepository,
  tenantId: string,
  categoryId: string,
  newParentId: string,
): Promise<void> {
  let current: string | null = newParentId;
  let depth = 0;
  while (current !== null) {
    if (current === categoryId) {
      throw new AppError(400, 'CATEGORY_CYCLE', 'La categoría no puede colgar de sí misma');
    }
    depth += 1;
    if (depth > 25) {
      throw new AppError(400, 'CATEGORY_CYCLE', 'Jerarquía demasiado profunda');
    }
    const parent = await repo.findCategory(tenantId, current);
    if (!parent) {
      break;
    }
    current = parent.parentId;
  }
}

export async function createCategory(
  catalog: CatalogRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  input: CategoryCreateInput,
  ctx: RequestContext,
) {
  if (input.parentId) {
    await requireParentInTenant(catalog, tenantId, input.parentId);
  }
  try {
    const category = await catalog.createCategory({ tenantId, ...input });
    await safeAudit(identity, {
      action: 'category.created',
      actorUserId,
      tenantId,
      entity: 'Category',
      entityId: category.id,
      ipAddress: ctx.ip,
    });
    return category;
  } catch (err) {
    if (isUniqueConflict(err)) {
      throw new AppError(409, 'CATEGORY_SLUG_TAKEN', 'El identificador de la categoría ya existe');
    }
    throw err;
  }
}

export async function updateCategory(
  catalog: CatalogRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  categoryId: string,
  input: CategoryUpdateInput,
  ctx: RequestContext,
) {
  const existing = await catalog.findCategory(tenantId, categoryId);
  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  if (input.parentId !== undefined && input.parentId !== null) {
    await requireParentInTenant(catalog, tenantId, input.parentId);
    await assertNoCycle(catalog, tenantId, categoryId, input.parentId);
  }
  const category = await catalog.updateCategory(categoryId, {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
    ...(input.position !== undefined ? { position: input.position } : {}),
    ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
  });
  await safeAudit(identity, {
    action: 'category.updated',
    actorUserId,
    tenantId,
    entity: 'Category',
    entityId: category.id,
    ipAddress: ctx.ip,
  });
  return category;
}

export async function deleteCategory(
  catalog: CatalogRepository,
  identity: IdentityRepository,
  tenantId: string,
  actorUserId: string,
  categoryId: string,
  ctx: RequestContext,
) {
  const existing = await catalog.findCategory(tenantId, categoryId);
  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  const children = await catalog.countChildren(categoryId);
  if (children > 0) {
    throw new AppError(409, 'CATEGORY_HAS_CHILDREN', 'La categoría tiene subcategorías');
  }
  try {
    await catalog.deleteCategory(categoryId);
  } catch (err) {
    // Carrera entre el conteo y el borrado u otra FK (p. ej. productos en 3b).
    if (isReferenceConflict(err)) {
      throw new AppError(409, 'CATEGORY_IN_USE', 'La categoría está en uso');
    }
    throw err;
  }
  await safeAudit(identity, {
    action: 'category.deleted',
    actorUserId,
    tenantId,
    entity: 'Category',
    entityId: categoryId,
    ipAddress: ctx.ip,
  });
}
