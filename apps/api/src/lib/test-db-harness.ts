import type { PrismaClient } from '@prisma/client';
import type { Pool } from 'pg';

export interface TestDatabaseIdentity {
  database: string;
  username: string;
  schema: string;
  searchPath: string;
  serverAddress: string;
  serverPort: number;
  version: string;
  versionNumber: number;
  systemIdentifier: string;
}

export interface TestDatabaseHarness {
  identity: TestDatabaseIdentity;
  runId: string;
  controlBackendPid: number;
  createPool(connectionString: string): Pool;
  trackClient(client: PrismaClient): PrismaClient;
}

const HARNESS_KEY = Symbol.for('storevt.testDatabaseHarness');

type HarnessGlobal = typeof globalThis & {
  [HARNESS_KEY]?: TestDatabaseHarness;
};

export function installTestDatabaseHarness(harness: TestDatabaseHarness): void {
  (globalThis as HarnessGlobal)[HARNESS_KEY] = harness;
}

export function getTestDatabaseHarness(): TestDatabaseHarness | undefined {
  return (globalThis as HarnessGlobal)[HARNESS_KEY];
}
