import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readdirSync,
  unlinkSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Pool } from 'pg';
import { getPrisma } from '../src/lib/prisma.js';
import {
  MEMBERSHIP_REQUIRE_OWNER_TRIGGER,
  TENANT_REQUIRE_OWNER_TRIGGER,
} from '../src/lib/membership-invariants.js';
import {
  installTestDatabaseHarness,
  type TestDatabaseIdentity,
} from '../src/lib/test-db-harness.js';
import { GuardedTestPool } from './test-db-pool.js';
import { assertTestDatabaseActive } from './test-db.js';

const TABLE_BY_MODEL: Record<string, string> = {
  Tenant: 'tenants',
  User: 'users',
  Membership: 'memberships',
  Store: 'stores',
  StoreShippingConfig: 'store_shipping_configs',
  StorePaymentConfig: 'store_payment_configs',
  ShippingZone: 'shipping_zones',
  ShippingZoneMethod: 'shipping_zone_methods',
  ShippingRateRule: 'shipping_rate_rules',
  StoreCarrierConfig: 'store_carrier_configs',
  Shipment: 'shipments',
  ShipmentEvent: 'shipment_events',
  Category: 'categories',
  Product: 'products',
  ProductVariant: 'product_variants',
  ProductImage: 'product_images',
  ProductCategory: 'product_categories',
  InventoryMovement: 'inventory_movements',
  StockReservation: 'stock_reservations',
  ProductImport: 'product_imports',
  Session: 'sessions',
  AuditLog: 'audit_log',
  Cart: 'carts',
  AbandonToken: 'abandon_tokens',
  RecoveryAttempt: 'recovery_attempts',
  NotificationLog: 'notification_logs',
  CartItem: 'cart_items',
  CheckoutSession: 'checkout_sessions',
  ManualShippingQuote: 'manual_shipping_quotes',
  Order: 'orders',
  OrderItem: 'order_items',
  OrderEvent: 'order_events',
};

const MODEL_BY_TABLE = Object.fromEntries(
  Object.entries(TABLE_BY_MODEL).map(([model, table]) => [table, model]),
);

const KEY_FIELDS_BY_MODEL: Record<string, string[]> = {
  ProductCategory: ['productId', 'categoryId'],
};

const IDENTITY_MODELS = new Set(['Tenant', 'User', 'Membership', 'Session']);
const NESTED_WRITE_OPERATORS = new Set([
  'connect',
  'create',
  'createMany',
  'connectOrCreate',
  'disconnect',
  'delete',
  'deleteMany',
  'set',
  'update',
  'updateMany',
  'upsert',
]);

const UNIQUE_SELECTORS: Record<string, Record<string, string[]>> = {
  Tenant: { id: ['id'], slug: ['slug'] },
  Membership: { id: ['id'], userId_tenantId: ['userId', 'tenantId'] },
  Store: { id: ['id'], tenantId_slug: ['tenantId', 'slug'] },
  StoreShippingConfig: { id: ['id'], storeId: ['storeId'] },
  StorePaymentConfig: { id: ['id'], storeId: ['storeId'] },
  StoreCarrierConfig: { id: ['id'], storeId_provider: ['storeId', 'provider'] },
  Shipment: {
    id: ['id'],
    tenantId_storeId_orderId: ['tenantId', 'storeId', 'orderId'],
  },
  ManualShippingQuote: {
    id: ['id'],
    tokenHash: ['tokenHash'],
    orderId: ['orderId'],
  },
};

interface FixtureRecord {
  model: string;
  table: string;
  keyFields: string[];
  key: Record<string, string>;
}

interface FixtureManifestEvent {
  type: 'intent' | 'created' | 'cancelled' | 'deleted';
  record: FixtureRecord;
}

interface FixtureScope {
  id: string;
  runId: string;
  manifestPath: string;
  records: Map<string, FixtureRecord>;
  upsertTargets: Map<string, { model: string; id: string }>;
  completed: boolean;
}

interface ForeignKey {
  constraintName: string;
  childSchema: string;
  childTable: string;
  parentSchema: string;
  parentTable: string;
  pairs: Array<{ childColumn: string; parentColumn: string }>;
}

interface ExistingFixture {
  node: string;
  record: FixtureRecord;
}

let activeScope: FixtureScope | undefined;

function keyFields(model: string): string[] {
  return KEY_FIELDS_BY_MODEL[model] ?? ['id'];
}

function keySignature(record: Pick<FixtureRecord, 'keyFields' | 'key'>): string {
  return JSON.stringify(record.keyFields.map((field) => record.key[field]));
}

function fixtureNode(record: FixtureRecord): string {
  return `${record.model}:${keySignature(record)}`;
}

function quoteIdentifier(identifier: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(identifier)) {
    throw new Error('Limpieza cancelada: identificador SQL no válido');
  }
  return `"${identifier}"`;
}

function currentScope(): FixtureScope {
  if (!activeScope || activeScope.completed) {
    throw new Error('No hay un alcance activo para registrar fixtures TEST');
  }
  return activeScope;
}

