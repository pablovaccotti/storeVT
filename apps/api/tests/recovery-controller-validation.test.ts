import type { NextFunction, Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findStore: vi.fn(),
  createRecoveryDeps: vi.fn(),
  resolveAmbiguousNotificationManually: vi.fn(),
}));

vi.mock('../src/lib/prisma.js', () => ({
  requireDb: () => ({ store: { findFirst: mocks.findStore } }),
}));

vi.mock('../src/modules/abandoned/recovery-repository.js', () => ({
  createRecoveryDeps: mocks.createRecoveryDeps,
}));

vi.mock('../src/modules/abandoned/recovery.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/modules/abandoned/recovery.js')>()),
  resolveAmbiguousNotificationManually: mocks.resolveAmbiguousNotificationManually,
}));

import { resolveAmbiguousNotificationHandler } from '../src/modules/abandoned/controller.js';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findStore.mockResolvedValue({
    id: 'store-1',
    tenantId: 'tenant-1',
    slug: 'store',
    name: 'Store',
  });
});

describe('validación del motivo de resolución manual', () => {
  function runHandler(body: unknown, response: Response = {} as Response) {
    const request = {
      auth: { userId: 'user-1' },
      tenant: { tenantId: 'tenant-1' },
      params: {
        storeId: 'store-1',
        cartId: 'cart-1',
        attemptId: 'attempt-1',
        notificationId: 'notification-1',
      },
      body,
      headers: {},
    } as unknown as Request;
    let receivedError: unknown;

    return new Promise<{ receivedError: unknown; response: Response }>((resolve) => {
      resolveAmbiguousNotificationHandler(request, response, ((error?: unknown) => {
        receivedError = error;
        resolve({ receivedError, response });
      }) as NextFunction);
    });
  }

  it('rechaza un motivo inválido antes de crear dependencias o escribir', async () => {
    const { receivedError } = await runHandler({ outcome: 'FAILED', reason: 'corto' });

    expect(receivedError).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(mocks.createRecoveryDeps).not.toHaveBeenCalled();
    expect(mocks.resolveAmbiguousNotificationManually).not.toHaveBeenCalled();
  });

  it('rechaza una resolución manual SENT sin tocar la base', async () => {
    const { receivedError } = await runHandler({
      outcome: 'SENT',
      reason: 'El proveedor confirmó el envío',
    });

    expect(receivedError).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(mocks.createRecoveryDeps).not.toHaveBeenCalled();
    expect(mocks.resolveAmbiguousNotificationManually).not.toHaveBeenCalled();
  });

  it('delega una resolución FAILED válida con actor, alcance y motivo', async () => {
    mocks.createRecoveryDeps.mockReturnValue({ marker: 'deps' });
    mocks.resolveAmbiguousNotificationManually.mockResolvedValue({
      notificationId: 'notification-1',
      attemptId: 'attempt-1',
      cartId: 'cart-1',
      cartStatus: 'ABANDONED',
      status: 'FAILED',
      resolvedAt: '2026-12-06T12:00:00.000Z',
      reason: 'El proveedor confirmó que no aceptó el mensaje',
    });
    let completed!: () => void;
    const done = new Promise<void>((resolve) => {
      completed = resolve;
    });
    const response = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(() => completed()),
    } as unknown as Response;
    const request = {
      auth: { userId: 'user-1' },
      tenant: { tenantId: 'tenant-1' },
      params: {
        storeId: 'store-1',
        cartId: 'cart-1',
        attemptId: 'attempt-1',
        notificationId: 'notification-1',
      },
      body: { outcome: 'FAILED', reason: 'El proveedor confirmó que no aceptó el mensaje' },
      headers: {},
    } as unknown as Request;
    const next = vi.fn();

    resolveAmbiguousNotificationHandler(request, response, next);
    await done;

    expect(next).not.toHaveBeenCalled();
    expect(mocks.resolveAmbiguousNotificationManually).toHaveBeenCalledWith(
      { marker: 'deps' },
      'tenant-1',
      'store-1',
      'cart-1',
      'attempt-1',
      'notification-1',
      {
        actorUserId: 'user-1',
        reason: 'El proveedor confirmó que no aceptó el mensaje',
        ipAddress: null,
      },
    );
  });
});
