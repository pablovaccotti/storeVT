import { getEnv } from '../../config/env.js';
import { getLogger } from '../../lib/logger.js';
import { requireDb } from '../../lib/prisma.js';
import { getEmailProvider } from '../notifications/email-factory.js';
import { canReconcileWithProvider } from '../notifications/email-port.js';
import type {
  EmailErrorCode,
  EmailProvider,
  EmailReconciliationInput,
  EmailReconciliationResult,
  EmailSendResult,
} from '../notifications/email-port.js';
import type { RecoveryEmailInput } from '../notifications/port.js';
import {
  buildRecoveryEmailMessage,
  recoveryEmailIdempotencyKey,
} from '../notifications/recovery-email.js';
import {
  createNotificationDispatchRepository,
  type AmbiguousNotification,
  type AmbiguousResolution,
  type AmbiguousResolutionResult,
  type AuthorizedSendOutcome,
  type DispatchTransaction,
  type PreparedDispatch,
} from './notification-dispatch-repository.js';

export type { DispatchTransaction };

// Despacho de una notificación de recuperación (B5.4b-R1/R2).
//
// Semántica de consentimiento y envío:
//   1. Fase de claim: bajo bloqueo de fila de la única CheckoutSession ACTIVE
//      del carrito, se valida `recoveryOptIn` y se pasa PENDING -> SENDING. Si
//      el consentimiento no está vigente, la notificación queda
//      BLOCKED/NO_CONSENT y no se llama al proveedor.
//   2. Fase de autorización final: se vuelve a tomar el mismo bloqueo sobre la
//      misma fila canónica, se relee el consentimiento y, solo si sigue
//      vigente, se invoca al proveedor mientras el lock permanece tomado. La
//      revocación que llega después espera a que termine la sección crítica.
//
// Punto de linealización: la adquisición exitosa del bloqueo de fila en la
// fase 2 seguida de la lectura de `recoveryOptIn === true`. Si la revocación
// confirma antes, el despacho observa MISSING y se bloquea. Si el despacho
// obtiene primero el bloqueo, la revocación espera. Una vez iniciada la
// solicitud externa no se promete cancelación retroactiva.
//
// El planificador in-process (B5.4c-R2) reutiliza este despacho; no hay colas
// ni reintentos automáticos propios. El contenido del mensaje puede prepararse
// dentro de la fase 2 (`prepare`): así un claim rechazado o bloqueado nunca
// emite ni invalida un enlace de recuperación.

export interface RecoveryNotificationTarget {
  id: string;
  tenantId: string;
  cartId: string;
  attemptId: string;
  storeId?: string;
}

// Contenido preparado dentro de la fase 2. `tokenHash` identifica el enlace
// emitido para este envío concreto: si el resultado demuestra que el correo no
// llegó al cliente (rechazo definitivo, proveedor no configurado o simulación),
// el repositorio invalida ese token dentro de la misma transacción para que no
// bloquee el siguiente intento. Con SENT_CONFIRMED y OUTCOME_UNKNOWN se
// conserva, porque el enlace pudo llegar al cliente.
export interface PreparedRecoveryEmail {
  email: RecoveryEmailInput;
  tokenHash?: string;
}

// Constructor diferido del mensaje. Se ejecuta dentro de la fase 2, después de
// la autorización final bajo lock y antes de invocar al proveedor, para emitir
// el enlace sólo cuando el envío va a intentarse de verdad. Recibe la
// transacción del despacho para que la rotación del token participe de ella.
export type RecoveryEmailBuilder = (tx: DispatchTransaction) => Promise<PreparedRecoveryEmail>;

export interface NotificationReconciliationInput extends EmailReconciliationInput {
  provider: string | null;
}

