import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { getPrisma } from '../src/lib/prisma.js';
import {
  authedHeaders,
  cleanCatalogTables,
  cleanIdentityTables,
  parseCookies,
  requireTestDb,
  uniqueEmail,
  uniqueTestSlug,
} from './helpers.js';

const app = createApp();
const PASSWORD = 'contraseña-segura-123';
const HEADER =
  'product_name,product_slug,description,brand,status,categories,variant_name,variant_sku,price,compare_at_price,stock,low_stock_threshold,variant_attributes';

const ROW_A1 =
  'Ventilador Turbo,ventilador-turbo,Ventilador de pie,Nacional,DRAFT,clima,Blanco 110V,VT-B-001,1500.00,1800.00,10,2,voltaje=110';
const ROW_A2 =
  'Ventilador Turbo,ventilador-turbo,Ventilador de pie,Nacional,DRAFT,clima,Negro 220V,VT-N-001,1600.00,,5,,';
const ROW_B =
  'Pava Eléctrica,pava-electrica,Pava 1.7 L,Andina,PUBLISHED,cocina,Única,PV-001,900.00,,,,';

function csv(...rows: string[]): Buffer {
  return Buffer.from([HEADER, ...rows].join('\n'), 'utf-8');
}

interface TenantRef {
  id: string;
  cookies: Record<string, string>;
}

async function registerCookies(email: string): Promise<Record<string, string>> {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password: PASSWORD })
    .expect(201);
  return parseCookies(res);
}

async function setupTenant(ownerEmail: string, slug: string): Promise<TenantRef> {
  const cookies = await registerCookies(ownerEmail);
  const res = await request(app)
    .post('/api/v1/tenants')
    .set(authedHeaders(cookies, true))
    .send({ name: `Comercio ${slug}`, slug: uniqueTestSlug(slug) })
    .expect(201);
  return { id: res.body.data.tenant.id as string, cookies };
}

async function setupCategory(tenant: TenantRef, name: string, slug: string): Promise<string> {
  const res = await request(app)
    .post(`/api/v1/tenants/${tenant.id}/categories`)
    .set(authedHeaders(tenant.cookies, true))
    .send({ name, slug })
    .expect(201);
  return res.body.data.category.id as string;
}

async function preview(tenant: TenantRef, file: Buffer, filename = 'lista.csv', expected = 201) {
  return request(app)
    .post(`/api/v1/tenants/${tenant.id}/imports/preview`)
    .set(authedHeaders(tenant.cookies, true))
    .attach('file', file, { filename, contentType: 'text/csv' })
    .expect(expected);
}

async function confirm(tenant: TenantRef, importId: string, expected = 200) {
  return request(app)
    .post(`/api/v1/tenants/${tenant.id}/imports/${importId}/confirm`)
    .set(authedHeaders(tenant.cookies, true))
    .send({})
    .expect(expected);
}

async function productCount(tenantId: string): Promise<number> {
  const db = getPrisma();
  if (!db) {
    throw new Error('Sin conexión a la base de datos');
  }
  return db.product.count({ where: { tenantId } });
}

async function movementSum(tenantId: string, sku: string): Promise<number> {
  const db = getPrisma();
  if (!db) {
    throw new Error('Sin conexión a la base de datos');
  }
  const variant = await db.productVariant.findFirst({ where: { tenantId, sku } });
  if (!variant) {
    throw new Error(`Variante inexistente: ${sku}`);
  }
  const agg = await db.inventoryMovement.aggregate({
    where: { tenantId, variantId: variant.id },
    _sum: { quantity: true },
  });
  return agg._sum.quantity ?? 0;
}

let tenantA: TenantRef;
let tenantB: TenantRef;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  tenantA = await setupTenant(uniqueEmail('imp-a'), 'imp-a');
  tenantB = await setupTenant(uniqueEmail('imp-b'), 'imp-b');
});

beforeEach(async () => {
  await cleanCatalogTables();
});

