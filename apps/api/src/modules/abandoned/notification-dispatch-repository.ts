import type { NotificationStatus, Prisma, PrismaClient } from '@prisma/client';
import {
  emailFailureResult,
  type EmailErrorCode,
  type EmailSendResult,
} from '../notifications/email-port.js';
import { lockAbandonmentCart } from '../storefront/cart-lock.js';
import { lockActiveCheckoutSession } from '../storefront/checkout-session-lock.js';
import { ActiveAbandonTokenError } from '../storefront/cart-service.js';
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
// Orden adicional por carrito: advisory -> Cart -> CheckoutSession ->
// NotificationLog -> AbandonToken. El claim y el despacho adquieren el prefijo
// advisory/Cart antes de consultar el consentimiento o mutar la notificación.
// La llamada externa ocurre dentro de la transacción que mantiene el bloqueo,
// con límites explícitos: `lock_timeout`, `statement_timeout`, timeout del
// proveedor y lease del claim. No se mantiene un lock indefinido.

export const NOTIFICATION_DISPATCH_LOCK_TIMEOUT_MS = 5_000;
export const NOTIFICATION_DISPATCH_TX_TIMEOUT_MS = 30_000;

// Cliente de una transacción interactiva de Prisma. La preparación autorizada
// del envío (emisión del enlace de recuperación) lo recibe para participar de
// la misma transacción que el claim y la autorización: si la transacción
// revierte, la rotación del token también revierte.
export type DispatchTransaction = Prisma.TransactionClient;

// Resultado de la preparación autorizada. `tokenHash` identifica el enlace
// emitido para este envío: si el envío termina en un resultado que demuestra
// que el correo no llegó al cliente, ese token se invalida en la misma
// transacción para que no bloquee el siguiente intento de recuperación.
export interface PreparedDispatch {
  tokenHash?: string;
}

export type AuthorizedSendOutcome =
  | { kind: 'BLOCKED'; reason?: 'NO_CONSENT' | 'CART_NOT_ABANDONED' }
  | { kind: 'SKIPPED_ACTIVE_TOKEN' }
  | { kind: 'SENT'; provider: string; externalId: string | null }
  | { kind: 'SIMULATED'; provider: string }
  | { kind: 'REJECTED'; provider: string; errorCode: EmailErrorCode }
  | { kind: 'AMBIGUOUS'; provider: string; errorCode: EmailErrorCode }
  | { kind: 'NOT_CONFIGURED'; provider: string }
  | { kind: 'CONFIRMED_UNPERSISTED'; provider: string; externalId: string | null }
  | { kind: 'PERSISTENCE_FAILED'; errorCode: EmailErrorCode | null }
  // `stage` separa el fallo de claim/autorización de un fallo al preparar el
  // contenido (emisión del enlace). El `errorCode` persistido sigue siendo
  // `AUTHORIZATION_FAILED` para no introducir un valor administrativo nuevo.
  | { kind: 'AUTHORIZATION_FAILED'; stage: 'CLAIM' | 'PREPARATION' };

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

// Comprueba que el carrito del alcance siga ABANDONED. Un carrito recuperado
// (ACTIVE) o vencido/convertido no debe recibir un recordatorio nuevo ni rotar
// su enlace. Si la fila no aparece en el alcance (carrito ajeno a la tienda), se
// devuelve UNKNOWN y decide la validación de consentimiento, que ya falla
// cerrada como MISSING.
//
// Con `lock: true` reafirma el estado manteniendo el lock Cart SHARE que el
// caller adquirió después del advisory y antes de cualquier fila posterior.
async function cartRecoverability(
  tx: Prisma.TransactionClient,
  target: RecoveryNotificationTarget,
  options: { lock?: boolean } = {},
): Promise<'ABANDONED' | 'NOT_ABANDONED' | 'UNKNOWN'> {
  if (!target.storeId) {
    return 'UNKNOWN';
  }
  const rows = options.lock
    ? await tx.$queryRaw<Array<{ status: string }>>`
        SELECT "status"
        FROM "carts"
        WHERE "id" = ${target.cartId}
          AND "tenantId" = ${target.tenantId}
          AND "storeId" = ${target.storeId}
        FOR SHARE
      `
    : await tx.$queryRaw<Array<{ status: string }>>`
        SELECT "status"
        FROM "carts"
        WHERE "id" = ${target.cartId}
          AND "tenantId" = ${target.tenantId}
          AND "storeId" = ${target.storeId}
      `;
  const row = rows[0];
  if (!row) {
    return 'UNKNOWN';
  }
  return row.status === 'ABANDONED' ? 'ABANDONED' : 'NOT_ABANDONED';
}

