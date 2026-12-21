import { checkoutContactSchema } from '@tienda-saas/validation';
import { getEnv, type Env } from '../../config/env.js';
import { getLogger } from '../../lib/logger.js';
import { requireDb } from '../../lib/prisma.js';
import { hashAbandonToken } from '../identity/tokens.js';
import { getEmailProvider } from '../notifications/email-factory.js';
import type { RecoveryEmailInput } from '../notifications/port.js';
import { cartDeps, generateAbandonToken } from '../storefront/cart-service.js';
import { findActiveCheckoutSession } from '../storefront/checkout-session-lock.js';
import { buildRecoveryUrl } from '../storefront/recovery-service.js';
import {
  createNotificationDispatchDeps,
  dispatchRecoveryNotification,
  type DispatchTransaction,
  type NotificationDispatchOutcome,
  type PreparedRecoveryEmail,
  type RecoveryEmailBuilder,
  type RecoveryNotificationTarget,
} from './notification-dispatch.js';
import { createNotificationDispatchRepository } from './notification-dispatch-repository.js';
import { recoveryConsentOf } from './recovery.js';

// Planificador in-process del despacho de recuperación (B5.4c-R2.1).
//
// Alcance:
//   - Toma lotes de `NotificationLog` PENDING ya creadas por el flujo manual
//     (`createManualRecoveryAttempt`) y las entrega al despachador existente
//     `dispatchRecoveryNotification`. No crea intentos, no barre carritos, no
//     duplica claims, leases, transacciones ni reglas de consentimiento y no
//     abre un camino de envío alternativo: `none` no envía y el proveedor real
//     sigue siendo el que resuelve `getEmailProvider()`.
//   - Está apagado por defecto: sin `ABANDONED_SCHEDULER_ENABLED=true` no
//     programa ninguna vuelta ni toca la base.
//   - Con proveedor `none` la vuelta se omite sin lecturas ni escrituras: el
//     despacho no podría entregar nada y sólo generaría escrituras repetidas.
//     Si un proveedor distinto de `none` devuelve NOT_CONFIGURED, el despacho
//     cierra la fila como BLOCKED/NO_PROVIDER y el intento como FAILED/FAILED,
//     de modo que el scheduler no la vuelve a reclamar en cada vuelta.
//
// Emisión del enlace (D16):
//   - El token se emite DENTRO de la fase 2 del despacho, después del claim y
//     de la autorización final bajo lock, inmediatamente antes de invocar al
//     proveedor (`prepare` de `runAuthorizedSend`). Un claim rechazado,
//     bloqueado o perdido nunca llega a emitir ni a invalidar un enlace.
//   - La invalidación de enlaces anteriores y la creación del nuevo participan
//     de la MISMA transacción del despacho: si esa transacción revierte antes
//     del envío, no queda una rotación parcial. La transacción de base no puede
//     revertir un correo ya aceptado por el proveedor: si el envío fue aceptado
//     y la persistencia falla, el despacho informa `CONFIRMED_UNPERSISTED` (o
//     `PERSISTENCE_FAILED`), la fila queda en `SENDING` y sólo llega a
//     `AMBIGUOUS` cuando vence el lease o la recuperación la reclasifica. Nunca
//     se reintenta a ciegas ni se presenta como éxito.
//   - El enlace emitido se conserva sólo si el correo pudo llegar
//     (`SENT_CONFIRMED` u `OUTCOME_UNKNOWN`). Con rechazo definitivo, proveedor
//     no configurado o simulación se invalida en la misma transacción: un
//     enlace que nunca llegó no debe bloquear el siguiente intento 24 horas.
//   - Además la fila se salta si el carrito ya tiene un enlace vigente: no se
//     rota un enlace vivo para un envío que puede no ocurrir. D16 sigue
//     vigente (el enlace más reciente gana) porque sólo se emite uno nuevo
//     cuando no queda ninguno utilizable.
//
// Recuperación de leases (B5.4c-R2.4):
//   - Cada vuelta, antes del despacho, reclama la recuperación de
//     `NotificationLog` en SENDING con lease vencido, nulo o sin `claimedAt`
//     (`recoverExpiredSending` del repositorio): pasan a AMBIGUOUS y nunca se
//     reenvían. Las actualizaciones son condicionales por fila (SENDING +
//     condición de lease), así que dos instancias pueden ejecutarla a la vez
//     sin duplicar transiciones ni necesitar locks nuevos.
//   - Corre al iniciar (primera vuelta inmediata) y en cada intervalo, dentro
//     del mismo `inFlight`: no se superpone con el despacho en esta instancia.
//
// Concurrencia y apagado:
//   - Un solo ciclo por proceso (`inFlight`): no hay solapamiento local. Entre
//     instancias la exclusión la da el claim atómico del repositorio y el
//     guard de carrito ocupado (B5.4c-R2.5: `claimWithConsent` no reclama si
//     otro intento del mismo carrito sigue en SENDING con lease vigente); el
//     scheduler no promete nada al respecto y no reemplaza leases.
//   - `stop()` no programa vueltas nuevas, corta el lote en curso antes del
//     siguiente elemento y espera la vuelta en curso (incluida la recuperación
//     de leases). Un error de un elemento o de la recuperación no bloquea el
//     resto ni deja el planificador detenido.
//   - Los logs sólo llevan identificadores internos y estados; nunca
//     destinatarios, tokens, URLs ni cuerpos de mensajes.

