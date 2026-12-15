import type {
  CartStatus,
  NotificationStatus,
  NotificationType,
  RecoveryAttemptOrigin,
  RecoveryAttemptResult,
  RecoveryAttemptStatus,
} from '@prisma/client';
import { checkoutContactSchema } from '@tienda-saas/validation';
import { AppError } from '../../lib/errors.js';
import type { AuditData } from '../../lib/audit.js';
import { isRecoveryAttemptPendingViolation } from '../../lib/prisma-errors.js';

// Trazabilidad de recuperación (B5.4b-R1). El servicio no conoce Prisma: las
// dependencias se simulan en tests. R1 no envía emails; crea un intento y, si
// hay consentimiento, una notificación PENDING explícitamente distinta de un
// envío real.

export type RecoveryConsent = 'GRANTED' | 'MISSING';

// Resultado registrado cuando un operador o el proveedor resuelven una
// notificación AMBIGUOUS. La resolución manual solo admite FAILED.
export type RecoveryResolutionOutcome = 'SENT' | 'FAILED';

export interface RecoveryCartRow {
  id: string;
  status: CartStatus;
}

export interface RecoveryNotificationRecord {
  id: string;
  type: NotificationType;
  status: NotificationStatus;
  provider: string | null;
  errorCode: string | null;
  externalId: string | null;
  resolutionOutcome: RecoveryResolutionOutcome | null;
  resolutionReason: string | null;
  resolutionActorUserId: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
}

export interface RecoveryAttemptRecord {
  id: string;
  status: RecoveryAttemptStatus;
  origin: RecoveryAttemptOrigin;
  result: RecoveryAttemptResult;
  createdAt: Date;
  updatedAt: Date;
  notifications: RecoveryNotificationRecord[];
}

export interface CreateRecoveryAttemptRecordInput {
  tenantId: string;
  storeId: string;
  cartId: string;
  actorUserId: string;
  origin: RecoveryAttemptOrigin;
}

// El consentimiento se resuelve dentro de la misma transacción que crea el
// intento y su notificación. Así una revocación concurrente no puede dejar una
// notificación PENDING amparada en un contacto que ya no consiente.
export interface CreatedRecoveryAttempt {
  consent: RecoveryConsent;
  record: RecoveryAttemptRecord;
}

export interface ResolveAmbiguousNotificationRecordInput {
  tenantId: string;
  storeId: string;
  cartId: string;
  attemptId: string;
  notificationId: string;
  actorUserId: string;
  reason: string;
  ipAddress: string | null;
}

export type ManualAmbiguousResolutionOutcome =
  | { status: 'RESOLVED'; resolvedAt: Date }
  | { status: 'ALREADY_RESOLVED'; currentStatus: NotificationStatus }
  | { status: 'NOT_FOUND' }
  | { status: 'CONFLICT' };

export interface RecoveryAttemptDeps {
  findCart(tenantId: string, storeId: string, cartId: string): Promise<RecoveryCartRow | null>;
  latestContact(tenantId: string, storeId: string, cartId: string): Promise<unknown | null>;
  findPendingAttempt(tenantId: string, cartId: string): Promise<boolean>;
  createAttempt(input: CreateRecoveryAttemptRecordInput): Promise<CreatedRecoveryAttempt>;
  countAttempts(tenantId: string, cartId: string): Promise<number>;
  listAttempts(tenantId: string, cartId: string): Promise<RecoveryAttemptRecord[]>;
  resolveAmbiguousNotification(
    input: ResolveAmbiguousNotificationRecordInput,
  ): Promise<ManualAmbiguousResolutionOutcome>;
  audit(data: AuditData): Promise<void>;
}

