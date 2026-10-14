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