export interface NotificationSchedulerConfig {
  enabled: boolean;
  intervalMs: number;
  batchSize: number;
}

export type SchedulerSkipReason = 'ALREADY_RUNNING' | 'STOPPED' | 'PROVIDER_NOT_CONFIGURED';

export interface SchedulerCycleSummary {
  skipped: SchedulerSkipReason | null;
  // Filas SENDING vencidas (o sin lease) reclasificadas a AMBIGUOUS en esta
  // vuelta. No son envíos ni intentos de despacho.
  recovered: number;
  listed: number;
  attempted: number;
  sent: number;
  failed: number;
}

export interface PendingRecoveryRow {
  notificationId: string;
  tenantId: string;
  cartId: string;
  attemptId: string;
}

export interface PendingRecoveryContext {
  storeId: string;
  storeName: string;
  // `null` cuando el carrito existe pero ya no tiene consentimiento o contacto
  // válido. Se despacha igual para que el claim autorizado cierre la
  // notificación como BLOCKED/NO_CONSENT en vez de dejarla PENDING para siempre.
  to: string | null;
}

export interface NotificationSchedulerDeps {
  providerName(): string;
  // Reclasifica a AMBIGUOUS las notificaciones SENDING con lease vencido, nulo
  // o sin `claimedAt` y devuelve cuántas filas cambió. Debe ser condicional por
  // fila para ser segura entre instancias y no debe reenviar nada.
  recoverExpiredSending(limit: number, now: Date): Promise<number>;
  listPending(limit: number): Promise<PendingRecoveryRow[]>;
  loadContext(row: PendingRecoveryRow): Promise<PendingRecoveryContext | null>;
  hasActiveRecoveryLink(row: PendingRecoveryRow): Promise<boolean>;
  // Se invoca desde el despacho, después del claim autorizado y dentro de su
  // transacción. No debe llamarse antes: emitir un token invalida los enlaces
  // anteriores.
  buildEmail(
    row: PendingRecoveryRow,
    context: PendingRecoveryContext,
    tx: DispatchTransaction,
  ): Promise<PreparedRecoveryEmail>;
  dispatch(
    target: RecoveryNotificationTarget,
    buildEmail: RecoveryEmailBuilder,
  ): Promise<NotificationDispatchOutcome>;
}

export interface SchedulerLogger {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
}

export interface NotificationScheduler {
  readonly enabled: boolean;
  readonly intervalMs: number;
  providerName(): string;
  start(): void;
  stop(): Promise<void>;
  runCycle(): Promise<SchedulerCycleSummary>;
  isRunning(): boolean;
}

export const UNCONFIGURED_PROVIDER = 'none';

