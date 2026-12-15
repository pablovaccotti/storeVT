import { createIdentityRepository } from '../identity/repository.js';
import type { TenantsRepository } from './repository.js';

export interface RecoverTenantOwnerAccessInput {
  tenant: { name: string; slug: string };
  owner: { email: string; name: string | null; passwordHash: string };
  store: { slug: string; name: string };
}

export function recoverTenantOwnerAccess(
  tenants: TenantsRepository,
  input: RecoverTenantOwnerAccessInput,
) {
  return tenants.ensureTenantOwner(input.tenant, input.owner, async (tx, owner) => {
    const identity = createIdentityRepository(tx);
    if (!owner.userCreated) {
      await identity.updatePasswordHash(owner.user.id, input.owner.passwordHash);
    }
    await tenants.upsertStore(
      { tenantId: owner.tenant.id, slug: input.store.slug },
      { name: input.store.name },
      tx,
    );
    await identity.insertAudit({
      action: 'owner.access_recovered',
      actorUserId: owner.user.id,
      tenantId: owner.tenant.id,
      entity: 'User',
      entityId: owner.user.id,
    });
  });
}
