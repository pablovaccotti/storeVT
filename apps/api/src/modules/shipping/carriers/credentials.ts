import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Cifrado de credenciales de transportistas. La clave vive únicamente en el
// entorno (CARRIER_CREDENTIALS_KEY, 32 bytes en hex o base64); nunca en la base
// ni en el repositorio. Sin clave, el panel no puede guardar secretos.

export const CARRIER_CREDENTIALS_ENV = 'CARRIER_CREDENTIALS_KEY';

// Base64 canónico: longitud múltiplo de 4, alfabeto estándar con padding
// correcto y bits sobrantes en cero (re-codificar produce el mismo texto). Así
// no se aceptan variantes que `Buffer.from` tolera parcialmente.
function decodeCanonicalBase64(value: string): Buffer | null {
  if (value.length === 0 || value.length % 4 !== 0) {
    return null;
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    return null;
  }
  const decoded = Buffer.from(value, 'base64');
  return decoded.toString('base64') === value ? decoded : null;
}

export function readCarrierKey(): Buffer | null {
  const raw = process.env[CARRIER_CREDENTIALS_ENV]?.trim();
  if (!raw) {
    return null;
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    const key = Buffer.from(raw, 'hex');
    return key.length === 32 ? key : null;
  }
  const decoded = decodeCanonicalBase64(raw);
  return decoded?.length === 32 ? decoded : null;
}

export function isCarrierEncryptionConfigured(): boolean {
  return readCarrierKey() !== null;
}

export function encryptCarrierCredentials(credentials: Record<string, string>): string {
  const key = readCarrierKey();
  if (!key) {
    throw new Error('CARRIER_CREDENTIALS_KEY no está configurada o no es válida');
  }
  if (Object.values(credentials).some((value) => typeof value !== 'string')) {
    throw new Error('Las credenciales deben ser texto');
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
  const parts = typeof ciphertext === 'string' ? ciphertext.split(':') : [];
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Formato de credenciales cifradas inválido');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const iv = ivB64 ? decodeCanonicalBase64(ivB64) : null;
  const tag = tagB64 ? decodeCanonicalBase64(tagB64) : null;
  const encrypted = dataB64 ? decodeCanonicalBase64(dataB64) : null;
  if (
    !iv ||
    iv.length !== 12 ||
    !tag ||
    tag.length !== 16 ||
    !encrypted ||
    encrypted.length === 0
  ) {
    throw new Error('Formato de credenciales cifradas inválido');
  }
  let plaintext: Buffer;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    plaintext = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  } catch {
    throw new Error('No se pudieron descifrar las credenciales');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(plaintext.toString('utf8'));
  } catch {
    throw new Error('No se pudieron descifrar las credenciales');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Credenciales descifradas inválidas');
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof v !== 'string') {
      throw new Error('Credenciales descifradas inválidas');
    }
    out[k] = v;
  }
  return out;
}

export function hasCarrierCredentials(ciphertext: string | null | undefined): boolean {
  return typeof ciphertext === 'string' && ciphertext.length > 0;
}
