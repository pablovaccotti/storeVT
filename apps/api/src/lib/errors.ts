import type { NextFunction, Request, Response } from 'express';
import { getLogger } from './logger.js';

export class AppError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'NOT_FOUND', 'Recurso no encontrado'));
}

// Middleware de errores: firma de 4 parámetros requerida por Express.
// Registra el detalle en el log y responde sin exponer información interna.
export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    if (err.status >= 500) {
      getLogger().error({ err, code: err.code }, 'Error de aplicación');
    }
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  getLogger().error({ err }, 'Error no controlado');
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Error interno' } });
}
