import { afterAll, expect, test } from 'vitest';
import { helloSchema } from '../src/contract/hello.ts';
import { buildApp } from '../src/server/app.ts';

const app = buildApp({ logger: false });
afterAll(() => app.close());

test('GET /api/hello answers as its contract says', async () => {
  const response = await app.inject({ method: 'GET', url: '/api/hello' });

  expect(response.statusCode).toBe(200);
  expect(helloSchema.safeParse(response.json()).error).toBeUndefined();
});

test('an unknown path under /api gives a 404 as JSON', async () => {
  const response = await app.inject({ method: 'GET', url: '/api/nothing-here' });

  expect(response.statusCode).toBe(404);
  expect(response.headers['content-type']).toContain('application/json');
  expect(response.json()).toMatchObject({ statusCode: 404, error: 'Not Found' });
});