// Guard puro y reutilizable: sin capacidad declarada, sin método implementado
// o con un proveedor distinto al que originó la notificación, no se consulta
// nada y se conserva el resultado desconocido. Así la garantía no depende de
// que un llamador recuerde repetir las comprobaciones.
export async function reconcileWithEmailProvider(
  provider: EmailProvider,
  input: NotificationReconciliationInput,
): Promise<EmailReconciliationResult> {
  if (!canReconcileWithProvider(provider)) {
    return { status: 'OUTCOME_UNKNOWN' };
  }
  if (input.provider && input.provider !== provider.name) {
    // El proveedor configurado ya no es el que emitió el mensaje.
    return { status: 'OUTCOME_UNKNOWN' };
  }
  return provider.reconcile({
    idempotencyKey: input.idempotencyKey,
    externalId: input.externalId,
  });
}

export interface NotificationDispatchDeps {
  claimWithConsent(
    target: RecoveryNotificationTarget,
    now: Date,
    leaseMs: number,
  ): Promise<'GRANTED' | 'MISSING' | 'NOT_RECOVERABLE' | 'SKIPPED'>;
  runAuthorizedSend(
    target: RecoveryNotificationTarget,
    send: (signal: AbortSignal) => Promise<EmailSendResult>,
    options: { timeoutMs: number },
    prepare?: (tx: DispatchTransaction) => Promise<PreparedDispatch | void>,
  ): Promise<AuthorizedSendOutcome>;
  send(
    target: RecoveryNotificationTarget,
    input: RecoveryEmailInput,
    signal?: AbortSignal,
  ): Promise<EmailSendResult>;
  readAmbiguous(target: RecoveryNotificationTarget): Promise<AmbiguousNotification | null>;
  reconcile(input: NotificationReconciliationInput): Promise<EmailReconciliationResult>;
  resolveAmbiguous(
    target: RecoveryNotificationTarget,
    resolution: AmbiguousResolution,
  ): Promise<AmbiguousResolutionResult>;
}

export type NotificationDispatchOutcome =
  | { status: 'SENT'; provider: string; externalId: string | null }
  | { status: 'SIMULATED'; provider: string }
  | { status: 'NOT_CONFIGURED'; provider: string }
  | { status: 'REJECTED'; errorCode: EmailErrorCode }
  | { status: 'AMBIGUOUS'; errorCode: EmailErrorCode }
  | { status: 'BLOCKED'; reason: 'NO_CONSENT' | 'CART_NOT_ABANDONED' }
  | { status: 'CONFIRMED_UNPERSISTED'; provider: string; externalId: string | null }
  | { status: 'PERSISTENCE_FAILED'; errorCode: EmailErrorCode | null }
  | { status: 'AUTHORIZATION_FAILED'; stage: 'CLAIM' | 'PREPARATION' }
  | { status: 'SKIPPED'; reason: 'ALREADY_CLAIMED' | 'ACTIVE_TOKEN' };

export type NotificationReconciliationOutcome =
  | { status: 'NOT_AMBIGUOUS' }
  | { status: 'STILL_AMBIGUOUS' }
  | { status: 'ALREADY_RESOLVED' }
  | { status: 'SENT' }
  | { status: 'REJECTED' }
  | { status: 'PERSISTENCE_FAILED' };

export const NOTIFICATION_SEND_LEASE_MS = 60_000;
// Debe ser menor que el timeout de la transacción que mantiene el lock.
export const NOTIFICATION_SEND_TIMEOUT_MS = 10_000;

function warnDispatch(target: RecoveryNotificationTarget, step: string, message: string): void {
  getLogger().warn({ notificationId: target.id, attemptId: target.attemptId, step }, message);
}

