import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DATABASE, DATABASE_IMAGE } from '../../packages/platform/src/lib/database.ts';
import { checkNameOf, removeCheck, start, startCheck } from './compose.ts';
import { databaseUrlIn, prepareDatabase, stateOfDatabase } from './database.ts';
import {
  type Container,
  containersOf,
  DockerRefused,
  docker,
  type Labels,
  labelsOf,
  removeOtherImages,
} from './docker.ts';
import { saveEvidence } from './evidence.ts';
import { type Facts, readFacts, writeFacts } from './files.ts';
import { addToHistory } from './history.ts';
import { waitForAnswer, waitForCheck, watch } from './watch.ts';

export type Project = {
  name: string;
  /** On the server's loopback address, where nginx looks for it. */
  port: number;
  /** On GitHub: `<owner>/<name>`. Its database belongs to it. */
  repo: string;
};

export type Version = {
  /** Rises with every deploy, also of a commit that was live before. */
  deployNumber: number;
  commit: string;
  /** By digest: `ghcr.io/<owner>/<name>@sha256:…`. */
  image: string;
};

export type Outcome = {
  result:
    | 'live'
    | 'already live'
    /** An image cannot be pulled. The next call tries again. */
    | 'not yet'
    /** It broke, and will not be tried again. */
    | 'failed'
    | 'failed before';
  reason?: string;
  /** The deploy number that is left running, or `null` for none. */
  running: number | null;
};

export type Options = {
  /** Keeps a folder per project, and the history of all of them. */
  stateDirectory: string;
  log: (message: string) => void;
};

const PULL_TIMEOUT_MS = 10 * 60 * 1000;

/** What `resume` found, for the `deploy` that follows it. */
export type Resumed = {
  facts: Facts;
  /** Why the last good version could not be brought back, when it could not. */
  lost?: Error;
  /** Why the version that should run cannot use its database, when it cannot. */
  trouble: Error | undefined;
};

/**
 * Finishes what an earlier call left when it was stopped: its work on the
 * database, a watch, or going back. As long as the images are here it needs
 * nothing but Docker, so a site that is down does not wait for
 * GitHub to answer.
 */
export async function resume(project: Project, options: Options): Promise<Resumed> {
  refuseNonsense(mistakesIn(project));
  const directory = join(options.stateDirectory, project.name);
  await mkdir(directory, { recursive: true });
  const facts = await readFacts(directory);
  const job: Job = { ...options, project, directory, facts, trouble: undefined };

  if ((await containersOf(checkNameOf(project))).length > 0) await removeCheck(project);

  // Compose is only called for a version that passed its check, so one that has
  // a container but no result was cut off in its swap or its watch.
  const containers = await containersOf(project.name);
  const unfinished = containers.find(({ deployNumber }) => !hasResult(deployNumber, facts));
  job.trouble = await lookAfterDatabase(job, containers, unfinished);
  // Without its database it would only be refused for that. It makes place for
  // the last good one, and `deploy` tries it again.
  if (unfinished && !job.trouble) {
    await swapAndWatch(job, unfinished, await addressFor(job, unfinished.database));
  }

  const { trouble } = job;
  try {
    await settle(job);
  } catch (error) {
    const lost = error as Error;
    job.log(lost.message);
    return { facts, lost, trouble };
  }
  return { facts, trouble };
}

/**
 * Finishes the work on a database that was cut off, and replaces a password that
 * was lost. Leaves one that someone stopped by hand alone. Returns why the
 * version that should run now cannot use its database, if so.
 */
