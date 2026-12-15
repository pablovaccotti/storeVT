import { afterEach, describe, expect, it, vi } from 'vitest';

const logger = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
}));

vi.mock('../src/lib/logger.js', () => ({
  getLogger: () => logger,
}));

import {
  EmailProviderError,
  EmailProviderRejection,
  acceptanceStatusFromSendResult,
  canReconcileWithProvider,
  canVerifyWebhooks,
  classifyEmailFailure,
  emailError,
  emailFailureResult,
  isEmailAddress,
  sanitizeEmailError,
  type EmailAcceptanceStatus,
  type EmailProvider,
  type EmailSendResult,
} from '../src/modules/notifications/email-port.js';
import { EmailConfigError, readEmailConfig } from '../src/modules/notifications/email-config.js';
import {
  DEFAULT_EMAIL_PROVIDER,
  EMAIL_PROVIDER_NAMES,
  emailProviderSchema,
} from '../src/modules/notifications/email-provider-name.js';
import { createEmailProvider } from '../src/modules/notifications/email-factory.js';
import { MockEmailProvider } from '../src/modules/notifications/mock-provider.js';
import { UnconfiguredEmailProvider } from '../src/modules/notifications/unconfigured-provider.js';
import type { EmailWebhookPort } from '../src/modules/notifications/webhook-port.js';
import {
  buildRecoveryEmailMessage,
  escapeHtml,
  recoveryEmailIdempotencyKey,
} from '../src/modules/notifications/recovery-email.js';
import type { RecoveryEmailInput } from '../src/modules/notifications/port.js';

const INPUT: RecoveryEmailInput = {
  to: 'comprador@example.com',
  storeName: 'Tienda <Principal>',
  recoveryUrl: 'https://tienda.example/recuperar#token-secreto-64',
  cartId: 'cart-1',
  tenantId: 'tenant-1',
  expiresAt: new Date('2026-12-02T12:00:00.000Z'),
};

const IDEMPOTENCY_KEY = recoveryEmailIdempotencyKey('notification-1');

const MESSAGE = {
  to: 'comprador@example.com',
  subject: 'Tu carrito te espera',
  text: 'Texto con https://tienda.example/recuperar#token-secreto-64',
  html: '<a href="https://tienda.example/recuperar#token-secreto-64">Recuperar</a>',
  idempotencyKey: IDEMPOTENCY_KEY,
};

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('createEmailProvider', () => {
  it('sin proveedor configurado devuelve NOT_CONFIGURED y nunca afirma un envío', async () => {
    const provider = createEmailProvider({ provider: 'none', nodeEnv: 'development' });

    expect(provider).toBeInstanceOf(UnconfiguredEmailProvider);
    expect(provider.capabilities).toEqual({
      idempotency: false,
      reconciliation: false,
      webhooks: false,
    });
    await expect(provider.send(MESSAGE)).resolves.toEqual({
      status: 'NOT_CONFIGURED',
      provider: 'none',
    });
  });

  it.each(['development', 'test'] as const)(
    'mock explícito en %s simula sin devolver SENT_CONFIRMED',
    async (nodeEnv) => {
      const provider = createEmailProvider({ provider: 'mock', nodeEnv });

      expect(provider).toBeInstanceOf(MockEmailProvider);
      expect(provider.capabilities).toEqual({
        idempotency: false,
        reconciliation: false,
        webhooks: false,
      });
      await expect(provider.send(MESSAGE)).resolves.toEqual({
        status: 'SIMULATED',
        provider: 'mock',
        externalId: null,
      });
    },
  );

  it('nunca habilita el mock en producción y expone la ausencia de proveedor', async () => {
    const provider = createEmailProvider({ provider: 'mock', nodeEnv: 'production' });

    expect(provider).toBeInstanceOf(UnconfiguredEmailProvider);
    expect(provider.capabilities).toEqual({
      idempotency: false,
      reconciliation: false,
      webhooks: false,
    });
    await expect(provider.send(MESSAGE)).resolves.toEqual({
      status: 'NOT_CONFIGURED',
      provider: 'none',
    });
  });

  it('el mock rechaza un destinatario inválido sin simular éxito', async () => {
    const provider = new MockEmailProvider(true);

    await expect(provider.send({ ...MESSAGE, to: 'incompleto' })).resolves.toEqual({
      status: 'REJECTED_CONFIRMED',
      provider: 'mock',
      error: emailError('INVALID_RECIPIENT'),
    });
  });

  it('el mock solo registra dominio, nunca el email completo ni el token', async () => {
    const provider = new MockEmailProvider(true);

    await provider.send(MESSAGE);

    expect(logger.info).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(logger.info.mock.calls);
    expect(logged).toContain('example.com');
    expect(logged).not.toContain(MESSAGE.to);
    expect(logged).not.toContain('token-secreto-64');
    expect(logged).not.toContain(MESSAGE.text);
    expect(logged).not.toContain(MESSAGE.html);
  });
});

