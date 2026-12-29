import { checkoutAddressSchema, shippingQuoteAddressSchema } from '@tienda-saas/validation';
import { readGeoConfig } from './config.js';
import { getGeoResolver } from './index.js';
import type { ManualQuoteReason } from './types.js';

// Resultado interno de la cobertura por distancia. La cotización de envíos lo
// traduce a su propio contrato; este módulo no conoce checkout ni pedidos.
export type DistanceCoverageOutcome =
  | { kind: 'none' }
  | { kind: 'covered'; total: string; distanceMeters: number | null; lanus: boolean }
  | { kind: 'manual'; reason: ManualQuoteReason; distanceMeters: number | null }
  | { kind: 'unavailable'; reason: ManualQuoteReason };

export interface DistanceCoverageInput {
  storeId: string;
  // Moneda del carrito/pedido. La regla por distancia solo está expresada en
  // ARS: con otra moneda se conserva el comportamiento por zonas, sin convertir
  // importes de forma implícita (M5).
  currency?: string;
  address: unknown;
}

/**
 * Evalúa la cobertura por distancia de ruta. Es la única puerta de entrada:
 * el cliente nunca envía distancia, cobertura ni precio. Con el flag apagado
 * devuelve `none` y la cotización conserva el comportamiento por zonas.
 */
export async function resolveDistanceCoverage(
  input: DistanceCoverageInput,
  options?: { cacheOnly?: boolean },
): Promise<DistanceCoverageOutcome> {
  if (input.currency !== undefined && input.currency.trim().toUpperCase() !== 'ARS') {
    // Sin conversión de moneda: la cobertura por distancia no aplica y la
    // cotización sigue con las zonas explícitas.
    return { kind: 'none' };
  }
  const base = shippingQuoteAddressSchema.safeParse(input.address);
  if (
    !base.success ||
    !base.data.city ||
    !base.data.province ||
    !base.data.postalCode
  ) {
    // La cobertura por distancia es solo del flujo legacy textual; Georef se
    // resuelve antes por catálogo oficial sin consultar Geoapify.
    return { kind: 'none' };
  }
  // La altura/calle solo se usan para geocodificar; el panel puede probar una
  // cobertura sin ellas y en ese caso la respuesta es manual, nunca automática.
  const full = checkoutAddressSchema.safeParse(input.address);
  const address = {
    street: full.success ? full.data.street : '',
    number: full.success ? full.data.number : '',
    city: base.data.city,
    province: base.data.province,
    postalCode: base.data.postalCode,
  };

  const resolution = await getGeoResolver().resolve({ storeId: input.storeId, address }, options);

  if (resolution.status === 'DISABLED') {
    return { kind: 'none' };
  }
  if (resolution.status === 'CONFIG_MISSING') {
    return { kind: 'unavailable', reason: 'CONFIG_MISSING' };
  }
  if (resolution.status === 'UNAVAILABLE') {
    return { kind: 'unavailable', reason: resolution.reason ?? 'PROVIDER_UNAVAILABLE' };
  }
  if (resolution.status === 'UNRELIABLE') {
    return {
      kind: 'manual',
      reason: resolution.reason ?? 'LOW_PRECISION',
      distanceMeters: null,
    };
  }

  const config = readGeoConfig();
  if (resolution.isLanusPartido) {
    // Todo el partido de Lanús se atiende de forma automática con la tarifa
    // configurada para Lanús (o la tarifa general dentro del radio).
    const price = config.lanusPrice ?? config.distancePrice;
    if (!price) {
      return { kind: 'unavailable', reason: 'CONFIG_MISSING' };
    }
    return {
      kind: 'covered',
      total: price,
      distanceMeters: resolution.distanceMeters,
      lanus: true,
    };
  }

  const distanceMeters = resolution.distanceMeters;
  if (distanceMeters === null) {
    return { kind: 'unavailable', reason: 'PROVIDER_UNAVAILABLE' };
  }
  // Límite exacto: 50.000 m entra; 50.001 m deriva a cotización manual.
  if (distanceMeters <= config.maxRouteMeters) {
    if (!config.distancePrice) {
      return { kind: 'unavailable', reason: 'CONFIG_MISSING' };
    }
    return {
      kind: 'covered',
      total: config.distancePrice,
      distanceMeters,
      lanus: false,
    };
  }
  return { kind: 'manual', reason: 'OUT_OF_RANGE', distanceMeters };
}
