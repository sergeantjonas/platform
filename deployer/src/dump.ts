import { mkdir, open, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { databaseContainerOf, timeLeft } from './database.ts';
import type { Project } from './deploy.ts';
import { dockerWithFile } from './docker.ts';
import { moveInPlace, PRIVATE, syncFolder } from './files.ts';

/** For the dump and for reading it back, together. */
const LIMIT_MS = 2 * 60 * 1000;
const LIST_MS = 10_000;
const KEPT = 5;
const PARTIAL = '.partial';
/** Of the dump from before a deploy. */
export const nameOf = (deployNumber: number) => `before-${deployNumber}.dump`;
// The nightly dumps are in the same folder, and are not for this program to remove.
const OURS = /^before-\d+\.dump(\.partial)?$/;

/**
 * Dumps the database of a project before a deploy changes it. Throws when there
 * is no complete dump at the end, which says nothing about the version.
 */
export async function dumpBefore(
  project: Project,
  deployNumber: number,
  backupsDirectory: string,
): Promise<void> {
  try {
    const folder = await makeFolder(backupsDirectory, project.name);
    await dump(await databaseContainerOf(project), join(folder, nameOf(deployNumber)));
  } catch (error) {
    throw new Error(`cannot dump its database: ${(error as Error).message}`);
  }
}

/** Makes the folder for the dumps of a project when it is not there, and returns its path. */
export async function makeFolder(backupsDirectory: string, name: string): Promise<string> {
  const folder = join(backupsDirectory, name);
  // Only this one. When the folder above it is not there, the server does not
  // keep it, and the dumps would go when the deployer is replaced.
  await mkdir(folder, { mode: 0o700 }).catch((error) => {
    if (error.code !== 'EEXIST') throw error;
  });
  await syncFolder(backupsDirectory);
  return folder;
}

/** Puts a dump of the database at `path`, which is there only once it is complete. */
export async function dump(container: string, path: string): Promise<void> {
  const deadline = performance.now() + LIMIT_MS;
  const partial = `${path}${PARTIAL}`;
  try {
    const output = await open(partial, 'w', PRIVATE);
    try {
      const what = ['--username', 'postgres', '--format', 'custom', 'app'];
      await inDatabase(container, ['pg_dump', ...what], { output: output.fd }, deadline);
      await output.sync();
    } finally {
      await output.close();
    }
    // Reads all of the data, and not only the list of tables at the start.
    await readDump(container, ['--file', '/dev/null'], partial, deadline);
    await moveInPlace(partial, path);
  } catch (error) {
    // On a full disk it would be in everyone's way.
    await rm(partial, { force: true });
    throw error;
  }
}

/**
 * Puts the data of a dump in a database that is there and empty: all of it, or
 * nothing. Everything belongs to `app` then, also what somebody else owned where
 * the dump was made, and rights for other roles are left out: a project has none.
 */
export async function restoreDump(
  container: string,
  database: string,
  path: string,
  deadline: number,
): Promise<void> {
  // Signed in as the administrator, who then acts as `app`.
  const into = ['--username', 'postgres', '--dbname', database];
  const owner = ['--no-owner', '--no-privileges', '--role', 'app'];
  const whole = ['--exit-on-error', '--single-transaction'];
  await readDump(container, [...into, ...owner, ...whole], path, deadline);
}

/**
 * When a dump was made, as it says itself. The time of the file can be that of a copy,
 * and would then be too late.
 */
export async function madeAt(container: string, path: string): Promise<Date> {
  const list = await readDump(container, ['--list'], path, performance.now() + LIST_MS);
  // Without a zone of its own, because the containers of databases have none but this one.
  const [, day, time] = /^; Archive created at (\S+) (\S+) UTC$/m.exec(list) ?? [];
  if (!day || !time) throw new Error(`${path} does not say when it was made`);
  return new Date(`${day}T${time}Z`);
}

async function readDump(
  container: string,
  options: string[],
  path: string,
  deadline: number,
): Promise<string> {
  const input = await open(path);
  try {
    return await inDatabase(container, ['pg_restore', ...options], { input: input.fd }, deadline);
  } finally {
    await input.close();
  }
}

/**
 * Runs a command beside the database. It goes on in there when what started it
 * is killed. So it has the limit too, or every round would leave one more behind.
 */
function inDatabase(
  container: string,
  command: string[],
  files: { input?: number; output?: number },
  deadline: number,
): Promise<string> {
  const left = timeLeft(deadline);
  const limit = ['timeout', String(Math.ceil(left / 1000))];
  return dockerWithFile(['exec', '--interactive', container, ...limit, ...command], files, left);
}

/** Leaves the one of this deploy and the last ones before it, and nothing that was cut off. */
export async function removeOldDumps(
  project: Project,
  deployNumber: number,
  backupsDirectory: string,
): Promise<void> {
  const folder = join(backupsDirectory, project.name);
  // Apart from the others: with a clock that was set back it would not be the newest.
  const files = (await readdir(folder)).filter(
    (file) => OURS.test(file) && file !== nameOf(deployNumber),
  );
  const dumps = await Promise.all(
    files
      .filter((file) => !file.endsWith(PARTIAL))
      .map(async (file) => ({ file, madeAt: (await stat(join(folder, file))).mtimeMs })),
  );
  // By time and not by number: a project that was removed starts at 1 again.
  dumps.sort((one, other) => other.madeAt - one.madeAt);
  const old = dumps.slice(KEPT - 1).map(({ file }) => file);
  const cutOff = files.filter((file) => file.endsWith(PARTIAL));
  await Promise.all([...old, ...cutOff].map((file) => rm(join(folder, file))));
}
