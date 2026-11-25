import type { NextFunction, Request, Response } from 'express';

// Respuestas con datos personales o de compra: prohibir almacenamiento en
// caches de navegador o proxy compartido. Se fija antes del handler para que
// la cabecera también acompañe las respuestas de error.
export function noStore(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  next();
}
