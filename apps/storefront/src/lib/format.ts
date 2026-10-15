export function formatARS(value: string | number, currency = 'ARS'): string {
  const numeric = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(numeric)) {
    return '—';
  }
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency }).format(numeric);
}

export function availabilityLabel(available: boolean, stock: number): string {
  if (!available || stock <= 0) {
    return 'Sin stock';
  }
  if (stock <= 3) {
    return `¡Quedan ${stock}!`;
  }
  return 'En stock';
}
