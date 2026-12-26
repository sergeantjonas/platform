import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Client } from 'pg';
import { afterAll, beforeAll, test } from 'vitest';
import { TABLE_IN_USE } from '../../platform/src/lib/database.ts';
import { startPostgres, until } from './postgres.ts';

let postgres: Awaited<ReturnType<typeof startPostgres>>;
beforeAll(async () => {
  postgres = await startPostgres();
  return postgres.remove;
}, 180_000);

const FIRST = { '20260101000000_first': 'create table notes (body text)' };
const SECOND = { '20260102000000_second': 'alter table notes add column title text' };
const THIRD = { '20260103000000_third': 'create table tags (name text)' };

test.concurrent('it runs what is missing, on a database of any name', async ({ expect }) => {
  // What a restore calls the one that it fills.
  const { database, url } = await postgres.make('app_restored');

  expect(await migrate(url, FIRST)).toMatchObject({ code: 0 });
  // The third came from another branch, and was merged before the second.
  expect(await migrate(url, { ...FIRST, ...THIRD })).toMatchObject({ code: 0 });
  const { code, output } = await migrate(url, { ...FIRST, ...SECOND, ...THIRD });

  expect(code).toBe(0);
  expect(output).toContain('The database has every migration.\nand after it');
  expect(await columnsOf(database)).toEqual(['notes.body', 'notes.title', 'tags.name']);
});

test.concurrent('an older set does nothing on a newer database', async ({ expect }) => {
  const { database, url } = await postgres.make();
  await migrate(url, { ...FIRST, ...SECOND, ...THIRD });
  const before = [await columnsOf(database), await ranOn(database)];

  expect(await migrate(url, FIRST)).toMatchObject({ code: 0 });

  expect([await columnsOf(database), await ranOn(database)]).toEqual(before);
});

test.concurrent('one that fails halfway changes nothing', async ({ expect }) => {
  const { database, url } = await postgres.make();
  const wrong = {
    '20260102000000_wrong': [
      'alter table notes add column title text',
      'insert into nowhere values (1)',
    ].join('--> statement-breakpoint\n'),
  };

  const { code, output } = await migrate(url, { ...FIRST, ...wrong });

  expect(code).toBe(1);
  expect(output).toContain('relation "nowhere" does not exist');
  expect(output).not.toContain('and after it');
  expect(await columnsOf(database)).toEqual([]);
  expect(await ranOn(database)).toEqual([]);
});

test.concurrent('a folder without migrations is a mistake', async ({ expect }) => {
  const { url } = await postgres.make();

  const { code, output } = await migrate(url, {});

  expect(code).toBe(1);
  expect(output).toContain('There are no migrations in ');
});

test.concurrent('two at the same time both end well', async ({ expect }) => {
  const { database, url } = await postgres.make();
  const slow = { '20260101000000_slow': `${FIRST['20260101000000_first']}; select pg_sleep(1)` };

  const runs = await Promise.all([migrate(url, slow), migrate(url, slow)]);

  expect(runs.map(({ code }) => code)).toEqual([0, 0]);
  expect(await ranOn(database)).toEqual(['20260101000000_slow']);
});

test.concurrent('it waits for a table that is in use', async ({ expect }) => {
  const { database, url } = await postgres.make();
  await migrate(url, FIRST);
  // The lock of the nightly dump.
  const user = await hold(url, 'lock table notes in access share mode');

  const running = start(url, { ...FIRST, ...SECOND });
  await until(async () => running.said().includes('A table is in use.'));
  expect(await columnsOf(database)).toEqual(['notes.body']);
  await user.end();

  expect(await running.ended).toMatchObject({ code: 0 });
  expect(await columnsOf(database)).toEqual(['notes.body', 'notes.title']);
});

