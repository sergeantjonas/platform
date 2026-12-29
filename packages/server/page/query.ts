import type { StandardSchemaV1 } from '@standard-schema/spec';
import {
  type InfiniteData,
  infiniteQueryOptions,
  MutationCache,
  QueryCache,
  QueryClient,
  queryOptions,
} from '@tanstack/react-query';
import { ask, Refused, retry, Unreachable } from './ask.ts';

/** An address of the project's own server. */
export type Address = `/api/${string}`;

/** What stands after the `?` of an address. What is `undefined` is left out. */
export type Params = Record<string, string | number | boolean | undefined>;

/** One page of a list, as `pageOf` of `@vyoh/server/database` answers it. */
export type PageOf<Item> = { items: Item[]; next: string | null };

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /** The addresses that this change makes old, each with every address below it. */
      changes?: readonly Address[];
      /** What a project adds itself. */
      [name: string]: unknown;
    };
  }
}

// What the page changes is gone, or is not as the page shows it.
const SAYS_OLD = [404, 409];

/** The client of a project. `report` hears of the errors that nobody meant. */
export function createQueryClient({
  report,
}: {
  report: (kind: string, error: unknown) => void;
}): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError(error, { state }) {
        // What is on the screen stays, and the next time can work again.
        const isRefresh = error instanceof Unreachable && state.data !== undefined;
        if (!isRefresh && !(error instanceof Refused)) report('query', error);
      },
    }),
    mutationCache: new MutationCache({
      onError(error, _sent, _before, { meta }, { client }) {
        const isRefused = error instanceof Refused;
        // The page itself stopped what was aborted.
        if (!isRefused && error.name !== 'AbortError') report('mutation', error);
        // After any other refusal the page is right. Without one, the server can have done
        // it all the same.
        if (!isRefused || SAYS_OLD.includes(error.status)) void makeOld(client, meta?.changes);
      },
      // Is waited for, so a button stays busy until the screen shows what it changed.
      onSuccess: (_answer, _sent, _before, { meta }, { client }) => makeOld(client, meta?.changes),
    }),
    // With 0, a page asks a second time for what its loader or a hover asked just before.
    defaultOptions: { queries: { staleTime: 60_000, retry } },
  });
}

/** Asks again for what is on the screen. The rest is asked again when a page needs it. */
async function makeOld(client: QueryClient, changes: readonly Address[] = []): Promise<void> {
  const asked = changes.map((address) => {
    const queryKey = keyOf(address);
    // Its pages come one after another, and nobody waits for that.
    void client.invalidateQueries({ queryKey, predicate: isPages });
    return client.invalidateQueries({ queryKey, predicate: (query) => !isPages(query) });
  });
  await Promise.all(asked);
}

/** One answer. Its key comes from the address, so the two always fit. */
export const from = <Schema extends StandardSchemaV1>(
  address: Address,
  schema: Schema,
  params?: Params,
) =>
  queryOptions({
    queryKey: keyOf(address, params),
    queryFn: ({ signal }) => ask(fullAddress(address, params), schema, { signal }),
  });

/** A list with a next page, for `useInfiniteQuery`. Its data is one list of all items. */
export const pagesOf = <Item>(
  address: Address,
  schema: StandardSchemaV1<unknown, PageOf<Item>>,
  params?: Params,
) =>
  infiniteQueryOptions({
    // The same address can also be asked for one answer, which is kept in another shape.
    queryKey: [...keyOf(address, params), PAGES],
    queryFn: ({ signal, pageParam: after }) =>
      ask(fullAddress(address, { ...params, after }), schema, { signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: ({ next }) => next ?? undefined,
    select: allItems<Item>,
  });

// The other parts of a key are texts, so this can be none of them.
const PAGES = { pages: true };
const isPages = ({ queryKey }: { queryKey: readonly unknown[] }) =>
  typeof queryKey.at(-1) === 'object';

// One function for every render, because with a new one the list is made again.
const allItems = <Item>({ pages }: InfiniteData<PageOf<Item>>): Item[] =>
  pages.flatMap(({ items }) => items);

/** The parts of the address, so `/api/pages` is also the start of all that is below it. */
function keyOf(address: Address, params?: Params): readonly unknown[] {
  const [path = '', search] = fullAddress(address, params).split('?');
  const parts = path.split('/').filter((part) => part !== '');
  return search ? [...parts, `?${search}`] : parts;
}

function fullAddress(address: Address, params: Params = {}): string {
  const [path = '', written] = address.split('?');
  const search = new URLSearchParams(written);
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined) search.set(name, String(value));
  }
  // The same whatever order they were written in.
  search.sort();
  const text = search.toString();
  return text === '' ? path : `${path}?${text}`;
}
