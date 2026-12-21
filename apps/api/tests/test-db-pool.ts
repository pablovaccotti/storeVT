import { Pool, type PoolClient, type QueryConfig, type QueryResultRow } from 'pg';
import type { TestDatabaseIdentity } from '../src/lib/test-db-harness.js';

export const TEST_DB_LOCK_CLASS_ID = 1_398_031_956;
export const TEST_DB_ACTIVE_LOCK_OBJECT_ID = 1;
export const TEST_DB_ADMISSION_LOCK_OBJECT_ID = 2;

const IDENTITY_QUERY = `SELECT current_database() AS database,
                               current_user AS username,
                               current_schema() AS schema,
                               current_setting('search_path') AS "searchPath",
                               inet_server_addr()::text AS "serverAddress",
                               inet_server_port() AS "serverPort",
                               version() AS version,
                               current_setting('server_version_num')::integer AS "versionNumber",
                               (SELECT system_identifier::text FROM pg_control_system()) AS "systemIdentifier"`;

const CONTROL_LOCK_QUERY = `SELECT (
  current_database() = $4
  AND current_user = $5
  AND EXISTS (
    SELECT 1
    FROM pg_stat_activity AS activity
    JOIN pg_locks AS lock
      ON lock.pid = activity.pid
     AND lock.locktype = 'advisory'
     AND lock.granted
     AND lock.classid = $1::oid
     AND lock.objid = $2::oid
     AND lock.objsubid = 2
    WHERE activity.pid = $3
      AND activity.datname = current_database()
      AND activity.usename = current_user
  )
) AS alive`;

const CONTROL_LOST_MESSAGE = 'La conexión de control TEST perdió su lock de ejecución';

// Las sentencias de control de transacción no deben llevar un SELECT previo:
// PostgreSQL exige que SET TRANSACTION sea la primera sentencia de la
// transacción y ROLLBACK/SAVEPOINT deben poder ejecutarse en una transacción
// abortada. Ninguna de ellas escribe datos de negocio, por lo que se dejan
// pasar; el resto de las sentencias, incluido COMMIT, se verifican.
const UNGUARDED_STATEMENT =
  /^(?:BEGIN|START\s+TRANSACTION|SET\s+TRANSACTION|ROLLBACK|SAVEPOINT|RELEASE\s+SAVEPOINT)\b/i;

// Solo se omite una sentencia de control aislada (con `;` final opcional). Un
// string con varias sentencias se verifica siempre para que `BEGIN; INSERT ...`
// no evada la guarda al evaluar solo el prefijo.
function isUnguardedStatement(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const statement = trimmed.endsWith(';') ? trimmed.slice(0, -1).trim() : trimmed;
  if (!statement || statement.includes(';')) return false;
  return UNGUARDED_STATEMENT.test(statement);
}

function queryText(args: unknown[]): string {
  const first = args[0];
  if (typeof first === 'string') return first;
  if (first && typeof first === 'object' && 'text' in first) {
    const text = (first as QueryConfig).text;
    return typeof text === 'string' ? text : '';
  }
  return '';
}

function isAbortedTransactionError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === '25P02'
  );
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

export class GuardedTestPool extends Pool {
  constructor(
    connectionString: string,
    private readonly expectedIdentity: TestDatabaseIdentity,
    private readonly controlBackendPid: number,
  ) {
    super({ connectionString });
  }

  override connect(): Promise<PoolClient>;
  override connect(
    callback: (
      err: Error | undefined,
      client: PoolClient | undefined,
      done: (release?: unknown) => void,
    ) => void,
  ): void;
  override connect(
    callback?: (
      err: Error | undefined,
      client: PoolClient | undefined,
      done: (release?: unknown) => void,
    ) => void,
  ): Promise<PoolClient> | void {
    if (callback) {
      super.connect((err, client, done) => {
        if (err || !client) {
          callback(err ?? new Error('No se pudo abrir una conexión TEST'), undefined, done);
          return;
        }
        void this.guard(client).then(
          () => {
            const guarded = this.wrapClient(client);
            callback(undefined, guarded, (release?: unknown) => guarded.release(release as never));
          },
          () => {
            done(new Error('La conexión no pertenece a la instancia TEST validada'));
            callback(
              new Error('La conexión no pertenece a la instancia TEST validada'),
              undefined,
              done,
            );
          },
        );
      });
      return;
    }

    return super.connect().then(async (client) => {
      try {
        await this.guard(client);
        return this.wrapClient(client);
      } catch {
        client.release(new Error('La conexión no pertenece a la instancia TEST validada'));
        throw new Error('La conexión no pertenece a la instancia TEST validada');
      }
    });
  }

