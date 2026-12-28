import { readdir, rm, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { dump, makeFolder } from '../dump.ts';
import { moveInPlace } from '../files.ts';
import { tryAgain } from './ask.ts';
import { containerOn, type Database, type Tables, tablesIn } from './databases.ts';
import type { Place } from './places.ts';
import { seal } from './seal.ts';
import { testRestore } from './test-restore.ts';

export type Options = {
  /** Its dumps are named after it. */
  startedAt: Date;
  backupsDirectory: string;
  recipient: string;
  places: Place[];
  /** In bytes. */
  minimumFree: number;
  /** After the first attempt to send a copy. It is twice as long after the second. */
  retryAfterMs: number;
  /** How long a database that does not run may take to come back. */
  comesBackMs: number;
  log: (message: string) => void;
};

export type Result = {
  ok: boolean;
  /** For people: a title, and a line about each database. */
  report: string;
  /** Why it failed, each with what it is about. */
  faults: string[];
  databases: Looked[];
};

/** What came of one database. It is in the result when it failed too. */
export type Looked = {
  name: string;
  /** Of its dump. */
  bytes?: number | undefined;
  /** Whether the dump could be restored. */
  tested: boolean;
  /** Where its copy went. */
  places: string[];
};

const KEPT_MS = 14 * 24 * 60 * 60 * 1000;
/** A dump has this behind its name until it could be restored. */
const UNTESTED = '.untested';
const SEALED = '.age';
// The other dumps in the folder are the deployer's, or put there by hand.
const DUMP = /^nightly-[\dTZ-]+\.dump$/;
const CUT_OFF = /^nightly-[\dTZ-]+\.dump(\.untested\.partial|\.age)$/;
const FAILED = /^nightly-[\dTZ-]+\.dump\.untested$/;

/**
 * Makes a copy of every database, tests it and sends it away. One that fails
 * does not keep the others from theirs, and makes the whole night a failure.
 */
export async function night(databases: Database[], options: Options): Promise<Result> {
  const { startedAt, log } = options;
  const lines: string[] = [];
  const wrong: string[] = [];
  const looked: Looked[] = [];
  const add = (name: string, size: string | undefined, faults: string[]) => {
    const lineOf = (faults: string[]) =>
      `${name}: ${[size, ...faults.map((fault) => `FAILED: ${fault}`)].filter(Boolean).join(', ')}`;
    log(lineOf(faults));
    const shown = faults.map(withoutData);
    lines.push(lineOf(shown));
    wrong.push(...shown.map((fault) => `${name}: ${fault}`));
  };

  // One at a time: the projects need the server too.
  for (const database of databases) {
    log(`backing up ${database.project}`);
    // Their dumps would have the same name, so one would take the place of the other.
    const twice = databases.filter(({ project }) => project === database.project).length > 1;
    const { faults, ...rest } = twice
      ? {
          ...NOTHING,
          faults: [`the volume ${database.volume} is not the only one with this name`],
        }
      : await backUp(database, options);
    add(database.project, rest.bytes === undefined ? undefined : textOf(rest.bytes), faults);
    // The label can be anything, and pulse refuses a name that is empty or longer.
    looked.push({ name: (database.project || database.volume).slice(0, 100), ...rest });
  }
  if (databases.length === 0) add('databases', 'none', []);
  // At the end, with the new dumps on it.
  const { free, fault } = await roomIn(options);
  add('disk', free === undefined ? undefined : `${textOf(free)} free`, fault ? [fault] : []);

  const title = `The backup of ${startedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  const ok = wrong.length === 0;
  const report = [`${title} ${ok ? 'is done' : 'FAILED'}.`, '', ...lines].join('\n');
  return { ok, report, faults: wrong, databases: looked };
}

type BackedUp = Omit<Looked, 'name'> & { faults: string[] };
const NOTHING = { tested: false, places: [] };

async function backUp({ project, volume }: Database, options: Options): Promise<BackedUp> {
  const { startedAt, backupsDirectory, recipient, places, retryAfterMs, log } = options;
  const done: BackedUp = { tested: false, places: [], faults: [] };
  try {
    // It becomes a folder, and part of the name of the copy.
    if (!/^[a-z0-9][a-z0-9-]*$/.test(project)) {
      throw new Error(`the label of the volume ${volume} is no name for a project`);
    }
    const folder = await makeFolder(backupsDirectory, project);
    await remove(folder, CUT_OFF);
    const time = startedAt
      .toISOString()
      .replace(/\.\d+Z$/, 'Z')
      .replaceAll(':', '-');
    const name = `nightly-${time}.dump`;
    const path = join(folder, name);
    const untested = `${path}${UNTESTED}`;
    const container = await running(volume, options.comesBackMs);
    const needed = await dumpIt(container, untested).catch(because('it cannot be dumped'));
    done.bytes = (await stat(untested)).size;
    // Not before: one that could not be restored can be all there is of a day.
    await remove(folder, FAILED, untested);
    await testRestore(`${volume}_test`, untested, needed).catch(
      because('its dump cannot be restored'),
    );
    done.tested = true;
    await moveInPlace(untested, path);
    // Not before there is a new one that is good: otherwise the last good one
    // could go while every night fails.
    await removeOld(folder, name);

    const sealed = `${path}${SEALED}`;
    try {
      await seal(recipient, path, sealed).catch(because('its copy cannot be sealed'));
      for (const place of places) {
        // The others still get theirs when one place fails.
        await tryAgain(
          () => place.send(sealed, `${project}/${name}${SEALED}`),
          retryAfterMs,
          log,
        ).then(
          () => done.places.push(place.name),
          (error) => done.faults.push(`not sent to ${place.name}: ${error.message}`),
        );
      }
    } finally {
      await rm(sealed, { force: true });
    }
  } catch (error) {
    done.faults.push((error as Error).message);
  }
  return done;
}

/**
 * What Postgres says about a fault can have a row in it, and the report leaves
 * the server. The log has all of it.
 */
const withoutData = (line: string) => line.replace(/ (DETAIL|CONTEXT|HINT|Command was):.*$/, '');

const because = (what: string) => (error: Error) => {
  throw new Error(`${what}: ${error.message}`);
};

/**
 * Dumps a database, and returns what a restore of the dump must have. A table
 * can come, go, fill up or become empty meanwhile, so that is only what was so
 * before and after.
 */
async function dumpIt(container: string, path: string): Promise<Tables> {
  const before = await tablesIn(container);
  await dump(container, path);
  const after = await tablesIn(container);
  const both = Object.entries(before).filter(([table]) => table in after);
  return Object.fromEntries(both.map(([table, filled]) => [table, filled && !!after[table]]));
}

/** A deploy can be replacing its container, and one that crashed starts again. */
async function running(volume: string, comesBackMs: number): Promise<string> {
  const deadline = performance.now() + comesBackMs;
  for (;;) {
    const container = await containerOn(volume);
    if (container) return container;
    if (performance.now() >= deadline) throw new Error('it does not run');
    await sleep(1_000);
  }
}

async function remove(folder: string, which: RegExp, except?: string): Promise<void> {
  const files = (await readdir(folder)).filter((file) => which.test(file));
  const paths = files.map((file) => join(folder, file)).filter((path) => path !== except);
  await Promise.all(paths.map((path) => rm(path)));
}

async function removeOld(folder: string, newest: string): Promise<void> {
  const dumps = (await readdir(folder)).filter((file) => DUMP.test(file) && file !== newest);
  for (const file of dumps) {
    // By when it came here and not by its name, so an old copy that someone
    // brought back stays as long as any other.
    const { mtimeMs } = await stat(join(folder, file));
    if (Date.now() - mtimeMs > KEPT_MS) await rm(join(folder, file));
  }
}

async function roomIn({ backupsDirectory, minimumFree }: Options) {
  try {
    const { bavail, bsize } = await statfs(backupsDirectory);
    const free = bavail * bsize;
    return free < minimumFree ? { free, fault: `less than ${textOf(minimumFree)} free` } : { free };
  } catch (error) {
    return { fault: `cannot see how much is free: ${(error as Error).message}` };
  }
}

function textOf(bytes: number): string {
  const units = ['kB', 'MB', 'GB'];
  let value = bytes / 1000;
  while (value >= 1000 && units.length > 1) {
    value /= 1000;
    units.shift();
  }
  return `${value.toFixed(1)} ${units[0]}`;
}
