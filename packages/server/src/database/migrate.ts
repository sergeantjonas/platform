import { setTimeout as sleep } from 'node:timers/promises';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate as runMigrations } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import { connectionTo, readDatabaseUrl } from './connection.ts';

// Any number, as long as every version of this package has the same one.
const LOCK = 7265;
// Everyone who needs the table waits behind a migration that waits for it.
const WAIT_FOR_TABLE = '2s';
const TRIES = 5;
const PAUSE_SECONDS = 5;
/** How the process then ends. The deployer tries it again a minute later. */
const TABLE_IN_USE = 75;
const CONNECT_MS = 10_000;

/**
 * Runs the migrations in `folder` that the database does not have yet, all in
 * one transaction. For `migrate.ts`, which the deployer starts as a process of
 * its own: when a table stays in use, this ends the process with exit code 75.
 * Any other failure is thrown. Nothing has changed after either.
 */
export async function migrate(folder: string): Promise<void> {
  const url = readDatabaseUrl();
  if (url === undefined) throw new Error('There is no DATABASE_URL, so nothing to migrate.');
  // Drizzle would do nothing and call that a success, and the version goes live.
  if (readMigrationFiles({ migrationsFolder: folder }).length === 0) {
    throw new Error(`There are no migrations in ${folder}.`);
  }
  for (let left = TRIES - 1; !(await tryOnce(url, folder)); left -= 1) {
    if (left === 0) {
      console.error('A table stayed in use, so nothing has changed.');
      process.exit(TABLE_IN_USE);
    }
    console.log(`A table is in use. Trying again in ${PAUSE_SECONDS} seconds.`);
    await sleep(PAUSE_SECONDS * 1_000);
  }
  console.log('The database has every migration.');
}

/** Returns `false` when a table was in use. */
async function tryOnce(url: string, folder: string): Promise<boolean> {
  const client = new Client({ ...connectionTo(url), connectionTimeoutMillis: CONNECT_MS });
  // The query that is under way then fails with the same error.
  client.on('error', () => {});
  await client.connect();
  try {
    // Ends with the connection. Another run may take as long as it needs, so
    // this comes before the limit on waiting.
    await client.query('select pg_advisory_lock($1)', [LOCK]);
    await client.query(`set lock_timeout = '${WAIT_FOR_TABLE}'`);
    await runMigrations(drizzle({ client }), { migrationsFolder: folder });
    return true;
  } catch (error) {
    if (isTableInUse(error)) return false;
    throw error;
  } finally {
    await client.end();
  }
}

/** Waited too long, or waited for someone who waited for this migration. */
function isTableInUse(error: unknown): boolean {
  // Drizzle wraps what Postgres says.
  const { code } = ((error as Error).cause ?? error) as { code?: string };
  return code === '55P03' || code === '40P01';
}
