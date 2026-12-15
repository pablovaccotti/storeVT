import type { AuditLogEntry } from './resources.js';

// Etiquetas de las acciones realmente registradas en `AuditLog`. Una acción
// nueva sin traducción se muestra con su código canónico, nunca vacía.
const LABELS: Record<string, string> = {
  'auth.register': 'Registro de usuario',
  'auth.login': 'Inicio de sesión',
  'auth.login_failed': 'Inicio de sesión fallido',
  'auth.logout': 'Cierre de sesión',
  'tenant.created': 'Comercio creado',
  'store.created': 'Tienda creada',
  'store.updated': 'Tienda actualizada',
  'membership.granted': 'Acceso otorgado',
  'membership.role_changed': 'Rol de miembro actualizado',
  'membership.revoked': 'Acceso revocado',
  'membership.ownership_transferred': 'Propiedad del comercio transferida',
  'category.created': 'Categoría creada',
  'category.updated': 'Categoría actualizada',
  'category.deleted': 'Categoría eliminada',
  'product.created': 'Producto creado',
  'product.updated': 'Producto actualizado',
  'product.deleted': 'Producto eliminado',
  'product.image_added': 'Imagen agregada',
  'product.image_removed': 'Imagen eliminada',
  'variant.created': 'Variante creada',
  'variant.updated': 'Variante actualizada',
  'variant.deleted': 'Variante eliminada',
  'shipping.settings_updated': 'Envíos actualizados',
  'shipping.zone_created': 'Zona de envío creada',
  'shipping.zone_updated': 'Zona de envío actualizada',
  'import.previewed': 'Importación previsualizada',
  'import.confirmed': 'Importación confirmada',
  'order.exported': 'Pedidos exportados',
  'audit.exported': 'Auditoría exportada',
  'cart.abandoned': 'Carrito marcado como abandonado',
  'cart.recovery_notified': 'Recordatorio de carrito procesado',
};

export function auditActionLabel(action: string): string {
  return LABELS[action] ?? action;
}

export function auditActorLabel(actor: AuditLogEntry['actor']): string {
  if (!actor) {
    return 'Sistema';
  }
  return actor.name?.trim() || actor.email;
}

const METADATA_LIMIT = 2000;

// El contenido ya está persistido como JSON; se muestra escapado por React. El
// recorte evita bloquear la tabla con metadatos enormes.
export function auditMetadataText(metadata: unknown): string {
  if (metadata === null || metadata === undefined) {
    return '';
  }
  const text = JSON.stringify(metadata, null, 2) ?? '';
  return text.length > METADATA_LIMIT ? `${text.slice(0, METADATA_LIMIT)}…` : text;
}
