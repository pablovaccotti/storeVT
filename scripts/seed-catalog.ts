import 'dotenv/config';
import { z } from 'zod';

// Carga de catálogo de prueba vía API real (Fase 3b/3c), idempotente.
// - Usa el tenant existente (SEED_TENANT_SLUG) y verifica membresía OWNER.
// - Nunca borra ni sobrescribe: slugs/SKUs existentes se omiten e informan.
// - Sin --apply: solo diagnostica (no escribe). Sin imágenes (sin fuente).
// - No ejecuta tests ni migraciones.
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

interface CategoryDef {
  name: string;
  slug: string;
  position: number;
}

interface VariantDef {
  name: string;
  sku: string;
  price: string;
  compareAtPrice?: string;
  stock: number;
  lowStockThreshold?: number;
}

interface ProductDef {
  name: string;
  slug: string;
  description: string;
  categorySlug: string;
  status: 'PUBLISHED';
  variants: VariantDef[];
}

const CATEGORIES: CategoryDef[] = [
  { name: 'Auriculares y audio', slug: 'auriculares-audio', position: 1 },
  { name: 'Parlantes Bluetooth', slug: 'parlantes-bluetooth', position: 2 },
  { name: 'Cargadores y adaptadores', slug: 'cargadores-adaptadores', position: 3 },
  { name: 'Cables y conectividad', slug: 'cables-conectividad', position: 4 },
  { name: 'Fundas y protección', slug: 'fundas-proteccion', position: 5 },
  { name: 'Soportes para celulares', slug: 'soportes-celulares', position: 6 },
  { name: 'Accesorios para computadoras', slug: 'accesorios-computadoras', position: 7 },
  { name: 'Periféricos', slug: 'perifericos', position: 8 },
  { name: 'Smartwatch y accesorios', slug: 'smartwatch-accesorios', position: 9 },
  { name: 'Iluminación LED', slug: 'iluminacion-led', position: 10 },
];

function v(
  name: string,
  sku: string,
  price: string,
  stock: number,
  extra: Partial<VariantDef> = {},
): VariantDef {
  return { name, sku, price, stock, ...extra };
}

function p(
  name: string,
  slug: string,
  description: string,
  categorySlug: string,
  variants: VariantDef[],
): ProductDef {
  return { name, slug, description, categorySlug, status: 'PUBLISHED', variants };
}

