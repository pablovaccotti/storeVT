import type { EmailProvider, EmailProviderCapabilities, EmailSendResult } from './email-port.js';

// Sin proveedor configurado no se envía nada y nunca se simula un éxito. El
// despacho cierra la notificación como BLOCKED/NO_PROVIDER y no deja el intento
// PENDING; no es un resultado ambiguo porque no hubo llamada externa.
export class UnconfiguredEmailProvider implements EmailProvider {
  readonly name = 'none';
  readonly capabilities: EmailProviderCapabilities = {
    idempotency: false,
    reconciliation: false,
    webhooks: false,
  };

  async send(): Promise<EmailSendResult> {
    return { status: 'NOT_CONFIGURED', provider: this.name };
  }
}
