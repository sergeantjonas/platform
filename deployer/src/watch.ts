import { get } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { HEALTHY_WITHIN_SECONDS } from '../../packages/platform/src/lib/service.ts';
import { checkNameOf } from './compose.ts';
import type { Project, Version } from './deploy.ts';
import { type Container, containersOf } from './docker.ts';
import { isMain, whichOf } from './needs.ts';

const WATCH_MS = 60_000;
const START_MS = HEALTHY_WITHIN_SECONDS * 1000;
// Docker's own check needs 10 to 24 seconds to call a version unhealthy, which
// is too long for one that visitors are already using.
const SILENCE_MS = 5_000;
export const ANSWER_MS = 2_000;

/**
 * Returns what is wrong with the version in the check, if anything. All of its
 * containers have to be healthy at the same time.
 */
export async function waitForCheck(project: Project, names: string[]): Promise<string | undefined> {
  const deadline = performance.now() + START_MS;
  let waiting = names;
  while (performance.now() < deadline) {
    const containers = await containersOf(checkNameOf(project));
    const running = containers.filter((one) => one.status === 'running');
    const stopped = names.find((name) => !running.some((one) => one.service === name));
    if (stopped !== undefined) return `${whichOf(stopped)} stopped while it was starting`;
    const healthy = running.filter((one) => one.health === 'healthy');
    waiting = names.filter((name) => !healthy.some((one) => one.service === name));
    if (waiting.length === 0) return undefined;
    await sleep(250);
  }
  const who = waiting.map(whichOf).join(' and ');
  const was = waiting.length > 1 ? 'were' : 'was';
  return `${who} ${was} not healthy within ${HEALTHY_WITHIN_SECONDS} seconds`;
}

/**
 * Follows a version that visitors use, by the container that its address leads to.
 * Returns what broke, if anything did.
 * `restarts` is how often it had crashed before: a watch that was cut off can
 * begin again long after that, and then only new crashes count.
 */
export async function watch(
  project: Project,
  version: Version,
  restarts: number,
): Promise<string | undefined> {
  let known = restarts;
  const end = performance.now() + WATCH_MS;
  let deadline = performance.now() + START_MS;
  let ready = false;
  for (;;) {
    const asked = performance.now();
    const containers = await containersOf(project.name);
    const container = containers.find(
      (one) => one.deployNumber === version.deployNumber && isMain(one.service),
    );
    // Docker counts from zero again when it was restarted itself.
    known = Math.min(known, container?.restarts ?? known);
    const fault = faultOf(container, known);
    if (fault) return fault;
    // Healthy inside its container and silent outside is not a slow start.
    if (!ready && container?.health === 'healthy') {
      ready = true;
      deadline = performance.now() + SILENCE_MS;
    }

    if (await answers(project.port, Math.min(ANSWER_MS, deadline - performance.now()))) {
      if (performance.now() >= end) return undefined;
      ready = true;
      deadline = performance.now() + SILENCE_MS;
    }
    const now = performance.now();
    if (now >= deadline) {
      return `it gave no good answer for ${(ready ? SILENCE_MS : START_MS) / 1000} seconds`;
    }
    await sleep(Math.max(0, Math.min(asked + 1000, deadline) - now));
  }
}

function faultOf(container: Container | undefined, restarts: number): string | undefined {
  if (!container) return 'its container is gone';
  // Docker forgets the health result at each restart, so a version that keeps
  // crashing never shows as unhealthy.
  if (container.restarts > restarts || container.status === 'restarting') return 'it crashed';
  if (container.status !== 'running') return 'it stopped';
  if (container.health === 'unhealthy') return 'Docker found it unhealthy';
  return undefined;
}

export async function waitForAnswer(project: Project): Promise<boolean> {
  const deadline = performance.now() + START_MS;
  while (performance.now() < deadline) {
    if (await answers(project.port, ANSWER_MS)) return true;
    await sleep(100);
  }
  return false;
}

/** Asks for `/health` the way nginx reaches a project, on a new connection. */
export function answers(port: number, timeout: number): Promise<boolean> {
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
