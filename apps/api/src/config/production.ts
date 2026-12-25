import type { Env } from './env.js';

export class ProductionConfigError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Configuración de producción inválida: ${issues.join('; ')}`);
    this.name = 'ProductionConfigError';
    this.issues = issues;
  }
}

function normalizeHostname(hostname: string): string {
  let host = hostname.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  if (!host.includes(':')) {
    host = host.replace(/\.+$/, '');
  }
  return host;
}

function isLocalIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) {
    return false;
  }
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return false;
  }
  const [a, b, c, d] = octets as [number, number, number, number];
  return a === 127 || (a === 0 && b === 0 && c === 0 && d === 0);
}

function parseIpv6(host: string): number[] | null {
  let value = host;
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (dotted) {
    const octets = dotted[2]!.split('.').map(Number);
    if (octets.length !== 4 || octets.some((octet) => octet < 0 || octet > 255)) {
      return null;
    }
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    value = `${dotted[1]}${hi}:${lo}`;
  }
  const halves = value.split('::');
  if (halves.length > 2) {
    return null;
  }
  const parseSide = (side: string) => (side ? side.split(':') : []);
  const left = parseSide(halves[0] ?? '');
  const right = halves.length === 2 ? parseSide(halves[1] ?? '') : [];
  let groups: string[];
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length;
    if (missing < 1) {
      return null;
    }
    groups = [...left, ...Array.from({ length: missing }, () => '0'), ...right];
  } else {
    groups = left;
  }
  if (groups.length !== 8) {
    return null;
  }
  const nums: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) {
      return null;
    }
    nums.push(parseInt(group, 16));
  }
  return nums;
}

function isLocalIpv6(host: string): boolean {
  if (!host.includes(':')) {
    return false;
  }
  const groups = parseIpv6(host);
  if (!groups) {
    return false;
  }
  if (groups.every((group) => group === 0)) {
    return true;
  }
  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) {
    return true;
  }
  // IPv4-mapped (`::ffff:a.b.c.d`) e IPv4-compatible (`::a.b.c.d`).
  if (
    groups.slice(0, 5).every((group) => group === 0) &&
    (groups[5] === 0xffff || groups[5] === 0)
  ) {
    const mapped = [
      (groups[6]! >> 8) & 0xff,
      groups[6]! & 0xff,
      (groups[7]! >> 8) & 0xff,
      groups[7]! & 0xff,
    ];
    return mapped[0] === 127 || mapped.every((octet) => octet === 0);
  }
  return false;
}

function isLocalHostname(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  if (!host) {
    return true;
  }
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return true;
  }
  return isLocalIpv4(host) || isLocalIpv6(host);
}

// Reglas adicionales que solo aplican al proceso real en producción. Se
// mantienen fuera de `getEnv()` para no alterar la validación de configuración
// de desarrollo/test ni sus pruebas; `index.ts` las invoca antes de escuchar.
export function productionConfigIssues(env: Env): string[] {
  if (env.NODE_ENV !== 'production') {
    return [];
  }

  const issues: string[] = [];
  const databaseUrl = env.DATABASE_URL.trim();
  if (!databaseUrl) {
    issues.push('DATABASE_URL es obligatoria en producción');
  } else {
    try {
      const parsed = new URL(databaseUrl);
      if (
        (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') ||
        !parsed.hostname
      ) {
        issues.push('DATABASE_URL debe ser una URL PostgreSQL válida');
      }
    } catch {
      issues.push('DATABASE_URL debe ser una URL PostgreSQL válida');
    }
  }

  const urls: Array<[string, string]> = [
    ['CORS_ORIGIN', env.CORS_ORIGIN],
    ['STOREFRONT_PUBLIC_URL', env.STOREFRONT_PUBLIC_URL],
  ];
  for (const [name, value] of urls) {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'https:') {
        issues.push(`${name} debe usar https en producción`);
      }
      if (isLocalHostname(parsed.hostname)) {
        issues.push(`${name} no puede apuntar a localhost en producción`);
      }
    } catch {
      issues.push(`${name} debe ser una URL válida`);
    }
  }

  if (env.EMAIL_PROVIDER === 'mock') {
    issues.push('EMAIL_PROVIDER no puede ser mock en producción');
  }

  const carrierKey = env.CARRIER_CREDENTIALS_KEY.trim();
  if (carrierKey) {
    const isHex = /^[0-9a-fA-F]{64}$/.test(carrierKey);
    const isBase64 = Buffer.from(carrierKey, 'base64').length === 32;
    if (!isHex && !isBase64) {
      issues.push('CARRIER_CREDENTIALS_KEY debe representar exactamente 32 bytes en hex o base64');
    }
  }

  return issues;
}

export function assertProductionConfigReady(env: Env): void {
  const issues = productionConfigIssues(env);
  if (issues.length > 0) {
    throw new ProductionConfigError(issues);
  }
}
