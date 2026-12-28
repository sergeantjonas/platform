import { createServer, type Server } from '@vyoh/server';
import { repeat } from '@vyoh/server/jobs';
import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => vi.unstubAllEnvs());

type Work = Parameters<typeof repeat>[0];
/** The lines of the log that are about the work. */
function make(work: Partial<Work> & Pick<Work, 'do'>) {
  const app = createServer({ name: 'test', logger: false, toJsonSchema: (of) => of });
  const log: string[] = [];
  app.register(async (api: Server) => {
    api.log = {
      ...api.log,
      info: (text: string) => log.push(text),
      error: (_error: unknown, text: string) => log.push(text),
    } as unknown as Server['log'];
    await repeat({ name: 'the work', pause: 5, ...work })(api);
  });
  return { app, log, listen: () => app.listen({ host: '127.0.0.1', port: 0 }) };
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('one at a time, and the pause begins after the end', async () => {
  let isBusy = false;
  let endedAt = 0;
  const pauses: number[] = [];
  const { app, listen } = make({
    pause: 60,
    do: async () => {
      expect(isBusy).toBe(false);
      if (endedAt) pauses.push(performance.now() - endedAt);
      isBusy = true;
      await wait(100);
      isBusy = false;
      endedAt = performance.now();
    },
  });
  await listen();
  await vi.waitFor(() => expect(pauses.length).toBeGreaterThan(2), 5_000);
  await app.close();
  // Counted from the start, there would be none left.
  expect(Math.min(...pauses)).toBeGreaterThan(50);
});

test('goes on after a failure, and only the first of a row is in the log', async () => {
  let count = 0;
  const { app, log, listen } = make({
    do: async () => {
      count += 1;
      if ([2, 3, 4, 6].includes(count)) throw new Error('no answer');
    },
  });
  await listen();
  await vi.waitFor(() => expect(count).toBeGreaterThan(7), 5_000);
  await app.close();
  const row = ['the work failed', 'the work works again'];
  expect(log).toEqual([...row, ...row]);
});

test('a stop waits for what it is doing, tells it, and begins nothing after it', async () => {
  let count = 0;
  let isDone = false;
  const { app, log, listen } = make({
    do: async (stop) => {
      count += 1;
      await new Promise((resolve) => stop.addEventListener('abort', resolve));
      await wait(50);
      isDone = true;
      stop.throwIfAborted();
    },
  });
  await listen();
  await vi.waitFor(() => expect(count).toBe(1));
  await app.close();
  expect(isDone).toBe(true);
  await wait(30);
  expect(count).toBe(1);
  expect(log).toEqual([]);
});

test('a stop during the pause begins nothing more', async () => {
  const work = vi.fn(async () => {});
  const { app, listen } = make({ do: work, pause: 500 });
  await listen();
  await vi.waitFor(() => expect(work).toHaveBeenCalledTimes(1));
  // Let go of the work, so that only the pause is left.
  await wait(20);
  await app.close();
  await wait(600);
  expect(work).toHaveBeenCalledTimes(1);
});

test('a stop before the server listens begins nothing', async () => {
  const work = vi.fn(async () => {});
  const { app, listen } = make({ do: work });
  await Promise.allSettled([listen(), app.close()]);
  await wait(30);
  expect(work).not.toHaveBeenCalled();
});

test.each([
  { where: 'in the check of a new version', env: { DEPLOY_CHECK: 'true' }, runs: [false, false] },
  { where: 'with example secrets', env: { EXAMPLE_SECRETS: 'true' }, runs: [true, false] },
  { where: 'live', env: {}, runs: [true, true] },
])('$where, plain work and work with secrets run: $runs', async ({ env, runs }) => {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const ran = await Promise.all(
    [false, true].map(async (needsSecrets) => {
      const work = vi.fn(async () => {});
      const { app, listen } = make({ do: work, needsSecrets });
      await listen();
      await wait(30);
      await app.close();
      return work.mock.calls.length > 0;
    }),
  );
  expect(ran).toEqual(runs);
});

test('a test, or the command that reads the routes, starts nothing', async () => {
  const work = vi.fn(async () => {});
  const { app } = make({ do: work });
  await app.ready();
  await app.inject('/health');
  await wait(30);
  await app.close();
  expect(work).not.toHaveBeenCalled();
});
