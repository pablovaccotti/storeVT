import { describe, expect, it } from 'vitest';
import { assertNoNestedRelationWrites, assertSafeUpsert } from './test-fixtures.js';

describe('fixture ownership guards', () => {
  it('rejects nested relation creates before Prisma receives the operation', () => {
    expect(() =>
      assertNoNestedRelationWrites('Order', {
        data: { items: { create: [{ productId: 'p1' }] } },
      }),
    ).toThrow(/cree y registre cada fila explícitamente/);
  });

  it('does not interpret JSON fields as relations', () => {
    expect(() =>
      assertNoNestedRelationWrites('Order', {
        data: { contactJson: { create: 'ordinary JSON data' } },
      }),
    ).not.toThrow();
  });

  it('accepts a tenant upsert only when its unique slug is scoped to this run', () => {
    const runId = 'c0ffee00-cafe-4000-8000-000000000001';
    const slug = `storevt-${runId}-tenant`;

    expect(() =>
      assertSafeUpsert('Tenant', { where: { slug }, create: { slug, name: 'Test' } }, runId, []),
    ).not.toThrow();
  });

  it('rejects unrelated unique selectors even when another value contains the run ID', () => {
    const runId = 'c0ffee00-cafe-4000-8000-000000000001';
    const slug = `storevt-${runId}-tenant`;

    expect(() =>
      assertSafeUpsert(
        'Tenant',
        { where: { id: 'foreign-row', slug }, create: { id: 'foreign-row', slug } },
        runId,
        [],
      ),
    ).toThrow(/exactamente un selector único conocido/);
  });
});
