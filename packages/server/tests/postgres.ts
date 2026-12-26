import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import {
  DATABASE_IMAGE,
  databaseService,
  MAKE_DATA,
  setUp,
} from '../../platform/src/lib/database.ts';

/**
 * Starts a Postgres for one test file, with the settings and the sign-in that a
 * project has on the server. `beforeAll` has to return `remove`.
 */
export async function startPostgres() {
  const name = `vyoh-server-test-${randomUUID()}`;
  // Fixed, because Docker picks another one when the container starts again.
  const port = await freePort();
  const password = randomBytes(16).toString('hex');
  const { user, entrypoint, command } = databaseService(name);
  const remove = () => docker(['rm', '--force', '--volumes', name]);
  await docker([
    ...['run', '--detach', '--name', name, '--user', user],
    ...['--publish', `127.0.0.1:${port}:5432`, '--volume', '/var/lib/postgresql'],
    ...['--env', 'MAKE=yes', '--entrypoint', 'sh', DATABASE_IMAGE],
    ...['-c', `${MAKE_DATA}\nexec "$@"`, 'sh', ...entrypoint, ...command],
    // Here it has the servers of several tests at once.
    ...['-c', 'max_connections=100'],
  ]);

  /** As the administrator. Returns one line per row. */
  const ask = async (sql: string, database = 'postgres') => {
    const options = ['--no-psqlrc', '--quiet', '--tuples-only', '--no-align'];
    const psql = ['psql', '--username', 'postgres', '--dbname', database, ...options];
    const stop = ['--set', 'ON_ERROR_STOP=1'];
    return (await docker(['exec', '--interactive', name, ...psql, ...stop], sql)).trim();
  };
  try {
    await until(() =>
      ask(setUp(password)).then(
        () => true,
        () => false,
      ),
    );
  } catch (error) {
    await remove();
    throw error;
  }

  return {
    remove,
    ask,
    /** Makes an empty database, and returns its name and its address. */
    make: async (database = `test_${randomBytes(6).toString('hex')}`) => {
      await ask(`create database ${database} owner app`);
      return { database, url: `postgres://app:${password}@127.0.0.1:${port}/${database}` };
    },
    connectionsTo: async (database: string) =>
      Number(await ask(`select count(*) from pg_stat_activity where datname = '${database}'`)),
    stop: () => docker(['stop', name]),
    start: () => docker(['start', name]),
    pause: () => docker(['pause', name]),
    unpause: () => docker(['unpause', name]),
  };
}

/** Looks again until it is so, and fails when that takes too long. */
export async function until(isSo: () => Promise<boolean>, seconds = 60): Promise<void> {
  const deadline = performance.now() + seconds * 1_000;
  while (!(await isSo())) {
    if (performance.now() > deadline) throw new Error(`Not so within ${seconds} seconds.`);
    await wait(50);
  }
}

function docker(args: string[], input = ''): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('docker', args, (error, stdout, stderr) => {
      if (error) reject(new Error(`docker ${args[0]}: ${stderr || error.message}`));
      else resolve(stdout);
    });
    // Docker can be gone before it has read this. Then it says why.
    child.stdin?.on('error', () => {}).end(input);
  });
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}