// Bloquea la notificación reclamada y verifica que el claim siga vigente. El
// bloqueo impide que `recoverExpiredSending` la pase a AMBIGUOUS mientras se
// está invocando al proveedor.
async function lockValidClaim(
  tx: Prisma.TransactionClient,
  target: RecoveryNotificationTarget,
): Promise<Date> {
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
  // The notification row lock is held before the lease clock is sampled.
  const authorizedAt = new Date();
  if (
    !row ||
    row.status !== 'SENDING' ||
    !claimedAt ||
    !leaseExpiresAt ||
    leaseExpiresAt.getTime() <= authorizedAt.getTime()
  ) {
    throw new NotificationClaimInvalid();
  }
  return leaseExpiresAt;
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
      // Simulación sin envío real (mock de desarrollo): la notificación queda
      // SIMULATED y el intento se cierra como FAILED (no SENT), de modo que
      // ambos estados son coherentes y el intento no queda PENDING para
      // siempre. No se crea ningún enlace entregable: el descarte posterior se
      // encarga de invalidar el token emitido.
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
      await updateAttemptOrThrow(tx, target, 'FAILED', 'FAILED');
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
      // No hubo llamada externa porque el proveedor no está configurado. Se
      // cierra la notificación como BLOCKED/NO_PROVIDER y el intento como
      // FAILED/FAILED: no es un envío aceptado ni debe quedar PENDING para que
      // el scheduler la reclame en cada vuelta rotando enlaces sin enviar nada.
      // Un intento nuevo puede crearse cuando exista un proveedor operativo.
      await updateNotificationOrThrow(
        tx,
        target,
        {
          status: 'BLOCKED',
          provider: result.provider,
          externalId: null,
          errorCode: 'NO_PROVIDER',
          claimedAt: null,
          leaseExpiresAt: null,
        },
        'SENDING',
      );
      await updateAttemptOrThrow(tx, target, 'FAILED', 'FAILED');
      return;
  }
}

// Un enlace emitido para un envío que no llegó al cliente no debe quedar
// activo: bloquearía el siguiente intento de recuperación hasta su vencimiento
// (24 h). Sólo se conserva cuando el correo pudo llegar —aceptación confirmada
// o resultado incierto— porque en el caso ambiguo el proveedor pudo haberlo
// aceptado antes del fallo.
export function keepsRecoveryLink(status: EmailSendResult['status']): boolean {
  return status === 'SENT_CONFIRMED' || status === 'OUTCOME_UNKNOWN';
}