async function lookAfterDatabase(
  job: Job,
  containers: Container[],
  unfinished: Container | undefined,
): Promise<Error | undefined> {
  const { project, directory, facts } = job;
  const { lastGood } = facts;
  const current =
    unfinished ?? containers.find((one) => one.deployNumber === lastGood?.deployNumber);
  const image = current ?? (lastGood ? await labelsOf(lastGood.image) : undefined);
  const uses = Boolean(image?.database);
  const url = await databaseUrlIn(directory);
  // Nothing of a database is made before its password is saved, except data
  // that nobody has used yet.
  if (!uses && !url) return undefined;

  const state = await stateOfDatabase(project);
  const outdated = current !== undefined && hasOldAddress(current, url);
  const wrong = unfinished !== undefined || state === 'gone' || !url || outdated;
  if (state !== 'cut off' && !(uses && wrong)) return undefined;
  try {
    job.log('looking after its database');
    const { missing } = await pull(job, DATABASE_IMAGE);
    const fault = missing ?? (await prepareDatabase(project, directory, false));
    if (fault) throw new Error(fault);
    return undefined;
  } catch (error) {
    job.log((error as Error).message);
    return uses ? (error as Error) : undefined;
  }
}

/** Whether it runs with another password than the one its database has now. */
function hasOldAddress(container: Container, url: string | undefined): boolean {
  const { database, databaseUrl, status } = container;
  return database !== '' && status !== 'exited' && databaseUrl !== url;
}

/**
 * Brings one version live, or leaves the last good one running.
 *
 * It can be stopped at any point: the next call reads from Docker how far this
 * one came. Only one call per project may run at a time. It throws when Docker
 * itself fails, which says nothing about the version, so the next call tries
 * again.
 */
export async function deploy(
  project: Project,
  wanted: Version,
  options: Options,
  resumed?: Resumed,
): Promise<Outcome> {
  refuseNonsense([...mistakesIn(project), ...mistakesInVersion(wanted)]);
  const { facts, lost, trouble } = resumed ?? (await resume(project, options));
  const directory = join(options.stateDirectory, project.name);
  const job: Job = { ...options, project, directory, facts, trouble };

  // When the last good one is lost, a new version is the only way up.
  const wrong = lost ?? trouble;
  if (wrong && hasResult(wanted.deployNumber, facts)) throw wrong;
  if (wanted.deployNumber === facts.lastGood?.deployNumber) return outcome(job, 'already live');
  if (facts.failed.includes(wanted.deployNumber)) return outcome(job, 'failed before');
  const newest = Math.max(facts.lastGood?.deployNumber ?? 0, ...facts.failed);
  if (wanted.deployNumber < newest) {
    throw new Error(
      `Deploy number ${wanted.deployNumber} is lower than ${newest}, which came before.`,
    );
  }

  const notYet = (what: string, reason: string): Outcome => {
    job.log(`cannot pull ${what} yet: ${reason}`);
    const result = outcome(job, 'not yet', reason);
    return lost ? { ...result, running: null } : result;
  };
  const { missing, labels } = await pull(job, wanted.image);
  if (missing !== undefined) return notYet(`${wanted.deployNumber}`, missing);
  let fault = faultIn(labels, wanted);
  // Not before its labels are right: a wrong image must not touch any data.
  if (!fault && labels.database) {
    const { missing } = await pull(job, DATABASE_IMAGE);
    if (missing !== undefined) return notYet('its database', missing);
    job.log(`preparing the database for ${wanted.deployNumber}`);
    fault = await prepareDatabase(project, directory, true);
    if (!fault) job.trouble = undefined;
  }
  const url = fault ? undefined : await addressFor(job, labels.database);
  fault ??= await check(job, wanted, url);
  if (fault) return fail(job, wanted, fault, checkNameOf(project));
  await removeCheck(project);
  return swapAndWatch(job, wanted, url);
}

/** The name becomes a folder and a Compose project. */
export function mistakesIn({ name, port }: Project): string[] {
  return [
    matches(name, /^[a-z0-9][a-z0-9-]*$/) || `the name "${name}"`,
    (Number.isInteger(port) && port > 0 && port < 65536) || `the port ${port}`,
  ].filter((mistake) => mistake !== true);
}

