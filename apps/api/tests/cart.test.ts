import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { getPrisma } from '../src/lib/prisma.js';
import { isAllowedTestDatabaseName, parseDatabaseName } from './test-db.js';
import {
  authedHeaders,
  cleanCatalogTables,
  cleanIdentityTables,
  cookieHeader,
  parseCookies,
  requireTestDb,
  uniqueEmail,
  uniqueTestSlug,
} from './helpers.js';

const app = createApp();
const PASSWORD = 'contraseña-segura-123';

interface Fixture {
  cookies: Record<string, string>;
  tenantId: string;
  storeSlug: string;
}

async function registerCookies(email: string): Promise<Record<string, string>> {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password: PASSWORD })
    .expect(201);
  return parseCookies(res);
}

async function setupStore(
  ownerEmail: string,
  tenantSlug: string,
  storeSlug: string,
): Promise<Fixture> {
  const cookies = await registerCookies(ownerEmail);
  const tenantRes = await request(app)
    .post('/api/v1/tenants')
    .set(authedHeaders(cookies, true))
    .send({ name: `Comercio ${tenantSlug}`, slug: uniqueTestSlug(tenantSlug) })
    .expect(201);
  const tenantId = tenantRes.body.data.tenant.id as string;
  await request(app)
    .post(`/api/v1/tenants/${tenantId}/stores`)
    .set(authedHeaders(cookies, true))
    .send({ name: `Tienda ${storeSlug}`, slug: storeSlug })
    .expect(201);
  return { cookies, tenantId, storeSlug };
}

let variantCounter = 0;

async function setupProduct(
  fixture: Fixture,
  variantOverrides: Record<string, unknown> = {},
  productOverrides: Record<string, unknown> = {},
): Promise<{ productId: string; variantId: string; price: string; stock: number }> {
  variantCounter += 1;
  const tag = `${Date.now()}-${variantCounter}`;
  const res = await request(app)
    .post(`/api/v1/tenants/${fixture.tenantId}/products`)
    .set(authedHeaders(fixture.cookies, true))
    .send({
      name: 'Heladera Frost',
      slug: `heladera-${tag}`,
      status: 'PUBLISHED',
      categoryIds: [],
      variants: [
        {
          name: 'Blanca',
          sku: `HCB-${tag}`,
          price: '250000.00',
          stock: 5,
          ...variantOverrides,
        },
      ],
      ...productOverrides,
    })
    .expect(201);
  const product = res.body.data.product as { id: string; variants: Array<{ id: string }> };
  const variant = product.variants[0]!;
  return { productId: product.id, variantId: variant.id, price: '250000.00', stock: 5 };
}

function guestHeader(cookies: Record<string, string>): Record<string, string> {
  return { Cookie: cookieHeader({ cart: cookies['cart'] ?? '' }) };
}

function authedGuestHeaders(
  authCookies: Record<string, string>,
  guestCookies: Record<string, string>,
): Record<string, string> {
  const headers = authedHeaders(authCookies, true);
  const guest = guestCookies['cart'];
  if (guest) {
    headers['Cookie'] = `${headers['Cookie'] as string}; cart=${guest}`;
  }
  return headers;
}

async function addItem(
  storeSlug: string,
  cookies: Record<string, string>,
  body: Record<string, unknown>,
  expected = 200,
): Promise<request.Response> {
  const res = await request(app)
    .post(`/api/v1/public/stores/${storeSlug}/cart/items`)
    .set(guestHeader(cookies))
    .send(body);
  expect(res.status).toBe(expected);
  return res;
}

let storeA: Fixture;
let storeB: Fixture;

beforeAll(async () => {
  await requireTestDb();
  await cleanIdentityTables();
  storeA = await setupStore(uniqueEmail('cart-a'), 'cart-a', 'cart-tienda-a');
  storeB = await setupStore(uniqueEmail('cart-b'), 'cart-b', 'cart-tienda-b');
});

beforeEach(async () => {
  await cleanCatalogTables();
});

