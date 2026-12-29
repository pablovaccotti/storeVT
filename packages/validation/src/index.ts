import { z } from 'zod';

// Única fuente de verdad para la validación compartida cliente/servidor.

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type Pagination = z.infer<typeof paginationSchema>;

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  version: z.string().min(1),
  uptimeSeconds: z.number().min(0),
  db: z.enum(['up', 'down']),
});

export type HealthResponseInput = z.infer<typeof healthResponseSchema>;

export const readinessResponseSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  version: z.string().min(1),
  db: z.enum(['up', 'down']),
});

export type ReadinessResponseInput = z.infer<typeof readinessResponseSchema>;

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'El correo es obligatorio')
  .max(254, 'El correo es demasiado largo')
  .email('El correo no es válido');

export { emailSchema };

export const registerSchema = z.object({
  email: emailSchema,
  name: z.string().trim().min(1).max(120).nullish(),
  password: z
    .string()
    .min(10, 'La contraseña debe tener al menos 10 caracteres')
    .max(72, 'La contraseña debe tener como máximo 72 caracteres'),
});

export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'La contraseña es obligatoria').max(72),
});

export type LoginInput = z.infer<typeof loginSchema>;

const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'El slug es obligatorio')
  .max(63, 'El slug es demasiado largo')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug inválido (minúsculas, números y guiones)');

const nameSchema = z.string().trim().min(1, 'El nombre es obligatorio').max(120);

export const tenantCreateSchema = z.object({
  name: nameSchema,
  slug: slugSchema,
});

export type TenantCreateInput = z.infer<typeof tenantCreateSchema>;

// Lista controlada de apariencias (D52). Solo cambia el acento visual de la
// tienda publica; no acepta CSS, HTML ni URLs arbitrarias.
export const storeThemePresetSchema = z.enum(['storevt', 'emerald', 'amber']);

export type StoreThemePreset = z.infer<typeof storeThemePresetSchema>;

export const storeCreateSchema = z.object({
  name: nameSchema,
  slug: slugSchema,
});

export type StoreCreateInput = z.infer<typeof storeCreateSchema>;

export const storeUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    themePreset: storeThemePresetSchema.optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined || value.status !== undefined || value.themePreset !== undefined,
    {
      message: 'Nada para actualizar',
    },
  );

export type StoreUpdateInput = z.infer<typeof storeUpdateSchema>;

// Provincias argentinas: código oficial de una letra (ISO 3166-2:AR) y
// nombre visible. Las zonas se guardan por código; el checkout acepta tanto
// el código como el nombre para no romper direcciones ya guardadas.
export const argentinaProvinces = [
  { code: 'C', name: 'Ciudad Autónoma de Buenos Aires' },
  { code: 'B', name: 'Buenos Aires' },
  { code: 'K', name: 'Catamarca' },
  { code: 'H', name: 'Chaco' },
  { code: 'U', name: 'Chubut' },
  { code: 'X', name: 'Córdoba' },
  { code: 'W', name: 'Corrientes' },
  { code: 'E', name: 'Entre Ríos' },
  { code: 'P', name: 'Formosa' },
  { code: 'Y', name: 'Jujuy' },
  { code: 'L', name: 'La Pampa' },
  { code: 'F', name: 'La Rioja' },
  { code: 'M', name: 'Mendoza' },
  { code: 'N', name: 'Misiones' },
  { code: 'Q', name: 'Neuquén' },
  { code: 'R', name: 'Río Negro' },
  { code: 'A', name: 'Salta' },
  { code: 'J', name: 'San Juan' },
  { code: 'D', name: 'San Luis' },
  { code: 'Z', name: 'Santa Cruz' },
  { code: 'S', name: 'Santa Fe' },
  { code: 'G', name: 'Santiago del Estero' },
  { code: 'V', name: 'Tierra del Fuego' },
  { code: 'T', name: 'Tucumán' },
] as const;

export type ArgentinaProvinceCode = (typeof argentinaProvinces)[number]['code'];

export const argentinaProvinceCodeSchema = z.enum(
  argentinaProvinces.map((province) => province.code) as [
    ArgentinaProvinceCode,
    ...ArgentinaProvinceCode[],
  ],
);

