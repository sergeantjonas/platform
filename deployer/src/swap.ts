import { databaseContainersOf, untilItWorks } from './database.ts';
import type { Project } from './deploy.ts';
import { DockerRefused, docker } from './docker.ts';

const LIMIT_MS = 30_000;
/** What Postgres calls the sessions of this file, to find one that was left behind. */
const SESSION = 'restore';

/** Whether there is a database with this name beside the others. */
export async function hasDatabase(container: string, name: string): Promise<boolean> {
  const answer = await administer(
    container,
    `select count(*) from pg_database where datname = '${name}';`,
  );
  return answer === '1';
}

/** Makes an empty database for the project, also when an earlier one is still being filled. */
export async function makeDatabase(container: string, name: string): Promise<void> {
  await removeDatabase(container, name);
  await administer(container, `create database ${name} owner app;`);
}

export async function removeDatabase(container: string, name: string): Promise<void> {
  await administer(container, `drop database if exists ${name} with (force);`);
}

/**
 * Puts a database in the place of `app`, which is called `before` from then on.
 * Both or neither. Someone else can use `app`, such as the nightly dump, and it
 * waits for that.
 */
export async function putInPlace(container: string, name: string, before: string): Promise<void> {
  const deadline = performance.now() + LIMIT_MS;
  const swap = `begin;
alter database app rename to ${before};
alter database ${name} rename to app;
commit;`;
  await untilItWorks(deadline, () => administer(container, swap));
}

/**
 * Ends what a call that was cut off left at work in there. It goes on by itself,
 * and could swap the databases when nobody counts on it any more.
 */
export async function endLeftovers(project: Project): Promise<void> {
  const containers = await databaseContainersOf(project);
  const container = containers.find((one) => one.status === 'running');
  if (!container) return;
  try {
    await administer(
      container.id,
      `select pg_terminate_backend(pid, 5000) from pg_stat_activity
        where application_name = '${SESSION}' and pid <> pg_backend_pid();`,
    );
  } catch (error) {
    // A Postgres that is still starting has nothing at work either.
    if (!(error instanceof DockerRefused)) throw error;
  }
}

/** As the administrator, and beside all databases: none can be renamed from within. */
function administer(container: string, sql: string): Promise<string> {
  const env = ['--env', `PGAPPNAME=${SESSION}`];
  const psql = ['psql', '--username', 'postgres', '--no-psqlrc', '--quiet'];
  const options = ['--tuples-only', '--no-align', '--set', 'ON_ERROR_STOP=1'];
  const command = ['exec', '--interactive', ...env, container, ...psql, ...options, 'postgres'];
  return docker(command, LIMIT_MS, sql);
}
