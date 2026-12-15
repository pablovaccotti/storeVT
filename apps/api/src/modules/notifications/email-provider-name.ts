import { z } from 'zod';

// Fuente única de nombres de proveedor (B5.4c-R1). `env.ts`, la configuración
// validada y la factory importan este módulo; agregar un proveedor real exige
// tocar esta lista y su adaptador, no enums independientes repartidos.
export const EMAIL_PROVIDER_NAMES = ['none', 'mock'] as const;

export type EmailProviderName = (typeof EMAIL_PROVIDER_NAMES)[number];

// Ausencia de proveedor es el valor seguro por defecto: no envía ni simula.
export const DEFAULT_EMAIL_PROVIDER: EmailProviderName = 'none';

export const emailProviderSchema = z.enum(EMAIL_PROVIDER_NAMES);
