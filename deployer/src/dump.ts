import { mkdir, open, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { databaseContainerOf } from './database.ts';
import type { Project } from './deploy.ts';
import { dockerWithFile } from './docker.ts';
import { moveInPlace, PRIVATE, syncFolder } from './files.ts';

/** For the dump and for reading it back, together. */
const LIMIT_MS = 2 * 60 * 1000;
const KEPT = 5;
const PARTIAL = '.partial';
const nameOf = (deployNumber: number) => `before-${deployNumber}.dump`;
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
  const folder = join(backupsDirectory, project.name);
  try {
    // Only this one. When the folder above it is not there, the server does not
    // keep it, and the dumps would go when the deployer is replaced.
    await mkdir(folder, { mode: 0o700 }).catch((error) => {
      if (error.code !== 'EEXIST') throw error;
    });
    await syncFolder(backupsDirectory);
    await dump(await databaseContainerOf(project), join(folder, nameOf(deployNumber)));
  } catch (error) {
    throw new Error(`cannot dump its database: ${(error as Error).message}`);
  }
}

/** Puts a dump of the database at `path`, which is there only once it is complete. */
async function dump(container: string, path: string): Promise<void> {
  const deadline = performance.now() + LIMIT_MS;
  const partial = `${path}${PARTIAL}`;
  // What runs in the container goes on when the command that started it is
  // killed. So it has the limit too, or every round would leave one more behind.
  const inDatabase = (command: string[], files: { input?: number; output?: number }) => {
    const left = Math.max(1, Math.ceil(deadline - performance.now()));
    const limit = ['timeout', String(Math.ceil(left / 1000))];
    return dockerWithFile(['exec', '--interactive', container, ...limit, ...command], files, left);
  };
  try {
    const output = await open(partial, 'w', PRIVATE);
    try {
      const what = ['--username', 'postgres', '--format', 'custom', 'app'];
      await inDatabase(['pg_dump', ...what], { output: output.fd });
      await output.sync();
    } finally {
      await output.close();
    }
    // Reads all of the data, and not only the list of tables at the start.
    const input = await open(partial);
    try {
      await inDatabase(['pg_restore', '--file', '/dev/null'], { input: input.fd });
    } finally {
      await input.close();
    }
    await moveInPlace(partial, path);
  } catch (error) {
    // On a full disk it would be in everyone's way.
    await rm(partial, { force: true });
    throw error;
  }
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
