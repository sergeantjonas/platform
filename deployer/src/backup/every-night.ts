import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { replaceFile } from '../files.ts';
import type { Result } from './night.ts';

export type Schedule = {
  /** Such as `02:30`, in UTC. */
  at: string;
  /** Where it keeps which night was the last one. */
  notePath: string;
  doNight: (startedAt: Date) => Promise<Result>;
  report: (result: Result) => Promise<void>;
  log: (message: string) => void;
};

/** The last night that began. */
type Note = {
  /** When it had to begin. */
  due: string;
  /** How often it began. */
  tries: number;
  done: boolean;
};

const LOOK_MS = 60_000;
/** Something in the night can also be what stops the runner. */
const TRIES = 3;

/**
 * Does a night at the same time every day, and reports how it went. One that
 * was missed or cut off is done as soon as the runner is back. Never ends.
 */
export async function everyNight(schedule: Schedule): Promise<void> {
  const { at, notePath, doNight, report, log } = schedule;
  let last = await readNote(notePath, log);
  let said: string | undefined;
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
            ? { ok: false, report: `The backup of ${due} was cut off ${TRIES} times.` }
            : await doNight(new Date());
      } catch (error) {
        result = { ok: false, report: `The backup of ${due} FAILED: ${(error as Error).message}` };
      }
      log(`${result.report.split('\n')[0]}`);
      // healthchecks.io warns by itself when it hears nothing.
      await report(result).catch((error) => log(`could not report this night: ${error.message}`));
      last = { ...last, done: true };
      await writeNote(notePath, last).catch((error) =>
        log(`could not note that this night is done: ${error.message}`),
      );
    }
    const next = new Date(Date.parse(due) + 24 * 60 * 60 * 1000).toISOString();
    if (said !== next) log(`the next night begins at ${next}`);
    said = next;
    // And not until the next night: the clock of the server can be set.
    await sleep(LOOK_MS);
  }
}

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
