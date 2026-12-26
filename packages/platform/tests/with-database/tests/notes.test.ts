import { afterAll, expect, test } from 'vitest';
import { buildApp } from '../src/server/app.ts';

const app = buildApp({ logger: false });
afterAll(() => app.close());

test('a note is kept, and no other test file sees it', async () => {
  const payload = { body: import.meta.filename };
  const added = await app.inject({ method: 'POST', url: '/api/notes', payload });
  expect(added.statusCode).toBe(204);

  const answer = await app.inject({ method: 'GET', url: '/api/notes' });
  expect(answer.json()).toEqual({ notes: [import.meta.filename] });
});
