import { AppError } from '../../../lib/errors.js';
import { hasCarrierCredentials } from './credentials.js';
import type {
  CarrierAdapter,
  CarrierCode,
  CarrierConfigShape,
  CarrierCredentials,
  CarrierQuoteRequest,
  CarrierQuoteResult,
  CarrierStatusView,
  CarrierTrackingResult,
} from './types.js';

// Base de adaptadores de transportistas sin integración oficial documentada en
// el proyecto. No implementa llamadas de red ni tarifas simuladas.
export function createPendingCarrierAdapter(
  code: CarrierCode,
  displayName: string,
  credentialKeys: string[],
): CarrierAdapter {
  const pendingMessage =
    'Integración pendiente de documentación oficial del transportista y credenciales verificadas; no se cotiza ni se consulta seguimiento automático.';
  const allowedCredentialKeys = Object.freeze([...credentialKeys]);
  return {
    code,
    displayName,
    integrationStatus: 'PENDING_OFFICIAL_DOCUMENTATION',
    credentialKeys: allowedCredentialKeys,
    capabilities: { quoting: false, tracking: false, webhooks: false },
    statusOf(config: CarrierConfigShape | null): CarrierStatusView {
      const credentialsSaved = hasCarrierCredentials(config?.credentialsCiphertext);
      const configured = Boolean(config?.enabled && credentialsSaved);
      return {
        provider: code,
        displayName,
        enabled: config?.enabled ?? false,
        configured,
        credentialsSaved,
        integrationStatus: configured ? 'CONFIGURED_PENDING_EXTERNAL_VALIDATION' : 'NOT_CONFIGURED',
        externalValidation: 'PENDING_OFFICIAL_DOCUMENTATION_AND_CREDENTIALS',
        message: configured
          ? 'Credenciales guardadas cifradas; integración pendiente de documentación oficial y validación externa.'
          : credentialsSaved
            ? 'Credenciales guardadas cifradas, transportista deshabilitado.'
            : `No configurado. Campos de credenciales esperados: ${credentialKeys.join(', ')}.`,
      };
    },
    async quote(): Promise<CarrierQuoteResult> {
      throw new AppError(503, 'CARRIER_INTEGRATION_PENDING', pendingMessage);
    },
    async track(): Promise<CarrierTrackingResult> {
      throw new AppError(503, 'CARRIER_INTEGRATION_PENDING', pendingMessage);
    },
    verifyWebhook(): boolean {
      // Sin contrato oficial de firma no se acepta ningún webhook como válido.
      return false;
    },
  };
}

export function requireCarrierReady(config: CarrierConfigShape | null): void {
  if (!config || !config.enabled || !hasCarrierCredentials(config.credentialsCiphertext)) {
    throw new AppError(503, 'CARRIER_NOT_CONFIGURED', 'El transportista no está configurado');
  }
  throw new AppError(
    503,
    'CARRIER_INTEGRATION_PENDING',
    'La integración con el transportista está pendiente de documentación oficial y validación externa',
  );
}
