import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { Agent, get, type IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { text } from 'node:stream/consumers';
import { setTimeout as wait } from 'node:timers/promises';
import { afterEach, expect, test } from 'vitest';

const running = new Set<ChildProcess>();
afterEach(() => {
  for (const child of running) child.kill('SIGKILL');
  running.clear();
});

/** Starts the app, and gives its address, its log and a way to stop it. */
async function startApp() {
  const child = spawn(process.execPath, [join(import.meta.dirname, 'app-to-stop.ts')], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '0',
      COMMIT: 'abc',
      DEPLOY_NUMBER: '3',
      LOG_LEVEL: 'info',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  running.add(child);
  const log: { msg: string; [field: string]: unknown }[] = [];
  const lines = createInterface({ input: child.stdout });
  await new Promise<void>((resolve, reject) => {
    child.once('exit', () => reject(new Error('The app stopped before it had started.')));
    lines.on('line', (line) => {
      log.push(JSON.parse(line));
      if (log.at(-1)?.msg === 'started') resolve();
    });
  });
  const address = log.map(({ msg }) => /http:\S+/.exec(msg)?.[0]).find(Boolean);
  const stop = async (signal: NodeJS.Signals = 'SIGTERM') => {
    const since = performance.now();
    child.kill(signal);
    const [code] = await once(child, 'close');
    return { code, seconds: (performance.now() - since) / 1_000 };
  };
  return { address, log, stop };
}

/** Asks over a connection that the caller wants to keep, as nginx does. */
async function ask(agent: Agent, address: string): Promise<IncomingMessage> {
  const [response] = await once(get(address, { agent }), 'response');
  return response;
}

test('it logs what runs, and stops at once when nothing is asked', async () => {
  const { address, log, stop } = await startApp();
  expect(log.at(-1)).toMatchObject({ name: 'test', commit: 'abc', deployNumber: 3 });
  const agent = new Agent({ keepAlive: true });
  await text(await ask(agent, `${address}/health`));

  // The connection is still open, and nobody asks anything over it.
  const { code, seconds } = await stop();

  expect(code).toBe(0);
  expect(seconds).toBeLessThan(1);
  expect(log.map(({ msg }) => msg)).toContain('shutting down');
});

test('Ctrl+C stops it the same way', async () => {
  const { stop } = await startApp();

  expect((await stop('SIGINT')).code).toBe(0);
});

test('a request in flight gets its answer, and its connection is closed', async () => {
  const { address, stop } = await startApp();
  const agent = new Agent({ keepAlive: true });
  const asked = ask(agent, `${address}/slow`);
  await wait(200);

  const [response, { code, seconds }] = await Promise.all([asked, stop()]);

  expect(await text(response)).toBe('done');
  expect(response.headers.connection).toBe('close');
  expect(code).toBe(0);
  expect(seconds).toBeLessThan(2);
});

test('so does one whose answer had already begun', async () => {
  const { address, stop } = await startApp();
  const agent = new Agent({ keepAlive: true });
  const response = await ask(agent, `${address}/slow-text`);
  expect(response.headers.connection).toBe('keep-alive');

  const [body, { code, seconds }] = await Promise.all([text(response), stop()]);

  expect(body).toBe('first last');
  expect(code).toBe(0);
  expect(seconds).toBeLessThan(2);
});

test('a request that never ends is cut off before Docker kills the server', async () => {
  const { address, log, stop } = await startApp();
  get(`${address}/never`).on('error', () => {});
  await wait(200);

  const { code, seconds } = await stop();

  expect(code).toBe(1);
  expect(seconds).toBeGreaterThan(7);
  expect(seconds).toBeLessThan(10);
  expect(log.map(({ msg }) => msg)).toContain('shutdown took too long, exiting');
}, 15_000);
