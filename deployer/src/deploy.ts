import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  DATABASE,
  DATABASE_IMAGE,
  DATABASE_MEMORY,
} from '../../packages/platform/src/lib/database.ts';
import {
  checkNameOf,
  type Given,
  type GivenToMigration,
  migrateNameOf,
  start,
  startCheck,
  takeDown,
} from './compose.ts';
import {
  databaseAnswers,
  databaseContainersOf,
  databaseUrlIn,
  memoryOfDatabase,
  prepareDatabase,
  stateOfDatabase,
} from './database.ts';
import {
  type Container,
  containersOf,
  DockerRefused,
  docker,
  type Labels,
  labelsOf,
  removeOtherImages,
} from './docker.ts';
import { dumpBefore, removeOldDumps } from './dump.ts';
import { saveEvidence } from './evidence.ts';
import { type Facts, readFacts, type UnderWay, writeFacts } from './files.ts';
import { addToHistory, type Line } from './history.ts';
import { migrate } from './migrate.ts';
import {
  areComplete,
  containersIn,
  databaseMemoryIn,
  type Fault,
  faultInNeeds,
  inTheWayOf,
  migrationLimitsIn,
  secretsIn,
  usesDatabase,
  withoutPort,
} from './needs.ts';
import { forgetSecrets, keepSecrets, keptSecrets, type OpenSecrets } from './secrets.ts';
import { endLeftovers } from './swap.ts';
import { answerNow, SILENCE_MS, waitForAnswer, waitForCheck, watch } from './watch.ts';

export type Project = {
  name: string;
  /** On the server's loopback address, where nginx looks for it. */
  port: number;
  /**
   * By container, for a project with several, and in the place of `port` in the list.
   * `port` is then the one that the address leads to.
   */
  ports?: Record<string, number>;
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
    /**
     * An image cannot be pulled, a port or a secret is missing, or a table is in use. The
     * next call tries again.
     */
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
  /** Keeps a folder per project with a database, with its dumps. */
  backupsDirectory: string;
  openSecrets: OpenSecrets;
  log: (message: string) => void;
};

const PULL_TIMEOUT_MS = 10 * 60 * 1000;
/** How often a migration may find a table in use, once per call. */
const BUSY_ROUNDS = 5;

/** What `resume` found, for the `deploy` that follows it. */
export type Resumed = {
  facts: Facts;
  /** Why the last good version could not be brought back, when it could not. */
  lost?: Error;
  /** Why the version that should run cannot use its database, when it cannot. */
  trouble: Error | undefined;
};

/**
 * Finishes what an earlier call left when it was stopped: a check or a
 * migration, its work on the database, a watch, or going back. As long as the
 * images are here it needs nothing but Docker, so a site that is down does not
 * wait for GitHub to answer.
 */
export async function resume(project: Project, options: Options): Promise<Resumed> {
  refuseNonsense(mistakesIn(project));
  const directory = join(options.stateDirectory, project.name);
  await mkdir(directory, { recursive: true });
  const facts = await readFacts(directory);
  const job: Job = { ...options, project, directory, facts, trouble: undefined };

  // Nobody waits for these any more, and `deploy` starts them again.
  await Promise.all(
    [checkNameOf(project), migrateNameOf(project)].map(async (beside) => {
      if ((await containersOf(beside)).length > 0) await takeDown(beside);
    }),
  );

  // Compose is only called for a version that passed its check, so one that has
  // a container but no result was cut off in its swap or its watch.
  const containers = await containersOf(project.name);
  const unfinished = containers.find(({ deployNumber }) => !hasResult(deployNumber, facts));
  job.trouble = await lookAfterDatabase(job, containers, unfinished);
  // Without its database it would only be refused for that. It makes place for
  // the last good one, and `deploy` tries it again.
  if (unfinished && !job.trouble) {
    const secrets = await keptSecrets(directory, unfinished.deployNumber, secretsIn(unfinished));
    const portless = withoutPort(project, unfinished);
    // The same without its secrets or its ports: `deploy` opens or asks for them again.
    if (portless) job.log(`cannot go on with ${unfinished.deployNumber}: ${portless}`);
    else if (!secrets) job.log(`the secrets of ${unfinished.deployNumber} are lost`);
    else await swapAndWatch(job, unfinished, { ...(await runsWith(job, unfinished)), secrets });
  }

  // A restore that was cut off can still be swapping, and must not find the project there.
  if (facts.restoring || facts.stoppedToRestore) await endLeftovers(project);
  const { trouble } = job;
  let lost: Error | undefined;
  try {
    await settle(job);
  } catch (error) {
    lost = error as Error;
    job.log(lost.message);
  }
  if (!trouble) {
    await giveMemoryBack(job);
    if (facts.databaseWasAway) await startSilentAgain(job);
  }
  return { facts, ...(lost && { lost }), trouble };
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
  const outdated = containers.some(
    (one) => one.deployNumber === current?.deployNumber && hasOldAddress(one, url),
  );
  const wrong = unfinished !== undefined || state === 'gone' || !url || outdated;
  if (state !== 'cut off' && !(uses && wrong)) return undefined;
  try {
    job.log('looking after its database');
    const wentAway = unfinished !== undefined && uses && !(await databaseAnswers(project));
    // One that waits for a new password is replaced later on.
    if (!unfinished && uses && url && !outdated) await noteDatabaseAway(job, true);
    await repairDatabase(job, current ?? lastGood);
    if (wentAway) await startAgain(job, unfinished);
    return undefined;
  } catch (error) {
    job.log((error as Error).message);
    return uses ? (error as Error) : undefined;
  }
}

