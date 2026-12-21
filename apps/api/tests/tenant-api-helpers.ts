import request from 'supertest';
import type { Express } from 'express';
import { authedHeaders, parseCookies, testRunId, uniqueTestSlug } from './helpers.js';

// Helpers compartidos por las suites de tenants y membresías. Viven fuera de
// `*.test.ts` para que Vitest no los ejecute como archivo de pruebas. La app se
// recibe por parámetro: cada archivo crea la suya y, con ella, un registro de
// rate-limiters propio (el router de identidad se instancia al importarse).
export const PASSWORD = 'contraseña-segura-123';

export function createTenantApiHelpers(app: Express) {
  async function registerCookies(email: string) {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ email, password: PASSWORD })
      .expect(201);
    return parseCookies(res);
  }

  async function createTenant(cookies: Record<string, string>, name: string, slug: string) {
    const runMarker = `storevt-${testRunId()}-`;
    const scopedSlug = slug.startsWith(runMarker) ? slug : uniqueTestSlug(slug);
    const res = await request(app)
      .post('/api/v1/tenants')
      .set(authedHeaders(cookies, true))
      .send({ name, slug: scopedSlug })
      .expect(201);
    return res.body.data.tenant as { id: string; slug: string };
  }

  return { registerCookies, createTenant };
}