describe('fuente única de proveedores', () => {
  it('publica una sola lista, none como default y rechaza valores ajenos', () => {
    expect(EMAIL_PROVIDER_NAMES).toEqual(['none', 'mock']);
    expect(DEFAULT_EMAIL_PROVIDER).toBe('none');
    for (const provider of EMAIL_PROVIDER_NAMES) {
      expect(emailProviderSchema.safeParse(provider).success).toBe(true);
    }
    expect(emailProviderSchema.safeParse('resend').success).toBe(false);
  });

  it('readEmailConfig y la factory aceptan los mismos nombres', () => {
    for (const provider of EMAIL_PROVIDER_NAMES) {
      const config = readEmailConfig({
        NODE_ENV: 'test',
        EMAIL_PROVIDER: provider,
        EMAIL_FROM: 'no-reply@tienda.example',
      });
      expect(config.provider).toBe(provider);
      const adapter = createEmailProvider({ provider, nodeEnv: 'test' });
      expect(typeof adapter.send).toBe('function');
    }
  });
});

describe('readEmailConfig', () => {
  it('sin variables usa none y sin remitente, sin exigir proveedor real', () => {
    expect(readEmailConfig({})).toEqual({
      provider: 'none',
      nodeEnv: 'development',
      from: null,
      replyTo: null,
    });
  });

  it('acepta remitente y respuesta válidos y los normaliza', () => {
    expect(
      readEmailConfig({
        NODE_ENV: 'test',
        EMAIL_PROVIDER: 'none',
        EMAIL_FROM: '  no-reply@tienda.example ',
        EMAIL_REPLY_TO: 'ayuda@tienda.example',
      }),
    ).toEqual({
      provider: 'none',
      nodeEnv: 'test',
      from: 'no-reply@tienda.example',
      replyTo: 'ayuda@tienda.example',
    });
  });

  it('rechaza un remitente inválido sin repetir el valor en el error', () => {
    let error: unknown;
    try {
      readEmailConfig({ EMAIL_FROM: 'no-es-email' });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(EmailConfigError);
    const issues = (error as EmailConfigError).issues.join(' ');
    expect(issues).toContain('EMAIL_FROM');
    expect(issues).not.toContain('no-es-email');
    expect(String(error)).not.toContain('no-es-email');
  });

  it('rechaza una respuesta inválida', () => {
    expect(() => readEmailConfig({ EMAIL_REPLY_TO: 'ayuda@' })).toThrow(EmailConfigError);
  });

  it('exige EMAIL_FROM cuando hay un proveedor distinto de none', () => {
    expect(() => readEmailConfig({ NODE_ENV: 'test', EMAIL_PROVIDER: 'mock' })).toThrow(
      /EMAIL_FROM es obligatorio/,
    );
    expect(
      readEmailConfig({
        NODE_ENV: 'test',
        EMAIL_PROVIDER: 'mock',
        EMAIL_FROM: 'no-reply@tienda.example',
      }),
    ).toMatchObject({ provider: 'mock', from: 'no-reply@tienda.example' });
  });

  it('rechaza un proveedor desconocido en vez de adivinar un adaptador', () => {
    expect(() => readEmailConfig({ EMAIL_PROVIDER: 'resend' })).toThrow(EmailConfigError);
  });
});

describe('acceptanceStatusFromSendResult', () => {
  it.each([
    [{ status: 'SENT_CONFIRMED', provider: 'test', externalId: 'ext-1' }, 'ACCEPTED'],
    [
      {
        status: 'REJECTED_CONFIRMED',
        provider: 'test',
        error: emailError('INVALID_RECIPIENT'),
      },
      'REJECTED',
    ],
    [{ status: 'SIMULATED', provider: 'mock', externalId: null }, 'SIMULATED'],
    [{ status: 'NOT_CONFIGURED', provider: 'none' }, 'NOT_ATTEMPTED'],
    [{ status: 'OUTCOME_UNKNOWN', provider: 'test', error: emailError('TIMEOUT') }, 'UNKNOWN'],
  ] satisfies Array<[EmailSendResult, EmailAcceptanceStatus]>)(
    'clasifica %s como %s sin confundir aceptación con entrega',
    (result, expected) => {
      expect(acceptanceStatusFromSendResult(result)).toBe(expected);
    },
  );
});

describe('capacidades del proveedor', () => {
  const webhookPort: EmailWebhookPort = {
    provider: 'future',
    verify: async () => ({ status: 'UNSUPPORTED' }),
  };

  const providerWith = (
    capabilities: EmailProvider['capabilities'],
    reconcile?: EmailProvider['reconcile'],
    webhookVerifier?: EmailProvider['webhookVerifier'],
  ): EmailProvider => ({
    name: 'future',
    capabilities,
    send: async () => ({ status: 'NOT_CONFIGURED', provider: 'future' }),
    ...(reconcile ? { reconcile } : {}),
    ...(webhookVerifier ? { webhookVerifier } : {}),
  });

  it('none y mock no declaran capacidades reales', () => {
    for (const provider of [new UnconfiguredEmailProvider(), new MockEmailProvider(true)]) {
      expect(provider.capabilities).toEqual({
        idempotency: false,
        reconciliation: false,
        webhooks: false,
      });
      expect(canReconcileWithProvider(provider)).toBe(false);
      expect(canVerifyWebhooks(provider)).toBe(false);
    }
  });

  it('solo reconcilia con capacidad declarada y método implementado', () => {
    const reconcile = async () => ({ status: 'OUTCOME_UNKNOWN' as const });

    expect(
      canReconcileWithProvider(
        providerWith({ idempotency: true, reconciliation: false, webhooks: true }, reconcile),
      ),
    ).toBe(false);
    expect(
      canReconcileWithProvider(
        providerWith({ idempotency: true, reconciliation: true, webhooks: true }),
      ),
    ).toBe(false);
    expect(
      canReconcileWithProvider(
        providerWith({ idempotency: true, reconciliation: true, webhooks: true }, reconcile),
      ),
    ).toBe(true);
  });

  it('solo verifica webhooks con capacidad declarada y verificador implementado', () => {
    const otherPort: EmailWebhookPort = {
      provider: 'otro',
      verify: async () => ({ status: 'UNSUPPORTED' }),
    };

    expect(
      canVerifyWebhooks(
        providerWith({ idempotency: false, reconciliation: false, webhooks: true }),
      ),
    ).toBe(false);
    expect(
      canVerifyWebhooks(
        providerWith(
          { idempotency: false, reconciliation: false, webhooks: false },
          undefined,
          webhookPort,
        ),
      ),
    ).toBe(false);
    expect(
      canVerifyWebhooks(
        providerWith(
          { idempotency: false, reconciliation: false, webhooks: true },
          undefined,
          otherPort,
        ),
      ),
    ).toBe(false);
    expect(
      canVerifyWebhooks(
        providerWith(
          { idempotency: false, reconciliation: false, webhooks: true },
          undefined,
          webhookPort,
        ),
      ),
    ).toBe(true);
  });
});

describe('clasificación de fallos externos', () => {
  it('una excepción genérica nunca se interpreta como rechazo definitivo', () => {
    expect(classifyEmailFailure(new Error('boom'))).toBe('OUTCOME_UNKNOWN');
    expect(classifyEmailFailure(Object.assign(new Error('401'), { status: 401 }))).toBe(
      'OUTCOME_UNKNOWN',
    );
    expect(classifyEmailFailure(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }))).toBe(
      'OUTCOME_UNKNOWN',
    );
    expect(classifyEmailFailure(new EmailProviderError('AUTH'))).toBe('OUTCOME_UNKNOWN');
  });

  it('solo EmailProviderRejection es un rechazo confirmado', () => {
    expect(classifyEmailFailure(new EmailProviderRejection('INVALID_RECIPIENT'))).toBe(
      'REJECTED_CONFIRMED',
    );
  });

  it('emailFailureResult conserva el código sanitizado y la clasificación', () => {
    expect(emailFailureResult(new EmailProviderRejection('AUTH'), 'test')).toEqual({
      status: 'REJECTED_CONFIRMED',
      provider: 'test',
      error: emailError('AUTH'),
    });
    expect(
      emailFailureResult(Object.assign(new Error('reset'), { code: 'ECONNRESET' }), 'test'),
    ).toEqual({
      status: 'OUTCOME_UNKNOWN',
      provider: 'test',
      error: emailError('NETWORK'),
    });
  });
});