/**
 * Makes the database that is there run, with the memory that this version asks for, or
 * what it has when that is not known. Throws when it does not run.
 */
export async function repairDatabase(job: Job, version: Version | null): Promise<void> {
  const { missing } = await pull(job, DATABASE_IMAGE);
  const asked = version && (await databaseMemoryFor(version));
  // Without a limit Docker says zero.
  const memory = asked || (await memoryOfDatabase(job.project)) || DATABASE_MEMORY;
  const settings = { make: false, memory };
  const fault = missing ?? (await prepareDatabase(job.project, job.directory, settings));
  if (fault) throw new Error(fault);
}

/** Or `undefined` when its image is not here, or when it uses no database. */
async function databaseMemoryFor({ image }: Version): Promise<number | undefined> {
  const labels = await labelsOf(image);
  return labels?.database ? databaseMemoryIn(labels) : undefined;
}

/**
 * Does something that can replace the container of the database while visitors use the
 * last good version. When that answered before and does not get over it, it starts again.
 * That is noted before, so the next call finishes it when this one is cut off or fails.
 */
export async function withLiveVersion<Result>(
  job: Job,
  work: () => Promise<Result>,
): Promise<Result> {
  const { project, facts } = job;
  if (!facts.databaseWasAway) {
    const [any] = await containersOfLastGood(job);
    const ports = any && portsOf(project, any);
    if (!ports || (await answerNow(ports)) !== undefined) return work();
  }
  const idsOf = async () => (await databaseContainersOf(project)).map(({ id }) => id).join(' ');
  const before = await idsOf();
  const wasAway = facts.databaseWasAway;
  await noteDatabaseAway(job, true);
  const result = await work();
  if (wasAway || (await idsOf()) !== before) await startSilentAgain(job);
  else await noteDatabaseAway(job, undefined);
  return result;
}

async function noteDatabaseAway({ directory, facts }: Job, away: true | undefined): Promise<void> {
  if (facts.databaseWasAway === away) return;
  facts.databaseWasAway = away;
  await writeFacts(directory, facts);
}

const containersOfLastGood = async ({ project, facts }: Job) =>
  (await containersOf(project.name)).filter(
    ({ deployNumber }) => deployNumber === facts.lastGood?.deployNumber,
  );

/** Or `undefined` when they are not known, which is no reason to stop a deploy. */
function portsOf(project: Project, container: Container): Given['containers'] | undefined {
  try {
    return containersIn(project, container);
  } catch {
    return undefined;
  }
}

