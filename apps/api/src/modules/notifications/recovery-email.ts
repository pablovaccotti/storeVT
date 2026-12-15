import type { EmailMessage } from './email-port.js';
import type { RecoveryEmailInput } from './port.js';

const EXPIRY_FORMAT = new Intl.DateTimeFormat('es-AR', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'America/Argentina/Buenos_Aires',
});

export interface RecoveryEmailOptions {
  from?: string;
  replyTo?: string;
  /**
   * Clave estable derivada del id persistente de NotificationLog. Es
   * obligatoria para que ningún llamador invente una clave por intento.
   */
  idempotencyKey: string;
}

// Identidad estable de la operación lógica: sobrevive a reintentos, reinicios y
// reconciliaciones. No deriva del token, de la fecha de expiración ni de un
// contador de intentos.
export function recoveryEmailIdempotencyKey(notificationId: string): string {
  return `recovery-email:${notificationId}`;
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return char;
    }
  });
}

// El nombre de tienda se usa en el asunto, que es una cabecera. Se eliminan
// controles (incluidos CR/LF) y se colapsan espacios para impedir inyección de
// cabeceras sin cambiar el texto visible normal.
function normalizeStoreName(value: string): string {
  const normalized = value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized || 'la tienda';
}

// Plantilla mínima y sin PII adicional. El token vive únicamente en el enlace
// del fragmento; no se repite en el asunto ni en texto plano fuera de la URL.
export function buildRecoveryEmailMessage(
  input: RecoveryEmailInput,
  options: RecoveryEmailOptions,
): EmailMessage {
  const storeName = normalizeStoreName(input.storeName);
  const expires = EXPIRY_FORMAT.format(input.expiresAt);
  const subject = `Tu carrito en ${storeName} te espera`;
  const text = [
    'Hola:',
    '',
    `Notamos que dejaste productos en tu carrito de ${storeName}.`,
    'Podés retomar tu compra desde este enlace:',
    input.recoveryUrl,
    '',
    `El enlace vence el ${expires}. Si no fuiste vos, ignorá este mensaje.`,
  ].join('\n');
  const html = [
    '<!doctype html>',
    '<html lang="es">',
    '  <body style="font-family: Arial, sans-serif; color: #1f2937; line-height: 1.5;">',
    '    <p>Hola:</p>',
    `    <p>Notamos que dejaste productos en tu carrito de <strong>${escapeHtml(storeName)}</strong>.</p>`,
    `    <p><a href="${escapeHtml(input.recoveryUrl)}">Retomar mi compra</a></p>`,
    `    <p>El enlace vence el ${escapeHtml(expires)}. Si no fuiste vos, ignorá este mensaje.</p>`,
    '  </body>',
    '</html>',
  ].join('\n');

  return {
    to: input.to,
    from: options.from || undefined,
    replyTo: options.replyTo || undefined,
    subject,
    text,
    html,
    idempotencyKey: options.idempotencyKey,
  };
}
