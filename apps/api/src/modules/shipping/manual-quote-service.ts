import { Prisma } from '@prisma/client';
import type { ManualShippingQuote, ManualShippingQuoteStatus, PrismaClient } from '@prisma/client';
import type {
  AdminManualQuoteInvalidateInput,
  AdminManualQuoteListQuery,
  AdminManualQuoteUpsertInput,
  ManualQuoteStatus,
} from '@tienda-saas/validation';
import { getEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import type { RequestContext } from '../../lib/validation.js';
import type { IdentityRepository } from '../identity/repository.js';
import { hashToken, newSessionToken } from '../identity/tokens.js';
import { lockActiveCheckoutSession } from '../storefront/checkout-session-lock.js';
import {
  georefAddressPatch,
  georefSnapshotOf,
  hasGeorefSelection,
  resolveGeorefSelection,
} from './georef-catalog.js';
import type { AcceptedManualQuote } from '../storefront/shipping-config.service.js';

export const MANUAL_QUOTE_ENTITY = 'ManualShippingQuote';
const ACTIVE_STATUSES: ManualShippingQuoteStatus[] = ['REQUESTED', 'QUOTED', 'ACCEPTED'];
const TOKEN_STATUSES: ManualShippingQuoteStatus[] = ['QUOTED', 'ACCEPTED'];

type QuoteDb = PrismaClient | Prisma.TransactionClient;

interface AuditInput {
  action: string;
  actorUserId?: string | null;
  tenantId: string;
  entityId: string;
  metadata?: Prisma.InputJsonValue;
  ipAddress?: string | null;
}

function writeAudit(client: QuoteDb, input: AuditInput) {
  return client.auditLog.create({
    data: {
      action: input.action,
      actorUserId: input.actorUserId ?? null,
      tenantId: input.tenantId,
      entity: MANUAL_QUOTE_ENTITY,
      entityId: input.entityId,
      metadata: input.metadata,
      ipAddress: input.ipAddress ?? null,
    },
  });
}

export function newManualQuoteToken(): string {
  return newSessionToken();
}

export function hashManualQuoteToken(token: string): string {
  return hashToken(token);
}

export function buildManualQuoteUrl(token: string): string {
  const base = getEnv().STOREFRONT_PUBLIC_URL.replace(/\/+$/, '');
  // El token viaja en el fragmento: no llega al servidor del storefront ni a
  // logs de acceso. Solo se muestra una vez al crearlo/rotarlo.
  return `${base}/checkout#quote=${token}`;
}

export function normalizeManualQuoteAmount(value: string): string {
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) {
    throw new AppError(400, 'VALIDATION_ERROR', 'El importe debe ser un monto ARS válido');
  }
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(2, '0'));
  const cents = whole * 100 + fraction;
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'El importe debe ser mayor a cero');
  }
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

function amountOf(row: Pick<ManualShippingQuote, 'amount'>): string | null {
  return row.amount === null ? null : Number(row.amount.toString()).toFixed(2);
}