function normalizeLookup(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const provinceAliases = new Map<string, ArgentinaProvinceCode>();
for (const province of argentinaProvinces) {
  provinceAliases.set(normalizeLookup(province.code), province.code);
  provinceAliases.set(normalizeLookup(province.name), province.code);
}
provinceAliases.set('CABA', 'C');
provinceAliases.set('CAPITAL FEDERAL', 'C');
provinceAliases.set('CIUDAD DE BUENOS AIRES', 'C');
provinceAliases.set('TIERRA DEL FUEGO ANTARTIDA E ISLAS DEL ATLANTICO SUR', 'V');

export function normalizeProvinceCode(value: string): ArgentinaProvinceCode | null {
  const normalized = normalizeLookup(value);
  if (!normalized) {
    return null;
  }
  const direct = provinceAliases.get(normalized);
  if (direct) {
    return direct;
  }
  const withoutPrefix = normalized.replace(/^PROVINCIA (DE |DEL )?/, '');
  return provinceAliases.get(withoutPrefix) ?? null;
}

export function normalizeCityKey(value: string): string {
  return normalizeLookup(value);
}

export function normalizePostalCodeDigits(value: string): string {
  return value.replace(/\D/g, '');
}

export function normalizePostalCodePrefix(value: string): string {
  return normalizePostalCodeDigits(value).slice(0, 4);
}

// El alta no permite crear otro OWNER: la propiedad se transfiere con un flujo
// explícito y atómico (`membershipOwnershipTransferSchema`), nunca agregando
// miembros. Así el comercio conserva un único dueño.
export const membershipCreateSchema = z.object({
  email: emailSchema,
  role: z.enum(['ADMIN', 'STAFF']),
});

export type MembershipCreateInput = z.infer<typeof membershipCreateSchema>;

// Cambio de rol desde el panel: la propiedad (OWNER) no se transfiere por este
// flujo. Si el negocio necesita transferirla, requiere una decisión explícita.
export const membershipRoleUpdateSchema = z.object({
  role: z.enum(['ADMIN', 'STAFF']),
});

export type MembershipRoleUpdateInput = z.infer<typeof membershipRoleUpdateSchema>;

// Transferencia de propiedad (B8.1-R1): el dueño actual confirma el email del
// ADMIN destino para evitar traspasos accidentales. La operación es atómica y
// deja un solo OWNER.
export const membershipOwnershipTransferSchema = z.object({
  email: emailSchema,
});

export type MembershipOwnershipTransferInput = z.infer<typeof membershipOwnershipTransferSchema>;

// IDs opacos: formato no validado aquí (el 404 ante inexistente es la
// respuesta); evita acoplar a un formato de cuid concreto.
const idSchema = z.string().min(1).max(64);

export const categoryCreateSchema = z.object({
  name: nameSchema,
  slug: slugSchema,
  parentId: idSchema.nullish(),
  position: z.coerce.number().int().min(0).max(1000000).default(0),
  isActive: z.boolean().default(true),
});

export type CategoryCreateInput = z.infer<typeof categoryCreateSchema>;

export const categoryUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    parentId: idSchema.nullable().optional(),
    position: z.coerce.number().int().min(0).max(1000000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.parentId !== undefined ||
      value.position !== undefined ||
      value.isActive !== undefined,
    { message: 'Nada para actualizar' },
  );

export type CategoryUpdateInput = z.infer<typeof categoryUpdateSchema>;

// Dinero: Decimal(12,2) en base; se acepta número o string decimal con como
// máximo 2 decimales; nunca float para cálculo (D07).
const moneySchema = z
  .union([z.number(), z.string()])
  .refine((value) => {
    const text = typeof value === 'number' ? String(value) : value.trim();
    return /^\d{1,10}(\.\d{1,2})?$/.test(text);
  }, 'Importe inválido (máximo 2 decimales, sin negativos)')
  .transform((value) => (typeof value === 'number' ? String(value) : value.trim()));

const variantInputSchema = z
  .object({
    name: nameSchema,
    sku: z.string().trim().min(1, 'El SKU es obligatorio').max(64),
    price: moneySchema,
    compareAtPrice: moneySchema.optional(),
    stock: z.coerce.number().int().min(0).max(1000000).default(0),
    lowStockThreshold: z.coerce.number().int().min(0).max(1000000).nullish(),
    attributes: z.record(z.string(), z.string().max(120)).optional(),
    position: z.coerce.number().int().min(0).max(1000000).default(0),
    isActive: z.boolean().default(true),
  })
  .refine(
    (value) =>
      value.compareAtPrice === undefined || Number(value.compareAtPrice) > Number(value.price),
    { message: 'El precio de comparación debe ser mayor al precio', path: ['compareAtPrice'] },
  );

export const productHandlingSchema = z.enum(['FRAGILE', 'BULKY', 'FRAGILE_BULKY']);
export type ProductHandling = z.infer<typeof productHandlingSchema>;

export const productCreateSchema = z.object({
  name: nameSchema,
  slug: slugSchema,
  description: z.string().trim().max(5000).nullish(),
  brand: z.string().trim().max(120).nullish(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).default('DRAFT'),
  categoryIds: z.array(idSchema).max(20).default([]),
  // B7: logística en unidades explícitas (gramos, milímetros). Null = desconocido.
  weightGrams: z.coerce.number().int().min(1).max(1000000).nullish(),
  heightMm: z.coerce.number().int().min(1).max(3000).nullish(),
  widthMm: z.coerce.number().int().min(1).max(3000).nullish(),
  depthMm: z.coerce.number().int().min(1).max(3000).nullish(),
  specialHandling: productHandlingSchema.nullish(),
  variants: z.array(variantInputSchema).min(1, 'Al menos una variante').max(50),
});

export type ProductCreateInput = z.infer<typeof productCreateSchema>;
export type VariantCreateInput = z.infer<typeof variantInputSchema>;
export const variantCreateSchema = variantInputSchema;

export const productUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    brand: z.string().trim().max(120).nullable().optional(),
    status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional(),
    categoryIds: z.array(idSchema).max(20).optional(),
    weightGrams: z.coerce.number().int().min(1).max(1000000).nullable().optional(),
    heightMm: z.coerce.number().int().min(1).max(3000).nullable().optional(),
    widthMm: z.coerce.number().int().min(1).max(3000).nullable().optional(),
    depthMm: z.coerce.number().int().min(1).max(3000).nullable().optional(),
    specialHandling: productHandlingSchema.nullable().optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.description !== undefined ||
      value.brand !== undefined ||
      value.status !== undefined ||
      value.categoryIds !== undefined ||
      value.weightGrams !== undefined ||
      value.heightMm !== undefined ||
      value.widthMm !== undefined ||
      value.depthMm !== undefined ||
      value.specialHandling !== undefined,
    { message: 'Nada para actualizar' },
  );

export type ProductUpdateInput = z.infer<typeof productUpdateSchema>;

export const variantUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    price: moneySchema.optional(),
    compareAtPrice: moneySchema.nullable().optional(),
    // El stock NO se edita directo: solo vía movimientos de inventario (3c).
    lowStockThreshold: z.coerce.number().int().min(0).max(1000000).nullable().optional(),
    attributes: z.record(z.string(), z.string().max(120)).nullable().optional(),
    position: z.coerce.number().int().min(0).max(1000000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.price !== undefined ||
      value.compareAtPrice !== undefined ||
      value.lowStockThreshold !== undefined ||
      value.attributes !== undefined ||
      value.position !== undefined ||
      value.isActive !== undefined,
    { message: 'Nada para actualizar' },
  );

export type VariantUpdateInput = z.infer<typeof variantUpdateSchema>;

const productQuerySchema = paginationSchema.extend({
  search: z.string().trim().max(120).default(''),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional(),
  categoryId: idSchema.optional(),
  order: z.enum(['newest', 'name', 'price_asc', 'price_desc']).default('newest'),
});

export type ProductQuery = z.infer<typeof productQuerySchema>;
export { productQuerySchema };

export const productImageMetaSchema = z.object({
  alt: z.string().trim().max(200).nullish(),
});

export type ProductImageMeta = z.infer<typeof productImageMetaSchema>;

// Catálogo público: sin `status` (siempre PUBLISHED) y categoría por slug.
export const publicProductQuerySchema = paginationSchema.extend({
  search: z.string().trim().max(120).default(''),
  category: slugSchema.nullish(),
  order: z.enum(['newest', 'name', 'price_asc', 'price_desc']).default('newest'),
});

export type PublicProductQuery = z.infer<typeof publicProductQuerySchema>;