const RELATION_FIELDS_BY_MODEL = new Map(
  Prisma.dmmf.datamodel.models.map((model) => [
    model.name,
    new Set(model.fields.filter((field) => field.kind === 'object').map((field) => field.name)),
  ]),
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function assertNoNestedRelationWrites(model: string, args: unknown): void {
  const relationFields = RELATION_FIELDS_BY_MODEL.get(model);
  if (!relationFields) {
    throw new Error(`Escritura TEST no reconocida para el modelo ${model}`);
  }
  const relationWrite = (data: unknown): string | undefined => {
    if (!isRecord(data)) return undefined;
    for (const field of relationFields) {
      const nested = data[field];
      if (!isRecord(nested)) continue;
      const operator = Object.keys(nested).find((key) => NESTED_WRITE_OPERATORS.has(key));
      if (operator) return `${field}.${operator}`;
    }
    return undefined;
  };
  for (const data of writeDataForOperationFromArgs(args)) {
    const nestedWrite = relationWrite(data);
    if (nestedWrite) {
      throw new Error(
        `Escritura relacional anidada TEST no rastreable (${model}.${nestedWrite}); cree y registre cada fila explícitamente`,
      );
    }
  }
}

function writeDataForOperationFromArgs(args: unknown): unknown[] {
  if (!isRecord(args)) return [];
  const keys = ['data', 'create', 'update'];
  return keys.flatMap((key) => {
    const value = args[key];
    return Array.isArray(value) ? value : [value];
  });
}

function recordFromKey(model: string, key: Record<string, string>): FixtureRecord {
  const fields = keyFields(model);
  return { model, table: TABLE_BY_MODEL[model]!, keyFields: fields, key };
}

function uniqueSelectorSignature(
  model: string,
  selector: string,
  tuple: Record<string, unknown>,
): string {
  const fields = UNIQUE_SELECTORS[model]?.[selector];
  if (!fields || fields.some((field) => typeof tuple[field] !== 'string')) {
    throw new Error(`Selector único TEST incompleto para ${model}`);
  }
  return `${model}:${selector}:${JSON.stringify(fields.map((field) => tuple[field]))}`;
}

function exactWriteData(model: string, data: unknown): { data: unknown; records: FixtureRecord[] } {
  const fields = keyFields(model);
  const rows = Array.isArray(data) ? data : [data];
  const preparedRows: Record<string, unknown>[] = [];
  const records = rows.map((row) => {
    if (!isRecord(row)) {
      throw new Error(`Creación TEST sin datos identificables para ${model}`);
    }
    const prepared = { ...row };
    if (fields.length === 1 && fields[0] === 'id' && prepared['id'] === undefined) {
      prepared['id'] = randomUUID();
    }
    const key: Record<string, string> = {};
    for (const field of fields) {
      const value = prepared[field];
      if (typeof value !== 'string' || value.length === 0) {
        throw new Error(`Creación TEST debe proporcionar una clave exacta para ${model}.${field}`);
      }
      key[field] = value;
    }
    preparedRows.push(prepared);
    return recordFromKey(model, key);
  });
  return {
    data: Array.isArray(data) ? preparedRows : preparedRows[0],
    records,
  };
}

function appendManifestEvent(scope: FixtureScope, event: FixtureManifestEvent): void {
  appendFileSync(scope.manifestPath, `${JSON.stringify(event)}\n`, 'utf8');
}

export function assertSafeUpsert(
  model: string,
  args: unknown,
  runId: string,
  records: Iterable<FixtureRecord>,
): void {
  const selectors = UNIQUE_SELECTORS[model];
  if (!selectors || !isRecord(args)) {
    throw new Error(`Upsert TEST de ${model} no tiene un selector único permitido`);
  }
  const where = args['where'];
  const create = args['create'];
  if (!isRecord(where) || !isRecord(create)) {
    throw new Error(`Upsert TEST de ${model} no expone selector y creación verificables`);
  }
  const whereKeys = Object.keys(where);
  const uniqueKeys = whereKeys.filter((key) =>
    Object.prototype.hasOwnProperty.call(selectors, key),
  );
  if (whereKeys.length !== 1 || uniqueKeys.length !== 1) {
    throw new Error(`Upsert TEST de ${model} debe usar exactamente un selector único conocido`);
  }
  const selector = uniqueKeys[0]!;
  const fields = selectors[selector]!;
  const selectorValue = where[selector];
  const tuple =
    fields.length === 1 && selector === fields[0]
      ? { [fields[0]!]: selectorValue }
      : isRecord(selectorValue)
        ? selectorValue
        : undefined;
  if (
    !tuple ||
    Object.keys(tuple).length !== fields.length ||
    fields.some((field) => typeof tuple[field] !== 'string' || tuple[field] !== create[field])
  ) {
    throw new Error(`Upsert TEST de ${model} no conserva la misma clave en where y create`);
  }

  const registered = [...records];
  const isRegistered = (ownerModel: string, field: string, value: string): boolean =>
    registered.some((record) => record.model === ownerModel && record.key[field] === value);
  const safe =
    (model === 'Tenant' &&
      selector === 'slug' &&
      String(tuple['slug']).startsWith(`storevt-${runId}-`)) ||
    (model === 'Membership' &&
      selector === 'userId_tenantId' &&
      isRegistered('Tenant', 'id', String(tuple['tenantId'])) &&
      isRegistered('User', 'id', String(tuple['userId']))) ||
    (model === 'Store' &&
      selector === 'tenantId_slug' &&
      isRegistered('Tenant', 'id', String(tuple['tenantId']))) ||
    (model === 'StoreShippingConfig' &&
      selector === 'storeId' &&
      isRegistered('Store', 'id', String(tuple['storeId']))) ||
    (model === 'StorePaymentConfig' &&
      selector === 'storeId' &&
      isRegistered('Store', 'id', String(tuple['storeId']))) ||
    (model === 'StoreCarrierConfig' &&
      selector === 'storeId_provider' &&
      isRegistered('Store', 'id', String(tuple['storeId']))) ||
    (selector === 'id' && isRegistered(model, 'id', String(tuple['id'])));
  if (!safe) {
    throw new Error(`Upsert TEST de ${model} no demuestra propiedad de su selector único`);
  }
}

export function prepareFixtureUpsert(
  model: string,
  args: unknown,
  runId: string,
  records: Iterable<FixtureRecord>,
  upsertTargets: ReadonlyMap<string, { model: string; id: string }>,
): {
  where: { id: string };
  create: Record<string, unknown>;
  intent: FixtureRecord;
  selectorSignature: string;
} {
  const registered = [...records];
  assertSafeUpsert(model, args, runId, registered);
  if (!isRecord(args) || !isRecord(args['where']) || !isRecord(args['create'])) {
    throw new Error(`Upsert TEST de ${model} no expone selector y creación verificables`);
  }

  const selector = Object.keys(args['where'])[0]!;
  const fields = UNIQUE_SELECTORS[model]![selector]!;
  const selectorValue = args['where'][selector];
  const tuple =
    fields.length === 1 && selector === fields[0]
      ? { [fields[0]!]: selectorValue }
      : (selectorValue as Record<string, unknown>);
  const selectorSignature = uniqueSelectorSignature(model, selector, tuple);
  const isRegisteredId = (id: string): boolean =>
    registered.some(
      (record) =>
        record.model === model && record.keyFields.length === 1 && record.key['id'] === id,
    );

  let id: string;
  if (selector === 'id') {
    id = String(tuple['id']);
    if (!isRegisteredId(id)) {
      throw new Error(`Upsert TEST de ${model} no puede actualizar un ID ajeno al scope`);
    }
  } else {
    const target = upsertTargets.get(selectorSignature);
    id = target && target.model === model && isRegisteredId(target.id) ? target.id : randomUUID();
  }

  return {
    where: { id },
    create: { ...args['create'], id },
    intent: recordFromKey(model, { id }),
    selectorSignature,
  };
}

function fixtureRecordFromUnknown(value: unknown): FixtureRecord | undefined {
  if (!isRecord(value)) return undefined;
  const { model, table, keyFields: fields, key } = value;
  if (
    typeof model !== 'string' ||
    TABLE_BY_MODEL[model] !== table ||
    !Array.isArray(fields) ||
    !fields.every((field) => typeof field === 'string') ||
    !isRecord(key)
  ) {
    return undefined;
  }
  const expectedFields = keyFields(model);
  if (
    fields.length !== expectedFields.length ||
    fields.some((field, index) => field !== expectedFields[index]) ||
    Object.keys(key).length !== expectedFields.length ||
    expectedFields.some((field) => typeof key[field] !== 'string' || key[field] === '')
  ) {
    return undefined;
  }
  return {
    model,
    table,
    keyFields: expectedFields,
    key: Object.fromEntries(expectedFields.map((field) => [field, key[field] as string])),
  };
}

export function reportInterruptedFixtureManifests(tempDirectory = os.tmpdir()): void {
  const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  const names = readdirSync(tempDirectory).filter((name) => name.startsWith('storevt-fixtures-'));
  for (const name of names) {
    const match = new RegExp(`^storevt-fixtures-(${uuid})-(${uuid})\\.jsonl$`, 'i').exec(name);
    let content: string;
    try {
      content = readFileSync(path.join(tempDirectory, name), 'utf8');
    } catch {
      console.warn(
        `Manifiesto anterior de fixtures run=${match?.[1] ?? 'desconocido'} scope=${match?.[2] ?? 'desconocido'}; pendientes=[]; indeterminados=["archivo ilegible"]. No se limpiaron.`,
      );
      continue;
    }
    const pending = new Map<string, FixtureRecord>();
    const intents = new Map<string, FixtureRecord>();
    const indeterminate: string[] = match ? [] : ['nombre de manifiesto inválido'];
    if (content.length > 0 && !content.endsWith('\n')) {
      indeterminate.push('archivo final incompleto');
    }
    for (const line of content.split('\n').filter(Boolean)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line) as unknown;
      } catch {
        indeterminate.push('línea JSON ilegible');
        continue;
      }
      const event = isRecord(parsed) ? parsed : undefined;
      const record = fixtureRecordFromUnknown(event?.['record'] ?? parsed);
      if (!record) {
        indeterminate.push('registro incompleto o no reconocido');
        continue;
      }
      const signature = fixtureNode(record);
      if (!event || !('type' in event)) {
        pending.set(signature, record);
      } else if (event['type'] === 'intent') {
        intents.set(signature, record);
      } else if (event['type'] === 'created') {
        pending.set(signature, record);
        intents.delete(signature);
      } else if (event['type'] === 'cancelled' || event['type'] === 'deleted') {
        pending.delete(signature);
        intents.delete(signature);
      } else {
        indeterminate.push('tipo de evento desconocido');
      }
    }
    indeterminate.push(
      ...[...intents.values()].map(
        (record) => `${record.model}:${JSON.stringify(record.key)} (intención sin confirmar)`,
      ),
    );
    const pendingSummary = [...pending.values()].map(
      (record) => `${record.model}:${JSON.stringify(record.key)}`,
    );
    console.warn(
      `Manifiesto anterior de fixtures run=${match?.[1] ?? 'desconocido'} scope=${match?.[2] ?? 'desconocido'}; pendientes=${JSON.stringify(pendingSummary)}; indeterminados=${JSON.stringify(indeterminate)}. No se limpiaron.`,
    );
  }
}

