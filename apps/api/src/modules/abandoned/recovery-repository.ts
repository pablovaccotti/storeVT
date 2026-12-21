import type { Prisma, PrismaClient } from '@prisma/client';
import { safeAudit } from '../../lib/audit.js';
import { AppError } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';
import { createIdentityRepository } from '../identity/repository.js';
import {
  findActiveCheckoutSession,
  lockActiveCheckoutSession,
} from '../storefront/checkout-session-lock.js';
import { lockAbandonmentCart } from '../storefront/cart-lock.js';
import {
  NotificationDispatchPersistenceConflict,
  createNotificationDispatchRepository,
} from './notification-dispatch-repository.js';
import {
  recoveryConsentOf,
  type CreatedRecoveryAttempt,
  type CreateRecoveryAttemptRecordInput,
  type ManualAmbiguousResolutionOutcome,
  type RecoveryAttemptDeps,
  type RecoveryAttemptRecord,
  type RecoveryCartRow,
  type ResolveAmbiguousNotificationRecordInput,
} from './recovery.js';

// Consultas de B5.4b-R1. El tenant y la tienda se aplican siempre en el WHERE;
// el carrito del cliente nunca se consulta solo por id. La selección excluye
// token, hash y contacto: el historial solo expone trazabilidad operativa.

const notificationSelect = {
  id: true,
  type: true,
  status: true,
  provider: true,
  errorCode: true,
  externalId: true,
  resolutionOutcome: true,
  resolutionReason: true,
  resolutionActorUserId: true,
  resolvedAt: true,
  createdAt: true,
} satisfies Prisma.NotificationLogSelect;

const attemptSelect = {
  id: true,
  status: true,
  origin: true,
  result: true,
  createdAt: true,
  updatedAt: true,
  notifications: {
    select: notificationSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  },
} satisfies Prisma.RecoveryAttemptSelect;

