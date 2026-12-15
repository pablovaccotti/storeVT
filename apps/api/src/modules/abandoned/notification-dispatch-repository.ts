import type { NotificationStatus, Prisma, PrismaClient } from '@prisma/client';
import {
  emailFailureResult,
  type EmailErrorCode,
  type EmailSendResult,
} from '../notifications/email-port.js';
import { lockActiveCheckoutSession } from '../storefront/checkout-session-lock.js';
import type { RecoveryNotificationTarget } from './notification-dispatch.js';
import { recoveryConsentOf } from './recovery.js';

// Persistencia y coordinación del despacho (B5.4b-R1/R2).
//
// Mecanismo único de coordinación entre revocación de consentimiento y
// despacho: bloqueo de fila PostgreSQL (`SELECT ... FOR UPDATE`) sobre la única
// CheckoutSession ACTIVE del alcance tenant/tienda/carrito. La revocación
// (actualización de `contactJson.recoveryOptIn`) usa exactamente el mismo lock
// de fila en `checkout-service`. El punto de linealización es la adquisición
// exitosa de ese bloqueo en `runAuthorizedSend`, seguida de la lectura del
// consentimiento vigente. Las sesiones históricas (EXPIRED/CANCELLED/
// COMPLETED) no participan ni pueden autorizar un envío.
//
// La llamada externa ocurre dentro de la transacción que mantiene el bloqueo,
// con límites explícitos: `lock_timeout`, `statement_timeout`, timeout del
// proveedor y lease del claim. No se mantiene un lock indefinido.

export const NOTIFICATION_DISPATCH_LOCK_TIMEOUT_MS = 5_000;
export const NOTIFICATION_DISPATCH_TX_TIMEOUT_MS = 30_000;

export type AuthorizedSendOutcome =
  | { kind: 'BLOCKED' }
  | { kind: 'SENT'; provider: string; externalId: string | null }
  | { kind: 'SIMULATED'; provider: string }
  | { kind: 'REJECTED'; provider: string; errorCode: EmailErrorCode }
  | { kind: 'AMBIGUOUS'; provider: string; errorCode: EmailErrorCode }
  | { kind: 'NOT_CONFIGURED'; provider: string }
  | { kind: 'CONFIRMED_UNPERSISTED'; provider: string; externalId: string | null }
  | { kind: 'PERSISTENCE_FAILED'; errorCode: EmailErrorCode | null }
  | { kind: 'AUTHORIZATION_FAILED' };

export interface AmbiguousNotification {
  provider: string | null;
  externalId: string | null;
}

export type AmbiguousResolution =
  | { kind: 'SENT'; provider: string; externalId: string | null }
  | { kind: 'REJECTED'; provider: string; errorCode: EmailErrorCode };

export interface ManualAmbiguousResolutionInput {
  actorUserId: string;
  reason: string;
}

// Resultado explícito de una resolución. `ALREADY_RESOLVED` permite que una
// segunda conexión detecte que otra resolución ganó la carrera sin sobrescribir
// un estado terminal ni inventar un resultado.
export type AmbiguousResolutionResult =
  | { status: 'RESOLVED'; outcome: 'SENT' | 'FAILED'; resolvedAt: Date }
  | { status: 'ALREADY_RESOLVED'; currentStatus: NotificationStatus }
  | { status: 'NOT_FOUND' };

type InternalAmbiguousResolution =
  | {
      kind: 'SENT';
      provider: string | null;
      externalId: string | null;
      manual?: ManualAmbiguousResolutionInput;
    }
  | {
      kind: 'FAILED';
      provider: string | null;
      errorCode: string;
      manual?: ManualAmbiguousResolutionInput;
    };

type NotificationUpdateData = Prisma.NotificationLogUncheckedUpdateManyInput;

export class NotificationDispatchPersistenceConflict extends Error {
  constructor() {
    super('Notification dispatch could not persist both records atomically');
    this.name = 'NotificationDispatchPersistenceConflict';
  }
}

