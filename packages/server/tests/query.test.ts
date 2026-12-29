import { InfiniteQueryObserver, MutationObserver, QueryObserver } from '@tanstack/react-query';
import { createServer, Refusal, type Server } from '@vyoh/server';
import { ask } from '@vyoh/server/page';
import { type Address, createQueryClient, from, type Params, pagesOf } from '@vyoh/server/query';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import * as z from 'zod/mini';

const noteSchema = z.object({ title: z.string() });
const listSchema = z.object({ items: z.array(noteSchema), next: z.nullable(z.string()) });
const done = z.undefined();

let asked: string[] = [];
const app = createServer({ name: 'test', logger: false, toJsonSchema: (schema) => schema });
app.register(
  async (api: Server) => {
    api.addHook('onRequest', async ({ url }) => {
      asked.push(url);
    });
    const note = async () => ({ title: 'First' });
    for (const address of ['/notes/1', '/notes/2', '/notes-of-others', '/people']) {
      api.get(address, note);
    }
    api.get<{ Querystring: { after?: string } }>('/notes', async ({ query: { after } }) => {
      const nr = Number(after?.split('&')[1] ?? 1);
      return { items: [{ title: `Note ${nr}` }], next: nr < 3 ? `a+b &${nr + 1}` : null };
    });
    api.post('/notes', (_request, reply) => reply.code(204).send());
    api.get('/wrong', async () => ({ title: 5 }));
    api.get('/broken', async () => {
      throw new Error('broken');
    });
    api.post('/broken', async () => {
      throw new Error('broken');
    });
    const refuse = (status: number) => async () => {
      throw new Refusal(status, 'No.');
    };
    api.get('/refused', refuse(409));
    for (const status of [400, 404, 409]) api.post(`/refused/${status}`, refuse(status));
    api.post('/slow', () => new Promise(() => {}));
  },
  { prefix: '/api' },
);

