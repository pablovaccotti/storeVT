import { afterAll, inject } from 'vitest';
import type { TestDatabaseIdentity } from '../src/lib/test-db-harness.js';
import {
  beginTestFixtureScope,
  cleanActiveFixtureScope,
  configureFixtureIdentity,
  installFixtureHarness,
} from './test-fixtures.js';
import {
  resolveTestDatabaseTarget,
  TEST_DB_GUARD_ENV,
  TEST_DB_LOCK_ENV,
  TEST_DB_RUN_ID_ENV,
  testDbLockMarker,
  testGuardMarker,
} from './test-db.js';

declare module 'vitest' {
  interface ProvidedContext {
    testDbRunId: string;
    testDbIdentity: TestDatabaseIdentity;
    testDbControlPid: number;
  }
}

if (process.env['TEST_DB_PROFILE'] || process.env['TEST_DATABASE_URL']) {
  const target = resolveTestDatabaseTarget();
  const testUrl = target.url;
  const profile = process.env['TEST_DB_PROFILE'];
  const runId = inject('testDbRunId');
  const identity = inject('testDbIdentity');
  const controlBackendPid = inject('testDbControlPid');
  if (
    (profile !== 'local-isolated' &&
      profile !== 'ci-ephemeral' &&
      profile !== 'isolated-validation') ||
    !runId
  ) {
    throw new Error('El setup global de Vitest no confirmó la ejecución aislada de PostgreSQL');
  }
  if (
    !identity ||
    identity.database !== target.database ||
    !Number.isInteger(controlBackendPid) ||
    controlBackendPid <= 0
  ) {
    throw new Error('El setup global de Vitest no inyectó la identidad PostgreSQL verificada');
  }
  process.env['DATABASE_URL'] = testUrl;
  process.env[TEST_DB_GUARD_ENV] = testGuardMarker(profile);
  process.env[TEST_DB_RUN_ID_ENV] = runId;
  process.env[TEST_DB_LOCK_ENV] = testDbLockMarker(profile, runId);
  configureFixtureIdentity(identity, controlBackendPid);
  installFixtureHarness(runId, identity, controlBackendPid);
  beginTestFixtureScope(runId);
  afterAll(cleanActiveFixtureScope);
}