const cartItemSchema = z.object({
  variantId: idSchema,
  quantity: z.coerce.number().int().min(1).max(99),
});

export const cartValidateSchema = z.object({
  items: z.array(cartItemSchema).min(1).max(50),
});

export type CartValidateInput = z.infer<typeof cartValidateSchema>;

// Carrito persistido (B5.0): rangos iguales al carrito local (D29/D31).
const cartQuantitySchema = z.coerce.number().int().min(1).max(99);

export const cartAddSchema = z.object({
  variantId: idSchema,
  quantity: cartQuantitySchema.default(1),
});

export type CartAddInput = z.infer<typeof cartAddSchema>;

export const cartUpdateSchema = z.object({
  quantity: cartQuantitySchema,
});

export type CartUpdateInput = z.infer<typeof cartUpdateSchema>;

export const cartSyncSchema = z.object({
  items: z.array(cartItemSchema).max(50),
});

export type CartSyncInput = z.infer<typeof cartSyncSchema>;

// Recupero de carrito abandonado (B5.3): el token viaja en el cuerpo, nunca en
// la URL ni en logs. El backend solo compara su hash SHA-256.
export const cartRecoverSchema = z.object({
  token: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{64}$/, 'El enlace de recuperación no es válido'),
});

export type CartRecoverInput = z.infer<typeof cartRecoverSchema>;

// Detección manual/operativa de abandonos (B5.3). No hay scheduler todavía:
// un OWNER/ADMIN dispara el barrido acotado; el backend decide qué carritos
// califican según el umbral configurado. `limit` solo acota el lote.
export const abandonedScanSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .default({ limit: 50 });

export type AbandonedScanInput = z.infer<typeof abandonedScanSchema>;

// Intento manual de recuperación (B5.4b-R1). El servidor decide origen,
// consentimiento y resultado; el cliente no puede imponer estados ni pedir un
// envío. El cuerpo vacío se acepta para no inventar campos que R1 no usa.
export const recoveryAttemptCreateSchema = z.object({}).default({});

export type RecoveryAttemptCreateInput = z.infer<typeof recoveryAttemptCreateSchema>;

// Resolución manual de una notificación AMBIGUOUS (B5.4b-R1/R2). El operador
// solo puede confirmar que el envío NO ocurrió; un resultado SENT exige
// confirmación del proveedor y no se acepta por esta vía. El motivo es
// obligatorio para que la trazabilidad no quede vacía.
export const notificationResolutionSchema = z.object({
  outcome: z.literal('FAILED'),
  reason: z.string().trim().min(10).max(500),
});

export type NotificationResolutionInput = z.infer<typeof notificationResolutionSchema>;

// Checkout (B5.1): contacto y dirección como JSON validado (sin modelos
// Customer/Address todavía). Pasos sin saltos; envío/pago solo selección.
const personNameSchema = z.string().trim().min(1, 'El nombre es obligatorio').max(120);

const phoneSchema = z
  .string()
  .trim()
  .min(6, 'El teléfono no es válido')
  .max(30, 'El teléfono es demasiado largo')
  .regex(/^[+0-9()\s.-]+$/, 'El teléfono no es válido');

export const checkoutContactSchema = z.object({
  name: personNameSchema,
  email: emailSchema,
  phone: phoneSchema,
  dni: z.string().trim().max(12).nullish(),
  // Consentimiento explícito para un recordatorio de carrito abandonado
  // (D16/D21). Es opcional y por defecto no se notifica: la ausencia del
  // campo equivale a no consentir. No se usa para otras comunicaciones.
  recoveryOptIn: z.boolean().optional(),
});

export type CheckoutContactInput = z.infer<typeof checkoutContactSchema>;

// Georef (B7.4): IDs oficiales opcionales para compatibilidad con direcciones
// históricas. Si se envía algún ID, el servidor exige la selección completa y
// resuelve zona/nombres canónicos contra el catálogo; nunca confía en el texto.
const georefProvinceIdSchema = z
  .string()
  .trim()
  .regex(/^\d{2}$/, 'La provincia seleccionada no es válida')
  .nullish();
const georefMunicipalityIdSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'El partido seleccionado no es válido')
  .nullish();
const georefLocalityIdSchema = z
  .string()
  .trim()
  .regex(/^(?:\d{8}|\d{10})$/, 'La localidad seleccionada no es válida')
  .nullish();

function validateGeorefSelectionShape(
  value: {
    provinceId?: string | null;
    municipalityId?: string | null;
    localityId?: string | null;
  },
  ctx: z.RefinementCtx,
): void {
  const provinceId = value.provinceId ?? null;
  const municipalityId = value.municipalityId ?? null;
  const localityId = value.localityId ?? null;
  if (provinceId === null && municipalityId === null && localityId === null) {
    return;
  }
  if (!provinceId) {
    ctx.addIssue({
      code: 'custom',
      path: ['provinceId'],
      message: 'Falta la provincia oficial de Georef',
    });
  }
  if (!localityId) {
    ctx.addIssue({
      code: 'custom',
      path: ['localityId'],
      message: 'Falta la localidad oficial de Georef',
    });
  }
  if (provinceId === '02' && municipalityId) {
    ctx.addIssue({
      code: 'custom',
      path: ['municipalityId'],
      message: 'CABA no tiene municipio en Georef',
    });
  }
  if (provinceId === '06' && !municipalityId) {
    ctx.addIssue({
      code: 'custom',
      path: ['municipalityId'],
      message: 'El partido es obligatorio para Buenos Aires',
    });
  }
}

const optionalAddressText = (max: number) =>
  z.preprocess(
    (value) =>
      typeof value === 'string' ? (value.trim() === '' ? undefined : value.trim()) : value,
    z.string().max(max).optional(),
  );

function validateGeorefAddressShape(
  value: {
    city?: string;
    province?: string;
    postalCode?: string;
    provinceId?: string | null;
    municipalityId?: string | null;
    localityId?: string | null;
  },
  ctx: z.RefinementCtx,
): void {
  validateGeorefSelectionShape(value, ctx);
  const hasAnyId =
    (value.provinceId ?? null) !== null ||
    (value.municipalityId ?? null) !== null ||
    (value.localityId ?? null) !== null;
  if (hasAnyId) {
    // Con IDs oficiales válidos los nombres canónicos los resuelve el servidor;
    // el texto del cliente es opcional y nunca se confía en él.
    return;
  }
  // Compatibilidad legacy: sin IDs la dirección textual sigue siendo estricta.
  if (!value.city) {
    ctx.addIssue({ code: 'custom', path: ['city'], message: 'La ciudad es obligatoria' });
  }
  if (!value.province) {
    ctx.addIssue({ code: 'custom', path: ['province'], message: 'La provincia es obligatoria' });
  }
  if (!value.postalCode || value.postalCode.length < 3) {
    ctx.addIssue({
      code: 'custom',
      path: ['postalCode'],
      message: 'El código postal no es válido',
    });
  }
}

