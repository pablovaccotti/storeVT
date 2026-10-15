import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

// Carga PROVISORIA de imágenes de prueba (solo desarrollo).
// - Fotos genéricas libres (Unsplash License), NO son fotos de los productos:
//   deben eliminarse antes de producción.
// - Usa el endpoint real POST .../products/:id/images con sesión OWNER.
// - Idempotente: omite productos que ya tengan imágenes.
// - Una foto por categoría (al primer producto), salvo cargadores que
//   comparte la de cables. Sin --apply: solo diagnostica.
const envSchema = z.object({
  API_URL: z.string().default('http://localhost:3001'),
  OWNER_EMAIL: z.string().email().optional(),
  OWNER_PASSWORD: z.string().min(10).max(72).optional(),
  SEED_OWNER_EMAIL: z.string().email().optional(),
  SEED_OWNER_PASSWORD: z.string().min(10).max(72).optional(),
  SEED_TENANT_SLUG: z.string().default('negocio'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Revisá tu .env local.');
  process.exit(2);
}
const env = parsed.data;
const email = env.OWNER_EMAIL ?? env.SEED_OWNER_EMAIL;
const password = env.OWNER_PASSWORD ?? env.SEED_OWNER_PASSWORD;
if (!email || !password) {
  console.error('Faltan OWNER_EMAIL y OWNER_PASSWORD (o SEED_*) en tu .env local.');
  process.exit(2);
}
const apply = process.argv.includes('--apply');
const API = `${env.API_URL.replace(/\/$/, '')}/api/v1`;
const DIR = 'C:\\Users\\pablovt\\AppData\\Local\\Temp\\opencode';

// categoría -> archivo (cargadores comparte la de cables, documentado).
const PLAN: Array<{ category: string; file: string }> = [
  { category: 'auriculares-audio', file: 'dev-auriculares.jpg' },
  { category: 'parlantes-bluetooth', file: 'dev-parlante.jpg' },
  { category: 'cargadores-adaptadores', file: 'dev-cable.jpg' },
  { category: 'cables-conectividad', file: 'dev-cable.jpg' },
  { category: 'fundas-proteccion', file: 'dev-funda.jpg' },
  { category: 'soportes-celulares', file: 'dev-soporte.jpg' },
  { category: 'accesorios-computadoras', file: 'dev-accesorios.jpg' },
  { category: 'perifericos', file: 'dev-perifericos.jpg' },
  { category: 'smartwatch-accesorios', file: 'dev-smartwatch.jpg' },
  { category: 'iluminacion-led', file: 'dev-led.jpg' },
];

async function api(
  path: string,
  ctx: { cookie: string; csrf: string } | null,
  init: RequestInit = {},
) {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (ctx) {
    headers['Cookie'] = ctx.cookie;
    if (init.method && init.method !== 'GET') {
      headers['x-csrf-token'] = ctx.csrf;
    }
  }
  const res = await fetch(`${API}${path}`, { ...init, headers });
  const body = (await res.json().catch(() => null)) as {
    data?: unknown;
    error?: { code?: string; message?: string };
  } | null;
  return { status: res.status, body };
}

async function main() {
  const login = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (login.status !== 200) {
    console.error(`Login falló (HTTP ${login.status}). Verificá credenciales y API.`);
    process.exit(2);
  }
  const setCookies = login.headers.getSetCookie();
  const sid = setCookies.find((c) => c.startsWith('sid='))?.split(';')[0] ?? '';
  const csrf =
    setCookies
      .find((c) => c.startsWith('csrf='))
      ?.split(';')[0]
      ?.slice(5) ?? '';
  if (!sid || !csrf) {
    console.error('Login sin cookies de sesión. Abortado.');
    process.exit(2);
  }
  const base = { cookie: sid, csrf, tenantId: '' };
  const mine = await api('/tenants/mine', base);
  const tenants = (
    mine.body?.data as { tenants?: Array<{ id: string; slug: string; role: string }> }
  )?.tenants;
  const tenant = tenants?.find((t) => t.slug === env.SEED_TENANT_SLUG) ?? tenants?.[0];
  if (!tenant || tenant.role !== 'OWNER') {
    console.error('Sin tenant OWNER asignado. Abortado.');
    process.exit(2);
  }
  const ctx = { cookie: sid, csrf, tenantId: tenant.id };

  // Productos con sus categorías e imágenes actuales (lectura paginada).
  const products: Array<{
    id: string;
    name: string;
    slug: string;
    categories: Array<{ slug?: string; category?: { slug: string } }>;
    images: Array<unknown>;
  }> = [];
  let page = 1;
  for (;;) {
    const res = await api(`/tenants/${ctx.tenantId}/products?page=${page}&pageSize=100`, ctx);
    const data = res.body?.data as {
      items: typeof products;
      pageSize: number;
    };
    products.push(...data.items);
    if (data.items.length < data.pageSize) {
      break;
    }
    page += 1;
  }

  let attached = 0;
  let skipped = 0;
  for (const item of PLAN) {
    const target = products
      .filter((p) => p.categories.some((c) => (c.category ?? c).slug === item.category))
      .sort((a, b) => (a.slug < b.slug ? -1 : 1))[0];
    if (!target) {
      console.log(`[omitido] sin productos en categoría ${item.category}`);
      skipped += 1;
      continue;
    }
    if (target.images.length > 0) {
      console.log(`[omitido] ${target.slug} ya tiene imagen`);
      skipped += 1;
      continue;
    }
    if (!apply) {
      console.log(`[dry-run] Subiría ${item.file} a ${target.slug}`);
      continue;
    }
    const buffer = readFileSync(`${DIR}\\${item.file}`);
    const form = new FormData();
    form.append('image', new Blob([buffer], { type: 'image/jpeg' }), item.file);
    form.append('alt', target.name);
    const res = await api(`/tenants/${ctx.tenantId}/products/${target.id}/images`, ctx, {
      method: 'POST',
      body: form,
    });
    if (res.status !== 201) {
      console.log(`[conflicto] ${target.slug}: HTTP ${res.status}, se omite`);
      skipped += 1;
      continue;
    }
    console.log(`[ok] ${target.slug} <- ${item.file}`);
    attached += 1;
  }
  console.log(`Resumen: adjuntadas ${attached}, omitidas ${skipped}.`);
  if (!apply) {
    console.log('Modo diagnóstico: sin --apply no se escribió nada.');
  }
}

await main();