const reported: string[] = [];
const report = (kind: string, error: unknown) => reported.push(`${kind}: ${(error as Error).name}`);
let client: ReturnType<typeof createQueryClient>;
let server: string;
beforeAll(async () => {
  server = await app.listen();
});
afterAll(() => app.close());
beforeEach(() => {
  // A page asks its own server, and leaves out where that is.
  const real = fetch;
  vi.stubGlobal('fetch', (address: string, init: RequestInit) => real(`${server}${address}`, init));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  asked = [];
  reported.length = 0;
  client = createQueryClient({ report });
  client.mount();
});
afterEach(() => {
  client.unmount();
  client.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const note = (address: Address, params?: Params) => from(address, noteSchema, params);
const isDone = (state: { isFetching: boolean }) => !state.isFetching;

/** Shows it on the screen, and waits until its data is there. */
async function show(options: ReturnType<typeof note>) {
  const observer = new QueryObserver(client, options);
  observer.subscribe(() => {});
  await vi.waitUntil(() => isDone(observer.getCurrentResult()));
  return observer;
}
async function showPages(options = pagesOf('/api/notes', listSchema)) {
  const observer = new InfiniteQueryObserver(client, options);
  observer.subscribe(() => {});
  await vi.waitUntil(() => isDone(observer.getCurrentResult()));
  return observer;
}
const change = (address: Address, changes: Address[]) =>
  new MutationObserver(client, {
    mutationFn: () => ask(address, done, { method: 'POST' }),
    meta: { changes },
  }).mutate();

test('what a loader or a hover asked just before is not asked a second time', async () => {
  await client.ensureQueryData(note('/api/notes/1'));
  const { data } = (await show(note('/api/notes/1'))).getCurrentResult();

  expect(data).toEqual({ title: 'First' });
  expect(asked).toEqual(['/api/notes/1']);
});

test('one address has one key, however it was written', async () => {
  await show(note('/api/people', { sort: 'name', page: 2, old: undefined }));
  await show(note('/api/people', { page: '2', sort: 'name' }));
  await show(note('/api/people?sort=name', { page: 2 }));
  expect(asked).toEqual(['/api/people?page=2&sort=name']);
});

test('a list asks for the next page with what the last one answered', async () => {
  const list = await showPages(pagesOf('/api/notes', listSchema, { sort: '-created' }));
  await list.fetchNextPage();
  const { data, hasNextPage } = await list.fetchNextPage();

  expect(data).toEqual([{ title: 'Note 1' }, { title: 'Note 2' }, { title: 'Note 3' }]);
  expect(hasNextPage).toBe(false);
  expect(asked).toEqual([
    '/api/notes?sort=-created',
    '/api/notes?after=a%2Bb+%262&sort=-created',
    '/api/notes?after=a%2Bb+%263&sort=-created',
  ]);
});

test('only what did not answer is asked again, and once', async () => {
  const fail = (address: Address) => client.fetchQuery({ ...note(address), retryDelay: 1 });
  await expect(fail('/api/broken')).rejects.toThrow();
  await expect(fail('/api/wrong')).rejects.toThrow();
  await expect(fail('/api/refused')).rejects.toThrow();
  expect(asked).toEqual(['/api/broken', '/api/broken', '/api/wrong', '/api/refused']);
});

test('a change asks again for what it made old, and is done once that is there', async () => {
  const one = await show(note('/api/notes/1'));
  const others = [await show(note('/api/people')), await show(note('/api/notes-of-others'))];
  const list = await showPages();
  await list.fetchNextPage();
  await client.prefetchQuery(note('/api/notes/2'));
  asked = [];

  await change('/api/notes', ['/api/notes']);

  expect(asked).toContain('/api/notes/1');
  expect(one.getCurrentResult().isFetching).toBe(false);
  // The pages of a list come one after another, so nobody waited for them.
  expect(list.getCurrentResult().isFetching).toBe(true);
  await vi.waitUntil(() => isDone(list.getCurrentResult()));
  expect(asked.toSorted()).toEqual([
    '/api/notes',
    '/api/notes',
    '/api/notes/1',
    '/api/notes?after=a%2Bb+%262',
  ]);
  // Not on the screen, so it is asked when a page needs it.
  expect(client.getQueryState(note('/api/notes/2').queryKey)?.isInvalidated).toBe(true);
  for (const other of others) expect(other.getCurrentResult().isStale).toBe(false);
});

test('a change makes nothing old when what was sent is wrong', async () => {
  await show(note('/api/notes/1'));
  asked = [];

  await expect(change('/api/refused/400', ['/api/notes'])).rejects.toThrow('No.');
  // A request that just left is not in `asked` yet.
  expect(client.isFetching()).toBe(0);
  expect(asked).toEqual(['/api/refused/400']);
});

test.each(['/api/refused/404', '/api/refused/409', '/api/broken'] as const)(
  'a change asks again for what the page shows, after %s',
  async (address) => {
    const one = await show(note('/api/notes/1'));
    asked = [];

    // Once, because it could otherwise happen twice.
    await expect(change(address, ['/api/notes'])).rejects.toThrow();
    await vi.waitUntil(() => asked.length > 1 && isDone(one.getCurrentResult()));
    expect(asked).toEqual([address, '/api/notes/1']);
  },
);

test('a change that the page stopped is no fault, and can have happened all the same', async () => {
  const one = await show(note('/api/notes/1'));
  asked = [];
  const stop = new AbortController();
  const stopped = new MutationObserver(client, {
    mutationFn: () => ask('/api/slow', done, { method: 'POST', signal: stop.signal }),
    meta: { changes: ['/api/notes'] },
  }).mutate();
  await vi.waitUntil(() => asked.length > 0);
  stop.abort();

  await expect(stopped).rejects.toThrow(expect.objectContaining({ name: 'AbortError' }));
  await vi.waitUntil(() => asked.length > 1 && isDone(one.getCurrentResult()));
  expect(asked).toEqual(['/api/slow', '/api/notes/1']);
  expect(reported).toEqual([]);
});

test('the reporter hears of faults, and not of a refusal or a refresh without an answer', async () => {
  const seen = note('/api/notes/1');
  // Every time the same query, with another answer.
  const answer = async (address: Address) => {
    const options = { ...note(address), queryKey: seen.queryKey, retryDelay: 1, staleTime: 0 };
    await client.fetchQuery(options).catch(() => {});
  };
  await answer('/api/refused');
  expect(reported).toEqual([]);
  await answer('/api/broken');
  expect(reported.splice(0)).toEqual(['query: Unreachable']);

  await answer('/api/notes/1');
  await answer('/api/broken');
  expect(reported).toEqual([]);
  await answer('/api/wrong');
  expect(reported.splice(0)).toEqual(['query: UnexpectedAnswer']);

  await change('/api/refused/409', []).catch(() => {});
  await change('/api/broken', []).catch(() => {});
  expect(reported).toEqual(['mutation: Unreachable']);
});

test('the types come from the schema and the address', () => {
  const page = client.getQueryData(note('/api/notes/1').queryKey);
  page?.title satisfies string | undefined;
  const items = new InfiniteQueryObserver(client, pagesOf('/api/notes', listSchema));
  items.getCurrentResult().data satisfies { title: string }[] | undefined;

  // @ts-expect-error: not an address of the project's own server.
  from('/notes', noteSchema);
  // @ts-expect-error: a list has items and next.
  pagesOf('/api/notes', noteSchema);
  new MutationObserver(client, { meta: { changes: ['/api/notes'], own: 'text' } });
  // @ts-expect-error: the same, for what a change makes old.
  new MutationObserver(client, { meta: { changes: ['notes'] } });
});
