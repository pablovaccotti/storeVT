import { describe, expect, it } from 'vitest';
import { auditActionLabel, auditActorLabel, auditMetadataText } from './audit-display.js';

describe('auditoría: presentación', () => {
  it('traduce acciones conocidas y conserva las desconocidas', () => {
    expect(auditActionLabel('order.exported')).toBe('Pedidos exportados');
    expect(auditActionLabel('nueva.accion')).toBe('nueva.accion');
  });

  it('muestra nombre del actor, email o Sistema', () => {
    expect(auditActorLabel({ id: 'u1', name: 'Ana', email: 'ana@mail.com' })).toBe('Ana');
    expect(auditActorLabel({ id: 'u1', name: null, email: 'ana@mail.com' })).toBe('ana@mail.com');
    expect(auditActorLabel(null)).toBe('Sistema');
  });

  it('serializa metadatos y recorta los extensos', () => {
    expect(auditMetadataText({ rows: 2 })).toContain('"rows": 2');
    expect(auditMetadataText(null)).toBe('');
    const long = auditMetadataText({ text: 'x'.repeat(3000) });
    expect(long).toHaveLength(2001);
    expect(long.endsWith('…')).toBe(true);
  });
});