function mistakesInVersion({ deployNumber, commit, image }: Version): string[] {
  return [
    (Number.isSafeInteger(deployNumber) && deployNumber > 0) || `the deploy number ${deployNumber}`,
    matches(commit, /^[0-9a-f]{40}$/) || `the commit "${commit}"`,
    // By digest only: a tag can be moved to another image.
    /^[a-z0-9][\w.:/-]*@sha256:[0-9a-f]{64}$/.test(image) || `the image "${image}"`,
  ].filter((mistake) => mistake !== true);
}

// They come from JSON, and `test` turns a missing one into the text "undefined".
function matches(value: unknown, pattern: RegExp): boolean {
  return typeof value === 'string' && pattern.test(value);
}

function refuseNonsense(mistakes: string[]): void {
  if (mistakes.length > 0) throw new Error(`Cannot deploy with ${mistakes.join(' and ')}.`);
}

type Job = Options &
  Pick<Resumed, 'facts' | 'trouble'> & {
    project: Project;
    directory: string;
  };

function outcome(job: Job, result: Outcome['result'], reason?: string): Outcome {
  const running = job.facts.lastGood?.deployNumber ?? null;
  return reason === undefined ? { result, running } : { result, reason, running };
}

function hasResult(deployNumber: number, facts: Facts): boolean {
  return deployNumber === facts.lastGood?.deployNumber || facts.failed.includes(deployNumber);
}

type Pulled = { labels: Labels; missing?: undefined } | { missing: string; labels?: undefined };

/** Returns what the image says about itself, or why it is not here yet. */
async function pull(job: Job, image: string): Promise<Pulled> {
  // A digest always names the same image, so one that is here needs no registry.
  const here = await labelsOf(image);
  if (here) return { labels: here };
  job.log(`pulling ${image}`);
  try {
    await docker(['pull', '--quiet', image], PULL_TIMEOUT_MS);
  } catch (error) {
    if (error instanceof DockerRefused) return { missing: error.message };
    throw error;
  }
  const labels = await labelsOf(image);
  if (!labels) throw new Error(`${image} was removed after its pull.`);
  return { labels };
}

/** Returns what is wrong with an image by what it says about itself, if anything. */
function faultIn({ commit, database }: Labels, version: Version): string | undefined {
  if (commit !== version.commit) {
    return `its image was built from ${commit || 'an unknown commit'}, not from ${version.commit}`;
  }
  if (database !== '' && database !== DATABASE) {
    return `its image asks for the database "${database}", and this deployer has only ${DATABASE}`;
  }
  return undefined;
}

/** Tries a version beside the running one. Returns what is wrong with it, if anything. */
async function check(
  job: Job,
  version: Version,
  databaseUrl: string | undefined,
): Promise<string | undefined> {
  const { project, directory } = job;
  job.log(`checking ${version.deployNumber}`);
  const fault = await startCheck(project, version, directory, databaseUrl);
  return fault ?? (await waitForCheck(project));
}

/** The address of the database for a version, by what its image asks for. */
async function addressFor(job: Job, database: string): Promise<string | undefined> {
  if (database === '') return undefined;
  const url = await databaseUrlIn(job.directory);
  if (url === undefined) throw new Error('the password of its database is gone');
  return url;
}

async function swapAndWatch(
  job: Job,
  version: Version,
  databaseUrl: string | undefined,
): Promise<Outcome> {
  const { image, commit, deployNumber } = version;
  job.log(`swapping to ${deployNumber}`);
  const before = await containersOf(job.project.name);
  const restarts = before.find((one) => one.deployNumber === deployNumber)?.restarts ?? 0;
  let fault = await start(job.project, version, job.directory, databaseUrl);
  if (!fault) {
    job.log(`watching ${deployNumber}`);
    fault = await watch(job.project, version, restarts);
  }
  if (fault) return fail(job, version, fault, job.project.name);

  await record(job, version, 'live');
  const previous = job.facts.lastGood;
  job.facts.lastGood = { deployNumber, commit, image };
  await writeFacts(job.directory, job.facts);
  job.log(`${deployNumber} is live`);
  try {
    await removeOtherImages(previous ? [image, previous.image] : [image]);
  } catch (error) {
    // They only take room, and the next good deploy tries again.
    job.log(`could not remove old images: ${error}`);
  }
  return outcome(job, 'live');
}

