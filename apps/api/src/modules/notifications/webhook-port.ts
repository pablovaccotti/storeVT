// Contrato futuro de webhooks de entrega (B5.4c-R0/R1). No hay endpoint, firma
// concreta ni escritura en base todavía: cada proveedor implementará su
// verificador y traducirá su payload a estos eventos normalizados.
//
// Reglas que el adaptador deberá respetar:
//   - Verificar la firma sobre `rawBody` (bytes originales), antes de parsear
//     JSON o interpretar el evento. No se debe reconstruir el cuerpo.
//   - Rechazar timestamps fuera de la ventana de tolerancia y eventos repetidos
//     por `eventId`; la firma válida no alcanza si el evento es viejo o ya se
//     procesó.
//   - Responder `INVALID_SIGNATURE` sin filtrar el payload ni datos del emisor.
//   - Devolver `UNSUPPORTED` si el proveedor no ofrece webhooks, en lugar de
//     simular un evento.
//   - Incluir solo el dominio del destinatario; nunca la dirección completa.
//
// La recepción de un evento no cambia por sí sola el estado de una notificación:
// el consumidor deberá correlacionarlo por `idempotencyKey`/`externalId` y
// aplicar la misma semántica de reconciliación y auditoría de B5.4b.
export const EMAIL_WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS = 300;

export type EmailDeliveryEventKind = 'DELIVERED' | 'DEFERRED' | 'BOUNCED' | 'COMPLAINED';

export interface EmailDeliveryEvent {
  provider: string;
  /** Identidad única del evento; obligatoria para deduplicar reintentos. */
  eventId: string;
  kind: EmailDeliveryEventKind;
  /** Identificador del proveedor para correlacionar con el envío original. */
  externalId: string;
  /** Clave estable si el proveedor la devuelve; puede faltar. */
  idempotencyKey: string | null;
  occurredAt: Date;
  /** Solo el dominio; el contrato prohíbe la dirección completa. */
  recipientDomain: string | null;
}

export interface EmailWebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  /**
   * Bytes originales necesarios para verificar la firma. `Buffer` en Node es
   * compatible con `Uint8Array`; el verificador no debe decodificar ni
   * re-serializar antes de comprobar la firma.
   */
  rawBody: Uint8Array;
}

export type EmailWebhookVerification =
  | { status: 'ACCEPTED'; events: EmailDeliveryEvent[] }
  | { status: 'INVALID_SIGNATURE' }
  | { status: 'UNSUPPORTED' };

export interface EmailWebhookPort {
  readonly provider: string;
  verify(request: EmailWebhookRequest): Promise<EmailWebhookVerification>;
}