describe('sanitizeEmailError', () => {
  it('traduce códigos HTTP sin exponer el mensaje original', () => {
    const raw = Object.assign(new Error('token-secreto-64 comprador@example.com'), {
      status: 429,
    });

    const error = sanitizeEmailError(raw);

    expect(error).toEqual({ code: 'RATE_LIMITED', message: expect.any(String), retryable: true });
    const serialized = JSON.stringify(error);
    expect(serialized).not.toContain('token-secreto-64');
    expect(serialized).not.toContain('comprador@example.com');
  });

  it.each([
    [new EmailProviderError('AUTH'), 'AUTH', false],
    [new EmailProviderError('RATE_LIMITED'), 'RATE_LIMITED', true],
    [new EmailProviderError('TIMEOUT'), 'TIMEOUT', true],
    [Object.assign(new Error('x'), { status: 401 }), 'AUTH', false],
    [Object.assign(new Error('x'), { status: 403 }), 'AUTH', false],
    [Object.assign(new Error('x'), { status: 400 }), 'INVALID_REQUEST', false],
    [Object.assign(new Error('x'), { status: 422 }), 'INVALID_REQUEST', false],
    [Object.assign(new Error('x'), { status: 503 }), 'PROVIDER_ERROR', true],
    [Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), 'TIMEOUT', true],
    [Object.assign(new Error('x'), { code: 'ECONNRESET' }), 'NETWORK', true],
    [Object.assign(new Error('x'), { code: 'ENOTFOUND' }), 'NETWORK', true],
    [new Error('inesperado'), 'UNKNOWN', false],
    ['texto', 'UNKNOWN', false],
    [null, 'UNKNOWN', false],
  ])('normaliza %s a un código seguro', (raw, code, retryable) => {
    expect(sanitizeEmailError(raw)).toMatchObject({ code, retryable });
  });
});