const shippingQuoteAddressBaseSchema = z.object({
  city: optionalAddressText(120),
  province: optionalAddressText(120),
  postalCode: optionalAddressText(10),
  provinceId: georefProvinceIdSchema,
  municipalityId: georefMunicipalityIdSchema,
  localityId: georefLocalityIdSchema,
});

// La cotización solo necesita estos campos. Se comparte con el checkout para
// que una dirección completa siga siendo válida y el panel pueda probar una
// cobertura sin inventar calle ni altura.
export const shippingQuoteAddressSchema = shippingQuoteAddressBaseSchema.superRefine(
  validateGeorefAddressShape,
);

export type ShippingQuoteAddressInput = z.infer<typeof shippingQuoteAddressSchema>;

const checkoutAddressBaseSchema = shippingQuoteAddressBaseSchema.extend({
  street: z.string().trim().min(1, 'La calle es obligatoria').max(120),
  number: z.string().trim().min(1, 'La altura es obligatoria').max(20),
  floor: z.string().trim().max(20).nullish(),
  notes: z.string().trim().max(300).nullish(),
});

export const checkoutAddressSchema = checkoutAddressBaseSchema.superRefine(
  validateGeorefAddressShape,
);

export type CheckoutAddressInput = z.infer<typeof checkoutAddressSchema>;

export const fulfillmentTypeSchema = z.enum(['pickup', 'delivery']);

export type FulfillmentType = z.infer<typeof fulfillmentTypeSchema>;

export const deliveryMethodSchema = z.enum(['local_delivery', 'standard_shipping']);

export type DeliveryMethod = z.infer<typeof deliveryMethodSchema>;

export const shippingMethodSchema = z.enum(['pickup', 'local_delivery', 'standard_shipping']);

export type ShippingMethod = z.infer<typeof shippingMethodSchema>;

// Mercado Pago está deshabilitado: no existe integración de cobro todavía y
// no debe poder seleccionarse ni forzarse por API. El pago real llega en Fase 6.
export const paymentMethodSchema = z.enum(['cash', 'transfer']);

export type PaymentMethod = z.infer<typeof paymentMethodSchema>;

export const checkoutPickupStepSchema = z.object({
  fulfillment: z.literal('pickup'),
});

export const checkoutDeliveryStepSchema = checkoutAddressBaseSchema
  .extend({
    fulfillment: z.literal('delivery'),
  })
  .superRefine(validateGeorefAddressShape);

// Compatibilidad con sesiones/CM que enviaban solo la dirección: se interpreta
// como entrega a domicilio y nunca como pickup.
const legacyDeliveryStepSchema = checkoutAddressSchema.transform((address) => ({
  ...address,
  fulfillment: 'delivery' as const,
}));

export const checkoutAddressStepSchema = z.union([
  checkoutPickupStepSchema,
  checkoutDeliveryStepSchema,
  legacyDeliveryStepSchema,
]);

export type CheckoutAddressStepInput = z.infer<typeof checkoutAddressStepSchema>;

export const checkoutStepSchema = z.enum(['CONTACT', 'ADDRESS', 'SHIPPING', 'PAYMENT', 'REVIEW']);

export type CheckoutStep = z.infer<typeof checkoutStepSchema>;

const checkoutStepDataSchemas = {
  CONTACT: checkoutContactSchema,
  ADDRESS: checkoutAddressStepSchema,
  SHIPPING: z.object({ method: shippingMethodSchema }),
  PAYMENT: z.object({ method: paymentMethodSchema }),
  REVIEW: z.object({}),
} as const;

export { checkoutStepDataSchemas };

export const checkoutAdvanceSchema = z
  .object({
    step: checkoutStepSchema,
    data: z.unknown(),
  })
  .superRefine((value, ctx) => {
    const parsed = checkoutStepDataSchemas[value.step].safeParse(value.data);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({ ...issue, path: ['data', ...(issue.path as Array<string | number>)] });
      }
    }
  });

export type CheckoutAdvanceInput = z.infer<typeof checkoutAdvanceSchema>;

// Pedido PENDING (B5.2a): la creación no recibe importes (todo server-side).
// Solo lectura por número secuencial del tenant.
export const orderCreateSchema = z.object({});

export type OrderCreateInput = z.infer<typeof orderCreateSchema>;

export const orderNumberSchema = z.object({
  number: z.coerce.number().int().positive(),
});

export type OrderNumberInput = z.infer<typeof orderNumberSchema>;

// Administración de pedidos (B7.3a): lectura paginada y acotada al tenant.
// El número es secuencial por tenant; no se aceptan importes ni filtros
// arbitrarios desde el cliente.
export const orderStatusSchema = z.enum([
  'PENDING',
  'CONFIRMED',
  'PREPARING',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'REFUNDED',
]);

export type OrderStatusValue = z.infer<typeof orderStatusSchema>;

export const paymentStatusSchema = z.enum([
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'REFUNDED',
]);

export type PaymentStatusValue = z.infer<typeof paymentStatusSchema>;

// Búsqueda de cliente y período (B7.3c). Las fechas se reciben como ISO-8601
// con offset para que el rango dependa del huso del navegador y no del
// servidor. El cliente calcula el inicio y el fin del día local.
const adminOrderSearchSchema = z
  .string()
  .trim()
  .min(2, 'La búsqueda debe tener al menos 2 caracteres')
  .max(100, 'La búsqueda es demasiado larga');

const isoDateFilterSchema = z
  .string()
  .trim()
  .datetime({
    offset: true,
    message: 'La fecha debe ser ISO-8601 con offset (por ejemplo 2026-11-18T00:00:00.000Z)',
  })
  .transform((value) => new Date(value));

const adminOrderFilters = {
  status: orderStatusSchema.optional(),
  paymentStatus: paymentStatusSchema.optional(),
  number: z.coerce.number().int().positive().optional(),
  search: adminOrderSearchSchema.optional(),
  from: isoDateFilterSchema.optional(),
  to: isoDateFilterSchema.optional(),
} as const;

