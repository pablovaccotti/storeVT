import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { healthResponseSchema } from '@tienda-saas/validation';
import { createApp } from '../src/app.js';

const app = createApp();

describe('GET /api/v1/health', () => {
  it('responde 200 con el contrato de salud', async () => {
    const res = await request(app).get('/api/v1/health').expect(200);
    expect(() => healthResponseSchema.parse(res.body)).not.toThrow();
  });

  it('informa el estado de la base sin caerse', async () => {
    const res = await request(app).get('/api/v1/health').expect(200);
    expect(['up', 'down']).toContain(res.body.db);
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
