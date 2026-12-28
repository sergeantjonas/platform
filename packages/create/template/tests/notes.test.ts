import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, expect, test } from 'vitest';
import { notesSchema } from '../src/contract/notes.ts';
import { buildApp } from '../src/server/app.ts';
import { notes } from '../src/server/db/schema.ts';

// Every test file has a database of its own, with all migrations and no data.
const db = drizzle(process.env.DATABASE_URL ?? '');
const app = buildApp({ logger: false });
afterAll(() => Promise.all([app.close(), db.$client.end()]));

test('GET /api/notes answers page by page, with the newest note first', async () => {
  const count = 51;
  const all = Array.from({ length: count }, (_, i) => ({
    body: `Note ${i}`,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
  }));
  await db.insert(notes).values(all);
  const ask = async (query = {}) => {
    const response = await app.inject({ method: 'GET', url: '/api/notes', query });
    expect(response.statusCode).toBe(200);
    return notesSchema.parse(response.json());
  };

  const first = await ask();
  const second = await ask({ after: first.next ?? '' });

  const bodies = [...first.items, ...second.items].map(({ body }) => body);
  expect(bodies).toEqual(all.map(({ body }) => body).reverse());
  expect(first.items).toHaveLength(50);
  expect(second.next).toBeNull();
});

test('GET /api/notes refuses a place in the list that it did not give', async () => {
  const query = { after: 'nonsense' };
  const response = await app.inject({ method: 'GET', url: '/api/notes', query });

  expect(response.statusCode).toBe(400);
  expect(response.json()).toMatchObject({ issues: [{ in: 'query', path: ['after'] }] });
});