const PRODUCTS: ProductDef[] = [
  p(
    'Auriculares Bluetooth compactos',
    'auriculares-bluetooth-compactos',
    'Auriculares inalámbricos compactos con estuche de carga y micrófono integrado.',
    'auriculares-audio',
    [v('Negro', 'AUR-001-N', '18999.00', 12), v('Blanco', 'AUR-001-B', '18999.00', 8)],
  ),
  p(
    'Auriculares con cable y micrófono',
    'auriculares-cable-microfono',
    'Auriculares con cable de 1.2 m, micrófono y control de volumen.',
    'auriculares-audio',
    [v('Único', 'AUR-002', '7499.00', 25)],
  ),
  p(
    'Auriculares deportivos resistentes',
    'auriculares-deportivos',
    'Auriculares deportivos con sujeción ergonómica y resistencia al sudor.',
    'auriculares-audio',
    [v('Único', 'AUR-003', '12999.00', 0, { lowStockThreshold: 5 })],
  ),
  p(
    'Auriculares con cancelación de ruido',
    'auriculares-cancelacion-ruido',
    'Auriculares con cancelación activa de ruido y 30 horas de batería.',
    'auriculares-audio',
    [v('Único', 'AUR-004', '34999.00', 4, { lowStockThreshold: 5, compareAtPrice: '42999.00' })],
  ),
  p(
    'Manos libres Bluetooth para auto',
    'manos-libres-auto',
    'Manos libres Bluetooth con clip para parasol y larga autonomía.',
    'auriculares-audio',
    [v('Único', 'AUR-005', '9999.00', 15)],
  ),
  p(
    'Parlante portátil recargable',
    'parlante-portatil-recargable',
    'Parlante portátil recargable con 12 horas de reproducción y entrada auxiliar.',
    'parlantes-bluetooth',
    [v('Negro', 'PAR-001-N', '24999.00', 10), v('Azul', 'PAR-001-A', '24999.00', 6)],
  ),
  p(
    'Parlante compacto para escritorio',
    'parlante-compacto-escritorio',
    'Parlante compacto ideal para escritorio, conexión Bluetooth y USB.',
    'parlantes-bluetooth',
    [v('Único', 'PAR-002', '13999.00', 18)],
  ),
  p(
    'Parlante con luces y micrófono',
    'parlante-luces-microfono',
    'Parlante con luces, micrófono para karaoke y radio integrada.',
    'parlantes-bluetooth',
    [v('Único', 'PAR-003', '29999.00', 3, { lowStockThreshold: 5, compareAtPrice: '35999.00' })],
  ),
  p(
    'Miniparlante con mosquetón',
    'miniparlante-mosqueton',
    'Miniparlante liviano con mosquetón para llevar a todas partes.',
    'parlantes-bluetooth',
    [v('Único', 'PAR-004', '8999.00', 0, { lowStockThreshold: 5 })],
  ),
  p(
    'Barra de sonido para TV',
    'barra-sonido-tv',
    'Barra de sonido compacta para TV con conexión óptica y Bluetooth.',
    'parlantes-bluetooth',
    [v('Único', 'PAR-005', '54999.00', 5)],
  ),
  p(
    'Cargador USB-C de 20 W',
    'cargador-usb-c-20w',
    'Cargador de pared USB-C de 20 W con carga rápida.',
    'cargadores-adaptadores',
    [v('Único', 'CAR-001', '8999.00', 30)],
  ),
  p(
    'Cargador doble USB 36 W',
    'cargador-doble-usb-36w',
    'Cargador de pared con dos puertos USB y protección contra sobrecarga.',
    'cargadores-adaptadores',
    [v('Único', 'CAR-002', '11999.00', 22)],
  ),
  p(
    'Cargador inalámbrico de mesa',
    'cargador-inalambrico-mesa',
    'Base de carga inalámbrica de 15 W con superficie antideslizante.',
    'cargadores-adaptadores',
    [v('Único', 'CAR-003', '14999.00', 2, { lowStockThreshold: 5 })],
  ),
  p(
    'Adaptador de viaje universal',
    'adaptador-viaje-universal',
    'Adaptador universal de viaje con 4 puertos USB y fusible de repuesto.',
    'cargadores-adaptadores',
    [v('Único', 'CAR-004', '16999.00', 9)],
  ),
  p(
    'Cargador para auto doble USB',
    'cargador-auto-doble-usb',
    'Cargador para encendedor de auto con dos puertos y display de voltaje.',
    'cargadores-adaptadores',
    [v('Único', 'CAR-005', '6999.00', 0, { lowStockThreshold: 5 })],
  ),
  p(
    'Cable USB-C de 1 metro',
    'cable-usb-c-1m',
    'Cable USB-C de 1 metro con carga rápida y datos.',
    'cables-conectividad',
    [v('Negro', 'CAB-001-N', '4999.00', 40), v('Blanco', 'CAB-001-B', '4999.00', 35)],
  ),
  p(
    'Cable USB-C reforzado 2 metros',
    'cable-usb-c-reforzado-2m',
    'Cable trenzado de 2 metros extra resistente para uso intensivo.',
    'cables-conectividad',
    [v('Único', 'CAB-002', '7999.00', 28, { compareAtPrice: '9999.00' })],
  ),
  p(
    'Cable HDMI 4K 1.5 metros',
    'cable-hdmi-4k',
    'Cable HDMI compatible con 4K y conectores bañados en oro.',
    'cables-conectividad',
    [v('Único', 'CAB-003', '8999.00', 16)],
  ),
  p(
    'Adaptador USB-C a HDMI',
    'adaptador-usb-c-hdmi',
    'Adaptador USB-C a HDMI para conectar pantallas externas.',
    'cables-conectividad',
    [v('Único', 'CAB-004', '12999.00', 1, { lowStockThreshold: 5 })],
  ),
  p(
    'Hub USB de 4 puertos',
    'hub-usb-4-puertos',
    'Hub USB con 4 puertos y switches individuales de encendido.',
    'cables-conectividad',
    [v('Único', 'CAB-005', '10999.00', 11)],
  ),
  p(
    'Funda transparente para celular',
    'funda-transparente-celular',
    'Funda transparente antichoque con bordes reforzados.',
    'fundas-proteccion',
    [v('5.5 pulgadas', 'FUN-001-A', '5999.00', 20), v('6.5 pulgadas', 'FUN-001-B', '5999.00', 20)],
  ),
  p(
    'Funda de silicona con cordón',
    'funda-silicona-cordon',
    'Funda de silicona suave con cordón ajustable para colgar.',
    'fundas-proteccion',
    [v('Único', 'FUN-002', '6499.00', 14)],
  ),
  p(
    'Funda billetera con tarjetero',
    'funda-billetera-tarjetero',
    'Funda tipo billetera con espacio para tarjetas y cierre magnético.',
    'fundas-proteccion',
    [v('Único', 'FUN-003', '7999.00', 0, { lowStockThreshold: 5 })],
  ),
  p(
    'Vidrio templado protector',
    'vidrio-templado-protector',
    'Vidrio templado 9H con kit de instalación y paño de limpieza.',
    'fundas-proteccion',
    [v('Único', 'FUN-004', '4999.00', 50)],
  ),
  p(
    'Funda sumergible para agua',
    'funda-sumergible-agua',
    'Funda sumergible para usar el celular en la pileta o la playa.',
    'fundas-proteccion',
    [v('Único', 'FUN-005', '5999.00', 7)],
  ),
  p(
    'Soporte ajustable para escritorio',
    'soporte-ajustable-escritorio',
    'Soporte de aluminio ajustable para celular y tablet en escritorio.',
    'soportes-celulares',
    [v('Único', 'SOP-001', '8999.00', 13)],
  ),
  p(
    'Soporte flexible con brazo',
    'soporte-flexible-brazo',
    'Soporte con brazo flexible para cama o escritorio, giro 360 grados.',
    'soportes-celulares',
    [v('Único', 'SOP-002', '10999.00', 8)],
  ),
  p(
    'Soporte magnético para auto',
    'soporte-magnetico-auto',
    'Soporte magnético para rejilla de ventilación del auto.',
    'soportes-celulares',
    [v('Único', 'SOP-003', '7499.00', 0, { lowStockThreshold: 5 })],
  ),
  p(
    'Trípode flexible universal',
    'tripode-flexible-universal',
    'Trípode de patas flexibles con soporte para celular y control remoto.',
    'soportes-celulares',
    [v('Único', 'SOP-004', '9999.00', 6)],
  ),
  p(
    'Soporte de pared adhesivo',
    'soporte-pared-adhesivo',
    'Soporte adhesivo de pared reutilizable para cocina o baño.',
    'soportes-celulares',
    [v('Único', 'SOP-005', '5499.00', 21)],
  ),
  p(
    'Mouse inalámbrico',
    'mouse-inalambrico',
    'Mouse inalámbrico ergonómico con receptor USB y 18 meses de batería.',
    'perifericos',
    [v('Negro', 'PER-001-N', '9499.00', 17), v('Gris', 'PER-001-G', '9499.00', 9)],
  ),
  p(
    'Teclado compacto USB',
    'teclado-compacto-usb',
    'Teclado compacto con cable USB y teclas silenciosas en español.',
    'accesorios-computadoras',
    [v('Único', 'ACC-001', '14999.00', 12)],
  ),
  p(
    'Mouse pad con apoyamuñeca',
    'mouse-pad-apoyamuneca',
    'Mouse pad amplio con apoyamuñeca de gel y base antideslizante.',
    'accesorios-computadoras',
    [v('Único', 'ACC-002', '6499.00', 19)],
  ),
  p(
    'Luz LED USB para escritorio',
    'luz-led-usb-escritorio',
    'Luz LED USB flexible con 3 temperaturas de color para escritorio.',
    'iluminacion-led',
    [v('Único', 'LED-001', '5999.00', 26)],
  ),
  p(
    'Teclado inalámbrico compacto',
    'teclado-inalambrico-compacto',
    'Teclado inalámbrico compacto con conexión dual Bluetooth y USB.',
    'perifericos',
    [v('Único', 'PER-002', '19999.00', 7)],
  ),
  p(
    'Auriculares con micrófono para PC',
    'auriculares-microfono-pc',
    'Auriculares con micrófono regulable para videollamadas y oficina.',
    'perifericos',
    [v('Único', 'PER-003', '15999.00', 0, { lowStockThreshold: 5 })],
  ),
  p(
    'Webcam HD con micrófono',
    'webcam-hd-microfono',
    'Webcam HD 1080p con micrófono y tapa de privacidad.',
    'perifericos',
    [v('Único', 'PER-004', '22999.00', 4, { lowStockThreshold: 5 })],
  ),
  p(
    'Parlante USB para computadora',
    'parlante-usb-computadora',
    'Parlante USB compacto alimentado por la computadora.',
    'perifericos',
    [v('Único', 'PER-005', '11999.00', 15)],
  ),
  p(
    'Hub USB-C 6 en 1',
    'hub-usb-c-6-en-1',
    'Hub USB-C con HDMI, 3 USB, lector de tarjetas y carga rápida.',
    'accesorios-computadoras',
    [v('Único', 'ACC-003', '27999.00', 6, { compareAtPrice: '32999.00' })],
  ),
  p(
    'Soporte para notebook con cooler',
    'soporte-notebook-cooler',
    'Soporte para notebook con cooler silencioso y altura regulable.',
    'accesorios-computadoras',
    [v('Único', 'ACC-004', '18999.00', 2, { lowStockThreshold: 5 })],
  ),
  p(
    'Lápiz óptico universal',
    'lapiz-optico-universal',
    'Lápiz óptico universal para pantallas táctiles con punta de repuesto.',
    'accesorios-computadoras',
    [v('Único', 'ACC-005', '7999.00', 23)],
  ),
  p(
    'Smartwatch con pulsómetro',
    'smartwatch-pulsometro',
    'Reloj inteligente con pulsómetro, podómetro y notificaciones.',
    'smartwatch-accesorios',
    [
      v('Negro', 'SMA-001-N', '29999.00', 8, { compareAtPrice: '36999.00' }),
      v('Rosa', 'SMA-001-R', '29999.00', 5),
    ],
  ),
  p(
    'Correa extra para smartwatch',
    'correa-extra-smartwatch',
    'Correa de silicona de repuesto en varios colores.',
    'smartwatch-accesorios',
    [
      v('Negro', 'SMA-002-N', '4999.00', 30),
      v('Azul', 'SMA-002-A', '4999.00', 0, { lowStockThreshold: 5 }),
    ],
  ),
  p(
    'Cargador magnético para smartwatch',
    'cargador-magnetico-smartwatch',
    'Cable de carga magnética USB compatible con carga rápida.',
    'smartwatch-accesorios',
    [v('Único', 'SMA-003', '6999.00', 17)],
  ),
  p(
    'Protector de pantalla smartwatch',
    'protector-pantalla-smartwatch',
    'Pack de 3 protectores flexibles para pantalla de smartwatch.',
    'smartwatch-accesorios',
    [v('Único', 'SMA-004', '3999.00', 44)],
  ),
  p(
    'Auriculares deportivos Bluetooth',
    'auriculares-deportivos-bt',
    'Auriculares Bluetooth deportivos con gancho y estuche de carga.',
    'smartwatch-accesorios',
    [v('Único', 'SMA-005', '15999.00', 3, { lowStockThreshold: 5 })],
  ),
  p(
    'Tira LED RGB 5 metros',
    'tira-led-rgb-5m',
    'Tira LED RGB de 5 metros con control remoto y fuente incluida.',
    'iluminacion-led',
    [v('Único', 'LED-002', '12999.00', 14, { compareAtPrice: '15999.00' })],
  ),
  p(
    'Lámpara LED de escritorio',
    'lampara-led-escritorio',
    'Lámpara LED de escritorio con brazo articulado y 5 niveles de luz.',
    'iluminacion-led',
    [
      v('Blanca', 'LED-003-B', '16999.00', 9),
      v('Negra', 'LED-003-N', '16999.00', 4, { lowStockThreshold: 5 }),
    ],
  ),
  p(
    'Velador LED táctil',
    'velador-led-tactil',
    'Velador LED táctil con 3 intensidades y puerto USB de carga.',
    'iluminacion-led',
    [v('Único', 'LED-004', '13999.00', 0, { lowStockThreshold: 5 })],
  ),
  p(
    'Foco LED inteligente WiFi',
    'foco-led-inteligente-wifi',
    'Foco LED inteligente con WiFi, colores y control por app.',
    'iluminacion-led',
    [v('Único', 'LED-005', '9999.00', 20)],
  ),
];

