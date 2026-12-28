import { createServer, type Issue, Refusal, type Server } from '@vyoh/server';
import { ask, Refused, retry, UnexpectedAnswer, Unreachable } from '@vyoh/server/page';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import * as z from 'zod/mini';

const noteSchema = z.object({ title: z.string(), tags: z.array(z.string()) });
const NOTE = { title: 'First', tags: ['new'] };
const TAKEN: Issue[] = [{ in: 'body', path: ['title'], message: 'Choose another one.' }];

const app = createServer({ name: 'test', logger: false, toJsonSchema: (schema) => schema });
app.register(async (api: Server) => {
  api.get('/note', async () => NOTE);
  api.post('/note', async ({ body }) => body);
  api.addContentTypeParser(
    ['text/markdown', 'application/octet-stream'],
    { parseAs: 'buffer' },
    async (_request: unknown, bytes: Buffer) => bytes,
  );
  api.post('/file', async ({ body, headers }) => ({
    title: (body as Buffer).toString('hex'),
    tags: [headers['content-type']],
  }));
  api.put('/note', async ({ headers }) => ({ title: headers['x-from'], tags: ['put'] }));
  api.get('/wrong', async () => ({ title: 5, tags: ['one', 2] }));
  api.get('/text', async () => 'no JSON');
  api.delete('/note', (_request, reply) => reply.code(204).send());
  api.get('/missing', async () => {
    throw Object.assign(new Error('There is no such note.'), { statusCode: 404 });
  });
  api.get('/taken', async () => {
    throw new Refusal(409, 'The title is taken.', TAKEN);
  });
  // As nginx refuses a request.
  api.get('/too-large', (_request, reply) =>
    reply.code(413).type('text/html').send('<h1>413</h1>'),
  );
  api.get('/half', (_request, reply) => {
    reply.raw.writeHead(200, { 'content-type': 'application/json', 'content-length': '100' });
    reply.raw.write('{"title": "Fi', () => reply.raw.destroy());
  });
  api.get('/stuck', (_request, reply) => {
    reply.raw.writeHead(200, { 'content-type': 'application/json' });
    reply.raw.write('{"title": "Fi');
  });
  api.get('/odd', (_request, reply) => reply.code(400).send({ message: { not: 'a text' } }));
  api.get('/broken', async () => {
    throw new Error('no answer from 10.0.0.4:5432');
  });
  api.get('/never', () => new Promise(() => {}));
});
let server: string;
beforeAll(async () => {
  server = await app.listen();
});
afterAll(() => {
  // Some answers never end.
  app.server.closeAllConnections();
  return app.close();
});

test('gives back what fits the contract', async () => {
  expect(await ask(`${server}/note`, noteSchema)).toEqual(NOTE);
});

test('sends a body as JSON, with POST unless it says otherwise', async () => {
  expect(await ask(`${server}/note`, noteSchema, { body: NOTE })).toEqual(NOTE);
  const headers = { 'x-from': 'a header', 'Content-Type': 'text/plain' };
  const options = { method: 'PUT', body: NOTE, headers };
  expect(await ask(`${server}/note`, noteSchema, options)).toMatchObject({ title: 'a header' });
});

test('sends a file as it is, with its own type', async () => {
  // No text, so whatever reads it as one changes it.
  const bytes = new Uint8Array([0xff, 0x00, 0x7b]);
  const send = (body: Blob) => ask(`${server}/file`, noteSchema, { body });

  const file = new File([bytes], 'page.md', { type: 'text/markdown' });
  expect(await send(file)).toEqual({ title: 'ff007b', tags: ['text/markdown'] });
  const unknown = { title: 'ff007b', tags: ['application/octet-stream'] };
  expect(await send(new Blob([bytes]))).toEqual(unknown);
  const headers = { 'content-type': 'text/markdown' };
  const told = ask(`${server}/file`, noteSchema, { body: new Blob([bytes]), headers });
  expect(await told).toMatchObject({ tags: ['text/markdown'] });
});

test('an answer without content fits a schema that expects none', async () => {
  const nothing = ask(`${server}/note`, z.undefined(), { method: 'DELETE' });
  expect(await nothing).toBeUndefined();
});

