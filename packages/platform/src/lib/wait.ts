import { setTimeout as sleep } from 'node:timers/promises';
import { CheckFailed } from './run.ts';
import { deployerLog, inDeployer } from './server.ts';
import { USUAL_SERVER } from './servers.ts';

// The server looks for a change every minute, tries again every minute while it
// cannot pull, and gives a new version 30 seconds for its check. After the swap
// it watches for a minute, so the last look comes well after that.
const TIMES = {
  betweenLooks: 2_000,
  betweenSignsOfLife: 15_000,
  untilItAppears: 10 * 60_000,
  serverWatches: 60_000,
  untilTheLastLook: 90_000,
  untilItCountsAsGone: 30_000,
};

type Site = {
  /** The project's name, which is its folder on the server. */
  name: string;
  /** Where the site is, such as `https://hello.vyoh.gg`. */
  url: string;
  /** Asked only after a failure. The pipeline cannot read the list, so there nobody knows. */
  findServer?: (() => string | undefined) | undefined;
};

type Version = { deployNumber: number; commit: string };

/**
 * Waits until the site reports the deploy and still does after the server's own
 * watch. Returns the number that is live by then, which is a higher one when a
 * newer deploy followed. Fails with what happened and where the reason is.
 *
 * Only this machine's clock is used: the server's can be off. A visit without a
 * good answer means nothing by itself, because the swap takes the site away for
 * a second.
 */
export async function waitUntilLive(site: Site, wanted: Version, times = TIMES): Promise<number> {
  const number = wanted.deployNumber;
  const fail = (what: string) => new CheckFailed(`${what}\n${reason(site, number)}`);
  const started = performance.now();
  let appeared: number | undefined;
  let last: number | undefined;
  let lastSign = started;

  for (;;) {
    const seen = await askVersion(site.url);
    const now = performance.now();
    const shownFor = appeared === undefined ? 0 : now - appeared;

    if (seen?.deployNumber === number) {
      // Numbers start again when someone deletes the deploy branch.
      if (seen.commit !== wanted.commit) {
        throw fail(
          `the site already had a deploy ${number}, with commit ${seen.commit}, so the server ignores this one. The deploy branch was probably made again. Each new attempt raises the number by one, and works once it is higher than every number the server has had.`,
        );
      }
      if (appeared === undefined) {
        appeared = now;
        console.log(`Deploy ${number} answers after ${seconds(now - started)}.`);
        console.log(
          `The server watches it for ${seconds(times.serverWatches)}. This keeps looking for at least ${seconds(times.untilTheLastLook)}.`,
        );
        lastSign = now;
      }
      if (shownFor >= times.untilTheLastLook) return number;
    } else if (seen !== undefined && seen.deployNumber > number) {
      if (appeared === undefined) {
        throw fail(
          `deploy ${seen.deployNumber} is live, and ${number} was never seen. It failed or was refused, or the newer one came before its turn.`,
        );
      }
      // The server starts a newer version only after its watch, or after a failure.
      if (shownFor < times.serverWatches) {
        throw fail(
          `deploy ${seen.deployNumber} replaced it after ${seconds(shownFor)}, which is too soon to say that it was live. It may have broken.`,
        );
      }
      return seen.deployNumber;
    } else if (seen !== undefined && appeared !== undefined) {
      throw fail(
        `it broke after it went live, and the server went back to deploy ${seen.deployNumber}.`,
      );
    }
    if (seen !== undefined) last = seen.deployNumber;

    if (appeared === undefined && now - started >= times.untilItAppears) {
      const instead =
        seen !== undefined
          ? `The site still runs deploy ${last}.`
          : `The site gives no good answer${last === undefined ? '' : `, and deploy ${last} was the last one that did`}.`;
      throw fail(
        `it did not appear within ${seconds(times.untilItAppears)}. ${instead} The new version failed or was refused, or the server has not picked it up yet. In that last case it can still go live.`,
      );
    }
    if (shownFor >= times.untilTheLastLook + times.untilItCountsAsGone) {
      throw fail(
        `it went live and then stopped answering, and nothing took its place. The site cannot be reached from here.`,
      );
    }
    if (now - lastSign >= times.betweenSignsOfLife) {
      const answer =
        seen === undefined ? 'gives no good answer' : `runs deploy ${seen.deployNumber}`;
      console.log(`  ${seconds(now - started)}: the site ${answer}`);
      lastSign = now;
    }
    await sleep(times.betweenLooks);
  }
}

/** What the site reports, or `undefined` when it gives no good answer. */
async function askVersion(url: string): Promise<Version | undefined> {
  try {
    const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) return undefined;
    const { deployNumber, commit } = (await response.json()) as Record<string, unknown>;
    if (typeof deployNumber !== 'number') return undefined;
    return { deployNumber, commit: String(commit) };
  } catch {
    return undefined;
  }
}

function reason({ name, findServer }: Site, deployNumber: number): string {
  const known = findServer?.();
  const server = known ?? USUAL_SERVER;
  return [
    ...(known
      ? []
      : [`These ask ${server}. Change that when the list has ${name} on another one.`]),
    'What the server did:',
    `  ${deployerLog(server)}`,
    'Why the version failed, when it got that far:',
    `  ${inDeployer(server, `cat /state/${name}/failed-${deployNumber}.txt`)}`,
  ].join('\n');
}

const seconds = (ms: number) => `${Math.round(ms / 1000)} seconds`;
