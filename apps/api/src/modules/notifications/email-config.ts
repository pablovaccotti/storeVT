import { z } from 'zod';
import {
  DEFAULT_EMAIL_PROVIDER,
  emailProviderSchema,
  type EmailProviderName,
} from './email-provider-name.js';
import { isEmailAddress } from './email-port.js';

// Configuración de email validada al arranque (B5.4c-R0/R1). Hoy solo existen
// los adaptadores `none` (seguro por defecto) y `mock` (development/test). Un
// proveedor real se habilita en `email-provider-name.ts` y declara sus
// capacidades en su adaptador; la validación de remitente y respuesta ya queda
// preparada.
//
// Los mensajes de error solo nombran variables y reglas: nunca repiten el valor
// inválido ni mezclan direcciones en logs de arranque.
export interface EmailConfig {
  provider: EmailProviderName;
  nodeEnv: 'development' | 'test' | 'production';
  /** Remitente verificado, o null si todavía no hay proveedor real. */
  from: string | null;
  replyTo: string | null;
}

export class EmailConfigError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Configuración de email inválida: ${issues.join('; ')}`);
    this.name = 'EmailConfigError';
    this.issues = issues;
  }
}

const emailConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  EMAIL_PROVIDER: emailProviderSchema.default(DEFAULT_EMAIL_PROVIDER),
  EMAIL_FROM: z.string().trim().default(''),
  EMAIL_REPLY_TO: z.string().trim().default(''),
});

export function readEmailConfig(env: NodeJS.ProcessEnv = process.env): EmailConfig {
  const parsed = emailConfigSchema.safeParse({
    NODE_ENV: env.NODE_ENV,
    EMAIL_PROVIDER: env.EMAIL_PROVIDER,
    EMAIL_FROM: env.EMAIL_FROM,
    EMAIL_REPLY_TO: env.EMAIL_REPLY_TO,
  });
  if (!parsed.success) {
    throw new EmailConfigError(
      parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    );
  }

  const { NODE_ENV, EMAIL_PROVIDER, EMAIL_FROM, EMAIL_REPLY_TO } = parsed.data;
  const issues: string[] = [];

  if (EMAIL_FROM && !isEmailAddress(EMAIL_FROM)) {
    issues.push('EMAIL_FROM debe ser una dirección de email válida');
  }
  if (EMAIL_REPLY_TO && !isEmailAddress(EMAIL_REPLY_TO)) {
    issues.push('EMAIL_REPLY_TO debe ser una dirección de email válida');
  }
  // Un proveedor distinto de `none` no puede construir un mensaje sin remitente.
  // El mock también lo exige para no ocultar una configuración incompleta.
  if (EMAIL_PROVIDER !== 'none' && !EMAIL_FROM) {
    issues.push('EMAIL_FROM es obligatorio cuando EMAIL_PROVIDER es distinto de none');
  }
  if (issues.length > 0) {
    throw new EmailConfigError(issues);
  }

  return {
    provider: EMAIL_PROVIDER,
    nodeEnv: NODE_ENV,
    from: EMAIL_FROM || null,
    replyTo: EMAIL_REPLY_TO || null,
  };
}
