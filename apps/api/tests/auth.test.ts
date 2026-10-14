import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { getPrisma } from '../src/lib/prisma.js';
import {
  cleanIdentityTables,
  cookieHeader,
  parseCookies,
  requireTestDb,
  uniqueEmail,
} from './helpers.js';

const app = createApp();
const PASSWORD = 'contraseña-segura-123';

function registerAgent(email: string, password: string = PASSWORD) {
  return request(app).post('/api/v1/auth/register').send({ email, password });
}

beforeAll(async () => {
  await requireTestDb();
});

beforeEach(async () => {
  await cleanIdentityTables();
});

describe('POST /api/v1/auth/register', () => {
  it('crea el usuario (201) y emite cookies de sesión y CSRF', async () => {
    const email = uniqueEmail('alta');
    const res = await registerAgent(email).expect(201);
    expect(res.body.data.user.email).toBe(email);
    expect(res.body.data.user).not.toHaveProperty('passwordHash');
    const cookies = parseCookies(res);
    expect(cookies['sid']).toBeTruthy();
    expect(cookies['csrf']).toBeTruthy();
    const sidCookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('sid='),
    );
    expect(sidCookie).toContain('HttpOnly');
  });

  it('rechaza el email duplicado (409)', async () => {
    const email = uniqueEmail('duplicado');
    await registerAgent(email).expect(201);
    const res = await registerAgent(email).expect(409);
    expect(res.body).toEqual({
      error: { code: 'EMAIL_TAKEN', message: 'El correo ya está registrado' },
    });
  });

  it('valida email y contraseña (400)', async () => {
    const badEmail = await registerAgent('no-es-email', PASSWORD).expect(400);
    expect(badEmail.body.error.code).toBe('VALIDATION_ERROR');
    const shortPass = await registerAgent(uniqueEmail('corta'), 'corta').expect(400);
    expect(shortPass.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('POST /api/v1/auth/login', () => {
  it('inicia sesión con credenciales válidas', async () => {
    const email = uniqueEmail('login');
    await registerAgent(email).expect(201);
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    expect(res.body.data.user.email).toBe(email);
    expect(parseCookies(res)['sid']).toBeTruthy();
  });

  it('responde 401 genérico con contraseña incorrecta o usuario inexistente', async () => {
    const email = uniqueEmail('fallo');
    await registerAgent(email).expect(201);
    const wrongPass = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'otra-contraseña-999' })
      .expect(401);
    const unknown = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: uniqueEmail('fantasma'), password: 'otra-contraseña-999' })
      .expect(401);
    expect(wrongPass.body).toEqual(unknown.body);
    expect(wrongPass.body.error.code).toBe('INVALID_CREDENTIALS');
  });
});

describe('GET /api/v1/auth/me', () => {
  it('exige sesión (401 sin cookie)', async () => {
    const res = await request(app).get('/api/v1/auth/me').expect(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('devuelve el usuario autenticado', async () => {
    const email = uniqueEmail('perfil');
    const reg = await registerAgent(email).expect(201);
    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', cookieHeader(parseCookies(reg)))
      .expect(200);
    expect(res.body.data.user.email).toBe(email);
  });

  it('rechaza sesiones vencidas', async () => {
    const email = uniqueEmail('vencida');
    const reg = await registerAgent(email).expect(201);
    const cookies = parseCookies(reg);
    const db = getPrisma();
    if (!db) {
      throw new Error('Sin conexión a la base de datos');
    }
    await db.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await request(app).get('/api/v1/auth/me').set('Cookie', cookieHeader(cookies)).expect(401);
  });
});

describe('POST /api/v1/auth/logout', () => {
  it('exige token CSRF (403 sin header)', async () => {
    const reg = await registerAgent(uniqueEmail('csrf')).expect(201);
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookieHeader(parseCookies(reg)))
      .expect(403);
  });

  it('revoca la sesión y limpia el acceso', async () => {
    const reg = await registerAgent(uniqueEmail('salida')).expect(201);
    const cookies = parseCookies(reg);
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', cookieHeader(cookies))
      .set('x-csrf-token', cookies['csrf'] ?? '')
      .expect(200);
    await request(app).get('/api/v1/auth/me').set('Cookie', cookieHeader(cookies)).expect(401);
  });
});
