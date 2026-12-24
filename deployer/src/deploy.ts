import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { checkNameOf, removeCheck, start, startCheck } from './compose.ts';
import { commitOf, containersOf, DockerRefused, docker } from './docker.ts';
import { saveEvidence } from './evidence.ts';
import { type Facts, readFacts, writeFacts } from './files.ts';
import { waitForAnswer, waitForCheck, watch } from './watch.ts';

export type Project = {
  name: string;
  /** On the server's loopback address, where nginx looks for it. */
  port: number;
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
    /** The image cannot be pulled. The next call tries again. */
    | 'not yet'
    /** It broke, and will not be tried again. */
    | 'failed'
    | 'failed before';
  reason?: string;
  /** The deploy number that is left running, or `null` for none. */
  running: number | null;
};

export type Options = {
  /** Keeps a folder per project. */
  stateDirectory: string;
  log: (message: string) => void;
};

const PULL_TIMEOUT_MS = 10 * 60 * 1000;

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
): Promise<Outcome> {
  refuseNonsense(project, wanted);
  const directory = join(options.stateDirectory, project.name);
  await mkdir(directory, { recursive: true });
  const facts = await readFacts(directory);
  const job: Job = { project, directory, facts, log: options.log };

  if ((await containersOf(checkNameOf(project))).length > 0) await removeCheck(project);

  // Compose is only called for a version that passed its check, so one that has
  // a container but no result was cut off in its swap or its watch.
  const containers = await containersOf(project.name);
  const unfinished = containers.find(({ deployNumber }) => !hasResult(deployNumber, facts));
  if (unfinished?.deployNumber === wanted.deployNumber) return swapAndWatch(job, wanted);
  if (unfinished) await swapAndWatch(job, unfinished);

  // Going back can have been cut off too, and must not wait for a newer version.
  let lost = false;
  try {
    await settle(job);
  } catch (error) {
    // When the last good one is lost, a new version is the only way up.
    if (hasResult(wanted.deployNumber, facts)) throw error;
    job.log(String(error));
    lost = true;
  }
  if (wanted.deployNumber === facts.lastGood?.deployNumber) return outcome(job, 'already live');
  if (facts.failed.includes(wanted.deployNumber)) return outcome(job, 'failed before');

  const missing = await pull(job, wanted);
  if (missing) {
    const notYet = outcome(job, 'not yet', missing);
    return lost ? { ...notYet, running: null } : notYet;
  }
  const fault = await check(job, wanted);
  if (fault) return fail(job, wanted, fault, checkNameOf(project));
  await removeCheck(project);
  return swapAndWatch(job, wanted);
}

/** The name becomes a folder and a Compose project, and the rest is compared later. */
function refuseNonsense({ name, port }: Project, { deployNumber, commit, image }: Version): void {
  const mistakes = [
    /^[a-z0-9][a-z0-9-]*$/.test(name) || `the name "${name}"`,
    (Number.isInteger(port) && port > 0 && port < 65536) || `the port ${port}`,
    (Number.isSafeInteger(deployNumber) && deployNumber > 0) || `the deploy number ${deployNumber}`,
    /^[0-9a-f]{40}$/.test(commit) || `the commit "${commit}"`,
    // By digest only: a tag can be moved to another image.
    /^[a-z0-9][\w.:/-]*@sha256:[0-9a-f]{64}$/.test(image) || `the image "${image}"`,
  ].filter((mistake) => mistake !== true);
  if (mistakes.length > 0) throw new Error(`Cannot deploy with ${mistakes.join(' and ')}.`);
}

type Job = Pick<Options, 'log'> & { project: Project; directory: string; facts: Facts };

function outcome(job: Job, result: Outcome['result'], reason?: string): Outcome {
  const running = job.facts.lastGood?.deployNumber ?? null;
  return reason === undefined ? { result, running } : { result, reason, running };
}

function hasResult(deployNumber: number, facts: Facts): boolean {
  return deployNumber === facts.lastGood?.deployNumber || facts.failed.includes(deployNumber);
}