/**
 * Adds a deploy to the history. Before the facts are written: stopped in
 * between, the version is watched again, and the same line is not added twice.
 */
async function record(job: Job, version: Version, result: 'live' | 'failed'): Promise<void> {
  try {
    await addToHistory(job.stateDirectory, job.project.name, version, result);
  } catch (error) {
    job.log(`could not add ${version.deployNumber} to the history: ${error}`);
  }
}

async function fail(
  job: Job,
  version: Version,
  reason: string,
  composeProject: string,
): Promise<Outcome> {
  const { deployNumber } = version;
  job.log(`${deployNumber} failed: ${reason}`);
  const containers = await containersOf(composeProject);
  const broken = containers.find((one) => one.deployNumber === deployNumber);
  try {
    await saveEvidence(join(job.directory, `failed-${deployNumber}.txt`), reason, broken);
  } catch (error) {
    // Bringing the site back matters more than knowing why it broke.
    job.log(`could not save why ${deployNumber} failed: ${error}`);
  }
  await record(job, version, 'failed');
  // Before anything changes, so it is not watched again after a reboot from here on.
  job.facts.failed.push(deployNumber);
  await writeFacts(job.directory, job.facts);

  if (composeProject === checkNameOf(job.project)) await removeCheck(job.project);
  await settle(job);
  return outcome(job, 'failed', reason);
}

/**
 * Leaves the last good version running, and nothing when there is none. Changes
 * nothing when that is already so, also when someone stopped it by hand. It
 * gets a new password only when its database has that password too.
 */
async function settle(job: Job): Promise<void> {
  const { project, directory, facts, log, trouble } = job;
  const containers = await containersOf(project.name);
  const { lastGood } = facts;
  if (lastGood === null) {
    const running = containers.filter((one) => !['created', 'exited'].includes(one.status));
    if (running.length > 0) await docker(['stop', ...running.map((one) => one.id)]);
    return;
  }

  const others = containers.filter((one) => one.deployNumber !== lastGood.deployNumber);
  const own = containers.filter((one) => one.deployNumber === lastGood.deployNumber);
  const url = await databaseUrlIn(directory);
  const outdated = !trouble && own.some((one) => hasOldAddress(one, url));
  // There are two of it when its start with a new password was cut off.
  const started = own.length === 1 && own[0]?.status !== 'created';
  if (started && !outdated && others.length === 0) return;

  const step = outdated ? 'giving the new password of its database to' : 'going back to';
  log(`${step} ${lastGood.deployNumber}`);
  const fault = await bringBack(job, lastGood, others).catch(String);
  if (fault || !(await waitForAnswer(project))) {
    const why = fault ?? 'it does not answer';
    throw new Error(`The site is down. ${lastGood.deployNumber} did not come back: ${why}`);
  }
  log(`${lastGood.deployNumber} is back`);
}

/** Starts the last good version in the place of others. Returns why it could not, if so. */
async function bringBack(
  job: Job,
  lastGood: Version,
  others: Container[],
): Promise<string | undefined> {
  const findIt = async () => {
    // A cleanup can have removed it.
    const { missing, labels } = await pull(job, lastGood.image);
    if (missing !== undefined) throw new Error(missing);
    return addressFor(job, labels.database);
  };
  // At the same time, because the site is down.
  const [url] = await Promise.all([
    findIt(),
    // Killed and not stopped: a version that hangs would take ten seconds to go.
    others.length > 0 && docker(['rm', '--force', ...others.map((one) => one.id)]),
  ]);
  return start(job.project, lastGood, job.directory, url);
}