export function beginTestFixtureScope(runId: string): FixtureScope {
  if (activeScope && !activeScope.completed) {
    throw new Error('No se puede reemplazar un alcance de fixtures TEST todavía activo');
  }
  const id = randomUUID();
  const manifestPath = path.join(os.tmpdir(), `storevt-fixtures-${runId}-${id}.jsonl`);
  const descriptor = openSync(manifestPath, 'wx', 0o600);
  closeSync(descriptor);
  const scope: FixtureScope = {
    id,
    runId,
    manifestPath,
    records: new Map(),
    upsertTargets: new Map(),
    completed: false,
  };
  activeScope = scope;
  return scope;
}

function recordResult(model: string, result: unknown): FixtureRecord[] {
  if (!TABLE_BY_MODEL[model]) {
    throw new Error(`Creación TEST no rastreable para el modelo ${model}`);
  }
  const scope = currentScope();
  const rows = Array.isArray(result) ? result : [result];
  const recorded: FixtureRecord[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') {
      throw new Error(`Creación TEST no devolvió una fila identificable para ${model}`);
    }
    const fields = keyFields(model);
    const key: Record<string, string> = {};
    for (const field of fields) {
      const value = (row as Record<string, unknown>)[field];
      if (typeof value !== 'string' || value.length === 0) {
        throw new Error(`Creación TEST no devolvió la clave completa de ${model}`);
      }
      key[field] = value;
    }
    const record = recordFromKey(model, key);
    const signature = fixtureNode(record);
    appendManifestEvent(scope, { type: 'created', record });
    scope.records.set(signature, record);
    recorded.push(record);
  }
  return recorded;
}