export function schedulerConfigFromEnv(
  env: Pick<
    Env,
    | 'ABANDONED_SCHEDULER_ENABLED'
    | 'ABANDONED_SCHEDULER_INTERVAL_MINUTES'
    | 'ABANDONED_SCHEDULER_BATCH_SIZE'
  >,
): NotificationSchedulerConfig {
  return {
    enabled: env.ABANDONED_SCHEDULER_ENABLED === 'true',
    intervalMs: env.ABANDONED_SCHEDULER_INTERVAL_MINUTES * 60_000,
    batchSize: env.ABANDONED_SCHEDULER_BATCH_SIZE,
  };
}

function emptySummary(skipped: SchedulerSkipReason | null): SchedulerCycleSummary {
  return { skipped, recovered: 0, listed: 0, attempted: 0, sent: 0, failed: 0 };
}

// Sólo el nombre de la clase y un código corto: los mensajes de Prisma o del
// proveedor pueden arrastrar datos de la operación.
function errorLabel(err: unknown): { error: string; code?: string } {
  const name = err instanceof Error && err.name ? err.name : 'UnknownError';
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.length <= 16 ? { error: name, code } : { error: name };
}

function outcomeDetail(outcome: NotificationDispatchOutcome): string {
  switch (outcome.status) {
    case 'BLOCKED':
    case 'SKIPPED':
      return outcome.reason;
    case 'REJECTED':
    case 'AMBIGUOUS':
      return outcome.errorCode;
    case 'NOT_CONFIGURED':
    case 'SIMULATED':
      return outcome.provider;
    case 'CONFIRMED_UNPERSISTED':
      return 'unpersisted';
    case 'PERSISTENCE_FAILED':
      return outcome.errorCode ?? 'none';
    case 'AUTHORIZATION_FAILED':
      // 'CLAIM' o 'PREPARATION': distingue un fallo de autorización de uno al
      // preparar el enlace. El `errorCode` persistido no cambia.
      return outcome.stage;
    default:
      return 'none';
  }
}

