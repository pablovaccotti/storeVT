import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';

// Hash de contraseñas con scrypt estándar (D13). Sin dependencias nativas.
// Formato versionado para permitir migrar el algoritmo sin invalidar hashes.
const VERSION = 1;
const KEY_LENGTH_BYTES = 64;
const SALT_LENGTH_BYTES = 16;
// Parámetros explícitos (coinciden con los defaults de Node, se fijan para
// que un cambio de defaults no altere los hashes existentes).
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

function scryptAsync(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, KEY_LENGTH_BYTES, SCRYPT_PARAMS, (err, derived) => {
      if (err) {
        reject(err);
      } else {
        resolve(derived as Buffer);
      }
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH_BYTES).toString('hex');
  const derived = await scryptAsync(password, salt);
  return `scrypt$${VERSION}$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt' || parts[1] !== String(VERSION)) {
    return false;
  }
  const salt = parts[2] ?? '';
  let expected: Buffer;
  try {
    expected = Buffer.from(parts[3] ?? '', 'hex');
  } catch {
    return false;
  }
  if (expected.length !== KEY_LENGTH_BYTES) {
    return false;
  }
  let derived: Buffer;
  try {
    derived = await scryptAsync(password, salt);
  } catch {
    return false;
  }
  return timingSafeEqual(derived, expected);
}