function rememberUniqueSelectors(
  scope: FixtureScope,
  model: string,
  data: unknown,
  records: FixtureRecord[],
): void {
  const selectors = UNIQUE_SELECTORS[model];
  if (!selectors) return;
  const rows = Array.isArray(data) ? data : [data];
  for (const row of rows) {
    if (!isRecord(row) || typeof row['id'] !== 'string') continue;
    const record = records.find(
      (candidate) =>
        candidate.model === model &&
        candidate.keyFields.length === 1 &&
        candidate.key['id'] === row['id'],
    );
    if (!record) continue;
    for (const [selector, fields] of Object.entries(selectors)) {
      if (fields.every((field) => typeof row[field] === 'string')) {
        const tuple = Object.fromEntries(fields.map((field) => [field, row[field]]));
        scope.upsertTargets.set(uniqueSelectorSignature(model, selector, tuple), {
          model,
          id: row['id'],
        });
      }
    }
  }
}

function withFixtureTracking(client: PrismaClient): PrismaClient {
  return client.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!model || !TABLE_BY_MODEL[model]) {
            if (
              operation === 'create' ||
              operation === 'createMany' ||
              operation === 'createManyAndReturn' ||
              operation === 'upsert'
            ) {
              throw new Error('La operación de escritura TEST no tiene registro de propiedad');
            }
            return query(args);
          }
          const createsRows =
            operation === 'create' ||
            operation === 'createMany' ||
            operation === 'createManyAndReturn' ||
            operation === 'upsert';
          if (createsRows) currentScope();
          assertNoNestedRelationWrites(model, args);
          if (operation === 'createMany') {
            throw new Error(
              `createMany de ${model} no expone IDs; use createManyAndReturn para registrar fixtures`,
            );
          }
          const scope = createsRows ? currentScope() : undefined;
          if (operation === 'upsert') {
            assertSafeUpsert(model, args, scope!.runId, scope!.records.values());
          }
          if (
            operation !== 'create' &&
            operation !== 'createManyAndReturn' &&
            operation !== 'upsert'
          ) {
            return query(args);
          }

          const fields = keyFields(model);
          const rawArgs = { ...(args as Record<string, unknown>) };
          const intents: FixtureRecord[] = [];
          let upsertPlan: ReturnType<typeof prepareFixtureUpsert> | undefined;
          if (operation === 'create' || operation === 'createManyAndReturn') {
            const prepared = exactWriteData(model, rawArgs['data']);
            rawArgs['data'] = prepared.data;
            intents.push(...prepared.records);
          } else if (operation === 'upsert') {
            upsertPlan = prepareFixtureUpsert(
              model,
              rawArgs,
              scope!.runId,
              scope!.records.values(),
              scope!.upsertTargets,
            );
            rawArgs['where'] = upsertPlan.where;
            rawArgs['create'] = upsertPlan.create;
            intents.push(upsertPlan.intent);
          }
          for (const record of intents) {
            appendManifestEvent(scope!, { type: 'intent', record });
          }
          const originalSelect = rawArgs['select'];
          const select =
            originalSelect && typeof originalSelect === 'object'
              ? (originalSelect as Record<string, unknown>)
              : undefined;
          const addedFields = select ? fields.filter((field) => select[field] !== true) : [];
          const trackedArgs =
            select && addedFields.length > 0
              ? ({
                  ...rawArgs,
                  select: {
                    ...select,
                    ...Object.fromEntries(fields.map((field) => [field, true])),
                  },
                } as typeof args)
              : (rawArgs as typeof args);
          const result: unknown = await query(trackedArgs);
          const createdRecords = recordResult(model, result);
          if (operation === 'upsert' && upsertPlan) {
            scope!.upsertTargets.set(upsertPlan.selectorSignature, {
              model,
              id: upsertPlan.intent.key['id']!,
            });
            rememberUniqueSelectors(scope!, model, rawArgs['create'], createdRecords);
          } else {
            rememberUniqueSelectors(scope!, model, rawArgs['data'], createdRecords);
          }
          const createdSignatures = new Set(createdRecords.map(fixtureNode));
          for (const record of intents) {
            if (!createdSignatures.has(fixtureNode(record))) {
              appendManifestEvent(scope!, { type: 'cancelled', record });
            }
          }
          if (addedFields.length === 0) {
            return result;
          }
          const removeAddedFields = (row: unknown): unknown => {
            if (!row || typeof row !== 'object' || Array.isArray(row)) {
              return row;
            }
            const copy = { ...(row as Record<string, unknown>) };
            addedFields.forEach((field) => delete copy[field]);
            return copy;
          };
          return Array.isArray(result) ? result.map(removeAddedFields) : removeAddedFields(result);
        },
      },
    },
  }) as PrismaClient;
}

