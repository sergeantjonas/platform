import { createServer, type Issue, Refusal, type Server } from '@vyoh/server';
import { afterAll, expect, test } from 'vitest';
import { startApp } from './start-app.ts';

const SECRET = 'no answer from 10.0.0.4:5432';
const secret = (more: object = {}) => Object.assign(new Error(SECRET), more);
const TAKEN: Issue[] = [{ in: 'body', path: ['title'], message: 'Choose another one.' }];

/** A hook that fails the first time, so not again on the answer about that. */
function failsOnce() {
  let failed = false;
  return async () => {
    if (failed) return;
    failed = true;
    throw secret();
  };
}

const app = createServer({
  name: 'test',
  logger: false,
  toJsonSchema: (schema) => schema,
  beforeRoutes: (early) => {
    early.register(async (tool) => {
      tool.get('/of-a-tool', async () => {
        throw secret();
      });
    });
  },
});
app.register(async (api: Server) => {
  api.get('/thrown', async () => {
    throw secret({ code: 'ECONNREFUSED' });
  });
  api.get('/thrown-as-text', async () => {
    throw SECRET;
  });
  api.get('/sent', (_request, reply) => {
    reply.send(secret());
  });
  api.get('/after-a-201', async (_request, reply) => {
    reply.code(201);
    throw secret();
  });
  api.get('/after-a-404', async (_request, reply) => {
    reply.code(404);
    throw secret();
  });
  api.get('/in-a-hook', { preHandler: failsOnce() }, async () => '');
  api.get('/in-a-hook-after-a-404', { onSend: failsOnce() }, async (_request, reply) =>
    reply.code(404).send({}),
  );
  api.get('/busy', async () => {
    throw secret({ statusCode: 503 });
  });
  api.get('/no-such-note', async () => {
    throw Object.assign(new Error('There is no such note.'), { statusCode: 404 });
  });
  api.get('/taken', async () => {
    throw new Refusal(409, 'The title is taken.', TAKEN);
  });
  api.get('/refused', async () => {
    throw new Refusal(403, 'This is not yours.');
  });
  // As zod does, whose issues can hold what was sent.
  api.get('/issues-of-a-library', async () => {
    throw secret({ issues: [{ path: ['title'], message: SECRET }] });
  });
  api.get('/wrong', async () => {
    throw Object.assign(new Error('The title is taken.'), { status: 400 });
  });
});
afterAll(() => app.close());

test.each([
  '/thrown',
  '/thrown-as-text',
  '/sent',
  '/after-a-201',
  '/after-a-404',
  '/in-a-hook',
  '/in-a-hook-after-a-404',
  '/of-a-tool',
  '/issues-of-a-library',
])('an unexpected error keeps its text to itself: %s', async (url) => {
  const response = await app.inject(url);

  expect(response.statusCode).toBe(500);
  expect(response.json()).toEqual({
    statusCode: 500,
    error: 'Internal Server Error',
    message: 'The server could not answer this request.',
  });
});

test('an error above 500 keeps its status', async () => {
  const response = await app.inject('/busy');

  expect(response.statusCode).toBe(503);
  expect(response.body).not.toContain(SECRET);
});

test('an error about the request still says what is wrong', async () => {
  const missing = await app.inject('/no-such-note');
  expect(missing.statusCode).toBe(404);
  expect(missing.json()).toMatchObject({ error: 'Not Found', message: 'There is no such note.' });

  const wrong = await app.inject('/wrong');
  expect(wrong.statusCode).toBe(400);
  expect(wrong.json()).toMatchObject({ error: 'Bad Request', message: 'The title is taken.' });
});

test('a refusal says which field is wrong', async () => {
  const taken = await app.inject('/taken');
  expect(taken.statusCode).toBe(409);
  expect(taken.json()).toEqual({
    statusCode: 409,
    error: 'Conflict',
    message: 'The title is taken.',
    issues: TAKEN,
  });

  const refused = await app.inject('/refused');
  expect(refused.statusCode).toBe(403);
  expect(refused.json()).toMatchObject({ error: 'Forbidden', message: 'This is not yours.' });
});

test('a refusal has a status that the visitor gets to see', () => {
  for (const status of [200, 500, Number.NaN]) {
    expect(() => new Refusal(status, 'No.')).toThrow(RangeError);
  }
});

test('the log has the whole error', async () => {
  const { address, log, stop } = await startApp();
  const response = await fetch(`${address}/broken`);
  expect(await response.text()).not.toContain(SECRET);
  await stop();

  const entry = log.find(({ msg }) => msg === SECRET);
  expect(entry).toMatchObject({
    level: 50,
    req: { method: 'GET', url: '/broken' },
    res: { statusCode: 500 },
    err: { stack: expect.stringContaining('app.ts') },
  });
});
