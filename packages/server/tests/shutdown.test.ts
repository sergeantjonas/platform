import { once } from 'node:events';
import { Agent, get, type IncomingMessage } from 'node:http';
import { text } from 'node:stream/consumers';
import { setTimeout as wait } from 'node:timers/promises';
import { expect, test } from 'vitest';
import { startApp } from './start-app.ts';

/** Asks over a connection that the caller wants to keep, as nginx does. */
async function ask(agent: Agent, address: string, headers = {}): Promise<IncomingMessage> {
  const [response] = await once(get(address, { agent, headers }), 'response');
  return response;
}

/** What `EventSource` in a browser asks for. */
const LIVE = { accept: 'text/event-stream' };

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

test.each([
  // Node does not tell its type, so what was asked for has to.
  ['written by its route', '/live', LIVE],
  ['sent from a source, to who did not ask for a stream', '/live-from-a-source', {}],
])('a live stream is ended when it is %s', async (_how, path, headers) => {
  const { address, log, stop } = await startApp();
  const response = await ask(new Agent({ keepAlive: true }), `${address}${path}`, headers);
  const body = text(response);
  await wait(200);

  const { code, seconds } = await stop();

  // `text` would have failed on a connection that was cut off.
  expect(await body).toMatch(/^(data: more\n\n)+$/);
  expect(code).toBe(0);
  expect(seconds).toBeLessThan(1);
  expect(log.map(({ msg }) => msg)).not.toContain('shutdown took too long, exiting');
});

test('so is one that has sent nothing yet', async () => {
  const { address, stop } = await startApp();
  const asked = ask(new Agent({ keepAlive: true }), `${address}/live-and-quiet`, LIVE);
  await wait(200);

  const [response, { code, seconds }] = await Promise.all([asked, stop()]);

  // With an answer of another type, a browser does not ask again.
  expect(response.headers['content-type']).toBe('text/event-stream');
  expect(await text(response)).toBe('');
  expect(code).toBe(0);
  expect(seconds).toBeLessThan(1);
});

test('so is one that had been asked for, and begins after the signal', async () => {
  const { address, stop } = await startApp();
  const asked = ask(new Agent({ keepAlive: true }), `${address}/live-in-a-moment`, LIVE);
  await wait(200);

  const [response, { code, seconds }] = await Promise.all([asked, stop()]);

  expect(response.headers['content-type']).toBe('text/event-stream');
  expect(await text(response)).toContain('data: more');
  expect(code).toBe(0);
  expect(seconds).toBeLessThan(2);
});

test('an answer that is no stream stays whole, also for who asked for one', async () => {
  const { address, stop } = await startApp();
  const asked = ask(new Agent({ keepAlive: true }), `${address}/slow-pieces`, LIVE);
  await wait(200);

  const [response, { code }] = await Promise.all([asked.then(text), stop()]);

  expect(response).toBe('first last');
  expect(code).toBe(0);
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
