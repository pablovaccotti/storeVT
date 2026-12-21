import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { healthResponseSchema, readinessResponseSchema } from '@tienda-saas/validation';
import { createApp } from '../src/app.js';
import { APP_VERSION } from '../src/config/env.js';
import { createHealthRouter } from '../src/routes/health.js';

const app = createApp();

describe('GET /api/v1/health', () => {
  it('responde 200 con el contrato de salud', async () => {
    const res = await request(app).get('/api/v1/health').expect(200);
    expect(() => healthResponseSchema.parse(res.body)).not.toThrow();
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('informa el estado de la base sin caerse', async () => {
    const res = await request(app).get('/api/v1/health').expect(200);
    expect(['up', 'down']).toContain(res.body.db);
  });

  it('sigue respondiendo 200 aunque la base falle', async () => {
    const probe = express();
    probe.use(
      '/api/v1',
      createHealthRouter(async () => false),
    );
    const res = await request(probe).get('/api/v1/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'down' });
  });

  it('no espera a la base para el liveness', async () => {
    const probe = express();
    probe.use(
      '/api/v1',
      createHealthRouter(
        () =>
          new Promise<boolean>(() => {
            // simula una base colgada: health no debe aguardar esta promesa
          }),
        20,
      ),
    );
    const started = Date.now();
    const res = await request(probe).get('/api/v1/health').expect(200);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(res.body).toMatchObject({ status: 'ok', db: 'down' });
  });
});

describe('GET /api/v1/ready', () => {
  it('responde 200 ready cuando la base está disponible', async () => {
    const probe = express();
    probe.use(
      '/api/v1',
      createHealthRouter(async () => true),
    );
    const res = await request(probe).get('/api/v1/ready').expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(() => readinessResponseSchema.parse(res.body)).not.toThrow();
    expect(res.body).toEqual({ status: 'ready', version: APP_VERSION, db: 'up' });
    const health = await request(probe).get('/api/v1/health').expect(200);
    expect(health.body).toMatchObject({ status: 'ok', db: 'up' });
  });

  it('responde 503 acotado si la base queda colgada', async () => {
    const probe = express();
    probe.use(
      '/api/v1',
      createHealthRouter(
        () =>
          new Promise<boolean>(() => {
            // nunca resuelve: el timeout del readiness debe responder 503
          }),
        20,
      ),
    );
    const started = Date.now();
    const res = await request(probe).get('/api/v1/ready').expect(503);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(res.body).toEqual({ status: 'not_ready', version: APP_VERSION, db: 'down' });
  });

  it('responde 503 sin detalles internos si la base no responde', async () => {
    const probe = express();
    probe.use(
      '/api/v1',
      createHealthRouter(async () => {
        throw new Error('fallo interno de conexión');
      }),
    );
    const res = await request(probe).get('/api/v1/ready').expect(503);
    expect(res.body).toEqual({ status: 'not_ready', version: APP_VERSION, db: 'down' });
    expect(JSON.stringify(res.body)).not.toContain('interno');
  });

  it('usa la base real de TEST aislado en la app montada', async () => {
    const res = await request(app).get('/api/v1/ready');
    expect([200, 503]).toContain(res.status);
    expect(() => readinessResponseSchema.parse(res.body)).not.toThrow();
    expect(res.status).toBe(res.body.db === 'up' ? 200 : 503);
    const health = await request(app).get('/api/v1/health').expect(200);
    expect(health.headers['cache-control']).toBe('no-store');
    expect(health.body).toMatchObject({ status: 'ok', db: res.body.db });
  });
});

describe('rutas desconocidas', () => {
  it('responden 404 JSON sin detalles internos', async () => {
    const res = await request(app).get('/api/v1/no-existe').expect(404);
    expect(res.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
    });
  });
});
