import { createServer, type Server } from '@vyoh/server';
import { numberedPageOf, openDatabase, pageOf, type SortBy } from '@vyoh/server/database';
import { and, eq, lt, or, sql } from 'drizzle-orm';
import { integer, numeric, pgEnum, pgTable, serial, timestamp, uuid } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startPostgres } from './postgres.ts';

const kind = pgEnum('Kind Of', ['show', 'film', 'Short']);
const mood = pgEnum('mood', { Good: 'good', Bad: 'bad' });
const at = (name: string) => timestamp(name, { withTimezone: true });
const plays = pgTable('plays', {
  id: uuid().primaryKey().defaultRandom(),
  nr: serial().notNull(),
  kind: kind().notNull(),
  mood: mood().notNull(),
  price: numeric({ precision: 12, scale: 4 }).notNull(),
  minutes: integer().notNull(),
  playedAt: at('played_at').notNull(),
  seenAt: at('seen_at'),
});
const { id, nr, playedAt, seenAt, price, minutes } = plays;

// Twenty rows in every millisecond, two of them at the very same moment, and one in five
// was never seen.
const COUNT = 4_000;
const MAKE = `
  set role app;
  create type "Kind Of" as enum ('show', 'film', 'Short');
  create type mood as enum ('good', 'bad');
  create table plays (
    id uuid primary key default gen_random_uuid(), nr serial not null, kind "Kind Of" not null,
    mood mood not null, price numeric(12, 4) not null, minutes int not null,
    played_at timestamptz not null, seen_at timestamptz
  );
  insert into plays (kind, mood, price, minutes, played_at, seen_at)
  select (array['show', 'film', 'Short'])[1 + g % 3]::"Kind Of", (array['good', 'bad'])[1 + g % 2]::mood,
    (g % 100) / 7.0, g % 90, '2026-01-01'::timestamptz + (g / 2) * interval '100 microseconds',
    case when g % 5 > 0 then '2026-01-01'::timestamptz + (g % 997) * interval '1 microsecond' end
  from generate_series(1, ${COUNT}) g;
  create index on plays (played_at, id);
  create index on plays (played_at desc, id);
  create index on plays (seen_at desc nulls last, id);
  analyze plays;
`;

const newest: [SortBy, SortBy] = [
  { column: playedAt, descending: true },
  { column: id, descending: true },
];
const seen: [SortBy, SortBy] = [{ column: seenAt, descending: true }, { column: id }];
const mixed: [SortBy, SortBy] = [{ column: playedAt, descending: true }, { column: id }];

