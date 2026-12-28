import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, test, vi } from 'vitest';
import { newLinkedProject, withAnswer } from './database-project.ts';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const FOLDER = 'src/server/db/migrations';
const FIRST = '20261201090000_start';
const sql = (name: string) => `${FOLDER}/${name}/migration.sql`;
const schema = (columns: string) => `
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';
export const notes = pgTable('notes', { id: uuid().primaryKey().defaultRandom(), ${columns} });
void text;
`;

let project: ReturnType<typeof newLinkedProject>;
/** The commit that every test starts from. */
let start: string;
beforeAll(() => {
  project = newLinkedProject(`platform-test-${process.pid}-migrations`);
  start = project.commit();
  return project.removeAll;
});

/** On a branch of its own, as work on a laptop. */
function work(name: string, files: Record<string, string>) {
  project.git('switch', '--quiet', '--discard-changes', '--force-create', name, start);
  // What the test before this one did not commit.
  project.git('clean', '--quiet', '--force', '-d');
  for (const [file, text] of Object.entries(files)) project.write(file, text);
}
const check = () => project.run('platform', 'verify', 'migrations');

test('a change that the version before can live with passes', () => {
  work('adds', {
    'src/server/db/schema.ts': schema('body: text().notNull(), title: text()'),
    [sql('20261202090000_title')]: 'alter table notes add title text;',
  });
  const { status, output } = check();
  expect(status, output).toBe(0);
  expect(output).toContain('5/8 Migrations');
  expect(output).toContain(
    'The 2 migrations make the tables that src/server/db/schema.ts describes.',
  );
  expect(output).toContain(
    `Commit ${start.slice(0, 7)}, from before this change, can work after each new migration: 20261202090000_title`,
  );
});

// For one on main that fails on the data of the server.
test('a new migration may have an earlier name than one that is on main', () => {
  work('repairs', { [sql('20261130090000_repair')]: 'select 1;' });
  const { status, output } = check();
  expect(status, output).toBe(0);
  expect(output).toContain('can work after each new migration: 20261130090000_repair');
});

test('a column that is dropped and made again is seen', () => {
  work('again', {
    [sql('20261202090000_drop')]: 'alter table notes drop body;',
    [sql('20261203090000_again')]: "alter table notes add body text not null default '';",
  });
  const { status, output } = check();
  expect(status, output).toBe(1);
  expect(output).toContain(
    'cannot work after the migration 20261202090000_drop:\n  notes.body is not there',
  );
});

test('a migration that somebody forgot to generate is seen', () => {
  work('forgot', { 'src/server/db/schema.ts': schema('body: text().notNull(), title: text()') });
  const { status, output } = check();
  expect(status, output).toBe(1);
  expect(output).toMatch(/notes\.title is not there\nRun `pnpm db:generate`/);
});

const withTimes = (columns: string) =>
  schema(`body: text().notNull(), ${columns}`).replace('text,', 'date, text, timestamp,');

test('a new column for a moment without its zone, or a day that is a `Date`, is refused', () => {
  work('no-zone', {
    'src/server/db/schema.ts': withTimes(`at: timestamp(), on: date({ mode: 'date' })`),
  });
  const { status, output } = check();
  expect(status, output).toBe(1);
  expect(output).toMatch(/notes\.at is a moment without its zone\. Write .*withTimezone: true/);
  expect(output).toMatch(/notes\.on is a day that comes back as a `Date`/);
});

test('one that is on main already is named, and does not stop another change', () => {
  work('old-moment', {
    'src/server/db/schema.ts': withTimes('at: timestamp()'),
    [sql('20261202090000_at')]: 'alter table notes add at timestamp;',
  });
  const main = project.commit();
  project.git('update-ref', 'refs/remotes/origin/main', main);
  try {
    project.write(
      'src/server/db/schema.ts',
      withTimes('at: timestamp(), better: timestamp({ withTimezone: true })'),
    );
    project.write(sql('20261203090000_better'), 'alter table notes add better timestamptz;');
    const { status, output } = check();
    expect(status, output).toBe(0);
    expect(output).toMatch(/on main already, so they may stay:\n {2}notes\.at is a moment/);

    project.write('src/server/db/schema.ts', withTimes('at: timestamp(), worse: timestamp()'));
    const worse = check();
    expect(worse.status, worse.output).toBe(1);
    expect(worse.output).toContain('notes.worse is a moment');
    expect(worse.output).not.toContain('notes.at is');
  } finally {
    project.git('update-ref', '-d', 'refs/remotes/origin/main');
  }
});

