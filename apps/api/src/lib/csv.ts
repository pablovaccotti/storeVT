// Celdas CSV seguras para exportaciones administrativas. Excel interpreta como
// fórmula cualquier celda que empiece con `=`, `@` o un signo; se antepone un
// apóstrofo a las que no son números (importes y teléfonos internacionales se
// conservan intactos).
const NUMERIC_CELL = /^[+-]?\d+(?:[.,]\d+)?$/;

export function csvCell(value: string | number | null): string {
  if (value === null) {
    return '';
  }
  let text = String(value);
  const formulaCandidate = text.replace(/^[\u0000-\u0020\u007F-\u009F\u2028\u2029\uFEFF]+/, '');
  if (
    /^[\u0000-\u001F\u007F-\u009F\u2028\u2029]/.test(text) ||
    /^[=@]/.test(formulaCandidate) ||
    (/^[+-]/.test(formulaCandidate) && !NUMERIC_CELL.test(text.trim()))
  ) {
    text = `'${text}`;
  }
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
