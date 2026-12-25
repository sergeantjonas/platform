import { once } from 'node:events';
import { Agent, get, type IncomingMessage } from 'node:http';
import { text } from 'node:stream/consumers';
import { setTimeout as wait } from 'node:timers/promises';
import { expect, test } from 'vitest';
import { startApp } from './start-app.ts';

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
