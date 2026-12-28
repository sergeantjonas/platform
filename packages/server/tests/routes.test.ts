import swagger from '@fastify/swagger';
import { type AppOptions, createServer, type Server } from '@vyoh/server';
import { expect, test } from 'vitest';
import * as z from 'zod/mini';

const note = z.object({ title: z.string() });

function build(options: AppOptions = {}) {
  const app = createServer({
    name: 'test',
    logger: false,
    toJsonSchema: (schema) => z.toJSONSchema(schema, { io: 'input' }),
    ...options,
  });
  app.register(
    async (api: Server) => {
      api.post(
        '/notes',
        {
          config: {
            contract: { users: ['console'], expect: 'on demand', whenDown: 'tries again later' },
          },
          schema: { body: note, response: { 200: note } },
        },
        async ({ body }) => body,
      );
      api.get(
        '/half',
        // @ts-expect-error A route that names its users has to say the other two as well.
        { config: { contract: { users: ['console'], expect: 'on demand' } } },
        async () => '',
      );
    },
    { prefix: '/api' },
  );
  return app;
}

// This is how `platform contract` will read the routes.
test('what is added before the routes sees all of them, and can convert their schemas', async () => {
  const app = build({
    beforeRoutes: (early, toJsonSchema) => {
      early.register(swagger, {
        openapi: { openapi: '3.1.0', info: { title: 'test', version: '1' } },
        transform: ({ schema, url, route }) => {
          const { contract } = route.config ?? {};
          return {
            url,
            schema: {
              ...schema,
              // A route without any schema has none here either, whatever the types say.
              ...(schema?.body !== undefined && { body: toJsonSchema(schema.body) }),
              // Already converted, and it may be asked again.
              response: Object.fromEntries(
                Object.entries(schema?.response ?? {}).map(([status, answer]) => [
                  status,
                  toJsonSchema(answer),
                ]),
              ),
              'x-users': contract?.users,
            },
          };
        },
      });
    },
  });
  await app.ready();

  const { paths = {} } = app.swagger() as { paths?: Record<string, object> };
  expect(Object.keys(paths).sort()).toEqual(['/api/half', '/api/notes', '/health']);
  const shape = { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] };
  expect(paths['/api/notes']).toMatchObject({
    post: {
      'x-users': ['console'],
      requestBody: { content: { 'application/json': { schema: shape } } },
      responses: { 200: { content: { 'application/json': { schema: shape } } } },
    },
  });
  expect(paths['/health']).toMatchObject({
    get: {
      'x-users': expect.arrayContaining(['platform deploy']),
      responses: {
        200: {
          content: {
            'application/json': { schema: { required: ['status', 'commit', 'deployNumber'] } },
          },
        },
      },
    },
  });
});

test('a route outside a plugin is refused, because it would be missed', () => {
  const app = build();

  expect(() => app.get('/api/direct', async () => '')).toThrow('Add GET /api/direct in a plugin');
});