export function createNotificationScheduler(options: {
  config: NotificationSchedulerConfig;
  deps: NotificationSchedulerDeps;
  logger?: SchedulerLogger;
}): NotificationScheduler {
  const { config, deps } = options;
  const logger = options.logger ?? getLogger();

  // Un intervalo no positivo convierte el timer en un bucle sin espera y un
  // lote inválido no permite acotar el trabajo de cada vuelta.
  if (!Number.isInteger(config.intervalMs) || config.intervalMs <= 0) {
    throw new RangeError('ABANDONED_SCHEDULER_INTERVAL_INVALID');
  }
  if (!Number.isInteger(config.batchSize) || config.batchSize < 1) {
    throw new RangeError('ABANDONED_SCHEDULER_BATCH_INVALID');
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<SchedulerCycleSummary> | null = null;
  let stopped = false;
  let noProviderReported = false;

  function clearTimer(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function warnOutcome(row: PendingRecoveryRow, outcome: NotificationDispatchOutcome): void {
    // SIMULATED es una prueba de desarrollo, NOT_CONFIGURED y SKIPPED son
    // resultados previstos y no representan un envío. El resto sí merece
    // atención del operador.
    if (
      outcome.status === 'SIMULATED' ||
      outcome.status === 'NOT_CONFIGURED' ||
      outcome.status === 'SKIPPED'
    ) {
      return;
    }
    logger.warn(
      {
        notificationId: row.notificationId,
        status: outcome.status,
        detail: outcomeDetail(outcome),
      },
      'El despacho de recuperación no confirmó un envío',
    );
  }

  async function executeCycle(): Promise<SchedulerCycleSummary> {
    const summary = emptySummary(null);

    // Un cierre en curso no inicia trabajo nuevo.
    if (stopped) {
      summary.skipped = 'STOPPED';
      return summary;
    }

    // Sin proveedor configurado no hay entrega posible: se omite la vuelta
    // completa para no reclamar ni reescribir filas una y otra vez.
    if (deps.providerName() === UNCONFIGURED_PROVIDER) {
      summary.skipped = 'PROVIDER_NOT_CONFIGURED';
      return summary;
    }

    // Recuperación de leases vencidos: sólo reclasifica filas SENDING a
    // AMBIGUOUS (nunca a PENDING ni a SENT) y no envía nada. Un fallo acá se
    // registra y no impide intentar el despacho del lote en esta vuelta.
    try {
      summary.recovered = await deps.recoverExpiredSending(config.batchSize, new Date());
    } catch (err) {
      summary.failed += 1;
      logger.error(
        { step: 'recovery', ...errorLabel(err) },
        'El planificador no pudo recuperar notificaciones con lease vencido',
      );
    }

    // Si el apagado empezó durante la recuperación no se inicia el lote.
    if (stopped) {
      return summary;
    }

    const rows = await deps.listPending(config.batchSize);
    summary.listed = rows.length;

    for (const row of rows) {
      // El apagado corta el lote: no se empieza otro elemento y la vuelta
      // termina cuando termina el que ya estaba en curso.
      if (stopped) {
        break;
      }
      try {
        const context = await deps.loadContext(row);
        if (!context) {
          continue;
        }
        // Sin consentimiento no hay enlace que preservar: el despacho debe
        // correr para cerrar la fila como BLOCKED/NO_CONSENT. Con destinatario
        // y enlace vigente no se emite otro, porque invalidaría el que el
        // cliente ya puede usar incluso si este envío no llega a ocurrir.
        const recipient = context.to;
        if (recipient !== null && (await deps.hasActiveRecoveryLink(row))) {
          continue;
        }

        const target: RecoveryNotificationTarget = {
          id: row.notificationId,
          tenantId: row.tenantId,
          cartId: row.cartId,
          attemptId: row.attemptId,
          storeId: context.storeId,
        };
        const outcome = await deps.dispatch(target, async (tx) => {
          if (recipient === null) {
            // Carrera: el consentimiento se concedió entre la precarga y el
            // claim. Falla la preparación, se libera el claim y se reintenta.
            throw new Error('RECOVERY_RECIPIENT_UNAVAILABLE');
          }
          return deps.buildEmail(row, context, tx);
        });
        summary.attempted += 1;
        if (outcome.status === 'SENT') {
          summary.sent += 1;
        } else {
          warnOutcome(row, outcome);
        }
      } catch (err) {
        // Aislado por elemento: una fila rota no impide procesar el resto del
        // lote ni deja el planificador bloqueado.
        summary.failed += 1;
        logger.error(
          { notificationId: row.notificationId, ...errorLabel(err) },
          'El planificador no pudo procesar la notificación',
        );
      }
    }

    return summary;
  }

  function runCycle(): Promise<SchedulerCycleSummary> {
    if (inFlight) {
      return Promise.resolve(emptySummary('ALREADY_RUNNING'));
    }
    if (stopped) {
      return Promise.resolve(emptySummary('STOPPED'));
    }
    const cycle = executeCycle()
      .catch((err) => {
        // La vuelta nunca rechaza: un fallo de lectura se registra y el
        // intervalo la reintenta.
        logger.error(
          { step: 'cycle', ...errorLabel(err) },
          'El planificador no completó la vuelta',
        );
        return { ...emptySummary(null), failed: 1 };
      })
      .finally(() => {
        inFlight = null;
      });
    inFlight = cycle;
    return cycle;
  }

  function reportSummary(summary: SchedulerCycleSummary): void {
    if (summary.skipped === 'PROVIDER_NOT_CONFIGURED') {
      if (!noProviderReported) {
        noProviderReported = true;
        logger.warn(
          { provider: UNCONFIGURED_PROVIDER },
          'El planificador está activo sin proveedor de email configurado: no se despacha nada',
        );
      }
      return;
    }
    noProviderReported = false;
    if (summary.skipped !== null) {
      return;
    }
    if (summary.listed === 0 && summary.failed === 0 && summary.recovered === 0) {
      return;
    }
    logger.info(
      {
        recovered: summary.recovered,
        listed: summary.listed,
        attempted: summary.attempted,
        sent: summary.sent,
        failed: summary.failed,
      },
      'Vuelta del planificador de recuperación completada',
    );
  }

  function scheduleNext(): void {
    if (stopped) {
      return;
    }
    timer = setTimeout(() => {
      void tick();
    }, config.intervalMs);
    timer.unref?.();
  }

  async function tick(): Promise<void> {
    timer = null;
    if (stopped) {
      return;
    }
    try {
      reportSummary(await runCycle());
    } finally {
      scheduleNext();
    }
  }

  function start(): void {
    // Habilitado, sin vueltas pendientes y sin trabajo en curso. Nunca se
    // reinicia después de `stop()`.
    if (!config.enabled || stopped || timer !== null || inFlight !== null) {
      return;
    }
    void tick();
  }

  async function stop(): Promise<void> {
    stopped = true;
    clearTimer();
    const current = inFlight;
    if (!current) {
      return;
    }
    try {
      await current;
    } catch {
      // `runCycle` ya registró el fallo; el apagado no se interrumpe.
    }
  }

  return {
    enabled: config.enabled,
    intervalMs: config.intervalMs,
    providerName: () => deps.providerName(),
    start,
    stop,
    runCycle,
    isRunning: () => inFlight !== null,
  };
}

// Dependencias reales. `loadContext` sólo acepta la sesión ACTIVE canónica y el
// consentimiento explícito; el despacho los vuelve a validar bajo lock, así que
// esto es una precarga, no la autorización.
export function notificationSchedulerDeps(
  options: { testTenantIds?: string[] } = {},
): NotificationSchedulerDeps {
  if (
    options.testTenantIds &&
    (process.env['NODE_ENV'] === 'production' || options.testTenantIds.length === 0)
  ) {
    throw new Error('El alcance de tenants de prueba requiere IDs y un entorno no productivo');
  }
  const db = requireDb();
  const dispatchDeps = createNotificationDispatchDeps();
  const dispatchRepository = createNotificationDispatchRepository(db);
  const tenantScope = options.testTenantIds ? { tenantId: { in: options.testTenantIds } } : {};

  // Cursor rotativo: una fila que nunca se puede despachar (sin contexto, sin
  // consentimiento o con enlace vigente) deja de ocupar la cabeza del lote. Al
  // agotarse la cola el cursor vuelve al inicio. El orden sigue siendo
  // determinista (createdAt, id).
  let cursorId: string | null = null;

  async function listPage(limit: number, after: string | null) {
    const query = {
      where: {
        ...tenantScope,
        status: 'PENDING' as const,
        type: 'RECOVERY_EMAIL' as const,
        // Un intento que ya no está PENDING nunca puede confirmarse: el
        // repositorio rechazaría la escritura y la fila quedaría PENDING.
        attempt: { status: 'PENDING' as const },
      },
      orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
      take: limit,
      select: { id: true, tenantId: true, cartId: true, attemptId: true },
    };
    return after
      ? db.notificationLog.findMany({ ...query, cursor: { id: after }, skip: 1 })
      : db.notificationLog.findMany(query);
  }

  return {
    providerName: () => getEmailProvider().name,

    recoverExpiredSending: async (limit, now) => {
      // Mismo predicado que `recoverExpiredSending` del repositorio: SENDING con
      // lease vencido, nulo o sin `claimedAt` (caída entre claim y fase 2).
      const stale = await db.notificationLog.findMany({
        where: {
          ...tenantScope,
          status: 'SENDING',
          type: 'RECOVERY_EMAIL',
          OR: [{ claimedAt: null }, { leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit,
        select: { id: true, tenantId: true, cartId: true, attemptId: true },
      });
      let recovered = 0;
      for (const row of stale) {
        // Cada fila se actualiza de forma condicional (SENDING + lease): si otra
        // instancia ya la movió, el update no afecta filas y no se cuenta.
        const changed = await dispatchRepository.recoverExpiredSending(
          {
            id: row.id,
            tenantId: row.tenantId,
            cartId: row.cartId,
            attemptId: row.attemptId,
          },
          now,
        );
        if (changed) {
          recovered += 1;
        }
      }
      return recovered;
    },

    listPending: async (limit) => {
      let rows = await listPage(limit, cursorId);
      if (rows.length === 0 && cursorId !== null) {
        // Se agotó la cola desde el cursor: se vuelve al inicio en la misma
        // vuelta para no esperar un intervalo completo.
        cursorId = null;
        rows = await listPage(limit, null);
      }
      const last = rows[rows.length - 1];
      cursorId = last ? last.id : null;
      return rows.map((row) => ({
        notificationId: row.id,
        tenantId: row.tenantId,
        cartId: row.cartId,
        attemptId: row.attemptId,
      }));
    },

    loadContext: async (row) => {
      const cart = await db.cart.findFirst({
        where: { id: row.cartId, tenantId: row.tenantId },
        select: { storeId: true, store: { select: { name: true } } },
      });
      if (!cart) {
        return null;
      }
      const session = await findActiveCheckoutSession(db, {
        tenantId: row.tenantId,
        storeId: cart.storeId,
        cartId: row.cartId,
      });
      const parsed = checkoutContactSchema.safeParse(session?.contactJson ?? null);
      if (!parsed.success || recoveryConsentOf(parsed.data) !== 'GRANTED') {
        // El carrito existe: se devuelve contexto sin destinatario para que el
        // despacho lo cierre como BLOCKED/NO_CONSENT. Devolver null dejaría la
        // notificación PENDING para siempre y bloquearía intentos nuevos.
        return { storeId: cart.storeId, storeName: cart.store.name, to: null };
      }
      return { storeId: cart.storeId, storeName: cart.store.name, to: parsed.data.email };
    },

    // Mismo predicado que el barrido (`service.ts`): sólo un token sin usar y
    // sin vencer mantiene vivo el enlace del carrito.
    hasActiveRecoveryLink: async (row) => {
      const count = await db.abandonToken.count({
        where: {
          tenantId: row.tenantId,
          cartId: row.cartId,
          used: false,
          expiresAt: { gt: new Date() },
        },
      });
      return count > 0;
    },

    buildEmail: async (row, context, tx) => {
      if (context.to === null) {
        throw new Error('RECOVERY_RECIPIENT_UNAVAILABLE');
      }
      // Emite el enlace en el momento del envío, ya autorizado y dentro de la
      // transacción del despacho: la invalidación de enlaces anteriores y la
      // creación del nuevo se confirman con el claim o revierten con él. El
      // vencimiento se lee de la fila recién creada (misma transacción) para no
      // repetir el cálculo con otro reloj.
      const token = await generateAbandonToken(cartDeps(), row.cartId, row.tenantId, tx, {
        cartScopeLocked: true,
      });
      const created = await tx.abandonToken.findUnique({
        where: { tokenHash: hashAbandonToken(token) },
        select: { expiresAt: true },
      });
      if (!created) {
        throw new Error('ABANDON_TOKEN_NOT_PERSISTED');
      }
      const email: RecoveryEmailInput = {
        to: context.to,
        storeName: context.storeName,
        recoveryUrl: buildRecoveryUrl(token),
        cartId: row.cartId,
        tenantId: row.tenantId,
        expiresAt: created.expiresAt,
      };
      return { email, tokenHash: hashAbandonToken(token) };
    },

    dispatch: (target, buildEmail) =>
      dispatchRecoveryNotification(dispatchDeps, target, buildEmail),
  };
}

// Devuelve `null` cuando el planificador está deshabilitado: la API arranca sin
// planificar trabajo (D09) y sin tocar la base ni el proveedor de email.
export function createConfiguredNotificationScheduler(): NotificationScheduler | null {
  const config = schedulerConfigFromEnv(getEnv());
  if (!config.enabled) {
    return null;
  }
  return createNotificationScheduler({
    config,
    deps: notificationSchedulerDeps(),
    logger: getLogger(),
  });
}
