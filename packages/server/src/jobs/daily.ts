import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { jobs } from '../database/jobs.ts';
import { dates } from '../dates/dates.ts';
import { en } from '../dates/words.ts';
import type { Server } from '../schemas.ts';
import { repeat, type Work } from './repeat.ts';

type Job = Omit<Work, 'pause'> & {
  /** The time on the clock in `zone`, such as `03:30`. */
  at: string;
  /** Such as `Europe/Brussels`. */
  zone: string;
};
type Jobs = typeof jobs;
type Run = Jobs['$inferSelect'];

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// Asks the clock again each time, so a laptop that slept or a clock that was set is no matter.
const LOOK_AGAIN_MS = 30_000;
// One that takes the server down with it would otherwise do so at every start.
const MOST_TRIES = 3;
/** As much as pulse takes. */
const MOST_TEXT = 500;

/** The names in each table, because two jobs with one name would share a row. */
const taken = new WeakMap<object, Set<string>>();

/**
 * Does something every day at a time of day. The table remembers the last run, so what
 * was missed while the server was down is done once, as soon as it is back. What was cut
 * off is done again, so it has to be harmless to do twice.
 */
export function daily(
  // Only what this needs, because the type of a database holds all of its tables.
  db: Pick<NodePgDatabase, 'select' | 'insert'>,
  table: Jobs,
  { name, at, zone, do: work, needsSecrets }: Job,
): (app: Server) => Promise<void> {
  if (!TIME.test(at)) throw new RangeError(`"${at}" is not a time of day, such as 03:30.`);
  const clock = dates(zone, en);
  const names = taken.get(db) ?? new Set();
  if (names.has(name)) throw new Error(`There are two daily jobs with the name "${name}".`);
  taken.set(db, names.add(name));

  /**
   * The day that a run at this moment is for. Before the time of day, that is still the
   * day before. It only compares what a clock shows: a time that is skipped in spring has
   * passed once the clock is beyond it, and one that comes twice in autumn is the same day.
   */
  const dayOfRun = (moment: Date) => {
    const today = clock.dayOf(moment);
    return clock.time(moment) >= at ? today : dayBefore(today);
  };

  return async (app) => {
    // `undefined` until the table was read. Nobody else writes in it.
    let last: Run | null | undefined;
    // Until the table has it, because the database can be away when a job ends.
    let ended: Run | undefined;

    async function save(run: Run): Promise<void> {
      const { name: _, ...values } = run;
      await db.insert(table).values(run).onConflictDoUpdate({ target: table.name, set: values });
      last = run;
    }
    async function end(run: Run): Promise<void> {
      ended = run;
      await save(run);
      ended = undefined;
    }

    async function look(stop: AbortSignal): Promise<void> {
      if (ended) await end(ended);
      last ??= (await db.select().from(table)).find((run) => run.name === name) ?? null;
      const startedAt = new Date();
      const isSameDay = last !== null && dayOfRun(last.startedAt) >= dayOfRun(startedAt);
      if (isSameDay && last?.endedAt) return;
      const tries = isSameDay && last ? last.tries + 1 : 1;
      if (last && tries > MOST_TRIES) {
        const error = `It was cut off ${MOST_TRIES} times.`;
        app.log.error(`${name} failed: ${error}`);
        return end({ ...last, endedAt: startedAt, error });
      }

      const run: Run = { name, startedAt, endedAt: null, error: null, tries };
      // Asking the database takes a moment, and the server can stop in it.
      if (stop.aborted) return;
      await save(run);
      if (stop.aborted) return;
      let error: string | null = null;
      try {
        await work(stop);
      } catch (thrown) {
        error = reasonOf(thrown);
        // Often only because of the stop, so it is no error, and a query that was broken off
        // would bring its values along. The table does not get it.
        if (stop.aborted) app.log.info(`${name} failed while the server stopped: ${error}`);
        else app.log.error(thrown, `${name} failed`);
      }
      // It may have stopped halfway, so the next start does it again.
      if (stop.aborted) return;
      await end({ ...run, endedAt: new Date(), error });
      if (error === null) app.log.info(`${name} is done`);
    }

    await repeat({ name: `looking at ${name}`, do: look, pause: LOOK_AGAIN_MS, needsSecrets })(app);
  };
}

function dayBefore(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

/** What was thrown, with its causes, as a text that Postgres can keep. */
function reasonOf(thrown: unknown): string {
  const texts: string[] = [];
  let error = thrown;
  while (error && texts.length < 5) {
    const { name, message = String(error), cause } = error as Partial<Error>;
    // It has the query and its values, which can be about people. Its cause says what is wrong.
    if (name !== 'DrizzleQueryError') texts.push(message);
    error = cause;
  }
  const text = texts.join(': ').replaceAll('\0', '').slice(0, MOST_TEXT);
  return text || 'It gave no reason.';
}
