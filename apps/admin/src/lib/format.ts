export function formatARS(value: string | number): string {
  const numeric = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(numeric)) {
    return '—';
  }
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(numeric);
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Borrador',
  PUBLISHED: 'Publicado',
  ARCHIVED: 'Archivado',
  INBOUND: 'Entrada',
  OUTBOUND: 'Salida',
  ADJUSTMENT: 'Ajuste',
  PENDING: 'Pendiente',
  CONFIRMED: 'Confirmada',
  FAILED: 'Fallida',
  EXPIRED: 'Expirada',
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}
