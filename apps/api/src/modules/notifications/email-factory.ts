import { getEnv } from '../../config/env.js';
import type { EmailProviderName } from './email-provider-name.js';
import type { EmailProvider } from './email-port.js';
import { MockEmailProvider } from './mock-provider.js';
import { UnconfiguredEmailProvider } from './unconfigured-provider.js';

export interface EmailProviderConfig {
  provider: EmailProviderName;
  nodeEnv: 'development' | 'test' | 'production';
}

// El adaptador mock solo se habilita con una elección explícita y fuera de
// producción. Cualquier otra combinación falla cerrado: no hay proveedor real
// todavía y no se debe inventar un envío.
export function createEmailProvider(config: EmailProviderConfig): EmailProvider {
  const mockAllowed = config.nodeEnv === 'development' || config.nodeEnv === 'test';
  if (config.provider === 'mock' && mockAllowed) {
    return new MockEmailProvider(true);
  }
  return new UnconfiguredEmailProvider();
}

let current: EmailProvider | null = null;

export function getEmailProvider(): EmailProvider {
  if (!current) {
    const env = getEnv();
    current = createEmailProvider({ provider: env.EMAIL_PROVIDER, nodeEnv: env.NODE_ENV });
  }
  return current;
}

// Hook de pruebas: igual que el puerto de notificaciones, no puede sustituir el
// proveedor en producción.
export function setEmailProviderForTests(provider: EmailProvider | null): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('El proveedor de email no se puede sustituir en producción');
  }
  current = provider;
}
