import { getLogger } from '../../lib/logger.js';
import {
  emailError,
  isEmailAddress,
  type EmailMessage,
  type EmailProvider,
  type EmailProviderCapabilities,
  type EmailSendResult,
} from './email-port.js';

function recipientDomain(email: string): string {
  const at = email.lastIndexOf('@');
  return at >= 0 ? email.slice(at + 1).toLowerCase() : 'desconocido';
}

// Adaptador de desarrollo/pruebas. Nunca devuelve SENT_CONFIRMED: como máximo
// SIMULATED, que es un estado distinto de un envío real. La factory no lo
// construye en producción; si se instanciara con `allowSimulation: false`,
// fallaría cerrado como NOT_CONFIGURED.
export class MockEmailProvider implements EmailProvider {
  readonly name = 'mock';
  // La simulación no deduplica ni emite webhooks: ninguna capacidad real del
  // proveedor elegido puede asumirse desde el mock.
  readonly capabilities: EmailProviderCapabilities = {
    idempotency: false,
    reconciliation: false,
    webhooks: false,
  };

  constructor(private readonly allowSimulation: boolean) {}

  async send(message: EmailMessage): Promise<EmailSendResult> {
    if (!this.allowSimulation) {
      return { status: 'NOT_CONFIGURED', provider: this.name };
    }
    if (!isEmailAddress(message.to)) {
      // El mock valida antes de simular: no hubo intento externo.
      return {
        status: 'REJECTED_CONFIRMED',
        provider: this.name,
        error: emailError('INVALID_RECIPIENT'),
      };
    }
    // Solo metadatos sanitizados: ni destinatario completo, ni enlace, ni token.
    getLogger().info(
      { provider: this.name, recipientDomain: recipientDomain(message.to) },
      'Email simulado (no enviado)',
    );
    return { status: 'SIMULATED', provider: this.name, externalId: null };
  }
}
