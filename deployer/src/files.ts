import { open, readFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Version } from './deploy.ts';

/** All the deployer remembers about a project. Everything else it asks Docker. */
export type Facts = {
  /** The last version that passed its watch. */
  lastGood: Version | null;
  /** Deploy numbers that are not tried again. */
  failed: number[];
  /** Only while a deploy with a database has no result yet. */
  underWay?: UnderWay | undefined;
  /** Only while a restore that someone asked for has no result yet. */
  restoring?: Restoring | undefined;
  /** The deployer stopped the project for a restore, and has to start it again. */
  stoppedToRestore?: true | undefined;
  /**
   * The deployer stopped containers of the last good version to make way for the next.
   * Only until one of the two runs.
   */
  stoppedToSwap?: true | undefined;
  /**
   * The database has the memory that a failed version asked for. Only until it has that of
   * the last good one again, or the next version gives it its own.
   */
  otherMemory?: true | undefined;
  /**
   * The database was away, or is about to be, while visitors use the last good version.
   * Only until that answers again.
   */
  databaseWasAway?: true | undefined;
  /** The last good version could not be brought back, and the history says so. */
  down?: true | undefined;
};

export type Restoring = {
  /** Of the request. */
  askedAt: string;
  /** The first time. It gets ten minutes, also when it was cut off. */
  startedAt: string;
};

/** What a deploy did with its database, as far as nothing else tells. */
export type UnderWay = {
  deployNumber: number;
  /** Its dump is complete, and no migration ran before that. */
  dumped: boolean;
  /** Rounds that ended because a table was in use. */
  busyRounds: number;
  /** Its database went away in its watch, which is not held against it once. */
  databaseWentAway: boolean;
};

const FACTS = 'facts.json';

export async function readFacts(directory: string): Promise<Facts> {
  try {
    return JSON.parse(await readFile(join(directory, FACTS), 'utf8'));
  } catch (error) {
    // Only a missing file means a new project. One that cannot be read must not
    // pass for that: the running version would count as having no way back.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { lastGood: null, failed: [] };
    throw error;
  }
}

export function writeFacts(directory: string, facts: Facts): Promise<void> {
  return replaceFile(join(directory, FACTS), `${JSON.stringify(facts, null, 2)}\n`);
}

/** For a file with a password in it: nobody else can read it. */
export const PRIVATE = 0o600;

/**
 * Leaves the old or the new content, also when the power goes in between. It is
 * the new content from the moment that this is done.
 */
export async function replaceFile(path: string, content: string, mode?: number): Promise<void> {
  const temporary = `${path}.new`;
  const file = await open(temporary, 'w', mode);
  try {
    // One that was left by an earlier call keeps the mode it had.
    if (mode !== undefined) await file.chmod(mode);
    await file.writeFile(content);
    await file.sync();
  } finally {
    await file.close();
  }
  await moveInPlace(temporary, path);
}

/** Replaces a file only when that changes it, and returns whether it did. */
export async function keepCopy(path: string, content: string): Promise<boolean> {
  const before = await readFile(path, 'utf8').catch(() => undefined);
  if (before === content) return false;
  await replaceFile(path, content);
  return true;
}

/** Gives a complete file its real name, and waits until the disk has that too. */
export async function moveInPlace(temporary: string, path: string): Promise<void> {
  await rename(temporary, path);
  await syncFolder(dirname(path));
}

/** Waits until the disk has the names of what is in a folder. */
export async function syncFolder(path: string): Promise<void> {
  const folder = await open(path);
  try {
    await folder.sync();
  } finally {
    await folder.close();
  }
}