// El claim dejó de ser válido antes de la autorización final (otro proceso lo
// movió o el lease venció). No se debe invocar al proveedor.
class NotificationClaimInvalid extends Error {
  constructor() {
    super('NOTIFICATION_CLAIM_INVALID');
    this.name = 'NotificationClaimInvalid';
  }
}

function scoped(target: RecoveryNotificationTarget) {
  return {
    id: target.id,
    tenantId: target.tenantId,
    cartId: target.cartId,
    attemptId: target.attemptId,
  };
}

function attemptScoped(target: RecoveryNotificationTarget) {
  return {
    id: target.attemptId,
    tenantId: target.tenantId,
    cartId: target.cartId,
  };
}

// `$queryRaw` puede devolver JSONB como objeto (driver pg) o como texto según
// el adaptador. Ambos casos se normalizan; cualquier valor ilegible falla
// cerrado como MISSING.
function consentFromRaw(value: unknown): ReturnType<typeof recoveryConsentOf> {
  if (typeof value === 'string') {
    try {
      return recoveryConsentOf(JSON.parse(value));
    } catch {
      return 'MISSING';
    }
  }
  return recoveryConsentOf(value);
}

// Bloquea la única sesión ACTIVE del alcance. Si no existe, devuelve `null` y
// el llamador falla cerrado como consentimiento MISSING. No se ordena por
// `updatedAt` ni se leen sesiones históricas: la fila canónica es siempre la
// que impone el índice parcial `checkout_one_active_per_cart`.
async function lockConsentRow(
  tx: Prisma.TransactionClient,
  target: RecoveryNotificationTarget,
): Promise<{ id: string; contactJson: unknown } | null> {
  if (!target.storeId) {
    return null;
  }
  return lockActiveCheckoutSession(tx, {
    tenantId: target.tenantId,
    storeId: target.storeId,
    cartId: target.cartId,
  });
}

// Bloquea la notificación reclamada y verifica que el claim siga vigente. El
// bloqueo impide que `recoverExpiredSending` la pase a AMBIGUOUS mientras se
// está invocando al proveedor.
async function lockValidClaim(
  tx: Prisma.TransactionClient,
  target: RecoveryNotificationTarget,
  now: Date,
): Promise<void> {
  const rows = await tx.$queryRaw<
    Array<{ status: string; claimedAt: Date | null; leaseExpiresAt: Date | null }>
  >`
    SELECT "status", "claimedAt", "leaseExpiresAt"
    FROM "notification_logs"
    WHERE "id" = ${target.id}
      AND "tenantId" = ${target.tenantId}
      AND "cartId" = ${target.cartId}
      AND "attemptId" = ${target.attemptId}
      AND "type" = 'RECOVERY_EMAIL'
    FOR UPDATE
  `;
  const row = rows[0];
  const claimedAt =
    row?.claimedAt instanceof Date
      ? row.claimedAt
      : row?.claimedAt
        ? new Date(row.claimedAt)
        : null;
  const leaseExpiresAt =
    row?.leaseExpiresAt instanceof Date
      ? row.leaseExpiresAt
      : row?.leaseExpiresAt
        ? new Date(row.leaseExpiresAt)
        : null;
  if (
    !row ||
    row.status !== 'SENDING' ||
    !claimedAt ||
    !leaseExpiresAt ||
    leaseExpiresAt.getTime() <= now.getTime()
  ) {
    throw new NotificationClaimInvalid();
  }
}

class EmailSendDeadlineExceeded extends Error {
  // `code` permite que `sanitizeEmailError` lo clasifique como TIMEOUT.
  readonly code = 'ETIMEDOUT';

  constructor() {
    super('EMAIL_SEND_DEADLINE_EXCEEDED');
    this.name = 'EmailSendDeadlineExceeded';
  }
}