test('a required column that is taken out needs a migration by hand first', () => {
  work('taken-out', { 'src/server/db/schema.ts': schema('') });
  const { status, output } = check();
  expect(status, output).toBe(1);
  expect(output).toMatch(/notes\.body has to be filled in.*drizzle-kit generate --custom/s);
});

test('a migration that is on main may not be changed or removed', () => {
  work('changed', { [sql(FIRST)]: 'create table notes (id uuid, body text);' });
  expect(check()).toEqual({ status: 1, output: expect.stringContaining(`${FIRST} is changed`) });

  project.remove(`${FOLDER}/${FIRST}`);
  project.write(sql('20261202090000_other'), 'create table notes (id uuid, body text);');
  expect(check()).toEqual({ status: 1, output: expect.stringContaining(`${FIRST} is gone`) });
});

test('a project that gets its database now has nothing to compare with', () => {
  const fresh = newLinkedProject(`platform-test-${process.pid}-fresh`);
  try {
    fresh.git('add', '--all', '--', ':!src/server/db');
    fresh.git('commit', '--quiet', '--message', 'without tables');
    const { status, output } = fresh.run('platform', 'verify', 'migrations');
    expect(status, output).toBe(0);
    expect(output).toMatch(
      /The migration makes the tables.*Nothing to compare with.*has no migrations/s,
    );
  } finally {
    fresh.removeAll();
  }
});

// The column goes in two merges, and the site has not got the first one yet.
test('a pull request is compared with the version that is live too', () => {
  work('two-halves', {
    'src/server/db/schema.ts': schema(''),
    [sql('20261202090000_optional')]: 'alter table notes alter body drop not null;',
  });
  const firstHalf = project.commit();
  project.write(sql('20261203090000_drop'), 'alter table notes drop body;');
  const secondHalf = project.commit();
  const blocked = onGitHub(secondHalf, start);
  expect(blocked.status, blocked.output).toBe(1);
  expect(blocked.output).toMatch(
    /which is live, cannot work after the migration 20261203090000_drop:\n {2}notes\.body is not there/,
  );

  const caughtUp = onGitHub(secondHalf, firstHalf);
  expect(caughtUp.status, caughtUp.output).toBe(0);

  const down = onGitHub(secondHalf, undefined);
  expect(down.status, down.output).toBe(0);
  expect(down.output).toContain('does not say which commit it runs');

  // After the merge there would be no way out.
  const merged = onGitHub(secondHalf, start, 'push');
  expect(merged.status, merged.output).toBe(0);
});

test('a live version that is newer than the pull request is no false alarm', () => {
  work('newer', {
    'src/server/db/schema.ts': schema('body: text().notNull(), kind: text()'),
    [sql('20261203090000_kind')]: 'alter table notes add kind text;',
  });
  const newer = project.commit();
  work('older', {
    'src/server/db/schema.ts': schema('body: text().notNull(), title: text()'),
    [sql('20261202090000_title')]: 'alter table notes add title text;',
  });
  const { status, output } = onGitHub(project.commit(), newer);
  expect(status, output).toBe(0);
  expect(output).toContain(
    'which is live, can work after each new migration: 20261202090000_title',
  );
});

// After `platform deploy <commit> --anyway`, for example. What is on main cannot
// be changed any more, so it must not stop the change that repairs something.
test('a live version that is too old for main stops no other change', () => {
  work('too-old', {
    'src/server/db/schema.ts': schema(''),
    [sql('20261202090000_drop')]: 'alter table notes drop body;',
  });
  project.commit();
  project.write('README.md', 'Other words.');
  const words = onGitHub(project.commit(), start);
  expect(words.status, words.output).toBe(0);

  project.write('src/server/db/schema.ts', schema('title: text()'));
  project.write(sql('20261203090000_title'), 'alter table notes add title text;');
  const more = onGitHub(project.commit(), start);
  expect(more.status, more.output).toBe(0);
  expect(more.output).toContain(
    'which is live, can work after each new migration: 20261203090000_title',
  );

  project.write(sql('20261204090000_kind'), 'alter table notes add kind text not null;');
  project.write('src/server/db/schema.ts', schema('title: text(), kind: text().notNull()'));
  const worse = onGitHub(project.commit(), start);
  expect(worse.status, worse.output).toBe(1);
  expect(worse.output).toContain('notes.kind has to be filled in');
  expect(worse.output).not.toContain('notes.body');
});

test('a live version that GitHub does not have stops the check', () => {
  work('unknown', {});
  const { status, output } = onGitHub(start, 'c'.repeat(40));
  expect(status, output).toBe(1);
  expect(output).toContain('and git could not get that from GitHub');
});

