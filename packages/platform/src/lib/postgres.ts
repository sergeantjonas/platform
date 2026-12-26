import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { databaseService, MAKE_DATA, SERVICE, setUp } from './database.ts';
import { CheckFailed } from './run.ts';

/** No secret: only this machine can reach the databases that get it. */
export const PASSWORD = 'local';
const READY_SECONDS = 30;

/**
 * A Postgres with the settings of the server, for Compose on this machine. It
 * makes its data by itself when it starts without any. The deployer does that
 * apart, because it has to see first whose data there is.
 */
export function ownDatabaseService(volume: string) {
  const { entrypoint, ...service } = databaseService(volume);
  // Compose would fill in what comes after a single dollar.
  const start = `${MAKE_DATA}\nexec "$@"`.replaceAll('$', () => '$$');
  return {
    ...service,
    environment: { MAKE: 'yes' },
    entrypoint: ['sh', '-c', start, 'sh', ...entrypoint],
  };
}

/**
 * Waits until the project can sign in, after making the role and the database
 * where they are missing. `compose` is the command with its file and its name.
 */
export async function letIn(compose: string[]): Promise<void> {
  const psql = ['psql', '--username', 'postgres', '--no-psqlrc', '--output', '/dev/null'];
  const command = [...compose, 'exec', '--no-TTY', SERVICE, ...psql];
  const deadline = Date.now() + READY_SECONDS * 1000;
  for (;;) {
    const { status, stderr } = spawnSync('docker', command, {
      input: setUp(PASSWORD),
      encoding: 'utf8',
      timeout: Math.max(1, deadline - Date.now()),
    });
    if (status === 0) return;
    if (Date.now() >= deadline) {
      throw new CheckFailed(
        `The database was not ready within ${READY_SECONDS} seconds:\n${stderr.trim()}`,
      );
    }
    await sleep(100);
  }
}
