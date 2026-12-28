import { Refusal } from '../refusal.ts';
import { orderOf, type SortBy } from './page-of.ts';

/**
 * A page of a list by its number, for a list that shows how many there are. It skips the
 * rows of the pages before it, and counts all of them. What is added meanwhile moves the
 * rows, so one can come on two pages. The last column has to be one that is never the same
 * twice, such as the id, or rows in the same place can change places between two pages.
 */
export function numberedPageOf(
  by: readonly [SortBy, ...SortBy[]],
  perPage: number,
  number = 1,
): NumberedPage {
  const offset = (number - 1) * perPage;
  if (!(Number.isInteger(number) && number >= 1 && Number.isSafeInteger(offset))) {
    const message = 'There is no page with this number.';
    throw new Refusal(400, message, [{ in: 'query', path: ['page'], message }]);
  }
  return {
    orderBy: orderOf(by),
    limit: perPage,
    offset,
    async answer(query, count) {
      const items = await query;
      // The last page says itself how many there are.
      const isEnd = items.length < perPage && (items.length > 0 || offset === 0);
      return { items, total: isEnd ? offset + items.length : await count, perPage };
    },
  };
}

type NumberedPage = {
  orderBy: ReturnType<typeof orderOf>;
  limit: number;
  offset: number;
  /**
   * Makes the answer of the route. It asks for the count only when the rows do not tell,
   * so give it the query and not its number.
   */
  answer: <Row>(
    query: PromiseLike<Row[]>,
    count: PromiseLike<number>,
  ) => Promise<{ items: Row[]; total: number; perPage: number }>;
};
