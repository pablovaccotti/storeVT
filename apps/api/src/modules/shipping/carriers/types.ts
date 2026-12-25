import type { CarrierProvider } from '@tienda-saas/validation';

export type CarrierCode = CarrierProvider;

export type CarrierIntegrationStatus = 'NOT_CONFIGURED' | 'CONFIGURED_PENDING_EXTERNAL_VALIDATION';

export interface CarrierCredentials {
  [key: string]: string;
}

export interface CarrierConfigShape {
  provider: string;
  enabled: boolean;
  credentialsCiphertext: string | null;
  configuredAt: Date | null;
}

export interface CarrierStatusView {
  provider: CarrierCode;
  displayName: string;
  enabled: boolean;
  configured: boolean;
  credentialsSaved: boolean;
  integrationStatus: CarrierIntegrationStatus;
  externalValidation: 'PENDING_OFFICIAL_DOCUMENTATION_AND_CREDENTIALS';
  message: string;
}

export interface CarrierQuoteRequest {
  storeId: string;
  destination: {
    provinceCode: string;
    city: string;
    postalCode: string;
  };
  weightGrams: number | null;
  dimensions: { heightMm: number | null; widthMm: number | null; depthMm: number | null } | null;
  declaredValueCents: number | null;
  units: number;
}

export interface CarrierQuoteResult {
  externalQuoteId: string;
  carrier: CarrierCode;
  serviceCode: string;
  serviceName: string;
  amountCents: number;
  currency: string;
  estimatedDaysMin: number | null;
  estimatedDaysMax: number | null;
}

export interface CarrierTrackingEvent {
  externalEventId: string;
  status: string;
  description: string | null;
  occurredAt: Date;
}

export interface CarrierTrackingResult {
  trackingCode: string;
  carrier: CarrierCode;
  status: string;
  events: CarrierTrackingEvent[];
}

// Contrato de adaptador de transportista. Las implementaciones concretas no
// inventan endpoints, códigos de servicio ni respuestas: sin documentación
// oficial y credenciales verificadas se declaran pendientes y fallan cerrado.
export interface CarrierAdapter {
  readonly code: CarrierCode;
  readonly displayName: string;
  readonly integrationStatus: 'PENDING_OFFICIAL_DOCUMENTATION';
  readonly credentialKeys: readonly string[];
  readonly capabilities: {
    quoting: boolean;
    tracking: boolean;
    webhooks: boolean;
  };
  statusOf(config: CarrierConfigShape | null): CarrierStatusView;
  quote(
    config: CarrierConfigShape,
    credentials: CarrierCredentials,
    request: CarrierQuoteRequest,
  ): Promise<CarrierQuoteResult>;
  track(
    config: CarrierConfigShape,
    credentials: CarrierCredentials,
    trackingCode: string,
  ): Promise<CarrierTrackingResult>;
  verifyWebhook(headers: Record<string, string | string[] | undefined>, rawBody: string): boolean;
}