/** Returns why the image is not here yet, or `undefined` when it is. */
async function pull(job: Job, version: Version): Promise<string | undefined> {
  // A digest always names the same image, so one that is here needs no registry.
  if ((await commitOf(version.image)) !== undefined) return undefined;
  job.log(`pulling ${version.image}`);
  try {
    await docker(['pull', '--quiet', version.image], PULL_TIMEOUT_MS);
    return undefined;
  } catch (error) {
    if (error instanceof DockerRefused) return error.message;
    throw error;
  }
}

/** Tries a version beside the running one. Returns what is wrong with it, if anything. */
async function check(job: Job, version: Version): Promise<string | undefined> {
  const commit = await commitOf(version.image);
  if (commit === undefined) throw new Error(`${version.image} was removed after its pull.`);
  if (commit !== version.commit) {
    return `its image was built from ${commit || 'an unknown commit'}, not from ${version.commit}`;
  }
  job.log(`checking ${version.deployNumber}`);
  return (
    (await startCheck(job.project, version, job.directory)) ?? (await waitForCheck(job.project))
  );
}

async function swapAndWatch(job: Job, version: Version): Promise<Outcome> {
  const { image, commit, deployNumber } = version;
  job.log(`swapping to ${deployNumber}`);
  const before = await containersOf(job.project.name);
  const restarts = before.find((one) => one.deployNumber === deployNumber)?.restarts ?? 0;
  let fault = await start(job.project, version, job.directory);
  if (!fault) {
    job.log(`watching ${deployNumber}`);
    fault = await watch(job.project, version, restarts);
  }
  if (fault) return fail(job, version, fault, job.project.name);

  job.facts.lastGood = { deployNumber, commit, image };
  await writeFacts(job.directory, job.facts);
  job.log(`${deployNumber} is live`);
  return outcome(job, 'live');
}

async function fail(
  job: Job,
  { deployNumber }: Version,
  reason: string,
  composeProject: string,
): Promise<Outcome> {
  job.log(`${deployNumber} failed: ${reason}`);
  const containers = await containersOf(composeProject);
  const broken = containers.find((one) => one.deployNumber === deployNumber);
  try {
    await saveEvidence(join(job.directory, `failed-${deployNumber}.txt`), reason, broken);
  } catch (error) {
    // Bringing the site back matters more than knowing why it broke.
    job.log(`could not save why ${deployNumber} failed: ${error}`);
  }
  // Before anything changes, so it is not watched again after a reboot from here on.
  job.facts.failed.push(deployNumber);
  await writeFacts(job.directory, job.facts);

  if (composeProject === checkNameOf(job.project)) await removeCheck(job.project);
  await settle(job);
  return outcome(job, 'failed', reason);
}

/**
 * Leaves the last good version running, and nothing when there is none. Changes
 * nothing when that is already so, also when someone stopped it by hand.
 */
async function settle({ project, directory, facts, log }: Job): Promise<void> {
  const containers = await containersOf(project.name);
  const { lastGood } = facts;
  if (lastGood === null) {
    const running = containers.filter((one) => !['created', 'exited'].includes(one.status));
    if (running.length > 0) await docker(['stop', ...running.map((one) => one.id)]);
    return;
  }

  const others = containers.filter((one) => one.deployNumber !== lastGood.deployNumber);
  const started = containers.some(
    (one) => one.deployNumber === lastGood.deployNumber && one.status !== 'created',
  );
  if (started && others.length === 0) return;

  log(`going back to ${lastGood.deployNumber}`);
  // Killed and not stopped: a version that hangs would take ten seconds to go.
  if (others.length > 0) await docker(['rm', '--force', ...others.map((one) => one.id)]);
  const fault = await start(project, lastGood, directory);
  if (fault) throw new Error(`Could not go back to ${lastGood.deployNumber}: ${fault}`);
  if (!(await waitForAnswer(project))) {
    throw new Error(`Went back to ${lastGood.deployNumber}, but it does not answer.`);
  }
  log(`${lastGood.deployNumber} is back`);
}
