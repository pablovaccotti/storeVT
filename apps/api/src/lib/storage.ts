import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from './errors.js';

// Puerto mínimo de almacenamiento (ARCHITECTURE §6): hoy solo local (D25).
export interface StoredFile {
  path: string;
  mime: string;
  sizeBytes: number;
}

export interface StorageProvider {
  save(tenantId: string, originalName: string, mime: string, buffer: Buffer): Promise<StoredFile>;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export const ALLOWED_IMAGE_MIMES = Object.keys(MIME_TO_EXT);

function safeFileName(originalName: string, mime: string): string {
  const ext = MIME_TO_EXT[mime] ?? path.extname(originalName).toLowerCase();
  if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
    throw new AppError(400, 'INVALID_IMAGE', 'Tipo de imagen no permitido');
  }
  const normalized = ext === '.jpeg' ? '.jpg' : ext;
  return `${randomBytes(16).toString('hex')}${normalized}`;
}

export function createLocalStorageProvider(uploadDir: string): StorageProvider {
  return {
    async save(tenantId: string, originalName: string, mime: string, buffer: Buffer) {
      if (!ALLOWED_IMAGE_MIMES.includes(mime)) {
        throw new AppError(400, 'INVALID_IMAGE', 'Tipo de imagen no permitido');
      }
      const dir = path.join(uploadDir, tenantId);
      await mkdir(dir, { recursive: true });
      const fileName = safeFileName(originalName, mime);
      await writeFile(path.join(dir, fileName), buffer);
      return { path: `uploads/${tenantId}/${fileName}`, mime, sizeBytes: buffer.length };
    },
  };
}
