import { describe, expect, it } from 'vitest';
import { csvCell } from '../src/lib/csv.js';

describe('csvCell', () => {
  it('neutraliza tabulación, CR y LF iniciales', () => {
    expect(csvCell('\t=SUM(1,1)')).toBe('"\'\t=SUM(1,1)"');
    expect(csvCell('\rTexto')).toBe('"\'\rTexto"');
    expect(csvCell('\nTexto')).toBe('"\'\nTexto"');
  });

  it('neutraliza controles U+0000-U+001F', () => {
    for (let code = 0; code <= 0x1f; code += 1) {
      expect(csvCell(`${String.fromCharCode(code)}Texto`)).toContain("'");
    }
  });

  it('neutraliza controles U+007F-U+009F', () => {
    for (let code = 0x7f; code <= 0x9f; code += 1) {
      expect(csvCell(`${String.fromCharCode(code)}Texto`).startsWith("'")).toBe(true);
    }
  });

  it('neutraliza separadores Unicode de línea y párrafo', () => {
    expect(csvCell('\u2028Texto')).toBe(`'\u2028Texto`);
    expect(csvCell('\u2029Texto')).toBe(`'\u2029Texto`);
  });

  it('neutraliza fórmulas CSV precedidas por espacios o controles', () => {
    expect(csvCell('=SUM(1,1)')).toBe('"\'=SUM(1,1)"');
    expect(csvCell('@SUM(1,1)')).toBe('"\'@SUM(1,1)"');
    expect(csvCell('  =HYPERLINK(\"mal\")')).toBe('"\'  =HYPERLINK(""mal"")"');
    expect(csvCell('\t@SUM(1,1)')).toBe('"\'\t@SUM(1,1)"');
  });

  it('no neutraliza números negativos válidos', () => {
    expect(csvCell(-123)).toBe('-123');
    expect(csvCell('-123.45')).toBe('-123.45');
    expect(csvCell('+123')).toBe('+123');
  });

  it('conserva texto normal y neutraliza comillas y separadores', () => {
    expect(csvCell('Texto normal')).toBe('Texto normal');
    expect(csvCell('Ana, "Gómez"\n2')).toBe('"Ana, ""Gómez""\n2"');
  });

  it('toleran null', () => {
    expect(csvCell(null)).toBe('');
  });
});
