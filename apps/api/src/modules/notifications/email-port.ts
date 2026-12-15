import type { EmailWebhookPort } from './webhook-port.js';

// Puerto interno de email transaccional (B5.4b-R1/R2). El dominio de
// recuperación no conoce Resend, Brevo ni SendGrid: solo entrega un mensaje y
// recibe una clasificación explícita del resultado. Ningún adaptador puede
// afirmar un envío real sin una confirmación del proveedor y ninguna excepción
// genérica se interpreta como rechazo definitivo.

export type EmailErrorCode =
  | 'NOT_CONFIGURED'
  | 'AUTH'
  | 'RATE_LIMITED'
  | 'INVALID_RECIPIENT'
  | 'INVALID_REQUEST'
  | 'PROVIDER_ERROR'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'UNKNOWN';

export interface EmailError {
  code: EmailErrorCode;
  /** Mensaje sanitizado: nunca incluye cuerpo del proveedor, token ni email. */
  message: string;
  /** Pista operativa; no habilita reintentos automáticos por sí sola. */
  retryable: boolean;
}

export interface EmailMessage {
  to: string;
  from?: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
  /**
   * Identidad estable de la operación lógica. Se deriva del id persistente de
   * NotificationLog, nunca de un token, fecha o intento de envío. El mismo
   * valor debe reutilizarse en cualquier reintento o reconciliación.
   */
  idempotencyKey: string;
}

// Contrato explícito del proveedor. `SENT_CONFIRMED` solo se usa cuando el
// proveedor aceptó el mensaje para su procesamiento; no prueba que haya llegado
// a la bandeja. `REJECTED_CONFIRMED` solo cuando puede garantizar que el envío
// no ocurrió; `OUTCOME_UNKNOWN` cubre timeout, desconexión, respuesta ilegible o
// cualquier fallo del que no se pueda deducir el resultado. `NOT_CONFIGURED` no
// es un intento de envío.
export type EmailSendResult =
  | { status: 'SENT_CONFIRMED'; provider: string; externalId: string | null }
  | { status: 'REJECTED_CONFIRMED'; provider: string; error: EmailError }
  | { status: 'OUTCOME_UNKNOWN'; provider: string; error: EmailError }
  | { status: 'SIMULATED'; provider: string; externalId: null }
  | { status: 'NOT_CONFIGURED'; provider: string };

// Aceptación ≠ entrega. Esta clasificación permite que el dominio y la UI no
// confundan "el proveedor aceptó el mensaje" con "el correo fue entregado". La
// entrega, el rebote y la queja solo se conocen por webhook o reconciliación.
export type EmailAcceptanceStatus =
  'ACCEPTED' | 'REJECTED' | 'SIMULATED' | 'NOT_ATTEMPTED' | 'UNKNOWN';

export function acceptanceStatusFromSendResult(result: EmailSendResult): EmailAcceptanceStatus {
  switch (result.status) {
    case 'SENT_CONFIRMED':
      return 'ACCEPTED';
    case 'REJECTED_CONFIRMED':
      return 'REJECTED';
    case 'SIMULATED':
      return 'SIMULATED';
    case 'NOT_CONFIGURED':
      return 'NOT_ATTEMPTED';
    case 'OUTCOME_UNKNOWN':
      return 'UNKNOWN';
  }
}

export type EmailReconciliationResult =
  | { status: 'SENT_CONFIRMED'; externalId: string | null }
  | { status: 'REJECTED_CONFIRMED'; error: EmailError }
  | { status: 'OUTCOME_UNKNOWN' };

export interface EmailReconciliationInput {
  /** La misma clave estable usada en el envío original. */
  idempotencyKey: string;
  /** Identificador del proveedor si llegó a conocerse; puede ser null. */
  externalId: string | null;
}

// Capacidades declaradas por cada adaptador. El dominio no las supone: si una
// capacidad no está declarada, el flujo correspondiente falla cerrado. Un
// adaptador real debe documentar la ventana de deduplicación de su proveedor y
// si puede consultar el estado de un envío previo.
export interface EmailProviderCapabilities {
  /**
   * Declara que el proveedor acepta `idempotencyKey` y deduplica reintentos
   * dentro de una ventana. Es informativa: el sistema no la usa para omitir
   * envíos ni para afirmar que un reintento externo quedó deduplicado.
   */
  idempotency: boolean;
  /** Ofrece consulta de estado por clave de idempotencia y/o id externo. */
  reconciliation: boolean;
  /** Emite webhooks firmados de entrega, rebote, queja o diferido. */
  webhooks: boolean;
}

export interface EmailProvider {
  readonly name: string;
  readonly capabilities: EmailProviderCapabilities;
  send(message: EmailMessage, options?: { signal?: AbortSignal }): Promise<EmailSendResult>;
  /**
   * Interfaz opcional de reconciliación. Si el proveedor no la implementa, un
   * resultado ambiguo permanece AMBIGUOUS y no se reenvía automáticamente.
   */
  reconcile?(input: EmailReconciliationInput): Promise<EmailReconciliationResult>;
  /**
   * Verificador de webhooks. Solo puede existir si `capabilities.webhooks` es
   * true; el guard `canVerifyWebhooks` exige ambas condiciones. No hay endpoint
   * ni persistencia todavía.
   */
  webhookVerifier?: EmailWebhookPort;
}

// Una capacidad declarada sin implementación no habilita el flujo: se exigen
// ambas condiciones para consultar el estado de un envío previo.
export type ReconciliableEmailProvider = EmailProvider & {
  capabilities: EmailProviderCapabilities & { reconciliation: true };
  reconcile: (input: EmailReconciliationInput) => Promise<EmailReconciliationResult>;
};