// Única fuente del contacto vigente: solo la CheckoutSession ACTIVE del
// alcance. El historial y la creación de intentos usan la misma regla para no
// divergir; una sesión EXPIRED/CANCELLED/COMPLETED nunca autoriza un envío.
export function createRecoveryRepository(db: PrismaClient) {
  const dispatchRepository = createNotificationDispatchRepository(db);
  const identity = createIdentityRepository(db);
  return {
    findCart(tenantId: string, storeId: string, cartId: string): Promise<RecoveryCartRow | null> {
      return db.cart.findFirst({
        where: { id: cartId, tenantId, storeId },
        select: { id: true, status: true },
      });
    },
    async latestContact(
      tenantId: string,
      storeId: string,
      cartId: string,
    ): Promise<unknown | null> {
      const row = await findActiveCheckoutSession(db, { tenantId, storeId, cartId });
      return row?.contactJson ?? null;
    },
    async findPendingAttempt(tenantId: string, cartId: string): Promise<boolean> {
      const count = await db.recoveryAttempt.count({
        where: { tenantId, cartId, status: 'PENDING' },
      });
      return count > 0;
    },
    async createAttempt(input: CreateRecoveryAttemptRecordInput): Promise<CreatedRecoveryAttempt> {
      return db.$transaction(async (tx) => {
        const cart = await lockAbandonmentCart(tx, {
          cartId: input.cartId,
          tenantId: input.tenantId,
          storeId: input.storeId,
        });
        if (!cart || cart.status !== 'ABANDONED') {
          throw new AppError(
            409,
            'CART_NOT_RECOVERABLE',
            'Solo se puede registrar un intento sobre un carrito abandonado',
          );
        }
        if (input.origin === 'SCAN') {
          const existingAttempt = await tx.recoveryAttempt.count({
            where: { tenantId: input.tenantId, cartId: input.cartId },
          });
          if (existingAttempt > 0) {
            throw new AppError(
              409,
              'RECOVERY_ATTEMPT_EXISTS',
              'El carrito ya tiene un intento de recuperación registrado',
            );
          }
        }
        // El contacto se relee bajo el lock de la única CheckoutSession ACTIVE:
        // si el cliente revocó el consentimiento, no hay ACTIVE o el contacto
        // dejó de ser válido, la notificación no se crea. Ausencia, formato
        // inválido o `recoveryOptIn !== true` fallan cerrado como MISSING.
        const active = await lockActiveCheckoutSession(tx, {
          tenantId: input.tenantId,
          storeId: input.storeId,
          cartId: input.cartId,
        });
        const consent = recoveryConsentOf(active?.contactJson ?? null);
        const granted = consent === 'GRANTED';

        const created = await tx.recoveryAttempt.create({
          data: {
            tenantId: input.tenantId,
            cartId: input.cartId,
            actorUserId: input.actorUserId,
            status: granted ? 'PENDING' : 'BLOCKED',
            origin: input.origin,
            result: granted ? 'PENDING_PROVIDER' : 'NO_CONSENT',
          },
          select: { id: true },
        });
        if (granted) {
          // R1 no envía: la notificación nace PENDING y sin proveedor real.
          await tx.notificationLog.create({
            data: {
              tenantId: input.tenantId,
              cartId: input.cartId,
              attemptId: created.id,
              type: 'RECOVERY_EMAIL',
              status: 'PENDING',
              provider: 'none',
              errorCode: 'NO_PROVIDER',
              externalId: null,
            },
          });
        }
        const record = await tx.recoveryAttempt.findUniqueOrThrow({
          where: { id: created.id },
          select: attemptSelect,
        });
        return { consent, record };
      });
    },
    async resolveAmbiguousNotification(
      input: ResolveAmbiguousNotificationRecordInput,
    ): Promise<ManualAmbiguousResolutionOutcome> {
      try {
        // El repositorio de despacho gestiona la transacción y entrega el mismo
        // `TransactionClient` al callback. NotificationLog, RecoveryAttempt y
        // AuditLog se confirman o revierten juntos; `deps.audit()` no se usa
        // aquí porque escribiría fuera de la transacción.
        const result = await dispatchRepository.resolveAmbiguousManually(
          {
            id: input.notificationId,
            tenantId: input.tenantId,
            storeId: input.storeId,
            cartId: input.cartId,
            attemptId: input.attemptId,
          },
          { actorUserId: input.actorUserId, reason: input.reason },
          async (tx, resolution) => {
            await identity.insertAuditTx(tx, {
              action: 'cart.recovery_notification_resolved',
              actorUserId: input.actorUserId,
              tenantId: input.tenantId,
              entity: 'NotificationLog',
              entityId: input.notificationId,
              metadata: {
                attemptId: input.attemptId,
                cartId: input.cartId,
                outcome: 'FAILED',
                reason: input.reason,
                resolvedAt: resolution.resolvedAt.toISOString(),
              },
              ipAddress: input.ipAddress,
            });
          },
        );
        if (result.status === 'RESOLVED') {
          return { status: 'RESOLVED', resolvedAt: result.resolvedAt };
        }
        if (result.status === 'ALREADY_RESOLVED') {
          return { status: 'ALREADY_RESOLVED', currentStatus: result.currentStatus };
        }
        return { status: 'NOT_FOUND' };
      } catch (err) {
        if (err instanceof NotificationDispatchPersistenceConflict) {
          return { status: 'CONFLICT' };
        }
        throw err;
      }
    },
    countAttempts(tenantId: string, cartId: string): Promise<number> {
      return db.recoveryAttempt.count({ where: { tenantId, cartId } });
    },
    listAttempts(tenantId: string, cartId: string): Promise<RecoveryAttemptRecord[]> {
      return db.recoveryAttempt.findMany({
        where: { tenantId, cartId },
        select: attemptSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 100,
      });
    },
  };
}

export type RecoveryRepository = ReturnType<typeof createRecoveryRepository>;

export function createRecoveryDeps(): RecoveryAttemptDeps {
  const db = requireDb();
  const repository = createRecoveryRepository(db);
  const identity = createIdentityRepository(db);
  return {
    findCart: (tenantId, storeId, cartId) => repository.findCart(tenantId, storeId, cartId),
    latestContact: (tenantId, storeId, cartId) =>
      repository.latestContact(tenantId, storeId, cartId),
    findPendingAttempt: (tenantId, cartId) => repository.findPendingAttempt(tenantId, cartId),
    createAttempt: (input) => repository.createAttempt(input),
    countAttempts: (tenantId, cartId) => repository.countAttempts(tenantId, cartId),
    listAttempts: (tenantId, cartId) => repository.listAttempts(tenantId, cartId),
    resolveAmbiguousNotification: (input) => repository.resolveAmbiguousNotification(input),
    audit: (data) => safeAudit(identity, data),
  };
}
