// What pulse hears of a run of `updates.yml`, and when it has to hear of the next one.
// It tells the owner when a run failed, and when none came.

import type { Fact } from '../../packages/platform/src/lib/pulse.ts';

/** When the timer on argus starts the bot, from Monday to Friday, by the clock of Brussels. */
const START = '05:17';
/** How long after that the run has to be heard. A run takes minutes, and GitHub can be late. */
const PATIENCE_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type Run = {
  id: string;
  /** Which try this is, when someone repeats it on GitHub. */
  attempt: string;
  url: string;
  /** Started by one of the two clocks and not repeated, so it is the run of today. */
  planned: boolean;
  /** How each job ended, by its name. */
  jobs: Record<string, { result: string }>;
};

export function reportOf({ id, attempt, url, planned, jobs }: Run, now: Date): Fact {
  const failed = Object.keys(jobs).filter((name) => jobs[name]?.result === 'failure');
  const text = `the job${failed.length > 1 ? 's' : ''} ${failed.join(' and ')} failed`;
  return {
    id: `${id}/${attempt}`,
    type: 'gg.vyoh.update-bot',
    subject: 'vyoh-updates',
    time: now.toISOString(),
    data: {
      outcome: failed.length > 0 ? 'failed' : 'ok',
      ...(failed.length > 0 ? { text } : {}),
      nextBefore: nextBefore(now, planned).toISOString(),
      run: url,
    },
  };
}

/** Three hours after the next planned start. A planned run is that of today, however early it came. */
export function nextBefore(now: Date, planned: boolean): Date {
  const { date, clock } = inBrussels(now);
  let day = Date.parse(`${date}T00:00:00Z`);
  if (planned || clock >= START) day += DAY_MS;
  // Sunday is 0 and Saturday is 6.
  while (new Date(day).getUTCDay() % 6 === 0) day += DAY_MS;
  return new Date(atStart(new Date(day).toISOString().slice(0, 10)) + PATIENCE_MS);
}

/** The moment of the planned start on a day, such as 2026-12-28. In winter Brussels is an hour ahead of UTC, in summer two. */
function atStart(date: string): number {
  const winter = Date.parse(`${date}T${START}:00+01:00`);
  return inBrussels(new Date(winter)).clock === START ? winter : winter - 60 * 60 * 1000;
}

function inBrussels(moment: Date): { date: string; clock: string } {
  // Sweden writes a date as 2026-12-28.
  const text = moment.toLocaleString('sv-SE', { timeZone: 'Europe/Brussels' });
  return { date: text.slice(0, 10), clock: text.slice(11, 16) };
}
