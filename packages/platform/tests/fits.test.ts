import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { misfits } from '../src/lib/fits.ts';
import { ask, startThrowaway, type Throwaway } from '../src/lib/postgres.ts';
import { SCHEMA_FILE, tablesIn } from '../src/lib/source.ts';
import { unclearTimes } from '../src/lib/times.ts';

// What a version from before the change says of its database, and what the change
// itself says of it, after the SQL of a migration.

let postgres: Throwaway;
beforeAll(async () => {
  postgres = await startThrowaway(`platform-test-${process.pid}-fits`);
  return postgres.stop;
}, 60_000);

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true });
});

const BASE =
  'create table note (id uuid primary key default gen_random_uuid(), body text not null)';
const note = (columns: string, name = 'note') =>
  `export const notes = pgTable('${name}', { id: uuid().primaryKey().defaultRandom(), ${columns} });`;
const WITH_BODY = note('body: text().notNull()');
const WITHOUT_BODY = note('');

test.each([
  {
    what: 'a new column that may be empty',
    sql: 'alter table note add title text',
    after: note('body: text().notNull(), title: text()'),
  },
  {
    what: 'a column that is removed at once',
    sql: 'alter table note drop body',
    after: WITHOUT_BODY,
    breaks: ['note.body is not there'],
  },
  {
    what: 'a column that is removed after the version before stopped naming it',
    sql: 'alter table note drop body',
    before: WITHOUT_BODY,
    after: WITHOUT_BODY,
  },
  {
    what: 'the first half of a removal, where a migration makes the column optional',
    sql: 'alter table note alter body drop not null',
    after: WITHOUT_BODY,
  },
  {
    what: 'the same without that migration',
    sql: '',
    after: WITHOUT_BODY,
    forgotten: ['note.body has to be filled in, and that code does not know it'],
  },
  {
    what: 'a renamed column',
    sql: 'alter table note rename body to words',
    after: note('words: text().notNull()'),
    breaks: [
      'note.body is not there',
      'note.words has to be filled in, and that code does not know it',
    ],
  },
  {
    what: 'a new column that is required and has no default',
    sql: 'alter table note add kind text not null',
    after: note('body: text().notNull(), kind: text().notNull()'),
    breaks: ['note.kind has to be filled in, and that code does not know it'],
  },
  {
    what: 'the same with a default',
    sql: "alter table note add kind text not null default 'x'",
    after: note("body: text().notNull(), kind: text().notNull().default('x')"),
  },
  {
    what: 'another type',
    sql: 'alter table note alter body type integer using length(body)',
    after: note('body: integer().notNull()'),
    breaks: ['note.body is integer, and not text'],
  },
  {
    what: 'a renamed table',
    sql: 'alter table note rename to notes',
    after: note('body: text().notNull()', 'notes'),
    breaks: ['the table note is not there'],
  },
  {
    what: 'a migration that somebody forgot',
    sql: '',
    after: note('body: text().notNull(), title: text()'),
    forgotten: ['note.title is not there'],
  },
  {
    what: 'a column that may not be empty any more',
    sql: 'alter table note add title text not null',
    before: note('body: text().notNull(), title: text()'),
    after: note('body: text().notNull(), title: text().notNull()'),
    breaks: ['note.title may not be empty'],
  },
  // The prototype had the twelve above. These it did not see.
  {
    what: 'a type that starts with the same words',
    sql: 'alter table note add at timestamptz, add words text[]',
    before: note('body: text().notNull(), at: timestamp(), words: text()'),
    after: note(
      'body: text().notNull(), at: timestamp({ withTimezone: true }), words: text().array()',
    ),
    breaks: [
      'note.at is timestamp with time zone, and not timestamp without time zone',
      'note.words is text[], and not text',
    ],
  },
  {
    what: 'a value that a type of the project loses',
    sql: `create type "Mood" as enum ('glad'); alter table note add mood "Mood", add moods "Mood"[]`,
    before: `const mood = pgEnum('Mood', ['glad', 'sad']); ${note('body: text().notNull(), mood: mood(), moods: mood().array()')}`,
    after: `const mood = pgEnum('Mood', ['glad']); ${note('body: text().notNull(), mood: mood(), moods: mood().array()')}`,
    breaks: ['note.mood does not take "sad"', 'note.moods does not take "sad"'],
  },
  {
    what: 'a default that is gone',
    sql: 'alter table note add kind text not null, add size integer',
    before: note(
      "body: text().notNull(), kind: text().notNull().default('x'), size: integer().default(1)",
    ),
    after: note('body: text().notNull(), kind: text().notNull(), size: integer().default(1)'),
    breaks: ['note.kind has no default'],
    forgotten: ['note.size has no default'],
  },
  {
    what: 'a column that Postgres now fills in itself',
    sql: 'alter table note add size integer generated always as (length(body)) stored',
    before: note('body: text().notNull(), size: integer()'),
    after: note('body: text().notNull(), size: integer().generatedAlwaysAs(sql`length(body)`)'),
    breaks: ['note.size is computed, and cannot be written'],
  },
  {
    what: 'the first half of making a column required, in schema.ts only',
    sql: 'alter table note add title text',
    before: note('body: text().notNull(), title: text()'),
    after: note('body: text().notNull(), title: text().notNull()'),
    forgotten: ['note.title may be empty'],
  },
  {
    what: 'the second half of that',
    sql: 'alter table note add title text not null',
    before: note('body: text().notNull(), title: text().notNull()'),
    after: note('body: text().notNull(), title: text().notNull()'),
  },
  {
    what: 'a text that gets more room',
    sql: 'alter table note add short varchar(10), add long text',
    before: note(
      'body: text().notNull(), short: varchar({ length: 5 }), long: varchar({ length: 5 })',
    ),
    after: note('body: text().notNull(), short: varchar({ length: 10 }), long: text()'),
  },
  {
    what: 'a text that gets less room',
    sql: 'alter table note add short varchar(5)',
    before: note('body: text().notNull(), short: text()'),
    after: note('body: text().notNull(), short: varchar({ length: 5 })'),
    breaks: ['note.short is character varying(5), and not text'],
  },
  {
    what: 'a number that Postgres now counts itself',
    sql: 'alter table note add size integer generated always as identity',
    before: note('body: text().notNull(), size: integer().notNull()'),
    after: note('body: text().notNull(), size: integer().generatedAlwaysAsIdentity()'),
    breaks: ['note.size is computed, and cannot be written'],
  },
  {
    what: 'a renamed table with a view under its old name',
    sql: 'alter table note rename to notes; create view note as select * from notes',
    after: note('body: text().notNull()', 'notes'),
  },
])('$what', ({ sql, before = WITH_BODY, after, breaks = [], forgotten = [] }) => {
  const database = make(`${BASE}; ${sql}`);
  expect(misfits(tablesOf(before), postgres.container, database)).toEqual(breaks);
  expect(misfits(tablesOf(after), postgres.container, database, { isOwn: true })).toEqual(
    forgotten,
  );
});

