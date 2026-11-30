import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetGeoResolver, setGeoResolverForTests } from '../src/modules/geo/index.js';
import type { GeoResolver } from '../src/modules/geo/types.js';

const resolver: GeoResolver = { resolve: vi.fn() };

afterEach(() => {
  resetGeoResolver();
  vi.unstubAllEnvs();
});

describe('setGeoResolverForTests', () => {
  it('solo permite el hook en test/desarrollo', () => {
    vi.stubEnv('NODE_ENV', 'test');
    expect(() => setGeoResolverForTests(resolver)).not.toThrow();
    resetGeoResolver();

    vi.stubEnv('NODE_ENV', 'development');
    expect(() => setGeoResolverForTests(resolver)).not.toThrow();
    resetGeoResolver();

    for (const env of ['production', 'staging', '']) {
      vi.stubEnv('NODE_ENV', env);
      expect(() => setGeoResolverForTests(resolver)).toThrow(/test\/desarrollo/);
    }
  });
});
