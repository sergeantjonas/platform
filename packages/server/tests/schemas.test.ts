import type { StandardSchemaV1 } from '@standard-schema/spec';
import { toJsonSchema as valibotToJsonSchema } from '@valibot/to-json-schema';
import { createServer, type Server, type ToJsonSchema } from '@vyoh/server';
import * as v from 'valibot';
import { describe, expect, test } from 'vitest';
import * as z from 'zod/mini';

type Library = {
  name: string;
  toJsonSchema: ToJsonSchema;
  note: StandardSchemaV1<{ title: string; tags: string[] }>;
  search: StandardSchemaV1<unknown, { limit: number; text?: string | undefined }>;
  address: StandardSchemaV1<unknown, { id: number }>;
  person: StandardSchemaV1<{ name: string; team: { name: string } }>;
};

// The same contract, written twice. A value in an address arrives as text, so
// the schema says that it becomes a number.
const libraries: Library[] = [
  {
    name: 'zod/mini',
    toJsonSchema: (schema) => z.toJSONSchema(schema, { io: 'input' }),
    note: z.object({ title: z.string().check(z.maxLength(5)), tags: z.array(z.string()) }),
    search: z.object({
      limit: z.coerce.number().check(z.int(), z.lte(100)),
      text: z.optional(z.string()),
    }),
    address: z.object({ id: z.coerce.number().check(z.int()) }),
    person: z.object({ name: z.string(), team: z.object({ name: z.string() }) }),
  },
  {
    name: 'valibot',
    toJsonSchema: (schema) => valibotToJsonSchema(schema, { typeMode: 'input' }),
    note: v.object({ title: v.pipe(v.string(), v.maxLength(5)), tags: v.array(v.string()) }),
    search: v.object({
      limit: v.pipe(v.string(), v.toNumber(), v.integer(), v.maxValue(100)),
      text: v.optional(v.string()),
    }),
    address: v.object({ id: v.pipe(v.string(), v.toNumber(), v.integer()) }),
    person: v.object({ name: v.string(), team: v.object({ name: v.string() }) }),
  },
];

describe.each(libraries)('with schemas from $name', (library) => {
  const { toJsonSchema, note, search, address, person } = library;
  const app = createServer({ name: 'test', logger: false, toJsonSchema });
  let said = '';
  app.addHook('onError', async (_request, _reply, error) => {
    said = error.message;
  });
  app.register(async (api: Server) => {
    api.post('/notes', { schema: { body: note } }, async ({ body }) => ({ got: body.title }));
    api.get('/search', { schema: { querystring: search } }, async ({ query }) => query);
    api.get('/notes/:id', { schema: { params: address } }, async ({ params }) => params);

    const sent = { name: 'Ada', password: 'secret', team: { name: 'one', budget: 3 } };
    api.get('/person', { schema: { response: { 200: person } } }, async () => sent);
    api.get(
      '/person-per-type',
      { schema: { response: { '2xx': { content: { 'application/json': { schema: person } } } } } },
      async () => sent,
    );
    // @ts-expect-error The team is missing, and the types say so.
    api.get('/half', { schema: { response: { 200: person } } }, async () => ({ name: 'Ada' }));
  });

  const post = (payload: object) => app.inject({ method: 'POST', url: '/notes', payload });

  test('a request that fits reaches the handler', async () => {
    const response = await post({ title: 'short', tags: [] });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ got: 'short' });
  });

  test('one that does not fit is refused with the name of the field', async () => {
    const response = await post({ title: 'too long', tags: ['a', 1] });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: 'Bad Request', code: 'FST_ERR_VALIDATION' });
    expect(response.json().message).toMatch(/^body\.title: .+; body\.tags\.1: .+/);
  });

  test('a request without a body is refused as well', async () => {
    const response = await app.inject({ method: 'POST', url: '/notes' });

    expect(response.statusCode).toBe(400);
    expect(response.json().message).toMatch(/^body: /);
  });

  test('a refusal names ten fields at most', async () => {
    const response = await post({ title: 'short', tags: Array(1_000).fill(1) });

    expect(response.json().message.match(/body\.tags\.\d+: /g)).toHaveLength(10);
  });

  test('text in a query becomes the type its schema gives it', async () => {
    const response = await app.inject('/search?limit=20&text=hello&other=1');
    expect(response.json()).toEqual({ limit: 20, text: 'hello' });

    const wrong = await app.inject('/search?limit=many');
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().message).toMatch(/^querystring\.limit: /);

    const missing = await app.inject('/search');
    expect(missing.statusCode).toBe(400);
    expect(missing.json().message).toMatch(/^querystring\.limit: /);
  });

  test('a refused request has a list with the way to each fault', async () => {
    const sent = { title: 'too long', tags: ['one', 2] };
    const response = await post(sent);
    const { message, issues, ...rest } = response.json();

    expect(rest).toEqual({ statusCode: 400, code: 'FST_ERR_VALIDATION', error: 'Bad Request' });
    // What the page finds with the same schema.
    const found = await note['~standard'].validate(sent);
    const paths = found.issues?.map(({ path = [] }) =>
      path.map((part) => (typeof part === 'object' ? part.key : part)),
    );
    expect(paths).toEqual([['title'], ['tags', 1]]);
    expect(issues).toEqual(
      found.issues?.map((issue, at) => ({
        in: 'body',
        path: paths?.[at],
        message: issue.message,
      })),
    );
    expect(message).toBe(`body.title: ${issues[0].message}; body.tags.1: ${issues[1].message}`);

    const parts = ['/search?limit=many', '/notes/seven'].map((url) => app.inject(url));
    expect((await Promise.all(parts)).map((part) => part.json().issues)).toMatchObject([
      [{ in: 'query', path: ['limit'] }],
      [{ in: 'path', path: ['id'] }],
    ]);
  });

  test('and so does a parameter in an address', async () => {
    expect((await app.inject('/notes/7')).json()).toEqual({ id: 7 });

    const wrong = await app.inject('/notes/seven');
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().message).toMatch(/^params\.id: /);
  });

  test.each(['/person', '/person-per-type'])(
    '%s loses the fields its contract does not have',
    async (url) => {
      const response = await app.inject(url);

      expect(response.headers['content-type']).toContain('application/json');
      expect(response.body).toBe('{"name":"Ada","team":{"name":"one"}}');
    },
  );

  test('an answer that misses a field is a 500', async () => {
    const response = await app.inject('/half');

    expect(response.statusCode).toBe(500);
    expect(said).toBe('"team" is required!');
  });
});

