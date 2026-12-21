const { execFileSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const { Client } = require('pg');

const containerId = process.env.TEST_DB_CI_SERVICE_CONTAINER_ID;
const connectionString = process.env.TEST_DATABASE_URL;
const migrationConnectionString = process.env.DATABASE_URL;
const githubEnv = process.env.GITHUB_ENV;

function fail() {
  throw new Error('La identidad del servicio PostgreSQL efímero no pudo verificarse');
}

async function main() {
  if (
    !containerId ||
    !/^[0-9a-f]{12,64}$/i.test(containerId) ||
    !connectionString ||
    migrationConnectionString !== connectionString ||
    !githubEnv
  ) {
    fail();
  }

  let controlOutput;
  try {
    controlOutput = execFileSync(
      'docker',
      ['exec', containerId, 'pg_controldata', '/var/lib/postgresql/data'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
  } catch {
    fail();
  }
  const expectedSystemIdentifier = controlOutput.match(/Database system identifier:\s*(\d+)/)?.[1];
  if (!expectedSystemIdentifier) {
    fail();
  }

  const endpoint = new URL(connectionString);
  if (
    !['postgres:', 'postgresql:'].includes(endpoint.protocol) ||
    endpoint.hostname.toLowerCase() !== 'localhost' ||
    endpoint.port !== '5432' ||
    decodeURIComponent(endpoint.username) !== 'postgres' ||
    endpoint.password.length === 0 ||
    decodeURIComponent(endpoint.pathname.slice(1)) !== 'ecommerce_saas_test' ||
    endpoint.searchParams.getAll('schema').length !== 1 ||
    endpoint.searchParams.get('schema') !== 'public' ||
    [...endpoint.searchParams.keys()].some((key) => key !== 'schema') ||
    endpoint.hash !== ''
  ) {
    fail();
  }

  const client = new Client({
    connectionString,
    application_name: 'storevt-ci-test-preflight',
    connectionTimeoutMillis: 5_000,
    query_timeout: 5_000,
  });
  try {
    await client.connect();
    await client.query('BEGIN READ ONLY');
    const result = await client.query(
      `SELECT current_database() AS database,
              current_user AS username,
              current_schema() AS schema,
              current_setting('search_path') AS "searchPath",
              inet_server_addr()::text AS "serverAddress",
              inet_server_port() AS "serverPort",
              version() AS version,
              current_setting('server_version_num')::integer AS "versionNumber",
              (SELECT system_identifier::text FROM pg_control_system()) AS "systemIdentifier"`,
    );
    const identity = result.rows[0];
    if (
      !identity ||
      identity.database !== 'ecommerce_saas_test' ||
      identity.username !== 'postgres' ||
      identity.schema !== 'public' ||
      !identity.searchPath
        .split(',')
        .some((schema) => schema.trim().replaceAll('"', '') === 'public') ||
      !identity.serverAddress ||
      identity.serverPort !== 5432 ||
      !identity.version.startsWith('PostgreSQL 16.') ||
      identity.versionNumber < 160000 ||
      identity.versionNumber >= 170000 ||
      identity.systemIdentifier !== expectedSystemIdentifier
    ) {
      fail();
    }
    await client.query('ROLLBACK');
    appendFileSync(
      githubEnv,
      `TEST_DB_EXPECTED_SYSTEM_IDENTIFIER=${expectedSystemIdentifier}\n`,
      'utf8',
    );
    process.stdout.write('Preflight de identidad PostgreSQL CI: verificado.\n');
  } finally {
    await client.end().catch(() => undefined);
  }
}

main().catch(() => {
  process.stderr.write('Preflight PostgreSQL CI abortado: identidad no verificada.\n');
  process.exitCode = 1;
});