describe('isEmailAddress', () => {
  it('acepta direcciones razonables y rechaza formatos incompletos', () => {
    expect(isEmailAddress('comprador@example.com')).toBe(true);
    expect(isEmailAddress('  comprador@example.com  ')).toBe(true);
    expect(isEmailAddress('incompleto')).toBe(false);
    expect(isEmailAddress('@example.com')).toBe(false);
    expect(isEmailAddress('a@b')).toBe(false);
    expect(isEmailAddress('')).toBe(false);
  });
});

describe('buildRecoveryEmailMessage', () => {
  it('incluye el enlace en texto y HTML y escapa el nombre de la tienda', () => {
    const message = buildRecoveryEmailMessage(INPUT, {
      from: 'no-reply@tienda.example',
      replyTo: 'ayuda@tienda.example',
      idempotencyKey: IDEMPOTENCY_KEY,
    });

    expect(message.to).toBe(INPUT.to);
    expect(message.from).toBe('no-reply@tienda.example');
    expect(message.replyTo).toBe('ayuda@tienda.example');
    expect(message.subject).toContain('Tienda <Principal>');
    expect(message.text).toContain(INPUT.recoveryUrl);
    expect(message.html).toContain(INPUT.recoveryUrl);
    expect(message.html).toContain('Tienda &lt;Principal&gt;');
    expect(message.html).not.toContain('Tienda <Principal>');
  });

  it('usa una clave de idempotencia estable y no incluye el token', () => {
    const first = buildRecoveryEmailMessage(INPUT, { idempotencyKey: IDEMPOTENCY_KEY });
    const second = buildRecoveryEmailMessage(
      { ...INPUT, expiresAt: new Date('2027-01-01T00:00:00.000Z') },
      { idempotencyKey: IDEMPOTENCY_KEY },
    );

    expect(first.idempotencyKey).toBe(IDEMPOTENCY_KEY);
    expect(first.idempotencyKey).toBe(second.idempotencyKey);
    expect(first.subject).not.toContain('token-secreto-64');
    expect(first.idempotencyKey).not.toContain('token-secreto-64');
    expect(first.idempotencyKey).toBe('recovery-email:notification-1');
  });

  it('neutraliza CR/LF y controles del nombre de tienda en el asunto', () => {
    const message = buildRecoveryEmailMessage(
      {
        ...INPUT,
        storeName: 'Tienda\r\nBcc: atacante@example.com\u0000',
      },
      { idempotencyKey: IDEMPOTENCY_KEY },
    );

    expect(message.subject).not.toMatch(/[\r\n\u0000]/);
    expect(message.subject).toContain('Tienda Bcc: atacante@example.com');
  });

  it('usa un nombre de tienda de reserva si el nombre está vacío', () => {
    const message = buildRecoveryEmailMessage(
      { ...INPUT, storeName: '   ' },
      { idempotencyKey: IDEMPOTENCY_KEY },
    );

    expect(message.subject).toContain('la tienda');
    expect(message.text).toContain('la tienda');
  });
});