test.concurrent('it gives up on one that stays in use, and visitors never wait long', async ({
  expect,
}) => {
  const { database, url } = await postgres.make();
  await migrate(url, FIRST);
  const user = await hold(url, 'lock table notes in access share mode');
  const visitor = await hold(url);
  await visitor.query('commit');

  const running = start(url, { ...FIRST, ...THIRD, ...SECOND });
  let ended = false;
  void running.ended.then(() => {
    ended = true;
  });
  let longest = 0;
  while (!ended) {
    const since = performance.now();
    await visitor.query('select * from notes');
    longest = Math.max(longest, performance.now() - since);
    await wait(50);
  }
  const { code, output } = await running.ended;

  expect(code).toBe(TABLE_IN_USE);
  expect(output.match(/Trying again/g)).toHaveLength(4);
  expect(output).toContain('A table stayed in use, so nothing has changed.');
  expect(output).not.toContain('and after it');
  expect(longest).toBeLessThan(4_000);
  expect(await columnsOf(database)).toEqual(['notes.body']);
  expect(await ranOn(database)).toEqual(['20260101000000_first']);
  await Promise.all([user.end(), visitor.end()]);
}, 90_000);

test.concurrent('waiting for someone who waits for the migration counts as in use', async ({
  expect,
}) => {
  const { database, url } = await postgres.make();
  await migrate(url, { ...FIRST, ...THIRD });
  const user = await hold(url, 'lock table tags in access share mode');
  const both = {
    '20260104000000_both': 'alter table notes add column a int; alter table tags add column a int',
  };

  const running = start(url, { ...FIRST, ...THIRD, ...both });
  await until(async () => (await waitersIn(database)) === 1);
  // One of the two has to lose, and this one only looks for that much later.
  await user.query('select * from notes').catch(() => {});
  await user.end();

  expect(await running.ended).toMatchObject({ code: 0 });
  expect(await columnsOf(database)).toContain('tags.a');
});

test.concurrent('one that is killed leaves nothing behind, and the next one completes it', async ({
  expect,
}) => {
  const { database, url } = await postgres.make();
  const slow = { '20260102000000_slow': 'select pg_sleep(60)' };
  const running = start(url, { ...FIRST, ...slow });
  await until(async () => (await sleepersIn(database)) === 1);

  running.kill();

  await until(async () => (await postgres.connectionsTo(database)) === 0, 10);
  expect(await columnsOf(database)).toEqual([]);
  expect(await migrate(url, FIRST)).toMatchObject({ code: 0 });
  expect(await columnsOf(database)).toEqual(['notes.body']);
});

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true });
});

/** Starts `migrate.ts` of a project with these migrations, by name. */
function start(url: string, migrations: Record<string, string>) {
  const folder = mkdtempSync(join(tmpdir(), 'migrations-'));
  folders.push(folder);
  for (const [name, statements] of Object.entries(migrations)) {
    mkdirSync(join(folder, name));
    writeFileSync(join(folder, name, 'migration.sql'), statements);
  }
  const child = spawn(process.execPath, [join(import.meta.dirname, 'run-migrate.ts'), folder], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (part) => {
      output += part;
    });
  }
  const ended = once(child, 'close').then(([code]) => ({ code, output }));
  return { ended, said: () => output, kill: () => child.kill('SIGKILL') };
}

const migrate = (url: string, migrations: Record<string, string>) => start(url, migrations).ended;

/** Someone in the middle of a transaction, after these statements. */
async function hold(url: string, statements = ''): Promise<Client> {
  const client = new Client(url);
  await client.connect();
  await client.query(`begin; ${statements}`);
  return client;
}

const lines = (said: string) => said.split('\n').filter(Boolean);

const columnsOf = async (database: string) =>
  lines(
    await postgres.ask(
      `select table_name || '.' || column_name from information_schema.columns
       where table_schema = 'public' order by 1`,
      database,
    ),
  );

const ranOn = async (database: string) =>
  lines(await postgres.ask('select name from drizzle.__drizzle_migrations order by id', database));

const waitersIn = async (database: string) =>
  Number(
    await postgres.ask(
      `select count(*) from pg_stat_activity where datname = '${database}' and wait_event_type = 'Lock'`,
    ),
  );

const sleepersIn = async (database: string) =>
  Number(
    await postgres.ask(
      `select count(*) from pg_stat_activity where datname = '${database}' and wait_event = 'PgSleep'`,
    ),
  );