interface ApiCtx {
  cookie: string;
  csrf: string;
  tenantId: string;
}

async function api(path: string, ctx: ApiCtx | null, init: RequestInit = {}) {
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
  // 1. Login y tenant (solo lectura de identidad + verificación de rol).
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
  const baseCtx = { cookie: sid, csrf, tenantId: '' };
  const mine = await api('/tenants/mine', baseCtx);
  const tenants = (
    mine.body?.data as { tenants?: Array<{ id: string; slug: string; role: string }> }
  )?.tenants;
  const tenant = tenants?.find((t) => t.slug === env.SEED_TENANT_SLUG) ?? tenants?.[0];
  if (!tenant) {
    console.error('Sin tenant asignado. Abortado.');
    process.exit(2);
  }
  if (tenant.role !== 'OWNER') {
    console.error(`El usuario no es OWNER (rol ${tenant.role}). Abortado.`);
    process.exit(2);
  }
  const ctx: ApiCtx = { ...baseCtx, tenantId: tenant.id };
  console.log(`Tenant verificado: slug del tenant, rol ${tenant.role}.`);

  // 2. Categorías existentes (lectura) y creación de faltantes.
  const existingCats = (await api(`/tenants/${ctx.tenantId}/categories`, ctx)).body?.data as {
    categories: Array<{ id: string; slug: string }>;
  };
  const catIds = new Map(existingCats.categories.map((c) => [c.slug, c.id]));
  let createdCats = 0;
  for (const cat of CATEGORIES) {
    if (catIds.has(cat.slug)) {
      continue;
    }
    if (!apply) {
      console.log(`[dry-run] Crearía categoría: ${cat.name}`);
      catIds.set(cat.slug, 'dry-run');
      continue;
    }
    const res = await api(`/tenants/${ctx.tenantId}/categories`, ctx, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: cat.name, slug: cat.slug, position: cat.position }),
    });
    if (res.status !== 201) {
      console.error(`Categoría ${cat.slug}: HTTP ${res.status}, se omite.`);
      continue;
    }
    catIds.set(cat.slug, (res.body?.data as { category: { id: string } }).category.id);
    createdCats += 1;
  }

  // 3. Productos existentes (lectura paginada) para idempotencia.
  const existingSlugs = new Set<string>();
  const existingSkus = new Set<string>();
  let page = 1;
  for (;;) {
    const res = await api(`/tenants/${ctx.tenantId}/products?page=${page}&pageSize=100`, ctx);
    const data = res.body?.data as {
      items: Array<{ slug: string; variants: Array<{ sku: string }> }>;
      total: number;
      page: number;
      pageSize: number;
    };
    for (const item of data.items) {
      existingSlugs.add(item.slug);
      for (const v of item.variants) {
        existingSkus.add(v.sku);
      }
    }
    if (data.items.length < data.pageSize) {
      break;
    }
    page += 1;
  }

  let created = 0;
  let skipped = 0;
  const conflicts: string[] = [];
  for (const product of PRODUCTS) {
    if (existingSlugs.has(product.slug)) {
      console.log(`[omitido] slug existente: ${product.slug}`);
      skipped += 1;
      continue;
    }
    const takenSku = product.variants.find((v) => existingSkus.has(v.sku));
    if (takenSku) {
      console.log(`[conflicto] SKU existente ${takenSku.sku}, se omite ${product.slug}`);
      conflicts.push(`${product.slug} (SKU ${takenSku.sku})`);
      skipped += 1;
      continue;
    }
    const categoryId = catIds.get(product.categorySlug);
    if (!categoryId) {
      console.log(
        `[conflicto] categoría inexistente ${product.categorySlug}, se omite ${product.slug}`,
      );
      conflicts.push(`${product.slug} (categoría ${product.categorySlug})`);
      skipped += 1;
      continue;
    }
    if (!apply) {
      console.log(
        `[dry-run] Crearía producto: ${product.slug} (${product.variants.length} variantes)`,
      );
      continue;
    }
    const res = await api(`/tenants/${ctx.tenantId}/products`, ctx, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: product.name,
        slug: product.slug,
        description: product.description,
        brand: 'Genérica',
        status: product.status,
        categoryIds: [categoryId],
        variants: product.variants.map((v, i) => ({
          name: v.name,
          sku: v.sku,
          price: v.price,
          ...(v.compareAtPrice ? { compareAtPrice: v.compareAtPrice } : {}),
          stock: v.stock,
          ...(v.lowStockThreshold !== undefined ? { lowStockThreshold: v.lowStockThreshold } : {}),
          position: i,
        })),
      }),
    });
    if (res.status !== 201) {
      console.log(
        `[conflicto] ${product.slug}: HTTP ${res.status} ${(res.body?.error as { code?: string } | undefined)?.code ?? ''}, se omite`,
      );
      conflicts.push(`${product.slug} (HTTP ${res.status})`);
      skipped += 1;
      continue;
    }
    created += 1;
    existingSlugs.add(product.slug);
    for (const v of product.variants) {
      existingSkus.add(v.sku);
    }
  }

  console.log(
    `Resumen: categorías creadas ${createdCats}, productos creados ${created}, omitidos ${skipped}.`,
  );
  if (conflicts.length > 0) {
    console.log(`Conflictos (${conflicts.length}): ${conflicts.join('; ')}`);
  }
  if (!apply) {
    console.log('Modo diagnóstico: sin --apply no se escribió nada.');
  }
}

await main();
