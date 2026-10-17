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

export const storeCreateSchema = z.object({
  name: nameSchema,
  slug: slugSchema,
});

export type StoreCreateInput = z.infer<typeof storeCreateSchema>;

export const storeUpdateSchema = z
  .object({
    name: nameSchema.optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  })
  .refine((value) => value.name !== undefined || value.status !== undefined, {
    message: 'Nada para actualizar',
  });

export type StoreUpdateInput = z.infer<typeof storeUpdateSchema>;

export const membershipCreateSchema = z.object({
  email: emailSchema,
  role: z.enum(['OWNER', 'ADMIN', 'STAFF']),
});

export type MembershipCreateInput = z.infer<typeof membershipCreateSchema>;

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

export const productCreateSchema = z.object({
  name: nameSchema,
  slug: slugSchema,
  description: z.string().trim().max(5000).nullish(),
  brand: z.string().trim().max(120).nullish(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).default('DRAFT'),
  categoryIds: z.array(idSchema).max(20).default([]),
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
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.description !== undefined ||
      value.brand !== undefined ||
      value.status !== undefined ||
      value.categoryIds !== undefined,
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
});

export type CheckoutContactInput = z.infer<typeof checkoutContactSchema>;

export const checkoutAddressSchema = z.object({
  street: z.string().trim().min(1, 'La calle es obligatoria').max(120),
  number: z.string().trim().min(1, 'La altura es obligatoria').max(20),
  floor: z.string().trim().max(20).nullish(),
  city: z.string().trim().min(1, 'La ciudad es obligatoria').max(120),
  province: z.string().trim().min(1, 'La provincia es obligatoria').max(120),
  postalCode: z.string().trim().min(3, 'El código postal no es válido').max(10),
  notes: z.string().trim().max(300).nullish(),
});

export type CheckoutAddressInput = z.infer<typeof checkoutAddressSchema>;

export const shippingMethodSchema = z.enum(['pickup', 'local_delivery', 'standard_shipping']);

export type ShippingMethod = z.infer<typeof shippingMethodSchema>;

// Selección sin procesamiento (el cobro real llega en Fase 6).
export const paymentMethodSchema = z.enum(['mercadopago', 'cash', 'transfer']);

export type PaymentMethod = z.infer<typeof paymentMethodSchema>;

export const checkoutStepSchema = z.enum(['CONTACT', 'ADDRESS', 'SHIPPING', 'PAYMENT', 'REVIEW']);

export type CheckoutStep = z.infer<typeof checkoutStepSchema>;

const checkoutStepDataSchemas = {
  CONTACT: checkoutContactSchema,
  ADDRESS: checkoutAddressSchema,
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
