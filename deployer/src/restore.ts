import { lstat, readFile, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { migrateNameOf, takeDown } from './compose.ts';
import { databaseContainerOf, databaseUrlIn } from './database.ts';
import {
  type Job,
  type Options,
  type Project,
  type Resumed,
  repairDatabase,
  settle,
  withLiveVersion,
} from './deploy.ts';
import { containersOf, docker, labelsOf } from './docker.ts';
import { madeAt, nameOf, restoreDump } from './dump.ts';
import { saveEvidence } from './evidence.ts';
import { type Restoring, replaceFile, writeFacts } from './files.ts';
import { migrate } from './migrate.ts';
import { containersIn, migrationLimitsIn } from './needs.ts';
import { endLeftovers, hasDatabase, makeDatabase, putInPlace, removeDatabase } from './swap.ts';
import { waitForAnswer } from './watch.ts';

/** What someone asks for, in a file in the project's folder. */
type Request = {
  /** The name of a file in the project's folder with dumps. */
  dump: string;
  /** Tells requests apart, and names the database that is replaced. */
  askedAt: string;
};

type Result =
  // `replaced` is what the database that was there is called now. `dumpedAt` is for pulse:
  // when this is its own database, it lost what it heard after that.
  | { result: 'restored'; replaced: string; dumpedAt?: string }
  | { result: 'refused' | 'failed'; reason: string };

const REQUEST = 'restore.json';
export const RESULT = 'restore-result.json';
/** Where a dump goes until it takes the place of `app`. */
const RESTORED = 'app_restored';
/** For all that comes before the swap. A deploy waits that long. */
const LIMIT_MINUTES = 10;
/** Nobody waits any more for a request that was not seen this long. */
const OLD_MS = 60 * 60 * 1000;

/**
 * Restores a dump when someone asked for it, and writes beside the request how
 * that went. It is tried once: after a failure the project runs again on the
 * database that was there. It can be stopped at any point, and the next call
 * finishes it. Returns what `resume` found, with what this changed.
 */
export async function restoreIfAsked(
  project: Project,
  options: Options,
  resumed: Resumed,
): Promise<Resumed> {
  const directory = join(options.stateDirectory, project.name);
  const { facts, trouble } = resumed;
  const job: Job = { ...options, project, directory, facts, trouble };
  const text = await readIfThere(join(directory, REQUEST));
  if (text === undefined) {
    // Someone took it back while the restore was cut off.
    if (facts.restoring) {
      await removeRestored(job);
      await noteRestoring(job, undefined);
    }
    return resumed;
  }

  const request = parse(text);
  const { dump, askedAt } = request;
  const last = parse((await readIfThere(join(directory, RESULT))) ?? '');
  // It has a result already, and was cut off before its end.
  if (askedAt !== undefined && last.askedAt === askedAt) {
    await endRequest(job, text);
    return resumed;
  }

  const first = askedAt === undefined || facts.restoring?.askedAt !== askedAt;
  const refusal = first ? await whyNot(job, request) : faultInName(dump);
  let after = resumed;
  let result: Result;
  if (refusal !== undefined) {
    job.log(`cannot restore ${dump}: ${refusal}`);
    result = { result: 'refused', reason: refusal };
  } else {
    [result, after] = await restore(job, request as Request, first, resumed);
  }
  const news = { dump, askedAt, ...result, endedAt: new Date().toISOString() };
  await replaceFile(join(directory, RESULT), `${JSON.stringify(news, null, 2)}\n`);
  await endRequest(job, text);
  return after;
}

/** Why this request may not be done, if so. Nothing has been touched by then. */
async function whyNot(job: Job, { dump, askedAt }: Partial<Request>): Promise<string | undefined> {
  const { project, backupsDirectory, facts } = job;
  const time = typeof askedAt === 'string' ? Date.parse(askedAt) : Number.NaN;
  if (Number.isNaN(time)) return 'the request does not say when it was asked';
  // A deployer that comes back after a day must not take the project back a day.
  if (Math.abs(Date.now() - time) > OLD_MS) return `it was asked at ${askedAt}, and not just now`;
  const fault = faultInName(dump);
  if (fault !== undefined || dump === undefined) return fault;
  const { lastGood } = facts;
  if (!lastGood) return 'no version of the project is live';
  if (dump === nameOf(lastGood.deployNumber)) {
    return (
      `it is from before ${lastGood.deployNumber}, which is live, so the same migration would` +
      ' run on it again: go back to the version before that first'
    );
  }
  const labels = await labelsOf(lastGood.image);
  if (!labels?.database) return `the live version, ${lastGood.deployNumber}, uses no database`;
  const folder = join(backupsDirectory, project.name);
  const file = await lstat(join(folder, dump)).catch(() => undefined);
  return file?.isFile() ? undefined : `there is no ${dump} in ${folder}`;
}

/** It becomes a path. What is not complete or not tested has more behind its name. */
function faultInName(dump: unknown): string | undefined {
  if (typeof dump === 'string' && dump.endsWith('.dump') && basename(dump) === dump) {
    return undefined;
  }
  return `"${dump}" is not the name of a complete dump`;
}

async function restore(
  job: Job,
  { dump, askedAt }: Request,
  first: boolean,
  resumed: Resumed,
): Promise<[Result, Resumed]> {
  const { project, facts, log } = job;
  // Such as `app_before_20261227_101500_000`. When it is there, the swap is done.
  const time = new Date(askedAt).toISOString().replace(/[-:Z]/g, '').replace(/[T.]/g, '_');
  const replaced = `app_before_${time}`;
  let container: string;
  let swapped: boolean;
  try {
    await withLiveVersion(job, () => repairDatabase(job, facts.lastGood));
    job.trouble = undefined;
    container = await databaseContainerOf(project);
    swapped = await hasDatabase(container, replaced);
  } catch (error) {
    const { message } = error as Error;
    // Only the database can tell how far an earlier round came with this.
    if (!first && !isTimeUp(job)) throw new Error(`cannot go on with a restore: ${message}`);
    log(`could not restore ${dump}: ${message}`);
    const unsure = first ? '' : `, so look whether there is a ${replaced}: then it is restored`;
    return [{ result: 'failed', reason: `${message}${unsure}` }, resumed];
  }
  if (first) {
    // Of an earlier request with the same time, so what is live now is not from this one.
    if (swapped) {
      const reason = `there is a ${replaced} already`;
      log(`cannot restore ${dump}: ${reason}`);
      return [{ result: 'refused', reason }, resumed];
    }
    await noteRestoring(job, { askedAt, startedAt: new Date().toISOString() });
  }

  try {
    if (!swapped) {
      await fill(job, container, dump);
      log('swapping the databases');
      await stopApp(job);
      await putInPlace(container, RESTORED, replaced);
    }
    // Also when someone had stopped it by hand: who restores wants it back.
    await noteStopped(job);
    try {
      await settle(job);
      const [any] = await containersOf(project.name);
      if (!any) throw new Error('its container is gone');
      const silent = await waitForAnswer(containersIn(project, any));
      if (silent) throw new Error(silent);
    } catch (error) {
      throw new Error(`on the restored database: ${(error as Error).message}`);
    }
  } catch (error) {
    const reasons = [(error as Error).message];
    log(`could not restore ${dump}: ${reasons[0]}`);
    let lost: Error | undefined;
    try {
      const stuck = await putBack(job, container, replaced);
      if (stuck) reasons.push(stuck);
    } catch (error) {
      lost = error as Error;
      reasons.push(lost.message);
      log(lost.message);
    }
    const after = { facts, trouble: job.trouble, ...(lost && { lost }) };
    return [{ result: 'failed', reason: reasons.join('. ') }, after];
  }
  facts.stoppedToRestore = undefined;
  // A deploy that was cut off made its dump of the other data.
  if (facts.underWay) facts.underWay = { ...facts.underWay, dumped: false };
  await writeFacts(job.directory, facts);
  log(`${dump} is restored, and what was there is now called ${replaced}`);
  const dumpedAt = await timeOf(job, container, dump);
  return [
    { result: 'restored', replaced, ...(dumpedAt && { dumpedAt }) },
    { facts, trouble: undefined },
  ];
}

/** By now it is restored, so not knowing this stops nothing. */
async function timeOf(job: Job, container: string, dump: string): Promise<string | undefined> {
  const { project, backupsDirectory, log } = job;
  try {
    return (await madeAt(container, join(backupsDirectory, project.name, dump))).toISOString();
  } catch (error) {
    log(`pulse does not hear of this restore: ${(error as Error).message}`);
    return undefined;
  }
}

/** Counted from the first attempt, also when that was cut off. */
const timeLeft = ({ facts }: Job) =>
  Date.parse(facts.restoring?.startedAt ?? '') + LIMIT_MINUTES * 60 * 1000 - Date.now();
const isTimeUp = (job: Job) => !(timeLeft(job) > 0);

/** Makes a database beside the one in use, as the live version would have it. */
async function fill(job: Job, container: string, dump: string): Promise<void> {
  const { project, directory, backupsDirectory, facts, log } = job;
  const { lastGood } = facts;
  if (!lastGood) throw new Error('no version of the project is live');
  const deadline = performance.now() + timeLeft(job);
  const checkTime = () => {
    if (isTimeUp(job)) throw new Error(`it was not done within ${LIMIT_MINUTES} minutes`);
  };
  checkTime();
  const labels = await labelsOf(lastGood.image);
  if (!labels) throw new Error(`the image of ${lastGood.deployNumber} is not here`);
  const limits = migrationLimitsIn(labels);

  log(`restoring ${dump}`);
  await makeDatabase(container, RESTORED);
  try {
    await restoreDump(container, RESTORED, join(backupsDirectory, project.name, dump), deadline);
  } catch (error) {
    checkTime();
    throw error;
  }

  log(`migrating the restored database for ${lastGood.deployNumber}`);
  const url = new URL((await databaseUrlIn(directory)) ?? '');
  url.pathname = `/${RESTORED}`;
  const given = { limits, databaseUrl: url.href };
  const migrated = await migrate(project, lastGood, directory, given);
  const composeProject = migrateNameOf(project);
  if (migrated !== 'done') {
    const why = migrated === 'table in use' ? 'its migration found a table in use' : migrated.fault;
    const containers = await containersOf(composeProject);
    await saveEvidence(join(directory, 'failed-restore.txt'), why, containers);
    await takeDown(composeProject);
    throw new Error(why);
  }
  await takeDown(composeProject);
  checkTime();
}

/**
 * Leaves the project running on the database that was there. Returns why that is
 * not the one, if so, and throws when the project does not come back.
 */
async function putBack(job: Job, container: string, replaced: string): Promise<string | undefined> {
  let stuck: string | undefined;
  try {
    // The swap can still be waiting in there.
    await endLeftovers(job.project);
    if (await hasDatabase(container, replaced)) {
      await stopApp(job);
      await putInPlace(container, replaced, RESTORED);
    }
  } catch (error) {
    stuck = `The swap could not be undone, so look for ${replaced}: ${(error as Error).message}`;
    job.log(stuck);
  }
  // The site first, and the room on the disk also when that does not come back.
  await settle(job).finally(() => removeRestored(job));
  return stuck;
}

/** It only takes room, and the next restore removes it too. */
async function removeRestored(job: Job): Promise<void> {
  try {
    await removeDatabase(await databaseContainerOf(job.project), RESTORED);
  } catch (error) {
    job.log(`could not remove ${RESTORED}: ${(error as Error).message}`);
  }
}

/** Leaves one alone that someone stopped by hand. */
async function stopApp(job: Job): Promise<void> {
  const containers = await containersOf(job.project.name);
  const running = containers.filter((one) => !['created', 'exited'].includes(one.status));
  if (running.length === 0) return;
  // Noted before, so that a call after this one knows that it has to start it.
  await noteStopped(job);
  await docker(['stop', ...running.map((one) => one.id)]);
}

async function noteStopped({ directory, facts }: Job): Promise<void> {
  if (facts.stoppedToRestore) return;
  facts.stoppedToRestore = true;
  await writeFacts(directory, facts);
}

async function noteRestoring({ directory, facts }: Job, restoring: Restoring | undefined) {
  facts.restoring = restoring;
  await writeFacts(directory, facts);
}

/** Someone can have asked something else meanwhile, and that stays. */
async function endRequest(job: Job, text: string): Promise<void> {
  await noteRestoring(job, undefined);
  const path = join(job.directory, REQUEST);
  if ((await readIfThere(path)) === text) await rm(path);
}

function parse(text: string): Partial<Request> {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
}

async function readIfThere(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}
