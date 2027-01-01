import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';

// Representación canónica del contenido real del carrito para vincular una
// cotización manual (Zona 4) a la compra que la originó. Se construye siempre
// desde PostgreSQL; nunca se acepta un hash o snapshot enviado por el cliente.
export interface CanonicalCartLine {
  productId: string;
  variantId: string;
  quantity: number;
  unitPrice: string | null;
  productStatus: string;
  variantActive: boolean;
  weightGrams: number | null;
  heightMm: number | null;
  widthMm: number | null;
  depthMm: number | null;
  specialHandling: string | null;
}

export interface CanonicalCartSnapshot {
  version: 1;
  tenantId: string;
  storeId: string;
  cartId: string;
  currency: string;
  cartStatus: string;
  lines: CanonicalCartLine[];
}

export interface CartSnapshotSource {
  id: string;
  tenantId: string;
  storeId: string;
  currency: string;
  status: string;
}

type SnapshotDb = Prisma.TransactionClient | PrismaClient;

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function priceOf(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const numeric = Number(value.toString());
  return Number.isFinite(numeric) ? numeric.toFixed(2) : null;
}

// JSON con claves ordenadas recursivamente: estable frente al orden de
// propiedades de JSONB y de los objetos construidos en memoria.
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value ?? null);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

export function cartSnapshotFingerprint(snapshot: CanonicalCartSnapshot): string {
  return createHash('sha256').update(canonicalJson(snapshot), 'utf8').digest('hex');
}

export async function buildCanonicalCartSnapshot(
  db: SnapshotDb,
  cart: CartSnapshotSource,
): Promise<CanonicalCartSnapshot> {
  const items = await db.cartItem.findMany({
    where: { cartId: cart.id },
    orderBy: [{ variantId: 'asc' }, { productId: 'asc' }],
    select: { productId: true, variantId: true, quantity: true },
  });
  const variantIds = [...new Set(items.map((item) => item.variantId))].sort();
  const variants =
    variantIds.length === 0
      ? []
      : await db.productVariant.findMany({
          where: { tenantId: cart.tenantId, id: { in: variantIds } },
          select: {
            id: true,
            productId: true,
            price: true,
            isActive: true,
            product: {
              select: {
                status: true,
                weightGrams: true,
                heightMm: true,
                widthMm: true,
                depthMm: true,
                specialHandling: true,
              },
            },
          },
        });
  const byVariant = new Map(variants.map((variant) => [variant.id, variant]));
  const lines: CanonicalCartLine[] = items.map((item) => {
    const variant = byVariant.get(item.variantId);
    if (!variant) {
      return {
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
        unitPrice: null,
        productStatus: 'MISSING',
        variantActive: false,
        weightGrams: null,
        heightMm: null,
        widthMm: null,
        depthMm: null,
        specialHandling: null,
      };
    }
    const product = variant.product as unknown as Record<string, unknown>;
    return {
      productId: variant.productId,
      variantId: variant.id,
      quantity: item.quantity,
      unitPrice: priceOf(variant.price),
      productStatus: stringOrNull(product['status']) ?? 'UNKNOWN',
      variantActive: variant.isActive === true,
      weightGrams: numberOrNull(product['weightGrams']),
      heightMm: numberOrNull(product['heightMm']),
      widthMm: numberOrNull(product['widthMm']),
      depthMm: numberOrNull(product['depthMm']),
      specialHandling: stringOrNull(product['specialHandling']),
    };
  });
  return {
    version: 1,
    tenantId: cart.tenantId,
    storeId: cart.storeId,
    cartId: cart.id,
    currency: cart.currency,
    cartStatus: cart.status,
    lines,
  };
}

// Compara el snapshot persistido en la cotización contra el snapshot actual
// del carrito autoritativo. También valida que el hash guardado corresponda al
// snapshot guardado (integridad interna) y que ambos fingerprints coincidan.
export function cartSnapshotMatchesRow(
  row: { cartSnapshotJson: Prisma.JsonValue | null; cartFingerprint: string | null },
  current: CanonicalCartSnapshot,
): boolean {
  if (!row.cartFingerprint || row.cartSnapshotJson === null || row.cartSnapshotJson === undefined) {
    return false;
  }
  if (!row.cartSnapshotJson || typeof row.cartSnapshotJson !== 'object') {
    return false;
  }
  const stored = row.cartSnapshotJson as unknown as CanonicalCartSnapshot;
  if (stored.version !== 1) return false;
  let storedFingerprint: string;
  try {
    storedFingerprint = cartSnapshotFingerprint(stored);
  } catch {
    return false;
  }
  if (storedFingerprint !== row.cartFingerprint) return false;
  return storedFingerprint === cartSnapshotFingerprint(current);
}

// Bloquea la fila del carrito dentro de la transacción. El orden canónico es
// (advisory de recuperación cuando corresponde) → Cart → CheckoutSession →
// Quote/NotificationLog/AbandonToken. La fusión de invitado bloquea ambos
// carritos ordenados por id antes de sus sesiones.
export async function lockCartRow(tx: Prisma.TransactionClient, cartId: string): Promise<void> {
  await tx.$queryRaw`
    SELECT "id" FROM "carts" WHERE "id" = ${cartId} FOR UPDATE
  `;
}