export function canReconcileWithProvider(
  provider: EmailProvider,
): provider is ReconciliableEmailProvider {
  return provider.capabilities.reconciliation && typeof provider.reconcile === 'function';
}

// Misma regla para webhooks: declarar la capacidad no alcanza si no hay un
// verificador concreto. El consumidor debe usar este guard antes de invocarlo.
export type WebhookCapableEmailProvider = EmailProvider & {
  capabilities: EmailProviderCapabilities & { webhooks: true };
  webhookVerifier: EmailWebhookPort;
};

export function canVerifyWebhooks(
  provider: EmailProvider,
): provider is WebhookCapableEmailProvider {
  return (
    provider.capabilities.webhooks &&
    provider.webhookVerifier !== undefined &&
    typeof provider.webhookVerifier.verify === 'function' &&
    provider.webhookVerifier.provider === provider.name
  );
}

// Error de transporte/proveedor. Por sí solo NO implica que el envío no haya
// ocurrido: el despachador lo clasifica como OUTCOME_UNKNOWN.
export class EmailProviderError extends Error {
  constructor(
    public readonly code: EmailErrorCode,
    public readonly retryable: boolean = false,
  ) {
    super(code);
    this.name = 'EmailProviderError';
  }
}

// Solo un adaptador que puede garantizar que el mensaje no fue aceptado debe
// lanzar este error (por ejemplo, un 400 de validación antes de encolar).
export class EmailProviderRejection extends EmailProviderError {
  constructor(code: EmailErrorCode, retryable: boolean = false) {
    super(code, retryable);
    this.name = 'EmailProviderRejection';
  }
}

const SAFE_MESSAGES: Record<EmailErrorCode, string> = {
  NOT_CONFIGURED: 'No hay un proveedor de email configurado',
  AUTH: 'El proveedor rechazó las credenciales',
  RATE_LIMITED: 'El proveedor limitó la frecuencia de envío',
  INVALID_RECIPIENT: 'El destinatario no es válido',
  INVALID_REQUEST: 'El proveedor rechazó la solicitud de envío',
  PROVIDER_ERROR: 'El proveedor no pudo procesar el email',
  TIMEOUT: 'El proveedor no respondió a tiempo',
  NETWORK: 'No se pudo mantener la conexión con el proveedor',
  UNKNOWN: 'No se pudo enviar el email',
};

const RETRYABLE: Record<EmailErrorCode, boolean> = {
  NOT_CONFIGURED: false,
  AUTH: false,
  RATE_LIMITED: true,
  INVALID_RECIPIENT: false,
  INVALID_REQUEST: false,
  PROVIDER_ERROR: true,
  TIMEOUT: true,
  NETWORK: true,
  UNKNOWN: false,
};

export function emailError(code: EmailErrorCode): EmailError {
  return { code, message: SAFE_MESSAGES[code], retryable: RETRYABLE[code] };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function readStatus(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function codeOf(err: unknown): EmailErrorCode {
  if (err instanceof EmailProviderError) {
    return err.code;
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return 'TIMEOUT';
  }
  const record = asRecord(err);
  const rawCode = typeof record?.['code'] === 'string' ? record['code'] : null;
  if (rawCode === 'ETIMEDOUT' || rawCode === 'ECONNABORTED' || rawCode === 'ABORT_ERR') {
    return 'TIMEOUT';
  }
  if (
    rawCode === 'ECONNRESET' ||
    rawCode === 'ECONNREFUSED' ||
    rawCode === 'ENOTFOUND' ||
    rawCode === 'EPIPE' ||
    rawCode === 'EAI_AGAIN'
  ) {
    return 'NETWORK';
  }
  if (rawCode === 'EAUTH' || rawCode === 'EACCES') {
    return 'AUTH';
  }
  const response = asRecord(record?.['response']);
  const status =
    readStatus(record?.['status']) ??
    readStatus(record?.['statusCode']) ??
    readStatus(response?.['status']);
  if (status === 401 || status === 403) {
    return 'AUTH';
  }
  if (status === 429) {
    return 'RATE_LIMITED';
  }
  if (status === 408 || status === 504) {
    return 'TIMEOUT';
  }
  if (status === 400 || status === 422) {
    // Un 400/422 no demuestra por sí solo que el destinatario sea inválido.
    // Solo un adaptador que conozca el error puede emitir INVALID_RECIPIENT.
    return 'INVALID_REQUEST';
  }
  if (status !== null && status >= 500) {
    return 'PROVIDER_ERROR';
  }
  return 'UNKNOWN';
}

// Normaliza cualquier fallo a un código y un mensaje seguro. No devuelve el
// mensaje original ni el objeto del proveedor.
export function sanitizeEmailError(err: unknown): EmailError {
  return emailError(codeOf(err));
}

export type EmailFailureClassification = 'REJECTED_CONFIRMED' | 'OUTCOME_UNKNOWN';

// Regla deliberadamente conservadora: una excepción no tipada nunca prueba que
// el envío no ocurrió. Solo `EmailProviderRejection` es un rechazo definitivo.
export function classifyEmailFailure(err: unknown): EmailFailureClassification {
  return err instanceof EmailProviderRejection ? 'REJECTED_CONFIRMED' : 'OUTCOME_UNKNOWN';
}

export function emailFailureResult(err: unknown, provider: string): EmailSendResult {
  const error = sanitizeEmailError(err);
  return classifyEmailFailure(err) === 'REJECTED_CONFIRMED'
    ? { status: 'REJECTED_CONFIRMED', provider, error }
    : { status: 'OUTCOME_UNKNOWN', provider, error };
}

export function isEmailAddress(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 254) {
    return false;
  }
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}