test('a refusal has the status and the text of the server', async () => {
  const missing = await ask(`${server}/missing`, noteSchema).catch((error) => error);
  expect(missing).toBeInstanceOf(Refused);
  expect(missing).toMatchObject({
    name: 'Refused',
    status: 404,
    message: 'There is no such note.',
    issues: [],
  });

  const tooLarge = await ask(`${server}/too-large`, noteSchema).catch((error) => error);
  expect(tooLarge).toBeInstanceOf(Refused);
  expect(tooLarge).toMatchObject({ status: 413, message: 'The server answered with 413.' });
  await expect(ask(`${server}/odd`, noteSchema)).rejects.toThrow('The server answered with 400.');
});

test('a refusal has the list of the server, for a form', async () => {
  const taken: Refused = await ask(`${server}/taken`, noteSchema).catch((error) => error);
  // Both sides have a type of their own for it.
  const issues: readonly Issue[] = taken.issues;
  expect(issues).toEqual(TAKEN);
});

test('a fault of the server, and no answer at all, are the same for the page', async () => {
  await expect(ask(`${server}/broken`, noteSchema)).rejects.toThrow(Unreachable);
  await expect(ask('http://127.0.0.1:1/note', noteSchema)).rejects.toThrow(Unreachable);
  await expect(ask(`${server}/half`, noteSchema)).rejects.toThrow(Unreachable);
});

test('an answer that breaks its contract says where, also in the console', async () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => {});
  const wrong = await ask(`${server}/wrong?search=typed`, noteSchema).catch((error) => error);

  expect(wrong).toBeInstanceOf(UnexpectedAnswer);
  expect(wrong.message).toMatch(
    /\/wrong does not answer as its contract says: title: .*; tags\.1: /,
  );
  expect(said).toHaveBeenCalledWith(wrong.message);
  expect(wrong.message).not.toContain('typed');
  await expect(ask(`${server}/text`, noteSchema)).rejects.toThrow(UnexpectedAnswer);
  said.mockRestore();
});

test('what was cancelled is no error of the server', async () => {
  const cancel = new AbortController();
  const asked = ask(`${server}/never`, noteSchema, { signal: cancel.signal });
  cancel.abort();
  await expect(asked).rejects.toMatchObject({ name: 'AbortError' });
});

test.each(['never', 'stuck'])('%s: what takes too long is no answer', async (path) => {
  const late = await ask(`${server}/${path}?search=typed`, noteSchema, { timeout: 100 }).catch(
    (error) => error,
  );
  expect(late).toBeInstanceOf(Unreachable);
  expect(late.message).toBe(`${server}/${path} did not answer within 0.1 s.`);
});

test('what was cancelled stays that, also with a limit', async () => {
  const cancel = new AbortController();
  const options = { signal: cancel.signal, timeout: 10_000 };
  const asked = ask(`${server}/stuck`, noteSchema, options);
  setTimeout(() => cancel.abort(), 100);
  await expect(asked).rejects.toMatchObject({ name: 'AbortError' });
  // The limit counts beside a signal that nobody uses.
  const unused = { signal: new AbortController().signal, timeout: 100 };
  await expect(ask(`${server}/never`, noteSchema, unused)).rejects.toThrow(Unreachable);
});

test('what is larger gets more time, unless the app says how much', async () => {
  const limits = vi.spyOn(AbortSignal, 'timeout');
  const send = async (options: { body?: unknown; timeout?: number }) => {
    limits.mockClear();
    // Too large for the server, which says so. Only the limit counts here.
    await ask(`${server}/file`, z.any(), options).catch(() => {});
    return limits.mock.lastCall?.[0];
  };
  const file = new Blob([new Uint8Array(5_000_000)]);
  expect(await send({ body: file })).toBe(115_000);
  expect(await send({ body: file, timeout: 60_000 })).toBe(60_000);
  expect(await send({ body: 'x'.repeat(500_000) })).toBe(25_000);
  expect(await send({ body: NOTE })).toBe(15_000);
  expect(await send({})).toBe(15_000);
  limits.mockRestore();
});

test('only what did not answer is asked again, and once', () => {
  expect(retry(0, new Unreachable())).toBe(true);
  expect(retry(1, new Unreachable())).toBe(false);
  expect(retry(0, new UnexpectedAnswer())).toBe(false);
  expect(retry(0, new Refused(404, ''))).toBe(false);
});
