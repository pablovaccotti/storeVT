// Cliente público de la tienda: sin autenticación. Los precios y el stock
// siempre vienen del servidor; el navegador solo guarda ids y cantidades.
const API_BASE = import.meta.env.VITE_API_URL ?? '';
const API_PREFIX = '/api/v1';

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${API_PREFIX}${path}`, options);
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Sin conexión con la tienda');
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error =
      typeof data === 'object' && data !== null && 'error' in data
        ? (data as { error?: { code?: unknown; message?: unknown } }).error
        : undefined;
    throw new ApiError(
      res.status,
      typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED',
      typeof error?.message === 'string' ? error.message : `Error ${res.status}`,
    );
  }
  if (typeof data === 'object' && data !== null && 'data' in data) {
    return (data as { data: T }).data;
  }
  return data as T;
}

export type StoreThemePreset = 'storevt' | 'emerald' | 'amber';

export interface StoreInfo {
  name: string;
  slug: string;
  currency: string;
  timezone: string;
  themePreset: StoreThemePreset;
}

export type CommercialZone = 'ZONA_1' | 'ZONA_2' | 'ZONA_3' | 'ZONA_4';

export interface GeorefLocality {
  id: string;
  name: string;
  zone: CommercialZone;
}

export interface GeorefMunicipality {
  id: string;
  name: string;
  localities: GeorefLocality[];
}

export interface GeorefProvince {
  id: string;
  name: string;
  municipalities: GeorefMunicipality[];
  localities?: GeorefLocality[];
}

export interface GeorefCatalog {
  version: string;
  source: string;
  consultedAt: string;
  provinces: GeorefProvince[];
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  position: number;
}

export interface PublicVariant {
  id: string;
  name: string;
  price: string;
  compareAtPrice: string | null;
  stock: number;
  available: boolean;
  attributes: Record<string, string> | null;
  position: number;
}

export interface PublicImage {
  id: string;
  path: string;
  alt: string | null;
  position: number;
}

export interface PublicProduct {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  brand: string | null;
  currency: string;
  minPrice: string;
  images: PublicImage[];
  variants: PublicVariant[];
  categories: Array<{ id: string; name: string; slug: string }>;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export type CartItemReason = 'NOT_FOUND' | 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'INSUFFICIENT_STOCK';

export interface ValidatedCartItem {
  variantId: string;
  quantity: number;
  ok: boolean;
  reason: CartItemReason | null;
  name: string | null;
  productSlug: string | null;
  variantName: string | null;
  sku: string | null;
  image: { path: string; alt: string | null } | null;
  price: string | null;
  compareAtPrice: string | null;
  stock: number | null;
}

export interface CartValidation {
  items: ValidatedCartItem[];
  subtotal: string;
  currency: string;
  okCount: number;
  totalCount: number;
}

export function toQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

const storePath = (storeSlug: string, rest: string): string =>
  `/public/stores/${encodeURIComponent(storeSlug)}${rest}`;

export const getStore = (storeSlug: string): Promise<{ store: StoreInfo }> =>
  request(`/public/stores/${encodeURIComponent(storeSlug)}`);

export const listCategories = (storeSlug: string): Promise<{ categories: Category[] }> =>
  request(storePath(storeSlug, '/categories'));

export interface CatalogFilters {
  search?: string;
  category?: string;
  order?: string;
  page?: number;
  pageSize?: number;
}

export const listProducts = (
  storeSlug: string,
  filters: CatalogFilters,
): Promise<Paginated<PublicProduct>> =>
  request(
    storePath(
      storeSlug,
      `/products${toQuery({
        search: filters.search,
        category: filters.category,
        order: filters.order,
        page: filters.page,
        pageSize: filters.pageSize,
      })}`,
    ),
  );

export const getProduct = (
  storeSlug: string,
  productSlug: string,
): Promise<{ product: PublicProduct }> =>
  request(storePath(storeSlug, `/products/${encodeURIComponent(productSlug)}`));

export const validateCart = (
  storeSlug: string,
  items: Array<{ variantId: string; quantity: number }>,
): Promise<CartValidation> =>
  request(storePath(storeSlug, '/cart/validate'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });

// Carrito persistido (B5.0): la identidad viaja en cookie HttpOnly (sesión o
// token anónimo), por eso estas llamadas llevan credenciales mismas-origen.
// Los precios/stock/subtotal siempre vienen del servidor.
export interface ServerCartMeta {
  status: string;
  currency: string;
  lastActivityAt: string;
}

export interface ServerCartView {
  cart: ServerCartMeta | null;
  items: ValidatedCartItem[];
  subtotal: string;
  currency: string;
  okCount: number;
  totalCount: number;
}

function cartRequest<T>(storeSlug: string, path: string, options: RequestInit = {}): Promise<T> {
  // Con sesión iniciada el backend exige CSRF en mutaciones (misma
  // convención que el resto de la API); el token viaja en cookie legible.
  const headers = new Headers(options.headers ?? {});
  if (options.method && options.method !== 'GET') {
    const csrf = readCookie('csrf');
    if (csrf && !headers.has('x-csrf-token')) {
      headers.set('x-csrf-token', csrf);
    }
  }
  return request<T>(storePath(storeSlug, path), {
    ...options,
    headers,
    credentials: 'same-origin',
  });
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}

export const getServerCart = (storeSlug: string): Promise<ServerCartView> =>
  cartRequest(storeSlug, '/cart');

export const addServerItem = (
  storeSlug: string,
  variantId: string,
  quantity: number,
): Promise<ServerCartView> =>
  cartRequest(storeSlug, '/cart/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ variantId, quantity }),
  });

export const updateServerItem = (
  storeSlug: string,
  variantId: string,
  quantity: number,
): Promise<ServerCartView> =>
  cartRequest(storeSlug, `/cart/items/${encodeURIComponent(variantId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ quantity }),
  });