test('every kind of column fits the table that Drizzle makes for it', () => {
  const database = make(`
    create extension citext;
    create schema other;
    create type other.kind as enum ('x');
    create table other."It's" (
      a serial, b bigserial, c smallserial, d varchar(5), e varchar, f numeric(10, 2), g numeric,
      h timestamp(3) with time zone, i timestamp, j time, k interval day, l char(3), m jsonb default '{}',
      n double precision, o real, p bit(3), q citext, r other.kind default 'x', s varchar(5)[],
      t integer generated always as identity, u integer generated by default as identity, v date,
      w integer[][], "X y" boolean, primary key (d, l)
    )`);
  const tables = tablesOf(`
    const other = pgSchema('other');
    const kind = other.enum('kind', ['x']);
    const citext = customType({ dataType: () => 'citext' });
    export const it = other.table("It's", {
      a: serial(), b: bigserial({ mode: 'number' }), c: smallserial(), d: varchar({ length: 5 }), e: varchar(),
      f: numeric({ precision: 10, scale: 2 }), g: numeric(), h: timestamp({ precision: 3, withTimezone: true }),
      i: timestamp(), j: time(), k: interval({ fields: 'day' }), l: char({ length: 3 }), m: jsonb().default({}),
      n: doublePrecision(), o: real(), p: bit({ dimensions: 3 }), q: citext(), r: kind().default('x'),
      s: varchar({ length: 5 }).array(), t: integer().generatedAlwaysAsIdentity(),
      u: integer().generatedByDefaultAsIdentity(), v: date().$defaultFn(() => ''), w: integer().array(),
      x: boolean('X y'),
    }, (it) => [primaryKey({ columns: [it.d, it.l] })]);
    export const notATable = 5;`);
  expect(tables).toHaveLength(1);
  expect(misfits(tables, postgres.container, database, { isOwn: true })).toEqual([]);
});

test('a moment has a zone, and a day is no moment', () => {
  const tables = tablesOf(`
    const words = (type) => customType({ dataType: () => type })();
    export const good = pgTable('good', {
      a: timestamp({ withTimezone: true }), b: timestamp({ withTimezone: true, precision: 3, mode: 'string' }),
      c: date(), d: date({ mode: 'string' }), e: time(), f: timestamp({ withTimezone: true }).array(),
      g: words('timestamptz'), h: text('timestamp'),
    });
    export const wrong = pgTable('wrong', {
      a: timestamp(), b: timestamp({ precision: 3 }), c: timestamp({ mode: 'string' }), d: timestamp().array(),
      e: words('timestamp without time zone'), f: date({ mode: 'date' }), g: date({ mode: 'date' }).array(),
    });
    export const other = pgSchema('other').table('wrong', { a: words('TIMESTAMP') });`);
  const found = unclearTimes(tables).map((text) => text.split('. ')[0]);
  const moment = (name: string) => `wrong.${name} is a moment without its zone`;
  const day = (name: string) =>
    `wrong.${name} is a day that comes back as a \`Date\`, which is the day before in another zone`;
  expect(found).toEqual([
    'other.wrong.a is a moment without its zone',
    ...['a', 'b', 'c', 'd', 'e'].map(moment),
    day('f'),
    day('g'),
  ]);
});

const IMPORTS = `
import { sql } from 'drizzle-orm';
import {
  bigserial, bit, boolean, char, customType, date, doublePrecision, integer, interval, jsonb, numeric,
  pgEnum, pgSchema, pgTable, primaryKey, real, serial, smallserial, text, time, timestamp, uuid, varchar,
} from 'drizzle-orm/pg-core';
`;

/** A database with the outcome of some SQL. Returns its name. */
function make(sql: string): string {
  const database = `fits_${randomBytes(6).toString('hex')}`;
  ask(postgres.container, `create database ${database}`);
  ask(postgres.container, sql, database);
  return database;
}

function tablesOf(schema: string) {
  const folder = mkdtempSync(join(tmpdir(), 'fits-'));
  folders.push(folder);
  symlinkSync(resolve('node_modules'), join(folder, 'node_modules'));
  mkdirSync(join(folder, dirname(SCHEMA_FILE)), { recursive: true });
  writeFileSync(join(folder, 'package.json'), '{ "type": "module" }');
  writeFileSync(join(folder, SCHEMA_FILE), `${IMPORTS}\n${schema}`);
  return tablesIn(folder, 'of the test');
}