export function installFixtureHarness(
  runId: string,
  identity: TestDatabaseIdentity,
  controlBackendPid: number,
): void {
  installTestDatabaseHarness({
    identity,
    runId,
    controlBackendPid,
    createPool(connectionString: string): Pool {
      return new GuardedTestPool(connectionString, identity, controlBackendPid);
    },
    trackClient: withFixtureTracking,
  });
}

export function createIndependentTestClient(): { client: PrismaClient; pool: Pool } {
  const pool = createIndependentTestPool();
  const client = withFixtureTracking(new PrismaClient({ adapter: new PrismaPg(pool) }));
  return { client, pool };
}

export function createIndependentTestPool(): Pool {
  assertTestDatabaseActive();
  const url = process.env['DATABASE_URL'];
  if (!url) {
    throw new Error('DATABASE_URL TEST no está disponible');
  }
  return new GuardedTestPool(url, currentScopeIdentity(), currentControlBackendPid());
}

function currentScopeIdentity(): TestDatabaseIdentity {
  const url = process.env['TEST_DATABASE_URL'];
  if (!url || url !== process.env['DATABASE_URL']) {
    throw new Error('TEST_DATABASE_URL no está disponible');
  }
  return getHarnessIdentity();
}

function getHarnessIdentity(): TestDatabaseIdentity {
  const identity = activeScopeIdentity;
  if (!identity) {
    throw new Error('La identidad PostgreSQL efectiva no fue inyectada al worker TEST');
  }
  return identity;
}

let activeScopeIdentity: TestDatabaseIdentity | undefined;
let activeControlPid: number | undefined;

export function configureFixtureIdentity(
  identity: TestDatabaseIdentity,
  controlBackendPid: number,
): void {
  activeScopeIdentity = identity;
  activeControlPid = controlBackendPid;
}

function currentControlBackendPid(): number {
  if (!activeControlPid) {
    throw new Error('El PID de la conexión de control TEST no fue inyectado');
  }
  return activeControlPid;
}

function keyWhere(records: FixtureRecord[], offset = 1): { sql: string; values: string[] } {
  const clauses = records.map((record, rowIndex) => {
    const values = record.keyFields.map((field, keyIndex) => {
      const parameter = offset + rowIndex * record.keyFields.length + keyIndex;
      return `${quoteIdentifier(field)} = $${parameter}`;
    });
    return `(${values.join(' AND ')})`;
  });
  return {
    sql: clauses.join(' OR '),
    values: records.flatMap((record) => record.keyFields.map((field) => record.key[field]!)),
  };
}

function tupleSignature(values: string[]): string {
  return JSON.stringify(values);
}

function tupleWhere(
  columns: string[],
  tuples: string[][],
  offset = 1,
): { sql: string; values: string[] } {
  const clauses = tuples.map((tuple, rowIndex) => {
    const values = columns.map(
      (column, columnIndex) =>
        `${quoteIdentifier(column)} = $${offset + rowIndex * columns.length + columnIndex}`,
    );
    return `(${values.join(' AND ')})`;
  });
  return { sql: clauses.join(' OR '), values: tuples.flat() };
}

