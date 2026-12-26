import { randomBytes } from 'node:crypto';
import {
  DATABASE_IMAGE,
  databaseService,
  MAKE_DATA,
  makerArguments,
} from '../../../packages/platform/src/lib/database.ts';
import { makeApp, timeLeft, untilItWorks } from '../database.ts';
import { docker } from '../docker.ts';
import { restoreDump } from '../dump.ts';
import { type Tables, tablesIn } from './databases.ts';

/** For a Postgres that starts from nothing. */
const READY_MS = 60_000;
/** Also for the image, which is not here yet when it is newer than the databases. */
const LIMIT_MS = 10 * 60 * 1000;

/**
 * Restores a dump in a Postgres of its own, made like that of a project, and
 * throws when that fails or when a table that has to be there is not. `name` is
 * for its container and its volume. Nothing of it stays.
 */
export async function testRestore(name: string, dump: string, needed: Tables): Promise<void> {
  const deadline = performance.now() + LIMIT_MS;
  // A night that was cut off leaves its own behind.
  await remove(name, deadline);
  try {
    const { entrypoint, command } = databaseService(name);
    await docker(
      [
        ...['run', '--detach', '--name', name, ...makerArguments(name), '--env', 'MAKE=yes'],
        ...[DATABASE_IMAGE, '-c', `${MAKE_DATA}\nexec "$@"`, 'sh', ...entrypoint, ...command],
      ],
      timeLeft(deadline),
    );
    const ready = performance.now() + READY_MS;
    await untilItWorks(ready, () => makeApp(name, randomBytes(32).toString('hex'), ready));
    await restoreDump(name, 'app', dump, deadline);
    const wrong = differences(needed, await tablesIn(name));
    if (wrong.length > 0) throw new Error(`after a restore, ${wrong.join(' and ')}`);
  } finally {
    await remove(name, performance.now() + READY_MS);
  }
}

/** What is not there any more. More than what is needed is not wrong. */
function differences(needed: Tables, restored: Tables): string[] {
  return Object.entries(needed).flatMap(([table, filled]) => {
    if (!(table in restored)) return [`the table ${table} is not there`];
    return filled && !restored[table] ? [`the table ${table} is empty`] : [];
  });
}

async function remove(name: string, deadline: number): Promise<void> {
  // Docker refuses this while it is already removing it.
  await untilItWorks(deadline, async () => {
    await docker(['rm', '--force', name], timeLeft(deadline));
    await docker(['volume', 'rm', '--force', name], timeLeft(deadline));
  });
}