export function manualQuoteDestinationMatches(a: unknown, b: unknown): boolean {
  if (!a || typeof a !== 'object' || !b || typeof b !== 'object') {
    return false;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = [
    'provinceId',
    'municipalityId',
    'localityId',
    'city',
    'province',
    'postalCode',
    'street',
    'number',
    'floor',
    'notes',
  ];
  return keys.every((key) => {
    const l = left[key] ?? null;
    const r = right[key] ?? null;
    if (key === 'notes') return true;
    return l === r;
  });
}

// Destino canónico Zona 4 a partir de la dirección persistida del checkout.
// Resuelve nombres oficiales en servidor; si no hay IDs válidos o no es Z4,
// devuelve null.
export function canonicalZ4Destination(address: unknown): Record<string, unknown> | null {
  if (!address || typeof address !== 'object') return null;
  const raw = address as Record<string, unknown>;
  const ids = {
    provinceId: typeof raw['provinceId'] === 'string' ? raw['provinceId'] : null,
    municipalityId: typeof raw['municipalityId'] === 'string' ? raw['municipalityId'] : null,
    localityId: typeof raw['localityId'] === 'string' ? raw['localityId'] : null,
  };
  if (!hasGeorefSelection(ids)) return null;
  const resolved = resolveGeorefSelection(ids);
  if (!resolved || resolved.zone !== 'ZONA_4') return null;
  return { ...raw, ...georefAddressPatch(resolved) };
}

export function serializeManualQuote(row: ManualShippingQuote) {
  const destination =
    row.destinationJson && typeof row.destinationJson === 'object'
      ? (row.destinationJson as Record<string, unknown>)
      : {};
  const resolved = hasGeorefSelection(destination)
    ? resolveGeorefSelection({
        provinceId:
          typeof destination['provinceId'] === 'string' ? destination['provinceId'] : null,
        municipalityId:
          typeof destination['municipalityId'] === 'string' ? destination['municipalityId'] : null,
        localityId:
          typeof destination['localityId'] === 'string' ? destination['localityId'] : null,
      })
    : null;
  return {
    id: row.id,
    status: row.status,
    amount: amountOf(row),
    currency: row.currency,
    destination: row.destinationJson,
    georef: resolved ? georefSnapshotOf(resolved) : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    quotedAt: row.quotedAt ? row.quotedAt.toISOString() : null,
    acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
    consumedAt: row.consumedAt ? row.consumedAt.toISOString() : null,
    expiredAt: row.expiredAt ? row.expiredAt.toISOString() : null,
    invalidatedAt: row.invalidatedAt ? row.invalidatedAt.toISOString() : null,
    orderId: row.orderId,
    checkoutId: row.checkoutId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    // tokenHash nunca se serializa.
  };
}

export type PublicManualQuote = ReturnType<typeof serializePublicManualQuote>;

export function serializePublicManualQuote(row: ManualShippingQuote) {
  // La vista pública no repite la dirección: el comprador ya la ve en su
  // checkout y el enlace no debe ampliar la exposición de PII.
  return {
    id: row.id,
    status: row.status,
    amount: amountOf(row),
    currency: row.currency,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
  };
}

export function acceptedManualQuoteOf(
  row: Pick<
    ManualShippingQuote,
    'id' | 'status' | 'amount' | 'currency' | 'acceptedAt' | 'expiresAt'
  > | null,
  now: Date = new Date(),
): AcceptedManualQuote | null {
  if (!row || row.status !== 'ACCEPTED') return null;
  if (row.currency !== 'ARS' || row.amount === null) return null;
  if (!row.acceptedAt || !row.expiresAt) return null;
  if (row.expiresAt.getTime() <= now.getTime()) return null;
  const amount = amountOf(row as Pick<ManualShippingQuote, 'amount'>);
  if (!amount || Number(amount) <= 0) return null;
  return {
    id: row.id,
    amount,
    currency: 'ARS',
    acceptedAt: row.acceptedAt,
    expiresAt: row.expiresAt,
  };
}

async function requireOwnedStore(db: QuoteDb, tenantId: string, storeId: string): Promise<void> {
  const store = await db.store.findFirst({
    where: { id: storeId, tenantId },
    select: { id: true },
  });
  if (!store) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
}

async function lockQuote(
  tx: Prisma.TransactionClient,
  tenantId: string,
  storeId: string,
  quoteId: string,
): Promise<ManualShippingQuote | null> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "manual_shipping_quotes"
    WHERE "id" = ${quoteId} AND "tenantId" = ${tenantId} AND "storeId" = ${storeId}
    FOR UPDATE
  `;
  if (rows.length === 0) return null;
  return tx.manualShippingQuote.findUnique({ where: { id: quoteId } });
}

async function lockQuoteByTokenHash(
  tx: Prisma.TransactionClient,
  tokenHash: string,
): Promise<ManualShippingQuote | null> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "manual_shipping_quotes"
    WHERE "tokenHash" = ${tokenHash}
    FOR UPDATE
  `;
  if (rows.length === 0) return null;
  return tx.manualShippingQuote.findUnique({ where: { id: rows[0]!.id } });
}