async function cleanupFixtureScope(
  scope: FixtureScope,
  options: { preserveScope?: boolean; retainedModels?: Set<string> } = {},
): Promise<void> {
  if (scope.completed) {
    return;
  }
  const allRecords = [...scope.records.values()];
  const records = allRecords.filter((record) => !options.retainedModels?.has(record.model));
  const selectedNodes = new Set(records.map(fixtureNode));
  const db = getPrisma();
  if (records.length > 0 && !db) {
    throw new Error('Sin conexión a la base de datos TEST para limpiar fixtures propios');
  }
  if (records.length === 0) {
    if (!options.preserveScope) {
      scope.completed = true;
      if (existsSync(scope.manifestPath)) unlinkSync(scope.manifestPath);
      if (activeScope?.id === scope.id) activeScope = undefined;
    }
    return;
  }

  await db!.$transaction(
    async (tx) => {
      const triggers = await tx.$queryRaw<Array<{ tableName: string; triggerName: string }>>`
        SELECT rel.relname AS "tableName", tr.tgname AS "triggerName"
        FROM pg_trigger AS tr
        JOIN pg_class AS rel ON rel.oid = tr.tgrelid
        JOIN pg_namespace AS ns ON ns.oid = rel.relnamespace
        WHERE ns.nspname = 'public'
          AND NOT tr.tgisinternal
      `;
      const verifiedTriggers = new Map<string, string>([
        [TENANT_REQUIRE_OWNER_TRIGGER, 'tenants'],
        [MEMBERSHIP_REQUIRE_OWNER_TRIGGER, 'memberships'],
      ]);
      const unknownTriggers = triggers.filter(
        (trigger) => verifiedTriggers.get(trigger.triggerName) !== trigger.tableName,
      );
      if (unknownTriggers.length > 0) {
        throw new Error(
          `Limpieza cancelada: hay triggers PostgreSQL cuyo efecto no está verificado (${unknownTriggers
            .map((trigger) => `${trigger.tableName}.${trigger.triggerName}`)
            .join(', ')})`,
        );
      }

      const foreignKeyRows = await tx.$queryRaw<
        Array<{
          constraintName: string;
          childSchema: string;
          childTable: string;
          childColumn: string;
          parentSchema: string;
          parentTable: string;
          parentColumn: string;
        }>
      >`
        SELECT constraint_info.conname AS "constraintName",
               child_schema.nspname AS "childSchema",
               child.relname AS "childTable",
               child_column.attname AS "childColumn",
               parent_schema.nspname AS "parentSchema",
               parent.relname AS "parentTable",
               parent_column.attname AS "parentColumn"
        FROM pg_constraint AS constraint_info
        JOIN pg_class AS child ON child.oid = constraint_info.conrelid
        JOIN pg_namespace AS child_schema ON child_schema.oid = child.relnamespace
        JOIN pg_class AS parent ON parent.oid = constraint_info.confrelid
        JOIN pg_namespace AS parent_schema ON parent_schema.oid = parent.relnamespace
        JOIN LATERAL unnest(constraint_info.conkey) WITH ORDINALITY
          AS child_key(attnum, ordinality) ON true
        JOIN LATERAL unnest(constraint_info.confkey) WITH ORDINALITY
          AS parent_key(attnum, ordinality)
          ON parent_key.ordinality = child_key.ordinality
        JOIN pg_attribute AS child_column
          ON child_column.attrelid = child.oid
         AND child_column.attnum = child_key.attnum
        JOIN pg_attribute AS parent_column
          ON parent_column.attrelid = parent.oid
         AND parent_column.attnum = parent_key.attnum
        WHERE constraint_info.contype = 'f'
          AND (child_schema.nspname = 'public' OR parent_schema.nspname = 'public')
        ORDER BY child.relname, constraint_info.conname, child_key.ordinality
      `;
      const foreignKeyMap = new Map<string, ForeignKey>();
      for (const row of foreignKeyRows) {
        const key = `${row.childSchema}.${row.childTable}.${row.constraintName}`;
        const foreignKey = foreignKeyMap.get(key) ?? {
          constraintName: row.constraintName,
          childSchema: row.childSchema,
          childTable: row.childTable,
          parentSchema: row.parentSchema,
          parentTable: row.parentTable,
          pairs: [],
        };
        if (
          foreignKey.parentSchema !== row.parentSchema ||
          foreignKey.parentTable !== row.parentTable
        ) {
          throw new Error('Limpieza cancelada: constraint FK inconsistente');
        }
        foreignKey.pairs.push({
          childColumn: row.childColumn,
          parentColumn: row.parentColumn,
        });
        foreignKeyMap.set(key, foreignKey);
      }
      const foreignKeys = [...foreignKeyMap.values()];
      const recordsByModel = new Map<string, FixtureRecord[]>();
      for (const record of allRecords) {
        const group = recordsByModel.get(record.model) ?? [];
        group.push(record);
        recordsByModel.set(record.model, group);
      }
      const existingByModel = new Map<string, Map<string, ExistingFixture>>();
      for (const [model, modelRecords] of recordsByModel) {
        const where = keyWhere(modelRecords);
        const keySelect = modelRecords[0]!.keyFields
          .map((field) => `${quoteIdentifier(field)} AS ${quoteIdentifier(field)}`)
          .join(', ');
        const rows = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `SELECT ${keySelect} FROM public.${quoteIdentifier(modelRecords[0]!.table)} WHERE ${where.sql}`,
          ...where.values,
        );
        const existing = new Map<string, ExistingFixture>();
        for (const row of rows) {
          const source = modelRecords[0]!;
          const key = Object.fromEntries(
            source.keyFields.map((field) => [field, String(row[field])]),
          );
          const record = { ...source, key };
          existing.set(keySignature(record), { node: fixtureNode(record), record });
        }
        existingByModel.set(model, existing);
      }

      const edges = new Map<string, Set<string>>();
      const addEdge = (child: ExistingFixture, parent: ExistingFixture): void => {
        if (
          child.node === parent.node ||
          !selectedNodes.has(child.node) ||
          !selectedNodes.has(parent.node)
        ) {
          return;
        }
        const dependencies = edges.get(child.node) ?? new Set<string>();
        dependencies.add(parent.node);
        edges.set(child.node, dependencies);
      };

      for (const foreignKey of foreignKeys) {
        const childModel =
          foreignKey.childSchema === 'public' ? MODEL_BY_TABLE[foreignKey.childTable] : undefined;
        const parentModel =
          foreignKey.parentSchema === 'public' ? MODEL_BY_TABLE[foreignKey.parentTable] : undefined;
        const childRecords = childModel ? (recordsByModel.get(childModel) ?? []) : [];
        const parentRecords = parentModel ? (recordsByModel.get(parentModel) ?? []) : [];
        const selectedChildRecords = childRecords.filter((record) =>
          selectedNodes.has(fixtureNode(record)),
        );
        const selectedParentRecords = parentRecords.filter((record) =>
          selectedNodes.has(fixtureNode(record)),
        );
        if (selectedChildRecords.length === 0 && selectedParentRecords.length === 0) continue;
        if (!childModel || !parentModel) {
          throw new Error(
            `Limpieza cancelada: relación ${foreignKey.childTable}.${foreignKey.constraintName} no tiene propiedad completa`,
          );
        }
        const childKeyFields = keyFields(childModel);
        const parentKeyFields = keyFields(parentModel);
        const parentRows = existingByModel.get(parentModel) ?? new Map();
        const childRows = existingByModel.get(childModel) ?? new Map();
        if (foreignKey.pairs.length === 0) {
          throw new Error('Limpieza cancelada: FK sin columnas verificables');
        }

        const parentByTuple = new Map<string, { fixture: ExistingFixture; values: string[] }>();
        if (parentRows.size > 0) {
          const parentRecordsExisting = [...parentRows.values()].map((item) => item.record);
          const where = keyWhere(parentRecordsExisting);
          const keyProjection = parentKeyFields
            .map(
              (field, index) => `${quoteIdentifier(field)} AS ${quoteIdentifier(`__key_${index}`)}`,
            )
            .join(', ');
          const relationProjection = foreignKey.pairs
            .map(
              (pair, index) =>
                `${quoteIdentifier(pair.parentColumn)} AS ${quoteIdentifier(`__ref_${index}`)}`,
            )
            .join(', ');
          const parentLinks = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
            `SELECT ${keyProjection}, ${relationProjection} ` +
              `FROM public.${quoteIdentifier(foreignKey.parentTable)} WHERE ${where.sql}`,
            ...where.values,
          );
          for (const row of parentLinks) {
            const key = Object.fromEntries(
              parentKeyFields.map((field, index) => [field, String(row[`__key_${index}`])]),
            );
            const parent = parentRows.get(keySignature({ keyFields: parentKeyFields, key }));
            const values = foreignKey.pairs.map((_, index) => {
              const value = row[`__ref_${index}`];
              if (value === null || value === undefined) {
                throw new Error('Limpieza cancelada: clave de referencia nula en fila propia');
              }
              return String(value);
            });
            if (!parent) {
              throw new Error('Limpieza cancelada: la clave del padre no está registrada');
            }
            parentByTuple.set(tupleSignature(values), { fixture: parent, values });
          }
        }

        const selectedChildRows = [...childRows.values()].filter((item) =>
          selectedNodes.has(item.node),
        );
        if (selectedChildRows.length > 0) {
          const childRecordsExisting = selectedChildRows.map((item) => item.record);
          const where = keyWhere(childRecordsExisting);
          const keyProjection = childKeyFields
            .map(
              (field, index) => `${quoteIdentifier(field)} AS ${quoteIdentifier(`__key_${index}`)}`,
            )
            .join(', ');
          const relationProjection = foreignKey.pairs
            .map(
              (pair, index) =>
                `${quoteIdentifier(pair.childColumn)} AS ${quoteIdentifier(`__fk_${index}`)}`,
            )
            .join(', ');
          const childLinks = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
            `SELECT ${keyProjection}, ${relationProjection} ` +
              `FROM public.${quoteIdentifier(foreignKey.childTable)} WHERE ${where.sql}`,
            ...where.values,
          );
          for (const row of childLinks) {
            const values = foreignKey.pairs.map((_, index) => row[`__fk_${index}`]);
            if (values.some((value) => value === null || value === undefined)) continue;
            const parent = parentByTuple.get(tupleSignature(values.map(String)));
            if (!parent) {
              throw new Error(
                `Limpieza cancelada: ${childModel} referencia una entidad fuera del run`,
              );
            }
            const key = Object.fromEntries(
              childKeyFields.map((field, index) => [field, String(row[`__key_${index}`])]),
            );
            const child = childRows.get(keySignature({ keyFields: childKeyFields, key }));
            if (!child) {
              throw new Error('Limpieza cancelada: la fila dependiente no está registrada');
            }
            addEdge(child, parent.fixture);
          }
        }

        const deletingParentTuples = [...parentByTuple.values()].filter((parent) =>
          selectedNodes.has(parent.fixture.node),
        );
        if (deletingParentTuples.length > 0) {
          const childColumns = foreignKey.pairs.map((pair) => pair.childColumn);
          const where = tupleWhere(
            childColumns,
            deletingParentTuples.map((parent) => parent.values),
          );
          const keyProjection = childKeyFields
            .map(
              (field, index) => `${quoteIdentifier(field)} AS ${quoteIdentifier(`__key_${index}`)}`,
            )
            .join(', ');
          const relationProjection = foreignKey.pairs
            .map(
              (pair, index) =>
                `${quoteIdentifier(pair.childColumn)} AS ${quoteIdentifier(`__fk_${index}`)}`,
            )
            .join(', ');
          const referencedChildren = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
            `SELECT ${keyProjection}, ${relationProjection} ` +
              `FROM public.${quoteIdentifier(foreignKey.childTable)} WHERE ${where.sql}`,
            ...where.values,
          );
          for (const row of referencedChildren) {
            const key = Object.fromEntries(
              childKeyFields.map((field, index) => [field, String(row[`__key_${index}`])]),
            );
            const child = childRows.get(keySignature({ keyFields: childKeyFields, key }));
            const tuple = tupleSignature(
              foreignKey.pairs.map((_, index) => String(row[`__fk_${index}`])),
            );
            const parent = parentByTuple.get(tuple);
            if (!child || !parent || !selectedNodes.has(child.node)) {
              throw new Error(
                `Limpieza cancelada: dependencia externa o retenida sobre ${foreignKey.parentTable}`,
              );
            }
            addEdge(child, parent.fixture);
          }
        }
      }

      const allExisting = [...existingByModel.values()].flatMap((rows) => [...rows.values()]);
      const deletingExisting = allExisting.filter((item) => selectedNodes.has(item.node));
      const incoming = new Map(deletingExisting.map((item) => [item.node, 0]));
      for (const dependencies of edges.values()) {
        for (const dependency of dependencies) {
          if (selectedNodes.has(dependency)) {
            incoming.set(dependency, (incoming.get(dependency) ?? 0) + 1);
          }
        }
      }
      const ready = deletingExisting.filter((item) => incoming.get(item.node) === 0);
      const ordered: ExistingFixture[] = [];
      while (ready.length > 0) {
        const item = ready.pop()!;
        ordered.push(item);
        for (const dependency of edges.get(item.node) ?? []) {
          const next = (incoming.get(dependency) ?? 0) - 1;
          incoming.set(dependency, next);
          if (next === 0) {
            const dependent = deletingExisting.find((candidate) => candidate.node === dependency);
            if (dependent) ready.push(dependent);
          }
        }
      }
      if (ordered.length !== deletingExisting.length) {
        throw new Error('Limpieza cancelada: ciclo de relaciones entre fixtures');
      }

      let deleted = 0;
      for (const item of ordered) {
        const where = keyWhere([item.record]);
        const result = await tx.$executeRawUnsafe(
          `DELETE FROM public.${quoteIdentifier(item.record.table)} WHERE ${where.sql}`,
          ...where.values,
        );
        if (result !== 1) {
          throw new Error('Limpieza cancelada: cambió la propiedad de un fixture registrado');
        }
        deleted += result;
      }
      console.info(
        `Fixtures TEST del scope: ${records.length} IDs registrados, ${deleted} filas propias eliminadas.`,
      );
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 },
  );

  for (const record of records) {
    appendManifestEvent(scope, { type: 'deleted', record });
    scope.records.delete(fixtureNode(record));
    for (const [signature, target] of scope.upsertTargets) {
      if (
        target.model === record.model &&
        record.keyFields.length === 1 &&
        target.id === record.key['id']
      ) {
        scope.upsertTargets.delete(signature);
      }
    }
  }
  if (!options.preserveScope) {
    scope.completed = true;
    if (existsSync(scope.manifestPath)) unlinkSync(scope.manifestPath);
    if (activeScope?.id === scope.id) activeScope = undefined;
  }
}

