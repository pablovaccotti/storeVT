import type { Role } from '@prisma/client';

// B8.1-R2: el invariante "un solo OWNER por tenant" vive en tres capas:
//  1. PostgreSQL: índice único parcial `memberships_one_owner_per_tenant`.
//  2. Tipo: `AssignableMembershipRole` excluye OWNER de toda asignación.
//  3. Runtime: `assertAssignableRole` cubre callers JS/scripts que saltean Zod.
// OWNER solo nace con el tenant (`createTenantWithOwner`) o cambia de manos con
// `transferOwnership` (B8.1-R1).

export type AssignableMembershipRole = Exclude<Role, 'OWNER'>;

// Nombre exacto del índice creado en
// `prisma/migrations/20261202120000_membership_single_owner`. Postgres informa
// el nombre de la restricción (no las columnas) al violarla, por eso se
// comparte con la traducción de errores.
export const OWNER_MEMBERSHIP_INDEX = 'memberships_one_owner_per_tenant';

export class OwnershipTransferConflict extends Error {
  constructor(message = 'La membresía cambió durante la transferencia') {
    super(message);
    this.name = 'OwnershipTransferConflict';
  }
}

export class DuplicateOwnerError extends Error {
  constructor(readonly tenantId: string) {
    super('El comercio ya tiene un OWNER: no se puede crear ni promover un segundo dueño');
    this.name = 'DuplicateOwnerError';
  }
}

export class MembershipRoleNotAllowedError extends Error {
  constructor() {
    super('OWNER no se asigna por alta ni por cambio de rol: usá la transferencia de propiedad');
    this.name = 'MembershipRoleNotAllowedError';
  }
}

export function assertAssignableRole(role: Role): asserts role is AssignableMembershipRole {
  if (role === 'OWNER') {
    throw new MembershipRoleNotAllowedError();
  }
}
