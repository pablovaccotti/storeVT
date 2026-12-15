import type { EmailProvider, EmailProviderCapabilities, EmailSendResult } from './email-port.js';

// Sin proveedor configurado no se envía nada y nunca se simula un éxito. El
// llamador debe dejar la notificación PENDING con NO_PROVIDER; no es un
// resultado ambiguo porque no hubo llamada externa.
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
