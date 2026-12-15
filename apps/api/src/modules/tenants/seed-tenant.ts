import type { TenantsRepository } from './repository.js';

export interface SeedTenantWithOwnerInput {
  tenant: { name: string; slug: string };
  owner: { email: string; name: string | null; passwordHash: string };
  store: { slug: string; name: string };
}

export function seedTenantWithOwner(tenants: TenantsRepository, input: SeedTenantWithOwnerInput) {
  return tenants.ensureTenantOwner(input.tenant, input.owner, async (tx, owner) => {
    await tenants.upsertTenant({ slug: input.tenant.slug }, input.tenant, tx);
    await tenants.upsertStore(
      { tenantId: owner.tenant.id, slug: input.store.slug },
      { name: input.store.name },
      tx,
    );
  });
}