describe('other schemas', () => {
  const build = (routes: (api: Server) => Promise<void>) => {
    const app = createServer({
      name: 'test',
      logger: false,
      toJsonSchema: (schema) => z.toJSONSchema(schema, { io: 'input' }),
    });
    app.register(routes);
    return app;
  };
  const plain = { type: 'object', properties: { limit: { type: 'integer' } } };

  test('an asynchronous one never lets a request through', async () => {
    const body = z.object({ name: z.string().check(z.refine(async () => false)) });
    const app = build(async (api) => {
      api.post('/', { schema: { body } }, async () => 'let through');
    });

    let said = '';
    app.addHook('onError', async (_request, _reply, error) => {
      said = error.message;
    });

    const response = await app.inject({ method: 'POST', url: '/', payload: { name: 'a' } });
    expect(response.statusCode).toBe(500);
    expect(said).toBe('The schema for the body of POST / may not be asynchronous.');
  });

  test('nor does one with a promise of its own making', async () => {
    // biome-ignore lint/suspicious/noThenProperty: it stands in for the promise of another library.
    const promise = { then: (done: (result: object) => void) => done({ issues: [] }) };
    const body = { '~standard': { version: 1, vendor: 'test', validate: () => promise } };
    const app = build(async (api) => {
      api.post('/', { schema: { body } }, async () => 'let through');
    });

    const response = await app.inject({ method: 'POST', url: '/', payload: {} });
    expect(response.statusCode).toBe(500);
  });

  test('a route that describes its own refusal keeps the list', async () => {
    const said = z.object({ statusCode: z.number(), message: z.string() });
    const querystring = z.object({ limit: z.coerce.number().check(z.lte(50)) });
    const app = build(async (api) => {
      const byDefault = { 200: z.string(), default: said };
      api.get('/default', { schema: { querystring, response: byDefault } }, async () => '');
      api.get(
        '/one',
        { schema: { querystring, response: { 200: z.string(), 400: said } } },
        async () => '',
      );
      const content = { 'application/json': { schema: said } };
      api.get(
        '/per-type',
        { schema: { querystring, response: { 200: z.string(), '4xx': { content } } } },
        async () => '',
      );
    });

    for (const url of ['/one', '/per-type', '/default']) {
      const answer = (await app.inject(`${url}?limit=90`)).json();
      expect(answer).toEqual({
        statusCode: 400,
        message: expect.any(String),
        issues: [{ in: 'query', path: ['limit'], message: expect.any(String) }],
      });
    }
  });

  test('a body with a schema per content type stops the start', async () => {
    const body = { content: { 'application/json': { schema: z.object({}) } } };
    const app = build(async (api) => {
      api.post('/', { schema: { body } }, async () => '');
    });

    await expect(app.ready()).rejects.toThrow('Give the body of POST / one schema');
  });

  test('two kinds in one request stop the start', async () => {
    const app = build(async (api) => {
      api.post('/', { schema: { querystring: plain, body: z.object({}) } }, async () => '');
    });

    await expect(app.ready()).rejects.toThrow('POST / has a plain JSON Schema for its querystring');
  });

  test('a route with only plain JSON Schema works as in Fastify', async () => {
    const app = build(async (api) => {
      api.get('/', { schema: { querystring: plain } }, async ({ query }) => query);
    });

    expect((await app.inject('/?limit=3')).json()).toEqual({ limit: 3 });
    expect((await app.inject('/?limit=x')).statusCode).toBe(400);
  });

  test('a schema may be a function, as in arktype', async () => {
    const issues = [{ message: 'is not right', path: ['name'] }];
    const standard = { version: 1, vendor: 'test', validate: () => ({ issues }) };
    const body = Object.assign(() => {}, { '~standard': standard });
    const app = build(async (api) => {
      api.post('/', { schema: { body } }, async () => 'let through');
    });

    const response = await app.inject({ method: 'POST', url: '/', payload: {} });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toBe('body.name: is not right');
  });
});
