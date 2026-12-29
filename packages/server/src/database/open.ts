import {
  defineRelations,
  type ExtractTablesFromSchema,
  type ExtractTablesWithRelations,
} from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { type DatabaseCheck, setDatabaseCheck } from '../database-check.ts';
import type { Server } from '../schemas.ts';
import { clientThatAsks } from './client.ts';
import { connectionTo, readDatabaseUrl } from './connection.ts';

/** What `openDatabase` returns: `Database<typeof schema>`. */
export type Database<Schema extends Record<string, unknown>> = NodePgDatabase<
  ExtractTablesWithRelations<Record<never, never>, ExtractTablesFromSchema<Schema>>
> & { $client: Pool };

// Postgres has 20 places, and keeps 3 for its administrator. During a deploy the
// old version and the check of the new one both take these and one for `/health`,
// beside the nightly dump and a person who looks. So 6 would fit too, and that is
// not faster: Postgres has one processor.
const CONNECTIONS = 5;

// A server that stops waits for its requests, and gives up after 8 seconds. One
// that waits for a connection and then for a query stays within that.
const CONNECT_MS = 2_000;
const QUERY_MS = 5_000;

// `/health` first connects, when it has to, and then asks. The deployer calls 2
// seconds without an answer no answer.
const CHECK_STEP_MS = 750;

// Without an address `pg` would try the one that most databases on a laptop
// have. This is no server but a path, so nothing is there, and the error says why.
const NOWHERE = 'postgres:///none?host=/there-is-no-DATABASE_URL';

/**
 * Opens the project's database for as long as the app runs. `schema` is
 * everything that `schema.ts` exports. Call it once, right after `createServer`.
 */
export function openDatabase<Schema extends Record<string, unknown>>(
  app: Server,
  schema: Schema,
): Database<Schema> {
  const url = readDatabaseUrl();
  if (url === undefined) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('This project has a database, and there is no DATABASE_URL.');
    }
    // `platform contract` makes the app to read its routes, and asks nothing.
    app.log.warn('no DATABASE_URL, so every query fails');
  }
  const connection = connectionTo(url ?? NOWHERE);

  const health = new Pool({
    ...connection,
    max: 1,
    connectionTimeoutMillis: CHECK_STEP_MS,
    query_timeout: CHECK_STEP_MS,
    // Stays open, so a check does not have to sign in first.
    idleTimeoutMillis: 0,
  });
  health.on('error', () => {});
  setDatabaseCheck(app, checkWith(health, app));

  const pool = new Pool({
    ...connection,
    Client: clientThatAsks(health, (message) => app.log.warn(message)),
    max: CONNECTIONS,
    // One stays, so a quiet site does not sign in again for every visit: 0.1
    // against 2 ms for a small query, measured on the laptop.
    min: 1,
    connectionTimeoutMillis: CONNECT_MS,
    statement_timeout: QUERY_MS,
    // One that waits for something else keeps its locks, and so stops a migration.
    idle_in_transaction_session_timeout: QUERY_MS,
  });
  // When the database restarts, every connection reports an error, and one that
  // nobody listens to ends the server. The next query makes a new connection.
  pool.on('connect', (client) => {
    client.on('error', (error) => app.log.warn(error, 'lost a connection to the database'));
  });
  pool.on('error', () => {});

  // By now every request has its answer.
  app.addHook('onClose', async () => {
    await pool.end();
    await health.end();
  });

  return drizzle({ client: pool, relations: defineRelations(schema) }) as Database<Schema>;
}

function checkWith(pool: Pool, app: Server): DatabaseCheck {
  let answers = true;
  const ask = async () => {
    try {
      await pool.query('select 1');
      if (!answers) app.log.info('the database answers again');
      answers = true;
    } catch (error) {
      // Asked every few seconds, so only the first of a row is in the log.
      if (answers) app.log.error(error, 'the database does not answer');
      answers = false;
    }
    return answers;
  };
  // Whoever asks meanwhile gets the same answer, so nobody waits for two.
  let asking: Promise<boolean> | undefined;
  return () => {
    asking ??= ask().finally(() => {
      asking = undefined;
    });
    return asking;
  };
}