export interface RecoveryNotificationView {
  id: string;
  type: NotificationType;
  status: NotificationStatus;
  provider: string | null;
  errorCode: string | null;
  externalId: string | null;
  resolutionOutcome: RecoveryResolutionOutcome | null;
  resolutionReason: string | null;
  resolutionActorUserId: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface RecoveryAttemptView {
  id: string;
  status: RecoveryAttemptStatus;
  origin: RecoveryAttemptOrigin;
  result: RecoveryAttemptResult;
  createdAt: string;
  updatedAt: string;
  notifications: RecoveryNotificationView[];
}

export interface RecoveryHistory {
  cartId: string;
  cartStatus: CartStatus;
  consent: RecoveryConsent;
  total: number;
  items: RecoveryAttemptView[];
}

export interface ManualRecoveryAttemptResult {
  cartId: string;
  cartStatus: CartStatus;
  consent: RecoveryConsent;
  attempt: RecoveryAttemptView;
}

export interface ManualRecoveryAttemptOptions {
  actorUserId: string;
  ipAddress: string | null;
}

export interface ManualAmbiguousNotificationResolutionOptions {
  actorUserId: string;
  reason: string;
  ipAddress: string | null;
}

export interface ManualAmbiguousNotificationResolutionResult {
  notificationId: string;
  attemptId: string;
  cartId: string;
  cartStatus: CartStatus;
  status: 'FAILED';
  resolvedAt: string;
  reason: string;
}

// Solo el consentimiento explícito habilita una notificación. La ausencia del
// campo, un contacto inválido o `recoveryOptIn: false` se tratan como MISSING.
export function recoveryConsentOf(value: unknown): RecoveryConsent {
  const parsed = checkoutContactSchema.safeParse(value);
  return parsed.success && parsed.data.recoveryOptIn === true ? 'GRANTED' : 'MISSING';
}

export function serializeRecoveryAttempt(record: RecoveryAttemptRecord): RecoveryAttemptView {
  return {
    id: record.id,
    status: record.status,
    origin: record.origin,
    result: record.result,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    notifications: record.notifications.map((notification) => ({
      id: notification.id,
      type: notification.type,
      status: notification.status,
      provider: notification.provider,
      errorCode: notification.errorCode,
      externalId: notification.externalId,
      resolutionOutcome: notification.resolutionOutcome,
      resolutionReason: notification.resolutionReason,
      resolutionActorUserId: notification.resolutionActorUserId,
      resolvedAt: notification.resolvedAt ? notification.resolvedAt.toISOString() : null,
      createdAt: notification.createdAt.toISOString(),
    })),
  };
}

function conflictDuplicate(): AppError {
  return new AppError(
    409,
    'RECOVERY_ATTEMPT_EXISTS',
    'Ya hay un intento de recuperación pendiente para este carrito',
  );
}

async function requireCart(
  deps: RecoveryAttemptDeps,
  tenantId: string,
  storeId: string,
  cartId: string,
): Promise<RecoveryCartRow> {
  const cart = await deps.findCart(tenantId, storeId, cartId);
  if (!cart) {
    throw new AppError(404, 'CART_NOT_FOUND', 'Carrito no encontrado');
  }
  return cart;
}

export async function createManualRecoveryAttempt(
  deps: RecoveryAttemptDeps,
  tenantId: string,
  storeId: string,
  cartId: string,
  options: ManualRecoveryAttemptOptions,
): Promise<ManualRecoveryAttemptResult> {
  const cart = await requireCart(deps, tenantId, storeId, cartId);
  if (cart.status !== 'ABANDONED') {
    throw new AppError(
      409,
      'CART_NOT_RECOVERABLE',
      'Solo se puede registrar un intento sobre un carrito abandonado',
    );
  }
  if (await deps.findPendingAttempt(tenantId, cartId)) {
    throw conflictDuplicate();
  }

  let created: CreatedRecoveryAttempt;
  try {
    // El repositorio relee el contacto y decide el consentimiento dentro de la
    // transacción que crea intento + notificación. El servicio no confía en una
    // lectura previa que podría quedar revocada antes del INSERT.
    created = await deps.createAttempt({
      tenantId,
      storeId,
      cartId,
      actorUserId: options.actorUserId,
      origin: 'MANUAL',
    });
  } catch (err) {
    // Solo el P2002 del índice parcial de un PENDING por carrito se traduce a
    // conflicto de dominio. Cualquier otra violación de unicidad se propaga.
    if (isRecoveryAttemptPendingViolation(err)) {
      throw conflictDuplicate();
    }
    throw err;
  }
  const { consent, record } = created;

  await deps.audit({
    action: 'cart.recovery_attempted',
    actorUserId: options.actorUserId,
    tenantId,
    entity: 'Cart',
    entityId: cartId,
    metadata: {
      attemptId: record.id,
      status: record.status,
      result: record.result,
      consent,
      notificationStatus: record.notifications[0]?.status ?? null,
    },
    ipAddress: options.ipAddress,
  });

  return {
    cartId,
    cartStatus: cart.status,
    consent,
    attempt: serializeRecoveryAttempt(record),
  };
}

// Resolución manual controlada de un resultado externo desconocido. Solo un
// OWNER/ADMIN (lo impone la ruta) puede confirmar que el envío NO ocurrió. El
// sistema no acepta una declaración manual de SENT: ese resultado solo puede
// provenir de `resolveAmbiguous` con confirmación del proveedor. El actor, el
// motivo y la fecha quedan registrados junto con el estado en una transacción.
export async function resolveAmbiguousNotificationManually(
  deps: RecoveryAttemptDeps,
  tenantId: string,
  storeId: string,
  cartId: string,
  attemptId: string,
  notificationId: string,
  options: ManualAmbiguousNotificationResolutionOptions,
): Promise<ManualAmbiguousNotificationResolutionResult> {
  const cart = await requireCart(deps, tenantId, storeId, cartId);
  const result = await deps.resolveAmbiguousNotification({
    tenantId,
    storeId,
    cartId,
    attemptId,
    notificationId,
    actorUserId: options.actorUserId,
    reason: options.reason,
    ipAddress: options.ipAddress,
  });

  if (result.status === 'NOT_FOUND') {
    throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notificación no encontrada');
  }
  if (result.status === 'ALREADY_RESOLVED') {
    throw new AppError(
      409,
      'NOTIFICATION_ALREADY_RESOLVED',
      'La notificación ya fue resuelta y no se puede volver a resolver',
    );
  }
  if (result.status === 'CONFLICT') {
    throw new AppError(
      409,
      'RECOVERY_RESOLUTION_CONFLICT',
      'El intento cambió mientras se resolvía la notificación',
    );
  }

  return {
    notificationId,
    attemptId,
    cartId,
    cartStatus: cart.status,
    status: 'FAILED',
    resolvedAt: result.resolvedAt.toISOString(),
    reason: options.reason,
  };
}

export async function getRecoveryHistory(
  deps: RecoveryAttemptDeps,
  tenantId: string,
  storeId: string,
  cartId: string,
): Promise<RecoveryHistory> {
  const cart = await requireCart(deps, tenantId, storeId, cartId);
  const [contact, total, attempts] = await Promise.all([
    deps.latestContact(tenantId, storeId, cartId),
    deps.countAttempts(tenantId, cartId),
    deps.listAttempts(tenantId, cartId),
  ]);
  return {
    cartId,
    cartStatus: cart.status,
    consent: recoveryConsentOf(contact),
    total,
    items: attempts.map(serializeRecoveryAttempt),
  };
}