function refineDateRange(value: { from?: Date; to?: Date }, ctx: z.RefinementCtx) {
  if (value.from && value.to && value.from.getTime() > value.to.getTime()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['from'],
      message: 'La fecha desde no puede ser posterior a la fecha hasta',
    });
  }
}

// Filtros reutilizados por el listado y por la exportación CSV (B7.3d).
const adminOrderFilterSchema = z.object(adminOrderFilters).superRefine(refineDateRange);

export type AdminOrderFilterQuery = z.infer<typeof adminOrderFilterSchema>;
export { adminOrderFilterSchema };

const adminOrderQuerySchema = paginationSchema
  .extend(adminOrderFilters)
  .superRefine(refineDateRange);

export type AdminOrderQuery = z.infer<typeof adminOrderQuerySchema>;
export { adminOrderQuerySchema };

// Listado operativo de carritos abandonados (B5.4a). El estado por defecto es
// el persistido por el barrido; el período filtra por última actividad. No se
// reconstruye historia que el schema no almacena.
export const abandonedCartStatusSchema = z.enum(['ACTIVE', 'ABANDONED', 'CONVERTED', 'EXPIRED']);

export const abandonedCartQuerySchema = paginationSchema
  .extend({
    status: abandonedCartStatusSchema.default('ABANDONED'),
    from: isoDateFilterSchema.optional(),
    to: isoDateFilterSchema.optional(),
  })
  .superRefine(refineDateRange);

export type AbandonedCartQuery = z.infer<typeof abandonedCartQuerySchema>;

// Auditoría visible del comercio (B8.1). La acción se filtra de forma exacta y
// el período usa el mismo contrato ISO con offset que los pedidos.
const auditLogQuerySchema = paginationSchema
  .extend({
    action: z.string().trim().min(1).max(100).optional(),
    from: isoDateFilterSchema.optional(),
    to: isoDateFilterSchema.optional(),
  })
  .superRefine(refineDateRange);

export type AuditLogQuery = z.infer<typeof auditLogQuerySchema>;
export { auditLogQuerySchema };

// Exportación de auditoría (B8.1-R1): mismos filtros que el listado, sin
// paginación. El servidor acota la cantidad de filas y avisa si truncó.
const auditLogExportQuerySchema = z
  .object({
    action: z.string().trim().min(1).max(100).optional(),
    from: isoDateFilterSchema.optional(),
    to: isoDateFilterSchema.optional(),
  })
  .superRefine(refineDateRange);

export type AuditLogExportQuery = z.infer<typeof auditLogExportQuerySchema>;
export { auditLogExportQuerySchema };

// Reportes operativos por período (B7.3f). El rango es obligatorio y acotado
// para evitar agregaciones sin límite. No se aceptan estados ni métricas
// comerciales desde el cliente: el servidor decide el alcance y los conteos.
export const REPORT_MAX_RANGE_DAYS = 90;

const REPORT_MAX_RANGE_MS = REPORT_MAX_RANGE_DAYS * 24 * 60 * 60 * 1000;

const operationsReportQuerySchema = z
  .object({
    from: isoDateFilterSchema,
    to: isoDateFilterSchema,
    storeId: z.string().trim().min(1).max(100).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.from.getTime() >= value.to.getTime()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['from'],
        message: 'La fecha desde debe ser anterior a la fecha hasta',
      });
      return;
    }
    if (value.to.getTime() - value.from.getTime() > REPORT_MAX_RANGE_MS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message: `El período no puede superar los ${REPORT_MAX_RANGE_DAYS} días`,
      });
    }
  });

export type OperationsReportQuery = z.infer<typeof operationsReportQuerySchema>;
export { operationsReportQuerySchema };

// Acciones administrativas (B7.3b). Los estados objetivo excluyen PENDING,
// CANCELLED y REFUNDED: no se puede volver atrás ni inventar estados.
const adminOrderReasonSchema = z
  .string()
  .trim()
  .min(3, 'Indicá un motivo de al menos 3 caracteres')
  .max(300, 'El motivo es demasiado largo');

export const adminOrderCancelSchema = z.object({ reason: adminOrderReasonSchema });

export type AdminOrderCancelInput = z.infer<typeof adminOrderCancelSchema>;

export const adminOrderStatusTargetSchema = z.enum([
  'CONFIRMED',
  'PREPARING',
  'SHIPPED',
  'DELIVERED',
]);

export type AdminOrderStatusTarget = z.infer<typeof adminOrderStatusTargetSchema>;

export const adminOrderStatusChangeSchema = z.object({
  status: adminOrderStatusTargetSchema,
  reason: z.string().trim().max(300).optional(),
});

export type AdminOrderStatusChangeInput = z.infer<typeof adminOrderStatusChangeSchema>;

export const adminOrderTransferRejectSchema = z.object({ reason: adminOrderReasonSchema });

export type AdminOrderTransferRejectInput = z.infer<typeof adminOrderTransferRejectSchema>;

const nullableText = (max: number) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .transform((value) => (value && value.length > 0 ? value : null));

const postalCodePrefixSchema = z
  .union([
    z
      .string()
      .trim()
      .regex(/^\d{0,4}$/, 'Usá hasta 4 dígitos'),
    z.null(),
  ])
  .transform((value) => normalizePostalCodePrefix(value ?? ''));

const shippingZoneMethodInputSchema = z
  .object({
    method: deliveryMethodSchema,
    price: moneySchema.nullable(),
    isActive: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (value.isActive && value.price === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Una tarifa activa necesita un importe',
        path: ['price'],
      });
    }
    if (value.price !== null && Number(value.price) <= 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'La tarifa debe ser mayor a 0',
        path: ['price'],
      });
    }
  });

export const FREE_SHIPPING_DISABLED_MESSAGE =
  'El envío gratis no está disponible por política comercial.';

