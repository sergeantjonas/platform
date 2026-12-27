import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test, vi } from 'vitest';
import { waitUntilLive } from '../src/lib/wait.ts';

// A small server stands in for the site. It gives the next answer at every
// visit and repeats the last one: a deploy number, or `away` for an error.

// Too long to run out by accident. Each test shortens the time it is about.
const TIMES = {
  betweenLooks: 5,
  betweenSignsOfLife: 10_000,
  untilItAppears: 10_000,
  serverWatches: 10_000,
  untilTheLastLook: 10_000,
  untilItCountsAsGone: 10_000,
};
const COMMIT = 'c'.repeat(40);

let server: Server | undefined;
let visits: number;

afterEach(() => {
  server?.close();
  vi.restoreAllMocks();
});

test('a version that appears and stays is live, whatever a single visit says', async () => {
  const started = performance.now();
  const answers = [4, 'away', 4, 'away', 5, 5, 'away', 5] as const;
  expect(await wait(5, answers, { untilTheLastLook: 100 })).toBe(5);
  expect(performance.now() - started).toBeGreaterThan(100);
});

test('a version that breaks after the swap fails as soon as the old number is back', async () => {
  await expect(wait(5, [4, 5, 5, 'away', 4])).rejects.toThrow(
    /broke after it went live.*back to deploy 4.*failed-5\.txt/s,
  );
  expect(visits).toBe(5);
});

test('a failure names the server of the project, or says that it does not know that', async () => {
  const breaks = [5, 4] as const;
  await expect(wait(5, breaks)).rejects.toThrow(
    /These ask vyoh\. Change that when the list has hello on another one\.\n.*\n {2}ssh vyoh '/,
  );
  const failure = wait(5, breaks, {}, COMMIT, () => 'vyoh-argus');
  await expect(failure).rejects.toThrow(/^(?!.*These ask).*ssh vyoh-argus '.*ssh vyoh-argus '/s);
});

test('a version that never appears fails, and says what runs instead', async () => {
  const short = { untilItAppears: 100 };
  await expect(wait(5, [4], short)).rejects.toThrow(
    /did not appear.*still runs deploy 4.*failed-5\.txt/s,
  );
  await expect(wait(5, [4, 'away'], short)).rejects.toThrow(
    /did not appear.*no good answer, and deploy 4 was the last/,
  );
});

test('a version that stops answering, with nothing to go back to, fails', async () => {
  const short = { untilTheLastLook: 50, untilItCountsAsGone: 50 };
  await expect(wait(1, [1, 'away'], short)).rejects.toThrow(/stopped answering.*failed-1\.txt/s);
});

test('a newer deploy counts as following it only after the time the server watches', async () => {
  expect(await wait(5, [5, 5, 5, 5, 6], { serverWatches: 10 })).toBe(6);
  await expect(wait(5, [4, 5, 6])).rejects.toThrow(/deploy 6 replaced it.*may have broken/);
  await expect(wait(5, [4, 6])).rejects.toThrow(/deploy 6 is live, and 5 was never seen/);
});

test('the waiting says now and then what the site runs', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  await expect(wait(5, ['away', 4, 6], { betweenSignsOfLife: 0 })).rejects.toThrow();
  expect(log.mock.calls.join('\n')).toMatch(
    /the site gives no good answer\n.*the site runs deploy 4/,
  );

  log.mockClear();
  await expect(wait(5, ['away', 4, 6])).rejects.toThrow();
  expect(log).not.toHaveBeenCalled();
});

test('the same number with another commit is not this deploy', async () => {
  await expect(wait(5, [5], {}, 'd'.repeat(40))).rejects.toThrow(/already had a deploy 5/);
});

async function wait(
  wanted: number,
  answers: readonly (number | 'away')[],
  times: Partial<typeof TIMES> = {},
  commit = COMMIT,
  findServer?: () => string,
) {
  server?.close();
  visits = 0;
  server = createServer((request, response) => {
    const answer = answers[Math.min(visits, answers.length - 1)];
    visits += 1;
    const good = request.url === '/health' && answer !== 'away';
    response.writeHead(good ? 200 : 502, { connection: 'close' });
    response.end(good ? JSON.stringify({ status: 'ok', commit, deployNumber: answer }) : 'away');
  });
  const { promise, resolve } = Promise.withResolvers<void>();
  server.listen(0, '127.0.0.1', resolve);
  await promise;
  const { port } = server.address() as AddressInfo;
  const site = { name: 'hello', url: `http://127.0.0.1:${port}`, findServer };
  return waitUntilLive(site, { deployNumber: wanted, commit: COMMIT }, { ...TIMES, ...times });
}
