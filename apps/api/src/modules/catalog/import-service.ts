import { parse as parseCsv } from 'csv-parse/sync';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { CsvRowInput } from '@tienda-saas/validation';
import { csvRowSchema } from '@tienda-saas/validation';
import { getEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { safeAudit } from '../../lib/audit.js';
import { requireDb } from '../../lib/prisma.js';
import type { RequestContext } from '../../lib/validation.js';
import { createIdentityRepository } from '../identity/repository.js';
import type { IdentityRepository } from '../identity/repository.js';
import type { InsertProductGraphData } from './repository.js';
import { createCatalogRepository, createProductRepository } from './repository.js';
import type { CatalogRepository, ProductRepository } from './repository.js';
import { createImportRepository } from './import-repository.js';
import type { ImportRepository } from './import-repository.js';

export const EXPECTED_HEADERS = [
  'product_name',
  'product_slug',
  'description',
  'brand',
  'status',
  'categories',
  'variant_name',
  'variant_sku',
  'price',
  'compare_at_price',
  'stock',
  'low_stock_threshold',
  'variant_attributes',
] as const;

export interface RowError {
  row: number;
  column: string;
  code: string;
  message: string;
}

const canonicalVariantSchema = z.object({
  name: z.string(),
  sku: z.string(),
  price: z.string(),
  compareAtPrice: z.string().nullable(),
  stock: z.number(),
  lowStockThreshold: z.number().nullable(),
  attributes: z.record(z.string(), z.string()).nullable(),
  position: z.number(),
  isActive: z.boolean(),
});

const canonicalProductSchema = z.object({
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  brand: z.string().nullable(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']),
  categoryIds: z.array(z.string()),
  variants: z.array(canonicalVariantSchema).min(1),
});

export type CanonicalProduct = z.infer<typeof canonicalProductSchema>;

export interface ImportDeps {
  imports: ImportRepository;
  catalog: CatalogRepository;
  products: ProductRepository;
  identity: IdentityRepository;
}

export function importDeps(): ImportDeps {
  const db = requireDb();
  return {
    imports: createImportRepository(db),
    catalog: createCatalogRepository(db),
    products: createProductRepository(db),
    identity: createIdentityRepository(db),
  };
}

function parseAttributes(
  raw: string | null | undefined,
  row: number,
): {
  attributes: Record<string, string> | null;
  error: RowError | null;
} {
  if (!raw) {
    return { attributes: null, error: null };
  }
  const attributes: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const separator = trimmed.indexOf('=');
    if (separator <= 0) {
      return {
        attributes: null,
        error: {
          row,
          column: 'variant_attributes',
          code: 'INVALID_ATTRIBUTES',
          message: 'Atributos con formato clave=valor separados por ;',
        },
      };
    }
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim();
    if (!/^[a-z0-9_]{1,40}$/.test(key) || value.length === 0 || value.length > 120) {
      return {
        attributes: null,
        error: {
          row,
          column: 'variant_attributes',
          code: 'INVALID_ATTRIBUTES',
          message: 'Atributo inválido (clave [a-z0-9_], valor 1-120 caracteres)',
        },
      };
    }
    attributes[key] = value;
  }
  return { attributes: Object.keys(attributes).length > 0 ? attributes : null, error: null };
}

interface ParsedRow {
  row: number;
  data: CsvRowInput;
  categories: string[];
  attributes: Record<string, string> | null;
}

export async function previewImport(
  deps: ImportDeps,
  tenantId: string,
  actorUserId: string,
  filename: string,
  buffer: Buffer,
  ctx: RequestContext,
) {
  const env = getEnv();
  const maxBytes = env.IMPORT_MAX_MB * 1024 * 1024;
  if (buffer.length > maxBytes) {
    throw new AppError(
      400,
      'FILE_TOO_LARGE',
      `El archivo supera los ${env.IMPORT_MAX_MB} MB permitidos`,
    );
  }
  const text = buffer.toString('utf-8');
  if (text.trim().length === 0) {
    throw new AppError(400, 'EMPTY_FILE', 'El archivo está vacío');
  }
  let records: string[][];
  try {
    records = parseCsv(text, {
      columns: false,
      trim: true,
      skip_empty_lines: true,
      bom: true,
      relax_column_count: true,
    }) as string[][];
  } catch {
    throw new AppError(400, 'CSV_MALFORMED', 'El archivo no es un CSV válido');
  }
  const header = records[0] ?? [];
  const normalized = header.map((h) => h.trim().toLowerCase());
  const missing = EXPECTED_HEADERS.filter((h) => !normalized.includes(h));
  const seen = new Set<string>();
  const duplicated = normalized.filter((h) => {
    if (seen.has(h)) {
      return true;
    }
    seen.add(h);
    return false;
  });
  const unknown = normalized.filter(
    (h) => h.length > 0 && !(EXPECTED_HEADERS as readonly string[]).includes(h),
  );
  if (missing.length > 0 || duplicated.length > 0 || unknown.length > 0) {
    const details = [
      ...(missing.length > 0 ? [`faltantes: ${missing.join(', ')}`] : []),
      ...(duplicated.length > 0 ? [`duplicadas: ${[...new Set(duplicated)].join(', ')}`] : []),
      ...(unknown.length > 0 ? [`desconocidas: ${unknown.join(', ')}`] : []),
    ].join('; ');
    throw new AppError(400, 'INVALID_HEADERS', `Cabeceras inválidas (${details})`);
  }
  const dataRows = records.slice(1);
  if (dataRows.length === 0) {
    throw new AppError(400, 'EMPTY_FILE', 'El archivo no tiene filas de datos');
  }
  if (dataRows.length > env.IMPORT_MAX_ROWS) {
    throw new AppError(
      400,
      'TOO_MANY_ROWS',
      `El archivo supera las ${env.IMPORT_MAX_ROWS} filas permitidas`,
    );
  }

  const errors: RowError[] = [];
  let truncated = false;
  const pushError = (error: RowError) => {
    if (errors.length < env.IMPORT_MAX_ERRORS) {
      errors.push(error);
    } else {
      truncated = true;
    }
  };

  // 1. Validación de forma por fila.
  const parsed: ParsedRow[] = [];
  dataRows.forEach((cells, index) => {
    const rowNumber = index + 2;
    if (cells.length !== EXPECTED_HEADERS.length) {
      pushError({
        row: rowNumber,
        column: '',
        code: 'COLUMN_COUNT',
        message: `La fila tiene ${cells.length} columnas, se esperan ${EXPECTED_HEADERS.length}`,
      });
      return;
    }
    const raw: Record<string, string> = {};
    EXPECTED_HEADERS.forEach((headerName, columnIndex) => {
      raw[headerName] = cells[columnIndex] ?? '';
    });
    const result = csvRowSchema.safeParse(raw);
    if (!result.success) {
      for (const issue of result.error.issues) {
        const column = typeof issue.path[0] === 'string' ? issue.path[0] : '';
        pushError({ row: rowNumber, column, code: 'INVALID_VALUE', message: issue.message });
      }
      return;
    }
    const data = result.data;
    if (
      data.compare_at_price !== undefined &&
      data.compare_at_price !== null &&
      Number(data.compare_at_price) <= Number(data.price)
    ) {
      pushError({
        row: rowNumber,
        column: 'compare_at_price',
        code: 'COMPARE_PRICE',
        message: 'El precio de comparación debe ser mayor al precio',
      });
      return;
    }
    const { attributes, error } = parseAttributes(data.variant_attributes, rowNumber);
    if (error) {
      pushError(error);
      return;
    }
    const categories = (data.categories ?? '')
      .split(';')
      .map((slug) => slug.trim().toLowerCase())
      .filter((slug) => slug.length > 0);
    parsed.push({ row: rowNumber, data, categories, attributes });
  });

  // 2. Agrupación por producto + consistencia + duplicados en archivo.
  const groups = new Map<string, ParsedRow[]>();
  for (const row of parsed) {
    const list = groups.get(row.data.product_slug) ?? [];
    list.push(row);
    groups.set(row.data.product_slug, list);
  }
  const skuFirstRow = new Map<string, number>();
  const validGroups: Array<{ slug: string; rows: ParsedRow[] }> = [];
  for (const [slug, rows] of groups) {
    const reference = rows[0];
    if (!reference) {
      continue;
    }
    let consistent = true;
    const productKey = (row: ParsedRow) =>
      JSON.stringify([
        row.data.product_name,
        row.data.description ?? null,
        row.data.brand ?? null,
        row.data.status ?? 'DRAFT',
        [...row.categories].sort(),
      ]);
    const expected = productKey(reference);
    for (const row of rows.slice(1)) {
      if (productKey(row) !== expected) {
        pushError({
          row: row.row,
          column: 'product_slug',
          code: 'INCONSISTENT_PRODUCT',
          message: `Datos del producto inconsistentes con la fila ${reference.row}`,
        });
        consistent = false;
      }
    }
    if (!consistent) {
      continue;
    }
    let groupOk = true;
    for (const row of rows) {
      const sku = row.data.variant_sku;
      const first = skuFirstRow.get(sku);
      if (first !== undefined) {
        pushError({
          row: row.row,
          column: 'variant_sku',
          code: 'SKU_DUPLICATE',
          message: `SKU duplicado en el archivo (primera aparición fila ${first})`,
        });
        groupOk = false;
      } else {
        skuFirstRow.set(sku, row.row);
      }
    }
    if (groupOk) {
      validGroups.push({ slug, rows });
    }
  }

  // 3. Chequeos contra la base: slugs existentes (skip), SKUs tomados y
  // categorías inexistentes en el tenant.
  const groupSlugs = validGroups.map((group) => group.slug);
  const existingSlugs = new Set(
    (await deps.products.findProductsBySlugs(tenantId, groupSlugs)).map((p) => p.slug),
  );
  const allSkus = validGroups.flatMap((group) => group.rows.map((row) => row.data.variant_sku));
  const takenSkus = new Set(
    (await deps.products.findVariantsBySkus(tenantId, allSkus)).map((v) => v.sku),
  );
  const allCategorySlugs = [
    ...new Set(validGroups.flatMap((group) => group.rows[0]?.categories ?? [])),
  ];
  const existingCategories = new Map(
    (await deps.catalog.findCategoriesBySlugs(tenantId, allCategorySlugs)).map(
      (c) => [c.slug, c.id] as const,
    ),
  );

  const products: CanonicalProduct[] = [];
  const skippedExisting: string[] = [];
  for (const group of validGroups) {
    if (existingSlugs.has(group.slug)) {
      // Sin sobrescritura silenciosa: se informa y se omite (D27).
      skippedExisting.push(group.slug);
      continue;
    }
    let groupOk = true;
    for (const row of group.rows) {
      if (takenSkus.has(row.data.variant_sku)) {
        pushError({
          row: row.row,
          column: 'variant_sku',
          code: 'SKU_TAKEN',
          message: 'El SKU ya existe en el comercio',
        });
        groupOk = false;
      }
    }
    const categoryIds: string[] = [];
    const groupCategories = group.rows[0]?.categories ?? [];
    for (const slug of groupCategories) {
      const categoryId = existingCategories.get(slug);
      if (!categoryId) {
        const firstRow = group.rows[0]?.row ?? 0;
        pushError({
          row: firstRow,
          column: 'categories',
          code: 'UNKNOWN_CATEGORY',
          message: `La categoría no existe: ${slug}`,
        });
        groupOk = false;
        break;
      }
      categoryIds.push(categoryId);
    }
    if (!groupOk) {
      continue;
    }
    const reference = group.rows[0];
    if (!reference) {
      continue;
    }
    products.push({
      name: reference.data.product_name,
      slug: group.slug,
      description: reference.data.description ?? null,
      brand: reference.data.brand ?? null,
      status: reference.data.status ?? 'DRAFT',
      categoryIds: [...new Set(categoryIds)],
      variants: group.rows.map((row, position) => ({
        name: row.data.variant_name,
        sku: row.data.variant_sku,
        price: row.data.price,
        compareAtPrice: row.data.compare_at_price ?? null,
        stock: row.data.stock ?? 0,
        lowStockThreshold: row.data.low_stock_threshold ?? null,
        attributes: row.attributes,
        position,
        isActive: true,
      })),
    });
  }

  const rowCount = dataRows.length;
  const invalidRows = new Set(errors.map((error) => error.row));
  const job = await deps.imports.createImport({
    tenantId,
    createdByUserId: actorUserId,
    filename,
    rowCount,
    validCount: products.reduce((total, product) => total + product.variants.length, 0),
    invalidCount: invalidRows.size,
    skippedCount: skippedExisting.length,
    payload: { products, skippedExisting } as unknown as Prisma.InputJsonValue,
    errors: errors as unknown as Prisma.InputJsonValue,
    expiresAt: new Date(Date.now() + getEnv().IMPORT_TTL_HOURS * 60 * 60 * 1000),
  });
  await safeAudit(deps.identity, {
    action: 'import.previewed',
    actorUserId,
    tenantId,
    entity: 'ProductImport',
    entityId: job.id,
    ipAddress: ctx.ip,
  });
  return {
    job: {
      id: job.id,
      status: job.status,
      filename: job.filename,
      rowCount: job.rowCount,
      validCount: job.validCount,
      invalidCount: job.invalidCount,
      skippedCount: job.skippedCount,
      expiresAt: job.expiresAt,
      createdAt: job.createdAt,
    },
    rows: products,
    skippedExisting,
    errors,
    truncated,
  };
}

const importPayloadSchema = z.object({
  products: z.array(
    z.object({
      name: z.string(),
      slug: z.string(),
      description: z.string().nullable(),
      brand: z.string().nullable(),
      status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']),
      categoryIds: z.array(z.string()),
      variants: z
        .array(
          z.object({
            name: z.string(),
            sku: z.string(),
            price: z.string(),
            compareAtPrice: z.string().nullable(),
            stock: z.number(),
            lowStockThreshold: z.number().nullable(),
            attributes: z.record(z.string(), z.string()).nullable(),
            position: z.number(),
            isActive: z.boolean(),
          }),
        )
        .min(1),
    }),
  ),
  skippedExisting: z.array(z.string()),
});

export async function confirmImport(
  deps: ImportDeps,
  tenantId: string,
  actorUserId: string,
  importId: string,
  ctx: RequestContext,
) {
  const job = await deps.imports.findImport(tenantId, importId);
  if (!job) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  if (job.status === 'CONFIRMED') {
    throw new AppError(409, 'IMPORT_ALREADY_CONFIRMED', 'La importación ya fue confirmada');
  }
  if (job.status === 'FAILED') {
    throw new AppError(409, 'IMPORT_FAILED', 'La importación falló, subí el archivo de nuevo');
  }
  if (job.status === 'EXPIRED' || job.expiresAt.getTime() <= Date.now()) {
    if (job.status === 'PENDING') {
      await deps.imports.markExpired(job.id);
    }
    throw new AppError(410, 'IMPORT_EXPIRED', 'La importación expiró, subí el archivo de nuevo');
  }
  if (job.invalidCount > 0) {
    throw new AppError(422, 'IMPORT_HAS_ERRORS', 'La importación tiene filas con errores');
  }
  if (job.validCount === 0) {
    throw new AppError(422, 'IMPORT_EMPTY', 'La importación no tiene filas válidas');
  }
  const payload = importPayloadSchema.safeParse(job.payload);
  if (!payload.success) {
    throw new AppError(422, 'IMPORT_INVALID', 'La importación guardada no es válida');
  }
  const graphProducts: InsertProductGraphData[] = payload.data.products.map((product) => ({
    tenantId,
    actorUserId,
    name: product.name,
    slug: product.slug,
    description: product.description,
    brand: product.brand,
    status: product.status,
    categoryIds: product.categoryIds,
    variants: product.variants,
  }));

  let applied: { claimed: true; productIds: string[] } | { claimed: false };
  try {
    applied = await deps.imports.confirmImport(tenantId, job.id, actorUserId, graphProducts);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      // Carrera con un alta manual: rollback total, nada se creó (D27).
      await deps.imports.markFailed(job.id);
      throw new AppError(
        409,
        'IMPORT_CONFLICT',
        'Conflicto con datos creados después de la vista previa',
      );
    }
    throw err;
  }
  if (!applied.claimed) {
    throw new AppError(409, 'IMPORT_CONCURRENT', 'Otra confirmación está en curso o ya terminó');
  }
  const createdVariants = payload.data.products.reduce(
    (total, product) => total + product.variants.length,
    0,
  );
  const movementsCreated = payload.data.products.reduce(
    (total, product) => total + product.variants.filter((variant) => variant.stock > 0).length,
    0,
  );
  const result = {
    createdProducts: applied.productIds.length,
    createdVariants,
    movementsCreated,
    skippedExisting: payload.data.skippedExisting,
  };
  await deps.imports.finalizeImport(job.id, result);
  await safeAudit(deps.identity, {
    action: 'import.confirmed',
    actorUserId,
    tenantId,
    entity: 'ProductImport',
    entityId: job.id,
    ipAddress: ctx.ip,
  });
  return { importId: job.id, result };
}

export async function listImports(deps: ImportDeps, tenantId: string) {
  const imports = await deps.imports.listImports(tenantId, 50);
  return { imports };
}

export async function getImport(deps: ImportDeps, tenantId: string, importId: string) {
  const job = await deps.imports.findImport(tenantId, importId);
  if (!job) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  return { import: job };
}