export const removeServerItem = (storeSlug: string, variantId: string): Promise<ServerCartView> =>
  cartRequest(storeSlug, `/cart/items/${encodeURIComponent(variantId)}`, { method: 'DELETE' });

export const clearServerCart = (storeSlug: string): Promise<ServerCartView> =>
  cartRequest(storeSlug, '/cart', { method: 'DELETE' });

export const syncServerCart = (
  storeSlug: string,
  items: Array<{ variantId: string; quantity: number }>,
): Promise<ServerCartView> =>
  cartRequest(storeSlug, '/cart/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });

// Recupero de carrito abandonado (B5.3). El token se envía por POST; nunca se
// registra en la URL del servidor porque el enlace lo lleva en el fragmento.
export interface CartRecoveryView {
  recovered: boolean;
  authRequired: boolean;
  cart: ServerCartView['cart'] | null;
  items?: ServerCartView['items'];
  subtotal?: string;
  currency?: string;
  okCount?: number;
  totalCount?: number;
}

export const recoverCart = (storeSlug: string, token: string): Promise<CartRecoveryView> =>
  cartRequest(storeSlug, '/cart/recover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });

// Checkout (B5.1): prepara la compra desde el carrito. Sin pedido ni pago.
export interface CheckoutReviewInfo {
  subtotal: string | null;
  shippingTotal: string | null;
  shippingMethod: string | null;
  total: string | null;
}

export type QuoteFulfillment = 'pickup' | 'delivery' | null;

export interface ShippingQuoteMethod {
  method: 'pickup' | 'local_delivery' | 'standard_shipping';
  label: string;
  total: string;
  baseTotal: string;
  freeShippingApplied: boolean;
  zoneId: string | null;
  ruleId?: string | null;
  rateStrategy?: string | null;
  carrier?: string | null;
  surcharge?: string | null;
  estimatedDaysMin?: number | null;
  estimatedDaysMax?: number | null;
}

export interface QuoteLogistics {
  totalUnits: number;
  totalWeightGrams: number | null;
  volumetricWeightGrams: number | null;
  billableWeightGrams: number | null;
  missingWeight: boolean;
  missingDimensions: boolean;
  hasSpecialHandling: boolean;
}

export interface ShippingManualQuote {
  reason: string;
  distanceMeters: number | null;
  whatsappUrl: string | null;
  contactEmail?: string | null;
  message: string;
}

export interface ManualQuoteAgreement {
  id: string;
  amount: string;
  currency: string;
  acceptedAt: string;
  expiresAt: string;
}

export interface ManualQuoteView {
  id: string;
  status: 'REQUESTED' | 'QUOTED' | 'ACCEPTED' | 'CONSUMED' | 'EXPIRED' | 'INVALIDATED';
  amount: string | null;
  currency: string;
  expiresAt: string | null;
  acceptedAt: string | null;
}

export interface ShippingQuote {
  fulfillment: QuoteFulfillment;
  coverage:
    | 'ADDRESS_REQUIRED'
    | 'INVALID_POSTAL_CODE'
    | 'INVALID_GEOGRAPHY'
    | 'COVERED'
    | 'NOT_COVERED'
    | 'RATES_UNAVAILABLE'
    | 'MANUAL_QUOTE_REQUIRED'
    | 'PICKUP_DISABLED'
    | 'SHIPPING_DISABLED';
  methods: ShippingQuoteMethod[];
  pickup: {
    address: string;
    hours: string;
    coordinationNote: string;
    instructions?: string | null;
    enabled?: boolean;
  };
  freeShipping: { enabled: boolean; threshold: string | null; applied: boolean };
  distanceMeters?: number | null;
  manualQuote?: ShippingManualQuote | null;
  manualQuoteAgreement?: ManualQuoteAgreement | null;
  unavailableReason?: string | null;
  quotedAt?: string;
  logistics?: QuoteLogistics | null;
}

export interface CheckoutSessionInfo {
  status: string;
  currentStep: string;
  fulfillment: QuoteFulfillment;
  contact: Record<string, unknown> | null;
  address: Record<string, unknown> | null;
  shippingMethod: string | null;
  paymentMethod: string | null;
  expiresAt: string;
  review: CheckoutReviewInfo;
  manualQuote?: ManualQuoteView | null;
}

export interface PaymentConfigView {
  cashEnabled: boolean;
  transferEnabled: boolean;
  transferAlias: string | null;
  transferHolder: string | null;
  transferInstructions: string | null;
}

export interface CheckoutView {
  session: CheckoutSessionInfo;
  cart: ServerCartView;
  shipping: ShippingQuote | null;
  payment: PaymentConfigView;
}

export const getShippingGeography = (storeSlug: string): Promise<GeorefCatalog> =>
  cartRequest(storeSlug, '/shipping/geography');

export const startCheckout = (storeSlug: string): Promise<CheckoutView> =>
  cartRequest(storeSlug, '/checkout', { method: 'POST' });

export const getCheckout = (storeSlug: string): Promise<CheckoutView> =>
  cartRequest(storeSlug, '/checkout');

export const advanceCheckout = (
  storeSlug: string,
  step: string,
  data: unknown,
): Promise<CheckoutView> =>
  cartRequest(storeSlug, '/checkout', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ step, data }),
  });