export async function dispatchRecoveryNotification(
  deps: NotificationDispatchDeps,
  target: RecoveryNotificationTarget,
  email: RecoveryEmailInput | RecoveryEmailBuilder,
): Promise<NotificationDispatchOutcome> {
  let claim: 'GRANTED' | 'MISSING' | 'NOT_RECOVERABLE' | 'SKIPPED';
  try {
    claim = await deps.claimWithConsent(target, new Date(), NOTIFICATION_SEND_LEASE_MS);
  } catch {
    warnDispatch(
      target,
      'claimWithConsent',
      'El despacho no pudo reclamar la notificación ni validar el consentimiento',
    );
    return { status: 'AUTHORIZATION_FAILED', stage: 'CLAIM' };
  }

  if (claim === 'SKIPPED') {
    // Otro despachador ganó el claim o la notificación ya es terminal.
    return { status: 'SKIPPED', reason: 'ALREADY_CLAIMED' };
  }
  if (claim === 'MISSING') {
    // Revocación confirmada antes del claim: no se invoca al proveedor.
    return { status: 'BLOCKED', reason: 'NO_CONSENT' };
  }
  if (claim === 'NOT_RECOVERABLE') {
    // El carrito ya no está ABANDONED; el repositorio cerró ambos registros.
    return { status: 'BLOCKED', reason: 'CART_NOT_ABANDONED' };
  }

  let outcome: AuthorizedSendOutcome;
  try {
    // Sin builder, el llamador ya preparó el mensaje y la llamada conserva
    // exactamente el mismo contrato que antes (tres argumentos).
    const builder: RecoveryEmailBuilder | null = typeof email === 'function' ? email : null;
    const prepared: { value: RecoveryEmailInput | null } = {
      value: builder ? null : (email as RecoveryEmailInput),
    };
    const sendPrepared = (signal: AbortSignal) => {
      const input = prepared.value;
      if (!input) {
        throw new Error('RECOVERY_EMAIL_NOT_PREPARED');
      }
      return deps.send(target, input, signal);
    };
    const options = { timeoutMs: NOTIFICATION_SEND_TIMEOUT_MS };
    if (builder) {
      const build = builder;
      outcome = await deps.runAuthorizedSend(target, sendPrepared, options, async (tx) => {
        // Se ejecuta dentro de la fase 2, después de la autorización final y
        // dentro de la misma transacción del claim.
        const built = await build(tx);
        prepared.value = built.email;
        // El hash vuelve al repositorio: si el resultado demuestra que el correo
        // no llegó al cliente, invalida ese enlace en la misma transacción.
        return { tokenHash: built.tokenHash };
      });
    } else {
      outcome = await deps.runAuthorizedSend(target, sendPrepared, options);
    }
  } catch {
    warnDispatch(
      target,
      'runAuthorizedSend',
      'El despacho perdió el resultado de la sección crítica de envío',
    );
    // El claim ya está confirmado; un fallo inesperado de la fase 2 deja la
    // fila en SENDING y el lease la clasificará como AMBIGUOUS.
    return { status: 'PERSISTENCE_FAILED', errorCode: null };
  }

  switch (outcome.kind) {
    case 'SKIPPED_ACTIVE_TOKEN':
      return { status: 'SKIPPED', reason: 'ACTIVE_TOKEN' };
    case 'BLOCKED':
      // Revocación o cambio de estado confirmados entre el claim y la
      // autorización final.
      return { status: 'BLOCKED', reason: outcome.reason ?? 'NO_CONSENT' };
    case 'SENT':
      return { status: 'SENT', provider: outcome.provider, externalId: outcome.externalId };
    case 'SIMULATED':
      return { status: 'SIMULATED', provider: outcome.provider };
    case 'REJECTED':
      return { status: 'REJECTED', errorCode: outcome.errorCode };
    case 'AMBIGUOUS':
      return { status: 'AMBIGUOUS', errorCode: outcome.errorCode };
    case 'NOT_CONFIGURED':
      return { status: 'NOT_CONFIGURED', provider: outcome.provider };
    case 'CONFIRMED_UNPERSISTED':
      warnDispatch(
        target,
        'persistSent',
        'El proveedor confirmó el envío pero la transacción no pudo persistirlo',
      );
      return {
        status: 'CONFIRMED_UNPERSISTED',
        provider: outcome.provider,
        externalId: outcome.externalId,
      };
    case 'PERSISTENCE_FAILED':
      warnDispatch(target, 'persistResult', 'El despacho no pudo persistir el resultado externo');
      return { status: 'PERSISTENCE_FAILED', errorCode: outcome.errorCode };
    case 'AUTHORIZATION_FAILED':
      // `stage` distingue el fallo de autorización/claim de un fallo al preparar
      // el contenido (emisión del enlace). El `errorCode` persistido no cambia.
      return { status: 'AUTHORIZATION_FAILED', stage: outcome.stage };
  }
}