/** Starts the last good version again when it does not answer soon after its database was away. */
async function startSilentAgain(job: Job): Promise<void> {
  const { project, facts, log } = job;
  const own = await containersOfLastGood(job);
  const user = own.find(usesDatabase);
  const ports = user && portsOf(project, user);
  // Someone stopped it by hand, or the deployer did for a restore.
  const isStopped = own.some(({ status }) => status === 'exited');
  if (facts.lastGood && ports && !isStopped) {
    const silent = await waitForAnswer(ports, SILENCE_MS);
    if (silent !== undefined) {
      log(`starting ${facts.lastGood.deployNumber} again after its database was away: ${silent}`);
      await startAgain(job, facts.lastGood);
    }
  }
  await noteDatabaseAway(job, undefined);
}

/**
 * Whether the database has other memory than the last good version asks for. A version
 * that failed can have asked for less, and then the one that visitors use is short of it.
 */
async function hasOtherMemory({ project, facts }: Job): Promise<boolean> {
  const wanted = facts.lastGood && (await databaseMemoryFor(facts.lastGood));
  const now = await memoryOfDatabase(project);
  return Boolean(wanted && now && wanted !== now);
}

/** Gives the database the memory of the last good version again, after another failed. */
async function giveMemoryBack(job: Job): Promise<void> {
  const { directory, facts, log } = job;
  if (!facts.otherMemory) return;
  try {
    // By hand, and then it stays so until the next deploy.
    if ((await databaseContainersOf(job.project)).some((one) => one.status === 'exited')) return;
    if (await hasOtherMemory(job)) {
      log('giving the database the memory that it had');
      await withLiveVersion(job, () => repairDatabase(job, facts.lastGood));
    }
    facts.otherMemory = undefined;
    await writeFacts(directory, facts);
  } catch (error) {
    // The next round tries again, and the site must not wait for it.
    log((error as Error).message);
  }
}

/**
 * Starts a version again after its database was away. What Docker noted about it
 * until then says nothing: that it is unhealthy, or that it crashed and waits. That
 * also goes for a container without the database, which can need one that has it.
 */
async function startAgain({ project }: Job, { deployNumber }: Version): Promise<void> {
  const containers = await containersOf(project.name);
  // One that never started was cut off in its swap, and that is finished first.
  const started = containers.filter(
    (one) => one.deployNumber === deployNumber && one.status !== 'created',
  );
  if (started.length > 0) await docker(['restart', ...started.map((one) => one.id)]);
}