export const shippingSettingsSchema = z
  .object({
    pickupAddress: nullableText(200),
    pickupHours: nullableText(200),
    freeShippingEnabled: z.boolean(),
    freeShippingThreshold: moneySchema.nullable(),
    // B7: opcionales para no romper el contrato previo del panel.
    shippingEnabled: z.boolean().optional(),
    pickupEnabled: z.boolean().optional(),
    pickupInstructions: nullableText(500).optional(),
    originAddress: nullableText(200).optional(),
    originCity: nullableText(120).optional(),
    originProvinceCode: z
      .union([argentinaProvinceCodeSchema, z.literal(''), z.null()])
      .optional()
      .transform((value) => (value === undefined ? undefined : value || null)),
    originPostalCode: nullableText(10).optional(),
    volumetricDivisor: z.coerce.number().int().min(1000).max(20000).optional(),
    quoteTtlMinutes: z.coerce.number().int().min(1).max(240).optional(),
    specialHandlingSurcharge: moneySchema.nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.freeShippingEnabled) {
      ctx.addIssue({
        code: 'custom',
        message: FREE_SHIPPING_DISABLED_MESSAGE,
        path: ['freeShippingEnabled'],
      });
    }
  })
  .transform((value) => ({
    ...value,
    freeShippingEnabled: false as const,
    freeShippingThreshold: null,
  }));

export type ShippingSettingsInput = z.infer<typeof shippingSettingsSchema>;

export const shippingRateStrategySchema = z.enum([
  'FLAT',
  'PER_WEIGHT',
  'WEIGHT_RANGE',
  'VOLUMETRIC',
]);
export type ShippingRateStrategy = z.infer<typeof shippingRateStrategySchema>;

export const carrierProviderSchema = z.enum(['andreani', 'correo_argentino']);
export type CarrierProvider = z.infer<typeof carrierProviderSchema>;

// Campos opcionales con tres estados: omitido (`undefined`, conserva el valor
// actual en un PUT parcial), `null` explícito (limpia el campo) y valor
// informado (se valida y actualiza).
const optionalMoney = z.union([z.null(), moneySchema]).optional();

function integerInputSchema(min: number, max: number, label = 'El valor') {
  const rangeMessage = `${label} debe estar entre ${min} y ${max}`;
  return z.union([
    z.number().int().min(min, rangeMessage).max(max, rangeMessage),
    z
      .string()
      .trim()
      .regex(/^-?\d+$/, `${label} debe ser un número entero`)
      .transform((value) => Number(value))
      .refine((value) => value >= min && value <= max, rangeMessage),
  ]);
}

const optionalInt = (min: number, max: number, label?: string) =>
  z.union([z.null(), integerInputSchema(min, max, label)]).optional();

const optionalCarrierCode = z
  .union([carrierProviderSchema, z.literal(''), z.null()])
  .optional()
  .transform((value) => (value === undefined ? undefined : value ? value : null));

interface ShippingRateRuleValidationValue {
  strategy: ShippingRateStrategy;
  carrierCode?: CarrierProvider | null;
  basePrice?: string | null;
  pricePerKg?: string | null;
  minWeightGrams?: number | null;
  maxWeightGrams?: number | null;
  estimatedDaysMin?: number | null;
  estimatedDaysMax?: number | null;
}

function validateShippingRateRule(
  value: ShippingRateRuleValidationValue,
  ctx: z.RefinementCtx,
  requireOwnCarrierFields: boolean,
) {
  // La base de datos exige que cualquier importe presente en basePrice o
  // pricePerKg sea positivo, incluso si la estrategia no lo usa o la regla
  // pertenece a un transportista pendiente. Se valida en el borde para no
  // terminar en un error de constraint.
  if (value.basePrice !== undefined && value.basePrice !== null && Number(value.basePrice) <= 0) {
    ctx.addIssue({
      code: 'custom',
      message: 'El importe base debe ser mayor a 0',
      path: ['basePrice'],
    });
  }
  if (
    value.pricePerKg !== undefined &&
    value.pricePerKg !== null &&
    Number(value.pricePerKg) <= 0
  ) {
    ctx.addIssue({
      code: 'custom',
      message: 'El precio por kg debe ser mayor a 0',
      path: ['pricePerKg'],
    });
  }
  if (requireOwnCarrierFields && (value.carrierCode === null || value.carrierCode === undefined)) {
    // Las tarifas de transportista se resolverán con integración real; no se
    // inventan importes. Los campos propios pueden quedar vacíos.
    if (
      (value.strategy === 'FLAT' ||
        value.strategy === 'VOLUMETRIC' ||
        value.strategy === 'WEIGHT_RANGE') &&
      (value.basePrice === null || value.basePrice === undefined)
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          value.strategy === 'FLAT'
            ? 'La tarifa fija necesita un importe base'
            : value.strategy === 'VOLUMETRIC'
              ? 'La tarifa volumétrica necesita un importe base'
              : 'El tramo de peso necesita un importe',
        path: ['basePrice'],
      });
    }
    if (
      (value.strategy === 'PER_WEIGHT' || value.strategy === 'VOLUMETRIC') &&
      (value.pricePerKg === null || value.pricePerKg === undefined)
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'La tarifa por peso necesita un precio por kg',
        path: ['pricePerKg'],
      });
    }
    if (value.strategy === 'WEIGHT_RANGE') {
      if (value.minWeightGrams === null || value.minWeightGrams === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'El tramo de peso necesita un peso mínimo',
          path: ['minWeightGrams'],
        });
      }
      if (value.maxWeightGrams === null || value.maxWeightGrams === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'El tramo de peso necesita un peso máximo',
          path: ['maxWeightGrams'],
        });
      }
    }
  }
  if (
    value.minWeightGrams !== undefined &&
    value.minWeightGrams !== null &&
    value.maxWeightGrams !== undefined &&
    value.maxWeightGrams !== null &&
    value.maxWeightGrams < value.minWeightGrams
  ) {
    ctx.addIssue({
      code: 'custom',
      message: 'El peso máximo no puede ser menor al mínimo',
      path: ['maxWeightGrams'],
    });
  }
  if (
    value.estimatedDaysMin !== undefined &&
    value.estimatedDaysMin !== null &&
    value.estimatedDaysMax !== undefined &&
    value.estimatedDaysMax !== null &&
    value.estimatedDaysMax < value.estimatedDaysMin
  ) {
    ctx.addIssue({
      code: 'custom',
      message: 'El máximo estimado no puede ser menor al mínimo',
      path: ['estimatedDaysMax'],
    });
  }
}