// Reconciliación manual/futura de un resultado ambiguo. Solo se ejecuta si el
// proveedor declara soporte y devuelve una confirmación. Sin mecanismo de
// consulta, la notificación permanece AMBIGUOUS y nunca se reenvía sola.
export async function reconcileRecoveryNotification(
  deps: NotificationDispatchDeps,
  target: RecoveryNotificationTarget,
): Promise<NotificationReconciliationOutcome> {
  const ambiguous = await deps.readAmbiguous(target);
  if (!ambiguous) {
    return { status: 'NOT_AMBIGUOUS' };
  }

  let result: EmailReconciliationResult;
  try {
    result = await deps.reconcile({
      provider: ambiguous.provider,
      idempotencyKey: recoveryEmailIdempotencyKey(target.id),
      externalId: ambiguous.externalId,
    });
  } catch {
    warnDispatch(
      target,
      'reconcile',
      'La reconciliación no pudo consultar el estado del proveedor',
    );
    return { status: 'STILL_AMBIGUOUS' };
  }

  if (result.status === 'OUTCOME_UNKNOWN') {
    return { status: 'STILL_AMBIGUOUS' };
  }

  const provider = ambiguous.provider ?? 'unknown';
  const resolution: AmbiguousResolution =
    result.status === 'SENT_CONFIRMED'
      ? { kind: 'SENT', provider, externalId: result.externalId }
      : { kind: 'REJECTED', provider, errorCode: result.error.code };

  try {
    const resolved = await deps.resolveAmbiguous(target, resolution);
    if (resolved.status === 'ALREADY_RESOLVED') {
      // Otra conexión resolvió la misma fila entre la lectura y el lock. No se
      // sobrescribe el resultado terminal.
      return { status: 'ALREADY_RESOLVED' };
    }
    if (resolved.status === 'NOT_FOUND') {
      return { status: 'PERSISTENCE_FAILED' };
    }
    return { status: resolved.outcome === 'SENT' ? 'SENT' : 'REJECTED' };
  } catch {
    warnDispatch(
      target,
      'resolveAmbiguous',
      'La reconciliación no pudo persistir el resultado confirmado',
    );
    return { status: 'PERSISTENCE_FAILED' };
  }
}

export function createNotificationDispatchDeps(): NotificationDispatchDeps {
  const db = requireDb();
  const repository = createNotificationDispatchRepository(db);
  return {
    claimWithConsent: (target, now, leaseMs) => repository.claimWithConsent(target, now, leaseMs),
    runAuthorizedSend: (target, send, options, prepare) =>
      repository.runAuthorizedSend(target, send, options, prepare),
    send: (target, input, signal) => {
      const env = getEnv();
      const message = buildRecoveryEmailMessage(input, {
        from: env.EMAIL_FROM,
        replyTo: env.EMAIL_REPLY_TO,
        idempotencyKey: recoveryEmailIdempotencyKey(target.id),
      });
      return getEmailProvider().send(message, signal ? { signal } : undefined);
    },
    readAmbiguous: (target) => repository.readAmbiguous(target),
    reconcile: (input) => reconcileWithEmailProvider(getEmailProvider(), input),
    resolveAmbiguous: (target, resolution) => repository.resolveAmbiguous(target, resolution),
  };
}
