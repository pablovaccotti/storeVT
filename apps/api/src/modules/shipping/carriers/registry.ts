import type { CarrierProvider } from '@tienda-saas/validation';
import { createPendingCarrierAdapter } from './pending-adapter.js';
import type { CarrierAdapter } from './types.js';

const adapters: Record<CarrierProvider, CarrierAdapter> = {
  andreani: createPendingCarrierAdapter('andreani', 'Andreani', [
    'username',
    'password',
    'contractNumber',
  ]),
  correo_argentino: createPendingCarrierAdapter('correo_argentino', 'Correo Argentino', [
    'username',
    'password',
    'customerId',
  ]),
};

export const CARRIER_PROVIDERS: CarrierProvider[] = ['andreani', 'correo_argentino'];

export function getCarrierAdapter(provider: string): CarrierAdapter | null {
  if (provider === 'andreani' || provider === 'correo_argentino') {
    return adapters[provider];
  }
  return null;
}

export function listCarrierAdapters(): CarrierAdapter[] {
  return CARRIER_PROVIDERS.map((provider) => adapters[provider]);
}
