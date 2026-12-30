// The databases on a laptop and in the pipeline. The Postgres is the one of the
// server, and only what surrounds it differs.

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATABASE_IMAGE, databaseService, MAKE_DATA, MIGRATION_FILE, setUp } from './database.ts';
import { CheckFailed, read, run } from './run.ts';

/** No secret: these databases hold nothing real, and listen on this machine only. */
export const PASSWORD = 'local';
const READY_SECONDS = 30;

/**
 * A Postgres with the settings of the server, for Compose on this machine. It
 * makes its data by itself when it starts without any. The deployer does that
 * apart, because it has to see first whose data there is.
 */
export function ownDatabaseService(volume: string, memory: number | undefined) {
  const { entrypoint, ...service } = databaseService(volume, memory);
  // Compose would fill in what comes after a single dollar.
  const start = `${MAKE_DATA}\nexec "$@"`.replaceAll('$', () => '$$');
  return {
    ...service,
    environment: { MAKE: 'yes' },
    entrypoint: ['sh', '-c', start, 'sh', ...entrypoint],
  };
}

/** Pulls it with its progress on screen, which Compose would do without a word. */
export function needDatabaseImage(): void {
  if (read('docker', ['image', 'inspect', DATABASE_IMAGE]) === undefined) {
    run('docker', ['pull', DATABASE_IMAGE]);
  }
}

/**
 * Waits until the project can sign in, after making the role and the database
 * where they are missing. `exec` is the Docker command that runs something in
 * its container.
 */
export async function letIn(
  exec: string[],
  isGone: () => boolean = () => false,
  deadline = Date.now() + READY_SECONDS * 1000,
): Promise<void> {
  for (;;) {
    const { status, stderr } = psql(exec, setUp(PASSWORD), {
      limitMs: Math.max(1, deadline - Date.now()),
    });
    if (status === 0) return;
    if (isGone() || Date.now() >= deadline) {
      throw new CheckFailed(
        `The database was not ready within ${READY_SECONDS} seconds:\n${stderr.trim()}`,
      );
    }
    await sleep(50);
  }
}

/**
 * Waits until this machine reaches the port of the database. OrbStack opens it apart
 * from Docker, and once held all new ones back for 14 seconds, around an update of its
 * helper.
 */
export async function untilOpen(
  port: number,
  isGone: () => boolean,
  deadline: number,
): Promise<void> {
  for (;;) {
    const socket = connect(port, '127.0.0.1');
    try {
      // A connection can also get no answer at all.
      await once(socket, 'connect', { signal: AbortSignal.timeout(1_000) });
      return;
    } catch (error) {
      if (isGone() || Date.now() >= deadline) {
        throw new CheckFailed(
          `Docker says that the database is on port ${port}, and nothing answers there: ${(error as Error).message}`,
        );
      }
    } finally {
      socket.destroy();
    }
    await sleep(50);
  }
}

function psql(exec: string[], sql: string, { database = 'postgres', limitMs = 0 } = {}) {
  const command = ['psql', '--username', 'postgres', '--dbname', database];
  const options = ['--no-psqlrc', '--quiet', '--tuples-only', '--no-align'];
  return spawnSync('docker', [...exec, ...command, ...options, '--set', 'ON_ERROR_STOP=1'], {
    input: sql,
    encoding: 'utf8',
    // Zero means no limit.
    timeout: limitMs,
  });
}

/** Runs SQL as the administrator, and fails with what Postgres said. */
export function ask(container: string, sql: string, database = 'postgres'): string {
  const { status, stdout, stderr } = psql(execIn(container), sql, { database });
  if (status !== 0) throw new CheckFailed(`The database refused it: ${stderr.trim()}`);
  return stdout.trim();
}

/** Where `app` finds a database on this machine. */
export const localUrl = (port: number, database = 'app') =>
  `postgres://app:${PASSWORD}@127.0.0.1:${port}/${database}`;

/**
 * Runs the project's migrations, in a process of their own as on the server:
 * `migrate` of @vyoh/server ends the process that it runs in. What they say is
 * only shown when they fail.
 */
export function runMigrations(url: string, folder = '.'): void {
  const { status, stdout, stderr } = spawnSync(process.execPath, [MIGRATION_FILE], {
    cwd: folder,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: url },
  });
  if (status !== 0) {
    throw new CheckFailed(
      `${MIGRATION_FILE} ended with exit code ${status}:\n${stdout}${stderr}`.trimEnd(),
    );
  }
}

const execIn = (container: string) => ['exec', '--interactive', container];

export type Throwaway = {
  container: string;
  port: number;
  stop: () => Promise<void>;
};

// What it holds may be lost, so it does not wait for a disk.
const IN_A_HURRY = ['fsync=off', 'synchronous_commit=off', 'full_page_writes=off'];
// Room for data in memory, with a copy per test file.
const MEMORY = '1g';

// More than once, because a Postgres that is still starting ignores the first.
const UNTIL_INPUT_ENDS =
  '"$@" & cat >/dev/null; while kill -INT $! 2>/dev/null; do sleep 0.1; done; wait';

/**
 * Starts an empty Postgres with its data in memory, or on the disk when there
 * can be much of it. It is gone when `stop` is called, and also when this process
 * is killed: it ends when its input does.
 */
export async function startThrowaway(project: string, { onDisk = false } = {}): Promise<Throwaway> {
  needDatabaseImage();
  const container = `${project}_test_${randomBytes(4).toString('hex')}`;
  const { user, entrypoint, command } = databaseService('');
  const owned = 'uid=70,gid=70';
  // A volume without a name goes with its container.
  const data = onDisk
    ? ['--volume', '/var/lib/postgresql']
    : ['--tmpfs', `/var/lib/postgresql:${owned}`];
  const settings = [...IN_A_HURRY, 'max_wal_size=128MB', 'max_connections=100'];
  const child = spawn(
    'docker',
    [
      ...['run', '--rm', '--interactive', '--init', '--name', container, '--user', user],
      ...['--memory', MEMORY, '--publish', '127.0.0.1::5432', '--read-only', '--tmpfs', '/tmp'],
      ...['--tmpfs', `/var/run/postgresql:${owned}`, ...data],
      ...['--env', 'MAKE=yes', '--entrypoint', 'sh', DATABASE_IMAGE, '-c'],
      ...[`${MAKE_DATA}\n${UNTIL_INPUT_ENDS}`, 'sh'],
      ...[...entrypoint, ...command, ...settings.flatMap((setting) => ['-c', setting])],
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  );
  let said = '';
  const listen = (text: string) => {
    said += text;
  };
  child.stderr.on('data', listen);
  const gone = once(child, 'exit');
  const stop = async () => {
    child.stdin.end();
    await gone;
  };
  const isGone = () => child.exitCode !== null;
  try {
    const deadline = Date.now() + READY_SECONDS * 1000;
    await letIn(execIn(container), isGone, deadline);
    const port = Number(read('docker', ['port', container, '5432'])?.split(':').at(-1));
    if (!port) throw new CheckFailed('Docker does not say on which port the database is.');
    await untilOpen(port, isGone, deadline);
    // What Postgres says from now on is in the answers too, and a watch lasts long.
    child.stderr.off('data', listen).resume();
    return { container, port, stop };
  } catch (error) {
    await stop();
    throw new CheckFailed(`${(error as Error).message}\nIts log:\n${said.trim()}`);
  }
}