test('a Drizzle that cannot read the schema.ts from before goes live without a migration', () => {
  const file = 'src/server/db/schema.ts';
  const manifest = readFileSync(join(project.folder, 'package.json'), 'utf8');
  // 1.0 has `relations` in another place.
  work('new-drizzle', {
    [file]: `import { relations } from 'drizzle-orm';\nvoid relations;${schema('body: text().notNull()')}`,
    'package.json': manifest.replace(/("drizzle-orm": )"[^"]+"/, '$1"0.45.4"'),
  });
  const before = project.commit();
  project.write('package.json', manifest);
  project.write(file, schema('body: text().notNull()'));
  const update = project.commit();
  const alone = onGitHub(update, before);
  expect(alone.status, alone.output).toBe(0);

  project.write(file, schema('body: text().notNull(), title: text()'));
  project.write(sql('20261202090000_title'), 'alter table notes add title text;');
  const next = project.commit();
  const tooEarly = onGitHub(next, before);
  expect(tooEarly.status, tooEarly.output).toBe(1);
  expect(tooEarly.output).toContain('merge that first, without a migration');
  const onceLive = onGitHub(next, update);
  expect(onceLive.status, onceLive.output).toBe(0);

  project.git('reset', '--quiet', '--soft', before);
  const together = onGitHub(project.commit(), before);
  expect(together.status, together.output).toBe(1);
  expect(together.output).toMatch(
    /schema\.ts of commit \w+ cannot be read with the packages that are installed now.*relations/s,
  );
});

test('a column for a moment does not stop an update of Drizzle either', () => {
  const file = 'src/server/db/schema.ts';
  work('new-drizzle-old-moment', {
    [file]: `import { relations } from 'drizzle-orm';\nvoid relations;${withTimes('at: timestamp()')}`,
    [sql('20261202090000_at')]: 'alter table notes add at timestamp;',
  });
  const before = project.commit();
  project.write(file, withTimes('at: timestamp()'));
  const update = onGitHub(project.commit(), before);
  expect(update.status, update.output).toBe(0);
  expect(update.output).toContain('Nothing says which columns are new');
});

test('a column that the code always fills in can become required in two halves', () => {
  work('required', { 'src/server/db/schema.ts': schema('body: text().notNull(), title: text()') });
  project.write(sql('20261202090000_title'), 'alter table notes add title text;');
  const before = project.commit();
  project.git('branch', '--force', 'main', before);
  try {
    project.write(
      'src/server/db/schema.ts',
      schema('body: text().notNull(), title: text().notNull()'),
    );
    const first = check();
    expect(first.status, first.output).toBe(0);
    expect(first.output).toMatch(
      /The 2 migrations make.*Only this is still to come.*notes\.title may be empty/s,
    );

    project.git('branch', '--force', 'main', project.commit());
    project.write(sql('20261203090000_required'), 'alter table notes alter title set not null;');
    const second = check();
    expect(second.status, second.output).toBe(0);
  } finally {
    project.git('branch', '--force', 'main', start);
  }
});

test('a project with another tool has only its image test', () => {
  work('other-tool', {});
  project.remove('src/server/db');
  const forgotten = check();
  expect(forgotten.status, forgotten.output).toBe(1);
  expect(forgotten.output).toContain('there is no src/server/db/schema.ts');

  const manifest = readFileSync(join(project.folder, 'package.json'), 'utf8');
  project.write('package.json', manifest.replace(/"drizzle-orm": "[^"]+",?/, ''));
  const { status, output } = check();
  expect(status, output).toBe(0);
  expect(output).toContain('This project does not use Drizzle');
});

test('a project without a database has no such check', () => {
  work('without', {
    'platform.jsonc': `{ "name": "${project.name}", "address": "x.vyoh.gg", "audience": "me" }`,
  });
  expect(project.run('platform', 'verify', 'migrations')).toEqual({
    status: 1,
    output: expect.stringContaining('asks for no database, so there is no migrations to check'),
  });
  expect(project.run('platform', 'verify', 'format').output).toContain('2/7 Formatting');
});

/** Checks a commit as the pipeline does, with a stand-in for the site. */
function onGitHub(commit: string, live: string | undefined, event = 'pull_request') {
  // As a site says it that has lost its database.
  const answer = `return Response.json({ commit: '${live}' }, { status: 503 });`;
  const site = withAnswer(live === undefined ? 'throw new Error();' : answer);
  const env = { CI: 'true', GITHUB_EVENT_NAME: event, ...site };
  return project.checkOut(commit, 2, env).run('platform', 'verify', 'migrations');
}
