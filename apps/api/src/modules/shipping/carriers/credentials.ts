import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Cifrado de credenciales de transportistas. La clave vive únicamente en el
// entorno (CARRIER_CREDENTIALS_KEY, 32 bytes en hex o base64); nunca en la base
// ni en el repositorio. Sin clave, el panel no puede guardar secretos.

export const CARRIER_CREDENTIALS_ENV = 'CARRIER_CREDENTIALS_KEY';

export function readCarrierKey(): Buffer | null {
  const raw = process.env[CARRIER_CREDENTIALS_ENV]?.trim();
  if (!raw) {
    return null;
  }
  let key: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    key = Buffer.from(raw, 'hex');
  } else {
    key = Buffer.from(raw, 'base64');
  }
  return key.length === 32 ? key : null;
}

export function isCarrierEncryptionConfigured(): boolean {
  return readCarrierKey() !== null;
}

export function encryptCarrierCredentials(credentials: Record<string, string>): string {
  const key = readCarrierKey();
  if (!key) {
    throw new Error('CARRIER_CREDENTIALS_KEY no está configurada o no es válida');
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(credentials), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptCarrierCredentials(ciphertext: string): Record<string, string> {
  const key = readCarrierKey();
  if (!key) {
    throw new Error('CARRIER_CREDENTIALS_KEY no está configurada o no es válida');
  }
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Formato de credenciales cifradas inválido');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64!, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64!, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64!, 'base64')),
    decipher.final(),
  ]);
  const parsed: unknown = JSON.parse(decrypted.toString('utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Credenciales descifradas inválidas');
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof v === 'string') {
      out[k] = v;
    }
  }
  return out;
}

export function hasCarrierCredentials(ciphertext: string | null | undefined): boolean {
  return typeof ciphertext === 'string' && ciphertext.length > 0;
}
