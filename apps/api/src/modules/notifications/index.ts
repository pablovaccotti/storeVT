import { LogNotificationProvider } from './log-provider.js';
import type { NotificationPort } from './port.js';

let current: NotificationPort | null = null;

// Adaptador por defecto: log sanitizado. Sustituirlo por un proveedor real
// requiere una decisión y configuración separadas (D21).
export function getNotificationPort(): NotificationPort {
  if (!current) {
    current = new LogNotificationProvider();
  }
  return current;
}

// Hook de pruebas: no puede reemplazar el puerto en producción.
export function setNotificationPortForTests(port: NotificationPort | null): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('El puerto de notificaciones no se puede sustituir en producción');
  }
  current = port;
}

export {
  createEmailProvider,
  getEmailProvider,
  setEmailProviderForTests,
  type EmailProviderConfig,
} from './email-factory.js';
export {
  EmailProviderError,
  EmailProviderRejection,
  acceptanceStatusFromSendResult,
  canReconcileWithProvider,
  canVerifyWebhooks,
  classifyEmailFailure,
  emailError,
  emailFailureResult,
  isEmailAddress,
  sanitizeEmailError,
  type EmailAcceptanceStatus,
  type EmailError,
  type EmailErrorCode,
  type EmailFailureClassification,
  type EmailMessage,
  type EmailProvider,
  type EmailProviderCapabilities,
  type EmailReconciliationInput,
  type EmailReconciliationResult,
  type EmailSendResult,
  type ReconciliableEmailProvider,
  type WebhookCapableEmailProvider,
} from './email-port.js';
export {
  DEFAULT_EMAIL_PROVIDER,
  EMAIL_PROVIDER_NAMES,
  emailProviderSchema,
  type EmailProviderName,
} from './email-provider-name.js';
export { EmailConfigError, readEmailConfig, type EmailConfig } from './email-config.js';
export { MockEmailProvider } from './mock-provider.js';
export {
  buildRecoveryEmailMessage,
  escapeHtml,
  recoveryEmailIdempotencyKey,
  type RecoveryEmailOptions,
} from './recovery-email.js';
export { UnconfiguredEmailProvider } from './unconfigured-provider.js';
export { EMAIL_WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS } from './webhook-port.js';
export type {
  EmailDeliveryEvent,
  EmailDeliveryEventKind,
  EmailWebhookPort,
  EmailWebhookRequest,
  EmailWebhookVerification,
} from './webhook-port.js';
export type {
  NotificationOutcome,
  NotificationPort,
  NotificationStatus,
  RecoveryEmailInput,
} from './port.js';