// Cota dura del tiempo que la transacción mantiene el bloqueo. El adaptador
// recibe un AbortSignal para cancelar la solicitud HTTP; si lo ignora, el
// despacho deja de esperar y clasifica OUTCOME_UNKNOWN.
async function sendWithDeadline(
  send: (signal: AbortSignal) => Promise<EmailSendResult>,
  timeoutMs: number,
): Promise<EmailSendResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new EmailSendDeadlineExceeded());
    }, timeoutMs);
  });
  const call = Promise.resolve().then(() => send(controller.signal));
  // La promesa perdedora puede rechazar después del timeout; no debe generar un
  // unhandled rejection ni afectar la clasificación ya decidida.
  call.catch(() => undefined);
  try {
    return await Promise.race([call, deadline]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

async function updateNotificationOrThrow(
  tx: Prisma.TransactionClient,
  target: RecoveryNotificationTarget,
  data: NotificationUpdateData,
  fromStatus: 'PENDING' | 'SENDING' | 'AMBIGUOUS',
): Promise<void> {
  const updated = await tx.notificationLog.updateMany({
    where: { ...scoped(target), type: 'RECOVERY_EMAIL', status: fromStatus },
    data,
  });
  if (updated.count !== 1) {
    throw new NotificationDispatchPersistenceConflict();
  }
}

async function updateAttemptOrThrow(
  tx: Prisma.TransactionClient,
  target: RecoveryNotificationTarget,
  status: 'SENT' | 'FAILED' | 'BLOCKED',
  result: 'SENT' | 'FAILED' | 'NO_CONSENT',
): Promise<void> {
  const updated = await tx.recoveryAttempt.updateMany({
    where: { ...attemptScoped(target), status: 'PENDING' },
    data: { status, result },
  });
  if (updated.count !== 1) {
    throw new NotificationDispatchPersistenceConflict();
  }
}

// Persiste el resultado dentro de la misma transacción que mantuvo el bloqueo.
// Cualquier conteo distinto de 1 lanza y revierte todo: nunca se presenta SENT
// si no se actualizaron notificación e intento.
async function persistAuthorizedResult(
  tx: Prisma.TransactionClient,
  target: RecoveryNotificationTarget,
  result: EmailSendResult,
): Promise<void> {
  switch (result.status) {
    case 'SENT_CONFIRMED':
      await updateNotificationOrThrow(
        tx,
        target,
        {
          status: 'SENT',
          provider: result.provider,
          externalId: result.externalId,
          errorCode: null,
          leaseExpiresAt: null,
        },
        'SENDING',
      );
      await updateAttemptOrThrow(tx, target, 'SENT', 'SENT');
      return;
    case 'SIMULATED':
      await updateNotificationOrThrow(
        tx,
        target,
        {
          status: 'SIMULATED',
          provider: result.provider,
          externalId: null,
          errorCode: null,
          leaseExpiresAt: null,
        },
        'SENDING',
      );
      return;
    case 'REJECTED_CONFIRMED':
      await updateNotificationOrThrow(
        tx,
        target,
        {
          status: 'FAILED',
          provider: result.provider,
          externalId: null,
          errorCode: result.error.code,
          leaseExpiresAt: null,
        },
        'SENDING',
      );
      await updateAttemptOrThrow(tx, target, 'FAILED', 'FAILED');
      return;
    case 'OUTCOME_UNKNOWN':
      // AMBIGUOUS es terminal para el despacho automático. El intento queda
      // PENDING a la espera de reconciliación; no se reenvía.
      await updateNotificationOrThrow(
        tx,
        target,
        {
          status: 'AMBIGUOUS',
          provider: result.provider,
          externalId: null,
          errorCode: result.error.code,
          leaseExpiresAt: null,
        },
        'SENDING',
      );
      return;
    case 'NOT_CONFIGURED':
      // No hubo llamada externa: vuelve a PENDING para un futuro despacho
      // cuando se configure un proveedor.
      await updateNotificationOrThrow(
        tx,
        target,
        {
          status: 'PENDING',
          provider: result.provider,
          externalId: null,
          errorCode: 'NO_PROVIDER',
          claimedAt: null,
          leaseExpiresAt: null,
        },
        'SENDING',
      );
      return;
  }
}

function toOutcome(result: EmailSendResult): AuthorizedSendOutcome {
  switch (result.status) {
    case 'SENT_CONFIRMED':
      return { kind: 'SENT', provider: result.provider, externalId: result.externalId };
    case 'SIMULATED':
      return { kind: 'SIMULATED', provider: result.provider };
    case 'REJECTED_CONFIRMED':
      return { kind: 'REJECTED', provider: result.provider, errorCode: result.error.code };
    case 'OUTCOME_UNKNOWN':
      return { kind: 'AMBIGUOUS', provider: result.provider, errorCode: result.error.code };
    case 'NOT_CONFIGURED':
      return { kind: 'NOT_CONFIGURED', provider: result.provider };
  }
}

// La autorización falló antes de invocar al proveedor, así que está demostrado
// que no hubo envío. Se devuelve el claim a PENDING con un código seguro. Si otra
// operación ya movió la fila (o la base no responde), se deja en SENDING para
// que el lease la reclasifique de forma conservadora como AMBIGUOUS.
async function releaseUnstartedClaim(
  db: PrismaClient,
  target: RecoveryNotificationTarget,
  now: Date,
): Promise<void> {
  try {
    await db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '1000ms'`);
        await tx.notificationLog.updateMany({
          where: {
            ...scoped(target),
            type: 'RECOVERY_EMAIL',
            status: 'SENDING',
            // Solo se libera un claim todavía vigente. Un lease vencido puede
            // corresponder a una caída tras un posible envío y debe quedar
            // AMBIGUOUS, no volver a PENDING.
            leaseExpiresAt: { gt: now },
          },
          data: {
            status: 'PENDING',
            claimedAt: null,
            leaseExpiresAt: null,
            errorCode: 'AUTHORIZATION_FAILED',
          },
        });
      },
      { maxWait: 1_000, timeout: 5_000 },
    );
  } catch {
    // Se conserva SENDING: el lease lo convertirá en AMBIGUOUS sin reenviar.
  }
}

interface LockedNotification {
  id: string;
  status: NotificationStatus;
  provider: string | null;
}

// Bloquea la notificación exacta del alcance antes de decidir una resolución.
// El lock impide que dos conexiones muevan el mismo AMBIGUOUS en paralelo: la
// primera resuelve y la segunda observa el estado terminal, sin sobrescribirlo.
async function lockNotification(
  tx: Prisma.TransactionClient,
  target: RecoveryNotificationTarget,
): Promise<LockedNotification | null> {
  const rows = await tx.$queryRaw<LockedNotification[]>`
    SELECT "id", "status", "provider"
    FROM "notification_logs"
    WHERE "id" = ${target.id}
      AND "tenantId" = ${target.tenantId}
      AND "cartId" = ${target.cartId}
      AND "attemptId" = ${target.attemptId}
      AND "type" = 'RECOVERY_EMAIL'
    FOR UPDATE
  `;
  return rows[0] ?? null;
}

// Revalida el alcance de tienda dentro de la transacción de resolución manual.
// La comprobación del servicio (`findCart`) ocurre antes de abrir la
// transacción; esta lectura cierra la ventana entre esa comprobación y los
// UPDATE. `FOR SHARE` impide que un UPDATE concurrente mueva `storeId` o que un
// DELETE elimine el carrito mientras se resuelve, sin serializar dos
// resoluciones del mismo carrito: el lock de `notification_logs` sigue siendo
// el punto de serialización. Orden de locks: carts -> notification_logs.
async function lockCartScope(
  tx: Prisma.TransactionClient,
  target: RecoveryNotificationTarget,
): Promise<boolean> {
  if (!target.storeId) {
    return false;
  }
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "carts"
    WHERE "id" = ${target.cartId}
      AND "tenantId" = ${target.tenantId}
      AND "storeId" = ${target.storeId}
    FOR SHARE
  `;
  return rows.length === 1;
}

async function resolveAmbiguousInTx(
  tx: Prisma.TransactionClient,
  target: RecoveryNotificationTarget,
  resolution: InternalAmbiguousResolution,
): Promise<AmbiguousResolutionResult> {
  const locked = await lockNotification(tx, target);
  if (!locked) {
    return { status: 'NOT_FOUND' };
  }
  if (locked.status !== 'AMBIGUOUS') {
    return { status: 'ALREADY_RESOLVED', currentStatus: locked.status };
  }

  const provider = resolution.provider ?? locked.provider ?? 'unknown';
  const resolvedAt = new Date();
  const manual = resolution.manual;
  const manualFields: NotificationUpdateData = manual
    ? {
        resolutionActorUserId: manual.actorUserId,
        resolutionReason: manual.reason,
      }
    : {};

  if (resolution.kind === 'SENT') {
    await updateNotificationOrThrow(
      tx,
      target,
      {
        status: 'SENT',
        provider,
        externalId: resolution.externalId,
        errorCode: null,
        leaseExpiresAt: null,
        resolutionOutcome: 'SENT',
        resolvedAt,
        ...manualFields,
      },
      'AMBIGUOUS',
    );
    await updateAttemptOrThrow(tx, target, 'SENT', 'SENT');
    return { status: 'RESOLVED', outcome: 'SENT', resolvedAt };
  }

  await updateNotificationOrThrow(
    tx,
    target,
    {
      status: 'FAILED',
      provider,
      externalId: null,
      errorCode: resolution.errorCode,
      leaseExpiresAt: null,
      resolutionOutcome: 'FAILED',
      resolvedAt,
      ...manualFields,
    },
    'AMBIGUOUS',
  );
  await updateAttemptOrThrow(tx, target, 'FAILED', 'FAILED');
  return { status: 'RESOLVED', outcome: 'FAILED', resolvedAt };
}

export function createNotificationDispatchRepository(db: PrismaClient) {
  return {
    // Fase 1: consentimiento + claim PENDING -> SENDING en una transacción
    // corta. El claim se confirma antes de la llamada externa para que una
    // caída posterior no devuelva la fila a PENDING y permita un reenvío.
    async claimWithConsent(
      target: RecoveryNotificationTarget,
      now: Date,
      leaseMs: number,
    ): Promise<'GRANTED' | 'MISSING' | 'SKIPPED'> {
      if (!target.storeId) {
        return 'SKIPPED';
      }
      try {
        return await db.$transaction(
          async (tx): Promise<'GRANTED' | 'MISSING' | 'SKIPPED'> => {
            const active = await lockConsentRow(tx, target);
            const consent = consentFromRaw(active?.contactJson ?? null);
            if (consent === 'MISSING') {
              await updateNotificationOrThrow(
                tx,
                target,
                {
                  status: 'BLOCKED',
                  provider: 'none',
                  externalId: null,
                  errorCode: 'NO_CONSENT',
                  claimedAt: null,
                  leaseExpiresAt: null,
                },
                'PENDING',
              );
              await updateAttemptOrThrow(tx, target, 'BLOCKED', 'NO_CONSENT');
              return 'MISSING';
            }

            const claimed = await tx.notificationLog.updateMany({
              where: { ...scoped(target), type: 'RECOVERY_EMAIL', status: 'PENDING' },
              data: {
                status: 'SENDING',
                claimedAt: now,
                leaseExpiresAt: new Date(now.getTime() + leaseMs),
                errorCode: null,
              },
            });
            return claimed.count === 1 ? 'GRANTED' : 'SKIPPED';
          },
          { maxWait: NOTIFICATION_DISPATCH_LOCK_TIMEOUT_MS, timeout: 10_000 },
        );
      } catch (err) {
        // Otra operación ya movió la notificación o el intento (por ejemplo, un
        // despacho concurrente). No es un fallo de autorización: este despacho
        // simplemente no debe enviar.
        if (err instanceof NotificationDispatchPersistenceConflict) {
          return 'SKIPPED';
        }
        throw err;
      }
    },

    // Fase 2: autorización final bajo el mismo bloqueo de fila. El proveedor se
    // invoca mientras el lock está tomado, con timeout acotado; la revocación
    // que llegue después espera a que termine esta sección crítica.
    async runAuthorizedSend(
      target: RecoveryNotificationTarget,
      send: (signal: AbortSignal) => Promise<EmailSendResult>,
      options: { timeoutMs: number },
    ): Promise<AuthorizedSendOutcome> {
      if (!target.storeId) {
        return { kind: 'AUTHORIZATION_FAILED' };
      }
      let sendStarted = false;
      const externalResult: { value: EmailSendResult | null } = { value: null };
      const authorizationNow = new Date();

      try {
        return await db.$transaction(
          async (tx): Promise<AuthorizedSendOutcome> => {
            await tx.$executeRawUnsafe(
              `SET LOCAL lock_timeout = '${NOTIFICATION_DISPATCH_LOCK_TIMEOUT_MS}ms'`,
            );
            await tx.$executeRawUnsafe(
              `SET LOCAL statement_timeout = '${NOTIFICATION_DISPATCH_TX_TIMEOUT_MS}ms'`,
            );

            const active = await lockConsentRow(tx, target);
            const consent = consentFromRaw(active?.contactJson ?? null);
            if (consent === 'MISSING') {
              // La revocación ganó el bloqueo antes de esta autorización. No se
              // llama al proveedor y la notificación queda terminal.
              await updateNotificationOrThrow(
                tx,
                target,
                {
                  status: 'BLOCKED',
                  provider: 'none',
                  externalId: null,
                  errorCode: 'NO_CONSENT',
                  leaseExpiresAt: null,
                },
                'SENDING',
              );
              await updateAttemptOrThrow(tx, target, 'BLOCKED', 'NO_CONSENT');
              return { kind: 'BLOCKED' };
            }

            // El claim debe seguir vigente: si el lease venció o la fila ya no
            // está en SENDING, no se invoca al proveedor.
            await lockValidClaim(tx, target, authorizationNow);

            sendStarted = true;
            let classified: EmailSendResult;
            try {
              classified = await sendWithDeadline(send, options.timeoutMs);
            } catch (err) {
              // Cualquier excepción no tipada es ambigua: no prueba que el
              // proveedor haya rechazado el envío.
              classified = emailFailureResult(err, 'unknown');
            }
            externalResult.value = classified;

            await persistAuthorizedResult(tx, target, classified);
            return toOutcome(classified);
          },
          {
            maxWait: NOTIFICATION_DISPATCH_LOCK_TIMEOUT_MS,
            timeout: NOTIFICATION_DISPATCH_TX_TIMEOUT_MS,
          },
        );
      } catch {
        // La transacción se revirtió. Si la solicitud externa no llegó a
        // iniciarse, se puede demostrar que no hubo envío: se libera el claim a
        // PENDING para permitir un intento posterior. Si ya se había iniciado,
        // la fila queda en SENDING (claim confirmado) y el lease la llevará a
        // AMBIGUOUS; nunca a PENDING.
        if (!sendStarted) {
          await releaseUnstartedClaim(db, target, authorizationNow);
          return { kind: 'AUTHORIZATION_FAILED' };
        }
        if (externalResult.value?.status === 'SENT_CONFIRMED') {
          return {
            kind: 'CONFIRMED_UNPERSISTED',
            provider: externalResult.value.provider,
            externalId: externalResult.value.externalId,
          };
        }
        let errorCode: EmailErrorCode | null = null;
        if (
          externalResult.value?.status === 'REJECTED_CONFIRMED' ||
          externalResult.value?.status === 'OUTCOME_UNKNOWN'
        ) {
          errorCode = externalResult.value.error.code;
        }
        return { kind: 'PERSISTENCE_FAILED', errorCode };
      }
    },

    // Un claim vencido o con lease nulo no permite deducir que el envío no
    // ocurrió: la caída pudo producirse después de que el proveedor aceptara el
    // mensaje. Ambos casos se reclasifican de forma conservadora como
    // AMBIGUOUS, nunca como PENDING ni FAILED, y nunca se reenvían.
    async recoverExpiredSending(target: RecoveryNotificationTarget, now: Date): Promise<boolean> {
      return db.$transaction(async (tx) => {
        const invalid = await tx.notificationLog.updateMany({
          where: {
            ...scoped(target),
            type: 'RECOVERY_EMAIL',
            status: 'SENDING',
            OR: [{ claimedAt: null }, { leaseExpiresAt: null }],
          },
          data: {
            status: 'AMBIGUOUS',
            externalId: null,
            errorCode: 'SEND_LEASE_MISSING',
            leaseExpiresAt: null,
          },
        });
        const expired = await tx.notificationLog.updateMany({
          where: {
            ...scoped(target),
            type: 'RECOVERY_EMAIL',
            status: 'SENDING',
            leaseExpiresAt: { lte: now },
          },
          data: {
            status: 'AMBIGUOUS',
            externalId: null,
            errorCode: 'SEND_LEASE_EXPIRED',
            leaseExpiresAt: null,
          },
        });
        // El intento permanece PENDING: el resultado externo es desconocido.
        return invalid.count + expired.count > 0;
      });
    },

    async readAmbiguous(target: RecoveryNotificationTarget): Promise<AmbiguousNotification | null> {
      const row = await db.notificationLog.findFirst({
        where: { ...scoped(target), type: 'RECOVERY_EMAIL', status: 'AMBIGUOUS' },
        select: { provider: true, externalId: true },
      });
      return row ? { provider: row.provider, externalId: row.externalId } : null;
    },

    // Reconciliación con confirmación del proveedor. Solo mueve AMBIGUOUS a
    // SENT/FAILED; si otra conexión ya resolvió la fila, devuelve
    // ALREADY_RESOLVED sin sobrescribir el estado terminal.
    async resolveAmbiguous(
      target: RecoveryNotificationTarget,
      resolution: AmbiguousResolution,
    ): Promise<AmbiguousResolutionResult> {
      const internal: InternalAmbiguousResolution =
        resolution.kind === 'SENT'
          ? {
              kind: 'SENT',
              provider: resolution.provider,
              externalId: resolution.externalId,
            }
          : {
              kind: 'FAILED',
              provider: resolution.provider,
              errorCode: resolution.errorCode,
            };
      return db.$transaction((tx) => resolveAmbiguousInTx(tx, target, internal));
    },

    // Resolución manual controlada. Un operador autorizado solo puede confirmar
    // que el envío NO ocurrió (FAILED); SENT queda reservado a una confirmación
    // del proveedor vía `resolveAmbiguous`. Notificación, intento y auditoría se
    // escriben en esta misma transacción: el callback recibe el mismo
    // `TransactionClient` y, si falla, Prisma revierte las tres escrituras. No
    // se devuelve RESOLVED hasta que la transacción confirma.
    async resolveAmbiguousManually(
      target: RecoveryNotificationTarget,
      input: ManualAmbiguousResolutionInput,
      audit: (
        tx: Prisma.TransactionClient,
        resolution: Extract<AmbiguousResolutionResult, { status: 'RESOLVED' }>,
      ) => Promise<void>,
    ): Promise<AmbiguousResolutionResult> {
      return db.$transaction(async (tx) => {
        // Fail-closed si el carrito dejó de pertenecer a la tienda del target
        // entre la validación del servicio y esta transacción.
        if (!(await lockCartScope(tx, target))) {
          return { status: 'NOT_FOUND' };
        }
        const resolution = await resolveAmbiguousInTx(tx, target, {
          kind: 'FAILED',
          provider: null,
          errorCode: 'MANUAL_CONFIRMED_NOT_SENT',
          manual: input,
        });
        if (resolution.status === 'RESOLVED') {
          await audit(tx, resolution);
        }
        return resolution;
      });
    },
  };
}

export type NotificationDispatchRepository = ReturnType<
  typeof createNotificationDispatchRepository
>;
