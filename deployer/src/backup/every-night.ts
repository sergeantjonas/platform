import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Fact } from '../../../packages/platform/src/lib/pulse.ts';
import { replaceFile } from '../files.ts';
import type { Result } from './night.ts';

export type Schedule = {
  /** Such as `02:30`, in UTC. */
  at: string;
  /** Where it keeps which night was the last one. */
  notePath: string;
  doNight: (startedAt: Date) => Promise<Result>;
  report: (result: Result) => Promise<void>;
  /** Left out when nobody has to be told. */
  pulse?: ToPulse | undefined;
  log: (message: string) => void;
  /** Only the tests have other times, and an end. */
  lookMs?: number;
  tellAgainMs?: number;
  signal?: AbortSignal;
};

export type ToPulse = {
  /** What it hears about a night, with the time before which it has to hear of the next. */
  factOf: (result: Result, nextBefore: Date) => Fact;
  /** Throws when a later try can work. */
  tell: (fact: Fact) => Promise<void>;
};

/** The last night that began. */
type Note = {
  /** When it had to begin. */
  due: string;
  /** How often it began. */
  tries: number;
  done: boolean;
  /** Only until pulse has it. */
  fact?: Fact | undefined;
};

const LOOK_MS = 60_000;
const TELL_AGAIN_MS = 5 * 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** After the start of a night. A place that fails can hold it up for more than an hour. */
const TAKES_AT_MOST_MS = 3 * 60 * 60 * 1000;
/** Something in the night can also be what stops the runner. */
const TRIES = 3;

/**
 * Does a night at the same time every day, and reports how it went. One that
 * was missed or cut off is done as soon as the runner is back. What pulse did not
 * take yet goes again every five minutes, also after a restart. Never ends.
 */
export async function everyNight(schedule: Schedule): Promise<void> {
  const { at, notePath, doNight, report, pulse, log } = schedule;
  const { lookMs = LOOK_MS, tellAgainMs = TELL_AGAIN_MS, signal } = schedule;
  let last = await readNote(notePath, log);
  let said: string | undefined;
  let toldAt: number | undefined;
  let fault: string | undefined;
  for (;;) {
    const due = lastDue(new Date(), at);
    if (last?.due !== due || !last.done) {
      const tries: number = last?.due === due ? last.tries + 1 : 1;
      last = { due, tries, done: false };
      let result: Result;
      try {
        await writeNote(notePath, last);
        result =
          tries > TRIES
            ? failed(`The backup of ${due} was cut off ${TRIES} times.`, `cut off ${TRIES} times`)
            : await doNight(new Date());
      } catch (error) {
        const { message } = error as Error;
        result = failed(`The backup of ${due} FAILED: ${message}`, message);
      }
      log(`${result.report.split('\n')[0]}`);
      // healthchecks.io warns by itself when it hears nothing.
      await report(result).catch((error) => log(`could not report this night: ${error.message}`));
      // One that began late can end after the next one had to begin. That one begins now.
      const nextBegins = Math.max(Date.parse(due) + DAY_MS, Date.now());
      const nextBefore = new Date(nextBegins + TAKES_AT_MOST_MS);
      last = { ...last, done: true, fact: pulse?.factOf(result, nextBefore) };
      toldAt = undefined;
      fault = undefined;
      await writeNote(notePath, last).catch((error) =>
        log(`could not note that this night is done: ${error.message}`),
      );
    }
    const mayTell = toldAt === undefined || performance.now() - toldAt >= tellAgainMs;
    if (pulse && last?.fact && mayTell) {
      toldAt = performance.now();
      try {
        await pulse.tell(last.fact);
        fault = undefined;
        last = { ...last, fact: undefined };
        // When this fails, pulse only gets the same fact twice.
        await writeNote(notePath, last).catch(() => {});
      } catch (error) {
        const { message } = error as Error;
        // It can take days, and the log has room for less than that.
        if (message !== fault) log(`trying again every 5 minutes: ${message}`);
        fault = message;
      }
    }
    const next = new Date(Date.parse(due) + DAY_MS).toISOString();
    if (said !== next) log(`the next night begins at ${next}`);
    said = next;
    // And not until the next night: the clock of the server can be set.
    await sleep(lookMs, undefined, { signal });
  }
}

/** One that did not get to its databases. */
const failed = (report: string, fault: string): Result => ({
  ok: false,
  report,
  faults: [fault],
  databases: [],
});

/** The last moment before `now` that a night had to begin. */
export function lastDue(now: Date, at: string): string {
  const due = new Date(`${now.toISOString().slice(0, 10)}T${at}:00.000Z`);
  if (due > now) due.setUTCDate(due.getUTCDate() - 1);
  return due.toISOString();
}

async function readNote(path: string, log: Schedule['log']): Promise<Note | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    log(`cannot tell which night was the last one: ${(error as Error).message}`);
    return undefined;
  }
}

const writeNote = (path: string, note: Note) => replaceFile(path, `${JSON.stringify(note)}\n`);
