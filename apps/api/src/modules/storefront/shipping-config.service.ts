// Servicio de lectura de configuración de envíos por tienda.
// Únicamente lectura: no tiene lógica de modificación ni autorización
// administrativa. El endpoint administrativo será responsabilidad separada.

import type { StoreShippingConfig } from '@prisma/client';
import { getEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { requireDb } from '../../lib/prisma.js';

// Tarifas provisionales solo para desarrollo y pruebas. No son una decisión
// de negocio confirmada: en producción la tienda debe tener su fila configurada.
const PROVISIONAL_DEFAULTS = {
  pickupTotal: 0,
  localDeliveryTotal: 5000,
  standardShippingTotal: 10000,
} as const;

function allowsProvisionalDefaults(nodeEnv: string): boolean {
  return nodeEnv === 'development' || nodeEnv === 'test';
}

/**
 * Obtiene la configuración de envíos para una tienda dada.
 *
 * @param storeId - ID de la tienda (obligatorio)
 * @returns Objeto con las tres tarifas de envío
 * @throws {AppError} SHIPPING_UNAVAILABLE (503) si no hay configuración y no
 *   es desarrollo ni pruebas
 */
export async function getStoreShippingConfig(storeId: string): Promise<{
  pickupTotal: number;
  localDeliveryTotal: number;
  standardShippingTotal: number;
}> {
  const db = requireDb();
  const config = await db.storeShippingConfig.findUnique({ where: { storeId } });

  if (!config) {
    if (!allowsProvisionalDefaults(getEnv().NODE_ENV)) {
      throw new AppError(
        503,
        'SHIPPING_UNAVAILABLE',
        'No hay configuración de envíos para esta tienda. Contactá al administrador.',
      );
    }
    return { ...PROVISIONAL_DEFAULTS };
  }

  return {
    pickupTotal: Number(config.pickupTotal),
    localDeliveryTotal: Number(config.localDeliveryTotal),
    standardShippingTotal: Number(config.standardShippingTotal),
  };
}

/**
 * Obtiene la tarifa de envío según el método y la configuración de la tienda.
 *
 * @param storeId - ID de la tienda
 * @param method - Método de envío ('pickup', 'local_delivery', 'standard_shipping')
 * @returns Tarifa de envío en ARS
 * @throws {AppError} SHIPPING_METHOD_INVALID (422) si el método no es válido
 */
export async function getShippingTotal(storeId: string, method: string): Promise<number> {
  const config = await getStoreShippingConfig(storeId);

  switch (method) {
    case 'pickup':
      return config.pickupTotal;
    case 'local_delivery':
      return config.localDeliveryTotal;
    case 'standard_shipping':
      return config.standardShippingTotal;
    default:
      throw new AppError(
        422,
        'SHIPPING_METHOD_INVALID',
        `El método de envío '${method}' no es válido`,
      );
  }
}

/**
 * Obtiene todas las tarifas de envío formateadas para ser mostradas en la UI.
 *
 * @param storeId - ID de la tienda
 * @returns Objeto con las tarifas formateadas
 */
export async function getShippingRates(storeId: string): Promise<{
  pickup: string;
  localDelivery: string;
  standardShipping: string;
}> {
  const config = await getStoreShippingConfig(storeId);
  const format = (amount: number): string =>
    `ARS ${amount.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return {
    pickup: format(config.pickupTotal),
    localDelivery: format(config.localDeliveryTotal),
    standardShipping: format(config.standardShippingTotal),
  };
}

export type { StoreShippingConfig };
