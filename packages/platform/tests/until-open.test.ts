import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, onTestFinished, test } from 'vitest';
import { untilOpen } from '../src/lib/postgres.ts';

/**
 * A port on which nothing listens, with the server that can. No system gives a port in
 * this range to whoever asks for any, so nothing else takes it meanwhile.
 */
async function closedPort(): Promise<{ port: number; server: Server }> {
  for (;;) {
    const port = randomInt(20_000, 30_000);
    const server = createServer((socket) => socket.destroy());
    try {
      await once(server.listen(port, '127.0.0.1'), 'listening');
    } catch {
      continue;
    }
    server.close();
    await once(server, 'close');
    return { port, server };
  }
}

test('a port that opens later than the database is ready is waited for', async () => {
  const { port, server } = await closedPort();
  onTestFinished(() => void server.close());
  let isOpen = false;
  const waits = untilOpen(port, () => false, Date.now() + 5_000).then(() => isOpen);
  await sleep(200);
  isOpen = true;
  server.listen(port, '127.0.0.1');
  expect(await waits).toBe(true);
});

test('a port that stays closed is given up in time, and at once when the database ended', async () => {
  const { port } = await closedPort();
  const refused = `the database is on port ${port}, and nothing answers there: connect ECONNREFUSED`;
  await expect(untilOpen(port, () => false, Date.now() + 100)).rejects.toThrow(refused);
  await expect(untilOpen(port, () => true, Date.now() + 60_000)).rejects.toThrow(refused);
});