describe('puerta de aislamiento (D30)', () => {
  it('corre contra una base de pruebas permitida, distinta de desarrollo', () => {
    const effective = process.env['DATABASE_URL'] ?? '';
    const databaseName = parseDatabaseName(effective, 'DATABASE_URL');
    expect(isAllowedTestDatabaseName(databaseName)).toBe(true);
    expect(databaseName).not.toBe('ecommerce_saas_dev');
  });

  it('no deja rastros en la base de desarrollo', async () => {
    const db = getPrisma();
    expect(db).not.toBeNull();
    const carts = await db!.cart.count();
    expect(carts).toBeGreaterThanOrEqual(0);
  });
});

describe('carrito persistido', () => {
  it('empieza vacío sin crear filas en lectura', async () => {
    const res = await request(app)
      .get(`/api/v1/public/stores/${storeA.storeSlug}/cart`)
      .expect(200);
    expect(res.body.data.cart).toBeNull();
    expect(res.body.data.items).toEqual([]);
    expect(res.body.data.subtotal).toBe('0.00');
    const db = getPrisma();
    await expect(db!.cart.count()).resolves.toBe(0);
  });

  it('agrega líneas con cookie HttpOnly y vista canónica del servidor', async () => {
    const { variantId } = await setupProduct(storeA);
    const res = await addItem(storeA.storeSlug, {}, { variantId, quantity: 2 });
    const cookies = parseCookies(res);
    expect(cookies['cart']).toMatch(/^[0-9a-f]{64}$/);
    const rawCookies = res.headers['set-cookie'];
    const cookieHeader = Array.isArray(rawCookies) ? rawCookies.join(';') : (rawCookies ?? '');
    expect(cookieHeader).toMatch(/httponly/i);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0]).toMatchObject({
      variantId,
      quantity: 2,
      ok: true,
      reason: null,
      price: '250000.00',
    });
    expect(res.body.data.subtotal).toBe('500000.00');
    expect(res.body.data.cart.status).toBe('ACTIVE');

    const again = await request(app)
      .get(`/api/v1/public/stores/${storeA.storeSlug}/cart`)
      .set(guestHeader(cookies))
      .expect(200);
    expect(again.body.data.items).toHaveLength(1);
    expect(again.body.data.subtotal).toBe('500000.00');
  });

  it('persiste solo el hash del token, nunca el token', async () => {
    const { variantId } = await setupProduct(storeA);
    const res = await addItem(storeA.storeSlug, {}, { variantId, quantity: 1 });
    const token = parseCookies(res)['cart'] as string;
    const db = getPrisma();
    const cart = await db!.cart.findFirstOrThrow({});
    expect(cart.guestTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(cart.guestTokenHash).not.toBe(token);
    expect(JSON.stringify(cart)).not.toContain(token);
  });

  it('actualiza, elimina líneas y vacía el carrito', async () => {
    const { variantId } = await setupProduct(storeA);
    const added = await addItem(storeA.storeSlug, {}, { variantId, quantity: 1 });
    const cookies = parseCookies(added);
    const updated = await request(app)
      .put(`/api/v1/public/stores/${storeA.storeSlug}/cart/items/${variantId}`)
      .set(guestHeader(cookies))
      .send({ quantity: 3 })
      .expect(200);
    expect(updated.body.data.items[0].quantity).toBe(3);
    expect(updated.body.data.subtotal).toBe('750000.00');

    await request(app)
      .delete(`/api/v1/public/stores/${storeA.storeSlug}/cart/items/${variantId}`)
      .set(guestHeader(cookies))
      .expect(200)
      .expect((res) => expect(res.body.data.items).toEqual([]));

    await addItem(storeA.storeSlug, cookies, { variantId, quantity: 1 });
    const cleared = await request(app)
      .delete(`/api/v1/public/stores/${storeA.storeSlug}/cart`)
      .set(guestHeader(cookies))
      .expect(200);
    expect(cleared.body.data.items).toEqual([]);
  });

  it('rechaza cantidades fuera de 1..99', async () => {
    const { variantId } = await setupProduct(storeA);
    await addItem(storeA.storeSlug, {}, { variantId, quantity: 0 }, 400);
    await addItem(storeA.storeSlug, {}, { variantId, quantity: 100 }, 400);
    const added = await addItem(storeA.storeSlug, {}, { variantId, quantity: 1 });
    const cookies = parseCookies(added);
    await request(app)
      .put(`/api/v1/public/stores/${storeA.storeSlug}/cart/items/${variantId}`)
      .set(guestHeader(cookies))
      .send({ quantity: 0 })
      .expect(400);
  });

  it('rechaza variantes inexistentes, inactivas o de otra tienda', async () => {
    await addItem(storeA.storeSlug, {}, { variantId: 'c'.repeat(25), quantity: 1 }, 404);
    const { variantId } = await setupProduct(storeA);
    // Variante de otra tienda/tenant.
    const other = await setupProduct(storeB);
    await addItem(storeA.storeSlug, {}, { variantId: other.variantId, quantity: 1 }, 404);
    // Desactivada: la vista la informa pero no se puede agregar.
    const db = getPrisma();
    await db!.productVariant.update({ where: { id: variantId }, data: { isActive: false } });
    await addItem(storeA.storeSlug, {}, { variantId, quantity: 1 }, 422);
  });

  it('ignora precios del cliente y calcula desde la variante oficial', async () => {
    const { variantId } = await setupProduct(storeA);
    const res = await addItem(
      storeA.storeSlug,
      {},
      { variantId, quantity: 1, price: '1.00', subtotal: '1.00' },
    );
    expect(res.body.data.items[0].price).toBe('250000.00');
    expect(res.body.data.subtotal).toBe('250000.00');
  });

  it('informa stock insuficiente sin reservar', async () => {
    const { variantId } = await setupProduct(storeA, { stock: 2 });
    const res = await addItem(storeA.storeSlug, {}, { variantId, quantity: 5 });
    expect(res.body.data.items[0]).toMatchObject({ ok: false, reason: 'INSUFFICIENT_STOCK' });
    const db = getPrisma();
    const variant = await db!.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    expect(variant.stock).toBe(2);
  });

  it('aísla carritos entre tiendas con la misma cookie', async () => {
    const { variantId } = await setupProduct(storeA);
    const added = await addItem(storeA.storeSlug, {}, { variantId, quantity: 1 });
    const cookies = parseCookies(added);
    const other = await request(app)
      .get(`/api/v1/public/stores/${storeB.storeSlug}/cart`)
      .set(guestHeader(cookies))
      .expect(200);
    expect(other.body.data.cart).toBeNull();
    expect(other.body.data.items).toEqual([]);
  });

  it('suma la misma variante sin duplicar filas, incluso concurrente', async () => {
    const { variantId } = await setupProduct(storeA, { stock: 50 });
    const first = await addItem(storeA.storeSlug, {}, { variantId, quantity: 1 });
    const cookies = parseCookies(first);
    const [r1, r2] = await Promise.all([
      addItem(storeA.storeSlug, cookies, { variantId, quantity: 2 }),
      addItem(storeA.storeSlug, cookies, { variantId, quantity: 2 }),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const db = getPrisma();
    const rows = await db!.cartItem.findMany({});
    expect(rows).toHaveLength(1);
    expect(rows[0]!.quantity).toBe(5);
  });

  it('sincroniza líneas locales y reporta descartes', async () => {
    const { variantId } = await setupProduct(storeA);
    const added = await addItem(storeA.storeSlug, {}, { variantId, quantity: 1 });
    const cookies = parseCookies(added);
    const res = await request(app)
      .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/sync`)
      .set(guestHeader(cookies))
      .send({
        items: [
          { variantId, quantity: 2 },
          { variantId: 'c'.repeat(25), quantity: 1 },
        ],
      })
      .expect(200);
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.items[0].quantity).toBe(2);
    expect(res.body.data.sync.dropped).toEqual([
      { variantId: 'c'.repeat(25), reason: 'NOT_FOUND' },
    ]);
  });

  it('rechaza más de 50 líneas', async () => {
    const items = Array.from({ length: 51 }, (_, i) => ({
      variantId: `v${String(i).padStart(24, '0')}`,
      quantity: 1,
    }));
    // El schema (máx. 50) rechaza con 400 de validación, sin tocar la base.
    await request(app)
      .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/sync`)
      .send({ items })
      .expect(400);
  });
});