describe('the next page of a list', () => {
  let app: Server;
  let db: ReturnType<typeof open>;
  const open = () => openDatabase(app, { plays });
  beforeAll(async () => {
    const postgres = await startPostgres();
    const { database, url } = await postgres.make();
    await postgres.ask(MAKE, database);
    app = createServer({ name: 'test', logger: false, toJsonSchema: (schema) => schema });
    process.env.DATABASE_URL = url;
    db = open();
    delete process.env.DATABASE_URL;
    return postgres.remove;
  }, 180_000);
  afterAll(() => app.close());

  type Sort = Parameters<typeof pageOf>[0];
  const ask = (by: Sort, limit: number, after?: string) => {
    const page = pageOf(by, limit, after);
    const query = db
      .select({ id, playedAt, cursor: page.cursor })
      .from(plays)
      .where(page.where)
      .orderBy(...page.orderBy)
      .limit(page.limit);
    return { page, query, answer: () => page.answer(query) };
  };
  async function walk(by: Sort, limit: number, between = async () => {}) {
    const ids: string[] = [];
    let after: string | undefined;
    do {
      const { items, next } = await ask(by, limit, after).answer();
      ids.push(...items.map((item) => item.id));
      after = next ?? undefined;
      await between();
    } while (after !== undefined);
    return ids;
  }
  const inOneList = async (by: Sort) => (await ask(by, COUNT * 2).query).map((row) => row.id);

  test.for<[string, Sort]>([
    ['a time and an id', newest],
    ['two directions', mixed],
    ['a column that can be empty', seen],
    ['the same, the other way', [{ column: seenAt }, { column: id, descending: true }]],
    [
      'enums and numbers',
      [
        { column: plays.kind },
        { column: plays.mood },
        { column: price, descending: true },
        { column: minutes },
        { column: id },
      ],
    ],
    ['a serial', [{ column: nr, descending: true }]],
  ])('page by page, a list by %s has every row once and in order', async ([, by]) => {
    const all = await inOneList(by);
    expect(all).toHaveLength(COUNT);
    expect(await walk(by, 97)).toEqual(all);
  });

  // The reason that Postgres writes the cursor.
  test('with a Date as the cursor, the same list loses rows', async () => {
    const got = new Set<string>();
    let last: { id: string; playedAt: Date } | undefined;
    do {
      const from = last;
      const rows = await db
        .select({ id, playedAt })
        .from(plays)
        .where(
          from &&
            or(lt(playedAt, from.playedAt), and(eq(playedAt, from.playedAt), lt(id, from.id))),
        )
        .orderBy(...ask(newest, 97).page.orderBy)
        .limit(97);
      for (const row of rows) got.add(row.id);
      last = rows.at(-1);
    } while (last);
    expect(got.size).toBeLessThan(COUNT);
  });

  test('the answer has the rows without their cursor, and says when there is no more', async () => {
    const first = await ask(newest, 3).answer();
    expect(first.items).toHaveLength(3);
    expect(first.items[0]).toEqual({ id: expect.any(String), playedAt: expect.any(Date) });
    expect(first.next).toEqual(expect.any(String));
    // @ts-expect-error: the cursor is not for the page.
    first.items[0]?.cursor;

    expect((await ask(newest, COUNT - 1).answer()).next).not.toBeNull();
    expect((await ask(newest, COUNT).answer()).next).toBeNull();
  });

  test('every page starts at its place in the index', async () => {
    for (const by of [newest, mixed]) {
      const { next } = await ask(by, COUNT / 2).answer();
      const plan = await db.execute(sql`explain ${ask(by, 20, next ?? '').query}`);
      expect(JSON.stringify(plan)).toContain('Index Cond: ');
      expect(JSON.stringify(plan)).not.toContain('Sort');
    }
  });

  test('a place that is not of this list is refused, and any other fault is not', async () => {
    const { next } = await ask(mixed, 3).answer();
    const [order] = JSON.parse(Buffer.from(next ?? '', 'base64url').toString());
    const pack = (...values: unknown[]) =>
      Buffer.from(JSON.stringify([order, ...values])).toString('base64url');
    const moment = '2026-01-01T00:00:00Z';

    for (const wrong of ['', 'nonsense', pack(), pack(moment, 5), pack(moment, null)]) {
      expect(() => ask(mixed, 3, wrong)).toThrow('This place in the list is not known');
    }
    expect(() => ask(newest, 3, next ?? '')).toThrow('This place in the list is not known');
    for (const wrong of [
      pack('x', 'y'),
      pack(moment, 'y'),
      pack('99999-13-45', 'y'),
      pack('\0', 'y'),
    ]) {
      await expect(ask(mixed, 3, wrong).answer()).rejects.toMatchObject({
        name: 'Refusal',
        statusCode: 400,
        issues: [{ in: 'query', path: ['after'] }],
      });
    }

    const page = pageOf(mixed, 3, next ?? '');
    const cursor = page.cursor;
    const failed = page.answer(db.select({ cursor }).from(sql`nowhere`));
    await expect(failed).rejects.toMatchObject({ cause: { code: '42P01' } });
  });

  test('an order that leaves two rows in the same place says so', async () => {
    const twice: Sort = [{ column: minutes }];
    await expect(walk(twice, 7)).rejects.toThrow('has the same value twice');
  });

  describe('by number', () => {
    const asked: string[] = [];
    const askNumber = (by: Sort, perPage: number, number?: number, most = COUNT) => {
      const page = numberedPageOf(by, perPage, number);
      const where = lt(nr, most + 1);
      const rows = db
        .select({ id })
        .from(plays)
        .where(where)
        .orderBy(...page.orderBy)
        .limit(page.limit)
        .offset(page.offset);
      const count = db.$count(plays, where);
      // Hears of it when the count is asked.
      const heard: PromiseLike<number> = {
        // biome-ignore lint/suspicious/noThenProperty: it is what a query is.
        then: (...next) => {
          asked.push('count');
          return count.then(...next);
        },
      };
      return page.answer(rows, heard);
    };

    test.for<[string, Sort]>([
      ['a time and an id', newest],
      ['a column that can be empty', seen],
    ])('a list by %s has every row once and in the same order', async ([, by]) => {
      const got: string[] = [];
      for (let number = 1; number <= Math.ceil(COUNT / 700); number++) {
        const { items, total, perPage } = await askNumber(by, 700, number);
        expect({ total, perPage }).toEqual({ total: COUNT, perPage: 700 });
        got.push(...items.map((row) => row.id));
      }
      expect(got).toEqual(await inOneList(by));
    });

    test('counts only when the rows do not tell how many there are', async () => {
      const totals = async (perPage: number, number: number | undefined, most: number) => {
        asked.length = 0;
        const { items, total } = await askNumber(newest, perPage, number, most);
        return { rows: items.length, total, counts: asked.length };
      };
      expect(await totals(10, undefined, 0)).toEqual({ rows: 0, total: 0, counts: 0 });
      expect(await totals(10, 1, 7)).toEqual({ rows: 7, total: 7, counts: 0 });
      expect(await totals(10, 3, 27)).toEqual({ rows: 7, total: 27, counts: 0 });
      expect(await totals(10, 2, 27)).toEqual({ rows: 10, total: 27, counts: 1 });
      expect(await totals(10, 2, 20)).toEqual({ rows: 10, total: 20, counts: 1 });
      // Past the end, as after someone removed rows.
      expect(await totals(10, 9, 27)).toEqual({ rows: 0, total: 27, counts: 1 });
    });

    test('a number that is none is refused', () => {
      for (const wrong of [0, -1, 1.5, Number.NaN, Infinity, 2 ** 53]) {
        expect(() => numberedPageOf(newest, 20, wrong)).toThrow('There is no page');
      }
      expect(() => numberedPageOf(newest, 20, 0)).toThrow(
        expect.objectContaining({
          statusCode: 400,
          issues: [expect.objectContaining({ in: 'query', path: ['page'] })],
        }),
      );
    });
  });

  // The last one, because it adds rows.
  test('what is added on top meanwhile makes no row come twice', async () => {
    const add = async () => {
      await db
        .insert(plays)
        .values({ kind: 'show', mood: 'good', price: '1', minutes: 1, playedAt: new Date() });
    };
    const ids = await walk(newest, 500, add);
    expect(ids).toHaveLength(COUNT);
    expect(new Set(ids).size).toBe(COUNT);
  });
});
