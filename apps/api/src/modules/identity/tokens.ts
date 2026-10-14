import { createHash, randomBytes } from 'node:crypto';

// En la base solo se guarda el SHA-256 del token de sesión (D14).
export function newSessionToken(): string {
  return randomBytes(32).toString('hex');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newCsrfToken(): string {
  return randomBytes(32).toString('hex');
}
