import { createServer } from '@vyoh/server';
import { jobs, openDatabase } from '@vyoh/server/database';
import { daily } from '@vyoh/server/jobs';
import { Client } from 'pg';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { startPostgres, until } from './postgres.ts';

let postgres: Awaited<ReturnType<typeof startPostgres>>;
beforeAll(async () => {
  postgres = await startPostgres();
  return postgres.remove;
}, 180_000);

const TABLE = `create table jobs (name text primary key, started_at timestamptz not null,
  ended_at timestamptz, error text, tries integer default 1 not null);
  alter table jobs owner to app;`;
let database: string;
let url: string;
/** `LOOK_AGAIN_MS` of `daily`. */
const PAUSE_MS = 30_000;
/** How many looks have ended, because the pause comes right after one. */
let looks = 0;
beforeEach(async () => {
  const made = await postgres.make();
  ({ database, url } = made);
  vi.stubEnv('DATABASE_URL', url);
  await postgres.ask(TABLE, database);
  // Only the date, because `pg` needs its timers. The half minute between two looks is short.
  vi.useFakeTimers({ toFake: ['Date'] });
  const { setTimeout: real } = globalThis;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((what: () => void, ms?: number) => {
    if (ms !== PAUSE_MS) return real(what, ms);
    looks += 1;
    return real(what, 5);
  }) as typeof setTimeout);
});
afterEach(async () => {
  await Promise.all([...running].map((stop) => stop()));
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const running = new Set<() => Promise<void>>();
type Do = (stop: AbortSignal) => Promise<void>;

/**
 * Waits for a look that began after this and has ended. The first to end can have begun
 * before it. It counts the looks of all servers, so only one of them can be looking.
 */
async function settle() {
  const before = looks;
  await until(async () => looks >= before + 2, 30);
}

/** Starts a server with a job at this moment, and waits until it has looked. */
async function startAt(moment: string, options?: Options) {
  const app = await startOnly(moment, options);
  await settle();
  return app;
}

/** Does not wait, for a job that never looks or whose look does not end by itself. */
async function startOnly(
  moment: string,
  { at = '03:30', work = async () => {}, needsSecrets }: Options = {},
) {
  vi.setSystemTime(moment);
  const app = createServer({ name: 'test', logger: false, toJsonSchema: (of) => of });
  const info = vi.spyOn(app.log, 'info');
  const db = openDatabase(app, { jobs });
  const ran: string[] = [];
  const job = {
    name: 'clean up',
    at,
    zone: 'Europe/Brussels',
    needsSecrets,
    do: async (stop: AbortSignal) => {
      ran.push(new Date().toISOString().slice(0, 16));
      await work(stop);
    },
  };
  app.register(daily(db, jobs, job));
  await app.listen({ host: '127.0.0.1', port: 0 });
  const stop = async () => {
    running.delete(stop);
    await app.close();
  };
  running.add(stop);
  return {
    ran,
    stop,
    info,
    until: async (next: string) => {
      vi.setSystemTime(next);
      await settle();
    },
    row: async () => (await db.select().from(jobs))[0],
  };
}
type Options = { at?: string; work?: Do; needsSecrets?: boolean };

/** What a server that was up all the time would have left. */
const ranAt = (moment: string) =>
  postgres.ask(
    `insert into jobs values ('clean up', '${moment}', '${moment}') on conflict (name) do update
     set started_at = '${moment}', ended_at = '${moment}', error = null, tries = 1`,
    database,
  );

test('runs at its time in its zone, and once a day', async () => {
  await ranAt('2026-12-27T02:30:00Z');
  const { ran, until, row } = await startAt('2026-12-28T02:29:00Z');
  expect(ran).toEqual([]);
  await until('2026-12-28T02:30:10Z');
  await until('2026-12-28T12:00:00Z');
  await until('2026-12-29T02:29:59Z');
  expect(ran).toEqual(['2026-12-28T02:30']);
  expect(await row()).toMatchObject({ error: null, tries: 1, endedAt: expect.any(Date) });
  await until('2026-12-29T02:30:00Z');
  expect(ran).toEqual(['2026-12-28T02:30', '2026-12-29T02:30']);
});

test('nights that were missed are caught up once', async () => {
  await ranAt('2026-12-24T02:30:00Z');
  const first = await startAt('2026-12-28T09:00:00Z');
  expect(first.ran).toEqual(['2026-12-28T09:00']);
  await first.stop();
  const second = await startAt('2026-12-28T10:00:00Z');
  expect(second.ran).toEqual([]);
  await second.until('2026-12-29T02:30:00Z');
  expect(second.ran).toEqual(['2026-12-29T02:30']);
});

test('a new job runs at the first start', async () => {
  const { ran } = await startAt('2026-12-28T15:00:00Z');
  expect(ran).toEqual(['2026-12-28T15:00']);
});

test('with example secrets, a job that calls others does not run', async () => {
  vi.stubEnv('EXAMPLE_SECRETS', 'true');
  const calls = await startOnly('2026-12-28T15:00:00Z', { needsSecrets: true });
  expect((await startAt('2026-12-28T15:00:00Z')).ran).toHaveLength(1);
  // The second server has looked by now, and this one started before it.
  expect(calls.ran).toEqual([]);
});

/** Stops the server while its job waits for the table, and then lets go of the table. */
async function stopWhileItWaits(mode: 'share' | 'access exclusive') {
  const holder = new Client({ connectionString: url });
  await holder.connect();
  await holder.query(`begin; lock table jobs in ${mode} mode`);
  const abort = vi.spyOn(AbortController.prototype, 'abort');
  try {
    const { ran, stop } = await startOnly('2026-12-28T15:00:00Z');
    await until(async () => {
      const waiting = `select count(*) from pg_locks
        where relation = 'jobs'::regclass and not granted`;
      return (await postgres.ask(waiting, database)) !== '0';
    });
    const stopping = stop();
    await until(async () => abort.mock.calls.length > 0);
    await holder.query('commit');
    await stopping;
    return ran;
  } finally {
    await holder.end();
  }
}

test('a stop while it writes down the start does not begin the work', async () => {
  // It can still read the table.
  expect(await stopWhileItWaits('share')).toEqual([]);
  // It was written down, so it did stop halfway.
  expect(await postgres.ask('select tries, ended_at is null from jobs', database)).toBe('1|t');
});

test('a stop while it reads the last run writes down no start', async () => {
  expect(await stopWhileItWaits('access exclusive')).toEqual([]);
  expect(await postgres.ask('select count(*) from jobs', database)).toBe('0');
});

test('in spring, a time that is skipped runs when the clock jumps over it', async () => {
  await ranAt('2027-03-27T01:30:00Z');
  // At 01:00 in UTC the clock goes from 02:00 to 03:00.
  const { ran, until } = await startAt('2027-03-28T00:59:00Z', { at: '02:30' });
  expect(ran).toEqual([]);
  await until('2027-03-28T01:00:00Z');
  await until('2027-03-28T12:00:00Z');
  expect(ran).toEqual(['2027-03-28T01:00']);
  await until('2027-03-29T00:30:00Z');
  expect(ran).toEqual(['2027-03-28T01:00', '2027-03-29T00:30']);
});

test('in autumn, a time that comes twice runs the first time only', async () => {
  await ranAt('2027-10-30T00:30:00Z');
  // At 01:00 in UTC the clock goes from 03:00 back to 02:00.
  const { ran, until } = await startAt('2027-10-31T00:29:00Z', { at: '02:30' });
  expect(ran).toEqual([]);
  await until('2027-10-31T00:30:00Z');
  await until('2027-10-31T01:10:00Z');
  await until('2027-10-31T01:30:00Z');
  await until('2027-10-31T12:00:00Z');
  expect(ran).toEqual(['2027-10-31T00:30']);
  await until('2027-11-01T01:30:00Z');
  expect(ran).toEqual(['2027-10-31T00:30', '2027-11-01T01:30']);
});

test('a failure is in the table with its reason, and the next day is a new one', async () => {
  let isBroken = true;
  const work = async () => {
    if (!isBroken) return;
    throw new Error('no answer\0 from the shop', {
      cause: new Error(`too late ${'\u{1F525}'.repeat(300)}`),
    });
  };
  const { ran, until, row } = await startAt('2026-12-28T03:00:00Z', { work });
  const failed = await row();
  expect(failed?.error).toMatch(/^no answer from the shop: too late /);
  expect(failed?.error?.length).toBe(500);
  await until('2026-12-28T04:00:00Z');
  expect(ran).toHaveLength(1);
  isBroken = false;
  await until('2026-12-29T03:00:00Z');
  expect(await row()).toMatchObject({ error: null, endedAt: new Date('2026-12-29T03:00:00Z') });
});

test('the reason of a failed query leaves out its values', async () => {
  const work = async () => {
    const query = 'insert into people values ($1)';
    const error = new Error(`Failed query: ${query}\nparams: Ann`, {
      cause: new Error('no such table'),
    });
    throw Object.assign(error, { name: 'DrizzleQueryError' });
  };
  const { row } = await startAt('2026-12-28T03:00:00Z', { work });
  expect((await row())?.error).toBe('no such table');
});

test('what a stop cut off is done again, and counts as failed after three times', async () => {
  const work: Do = (stop) =>
    new Promise((resolve) => stop.addEventListener('abort', () => resolve()));
  for (const tries of [1, 2, 3]) {
    const app = await startOnly('2026-12-28T03:00:00Z', { work });
    await until(async () => app.ran.length === 1);
    expect(await app.row()).toMatchObject({ tries, endedAt: null });
    await app.stop();
  }
  const last = await startAt('2026-12-28T03:10:00Z', { work });
  expect(last.ran).toEqual([]);
  expect(await last.row()).toMatchObject({ error: 'It was cut off 3 times.' });
  vi.setSystemTime('2026-12-29T03:00:00Z');
  await until(async () => last.ran.length === 1);
  expect(await last.row()).toMatchObject({ tries: 1, endedAt: null });
});

test('a database that was away when the job ended still hears of it, once', async () => {
  const work = async () => {
    await postgres.ask('alter table jobs rename to gone', database);
  };
  const { ran, row } = await startAt('2026-12-28T03:00:00Z', { work });
  await postgres.ask('alter table gone rename to jobs', database);
  await settle();
  expect(ran).toHaveLength(1);
  expect(await row()).toMatchObject({ tries: 1, endedAt: expect.any(Date), error: null });
});

test('a failure while the server stops is in the log with its reason', async () => {
  const work: Do = (stop) =>
    new Promise((_, reject) =>
      stop.addEventListener('abort', () => reject(new Error('the disk is full'))),
    );
  const { ran, stop, info } = await startOnly('2026-12-28T03:00:00Z', { work });
  await until(async () => ran.length === 1);
  await stop();
  expect(await postgres.ask('select error is null, ended_at is null from jobs', database)).toBe(
    't|t',
  );
  expect(info).toHaveBeenCalledWith('clean up failed while the server stopped: the disk is full');
});

test('without its table, it does not run', async () => {
  await postgres.ask('drop table jobs', database);
  const { ran } = await startAt('2026-12-28T03:00:00Z');
  expect(ran).toEqual([]);
  await postgres.ask(TABLE, database);
  await settle();
  expect(ran).toHaveLength(1);
});

test('refuses a time or a zone that does not exist, and a name that is taken', async () => {
  const app = createServer({ name: 'test', logger: false, toJsonSchema: (of) => of });
  const db = openDatabase(app, { jobs });
  const job = { name: 'one', at: '03:30', zone: 'Europe/Brussels', do: async () => {} };
  expect(() => daily(db, jobs, { ...job, at: '24:00' })).toThrow('not a time of day');
  expect(() => daily(db, jobs, { ...job, zone: 'Europe/Nowhere' })).toThrow(RangeError);
  daily(db, jobs, job);
  expect(() => daily(db, jobs, job)).toThrow('two daily jobs with the name "one"');
  await app.close();
});