// Invalida (no borra) el token emitido en esta preparación. Es idempotente: si
// ya se consumió o no existe, el conteo es 0 y la transacción continúa. Corre
// dentro de la transacción del despacho, así que la invalidación y el resultado
// persistido se confirman o revierten juntos.
async function discardUndeliveredLink(
  tx: Prisma.TransactionClient,
  target: RecoveryNotificationTarget,
  tokenHash: string,
): Promise<void> {
  await tx.abandonToken.updateMany({
    where: { tokenHash, cartId: target.cartId, tenantId: target.tenantId, used: false },
    data: { used: true },
  });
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
    ): Promise<'GRANTED' | 'MISSING' | 'NOT_RECOVERABLE' | 'SKIPPED'> {
      if (!target.storeId) {
        return 'SKIPPED';
      }
      try {
        return await db.$transaction(
          async (tx): Promise<'GRANTED' | 'MISSING' | 'NOT_RECOVERABLE' | 'SKIPPED'> => {
            const cart = await lockAbandonmentCart(tx, {
              cartId: target.cartId,
              tenantId: target.tenantId,
              storeId: target.storeId,
            });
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

            if (!cart || cart.status !== 'ABANDONED') {
              await updateNotificationOrThrow(
                tx,
                target,
                {
                  status: 'BLOCKED',
                  provider: 'none',
                  externalId: null,
                  errorCode: 'CART_NOT_ABANDONED',
                  claimedAt: null,
                  leaseExpiresAt: null,
                },
                'PENDING',
              );
              await updateAttemptOrThrow(tx, target, 'FAILED', 'FAILED');
              return 'NOT_RECOVERABLE';
            }

            // Idempotencia por carrito: mientras otro intento del mismo carrito
            // tenga una notificación SENDING con lease vigente, no se reclama
            // una segunda. El advisory/Cart y CheckoutSession ACTIVE serializan
            // esta decisión entre instancias; carritos distintos no comparten
            // esos locks ni filas.
            const otherInFlight = await tx.notificationLog.count({
              where: {
                tenantId: target.tenantId,
                cartId: target.cartId,
                type: 'RECOVERY_EMAIL',
                status: 'SENDING',
                NOT: { id: target.id },
                OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { gt: now } }],
              },
            });
            if (otherInFlight > 0) {
              return 'SKIPPED';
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
      prepare?: (tx: DispatchTransaction) => Promise<PreparedDispatch | void>,
    ): Promise<AuthorizedSendOutcome> {
      if (!target.storeId) {
        return { kind: 'AUTHORIZATION_FAILED', stage: 'CLAIM' };
      }
      let sendStarted = false;
      let preparing = false;
      let preparedInTx: PreparedDispatch | void = undefined;
      const externalResult: { value: EmailSendResult | null } = { value: null };
      const claimStartedAt = new Date();

      try {
        return await db.$transaction(
          async (tx): Promise<AuthorizedSendOutcome> => {
            await tx.$executeRawUnsafe(
              `SET LOCAL lock_timeout = '${NOTIFICATION_DISPATCH_LOCK_TIMEOUT_MS}ms'`,
            );
            await tx.$executeRawUnsafe(
              `SET LOCAL statement_timeout = '${NOTIFICATION_DISPATCH_TX_TIMEOUT_MS}ms'`,
            );

            const cart = await lockAbandonmentCart(tx, {
              cartId: target.cartId,
              tenantId: target.tenantId,
              storeId: target.storeId,
            });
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
                  claimedAt: null,
                  leaseExpiresAt: null,
                },
                'SENDING',
              );
              await updateAttemptOrThrow(tx, target, 'BLOCKED', 'NO_CONSENT');
              return { kind: 'BLOCKED' };
            }

            if (!cart || cart.status !== 'ABANDONED') {
              // El carrito se recuperó o venció entre el claim y la
              // autorización final. No se envía ni se rota un enlace nuevo.
              await updateNotificationOrThrow(
                tx,
                target,
                {
                  status: 'BLOCKED',
                  provider: 'none',
                  externalId: null,
                  errorCode: 'CART_NOT_ABANDONED',
                  claimedAt: null,
                  leaseExpiresAt: null,
                },
                'SENDING',
              );
              await updateAttemptOrThrow(tx, target, 'FAILED', 'FAILED');
              return { kind: 'BLOCKED', reason: 'CART_NOT_ABANDONED' };
            }

            // El claim debe seguir vigente: si el lease venció o la fila ya no
            // está en SENDING, no se invoca al proveedor.
            const leaseExpiresAt = await lockValidClaim(tx, target);

            // Preparación autorizada del contenido (emisión del enlace de
            // recuperación). Corre bajo el mismo lock y dentro de esta
            // transacción, después de la autorización final y antes de marcar
            // el envío como iniciado: la invalidación de enlaces anteriores y la
            // creación del nuevo se confirman o revierten con el claim. Si
            // falla, la transacción revierte, el claim vuelve a PENDING y queda
            // demostrado que no hubo llamada externa.
            if (prepare) {
              preparing = true;
              try {
                preparedInTx = await prepare(tx);
              } catch (err) {
                if (err instanceof ActiveAbandonTokenError) {
                  preparing = false;
                  const currentConsent = consentFromRaw(
                    (await lockConsentRow(tx, target))?.contactJson ?? null,
                  );
                  if (currentConsent === 'MISSING') {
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
                      'SENDING',
                    );
                    await updateAttemptOrThrow(tx, target, 'BLOCKED', 'NO_CONSENT');
                    return { kind: 'BLOCKED', reason: 'NO_CONSENT' };
                  }
                  if ((await cartRecoverability(tx, target)) !== 'ABANDONED') {
                    await updateNotificationOrThrow(
                      tx,
                      target,
                      {
                        status: 'BLOCKED',
                        provider: 'none',
                        externalId: null,
                        errorCode: 'CART_NOT_ABANDONED',
                        claimedAt: null,
                        leaseExpiresAt: null,
                      },
                      'SENDING',
                    );
                    await updateAttemptOrThrow(tx, target, 'FAILED', 'FAILED');
                    return { kind: 'BLOCKED', reason: 'CART_NOT_ABANDONED' };
                  }
                  await updateNotificationOrThrow(
                    tx,
                    target,
                    {
                      status: 'PENDING',
                      provider: 'none',
                      externalId: null,
                      errorCode: 'ACTIVE_TOKEN',
                      claimedAt: null,
                      leaseExpiresAt: null,
                    },
                    'SENDING',
                  );
                  return { kind: 'SKIPPED_ACTIVE_TOKEN' };
                }
                throw err;
              }
              preparing = false;
            }

            // Reafirma el alcance y el estado después de preparar el enlace. El
            // Cart FOR SHARE adquirido al inicio sigue vigente, por lo que un
            // cambio de estado concurrente no puede confirmarse antes del envío.
            // Si el carrito no es recuperable, se cierran ambos registros y se
            // descarta el enlace en esta transacción.
            if ((await cartRecoverability(tx, target, { lock: true })) !== 'ABANDONED') {
              await updateNotificationOrThrow(
                tx,
                target,
                {
                  status: 'BLOCKED',
                  provider: 'none',
                  externalId: null,
                  errorCode: 'CART_NOT_ABANDONED',
                  claimedAt: null,
                  leaseExpiresAt: null,
                },
                'SENDING',
              );
              await updateAttemptOrThrow(tx, target, 'FAILED', 'FAILED');
              if (preparedInTx?.tokenHash) {
                await discardUndeliveredLink(tx, target, preparedInTx.tokenHash);
              }
              return { kind: 'BLOCKED', reason: 'CART_NOT_ABANDONED' };
            }

            if (leaseExpiresAt.getTime() <= Date.now()) {
              throw new NotificationClaimInvalid();
            }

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
            // El enlace emitido en esta preparación sólo sobrevive cuando el
            // correo pudo llegar al cliente. Con rechazo definitivo, proveedor
            // no configurado o simulación se invalida: ese enlace nunca llegó y
            // bloquearía el siguiente intento hasta su vencimiento (24 h).
            if (preparedInTx?.tokenHash && !keepsRecoveryLink(classified.status)) {
              await discardUndeliveredLink(tx, target, preparedInTx.tokenHash);
            }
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
          await releaseUnstartedClaim(db, target, claimStartedAt);
          return {
            kind: 'AUTHORIZATION_FAILED',
            stage: preparing ? 'PREPARATION' : 'CLAIM',
          };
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