const shippingRateRuleBaseShape = {
  zoneId: idSchema,
  method: deliveryMethodSchema,
  name: nameSchema,
  strategy: shippingRateStrategySchema,
  carrierCode: optionalCarrierCode,
  basePrice: optionalMoney,
  pricePerKg: optionalMoney,
  minPrice: optionalMoney,
  minWeightGrams: optionalInt(0, 100000000, 'El peso mínimo'),
  maxWeightGrams: optionalInt(0, 100000000, 'El peso máximo'),
  surcharge: optionalMoney,
  estimatedDaysMin: optionalInt(0, 365, 'Los días mínimos'),
  estimatedDaysMax: optionalInt(0, 365, 'Los días máximos'),
};

// PUT parcial: los campos omitidos quedan en `undefined` para que el servicio
// conserve el valor guardado; `null` explícito limpia y un valor se valida.
export const shippingRateRuleUpdateSchema = z
  .object({
    ...shippingRateRuleBaseShape,
    priority: integerInputSchema(-1000, 1000, 'La prioridad').optional(),
    isActive: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    validateShippingRateRule(value, ctx, false);
  });

export type ShippingRateRuleUpdateInput = z.infer<typeof shippingRateRuleUpdateSchema>;

// Creación: mismas reglas de tres estados, con defaults de prioridad/estado y
// exigencia de importes propios cuando no hay transportista.
export const shippingRateRuleInputSchema = z
  .object({
    ...shippingRateRuleBaseShape,
    priority: integerInputSchema(-1000, 1000, 'La prioridad').default(0),
    isActive: z.boolean().default(true),
  })
  .superRefine((value, ctx) => {
    validateShippingRateRule(value, ctx, true);
  })
  .transform((value) => ({
    ...value,
    carrierCode: value.carrierCode ?? null,
    basePrice: value.basePrice ?? null,
    pricePerKg: value.pricePerKg ?? null,
    minPrice: value.minPrice ?? null,
    minWeightGrams: value.minWeightGrams ?? null,
    maxWeightGrams: value.maxWeightGrams ?? null,
    surcharge: value.surcharge ?? null,
    estimatedDaysMin: value.estimatedDaysMin ?? null,
    estimatedDaysMax: value.estimatedDaysMax ?? null,
  }));

export type ShippingRateRuleInput = z.infer<typeof shippingRateRuleInputSchema>;

export const carrierConfigInputSchema = z.object({
  enabled: z.boolean(),
  // Credenciales write-only: nunca se devuelven por API ni se registran.
  credentials: z.record(z.string().trim().min(1).max(100), z.string().max(2000)).optional(),
});
export type CarrierConfigInput = z.infer<typeof carrierConfigInputSchema>;

export const shipmentStatusSchema = z.enum([
  'PENDING_PREPARATION',
  'PREPARING',
  'READY_TO_DISPATCH',
  'DISPATCHED',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'INCIDENT',
  'CANCELLED',
  'RETURNED',
]);
export type ShipmentStatus = z.infer<typeof shipmentStatusSchema>;

const optionalDateTime = z
  .union([z.string().datetime({ offset: true }), z.null()])
  .optional()
  .transform((value) =>
    value === undefined ? undefined : value === null ? null : new Date(value),
  );

// Solo se aceptan enlaces http/https para evitar esquemas peligrosos al
// renderizar el seguimiento en el storefront.
const optionalTrackingUrl = z
  .union([
    z.literal('').transform(() => null),
    z.null(),
    z
      .string()
      .trim()
      .max(500)
      .regex(/^https?:\/\/[^\s]+$/i, 'La URL de seguimiento debe ser http o https'),
  ])
  .optional();

export const shipmentUpdateSchema = z
  .object({
    trackingCode: nullableText(120).optional(),
    carrierProvider: nullableText(60).optional(),
    trackingUrl: optionalTrackingUrl,
    estimatedDeliveryDate: optionalDateTime,
    description: nullableText(300).optional(),
  })
  .refine(
    (value) =>
      value.trackingCode !== undefined ||
      value.carrierProvider !== undefined ||
      value.trackingUrl !== undefined ||
      value.estimatedDeliveryDate !== undefined ||
      value.description !== undefined,
    { message: 'Nada para actualizar' },
  );
export type ShipmentUpdateInput = z.infer<typeof shipmentUpdateSchema>;

export const shipmentEventInputSchema = z.object({
  status: shipmentStatusSchema,
  description: nullableText(300).optional(),
  externalEventId: nullableText(200).optional(),
  occurredAt: z
    .string()
    .datetime({ offset: true })
    .optional()
    .transform((value) => (value ? new Date(value) : new Date())),
  source: z.enum(['MANUAL', 'PROVIDER', 'WEBHOOK']).default('MANUAL'),
});
export type ShipmentEventInput = z.infer<typeof shipmentEventInputSchema>;

const paymentSettingsText = (max: number) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .transform((value) => (value && value.length > 0 ? value : null));

export const storePaymentSettingsInputSchema = z
  .object({
    cashEnabled: z.boolean(),
    transferEnabled: z.boolean(),
    transferAlias: paymentSettingsText(120),
    transferHolder: paymentSettingsText(120),
    transferInstructions: paymentSettingsText(500),
  })
  .superRefine((value, ctx) => {
    if (!value.cashEnabled && !value.transferEnabled) {
      ctx.addIssue({
        code: 'custom',
        message: 'Habilit\u00e1 al menos un m\u00e9todo de pago',
        path: ['transferEnabled'],
      });
    }
  });

export type StorePaymentSettingsInput = z.infer<typeof storePaymentSettingsInputSchema>;

// Prueba de cobertura del panel: exige la dirección mínima de la cotización
// (provincia, ciudad y código postal) y acepta calle/altura opcionales para
// probar también la cobertura automática por distancia. Si la dirección queda
// incompleta, la respuesta es manual y nunca se inventa una cobertura.
export const shippingCoveragePreviewSchema = shippingQuoteAddressBaseSchema
  .extend({
    street: z.string().trim().max(120).optional(),
    number: z.string().trim().max(20).optional(),
  })
  .superRefine(validateGeorefAddressShape);

export type ShippingCoveragePreviewInput = z.infer<typeof shippingCoveragePreviewSchema>;

// Cotizaciones manuales Zona 4 (B7.4): el importe es un decimal ARS positivo
// con precisión de centavos; el cliente nunca puede enviar precio ni estado.
const manualQuoteAmountSchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(?:\.\d{1,2})?$/, 'El importe debe ser un monto ARS con hasta 2 decimales')
  .refine((value) => /[1-9]/.test(value), 'El importe debe ser mayor a cero');

