import { createHash } from 'node:crypto';
import { and, or, type SQL, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { Refusal } from '../refusal.ts';

/** A column that a list is sorted by. Empty values come last, in both directions. */
export type SortBy = { column: PgColumn; descending?: boolean };

// What the last row of a page has in those columns, as text of Postgres.
type Place = (string | null)[];

/**
 * The next page of a list. It starts where the last one ended, and does not skip a number
 * of rows. So what is added meanwhile moves nothing, and a page far down is as fast as
 * the first. The last column has to be one that is never the same twice, such as the id.
 */
export function pageOf(by: readonly [SortBy, ...SortBy[]], limit: number, after?: string) {
  const order = nameOf(by);
  const texts = by.map(({ column }) => sql`${column}::text`);
  return {
    /**
     * Where a row is in the list, to select beside its own columns. Postgres writes it,
     * because a `Date` loses the microseconds of a timestamp, and then rows get lost.
     */
    cursor: sql<string>`json_build_array(${order}::text, ${commas(texts)})::text`,
    where: after === undefined ? undefined : isAfter(by, readCursor(after, order, by)),
    orderBy: orderOf(by),
    // One more than was asked for says whether there is a next page.
    limit: limit + 1,
    /** Waits for the query, and makes the answer of the route from its rows. */
    async answer<Row extends { cursor: string }>(
      query: PromiseLike<Row[]>,
    ): Promise<{ items: Omit<Row, 'cursor'>[]; next: string | null }> {
      const rows = await Promise.resolve(query).catch((error) => {
        // Postgres cannot read a value, and those of the first page are never at fault.
        const isValue = String(error.cause?.code).startsWith('22');
        throw after !== undefined && isValue ? unknownPlace() : error;
      });
      const last = rows.length > limit ? rows[limit - 1] : undefined;
      if (last && last.cursor === rows[limit]?.cursor) {
        throw new Error('The last column of this order has the same value twice.');
      }
      return {
        items: rows.slice(0, limit).map(({ cursor: _, ...row }) => row),
        next: last ? Buffer.from(last.cursor).toString('base64url') : null,
      };
    },
  };
}

export const orderOf = (by: readonly SortBy[]): SQL[] =>
  by.map(({ column, descending }) => {
    const direction = sql.raw(descending ? 'desc' : 'asc');
    // Only where a value can be empty. An index has to fit these words, and the one of
    // a primary key does not have them.
    return column.notNull ? sql`${column} ${direction}` : sql`${column} ${direction} nulls last`;
  });

const commas = (parts: unknown[]) =>
  sql.join(
    parts.map((part) => sql`${part}`),
    sql`, `,
  );

/** Says which rows come after the place. Postgres gives each value the type of its column. */
function isAfter(by: readonly SortBy[], place: Place): SQL | undefined {
  const [first] = by;
  const compare = by.map(({ descending }) => sql.raw(descending ? '<' : '>'));
  if (by.every(({ column, descending }) => column.notNull && !descending === !first?.descending)) {
    // Compares whole rows, which starts at the right place in an index.
    return sql`(${commas(by.map(({ column }) => column))}) ${compare[0]} (${commas(place)})`;
  }
  const isSame = ({ column }: SortBy, i: number) =>
    place[i] === null ? sql`${column} is null` : sql`${column} = ${place[i]}`;
  const isPast = ({ column }: SortBy, i: number) => {
    if (place[i] === null) return sql`false`;
    const past = sql`${column} ${compare[i]} ${place[i]}`;
    return column.notNull ? past : sql`(${past} or ${column} is null)`;
  };
  const steps = by.map((one, i) => and(...by.slice(0, i).map(isSame), isPast(one, i)));
  return and(startOf(by, place), or(...steps));
}

/** Says of the first column once more where to start. An index cannot tell from an `or`. */
function startOf([first]: readonly SortBy[], [value]: Place): SQL | undefined {
  if (!first) return undefined;
  const { column, descending } = first;
  if (value === null) return sql`${column} is null`;
  const compare = sql.raw(descending ? '<=' : '>=');
  return column.notNull ? sql`${column} ${compare} ${value}` : undefined;
}

/** A place in one order says nothing in another. */
function nameOf(by: readonly SortBy[]): string {
  const names = by.map(({ column, descending }) => `${column.name}${descending ? '-' : '+'}`);
  return createHash('sha256').update(names.join()).digest('hex').slice(0, 8);
}

function readCursor(after: string, order: string, by: readonly SortBy[]): Place {
  try {
    const [of, ...place] = JSON.parse(Buffer.from(after, 'base64url').toString());
    const fits = ({ column }: SortBy, i: number) =>
      typeof place[i] === 'string' || (place[i] === null && !column.notNull);
    if (of === order && place.length === by.length && by.every(fits)) return place;
  } catch {
    // Whatever it is, it is none of ours.
  }
  throw unknownPlace();
}

function unknownPlace(): Refusal {
  const message = 'This place in the list is not known. Start from the first page.';
  return new Refusal(400, message, [{ in: 'query', path: ['after'], message }]);
}
