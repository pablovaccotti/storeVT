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
