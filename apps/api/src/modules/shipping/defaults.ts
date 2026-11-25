// Datos comerciales confirmados para el retiro de StoreVT. Son valores por
// defecto de presentación, no tarifas: la configuración de la tienda puede
// sobrescribirlos y ninguna tarifa de entrega se inventa a partir de ellos.
export const DEFAULT_PICKUP_ADDRESS = 'Molinedo 2502, Lanús Oeste';
export const DEFAULT_PICKUP_HOURS = 'Lunes a sábado, de 10:00 a 17:00';
export const DELIVERY_COORDINATION_NOTE = 'Las entregas se coordinan previamente con el comercio.';

export const SHIPPING_METHOD_LABELS = {
  pickup: 'Retiro en el local',
  local_delivery: 'Entrega local',
  standard_shipping: 'Envío estándar',
} as const;
