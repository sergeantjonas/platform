import { get } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { APP } from '../../packages/platform/src/lib/needs.ts';
import { HEALTHY_WITHIN_SECONDS } from '../../packages/platform/src/lib/service.ts';
import { checkNameOf } from './compose.ts';
import type { Project, Version } from './deploy.ts';
import { type Container, containersOf } from './docker.ts';
import { type Fault, whichOf } from './needs.ts';

const WATCH_MS = 60_000;
const START_MS = HEALTHY_WITHIN_SECONDS * 1000;
// Docker's own check needs 10 to 24 seconds to call a version unhealthy, which
// is too long for one that visitors are already using.
export const SILENCE_MS = 5_000;
const ANSWER_MS = 2_000;

/** The containers of a version, by name, each with its port on the server. */
type Ports = Record<string, { port: number }>;

/**
 * Returns what is wrong with the version in the check, if anything. All of its
 * containers have to be healthy at the same time.
 */
export async function waitForCheck(project: Project, names: string[]): Promise<Fault | undefined> {
  const deadline = performance.now() + START_MS;
  let waiting = names;
  while (performance.now() < deadline) {
    const containers = await containersOf(checkNameOf(project));
    const running = containers.filter((one) => one.status === 'running');
    const stopped = names.find((name) => !running.some((one) => one.service === name));
    if (stopped !== undefined) {
      const reason = `${whichOf(stopped)} stopped while it was starting`;
      return { reason, containers: [stopped] };
    }
    const healthy = running.filter((one) => one.health === 'healthy');
    waiting = names.filter((name) => !healthy.some((one) => one.service === name));
    if (waiting.length === 0) return undefined;
    await sleep(250);
  }
  const was = waiting.length > 1 ? 'were' : 'was';
  const reason = `${allOf(waiting)} ${was} not healthy within ${HEALTHY_WITHIN_SECONDS} seconds`;
  return { reason, containers: waiting };
}

/**
 * Follows every container of a version that visitors use. Returns what broke, if
 * anything did.
 * `restarts` is how often each had crashed before: a watch that was cut off can
 * begin again long after that, and then only new crashes count.
 */
export async function watch(
  project: Project,
  version: Version,
  containers: Ports,
  restarts: Record<string, number>,
): Promise<Fault | undefined> {
  const end = performance.now() + WATCH_MS;
  const followed = Object.entries(containers).map(([name, { port }]) => ({
    name,
    port,
    restarts: restarts[name] ?? 0,
    ready: false,
    deadline: performance.now() + START_MS,
  }));
  for (;;) {
    const asked = performance.now();
    const own = (await containersOf(project.name)).filter(
      ({ deployNumber }) => deployNumber === version.deployNumber,
    );
    const broken: { name: string; why: string }[] = [];
    for (const one of followed) {
      const container = own.find(({ service }) => service === one.name);
      // Docker counts from zero again when it was restarted itself.
      one.restarts = Math.min(one.restarts, container?.restarts ?? one.restarts);
      const why = faultOf(one.name, container, one.restarts);
      if (why) broken.push({ name: one.name, why });
      // Healthy inside its container and silent outside is not a slow start.
      else if (!one.ready && container?.health === 'healthy') {
        one.ready = true;
        one.deadline = performance.now() + SILENCE_MS;
      }
    }
    if (broken.length > 0) {
      const names = broken.map(({ name }) => name);
      const rest = Object.entries(containers).filter(([name]) => !names.includes(name));
      const silent = await whoIsSilent(Object.fromEntries(rest));
      return withSilent(broken.map(({ why }) => why).join(' and '), names, silent);
    }

    // At the same time, so that one that hangs takes no time from the others.
    const answered = await Promise.all(
      followed.map(async (one) => {
        const limit = Math.min(ANSWER_MS, one.deadline - performance.now());
        const isGood = await answers(one.port, limit);
        if (isGood) {
          one.ready = true;
          one.deadline = performance.now() + SILENCE_MS;
        }
        return isGood;
      }),
    );
    const now = performance.now();
    if (now >= end && answered.every(Boolean)) return undefined;
    const late = followed.find(({ deadline }) => now >= deadline);
    if (late) {
      const seconds = (late.ready ? SILENCE_MS : START_MS) / 1000;
      const reason = `${whichOf(late.name)} gave no good answer for ${seconds} seconds`;
      const others = followed.filter((one, index) => one !== late && !answered[index]);
      return withSilent(
        reason,
        [late.name],
        others.map(({ name }) => name),
      );
    }
    const next = Math.min(asked + 1000, ...followed.map(({ deadline }) => deadline));
    await sleep(Math.max(0, next - now));
  }
}

const allOf = (names: string[]) => names.map(whichOf).join(' and ');

/**
 * What broke, together with the containers that do not answer at that moment. One can
 * break because it waits for another, and nothing tells which of them began.
 */
function withSilent(reason: string, broken: string[], silent: string[]): Fault {
  const more = silent.length > 0 ? `, and ${silenceOf(silent)}` : '';
  return { reason: `${reason}${more}`, containers: [...broken, ...silent] };
}

/** Such as `api does not answer`. */
const silenceOf = (names: string[]) =>
  `${allOf(names)} ${names.length > 1 ? 'do' : 'does'} not answer`;

function faultOf(
  name: string,
  container: Container | undefined,
  restarts: number,
): string | undefined {
  const which = whichOf(name);
  if (!container) return name === APP ? 'its container is gone' : `the container ${name} is gone`;
  // Docker forgets the health result at each restart, so a version that keeps
  // crashing never shows as unhealthy.
  if (container.restarts > restarts || container.status === 'restarting') return `${which} crashed`;
  if (container.status !== 'running') return `${which} stopped`;
  if (container.health === 'unhealthy') return `Docker found ${which} unhealthy`;
  return undefined;
}

/** Waits until all of them answer. Returns which do not, if any. */
export async function waitForAnswer(
  containers: Ports,
  limit = START_MS,
): Promise<string | undefined> {
  const deadline = performance.now() + limit;
  let silent: string | undefined;
  do {
    silent = await answerNow(containers);
    if (silent === undefined) return undefined;
    await sleep(100);
  } while (performance.now() < deadline);
  return silent;
}

/** The same, without waiting for one that is still starting. */
export async function answerNow(containers: Ports): Promise<string | undefined> {
  const silent = await whoIsSilent(containers);
  return silent.length > 0 ? silenceOf(silent) : undefined;
}

async function whoIsSilent(containers: Ports): Promise<string[]> {
  const answered = await Promise.all(
    Object.values(containers).map(({ port }) => answers(port, ANSWER_MS)),
  );
  return Object.keys(containers).filter((_, index) => !answered[index]);
}

/** Asks for `/health` the way nginx reaches a project, on a new connection. */
function answers(port: number, timeout: number): Promise<boolean> {
  if (timeout <= 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    const signal = AbortSignal.timeout(Math.ceil(timeout));
    const options = { host: '127.0.0.1', port, path: '/health', agent: false, signal };
    const request = get(options, (response) => {
      response.on('error', () => {});
      response.resume();
      resolve(response.statusCode === 200);
    });
    request.on('error', () => resolve(false));
  });
}