describe('escapeHtml', () => {
  it('escapa los cinco caracteres peligrosos', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });
});

describe('getEnv y validación de email al arranque', () => {
  async function loadGetEnv() {
    vi.resetModules();
    const module = await import('../src/config/env.js');
    return module.getEnv;
  }

  it('acepta un remitente y una respuesta válidos', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('EMAIL_PROVIDER', 'none');
    vi.stubEnv('EMAIL_FROM', '  no-reply@tienda.example ');
    vi.stubEnv('EMAIL_REPLY_TO', 'ayuda@tienda.example');

    const getEnv = await loadGetEnv();
    const env = getEnv();

    expect(env.EMAIL_PROVIDER).toBe('none');
    expect(env.EMAIL_FROM).toBe('no-reply@tienda.example');
    expect(env.EMAIL_REPLY_TO).toBe('ayuda@tienda.example');
  });

  it('rechaza EMAIL_FROM inválido al arrancar sin repetir el valor', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('EMAIL_PROVIDER', 'none');
    vi.stubEnv('EMAIL_FROM', 'no-es-email');

    const getEnv = await loadGetEnv();
    let error: unknown;
    try {
      getEnv();
    } catch (caught) {
      error = caught;
    }

    expect(String(error)).toContain('EMAIL_FROM');
    expect(String(error)).not.toContain('no-es-email');
  });

  it('rechaza EMAIL_REPLY_TO inválido al arrancar sin repetir el valor', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('EMAIL_PROVIDER', 'none');
    vi.stubEnv('EMAIL_FROM', 'no-reply@tienda.example');
    vi.stubEnv('EMAIL_REPLY_TO', 'ayuda@');

    const getEnv = await loadGetEnv();
    let error: unknown;
    try {
      getEnv();
    } catch (caught) {
      error = caught;
    }

    expect(String(error)).toContain('EMAIL_REPLY_TO');
    expect(String(error)).not.toContain('ayuda@');
  });

  it('en producción, mock sin EMAIL_FROM detiene el arranque', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('EMAIL_PROVIDER', 'mock');
    vi.stubEnv('EMAIL_FROM', '');

    const getEnv = await loadGetEnv();
    expect(() => getEnv()).toThrow(/EMAIL_FROM es obligatorio/);
  });

  it('en producción, mock con EMAIL_FROM degrada a none sin enviar', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('EMAIL_PROVIDER', 'mock');
    vi.stubEnv('EMAIL_FROM', 'no-reply@tienda.example');

    const getEnv = await loadGetEnv();
    const env = getEnv();
    const provider = createEmailProvider({
      provider: env.EMAIL_PROVIDER,
      nodeEnv: env.NODE_ENV,
    });

    expect(env.EMAIL_PROVIDER).toBe('mock');
    expect(provider).toBeInstanceOf(UnconfiguredEmailProvider);
    expect(provider.capabilities.webhooks).toBe(false);
  });
});