export const manualQuoteStatusSchema = z.enum([
  'REQUESTED',
  'QUOTED',
  'ACCEPTED',
  'CONSUMED',
  'EXPIRED',
  'INVALIDATED',
]);
export type ManualQuoteStatus = z.infer<typeof manualQuoteStatusSchema>;

const manualQuoteExpiresAtSchema = z
  .string()
  .trim()
  .datetime({ offset: true })
  .transform((value) => new Date(value));

export const manualQuoteTokenSchema = z.object({
  token: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{64}$/, 'El enlace de cotización no es válido'),
});
export type ManualQuoteTokenInput = z.infer<typeof manualQuoteTokenSchema>;

export const adminManualQuoteUpsertSchema = z.object({
  amount: manualQuoteAmountSchema,
  expiresAt: manualQuoteExpiresAtSchema,
});
export type AdminManualQuoteUpsertInput = z.infer<typeof adminManualQuoteUpsertSchema>;

export const adminManualQuoteListQuerySchema = z.object({
  status: manualQuoteStatusSchema.optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type AdminManualQuoteListQuery = z.infer<typeof adminManualQuoteListQuerySchema>;

export const adminManualQuoteInvalidateSchema = z.object({
  reason: z.string().trim().min(3).max(300).optional(),
});
export type AdminManualQuoteInvalidateInput = z.infer<typeof adminManualQuoteInvalidateSchema>;

export const adminManualQuoteLinkSchema = z.object({});
export type AdminManualQuoteLinkInput = z.infer<typeof adminManualQuoteLinkSchema>;

export const shippingZoneInputSchema = z
  .object({
    name: nameSchema,
    provinceCode: argentinaProvinceCodeSchema,
    city: nullableText(120),
    postalCodePrefix: postalCodePrefixSchema,
    isActive: z.boolean(),
    methods: z.array(shippingZoneMethodInputSchema).max(2),
  })
  .superRefine((value, ctx) => {
    if (value.city !== null && normalizeCityKey(value.city) === '') {
      ctx.addIssue({
        code: 'custom',
        message: 'La ciudad no es válida',
        path: ['city'],
      });
    }
    const methods = new Set<string>();
    for (const [index, method] of value.methods.entries()) {
      if (methods.has(method.method)) {
        ctx.addIssue({
          code: 'custom',
          message: 'El método está repetido en la zona',
          path: ['methods', index, 'method'],
        });
      }
      methods.add(method.method);
    }
    if (value.isActive && !value.methods.some((method) => method.isActive)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Una zona activa necesita al menos un método con tarifa',
        path: ['isActive'],
      });
    }
  });

export type ShippingZoneInput = z.infer<typeof shippingZoneInputSchema>;

// Celdas CSV: se normalizan (trim, '' → undefined) antes de validar.
// Se rechazan fórmulas y saltos de línea (riesgo al re-exportar CSV).
function normalizeCell(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function noFormula(field: string) {
  return (value: string | null | undefined) =>
    value == null || (!/^[=+\-@\t]/.test(value) && !/[\r\n\0]/.test(value));
}

const FORMULA_MESSAGE = 'Contenido no permitido en la celda';

const csvStatusSchema = z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']);

export const csvRowSchema = z.preprocess(
  (row: unknown) => {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) {
      return row;
    }
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      out[key] = normalizeCell(value);
    }
    return out;
  },
  z.object({
    product_name: nameSchema.refine(noFormula('product_name'), { message: FORMULA_MESSAGE }),
    product_slug: slugSchema,
    description: z
      .string()
      .trim()
      .max(5000)
      .nullish()
      .refine(noFormula('description'), { message: FORMULA_MESSAGE }),
    brand: z
      .string()
      .trim()
      .max(120)
      .nullish()
      .refine(noFormula('brand'), { message: FORMULA_MESSAGE }),
    status: csvStatusSchema.nullish(),
    categories: z
      .string()
      .trim()
      .max(500)
      .nullish()
      .refine(noFormula('categories'), { message: FORMULA_MESSAGE }),
    variant_name: nameSchema.refine(noFormula('variant_name'), { message: FORMULA_MESSAGE }),
    variant_sku: z
      .string()
      .trim()
      .min(1, 'El SKU es obligatorio')
      .max(64)
      .refine(noFormula('variant_sku'), { message: FORMULA_MESSAGE }),
    price: moneySchema,
    compare_at_price: moneySchema.nullish(),
    stock: z.coerce.number().int().min(0).max(1000000).nullish(),
    low_stock_threshold: z.coerce.number().int().min(0).max(1000000).nullish(),
    variant_attributes: z
      .string()
      .trim()
      .max(2000)
      .nullish()
      .refine(noFormula('variant_attributes'), { message: FORMULA_MESSAGE }),
  }),
);

export type CsvRowInput = z.infer<typeof csvRowSchema>;

const quantitySchema = z.coerce
  .number()
  .int('La cantidad debe ser entera')
  .min(1, 'La cantidad debe ser mayor a cero')
  .max(1000000);

const reasonSchema = z.string().trim().min(1, 'El motivo es obligatorio').max(500);

const idempotencyKeySchema = z.string().trim().min(8).max(128).nullish();

const referenceSchema = z.string().trim().max(120).nullish();

export const stockInboundSchema = z.object({
  variantId: idSchema,
  quantity: quantitySchema,
  reason: z.string().trim().max(500).nullish(),
  reference: referenceSchema,
  idempotencyKey: idempotencyKeySchema,
});

export type StockInboundInput = z.infer<typeof stockInboundSchema>;

export const stockOutboundSchema = z.object({
  variantId: idSchema,
  quantity: quantitySchema,
  reason: reasonSchema,
  reference: referenceSchema,
  idempotencyKey: idempotencyKeySchema,
});

export type StockOutboundInput = z.infer<typeof stockOutboundSchema>;

export const stockAdjustSchema = z.object({
  variantId: idSchema,
  targetStock: z.coerce.number().int().min(0).max(1000000),
  reason: reasonSchema,
  reference: referenceSchema,
  idempotencyKey: idempotencyKeySchema,
});

export type StockAdjustInput = z.infer<typeof stockAdjustSchema>;

const movementQuerySchema = paginationSchema.extend({
  variantId: idSchema.optional(),
  productId: idSchema.optional(),
  type: z.enum(['INBOUND', 'OUTBOUND', 'ADJUSTMENT']).optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

export type MovementQuery = z.infer<typeof movementQuerySchema>;
export { movementQuerySchema };