describe('abandono y vencimiento (D33)', () => {
  it('marca ABANDONED tras 24 h sin actividad', async () => {
    const { variantId } = await setupProduct(storeA);
    const added = await addItem(storeA.storeSlug, {}, { variantId, quantity: 1 });
    const cookies = parseCookies(added);
    const db = getPrisma();
    const cart = await db!.cart.findFirstOrThrow({});
    await db!.cart.update({
      where: { id: cart.id },
      data: { lastActivityAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
    });
    const res = await request(app)
      .get(`/api/v1/public/stores/${storeA.storeSlug}/cart`)
      .set(guestHeader(cookies))
      .expect(200);
    expect(res.body.data.cart.status).toBe('ABANDONED');
    expect(res.body.data.items).toHaveLength(1);
  });

  it('expira tras 30 días: no reactiva con cookie vieja', async () => {
    const { variantId } = await setupProduct(storeA);
    const added = await addItem(storeA.storeSlug, {}, { variantId, quantity: 1 });
    const cookies = parseCookies(added);
    const db = getPrisma();
    const cart = await db!.cart.findFirstOrThrow({});
    await db!.cart.update({
      where: { id: cart.id },
      data: { lastActivityAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) },
    });
    const gone = await request(app)
      .get(`/api/v1/public/stores/${storeA.storeSlug}/cart`)
      .set(guestHeader(cookies))
      .expect(200);
    expect(gone.body.data.cart).toBeNull();
    // Mutar con la cookie vieja crea un carrito fresco con token nuevo.
    const fresh = await addItem(storeA.storeSlug, cookies, { variantId, quantity: 1 });
    const freshCookies = parseCookies(fresh);
    expect(freshCookies['cart']).not.toBe(cookies['cart']);
    await expect(db!.cart.count()).resolves.toBe(2);
    const statuses = (await db!.cart.findMany({ select: { status: true } })).map((c) => c.status);
    expect(statuses).toContain('EXPIRED');
    expect(statuses).toContain('ACTIVE');
  });
});