  private wrapClient(client: PoolClient): PoolClient {
    let released = false;
    const destroy = (error: Error): void => {
      if (released) return;
      released = true;
      client.release(error);
    };
    // `pg` no admite dos consultas simultáneas sobre el mismo cliente (y en
    // pg 9 deja de encolarlas). La guarda y la sentencia original se ejecutan
    // en serie por cliente; dentro de una transacción Prisma ya las emite en
    // serie, y las llamadas externas no pueden pisarse entre sí.
    let queue: Promise<void> = Promise.resolve();
    const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
      const result = queue.then(task, task);
      queue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    };
    const verify = (text: string): Promise<void> =>
      isUnguardedStatement(text)
        ? Promise.resolve()
        : this.verifyControl(client).catch((error: unknown) => {
            // Una transacción ya abortada solo admite ROLLBACK/SAVEPOINT. Se
            // deja pasar la sentencia original para conservar el error nativo
            // de PostgreSQL y permitir la recuperación de la transacción.
            if (isAbortedTransactionError(error)) return;
            throw error;
          });
    const run = (args: unknown[], callback?: (...callbackArgs: unknown[]) => void): unknown => {
      const text = queryText(args);
      if (callback) {
        void enqueue(async () => {
          try {
            await verify(text);
          } catch (error: unknown) {
            const failure = toError(error);
            destroy(failure);
            callback(failure);
            return;
          }
          await new Promise<void>((resolve) => {
            try {
              (client.query as (...queryArgs: unknown[]) => void)(
                ...args,
                (error: unknown, result: unknown) => {
                  try {
                    callback(error, result);
                  } finally {
                    resolve();
                  }
                },
              );
            } catch (error) {
              callback(error);
              resolve();
            }
          });
        });
        return undefined;
      }
      return enqueue(async () => {
        try {
          await verify(text);
        } catch (error: unknown) {
          const failure = toError(error);
          destroy(failure);
          throw failure;
        }
        return (client.query as (...queryArgs: unknown[]) => Promise<QueryResultRow>)(...args);
      });
    };
    const query = (...args: unknown[]): unknown => {
      const last = args.at(-1);
      if (typeof last === 'function') {
        return run(args.slice(0, -1), last as (...callbackArgs: unknown[]) => void);
      }
      return run(args);
    };
    const release = (error?: Error | boolean): void => {
      if (released) return;
      released = true;
      client.release(error);
    };
    return new Proxy(client, {
      get(target, property) {
        if (property === 'query') return query;
        if (property === 'release') return release;
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as PoolClient;
  }

  private async guard(client: PoolClient): Promise<void> {
    const identity = await client.query<TestDatabaseIdentity>(IDENTITY_QUERY);
    const actual = identity.rows[0];
    if (
      !actual ||
      actual.database !== this.expectedIdentity.database ||
      actual.username !== this.expectedIdentity.username ||
      actual.schema !== this.expectedIdentity.schema ||
      actual.searchPath !== this.expectedIdentity.searchPath ||
      actual.serverAddress !== this.expectedIdentity.serverAddress ||
      actual.serverPort !== this.expectedIdentity.serverPort ||
      actual.version !== this.expectedIdentity.version ||
      actual.versionNumber !== this.expectedIdentity.versionNumber ||
      actual.systemIdentifier !== this.expectedIdentity.systemIdentifier
    ) {
      throw new Error('La identidad de la conexión no coincide con el preflight TEST');
    }

    const lock = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock_shared($1::integer, $2::integer) AS acquired',
      [TEST_DB_LOCK_CLASS_ID, TEST_DB_ACTIVE_LOCK_OBJECT_ID],
    );
    if (lock.rows[0]?.acquired !== true) {
      throw new Error('No se pudo adquirir el lock compartido de la ejecución TEST');
    }
    await this.verifyControl(client);
  }

  private async verifyControl(client: PoolClient): Promise<void> {
    const control = await client.query<{ alive: boolean }>(CONTROL_LOCK_QUERY, [
      TEST_DB_LOCK_CLASS_ID,
      TEST_DB_ACTIVE_LOCK_OBJECT_ID,
      this.controlBackendPid,
      this.expectedIdentity.database,
      this.expectedIdentity.username,
    ]);
    if (control.rows[0]?.alive !== true) {
      throw new Error(CONTROL_LOST_MESSAGE);
    }
  }
}
