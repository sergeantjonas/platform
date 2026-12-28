import { createServer } from '@vyoh/server';
import { afterEach, beforeEach, expect, type MockInstance, test, vi } from 'vitest';

const ADDRESS = '/api/page-errors';
// A folder that is not there is what `pnpm dev` has.
const newApp = (webRoot = '/not-built') =>
  createServer({ name: 'test', logger: false, webRoot, toJsonSchema: (schema) => schema });
const good = { kind: 'error', message: 'It broke.', stack: 'at one.js:1:2', page: '/notes' };

let app: ReturnType<typeof newApp>;
let warn: MockInstance;
beforeEach(() => {
  app = newApp();
  // Without a log, every request writes in the one of the app.
  warn = vi.spyOn(app.log, 'warn');
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
  await app.close();
});
const post = (payload: unknown, type = 'application/json') =>
  app.inject({
    method: 'POST',
    url: ADDRESS,
    headers: { 'content-type': type },
    payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
const written = () => warn.mock.calls.filter(([, text]) => text === 'an error in the page');

/** A stand-in for the browser, with a fresh page that has reported nothing yet. */
async function openPage(pathname = '/notes') {
  const window = new EventTarget();
  const sent: Blob[] = [];
  vi.stubGlobal('window', window);
  vi.stubGlobal('location', { pathname });
  vi.stubGlobal('navigator', {
    sendBeacon: (address: string, body: Blob) => {
      expect(address).toBe(ADDRESS);
      sent.push(body);
    },
  });
  const page = await import('@vyoh/server/page');
  const fail = (type: string, more: object) =>
    window.dispatchEvent(Object.assign(new Event(type), more));
  return { ...page, fail, sent };
}

test('an error that nothing caught ends in the log of the server', async () => {
  const { reportErrors, fail, sent } = await openPage();
  reportErrors();
  fail('error', { error: new TypeError('x is not a function') });
  fail('unhandledrejection', { reason: 'only a text' });
  // Of a script of another site, or a warning about sizes.
  fail('error', { error: undefined, message: 'Script error.' });

  expect(sent).toHaveLength(2);
  for (const body of sent) {
    expect((await post(await body.text(), body.type)).statusCode).toBe(204);
  }
  expect(written().map(([{ pageError }]) => pageError)).toEqual([
    {
      kind: 'error',
      message: 'x is not a function',
      stack: expect.stringContaining('page-errors.test.ts'),
      page: '/notes',
    },
    { kind: 'rejection', message: 'only a text', stack: '', page: '/notes' },
  ]);
});

test('a page tells five errors at most, and none that the server knows', async () => {
  const page = await openPage();
  page.report('query', new page.Refused(404, 'There is no such note.'));
  page.report('query', new page.Unreachable('/api/hello did not answer.'));
  expect(page.sent).toHaveLength(0);

  // What a query caught can reach React too.
  const error = new page.UnexpectedAnswer('No.');
  page.report('query', error);
  page.report('react', error);
  expect(page.sent).toHaveLength(1);

  for (let time = 0; time < 9; time += 1) page.report('query', new page.UnexpectedAnswer('No.'));
  expect(page.sent).toHaveLength(5);
});

test('what cannot be told does not break the page', async () => {
  const { report, sent } = await openPage();
  report('error', undefined);
  report('error', Object.create(null));
  vi.stubGlobal('navigator', {});
  report('error', new Error('It broke.'));
  expect(sent).toHaveLength(1);
});

test('an error with a long text still fits', async () => {
  const { report, sent } = await openPage(`/${'long'.repeat(100)}`);
  // Three bytes for each letter.
  const error = new Error('誤'.repeat(10_000));
  error.stack = '誤り one.js:1:2\n'.repeat(10_000);
  report('react', error);

  expect((await post((await sent[0]?.text()) ?? '')).statusCode).toBe(204);
  expect(written()[0]?.[0].pageError.message).toHaveLength(500);
});

test('the log gets ten a minute, and one line about the others', async () => {
  await app.ready();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  for (let time = 0; time < 14; time += 1) expect((await post(good)).statusCode).toBe(204);
  expect(written()).toHaveLength(10);

  vi.advanceTimersByTime(60_000);
  expect(warn).toHaveBeenLastCalledWith({ leftOut: 4 }, expect.any(String));
  await post(good);
  expect(written()).toHaveLength(11);

  // Nothing was left out in the minute that follows, so nothing is said.
  warn.mockClear();
  vi.advanceTimersByTime(60_000);
  expect(warn).not.toHaveBeenCalled();
});

test('what is no error of a page is refused, and not written', async () => {
  expect((await post({ ...good, stack: 'x'.repeat(9_000) })).statusCode).toBe(413);
  expect((await post({ ...good, stack: 'x'.repeat(2_000) })).statusCode).toBe(400);
  expect((await post({ message: 'no more' })).statusCode).toBe(400);
  // What another site may send without asking first.
  expect((await post(good, 'text/plain')).statusCode).toBe(400);
  expect(written()).toHaveLength(0);

  // A field of a later version is not written, and the rest is.
  await post({ ...good, password: 'secret' });
  expect(written()[0]?.[0]).toEqual({ pageError: good });
});

test('a server without a page has no such route', async () => {
  const api = createServer({ name: 'test', logger: false, toJsonSchema: (schema) => schema });
  expect((await api.inject({ method: 'POST', url: ADDRESS, payload: good })).statusCode).toBe(404);
  await api.close();
});
