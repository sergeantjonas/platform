// Which jobs of `updates.yml` go on in a run. Two clocks start it, a timer on argus
// and GitHub's own schedule, and a day with both still gets one run.

import type { Api } from '../../packages/platform/src/lib/github.ts';
import { plain } from './rules.ts';

/** `updates.yml` gives a planned run this title, because GitHub does not say with what a run was started. */
export const PLANNED_TITLE = 'updates, as planned';

// Also one that failed, because GitHub mails that and the next one would fail too.
// Not one that was stopped, and one that still runs has no ending at all. A start that
// only found another run is a success, and stands for that one.
const ENDINGS = ['success', 'failure', 'timed_out'];

type Run = { display_title: string; conclusion: string | null; created_at: string };
type Start = {
  repo: string;
  /** Started by one of the two clocks. */
  planned: boolean;
  /** Someone repeats a run that was there. */
  again: boolean;
};
type Plan = {
  jobs: 'everything' | 'node' | 'nothing';
  why: string;
};

export function planJobs(world: { api: Api; now: () => number }, start: Start): Plan {
  if (!start.planned || start.again) {
    const why = start.again ? 'Someone repeats this run.' : 'Someone started it by hand.';
    return { jobs: 'everything', why };
  }

  const today = dayOf(world.now());
  // GitHub can be hours late, and a timer that missed its time starts when it can.
  if (/^S/.test(today)) return { jobs: 'nothing', why: 'It is a weekend.' };

  let why = 'This is the first planned run of today.';
  try {
    if (plannedRuns(world.api, start.repo, today).length > 0) {
      return { jobs: 'nothing', why: 'The planned run of today was there already.' };
    }
  } catch (error) {
    // Twice does no harm, and not at all does.
    why = `Whether there was a run today could not be found out: ${plain((error as Error).message)}`;
  }
  // Nothing goes live right before a weekend. A fix for Node that came out on a
  // Thursday would otherwise wait for Monday.
  return today.startsWith('Friday')
    ? {
        jobs: 'node',
        why: `${why} On a Friday it only checks the Node of every project.`,
      }
    : { jobs: 'everything', why };
}

function plannedRuns(api: Api, repo: string, today: string): Run[] {
  const path = `repos/${repo}/actions/workflows/updates.yml/runs?branch=main&per_page=100`;
  const runs = api<{ workflow_runs: Run[] }>(path)?.workflow_runs ?? [];
  return runs.filter(
    ({ display_title, conclusion, created_at }) =>
      display_title === PLANNED_TITLE &&
      ENDINGS.includes(conclusion ?? '') &&
      dayOf(Date.parse(created_at)) === today,
  );
}

/** Such as `Monday 28 December 2026`. */
const dayOf = (time: number) =>
  new Date(time).toLocaleDateString('en-GB', { timeZone: 'Europe/Brussels', dateStyle: 'full' });
