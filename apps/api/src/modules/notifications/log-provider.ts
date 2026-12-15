import { getLogger } from '../../lib/logger.js';
import type { NotificationOutcome, NotificationPort, RecoveryEmailInput } from './port.js';

function recipientDomain(email: string): string {
  const at = email.lastIndexOf('@');
  return at >= 0 ? email.slice(at + 1).toLowerCase() : 'desconocido';
}

// Adaptador de desarrollo (D21/D43): no hay proveedor transaccional todavía.
// No afirma haber enviado nada: devuelve `SKIPPED` para que el barrido lo
// reporte como pendiente. Registra solo metadatos sanitizados; nunca URL,
// fragmentos, tokens ni hashes.
export class LogNotificationProvider implements NotificationPort {
  async sendRecoveryEmail(input: RecoveryEmailInput): Promise<NotificationOutcome> {
    getLogger().info(
      {
        provider: 'log',
        cartId: input.cartId,
        tenantId: input.tenantId,
        recipientDomain: recipientDomain(input.to),
        expiresAt: input.expiresAt.toISOString(),
      },
      'Recordatorio de carrito abandonado no enviado (adaptador de log)',
    );
    return { status: 'SKIPPED', provider: 'log', reason: 'NO_PROVIDER' };
  }
}