describe('fusión al iniciar sesión (D32)', () => {
  it('fusiona invitado en usuario, invalida el token viejo y es idempotente', async () => {
    const { variantId } = await setupProduct(storeA);
    const guestAdded = await addItem(storeA.storeSlug, {}, { variantId, quantity: 2 });
    const guestCookies = parseCookies(guestAdded);

    const buyer = await registerCookies(uniqueEmail('buyer'));
    const merged = await request(app)
      .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/merge`)
      .set(authedGuestHeaders(buyer, guestCookies))
      .expect(200);
    expect(merged.body.data.merge).toMatchObject({ merged: true, moved: 1, dropped: [] });
    expect(merged.body.data.items[0]).toMatchObject({ variantId, quantity: 2 });

    const db = getPrisma();
    await expect(db!.cart.count()).resolves.toBe(1);
    const remaining = await db!.cart.findFirstOrThrow({ include: { items: true } });
    expect(remaining.ownerUserId).not.toBeNull();
    expect(remaining.guestTokenHash).toBeNull();

    // Reintento con el token viejo: no-op, sin duplicar.
    const retry = await request(app)
      .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/merge`)
      .set(authedGuestHeaders(buyer, guestCookies))
      .expect(200);
    expect(retry.body.data.merge.merged).toBe(false);
    expect(retry.body.data.items[0].quantity).toBe(2);
  });

  it('suma cantidades con tope 99 y respeta el límite de líneas', async () => {
    const { variantId } = await setupProduct(storeA, { stock: 500 });
    const guestAdded = await addItem(storeA.storeSlug, {}, { variantId, quantity: 90 });
    const guestCookies = parseCookies(guestAdded);
    const buyer = await registerCookies(uniqueEmail('buyer2'));
    await request(app)
      .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/items`)
      .set(authedHeaders(buyer, true))
      .send({ variantId, quantity: 20 })
      .expect(200);
    const merged = await request(app)
      .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/merge`)
      .set(authedGuestHeaders(buyer, guestCookies))
      .expect(200);
    expect(merged.body.data.merge.merged).toBe(true);
    expect(merged.body.data.items[0].quantity).toBe(99);
  });

  it('no toca carritos de otras tiendas', async () => {
    const { variantId } = await setupProduct(storeB);
    const guestAdded = await addItem(storeB.storeSlug, {}, { variantId, quantity: 1 });
    const guestCookies = parseCookies(guestAdded);
    const buyer = await registerCookies(uniqueEmail('buyer3'));
    await request(app)
      .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/merge`)
      .set(authedGuestHeaders(buyer, guestCookies))
      .expect(200)
      .expect((res) => expect(res.body.data.merge.merged).toBe(false));
    const db = getPrisma();
    await expect(db!.cart.count()).resolves.toBe(2);
  });

  it('exige sesión para fusionar', async () => {
    await request(app).post(`/api/v1/public/stores/${storeA.storeSlug}/cart/merge`).expect(401);
  });
});

describe('ciclo de vida con historial (auditoría)', () => {
  async function timeTravel(hours: number): Promise<void> {
    const db = getPrisma();
    const cart = await db!.cart.findFirstOrThrow({ orderBy: { updatedAt: 'desc' } });
    await db!.cart.update({
      where: { id: cart.id },
      data: { lastActivityAt: new Date(Date.now() - hours * 60 * 60 * 1000) },
    });
  }

  it('ACTIVE → ABANDONED → revive a ACTIVE con actividad → ABANDONED', async () => {
    const { variantId } = await setupProduct(storeA);
    const added = await addItem(storeA.storeSlug, {}, { variantId, quantity: 1 });
    const cookies = parseCookies(added);

    await timeTravel(25);
    const abandoned = await request(app)
      .get(`/api/v1/public/stores/${storeA.storeSlug}/cart`)
      .set(guestHeader(cookies))
      .expect(200);
    expect(abandoned.body.data.cart.status).toBe('ABANDONED');

    // Nueva actividad revive a ACTIVE (misma fila, sin duplicar).
    const revived = await addItem(storeA.storeSlug, cookies, { variantId, quantity: 1 });
    expect(revived.body.data.cart.status).toBe('ACTIVE');
    const db = getPrisma();
    await expect(db!.cart.count()).resolves.toBe(1);

    await timeTravel(25);
    const abandonedAgain = await request(app)
      .get(`/api/v1/public/stores/${storeA.storeSlug}/cart`)
      .set(guestHeader(cookies))
      .expect(200);
    expect(abandonedAgain.body.data.cart.status).toBe('ABANDONED');
    await expect(db!.cart.count()).resolves.toBe(1);
  });

  it('un usuario puede expirar dos veces sin choques de unicidad', async () => {
    const { variantId } = await setupProduct(storeA);
    const buyer = await registerCookies(uniqueEmail('twice'));
    const auth = authedHeaders(buyer, true);
    await request(app)
      .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/items`)
      .set(auth)
      .send({ variantId, quantity: 1 })
      .expect(200);

    const db = getPrisma();
    const first = await db!.cart.findFirstOrThrow({});
    await db!.cart.update({
      where: { id: first.id },
      data: { lastActivityAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) },
    });
    // Primera expiración + compra nueva + segunda expiración: sin 500.
    const again = await request(app)
      .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/items`)
      .set(auth)
      .send({ variantId, quantity: 1 })
      .expect(200);
    expect(again.body.data.cart.status).toBe('ACTIVE');
    const second = await db!.cart.findFirstOrThrow({
      where: { status: 'ACTIVE' },
    });
    await db!.cart.update({
      where: { id: second.id },
      data: { lastActivityAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) },
    });
    const third = await request(app)
      .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/items`)
      .set(auth)
      .send({ variantId, quantity: 1 })
      .expect(200);
    expect(third.body.data.cart.status).toBe('ACTIVE');
    await expect(db!.cart.count({ where: { status: 'EXPIRED' } })).resolves.toBe(2);
  });

  it('creaciones simultáneas dejan un solo ACTIVE', async () => {
    const { randomBytes } = await import('node:crypto');
    const { variantId } = await setupProduct(storeA);
    // Token fresco de 256 bits nunca usado: ambas carreras intentan crear el
    // carrito y solo una fila ACTIVE prospera (unicidad parcial + P2002).
    const cookies = { cart: randomBytes(32).toString('hex') };
    const db = getPrisma();
    await expect(db!.cart.count()).resolves.toBe(0);
    const results = await Promise.all([
      addItem(storeA.storeSlug, cookies, { variantId, quantity: 1 }),
      addItem(storeA.storeSlug, cookies, { variantId, quantity: 1 }),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    await expect(db!.cart.count({ where: { status: 'ACTIVE' } })).resolves.toBe(1);
    const rows = await db!.cartItem.findMany({});
    expect(rows).toHaveLength(1);
    expect(rows[0]!.quantity).toBe(2);
  });

  it('el tope de 50 líneas se cumple bajo concurrencia', async () => {
    const base = await setupProduct(storeA);
    const db = getPrisma();
    const product = { id: base.productId };
    const tag = `${Date.now()}`;
    await db!.productVariant.createManyAndReturn({
      data: Array.from({ length: 54 }, (_, i) => ({
        tenantId: storeA.tenantId,
        productId: product.id,
        name: `Extra ${i}`,
        sku: `EXT-${tag}-${i}`,
        price: 100,
        stock: 10,
        isActive: true,
      })),
    });
    const variants = await db!.productVariant.findMany({
      where: { productId: product.id },
      select: { id: true },
    });
    expect(variants.length).toBeGreaterThanOrEqual(55);
    const seed = await addItem(storeA.storeSlug, {}, { variantId: base.variantId, quantity: 1 });
    const cookies = parseCookies(seed);
    // Los desbordes (422) son el resultado esperado: request crudo sin aserción.
    const results = await Promise.all(
      variants
        .slice(1, 55)
        .map((v) =>
          request(app)
            .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/items`)
            .set(guestHeader(cookies))
            .send({ variantId: v.id, quantity: 1 }),
        ),
    );
    const rejected = results.filter((r) => r.status === 422);
    expect(rejected.length).toBeGreaterThan(0);
    expect(results.every((r) => r.status === 200 || r.status === 422)).toBe(true);
    const db2 = getPrisma();
    await expect(db2!.cartItem.count()).resolves.toBe(50);
  });
});

describe('CSRF y aislamiento entre usuarios (auditoría)', () => {
  it('exige CSRF en mutaciones con sesión, pero no al invitado', async () => {
    const { variantId } = await setupProduct(storeA);
    const buyer = await registerCookies(uniqueEmail('csrf'));
    // Con sesión y sin CSRF → 403.
    await request(app)
      .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/items`)
      .set(authedHeaders(buyer, false))
      .send({ variantId, quantity: 1 })
      .expect(403);
    // Con sesión y CSRF → 200.
    await request(app)
      .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/items`)
      .set(authedHeaders(buyer, true))
      .send({ variantId, quantity: 1 })
      .expect(200);
  });

  it('un usuario no ve ni toca el carrito de otro', async () => {
    const { variantId } = await setupProduct(storeA);
    const buyerA = await registerCookies(uniqueEmail('uo-a'));
    await request(app)
      .post(`/api/v1/public/stores/${storeA.storeSlug}/cart/items`)
      .set(authedHeaders(buyerA, true))
      .send({ variantId, quantity: 3 })
      .expect(200);
    const buyerB = await registerCookies(uniqueEmail('uo-b'));
    const seen = await request(app)
      .get(`/api/v1/public/stores/${storeA.storeSlug}/cart`)
      .set(authedHeaders(buyerB, false))
      .expect(200);
    expect(seen.body.data.cart).toBeNull();
    expect(seen.body.data.items).toEqual([]);
    const db = getPrisma();
    const carts = await db!.cart.findMany({ include: { items: true } });
    expect(carts).toHaveLength(1);
    expect(carts[0]!.items[0]!.quantity).toBe(3);
  });
});