export async function cleanCurrentFixtureScope(): Promise<void> {
  const scope = currentScope();
  await cleanupFixtureScope(scope, {
    preserveScope: true,
    retainedModels: IDENTITY_MODELS,
  });
}

// Equivalente al antiguo cleanCatalogTables: conserva identidad, tiendas y
// auditoría; limpia catálogo, carritos, pedidos, reservas y configuración de
// envíos creados por el run.
const CATALOG_RETAINED_MODELS = new Set([...IDENTITY_MODELS, 'Store', 'AuditLog']);

export async function cleanCatalogFixtureScope(): Promise<void> {
  const scope = currentScope();
  await cleanupFixtureScope(scope, {
    preserveScope: true,
    retainedModels: CATALOG_RETAINED_MODELS,
  });
}

export async function cleanAndRestartFixtureScope(): Promise<void> {
  const scope = currentScope();
  await cleanupFixtureScope(scope);
  beginTestFixtureScope(scope.runId);
}

export async function cleanActiveFixtureScope(): Promise<void> {
  if (activeScope && !activeScope.completed) {
    await cleanupFixtureScope(activeScope);
  }
}

export function currentFixtureIds(model: string): string[] {
  return [...currentScope().records.values()]
    .filter((record) => record.model === model)
    .map((record) =>
      record.keyFields.length === 1 ? record.key[record.keyFields[0]!]! : keySignature(record),
    );
}
