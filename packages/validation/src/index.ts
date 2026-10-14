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