export const cancelCheckout = (storeSlug: string): Promise<{ ok: boolean }> =>
  cartRequest(storeSlug, '/checkout', { method: 'DELETE' });

// Cotización manual Zona 4: solicitud, lectura y aceptación. El token llega
// por el fragmento del enlace y se envía solo por cuerpo POST.
export const requestCheckoutManualQuote = (
  storeSlug: string,
): Promise<{ quote: ManualQuoteView }> =>
  cartRequest(storeSlug, '/checkout/manual-quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });

export const resolveCheckoutManualQuote = (
  storeSlug: string,
  token: string,
): Promise<{ quote: ManualQuoteView }> =>
  cartRequest(storeSlug, '/checkout/manual-quote/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });

export const acceptCheckoutManualQuote = (
  storeSlug: string,
  token: string,
): Promise<{ quote: ManualQuoteView }> =>
  cartRequest(storeSlug, '/checkout/manual-quote/accept', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });

// Pedidos (B5.2): lectura y mutación por número, dueño verificado en el
// servidor. Nunca totales del cliente; la creación es idempotente.
export interface OrderItemView {
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  sku: string;
  unitPrice: string;
  quantity: number;
  lineTotal: string;
}

export type ReservationStatus = 'NONE' | 'ACTIVE' | 'EXPIRED' | 'RELEASED' | 'CONSUMED';

export interface ReservationView {
  status: ReservationStatus;
  expiresAt: string | null;
  isActive: boolean;
}

export interface OrderView {
  order: {
    id: string;
    number: number;
    status: string;
    paymentStatus: string;
    currency: string;
    subtotal: string;
    shippingTotal: string;
    total: string;
    contact: unknown;
    address: unknown;
    fulfillment: QuoteFulfillment;
    shippingMethod: string | null;
    shippingQuote?: unknown;
    shippingCarrier?: string | null;
    shippingEstimatedDaysMin?: number | null;
    shippingEstimatedDaysMax?: number | null;
    shippingQuotedAt?: string | null;
    paymentMethod: string | null;
    createdAt: string;
  };
  items: OrderItemView[];
  reservation: ReservationView;
  payment: PaymentConfigView;
  shipment?: ShipmentView | null;
}

export interface ShipmentEventView {
  status: string;
  statusLabel: string;
  source: string;
  sourceLabel: string;
  description: string | null;
  occurredAt: string;
}

export interface ShipmentView {
  status: string;
  statusLabel: string;
  carrierProvider: string | null;
  trackingCode: string | null;
  trackingUrl: string | null;
  estimatedDeliveryDate: string | null;
  isManual: boolean;
  events: ShipmentEventView[];
}

export const createOrder = (storeSlug: string): Promise<OrderView> =>
  cartRequest(storeSlug, '/checkout/order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });

export const getOrder = (storeSlug: string, number: number): Promise<OrderView> =>
  cartRequest(storeSlug, `/orders/${number}`);

export const cancelOrder = (storeSlug: string, number: number): Promise<OrderView> =>
  cartRequest(storeSlug, `/orders/${number}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
