import type { CurrentUser } from '@tienda-saas/shared';
import { apiDelete, apiDownload, apiGet, apiPatch, apiPost, apiPut, apiUpload } from './api.js';

export type Role = 'PLATFORM_ADMIN' | 'OWNER' | 'ADMIN' | 'STAFF' | 'CUSTOMER';

export interface TenantMembership {
  id: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'SUSPENDED';
  role: Role;
}

export interface Category {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  parentId: string | null;
  position: number;
  isActive: boolean;
}

export interface Variant {
  id: string;
  productId: string;
  name: string;
  sku: string;
  price: string;
  compareAtPrice: string | null;
  stock: number;
  lowStockThreshold: number | null;
  attributes: Record<string, string> | null;
  position: number;
  isActive: boolean;
}

export interface ProductImage {
  id: string;
  productId: string;
  path: string;
  alt: string | null;
  position: number;
}

export interface ProductCategoryLink {
  category: Category;
}

export interface Product {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  description: string | null;
  brand: string | null;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  currency: string;
  minPrice: string;
  weightGrams?: number | null;
  heightMm?: number | null;
  widthMm?: number | null;
  depthMm?: number | null;
  specialHandling?: string | null;
  variants: Variant[];
  images: ProductImage[];
  categories: ProductCategoryLink[];
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Movement {
  id: string;
  type: 'INBOUND' | 'OUTBOUND' | 'ADJUSTMENT';
  quantity: number;
  previousStock: number;
  resultingStock: number;
  reason: string | null;
  reference: string | null;
  createdAt: string;
  variant: { id: string; sku: string; name: string; product: { id: string; name: string } };
}

export interface AlertVariant {
  id: string;
  sku: string;
  name: string;
  stock: number;
  lowStockThreshold: number | null;
  productId: string;
  productName: string;
}

export interface ImportRowError {
  row: number;
  column: string;
  code: string;
  message: string;
}

export interface ImportJob {
  id: string;
  status: 'PENDING' | 'CONFIRMED' | 'FAILED' | 'EXPIRED';
  filename: string;
  rowCount: number;
  validCount: number;
  invalidCount: number;
  skippedCount: number;
  expiresAt: string;
  confirmedAt: string | null;
  createdAt: string;
  payload?: { products: unknown[]; skippedExisting: string[] };
  errors?: ImportRowError[];
  result?: {
    createdProducts: number;
    createdVariants: number;
    movementsCreated: number;
    skippedExisting: string[];
  } | null;
}

export interface ImportPreview {
  job: ImportJob;
  rows: unknown[];
  skippedExisting: string[];
  errors: ImportRowError[];
  truncated: boolean;
}

// Auth
export const login = (email: string, password: string): Promise<{ user: CurrentUser }> =>
  apiPost('/auth/login', { email, password });

export const logout = (): Promise<{ ok: boolean }> => apiPost('/auth/logout', {});

export const me = (): Promise<{ user: CurrentUser }> => apiGet('/auth/me');

export const myTenants = (): Promise<{ tenants: TenantMembership[] }> => apiGet('/tenants/mine');

export type StoreThemePreset = 'storevt' | 'emerald' | 'amber';

export interface StoreSummary {
  id: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'INACTIVE';
  themePreset?: StoreThemePreset;
}

export interface ShippingSettings {
  pickupAddress: string | null;
  pickupHours: string | null;
  freeShippingEnabled: boolean;
  freeShippingThreshold: string | null;
  shippingEnabled?: boolean;
  pickupEnabled?: boolean;
  pickupInstructions?: string | null;
  originAddress?: string | null;
  originCity?: string | null;
  originProvinceCode?: string | null;
  originPostalCode?: string | null;
  volumetricDivisor?: number;
  quoteTtlMinutes?: number;
  specialHandlingSurcharge?: string | null;
}

export type ShippingRateStrategy = 'FLAT' | 'PER_WEIGHT' | 'WEIGHT_RANGE' | 'VOLUMETRIC';
export type CarrierProvider = 'andreani' | 'correo_argentino';

export interface ShippingRateRule {
  id: string;
  zoneId: string;
  method: 'local_delivery' | 'standard_shipping';
  name: string;
  strategy: ShippingRateStrategy;
  carrierCode: CarrierProvider | null;
  basePrice: string | null;
  pricePerKg: string | null;
  minPrice: string | null;
  minWeightGrams: number | null;
  maxWeightGrams: number | null;
  surcharge: string | null;
  estimatedDaysMin: number | null;
  estimatedDaysMax: number | null;
  priority: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ShippingRateRuleBody {
  zoneId: string;
  method: 'local_delivery' | 'standard_shipping';
  name: string;
  strategy: ShippingRateStrategy;
  carrierCode: CarrierProvider | null;
  basePrice: string | null;
  pricePerKg: string | null;
  minPrice: string | null;
  minWeightGrams: number | null;
  maxWeightGrams: number | null;
  surcharge: string | null;
  estimatedDaysMin: number | null;
  estimatedDaysMax: number | null;
  priority: number;
  isActive: boolean;
}

export interface ShippingCarrierStatus {
  provider: CarrierProvider;
  displayName: string;
  enabled: boolean;
  configured: boolean;
  credentialsSaved: boolean;
  integrationStatus: 'NOT_CONFIGURED' | 'CONFIGURED_PENDING_EXTERNAL_VALIDATION';
  externalValidation: string;
  message: string;
}

export interface PaymentSettings {
  cashEnabled: boolean;
  transferEnabled: boolean;
  transferAlias: string | null;
  transferHolder: string | null;
  transferInstructions: string | null;
}

export interface ShippingZoneMethod {
  method: 'local_delivery' | 'standard_shipping';
  price: string | null;
  isActive: boolean;
}

export interface ShippingZone {
  id: string;
  name: string;
  provinceCode: string;
  city: string | null;
  postalCodePrefix: string;
  isActive: boolean;
  createdAt: string;
  methods: ShippingZoneMethod[];
}

export interface ShippingAdmin {
  settings: ShippingSettings;
  defaults: { pickupAddress: string; pickupHours: string };
  zones: ShippingZone[];
  rateRules?: ShippingRateRule[];
  carriers?: ShippingCarrierStatus[];
  carrierEncryptionConfigured?: boolean;
}

export interface ShippingZoneBody {
  name: string;
  provinceCode: string;
  city: string | null;
  postalCodePrefix: string;
  isActive: boolean;
  methods: ShippingZoneMethod[];
}

export type ShippingCoverageStatus =
  | 'ADDRESS_REQUIRED'
  | 'INVALID_POSTAL_CODE'
  | 'INVALID_GEOGRAPHY'
  | 'COVERED'
  | 'NOT_COVERED'
  | 'RATES_UNAVAILABLE'
  | 'MANUAL_QUOTE_REQUIRED'
  | 'PICKUP_DISABLED'
  | 'SHIPPING_DISABLED';

export type ShippingManualQuoteReason =
  | 'OUT_OF_RANGE'
  | 'LOW_PRECISION'
  | 'AMBIGUOUS_ADDRESS'
  | 'ADDRESS_INCOMPLETE'
  | 'PROVIDER_UNAVAILABLE'
  | 'CONFIG_MISSING'
  | 'ZONE_4_MANUAL_QUOTE';

export interface ShippingCoverage {
  coverage: ShippingCoverageStatus;
  georef?: {
    provinceName: string;
    municipalityName: string | null;
    localityName: string;
    zone: string;
  } | null;
  canonicalAddress?: Record<string, unknown> | null;
  methods: Array<{
    method: 'pickup' | 'local_delivery' | 'standard_shipping';
    label: string;
    total: string;
    zoneId: string | null;
  }>;
  distanceMeters: number | null;
  manualQuote: {
    reason: ShippingManualQuoteReason;
    distanceMeters: number | null;
    whatsappUrl: string | null;
    contactEmail?: string | null;
    message: string;
  } | null;
  unavailableReason: ShippingManualQuoteReason | null;
}

export interface ShippingGeographyLocality {
  id: string;
  name: string;
  zone: string;
}

export interface ShippingGeographyMunicipality {
  id: string;
  name: string;
  localities: ShippingGeographyLocality[];
}

export interface ShippingGeographyProvince {
  id: string;
  name: string;
  municipalities: ShippingGeographyMunicipality[];
  localities?: ShippingGeographyLocality[];
}

export interface ShippingGeography {
  version: string;
  source: string;
  consultedAt: string;
  provinces: ShippingGeographyProvince[];
}

export type ShippingManualQuoteStatus =
  'REQUESTED' | 'QUOTED' | 'ACCEPTED' | 'CONSUMED' | 'EXPIRED' | 'INVALIDATED';

export interface ShippingManualQuoteAdmin {
  id: string;
  status: ShippingManualQuoteStatus;
  amount: string | null;
  currency: string;
  destination: Record<string, unknown>;
  georef: {
    provinceName: string;
    municipalityName: string | null;
    localityName: string;
    zone: string;
  } | null;
  expiresAt: string | null;
  quotedAt: string | null;
  acceptedAt: string | null;
  consumedAt: string | null;
  expiredAt: string | null;
  invalidatedAt: string | null;
  orderId: string | null;
  checkoutId: string;
  customer?: {
    name: string | null;
    email: string | null;
    phone: string | null;
  };
  checkoutExpiresAt?: string | null;
  checkoutStatus?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShippingManualQuoteDetailAudit {
  id: string;
  action: string;
  actorUserId: string | null;
  metadata: unknown;
  createdAt: string;
}

// Pedidos (B7.3a): lectura administrativa por tenant.
export type OrderStatus =
  'PENDING' | 'CONFIRMED' | 'PREPARING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | 'REFUNDED';

export type PaymentStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'REFUNDED';

export interface OrderContact {
  name: string | null;
  email: string | null;
  phone: string | null;
}

export interface OrderStore {
  id: string;
  name: string;
  slug: string;
}

export interface OrderListItem {
  id: string;
  number: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  currency: string;
  subtotal: string;
  shippingTotal: string;
  total: string;
  contact: OrderContact;
  fulfillment: 'pickup' | 'delivery' | null;
  shippingMethod: string | null;
  paymentMethod: string | null;
  store: OrderStore;
  itemCount: number;
  createdAt: string;
}

export interface OrderItemView {
  id: string;
  productId: string;
  variantId: string;
  productName: string;
  variantName: string;
  sku: string;
  unitPrice: string;
  quantity: number;
  lineTotal: string;
}

export interface OrderEventView {
  id: string;
  action: string;
  metadata: unknown;
  createdAt: string;
}

export type ReservationStatus = 'NONE' | 'ACTIVE' | 'EXPIRED' | 'RELEASED' | 'CONSUMED';

export interface OrderReservation {
  status: ReservationStatus;
  expiresAt: string | null;
  isActive: boolean;
}

export interface OrderSummary {
  id: string;
  number: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  currency: string;
  subtotal: string;
  shippingTotal: string;
  total: string;
  contact: OrderContact;
  address: unknown;
  fulfillment: 'pickup' | 'delivery' | null;
  shippingMethod: string | null;
  paymentMethod: string | null;
  store: OrderStore;
  createdAt: string;
  updatedAt: string;
}

export interface OrderActions {
  canCancel: boolean;
  canConfirmTransfer: boolean;
  canRejectTransfer: boolean;
  canCollectCash: boolean;
  statusTransitions: OrderStatus[];
}

export type ShipmentStatus =
  | 'PENDING_PREPARATION'
  | 'PREPARING'
  | 'READY_TO_DISPATCH'
  | 'DISPATCHED'
  | 'IN_TRANSIT'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'INCIDENT'
  | 'CANCELLED'
  | 'RETURNED';

export interface ShipmentEventView {
  id: string;
  status: ShipmentStatus;
  statusLabel: string;
  source: string;
  sourceLabel: string;
  description: string | null;
  externalEventId: string | null;
  occurredAt: string;
  createdAt: string;
}

export interface ShipmentView {
  id: string;
  orderId: string;
  method: string | null;
  carrierProvider: string | null;
  trackingCode: string | null;
  trackingUrl: string | null;
  status: ShipmentStatus;
  statusLabel: string;
  isManual: boolean;
  estimatedDeliveryDate: string | null;
  shippedAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  updatedAt: string;
  allowedNextStatuses: ShipmentStatus[];
  events: ShipmentEventView[];
}

export interface OrderDetail {
  order: OrderSummary;
  items: OrderItemView[];
  events: OrderEventView[];
  reservation: OrderReservation;
  actions: OrderActions;
  shipment?: ShipmentView | null;
}

export interface OrderFilters {
  status?: string;
  paymentStatus?: string;
  number?: number;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminOrderSummary {
  counts: {
    total: number;
    pending: number;
    confirmed: number;
    preparing: number;
    shipped: number;
    delivered: number;
    cancelled: number;
    refunded: number;
  };
  payments: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    cancelled: number;
    refunded: number;
  };
  latest: OrderListItem[];
}

// Tiendas
export const listStores = (tenantId: string): Promise<{ stores: StoreSummary[] }> =>
  apiGet(`/tenants/${tenantId}/stores`);

export const updateStore = (
  tenantId: string,
  storeId: string,
  input: { name?: string; status?: 'ACTIVE' | 'INACTIVE'; themePreset?: StoreThemePreset },
): Promise<{ store: StoreSummary }> => apiPatch(`/tenants/${tenantId}/stores/${storeId}`, input);

// Envíos
export const getShipping = (tenantId: string, storeId: string): Promise<ShippingAdmin> =>
  apiGet(`/tenants/${tenantId}/stores/${storeId}/shipping`);

export const getShippingCoverage = (
  tenantId: string,
  storeId: string,
  address: {
    province?: string;
    city?: string;
    postalCode?: string;
    street?: string;
    number?: string;
    provinceId?: string | null;
    municipalityId?: string | null;
    localityId?: string | null;
  },
): Promise<ShippingCoverage> =>
  apiPost(`/tenants/${tenantId}/stores/${storeId}/shipping/coverage`, {
    ...(address.province ? { province: address.province } : {}),
    ...(address.city ? { city: address.city } : {}),
    ...(address.postalCode ? { postalCode: address.postalCode } : {}),
    ...(address.street ? { street: address.street } : {}),
    ...(address.number ? { number: address.number } : {}),
    ...(address.provinceId ? { provinceId: address.provinceId } : {}),
    ...(address.municipalityId ? { municipalityId: address.municipalityId } : {}),
    ...(address.localityId ? { localityId: address.localityId } : {}),
  });

export const getShippingGeography = (
  tenantId: string,
  storeId: string,
): Promise<{ geography: ShippingGeography }> =>
  apiGet(`/tenants/${tenantId}/stores/${storeId}/shipping/geography`);

export const getShippingQuotes = (
  tenantId: string,
  storeId: string,
  filters: { status?: ShippingManualQuoteStatus; search?: string } = {},
): Promise<{ items: ShippingManualQuoteAdmin[]; total: number; checkoutTtlHours?: number }> => {
  const params = new URLSearchParams();
  if (filters.status) params.set('status', filters.status);
  if (filters.search) params.set('search', filters.search);
  const query = params.toString();
  return apiGet(
    `/tenants/${tenantId}/stores/${storeId}/shipping/quotes${query ? `?${query}` : ''}`,
  );
};

export const getShippingQuote = (
  tenantId: string,
  storeId: string,
  quoteId: string,
): Promise<{
  quote: ShippingManualQuoteAdmin;
  audit: ShippingManualQuoteDetailAudit[];
  checkoutTtlHours?: number;
}> => apiGet(`/tenants/${tenantId}/stores/${storeId}/shipping/quotes/${quoteId}`);

export const quoteShippingManualQuote = (
  tenantId: string,
  storeId: string,
  quoteId: string,
  body: { amount: string; expiresAt: string },
): Promise<{ quote: ShippingManualQuoteAdmin; quoteUrl: string }> =>
  apiPut(`/tenants/${tenantId}/stores/${storeId}/shipping/quotes/${quoteId}`, body);

export const rotateShippingManualQuoteLink = (
  tenantId: string,
  storeId: string,
  quoteId: string,
): Promise<{ quote: ShippingManualQuoteAdmin; quoteUrl: string }> =>
  apiPost(`/tenants/${tenantId}/stores/${storeId}/shipping/quotes/${quoteId}/link`, {});

export const invalidateShippingManualQuote = (
  tenantId: string,
  storeId: string,
  quoteId: string,
  reason?: string,
): Promise<{ quote: ShippingManualQuoteAdmin }> =>
  apiPost(`/tenants/${tenantId}/stores/${storeId}/shipping/quotes/${quoteId}/invalidate`, {
    ...(reason ? { reason } : {}),
  });

export const updateShippingSettings = (
  tenantId: string,
  storeId: string,
  body: ShippingSettings,
): Promise<{ settings: ShippingSettings }> =>
  apiPut(`/tenants/${tenantId}/stores/${storeId}/shipping`, body);

export const createShippingZone = (
  tenantId: string,
  storeId: string,
  body: ShippingZoneBody,
): Promise<{ zone: ShippingZone }> =>
  apiPost(`/tenants/${tenantId}/stores/${storeId}/shipping/zones`, body);

export const updateShippingZone = (
  tenantId: string,
  storeId: string,
  zoneId: string,
  body: ShippingZoneBody,
): Promise<{ zone: ShippingZone }> =>
  apiPut(`/tenants/${tenantId}/stores/${storeId}/shipping/zones/${zoneId}`, body);

export const createShippingRateRule = (
  tenantId: string,
  storeId: string,
  body: ShippingRateRuleBody,
): Promise<{ rule: ShippingRateRule }> =>
  apiPost(`/tenants/${tenantId}/stores/${storeId}/shipping/rates`, body);

export const updateShippingRateRule = (
  tenantId: string,
  storeId: string,
  ruleId: string,
  body: ShippingRateRuleBody,
): Promise<{ rule: ShippingRateRule }> =>
  apiPut(`/tenants/${tenantId}/stores/${storeId}/shipping/rates/${ruleId}`, body);

export const deactivateShippingRateRule = (
  tenantId: string,
  storeId: string,
  ruleId: string,
): Promise<{ rule: ShippingRateRule }> =>
  apiDelete(`/tenants/${tenantId}/stores/${storeId}/shipping/rates/${ruleId}`);

export const updateShippingCarrier = (
  tenantId: string,
  storeId: string,
  provider: CarrierProvider,
  body: { enabled: boolean; credentials?: Record<string, string> },
): Promise<{ carrier: ShippingCarrierStatus }> =>
  apiPut(`/tenants/${tenantId}/stores/${storeId}/shipping/carriers/${provider}`, body);

// Pagos manuales por tienda (D55)
export const getPaymentSettings = (
  tenantId: string,
  storeId: string,
): Promise<{ settings: PaymentSettings }> =>
  apiGet(`/tenants/${tenantId}/stores/${storeId}/payment`);

export const updatePaymentSettings = (
  tenantId: string,
  storeId: string,
  body: PaymentSettings,
): Promise<{ settings: PaymentSettings }> =>
  apiPut(`/tenants/${tenantId}/stores/${storeId}/payment`, body);

// Categorías
export const listCategories = (tenantId: string): Promise<{ categories: Category[] }> =>
  apiGet(`/tenants/${tenantId}/categories`);

export const createCategory = (
  tenantId: string,
  body: { name: string; slug: string; parentId?: string | null },
): Promise<{ category: Category }> => apiPost(`/tenants/${tenantId}/categories`, body);

export const updateCategory = (
  tenantId: string,
  categoryId: string,
  body: { name?: string; parentId?: string | null; position?: number; isActive?: boolean },
): Promise<{ category: Category }> =>
  apiPatch(`/tenants/${tenantId}/categories/${categoryId}`, body);

export const deleteCategory = (tenantId: string, categoryId: string): Promise<{ ok: boolean }> =>
  apiDelete(`/tenants/${tenantId}/categories/${categoryId}`);

// Productos
export interface ProductFilters {
  search?: string;
  status?: string;
  categoryId?: string;
  order?: string;
  page?: number;
  pageSize?: number;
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

export const listProducts = (
  tenantId: string,
  filters: ProductFilters,
): Promise<Paginated<Product>> =>
  apiGet(
    `/tenants/${tenantId}/products${toQuery({
      search: filters.search,
      status: filters.status,
      categoryId: filters.categoryId,
      order: filters.order,
      page: filters.page,
      pageSize: filters.pageSize,
    })}`,
  );

export const getProduct = (tenantId: string, productId: string): Promise<{ product: Product }> =>
  apiGet(`/tenants/${tenantId}/products/${productId}`);

export const createProduct = (tenantId: string, body: unknown): Promise<{ product: Product }> =>
  apiPost(`/tenants/${tenantId}/products`, body);

export const updateProduct = (
  tenantId: string,
  productId: string,
  body: unknown,
): Promise<{ product: Product }> => apiPatch(`/tenants/${tenantId}/products/${productId}`, body);

export const deleteProduct = (tenantId: string, productId: string): Promise<{ ok: boolean }> =>
  apiDelete(`/tenants/${tenantId}/products/${productId}`);

export const createVariant = (
  tenantId: string,
  productId: string,
  body: unknown,
): Promise<{ variant: Variant }> =>
  apiPost(`/tenants/${tenantId}/products/${productId}/variants`, body);

export const updateVariant = (
  tenantId: string,
  productId: string,
  variantId: string,
  body: unknown,
): Promise<{ variant: Variant }> =>
  apiPatch(`/tenants/${tenantId}/products/${productId}/variants/${variantId}`, body);

export const deleteVariant = (
  tenantId: string,
  productId: string,
  variantId: string,
): Promise<{ ok: boolean }> =>
  apiDelete(`/tenants/${tenantId}/products/${productId}/variants/${variantId}`);

export const uploadImage = (
  tenantId: string,
  productId: string,
  file: File,
  alt?: string,
): Promise<{ image: ProductImage }> => {
  const form = new FormData();
  form.append('image', file);
  if (alt) {
    form.append('alt', alt);
  }
  return apiUpload(`/tenants/${tenantId}/products/${productId}/images`, form);
};

export const deleteImage = (
  tenantId: string,
  productId: string,
  imageId: string,
): Promise<{ ok: boolean }> =>
  apiDelete(`/tenants/${tenantId}/products/${productId}/images/${imageId}`);

// Inventario
export const inboundStock = (
  tenantId: string,
  body: unknown,
): Promise<{ movement: Movement; replayed: boolean }> =>
  apiPost(`/tenants/${tenantId}/inventory/inbound`, body);

export const outboundStock = (
  tenantId: string,
  body: unknown,
): Promise<{ movement: Movement; replayed: boolean }> =>
  apiPost(`/tenants/${tenantId}/inventory/outbound`, body);

export const adjustStock = (
  tenantId: string,
  body: unknown,
): Promise<{ movement: Movement; replayed: boolean }> =>
  apiPost(`/tenants/${tenantId}/inventory/adjust`, body);

export const listMovements = (
  tenantId: string,
  filters: {
    type?: string;
    variantId?: string;
    productId?: string;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
  },
): Promise<Paginated<Movement>> =>
  apiGet(`/tenants/${tenantId}/inventory/movements${toQuery(filters)}`);

export const stockAlerts = (
  tenantId: string,
): Promise<{ outOfStock: AlertVariant[]; lowStock: AlertVariant[] }> =>
  apiGet(`/tenants/${tenantId}/inventory/alerts`);

// Importación
export const previewImport = (tenantId: string, file: File): Promise<ImportPreview> => {
  const form = new FormData();
  form.append('file', file);
  return apiUpload(`/tenants/${tenantId}/imports/preview`, form);
};

export const listImports = (tenantId: string): Promise<{ imports: ImportJob[] }> =>
  apiGet(`/tenants/${tenantId}/imports`);

export const getImport = (tenantId: string, importId: string): Promise<{ import: ImportJob }> =>
  apiGet(`/tenants/${tenantId}/imports/${importId}`);

export const confirmImport = (
  tenantId: string,
  importId: string,
): Promise<{ importId: string; result: NonNullable<ImportJob['result']> }> =>
  apiPost(`/tenants/${tenantId}/imports/${importId}/confirm`, {});

// Pedidos
const orderFilterQuery = (filters: OrderFilters): Record<string, string | number | undefined> => ({
  status: filters.status,
  paymentStatus: filters.paymentStatus,
  number: filters.number,
  search: filters.search,
  from: filters.from,
  to: filters.to,
});

export const listOrders = (
  tenantId: string,
  filters: OrderFilters,
): Promise<Paginated<OrderListItem>> =>
  apiGet(
    `/tenants/${tenantId}/orders${toQuery({
      ...orderFilterQuery(filters),
      page: filters.page,
      pageSize: filters.pageSize,
    })}`,
  );

export interface OrderExportResult {
  blob: Blob;
  filename: string;
  rows: number | null;
  truncated: boolean;
}

// Exporta las filas que cumplen los filtros actuales. El servidor acota la
// cantidad e informa el truncamiento; el panel no agrega columnas ni importes.
export const exportOrdersCsv = async (
  tenantId: string,
  filters: OrderFilters,
): Promise<OrderExportResult> => {
  const result = await apiDownload(
    `/tenants/${tenantId}/orders/export${toQuery(orderFilterQuery(filters))}`,
  );
  return {
    blob: result.blob,
    filename: result.filename ?? 'pedidos.csv',
    rows: result.rows,
    truncated: result.truncated,
  };
};

export const getOrderSummary = (tenantId: string): Promise<AdminOrderSummary> =>
  apiGet(`/tenants/${tenantId}/orders/summary`);

export const getOrder = (tenantId: string, orderId: string): Promise<OrderDetail> =>
  apiGet(`/tenants/${tenantId}/orders/${orderId}`);

export const cancelAdminOrder = (
  tenantId: string,
  orderId: string,
  reason: string,
): Promise<OrderDetail> => apiPost(`/tenants/${tenantId}/orders/${orderId}/cancel`, { reason });

export const changeAdminOrderStatus = (
  tenantId: string,
  orderId: string,
  status: OrderStatus,
  reason?: string,
): Promise<OrderDetail> =>
  apiPost(`/tenants/${tenantId}/orders/${orderId}/status`, { status, reason });

export const collectOrderCash = (tenantId: string, orderId: string): Promise<OrderDetail> =>
  apiPost(`/tenants/${tenantId}/orders/${orderId}/payment/cash/collect`, {});

export const confirmOrderTransfer = (tenantId: string, orderId: string): Promise<OrderDetail> =>
  apiPost(`/tenants/${tenantId}/orders/${orderId}/payment/transfer/confirm`, {});

export const rejectOrderTransfer = (
  tenantId: string,
  orderId: string,
  reason: string,
): Promise<OrderDetail> =>
  apiPost(`/tenants/${tenantId}/orders/${orderId}/payment/transfer/reject`, { reason });

export const updateOrderShipment = (
  tenantId: string,
  orderId: string,
  body: {
    trackingCode?: string | null;
    carrierProvider?: string | null;
    trackingUrl?: string | null;
    estimatedDeliveryDate?: string | null;
    description?: string | null;
  },
): Promise<OrderDetail> => apiPut(`/tenants/${tenantId}/orders/${orderId}/shipment`, body);

export const addOrderShipmentEvent = (
  tenantId: string,
  orderId: string,
  body: { status: ShipmentStatus; description?: string | null },
): Promise<OrderDetail> => apiPost(`/tenants/${tenantId}/orders/${orderId}/shipment/events`, body);

// Auditoría (B8.1). Solo OWNER/ADMIN; el servidor acota por tenant.
export interface AuditLogEntry {
  id: string;
  action: string;
  entity: string | null;
  entityId: string | null;
  metadata: unknown;
  ipAddress: string | null;
  createdAt: string;
  actor: { id: string; name: string | null; email: string } | null;
}

export interface AuditLogFilters {
  action?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export const listAuditLogs = (
  tenantId: string,
  filters: AuditLogFilters,
): Promise<Paginated<AuditLogEntry>> =>
  apiGet(
    `/tenants/${tenantId}/audit${toQuery({
      action: filters.action,
      from: filters.from,
      to: filters.to,
      page: filters.page,
      pageSize: filters.pageSize,
    })}`,
  );

export interface AuditLogExportResult {
  blob: Blob;
  filename: string;
  rows: number | null;
  truncated: boolean;
}

// Exporta las filas que cumplen los filtros actuales, sin paginar. El servidor
// acota el volumen e informa el truncamiento.
export const exportAuditCsv = async (
  tenantId: string,
  filters: AuditLogFilters,
): Promise<AuditLogExportResult> => {
  const result = await apiDownload(
    `/tenants/${tenantId}/audit/export${toQuery({
      action: filters.action,
      from: filters.from,
      to: filters.to,
    })}`,
  );
  return {
    blob: result.blob,
    filename: result.filename ?? 'auditoria.csv',
    rows: result.rows,
    truncated: result.truncated,
  };
};

// Equipo (B8.1). El backend expone listado, alta, cambio de rol, baja y
// transferencia explícita de la propiedad (OWNER → ADMIN).
export interface Membership {
  id: string;
  role: Role;
  user: { id: string; email: string; name: string | null };
}

export const listMemberships = (tenantId: string): Promise<{ memberships: Membership[] }> =>
  apiGet(`/tenants/${tenantId}/memberships`);

export const addMembership = (
  tenantId: string,
  input: { email: string; role: 'ADMIN' | 'STAFF' },
): Promise<{ membership: Membership }> => apiPost(`/tenants/${tenantId}/memberships`, input);

export const updateMembershipRole = (
  tenantId: string,
  membershipId: string,
  role: 'ADMIN' | 'STAFF',
): Promise<{ membership: Membership }> =>
  apiPatch(`/tenants/${tenantId}/memberships/${membershipId}`, { role });

export const removeMembership = (
  tenantId: string,
  membershipId: string,
): Promise<{ ok: boolean }> => apiDelete(`/tenants/${tenantId}/memberships/${membershipId}`);

// Transferencia de propiedad (B8.1-R1). El email confirma el destino y el
// backend intercambia los roles en una transacción.
export const transferOwnership = (
  tenantId: string,
  membershipId: string,
  email: string,
): Promise<{ membership: Membership }> =>
  apiPost(`/tenants/${tenantId}/memberships/${membershipId}/ownership`, { email });

// Carritos abandonados (B5.3): barrido operativo acotado por tienda. El
// servidor decide los candidatos y no envía recordatorios sin consentimiento.
export interface AbandonedScanSummary {
  scanned: number;
  abandoned: number;
  notified: number;
  queued: number;
  recoveredGaps: number;
  skippedNoProvider: number;
  skippedNoConsent: number;
  skippedExistingToken: number;
  failed: number;
}

export const scanAbandonedCarts = (
  tenantId: string,
  storeId: string,
  limit?: number,
): Promise<AbandonedScanSummary> =>
  apiPost<AbandonedScanSummary>(
    `/tenants/${tenantId}/stores/${storeId}/abandoned-carts/scan`,
    limit === undefined ? {} : { limit },
  );

// Listado operativo (B5.4a). No incluye contacto, token ni hash; el servidor
// acota por tenant/tienda y devuelve solo identificadores y estados.
export type AbandonedCartStatus = 'ACTIVE' | 'ABANDONED' | 'CONVERTED' | 'EXPIRED';

export type AbandonedRecoveryState = 'ACTIVE' | 'USED' | 'EXPIRED' | 'NONE';

export interface AbandonedCartListItem {
  id: string;
  status: AbandonedCartStatus;
  lastActivityAt: string;
  itemCount: number;
  recovery: {
    state: AbandonedRecoveryState;
    expiresAt: string | null;
  };
  order: { id: string; status: OrderStatus } | null;
}

export interface AbandonedCartSummary {
  totalAbandoned: number;
  byStatus: Record<AbandonedCartStatus, number>;
  tokens: { active: number; used: number; expired: number };
  cartsWithOrders: number;
}

export interface AbandonedCartFilters {
  status?: AbandonedCartStatus;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export const listAbandonedCarts = (
  tenantId: string,
  storeId: string,
  filters: AbandonedCartFilters,
): Promise<Paginated<AbandonedCartListItem>> =>
  apiGet(
    `/tenants/${tenantId}/stores/${storeId}/abandoned-carts${toQuery({
      status: filters.status,
      from: filters.from,
      to: filters.to,
      page: filters.page,
      pageSize: filters.pageSize,
    })}`,
  );

export const getAbandonedSummary = (
  tenantId: string,
  storeId: string,
): Promise<AbandonedCartSummary> =>
  apiGet(`/tenants/${tenantId}/stores/${storeId}/abandoned-carts/summary`);

// Trazabilidad de recuperación (B5.4b-R1). Solo estados, fechas y códigos
// sanitizados: nunca contacto, token ni hash. Una notificación PENDING no es un
// envío real y la UI debe distinguirlo.
export type RecoveryConsent = 'GRANTED' | 'MISSING';

export type RecoveryAttemptStatus = 'PENDING' | 'BLOCKED' | 'FAILED' | 'SENT';

export type RecoveryAttemptOrigin = 'MANUAL' | 'SCAN';

export type RecoveryAttemptResult = 'PENDING_PROVIDER' | 'NO_CONSENT' | 'FAILED' | 'SENT';

export type RecoveryNotificationType = 'RECOVERY_EMAIL';

export type RecoveryNotificationStatus =
  'PENDING' | 'SENDING' | 'SIMULATED' | 'SENT' | 'FAILED' | 'AMBIGUOUS' | 'BLOCKED';

export type RecoveryResolutionOutcome = 'SENT' | 'FAILED';

export interface RecoveryNotificationLogItem {
  id: string;
  type: RecoveryNotificationType;
  status: RecoveryNotificationStatus;
  provider: string | null;
  errorCode: string | null;
  externalId: string | null;
  createdAt: string;
  resolutionOutcome: RecoveryResolutionOutcome | null;
  resolutionReason: string | null;
  resolutionActorUserId: string | null;
  resolvedAt: string | null;
}

export interface RecoveryAttemptItem {
  id: string;
  status: RecoveryAttemptStatus;
  origin: RecoveryAttemptOrigin;
  result: RecoveryAttemptResult;
  createdAt: string;
  updatedAt: string;
  notifications: RecoveryNotificationLogItem[];
}

export interface RecoveryHistory {
  cartId: string;
  cartStatus: AbandonedCartStatus;
  consent: RecoveryConsent;
  total: number;
  items: RecoveryAttemptItem[];
}

export interface RecoveryAttemptCreationResult {
  cartId: string;
  cartStatus: AbandonedCartStatus;
  consent: RecoveryConsent;
  attempt: RecoveryAttemptItem;
}

export const getRecoveryHistory = (
  tenantId: string,
  storeId: string,
  cartId: string,
): Promise<RecoveryHistory> =>
  apiGet(`/tenants/${tenantId}/stores/${storeId}/abandoned-carts/${cartId}/recovery-attempts`);

export const createRecoveryAttempt = (
  tenantId: string,
  storeId: string,
  cartId: string,
): Promise<RecoveryAttemptCreationResult> =>
  apiPost(`/tenants/${tenantId}/stores/${storeId}/abandoned-carts/${cartId}/recovery-attempts`, {});

export interface RecoveryNotificationResolutionResult {
  notificationId: string;
  attemptId: string;
  cartId: string;
  cartStatus: AbandonedCartStatus;
  status: 'FAILED';
  resolvedAt: string;
  reason: string;
}

// Resolución manual (B5.4b-R1): sólo confirma que una notificación AMBIGUOUS no
// se envió. Nunca declara SENT ni reenvía; el servidor valida motivo y permisos.
export const resolveAmbiguousNotification = (
  tenantId: string,
  storeId: string,
  cartId: string,
  attemptId: string,
  notificationId: string,
  reason: string,
): Promise<RecoveryNotificationResolutionResult> =>
  apiPost(
    `/tenants/${tenantId}/stores/${storeId}/abandoned-carts/${cartId}/recovery-attempts/${attemptId}/notifications/${notificationId}/resolve`,
    { outcome: 'FAILED', reason },
  );

// Reportes operativos (B7.3f). Solo conteos: no hay importes, conversión ni
// datos de compradores. Los pedidos se agrupan por creación y los carritos por
// última actividad; el servidor fija ambos criterios.
export interface OperationsReport {
  period: { from: string; to: string };
  generatedAt: string;
  scope: {
    storeId: string | null;
    storeName: string | null;
    allStores: boolean;
  };
  orders: {
    total: number;
    byStatus: Record<OrderStatus, number>;
    byPaymentStatus: Record<PaymentStatus, number>;
  };
  carts: {
    total: number;
    byStatus: Record<AbandonedCartStatus, number>;
  };
}

export interface OperationsReportFilters {
  from: string;
  to: string;
  storeId?: string;
}

export const getOperationsReport = (
  tenantId: string,
  filters: OperationsReportFilters,
): Promise<OperationsReport> =>
  apiGet(
    `/tenants/${tenantId}/reports/operations${toQuery({
      from: filters.from,
      to: filters.to,
      storeId: filters.storeId,
    })}`,
  );
