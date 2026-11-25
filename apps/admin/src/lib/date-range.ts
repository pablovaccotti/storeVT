// El filtro de fechas del panel usa días locales (`<input type="date">`) y la
// API recibe instantes ISO. El cálculo se hace en el navegador para que el
// rango respete el huso del operador y no el del servidor.
export interface IsoDayRange {
  from?: string;
  to?: string;
  error?: string;
}

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDay(value: string, endOfDay: boolean): Date | null {
  const match = DAY_PATTERN.exec(value);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  // Descarta desbordes como 2026-02-31, que `Date` normalizaría a marzo.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  date.setHours(endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0);
  return date;
}

export function isoDayRange(from: string, to: string): IsoDayRange {
  const fromDate = from ? parseDay(from, false) : null;
  const toDate = to ? parseDay(to, true) : null;
  if (from && !fromDate) {
    return { error: 'La fecha desde no es válida.' };
  }
  if (to && !toDate) {
    return { error: 'La fecha hasta no es válida.' };
  }
  if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
    return { error: 'La fecha desde no puede ser posterior a la fecha hasta.' };
  }
  return {
    ...(fromDate ? { from: fromDate.toISOString() } : {}),
    ...(toDate ? { to: toDate.toISOString() } : {}),
  };
}