async function markExpired(
  tx: Prisma.TransactionClient,
  row: ManualShippingQuote,
  now: Date,
  actorUserId: string | null,
): Promise<void> {
  await tx.manualShippingQuote.update({
    where: { id: row.id },
    data: { status: 'EXPIRED', tokenHash: null, expiredAt: now },
  });
  await writeAudit(tx, {
    action: 'shipping.manual_quote.expired',
    actorUserId,
    tenantId: row.tenantId,
    entityId: row.id,
    metadata: { quoteId: row.id, checkoutId: row.checkoutId, previousStatus: row.status },
  });
}

async function markInvalidated(
  tx: Prisma.TransactionClient,
  row: ManualShippingQuote,
  now: Date,
  reason: string,
  actorUserId: string | null,
): Promise<void> {
  await tx.manualShippingQuote.update({
    where: { id: row.id },
    data: { status: 'INVALIDATED', tokenHash: null, invalidatedAt: now },
  });
  await writeAudit(tx, {
    action: 'shipping.manual_quote.invalidated',
    actorUserId,
    tenantId: row.tenantId,
    entityId: row.id,
    metadata: {
      quoteId: row.id,
      checkoutId: row.checkoutId,
      previousStatus: row.status,
      reason,
    },
  });
}

async function expireOverdueInScopeTx(
  tx: Prisma.TransactionClient,
  where: {
    tenantId?: string;
    storeId?: string;
    checkoutId?: string;
  },
  now: Date,
): Promise<void> {
  const candidates = await tx.manualShippingQuote.findMany({
    where: {
      ...where,
      status: { in: TOKEN_STATUSES },
      expiresAt: { lte: now },
    },
    select: { id: true, tenantId: true, storeId: true },
    orderBy: { createdAt: 'asc' },
  });
  for (const candidate of candidates) {
    const locked = await lockQuote(tx, candidate.tenantId, candidate.storeId, candidate.id);
    if (
      !locked ||
      !TOKEN_STATUSES.includes(locked.status) ||
      !locked.expiresAt ||
      locked.expiresAt.getTime() > now.getTime()
    ) {
      continue;
    }
    await markExpired(tx, locked, now, null);
  }
}

export async function expireManualQuotesForCheckoutTx(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; storeId: string; checkoutId: string },
  now: Date,
): Promise<void> {
  await expireOverdueInScopeTx(tx, scope, now);
}

export async function expireOverdueManualQuotes(
  db: PrismaClient,
  store: { tenantId: string; id: string },
  now: Date = new Date(),
): Promise<void> {
  await db.$transaction(async (tx) => {
    await expireOverdueInScopeTx(tx, { tenantId: store.tenantId, storeId: store.id }, now);
  });
}

export async function expireOverdueManualQuotesForCheckout(
  db: PrismaClient,
  scope: { tenantId: string; storeId: string; checkoutId: string },
  now: Date = new Date(),
): Promise<void> {
  await db.$transaction(async (tx) => {
    await expireOverdueInScopeTx(tx, scope, now);
  });
}