describe('vista previa', () => {
  it('valida un CSV correcto sin persistir nada', async () => {
    await setupCategory(tenantA, 'Clima', 'clima');
    await setupCategory(tenantA, 'Cocina', 'cocina');
    const before = await productCount(tenantA.id);
    const res = await preview(tenantA, csv(ROW_A1, ROW_A2, ROW_B));
    expect(res.body.data.job).toMatchObject({
      rowCount: 3,
      validCount: 3,
      invalidCount: 0,
      skippedCount: 0,
    });
    expect(res.body.data.rows).toHaveLength(2);
    expect(res.body.data.errors).toHaveLength(0);
    // La vista previa no altera productos ni inventario.
    expect(await productCount(tenantA.id)).toBe(before);
  });

  it('rechaza archivo vacío, mal formado y extensión inválida', async () => {
    const empty = await preview(tenantA, Buffer.from('', 'utf-8'), 'vacio.csv', 400);
    expect(empty.body.error.code).toBe('EMPTY_FILE');
    const malformed = await preview(
      tenantA,
      Buffer.from(`${HEADER}\n"sin cerrar,otra`, 'utf-8'),
      'mal.csv',
      400,
    );
    expect(malformed.body.error.code).toBe('CSV_MALFORMED');
    const wrongExt = await preview(tenantA, csv(ROW_A1), 'lista.txt', 400);
    expect(wrongExt.body.error.code).toBe('INVALID_FILE_TYPE');
    const noFile = await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/imports/preview`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({})
      .expect(400);
    expect(noFile.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rechaza cabeceras faltantes, duplicadas y desconocidas', async () => {
    const missing = HEADER.split(',').slice(0, 12).join(',');
    const resMissing = await preview(
      tenantA,
      Buffer.from(`${missing}\n${ROW_A1}`, 'utf-8'),
      'a.csv',
      400,
    );
    expect(resMissing.body.error.code).toBe('INVALID_HEADERS');
    const dup = `${HEADER},price`;
    const resDup = await preview(
      tenantA,
      Buffer.from(`${dup}\n${ROW_A1},1`, 'utf-8'),
      'b.csv',
      400,
    );
    expect(resDup.body.error.code).toBe('INVALID_HEADERS');
    const extra = `${HEADER}, invented_column`;
    const resExtra = await preview(
      tenantA,
      Buffer.from(`${extra}\n${ROW_A1},x`, 'utf-8'),
      'c.csv',
      400,
    );
    expect(resExtra.body.error.code).toBe('INVALID_HEADERS');
  });

  it('informa errores por fila y columna (campos, precios, fórmulas)', async () => {
    const badPrice = ROW_A1.replace(',1500.00,', ',-20,');
    const formula = ROW_A1.replace('Ventilador Turbo', '=HYPERLINKmalicioso').replace(
      ',VT-B-001,',
      ',VT-F-001,',
    );
    const res = await preview(tenantA, csv(badPrice, formula));
    expect(res.body.data.job.invalidCount).toBe(2);
    const byRow = new Map(res.body.data.errors.map((e: { row: number }) => [e.row, e]));
    expect(byRow.get(2)).toMatchObject({ row: 2, column: 'price' });
    expect(byRow.get(3)).toMatchObject({ row: 3, column: 'product_name' });
  });

  it('detecta SKU duplicado en el archivo y SKU existente en la base', async () => {
    await setupCategory(tenantA, 'Clima', 'clima');
    const dup = await preview(tenantA, csv(ROW_A1, ROW_A1));
    expect(dup.body.data.job.invalidCount).toBe(1);
    expect(dup.body.data.errors.some((e: { code: string }) => e.code === 'SKU_DUPLICATE')).toBe(
      true,
    );
    // SKU existente en base vía alta manual.
    await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/products`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({
        name: 'Manual',
        slug: 'manual-1',
        variants: [{ name: 'U', sku: 'VT-B-001', price: '10.00', stock: 0 }],
      })
      .expect(201);
    const taken = await preview(tenantA, csv(ROW_A1));
    expect(taken.body.data.errors.some((e: { code: string }) => e.code === 'SKU_TAKEN')).toBe(true);
  });

  it('marca existentes como omitidos y exige categorías del tenant', async () => {
    await setupCategory(tenantA, 'Clima', 'clima');
    await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/products`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({
        name: 'Ventilador Turbo',
        slug: 'ventilador-turbo',
        variants: [{ name: 'Vieja', sku: 'VT-OLD', price: '10.00', stock: 0 }],
      })
      .expect(201);
    const res = await preview(tenantA, csv(ROW_A1, ROW_B));
    expect(res.body.data.job.skippedCount).toBe(1);
    expect(res.body.data.skippedExisting).toContain('ventilador-turbo');
    expect(
      res.body.data.errors.some(
        (e: { code: string; column: string }) =>
          e.code === 'UNKNOWN_CATEGORY' && e.column === 'categories',
      ),
    ).toBe(true);
    // Categoría de otro tenant tampoco vale (con slug nuevo para no ser omitido).
    await setupCategory(tenantB, 'Ajena', 'ajena');
    const foreignRow = ROW_A1.replace(',clima,', ',ajena,').replaceAll(
      'ventilador-turbo',
      'ventilador-ajeno',
    );
    const foreign = await preview(tenantA, csv(foreignRow));
    expect(
      foreign.body.data.errors.some((e: { code: string }) => e.code === 'UNKNOWN_CATEGORY'),
    ).toBe(true);
  });

  it('rechaza archivos que superan tamaño y filas', async () => {
    const big = await preview(tenantA, Buffer.alloc(2 * 1024 * 1024 + 1024, 'a'), 'g.csv', 400);
    expect(big.body.error.code).toBe('FILE_TOO_LARGE');
    const manyRows = Array.from(
      { length: 501 },
      (_, i) => `P${i},p-${i},,,DRAFT,,V${i},SKU-${Date.now()}-${i},10.00,,,`,
    );
    const many = await preview(tenantA, csv(...manyRows), 'm.csv', 400);
    expect(many.body.error.code).toBe('TOO_MANY_ROWS');
  });

  it('aplica permisos y aislamiento', async () => {
    const staffEmail = uniqueEmail('empleado');
    const staffRes = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: staffEmail, password: PASSWORD })
      .expect(201);
    const staffCookies = parseCookies(staffRes);
    await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/memberships`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({ email: staffEmail, role: 'STAFF' })
      .expect(201);
    const forbidden = await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/imports/preview`)
      .set(authedHeaders(staffCookies, true))
      .attach('file', csv(ROW_A1), { filename: 'a.csv', contentType: 'text/csv' })
      .expect(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
    const foreign = await request(app)
      .post(`/api/v1/tenants/${tenantB.id}/imports/preview`)
      .set(authedHeaders(tenantA.cookies, true))
      .attach('file', csv(ROW_A1), { filename: 'a.csv', contentType: 'text/csv' })
      .expect(404);
    expect(foreign.body.error.code).toBe('NOT_FOUND');
  });
});

describe('confirmación', () => {
  it('aplica todo en una transacción con movimientos de stock', async () => {
    await setupCategory(tenantA, 'Clima', 'clima');
    await setupCategory(tenantA, 'Cocina', 'cocina');
    const previewed = await preview(tenantA, csv(ROW_A1, ROW_A2, ROW_B));
    const importId = previewed.body.data.job.id as string;
    const confirmed = await confirm(tenantA, importId);
    expect(confirmed.body.data.result).toMatchObject({
      createdProducts: 2,
      createdVariants: 3,
      movementsCreated: 2,
      skippedExisting: [],
    });
    expect(await productCount(tenantA.id)).toBe(2);
    expect(await movementSum(tenantA.id, 'VT-B-001')).toBe(10);
    expect(await movementSum(tenantA.id, 'VT-N-001')).toBe(5);
    const detail = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/imports/${importId}`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(detail.body.data.import.status).toBe('CONFIRMED');
  });

  it('omite existentes y crea el resto', async () => {
    await setupCategory(tenantA, 'Clima', 'clima');
    await setupCategory(tenantA, 'Cocina', 'cocina');
    await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/products`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({
        name: 'Ventilador Turbo',
        slug: 'ventilador-turbo',
        variants: [{ name: 'Vieja', sku: 'VT-OLD', price: '10.00', stock: 0 }],
      })
      .expect(201);
    const previewed = await preview(tenantA, csv(ROW_A1, ROW_B));
    const confirmed = await confirm(tenantA, previewed.body.data.job.id as string);
    expect(confirmed.body.data.result).toMatchObject({
      createdProducts: 1,
      skippedExisting: ['ventilador-turbo'],
    });
    expect(await productCount(tenantA.id)).toBe(2);
  });

  it('bloquea confirmar con errores o vacía (422) sin crear nada', async () => {
    await setupCategory(tenantA, 'Clima', 'clima');
    const badRow = ROW_A1.replace(',1500.00,', ',-5,');
    const previewed = await preview(tenantA, csv(ROW_A1, badRow));
    expect(previewed.body.data.job.invalidCount).toBe(1);
    const blocked = await confirm(tenantA, previewed.body.data.job.id as string, 422);
    expect(blocked.body.error.code).toBe('IMPORT_HAS_ERRORS');
    expect(await productCount(tenantA.id)).toBe(0);
  });

  it('la confirmación repetida falla (409) y la concurrente solo gana una', async () => {
    await setupCategory(tenantA, 'Clima', 'clima');
    const previewed = await preview(tenantA, csv(ROW_A1));
    const importId = previewed.body.data.job.id as string;
    await confirm(tenantA, importId);
    const repeated = await confirm(tenantA, importId, 409);
    expect(repeated.body.error.code).toBe('IMPORT_ALREADY_CONFIRMED');
    expect(await productCount(tenantA.id)).toBe(1);

    const second = await preview(tenantA, csv(ROW_B.replace('cocina', 'clima')));
    const secondId = second.body.data.job.id as string;
    const concurrent = await Promise.all([
      request(app)
        .post(`/api/v1/tenants/${tenantA.id}/imports/${secondId}/confirm`)
        .set(authedHeaders(tenantA.cookies, true))
        .send({}),
      request(app)
        .post(`/api/v1/tenants/${tenantA.id}/imports/${secondId}/confirm`)
        .set(authedHeaders(tenantA.cookies, true))
        .send({}),
    ]);
    const codes = concurrent.map((r) => r.status).sort();
    expect(codes).toEqual([200, 409]);
    expect(await productCount(tenantA.id)).toBe(2);
  });

  it('hace rollback total ante un conflicto posterior a la vista previa', async () => {
    await setupCategory(tenantA, 'Clima', 'clima');
    await setupCategory(tenantA, 'Cocina', 'cocina');
    const previewed = await preview(tenantA, csv(ROW_A1, ROW_B));
    // Alta manual posterior que colisiona con el segundo producto.
    await request(app)
      .post(`/api/v1/tenants/${tenantA.id}/products`)
      .set(authedHeaders(tenantA.cookies, true))
      .send({
        name: 'Pava Eléctrica',
        slug: 'pava-electrica',
        variants: [{ name: 'U', sku: 'PV-OTHER', price: '10.00', stock: 0 }],
      })
      .expect(201);
    const conflicted = await confirm(tenantA, previewed.body.data.job.id as string, 409);
    expect(conflicted.body.error.code).toBe('IMPORT_CONFLICT');
    // Rollback: el primer producto tampoco se creó.
    expect(await productCount(tenantA.id)).toBe(1);
    const detail = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/imports/${previewed.body.data.job.id as string}`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(detail.body.data.import.status).toBe('FAILED');
  });

  it('rechaza confirmar expiradas (410) y ajenas (404)', async () => {
    await setupCategory(tenantA, 'Clima', 'clima');
    const previewed = await preview(tenantA, csv(ROW_A1));
    const importId = previewed.body.data.job.id as string;
    const db = getPrisma();
    if (!db) {
      throw new Error('Sin conexión a la base de datos');
    }
    await db.productImport.update({
      where: { id: importId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await confirm(tenantA, importId, 410);
    expect(expired.body.error.code).toBe('IMPORT_EXPIRED');
    const foreign = await confirm(tenantB, importId, 404);
    expect(foreign.body.error.code).toBe('NOT_FOUND');
  });

  it('lista importaciones del propio comercio', async () => {
    await setupCategory(tenantA, 'Clima', 'clima');
    await preview(tenantA, csv(ROW_A1));
    const listed = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/imports`)
      .set(authedHeaders(tenantA.cookies))
      .expect(200);
    expect(listed.body.data.imports.length).toBeGreaterThanOrEqual(1);
    const other = await request(app)
      .get(`/api/v1/tenants/${tenantA.id}/imports`)
      .set(authedHeaders(tenantB.cookies))
      .expect(404);
    expect(other.body.error.code).toBe('NOT_FOUND');
  });
});
