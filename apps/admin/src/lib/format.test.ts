import { describe, expect, it } from 'vitest';
import { formatARS, formatDateTime, statusLabel } from './format.js';

describe('formatARS', () => {
  it('formatea pesos argentinos', () => {
    expect(formatARS('1500')).toContain('$');
    expect(formatARS('1500')).toContain('1.500');
    expect(formatARS('1500.5')).toContain('1.500,50');
  });

  it('devuelve guion ante valores inválidos', () => {
    expect(formatARS('no-numero')).toBe('—');
  });
});

describe('formatDateTime', () => {
  it('formatea fechas ISO y rechaza inválidas', () => {
    expect(formatDateTime('2026-10-14T10:00:00.000Z')).toContain('2026');
    expect(formatDateTime('invalida')).toBe('—');
  });
});

describe('statusLabel', () => {
  it('traduce estados conocidos y conserva otros', () => {
    expect(statusLabel('PUBLISHED')).toBe('Publicado');
    expect(statusLabel('STOCK_CONFLICT')).toBe('STOCK_CONFLICT');
  });
});
