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

// API integration tests: requieren PostgreSQL real mediante requireTestDb().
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

  it('detecta el email histórico normalizado y no crea otra identidad', async () => {
    const email = uniqueEmail('registro-historico');
    await registerAgent(email).expect(201);
    const db = getPrisma();
    if (!db) {
      throw new Error('Sin conexión a la base de datos de pruebas');
    }
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    const historicalEmail = `  ${email.toUpperCase()}  `;
    await db.user.update({
      where: { id: user.id },
      data: { email: historicalEmail },
    });
    const usersBefore = await db.user.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, email: true, passwordHash: true },
    });
    const sessionsBefore = await db.session.count();
    const auditBefore = await db.auditLog.count();

    const response = await registerAgent(email).expect(409);

    expect(response.body.error.code).toBe('EMAIL_TAKEN');
    expect(
      await db.user.findMany({
        orderBy: { id: 'asc' },
        select: { id: true, email: true, passwordHash: true },
      }),
    ).toEqual(usersBefore);
    expect(await db.session.count()).toBe(sessionsBefore);
    expect(await db.auditLog.count()).toBe(auditBefore);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe(
      historicalEmail,
    );
  });

  it('serializa registros concurrentes con diferencias de mayúsculas y espacios', async () => {
    const email = uniqueEmail('registro-carrera');
    const responses = await Promise.all([
      registerAgent(email),
      registerAgent(`  ${email.toUpperCase()}  `),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    const db = getPrisma();
    if (!db) {
      throw new Error('Sin conexión a la base de datos de pruebas');
    }
    expect(await db.user.count({ where: { email } })).toBe(1);
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    expect(await db.session.count({ where: { userId: user.id } })).toBe(1);
  });

  it('aborta explícitamente el alta si varias identidades coinciden al normalizar', async () => {
    const email = uniqueEmail('registro-ambiguo');
    const db = getPrisma();
    if (!db) {
      throw new Error('Sin conexión a la base de datos de pruebas');
    }
    await db.user.createManyAndReturn({
      data: [
        { email: `  ${email.toUpperCase()}  `, passwordHash: 'hash-1' },
        { email: email.toUpperCase(), passwordHash: 'hash-2' },
      ],
    });
    const usersBefore = await db.user.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, email: true, passwordHash: true },
    });
    const sessionsBefore = await db.session.count();
    const auditBefore = await db.auditLog.count();

    const response = await registerAgent(email).expect(409);

    expect(response.body.error.code).toBe('EMAIL_IDENTITY_AMBIGUOUS');
    expect(
      await db.user.findMany({
        orderBy: { id: 'asc' },
        select: { id: true, email: true, passwordHash: true },
      }),
    ).toEqual(usersBefore);
    expect(await db.session.count()).toBe(sessionsBefore);
    expect(await db.auditLog.count()).toBe(auditBefore);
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

  it('inicia sesión con una identidad histórica con mayúsculas y espacios exteriores', async () => {
    const email = uniqueEmail('login-historico');
    await registerAgent(email).expect(201);
    const db = getPrisma();
    if (!db) {
      throw new Error('Sin conexión a la base de datos de pruebas');
    }
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    const historicalEmail = `  ${email.toUpperCase()}  `;
    await db.user.update({
      where: { id: user.id },
      data: { email: historicalEmail },
    });

    const response = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);

    expect(response.body.data.user.id).toBe(user.id);
    expect(response.body.data.user.email).toBe(historicalEmail);
    expect(parseCookies(response)['sid']).toBeTruthy();
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe(
      historicalEmail,
    );
  });

  it('no autentica ni registra sesiones si el email normalizado es ambiguo', async () => {
    const email = uniqueEmail('login-ambiguo');
    const db = getPrisma();
    if (!db) {
      throw new Error('Sin conexión a la base de datos de pruebas');
    }
    await db.user.createManyAndReturn({
      data: [
        { email: `  ${email.toUpperCase()}  `, passwordHash: 'hash-1' },
        { email: email.toUpperCase(), passwordHash: 'hash-2' },
      ],
    });
    const usersBefore = await db.user.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, email: true, passwordHash: true },
    });
    const sessionsBefore = await db.session.count();
    const auditBefore = await db.auditLog.count();
    const membershipsBefore = await db.membership.count();

    const response = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(401);

    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(
      await db.user.findMany({
        orderBy: { id: 'asc' },
        select: { id: true, email: true, passwordHash: true },
      }),
    ).toEqual(usersBefore);
    expect(await db.session.count()).toBe(sessionsBefore);
    expect(await db.auditLog.count()).toBe(auditBefore);
    expect(await db.membership.count()).toBe(membershipsBefore);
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