/** Whether it runs with another password than the one its database has now. */
function hasOldAddress(container: Container, url: string | undefined): boolean {
  const { databaseUrl, status } = container;
  return usesDatabase(container) && status !== 'exited' && databaseUrl !== url;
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
  if (hasResult(wanted.deployNumber, facts)) {
    // The call that gave it one can have been cut off before this.
    await forgetOtherSecrets(job);
    const isLive = wanted.deployNumber === facts.lastGood?.deployNumber;
    return outcome(job, isLive ? 'already live' : 'failed before');
  }
  const newest = Math.max(facts.lastGood?.deployNumber ?? 0, ...facts.failed);
  if (wanted.deployNumber < newest) {
    throw new Error(
      `Deploy number ${wanted.deployNumber} is lower than ${newest}, which came before.`,
    );
  }

  const notYet = (what: string, reason: string): Outcome => {
    job.log(`cannot ${what} yet: ${reason}`);
    const result = outcome(job, 'not yet', reason);
    return lost ? { ...result, running: null } : result;
  };
  const { missing, labels } = await pull(job, wanted.image);
  if (missing !== undefined) return notYet(`pull ${wanted.deployNumber}`, missing);
  // Not before its labels are right: a wrong image must not touch any data.
  let fault: Fault | string | undefined = faultIn(labels, wanted);
  if (fault) return fail(job, wanted, fault, checkNameOf(project));
  // Before its migration, so the data never waits for a port or a value in its new form.
  const portless = withoutPort(project, labels);
  if (portless) {
    await record(job, wanted, 'waits', `it waits for its ports: ${portless}`);
    return notYet(`start ${wanted.deployNumber}`, portless);
  }
  const { secrets, missing: closed } = await job.openSecrets(project, secretsIn(labels));
  if (closed !== undefined) {
    await record(job, wanted, 'waits', `it waits for its secrets: ${closed}`);
    return notYet(`give ${wanted.deployNumber} its secrets`, closed);
  }
  await keepSecrets(directory, wanted.deployNumber, secrets);
  if (labels.database) {
    const { missing } = await pull(job, DATABASE_IMAGE);
    if (missing !== undefined) return notYet('pull its database', missing);
    job.log(`preparing the database for ${wanted.deployNumber}`);
    if (facts.otherMemory) {
      facts.otherMemory = undefined;
      await writeFacts(directory, facts);
    }
    const settings = { make: true, memory: databaseMemoryIn(labels) };
    fault = await withLiveVersion(job, () => prepareDatabase(project, directory, settings));
    if (fault) return fail(job, wanted, fault, checkNameOf(project));
    job.trouble = undefined;
    const limits = migrationLimitsIn(labels);
    const databaseUrl = await addressOfDatabase(job);
    const migrated = await dumpAndMigrate(job, wanted, { limits, databaseUrl });
    if (migrated.fault) return fail(job, wanted, migrated.fault, migrateNameOf(project));
    if (migrated.busy) return notYet(`migrate for ${wanted.deployNumber}`, migrated.busy);
  }
  const given = { ...(await runsWith(job, labels)), secrets };
  fault = await check(job, wanted, given);
  if (fault) return fail(job, wanted, fault, checkNameOf(project));
  await takeDown(checkNameOf(project));
  return swapAndWatch(job, wanted, given);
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

export type Job = Options &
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
function faultIn(labels: Labels, version: Version): string | undefined {
  const { commit, database } = labels;
  if (commit !== version.commit) {
    return `its image was built from ${commit || 'an unknown commit'}, not from ${version.commit}`;
  }
  if (database !== '' && database !== DATABASE) {
    return `its image asks for the database "${database}", and this deployer has only ${DATABASE}`;
  }
  return faultInNeeds(labels);
}

/** What a version gets to run with besides its secrets, by what its image asks for. */
async function runsWith(job: Job, labels: Labels): Promise<Omit<Given, 'secrets'>> {
  const databaseUrl = labels.database ? await addressOfDatabase(job) : undefined;
  return { containers: containersIn(job.project, labels), databaseUrl };
}

/**
 * The same for the last good version when it comes back, with the values that its
 * secrets had then: a new value that is wrong must not take the way back away.
 * When those are lost, the newest ones are better than no site.
 */
async function givenAgain(job: Job, { deployNumber }: Version, labels: Labels): Promise<Given> {
  const names = secretsIn(labels);
  let secrets = await keptSecrets(job.directory, deployNumber, names);
  if (!secrets) {
    job.log(`the secrets of ${deployNumber} are lost, so it gets the newest ones`);
    const opened = await job.openSecrets(job.project, names);
    if (opened.missing !== undefined) throw new Error(opened.missing);
    // Not kept: nobody knows yet whether it works with these, and a value that is
    // put right has to count the next time.
    secrets = opened.secrets;
  }
  return { ...(await runsWith(job, labels)), secrets };
}

/** Leaves only the values of the last good version. */
async function forgetOtherSecrets({ directory, facts, log }: Job): Promise<void> {
  try {
    await forgetSecrets(directory, facts.lastGood?.deployNumber);
  } catch (error) {
    // The next deploy tries again.
    log(`could not forget old secrets: ${(error as Error).message}`);
  }
}

/** What the calls before this one did for a version, when they gave it no result. */
function underWayOf({ facts }: Job, { deployNumber }: Version): UnderWay {
  if (facts.underWay?.deployNumber === deployNumber) return facts.underWay;
  return { deployNumber, dumped: false, busyRounds: 0, databaseWentAway: false };
}

async function noteUnderWay(job: Job, version: Version, news: Partial<UnderWay>): Promise<void> {
  job.facts.underWay = { ...underWayOf(job, version), ...news };
  await writeFacts(job.directory, job.facts);
}

/**
 * Lets a version change the data, after a dump of how it was. Returns what is
 * wrong with the version, or which table keeps it waiting, if anything. It
 * throws without a complete dump, and then nothing has changed.
 */
async function dumpAndMigrate(
  job: Job,
  version: Version,
  given: GivenToMigration,
): Promise<{ fault?: string; busy?: string }> {
  const { project, directory, backupsDirectory } = job;
  const { deployNumber } = version;
  const { dumped, busyRounds } = underWayOf(job, version);
  // Not a second time after a call that was cut off: the migration may have run
  // by then, and the dump from before it would be replaced.
  if (!dumped) {
    job.log(`dumping the database before ${deployNumber}`);
    await dumpBefore(project, deployNumber, backupsDirectory);
    await noteUnderWay(job, version, { dumped: true });
    try {
      await removeOldDumps(project, deployNumber, backupsDirectory);
    } catch (error) {
      job.log(`could not remove old dumps: ${error}`);
    }
  }

  job.log(`migrating the database for ${deployNumber}`);
  const result = await migrate(project, version, directory, given);
  if (typeof result === 'object') return result;
  if (result === 'table in use') {
    const rounds = busyRounds + 1;
    if (rounds >= BUSY_ROUNDS) {
      return { fault: `its migration found a table in use, ${rounds} rounds in a row` };
    }
    // This one changed nothing, and the data goes on until the next round, so
    // that makes a new dump. Unless this call found one: then an earlier
    // migration was cut off, and Postgres may have finished what it was doing.
    await noteUnderWay(job, version, { dumped, busyRounds: rounds });
    await takeDown(migrateNameOf(project));
    return { busy: `a table is in use, in round ${rounds} of ${BUSY_ROUNDS}` };
  }
  await takeDown(migrateNameOf(project));
  return {};
}

/** Tries a version beside the running one. Returns what is wrong with it, if anything. */
async function check(job: Job, version: Version, given: Given): Promise<Fault | undefined> {
  const { project, directory } = job;
  job.log(`checking ${version.deployNumber}`);
  const fault = await startCheck(project, version, directory, given);
  return fault ?? (await waitForCheck(project, Object.keys(given.containers)));
}

async function addressOfDatabase(job: Job): Promise<string> {
  const url = await databaseUrlIn(job.directory);
  if (url === undefined) throw new Error('the password of its database is gone');
  return url;
}

async function swapAndWatch(job: Job, version: Version, given: Given): Promise<Outcome> {
  const { image, commit, deployNumber } = version;
  job.log(`swapping to ${deployNumber}`);
  const before = await containersOf(job.project.name);
  const own = before.filter((one) => one.deployNumber === deployNumber);
  const restarts = Object.fromEntries(own.map((one) => [one.service, one.restarts]));
  let fault: Fault | undefined;
  try {
    await makeWay(job, deployNumber, inTheWayOf(Object.keys(given.containers), before));
    fault = await start(job.project, version, job.directory, given);
  } catch (error) {
    // With a single one there is nothing to mix. Either version goes on, or the next
    // round finishes this swap.
    const names = [...Object.keys(given.containers), ...before.map(({ service }) => service)];
    const hasSeveral = new Set(names).size > 1;
    if (hasSeveral && error instanceof DockerRefused) await undoSwap(job, deployNumber);
    throw error;
  }
  fault ??= await watchWithDatabase(job, version, given.containers, restarts);
  if (fault) return fail(job, version, fault, job.project.name);

  await record(job, version, 'live');
  const previous = job.facts.lastGood;
  job.facts.lastGood = { deployNumber, commit, image };
  job.facts.underWay = undefined;
  job.facts.down = undefined;
  job.facts.stoppedToSwap = undefined;
  await writeFacts(job.directory, job.facts);
  job.log(`${deployNumber} is live`);
  await forgetOtherSecrets(job);
  try {
    await removeOtherImages(previous ? [image, previous.image] : [image]);
  } catch (error) {
    // They only take room, and the next good deploy tries again.
    job.log(`could not remove old images: ${error}`);
  }
  return outcome(job, 'live');
}

/**
 * Brings the last good version back whole after Docker refused to make the next one,
 * because it has no room for example. By then it can have removed some of the old
 * containers and not others, and the next round may find no room either.
 */
async function undoSwap(job: Job, deployNumber: number): Promise<void> {
  if (!job.facts.lastGood) return;
  const isNext = (one: Container) => one.deployNumber === deployNumber;
  try {
    // Compose only stops an old one after it made the one that takes its place. Docker
    // can still be stopping it, so then none of the old ones is left as it is.
    if ((await containersOf(job.project.name)).some(isNext)) await noteStoppedToSwap(job);
    await settle(job);
    // Compose does not wait for the others when Docker refuses one, so they can appear
    // after the first look, mostly within a second. The next round would go on with them,
    // without a check. The last good version runs by now, so this holds up nobody.
    await sleep(1_000);
    const late = (await containersOf(job.project.name)).filter(isNext);
    if (late.length > 0) await docker(['rm', '--force', ...late.map((one) => one.id)]);
  } catch (error) {
    // The next round tries again, and why Docker refused says more.
    job.log((error as Error).message);
  }
}

async function noteStoppedToSwap({ directory, facts }: Job): Promise<void> {
  if (!facts.lastGood || facts.stoppedToSwap) return;
  facts.stoppedToSwap = true;
  await writeFacts(directory, facts);
}

/**
 * Stops and removes what the next version cannot start beside. That goes in two steps, and
 * after the first it would look as if someone had stopped the project by hand. So it is
 * noted before, and a call that finds the note brings the last good version back whole.
 */
async function makeWay(job: Job, deployNumber: number, containers: Container[]): Promise<void> {
  if (containers.length === 0) return;
  await noteStoppedToSwap(job);
  job.log(`making way for ${deployNumber}`);
  const ids = containers.map((one) => one.id);
  await docker(['stop', ...ids]);
  await docker(['rm', '--force', ...ids]);
}

/**
 * Watches a version, and once more when it was its database that went away. That only
 * explains what is wrong with a container that uses it.
 * Returns what broke, if anything did. The second time that counts against the
 * version, because its own work may be what stops the database.
 */
async function watchWithDatabase(
  job: Job,
  version: Version,
  containers: Given['containers'],
  restarts: Record<string, number>,
): Promise<Fault | undefined> {
  job.log(`watching ${version.deployNumber}`);
  const fault = await watch(job.project, version, containers, restarts);
  const needsIt = fault?.containers.some((name) => containers[name]?.database);
  if (!fault || !needsIt || (await databaseAnswers(job.project))) return fault;

  const { reason } = fault;
  job.log(`${reason}, and its database does not answer`);
  if (underWayOf(job, version).databaseWentAway) {
    // For the version that comes back.
    await repairDatabase(job, job.facts.lastGood ?? version).catch((error) =>
      job.log(error.message),
    );
    return { ...fault, reason: `${reason}, and its database went away for the second time` };
  }
  // Before the repair: when that fails, the next call goes on from here.
  await noteUnderWay(job, version, { databaseWentAway: true });
  await repairDatabase(job, version);
  await startAgain(job, version);
  return watchWithDatabase(job, version, containers, {});
}

/**
 * Adds a deploy to the history. Before the facts are written: stopped in
 * between, the version is watched again, and the same line is not added twice.
 * Returns whether it is there.
 */
async function record(
  job: Job,
  version: Version,
  result: Line['result'],
  reason?: string,
): Promise<boolean> {
  try {
    await addToHistory(job.stateDirectory, job.project.name, version, result, reason);
    return true;
  } catch (error) {
    job.log(`could not add ${version.deployNumber} to the history: ${error}`);
    return false;
  }
}

async function fail(
  job: Job,
  version: Version,
  fault: Fault | string,
  composeProject: string,
): Promise<Outcome> {
  const { deployNumber } = version;
  const { reason, containers: names } =
    typeof fault === 'string' ? { reason: fault, containers: undefined } : fault;
  job.log(`${deployNumber} failed: ${reason}`);
  const containers = await containersOf(composeProject);
  const otherMemory = await hasOtherMemory(job);
  const broken = containers.filter(
    (one) => one.deployNumber === deployNumber && (names?.includes(one.service) ?? true),
  );
  try {
    await saveEvidence(join(job.directory, `failed-${deployNumber}.txt`), reason, broken);
  } catch (error) {
    // Bringing the site back matters more than knowing why it broke.
    job.log(`could not save why ${deployNumber} failed: ${error}`);
  }
  await record(job, version, 'failed', reason);
  // Before anything changes, so it is not watched again after a reboot from here on.
  job.facts.failed.push(deployNumber);
  job.facts.underWay = undefined;
  if (otherMemory) job.facts.otherMemory = true;
  await writeFacts(job.directory, job.facts);

  if (composeProject !== job.project.name) await takeDown(composeProject);
  await settle(job);
  // Not before the site is back, which matters more than a moment without its database.
  await giveMemoryBack(job);
  await forgetOtherSecrets(job);
  return outcome(job, 'failed', reason);
}

/**
 * Leaves the last good version running, and nothing when there is none. Changes
 * nothing when that is already so, also when someone stopped it by hand, but it
 * starts what was stopped for a restore. It gets a new password only when its
 * database has that password too.
 */
export async function settle(job: Job): Promise<void> {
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
  // There are two of one when its start with a new password was cut off.
  const started = areComplete(own);
  const stopped = facts.stoppedToRestore && own.some((one) => one.status === 'exited');
  // Docker can still be stopping what runs, and nothing tells, so none of it stays.
  const cutOff = facts.stoppedToSwap;
  if (started && !stopped && !cutOff && !outdated && others.length === 0) {
    // Docker can still be stopping it, for a restore that was cut off just then.
    if (!facts.restoring) await forgetStop(job);
    if (!facts.down) return;
    // It can have needed longer than anyone waited for it.
    const [any] = own as [Container];
    const silent = withoutPort(project, any) ?? (await answerNow(containersIn(project, any)));
    if (silent) await noteDown(job, lastGood, silent);
    else await noteBack(job, lastGood);
    return;
  }

  const how = stopped ? 'starting' : 'going back to';
  log(`${outdated ? 'giving the new password of its database to' : how} ${lastGood.deployNumber}`);
  const back = await bringBack(job, lastGood, others, cutOff ? own : []).catch(String);
  const isBack = typeof back !== 'string';
  // What the note was about is gone by now. Kept any longer, a version that is slow to
  // answer would be started again in every round.
  if (isBack && cutOff) {
    facts.stoppedToSwap = undefined;
    await writeFacts(directory, facts);
  }
  const why = isBack ? await waitForAnswer(back) : back;
  if (why) {
    await noteDown(job, lastGood, why);
    throw new Error(`The site is down. ${lastGood.deployNumber} did not come back: ${why}`);
  }
  await forgetStop(job);
  log(`${lastGood.deployNumber} is back`);
  if (facts.down) await noteBack(job, lastGood);
}

/** In every round again: the history takes it once, and could be full the first time. */
async function noteDown(job: Job, version: Version, why: string): Promise<void> {
  const { directory, facts } = job;
  const reason = `the site is down, and ${version.deployNumber} did not come back: ${why}`;
  await record(job, version, 'down', reason);
  if (facts.down) return;
  facts.down = true;
  await writeFacts(directory, facts);
}

async function noteBack(job: Job, version: Version): Promise<void> {
  // The next round tries again, or pulse would think that it is still down.
  if (!(await record(job, version, 'back'))) return;
  job.facts.down = undefined;
  await writeFacts(job.directory, job.facts);
}

async function forgetStop({ directory, facts }: Job): Promise<void> {
  if (!facts.stoppedToRestore && !facts.stoppedToSwap) return;
  facts.stoppedToRestore = undefined;
  facts.stoppedToSwap = undefined;
  await writeFacts(directory, facts);
}

/**
 * Starts the last good version in the place of others, and of its `own` containers that
 * cannot stay. Returns its containers, or why it could not.
 */
async function bringBack(
  job: Job,
  lastGood: Version,
  others: Container[],
  own: Container[],
): Promise<Given['containers'] | string> {
  const findIt = async () => {
    // A cleanup can have removed it.
    const { missing, labels } = await pull(job, lastGood.image);
    if (missing !== undefined) throw new Error(missing);
    return givenAgain(job, lastGood, labels);
  };
  // At the same time, because the site is down.
  const [given] = await Promise.all([
    findIt(),
    // Killed and not stopped: a version that hangs would take ten seconds to go.
    others.length > 0 && docker(['rm', '--force', ...others.map((one) => one.id)]),
  ]);
  // Not before it is sure that they can be started again: they may still answer.
  if (own.length > 0) await docker(['rm', '--force', ...own.map((one) => one.id)]);
  const fault = await start(job.project, lastGood, job.directory, given);
  if (fault) {
    // Docker has forgotten the networks that this one did not get to. It would
    // start the next time, without its database and without a word about it.
    const failed = await containersOf(job.project.name);
    if (failed.length > 0) await docker(['rm', '--force', ...failed.map((one) => one.id)]);
  }
  return fault?.reason ?? given.containers;
}
