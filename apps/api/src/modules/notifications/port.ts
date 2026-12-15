// Puerto de notificaciones (D21). El dominio de carritos no conoce al
// proveedor real: solo pide enviar un recordatorio de recuperación. El
// adaptador de desarrollo escribe en el log; el proveedor transaccional se
// elige en una tarea posterior sin cambiar este contrato.

export interface RecoveryEmailInput {
  /** Destinatario ya validado por el checkout; nunca se registra completo. */
  to: string;
  storeName: string;
  /** Enlace con el token en el fragmento; no se registra en logs. */
  recoveryUrl: string;
  cartId: string;
  tenantId: string;
  expiresAt: Date;
}

export type NotificationStatus = 'SENT' | 'SKIPPED' | 'FAILED';

export interface NotificationOutcome {
  status: NotificationStatus;
  provider: string;
  reason?: string;
}

export interface NotificationPort {
  sendRecoveryEmail(input: RecoveryEmailInput): Promise<NotificationOutcome>;
}