export async function listAdminManualQuotes(
  db: PrismaClient,
  tenantId: string,
  storeId: string,
  query: AdminManualQuoteListQuery,
  now: Date = new Date(),
) {
  await requireOwnedStore(db, tenantId, storeId);
  await expireOverdueManualQuotes(db, { tenantId, id: storeId }, now);
  const search = query.search?.trim();
  const where: Prisma.ManualShippingQuoteWhereInput = {
    tenantId,
    storeId,
    ...(query.status ? { status: query.status } : {}),
    ...(search
      ? {
          OR: [
            { id: { contains: search, mode: 'insensitive' } },
            { checkoutId: { contains: search, mode: 'insensitive' } },
            { cartId: { contains: search, mode: 'insensitive' } },
            { orderId: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const [total, rows] = await Promise.all([
    db.manualShippingQuote.count({ where }),
    db.manualShippingQuote.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: query.offset,
      take: query.limit,
    }),
  ]);
  return { items: rows.map(serializeManualQuote), total };
}

export async function getAdminManualQuote(
  db: PrismaClient,
  tenantId: string,
  storeId: string,
  quoteId: string,
) {
  await requireOwnedStore(db, tenantId, storeId);
  await expireOverdueManualQuotes(db, { tenantId, id: storeId });
  const row = await db.manualShippingQuote.findFirst({
    where: { id: quoteId, tenantId, storeId },
  });
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  const audit = await db.auditLog.findMany({
    where: { tenantId, entity: MANUAL_QUOTE_ENTITY, entityId: quoteId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100,
    select: {
      id: true,
      action: true,
      actorUserId: true,
      metadata: true,
      createdAt: true,
    },
  });
  return {
    quote: serializeManualQuote(row),
    audit: audit.map((event) => ({
      id: event.id,
      action: event.action,
      actorUserId: event.actorUserId,
      metadata: event.metadata,
      createdAt: event.createdAt.toISOString(),
    })),
  };
}

async function assertQuoteContext(
  tx: Prisma.TransactionClient,
  row: ManualShippingQuote,
  now: Date,
) {
  const session = await tx.checkoutSession.findUnique({ where: { id: row.checkoutId } });
  if (
    !session ||
    session.tenantId !== row.tenantId ||
    session.storeId !== row.storeId ||
    session.cartId !== row.cartId ||
    session.ownerKey !== row.ownerKey ||
    session.status !== 'ACTIVE' ||
    session.expiresAt.getTime() <= now.getTime()
  ) {
    throw new AppError(
      422,
      'MANUAL_QUOTE_CONTEXT_INVALID',
      'La compra asociada a la cotización ya no está vigente',
    );
  }
  const destination = canonicalZ4Destination(session.addressJson);
  if (!destination || !manualQuoteDestinationMatches(row.destinationJson, destination)) {
    throw new AppError(
      422,
      'MANUAL_QUOTE_CONTEXT_INVALID',
      'La dirección de la compra cambió; la cotización ya no corresponde',
    );
  }
}

export async function quoteAdminManualQuote(
  db: PrismaClient,
  identity: IdentityRepository,
  tenantId: string,
  storeId: string,
  quoteId: string,
  actorUserId: string,
  input: AdminManualQuoteUpsertInput,
  ctx: RequestContext,
  now: Date = new Date(),
) {
  const amount = normalizeManualQuoteAmount(input.amount);
  if (input.expiresAt.getTime() <= now.getTime()) {
    throw new AppError(422, 'MANUAL_QUOTE_EXPIRY_INVALID', 'La vigencia debe ser futura');
  }
  const result = await db.$transaction(async (tx) => {
    await requireOwnedStore(tx, tenantId, storeId);
    const row = await lockQuote(tx, tenantId, storeId, quoteId);
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    if (row.status !== 'REQUESTED' && row.status !== 'QUOTED') {
      throw new AppError(
        409,
        'MANUAL_QUOTE_NOT_EDITABLE',
        'La cotización ya no admite cambios de importe o vigencia',
      );
    }
    await assertQuoteContext(tx, row, now);
    const token = newManualQuoteToken();
    const updated = await tx.manualShippingQuote.update({
      where: { id: row.id },
      data: {
        status: 'QUOTED',
        amount,
        currency: 'ARS',
        expiresAt: input.expiresAt,
        quotedAt: now,
        tokenHash: hashManualQuoteToken(token),
        updatedByUserId: actorUserId,
      },
    });
    await identity.insertAuditTx(tx, {
      action:
        row.status === 'REQUESTED'
          ? 'shipping.manual_quote.quoted'
          : 'shipping.manual_quote.updated',
      actorUserId,
      tenantId,
      entity: MANUAL_QUOTE_ENTITY,
      entityId: row.id,
      metadata: {
        quoteId: row.id,
        checkoutId: row.checkoutId,
        previousStatus: row.status,
        status: 'QUOTED',
        amount,
        previousAmount: amountOf(row),
        expiresAt: input.expiresAt.toISOString(),
        linkRotated: true,
      },
      ipAddress: ctx.ip,
    });
    return { row: updated, quoteUrl: buildManualQuoteUrl(token) };
  });
  return { quote: serializeManualQuote(result.row), quoteUrl: result.quoteUrl };
}

export async function rotateAdminManualQuoteLink(
  db: PrismaClient,
  identity: IdentityRepository,
  tenantId: string,
  storeId: string,
  quoteId: string,
  actorUserId: string,
  ctx: RequestContext,
  now: Date = new Date(),
) {
  const result = await db.$transaction(async (tx) => {
    await requireOwnedStore(tx, tenantId, storeId);
    const row = await lockQuote(tx, tenantId, storeId, quoteId);
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    if (row.status !== 'QUOTED') {
      throw new AppError(
        409,
        'MANUAL_QUOTE_NOT_EDITABLE',
        'Solo una cotización vigente sin aceptar puede regenerar su enlace',
      );
    }
    if (!row.expiresAt || row.expiresAt.getTime() <= now.getTime()) {
      throw new AppError(422, 'MANUAL_QUOTE_EXPIRED', 'La cotización ya está vencida');
    }
    await assertQuoteContext(tx, row, now);
    const token = newManualQuoteToken();
    const updated = await tx.manualShippingQuote.update({
      where: { id: row.id },
      data: { tokenHash: hashManualQuoteToken(token), updatedByUserId: actorUserId },
    });
    await identity.insertAuditTx(tx, {
      action: 'shipping.manual_quote.link_rotated',
      actorUserId,
      tenantId,
      entity: MANUAL_QUOTE_ENTITY,
      entityId: row.id,
      metadata: { quoteId: row.id, checkoutId: row.checkoutId, linkRotated: true },
      ipAddress: ctx.ip,
    });
    return { row: updated, quoteUrl: buildManualQuoteUrl(token) };
  });
  return { quote: serializeManualQuote(result.row), quoteUrl: result.quoteUrl };
}

export async function invalidateAdminManualQuote(
  db: PrismaClient,
  identity: IdentityRepository,
  tenantId: string,
  storeId: string,
  quoteId: string,
  actorUserId: string,
  input: AdminManualQuoteInvalidateInput,
  ctx: RequestContext,
  now: Date = new Date(),
) {
  const row = await db.$transaction(async (tx) => {
    await requireOwnedStore(tx, tenantId, storeId);
    const locked = await lockQuote(tx, tenantId, storeId, quoteId);
    if (!locked) throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    if (!ACTIVE_STATUSES.includes(locked.status)) {
      throw new AppError(
        409,
        'MANUAL_QUOTE_NOT_EDITABLE',
        'La cotización ya está cerrada y no puede invalidarse',
      );
    }
    const updated = await tx.manualShippingQuote.update({
      where: { id: locked.id },
      data: {
        status: 'INVALIDATED',
        tokenHash: null,
        invalidatedAt: now,
        updatedByUserId: actorUserId,
      },
    });
    await identity.insertAuditTx(tx, {
      action: 'shipping.manual_quote.invalidated',
      actorUserId,
      tenantId,
      entity: MANUAL_QUOTE_ENTITY,
      entityId: locked.id,
      metadata: {
        quoteId: locked.id,
        checkoutId: locked.checkoutId,
        previousStatus: locked.status,
        reason: input.reason ?? 'admin_invalidated',
      },
      ipAddress: ctx.ip,
    });
    return updated;
  });
  return serializeManualQuote(row);
}

// --- Flujo público del comprador ---

export interface ManualQuoteCheckoutOwner {
  session: {
    id: string;
    tenantId: string;
    storeId: string;
    cartId: string;
    ownerKey: string;
  };
}

async function lockedActiveSession(
  tx: Prisma.TransactionClient,
  sessionContext: ManualQuoteCheckoutOwner['session'],
  now: Date,
) {
  const canonical = await lockActiveCheckoutSession(tx, {
    tenantId: sessionContext.tenantId,
    storeId: sessionContext.storeId,
    cartId: sessionContext.cartId,
  });
  if (!canonical || canonical.id !== sessionContext.id) {
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  const session = await tx.checkoutSession.findUnique({ where: { id: canonical.id } });
  if (
    !session ||
    session.status !== 'ACTIVE' ||
    session.ownerKey !== sessionContext.ownerKey ||
    session.expiresAt.getTime() <= now.getTime()
  ) {
    throw new AppError(404, 'CHECKOUT_NOT_FOUND', 'Compra no encontrada');
  }
  return session;
}

export async function requestManualQuote(
  db: PrismaClient,
  resolved: ManualQuoteCheckoutOwner,
  now: Date = new Date(),
) {
  try {
    const row = await db.$transaction(async (tx) => {
      const session = await lockedActiveSession(tx, resolved.session, now);
      if (session.fulfillmentType === 'PICKUP') {
        throw new AppError(
          422,
          'MANUAL_QUOTE_NOT_REQUIRED',
          'El retiro no requiere cotización manual',
        );
      }
      const destination = canonicalZ4Destination(session.addressJson);
      if (!destination) {
        throw new AppError(
          422,
          'MANUAL_QUOTE_NOT_REQUIRED',
          'La dirección no requiere una cotización manual de Zona 4',
        );
      }
      await expireOverdueInScopeTx(
        tx,
        { tenantId: session.tenantId, storeId: session.storeId, checkoutId: session.id },
        now,
      );
      const existing = await tx.manualShippingQuote.findFirst({
        where: { checkoutId: session.id, status: { in: ACTIVE_STATUSES } },
        orderBy: { createdAt: 'desc' },
      });
      if (existing) {
        return existing;
      }
      const created = await tx.manualShippingQuote.create({
        data: {
          tenantId: session.tenantId,
          storeId: session.storeId,
          checkoutId: session.id,
          cartId: session.cartId,
          ownerKey: session.ownerKey,
          status: 'REQUESTED',
          currency: 'ARS',
          destinationJson: destination as Prisma.InputJsonValue,
        },
      });
      await writeAudit(tx, {
        action: 'shipping.manual_quote.requested',
        actorUserId: null,
        tenantId: session.tenantId,
        entityId: created.id,
        metadata: {
          quoteId: created.id,
          checkoutId: session.id,
          status: 'REQUESTED',
        },
      });
      return created;
    });
    return serializePublicManualQuote(row);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const existing = await db.manualShippingQuote.findFirst({
        where: {
          checkoutId: resolved.session.id,
          tenantId: resolved.session.tenantId,
          storeId: resolved.session.storeId,
          status: { in: ACTIVE_STATUSES },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (existing) return serializePublicManualQuote(existing);
    }
    throw err;
  }
}

type TokenOutcome =
  | { kind: 'OK'; row: ManualShippingQuote }
  | { kind: 'EXPIRED' }
  | { kind: 'INVALIDATED' }
  | { kind: 'NOT_FOUND' };

async function tokenQuoteTransaction(
  db: PrismaClient,
  resolved: ManualQuoteCheckoutOwner,
  token: string,
  accept: boolean,
  now: Date,
): Promise<TokenOutcome> {
  const tokenHash = hashManualQuoteToken(token);
  return db.$transaction(async (tx) => {
    let session;
    try {
      session = await lockedActiveSession(tx, resolved.session, now);
    } catch (err) {
      if (err instanceof AppError && err.code === 'CHECKOUT_NOT_FOUND') {
        return { kind: 'NOT_FOUND' };
      }
      throw err;
    }
    const row = await lockQuoteByTokenHash(tx, tokenHash);
    if (
      !row ||
      row.tenantId !== session.tenantId ||
      row.storeId !== session.storeId ||
      row.checkoutId !== session.id ||
      row.cartId !== session.cartId ||
      row.ownerKey !== session.ownerKey ||
      !TOKEN_STATUSES.includes(row.status)
    ) {
      return { kind: 'NOT_FOUND' };
    }
    const destination = canonicalZ4Destination(session.addressJson);
    if (!destination || !manualQuoteDestinationMatches(row.destinationJson, destination)) {
      await markInvalidated(tx, row, now, 'destination_changed', null);
      return { kind: 'INVALIDATED' };
    }
    if (row.currency !== 'ARS' || row.amount === null || Number(row.amount.toString()) <= 0) {
      await markInvalidated(tx, row, now, 'invalid_amount', null);
      return { kind: 'INVALIDATED' };
    }
    if (!row.expiresAt || row.expiresAt.getTime() <= now.getTime()) {
      await markExpired(tx, row, now, null);
      return { kind: 'EXPIRED' };
    }
    if (accept && row.status === 'QUOTED') {
      const accepted = await tx.manualShippingQuote.update({
        where: { id: row.id },
        data: { status: 'ACCEPTED', acceptedAt: now },
      });
      await writeAudit(tx, {
        action: 'shipping.manual_quote.accepted',
        actorUserId: null,
        tenantId: row.tenantId,
        entityId: row.id,
        metadata: {
          quoteId: row.id,
          checkoutId: row.checkoutId,
          status: 'ACCEPTED',
          amount: amountOf(row),
          expiresAt: row.expiresAt.toISOString(),
        },
      });
      return { kind: 'OK', row: accepted };
    }
    if (!accept) {
      await writeAudit(tx, {
        action: 'shipping.manual_quote.accessed',
        actorUserId: null,
        tenantId: row.tenantId,
        entityId: row.id,
        metadata: {
          quoteId: row.id,
          checkoutId: row.checkoutId,
          status: row.status,
        },
      });
    }
    return { kind: 'OK', row };
  });
}

function throwOutcome(outcome: TokenOutcome): never {
  if (outcome.kind === 'EXPIRED') {
    throw new AppError(410, 'MANUAL_QUOTE_EXPIRED', 'La cotización manual expiró');
  }
  if (outcome.kind === 'INVALIDATED') {
    throw new AppError(
      409,
      'MANUAL_QUOTE_INVALIDATED',
      'La cotización manual ya no es válida para esta compra',
    );
  }
  throw new AppError(404, 'MANUAL_QUOTE_NOT_FOUND', 'Cotización no encontrada');
}

export async function resolveManualQuoteByToken(
  db: PrismaClient,
  resolved: ManualQuoteCheckoutOwner,
  token: string,
  now: Date = new Date(),
) {
  const outcome = await tokenQuoteTransaction(db, resolved, token, false, now);
  if (outcome.kind !== 'OK') throwOutcome(outcome);
  return serializePublicManualQuote(outcome.row);
}

export async function acceptManualQuoteByToken(
  db: PrismaClient,
  resolved: ManualQuoteCheckoutOwner,
  token: string,
  now: Date = new Date(),
) {
  const outcome = await tokenQuoteTransaction(db, resolved, token, true, now);
  if (outcome.kind !== 'OK') throwOutcome(outcome);
  return serializePublicManualQuote(outcome.row);
}

// Busca la cotización ACTIVA (última) de una sesión. El caller debe haber
// expirado previamente las vencidas para que el estado persistido sea correcto.
export async function findActiveManualQuoteForCheckout(
  client: QuoteDb,
  session: {
    id?: string;
    tenantId?: string;
    storeId?: string;
    cartId?: string;
    ownerKey?: string;
  },
): Promise<ManualShippingQuote | null> {
  if (
    !session.id ||
    !session.tenantId ||
    !session.storeId ||
    !session.cartId ||
    !session.ownerKey
  ) {
    return null;
  }
  return client.manualShippingQuote.findFirst({
    where: {
      checkoutId: session.id,
      tenantId: session.tenantId,
      storeId: session.storeId,
      cartId: session.cartId,
      ownerKey: session.ownerKey,
      status: { in: ACTIVE_STATUSES },
    },
    orderBy: { createdAt: 'desc' },
  });
}

export async function findAcceptedManualQuoteForCheckout(
  client: QuoteDb,
  session: {
    id?: string;
    tenantId?: string;
    storeId?: string;
    cartId?: string;
    ownerKey?: string;
  },
  now: Date = new Date(),
): Promise<ManualShippingQuote | null> {
  const row = await findActiveManualQuoteForCheckout(client, session);
  if (!row || row.status !== 'ACCEPTED') return null;
  return acceptedManualQuoteOf(row, now) ? row : null;
}

// Valida la cotización aceptada contra la sesión y dirección canónicas dentro
// de una transacción; devuelve el contrato mínimo que consume el motor de
// cotización. No expone hash ni datos de otro checkout.
export async function acceptedManualQuoteForSessionTx(
  tx: Prisma.TransactionClient,
  session: {
    id: string;
    tenantId: string;
    storeId: string;
    cartId: string;
    ownerKey: string;
    addressJson: unknown;
  },
  now: Date,
): Promise<AcceptedManualQuote | null> {
  await expireOverdueInScopeTx(
    tx,
    { tenantId: session.tenantId, storeId: session.storeId, checkoutId: session.id },
    now,
  );
  const row = await tx.manualShippingQuote.findFirst({
    where: {
      checkoutId: session.id,
      tenantId: session.tenantId,
      storeId: session.storeId,
      cartId: session.cartId,
      ownerKey: session.ownerKey,
      status: 'ACCEPTED',
    },
    orderBy: { createdAt: 'desc' },
  });
  if (!row) return null;
  const destination = canonicalZ4Destination(session.addressJson);
  if (!destination || !manualQuoteDestinationMatches(row.destinationJson, destination)) {
    return null;
  }
  return acceptedManualQuoteOf(row, now);
}

export async function latestManualQuoteForSessionTx(
  tx: Prisma.TransactionClient,
  session: {
    id: string;
    tenantId: string;
    storeId: string;
    cartId: string;
    ownerKey: string;
  },
  now: Date,
): Promise<ManualShippingQuote | null> {
  await expireOverdueInScopeTx(
    tx,
    { tenantId: session.tenantId, storeId: session.storeId, checkoutId: session.id },
    now,
  );
  const row = await tx.manualShippingQuote.findFirst({
    where: {
      checkoutId: session.id,
      tenantId: session.tenantId,
      storeId: session.storeId,
      cartId: session.cartId,
      ownerKey: session.ownerKey,
      status: { in: ACTIVE_STATUSES },
    },
    orderBy: { createdAt: 'desc' },
  });
  return row;
}

export function serializePublicManualQuoteForSession(
  row: ManualShippingQuote | null,
): PublicManualQuote | null {
  return row ? serializePublicManualQuote(row) : null;
}

// Invalida cotizaciones vivas de un checkout dentro de una transacción (cambio
// de dirección/retiro). No lanza si no hay ninguna.
export async function invalidateManualQuotesForCheckout(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; storeId: string; checkoutId: string },
  reason: string,
  now: Date = new Date(),
): Promise<void> {
  const rows = await tx.manualShippingQuote.findMany({
    where: {
      tenantId: scope.tenantId,
      storeId: scope.storeId,
      checkoutId: scope.checkoutId,
      status: { in: ACTIVE_STATUSES },
    },
    orderBy: { createdAt: 'asc' },
  });
  for (const row of rows) {
    await tx.manualShippingQuote.update({
      where: { id: row.id },
      data: {
        status: 'INVALIDATED',
        tokenHash: null,
        invalidatedAt: now,
      },
    });
    await writeAudit(tx, {
      action: 'shipping.manual_quote.invalidated',
      actorUserId: null,
      tenantId: row.tenantId,
      entityId: row.id,
      metadata: {
        quoteId: row.id,
        checkoutId: row.checkoutId,
        previousStatus: row.status,
        reason,
      },
    });
  }
}

export function isManualQuoteStatusActive(status: ManualQuoteStatus): boolean {
  return ACTIVE_STATUSES.includes(status as ManualShippingQuoteStatus);
}
