import type { Request } from 'express';
import { z } from 'zod';
import { AppError } from './errors.js';

export interface RequestContext {
  ip: string | null;
  userAgent: string | null;
}

export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const message = result.error.issues[0]?.message ?? 'Datos inválidos';
    throw new AppError(400, 'VALIDATION_ERROR', message);
  }
  return result.data;
}

export function parseQuery<T>(schema: z.ZodType<T>, query: unknown): T {
  const result = schema.safeParse(query ?? {});
  if (!result.success) {
    const message = result.error.issues[0]?.message ?? 'Parámetros inválidos';
    throw new AppError(400, 'VALIDATION_ERROR', message);
  }
  return result.data;
}

export function requestContext(req: Request): RequestContext {
  const forwarded = req.headers['x-forwarded-for'];
  const firstForwarded =
    typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined;
  return {
    ip: firstForwarded ?? req.ip ?? null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
  };
}
