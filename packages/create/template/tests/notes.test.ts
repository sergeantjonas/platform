import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, expect, test } from 'vitest';
import { notesSchema } from '../src/contract/notes.ts';
import { buildApp } from '../src/server/app.ts';
import { notes } from '../src/server/db/schema.ts';

// Every test file has a database of its own, with all migrations and no data.
const db = drizzle(process.env.DATABASE_URL ?? '');
const app = buildApp({ logger: false });
afterAll(() => Promise.all([app.close(), db.$client.end()]));

test('GET /api/notes answers with the newest note first', async () => {
  await db.insert(notes).values([
    { body: 'Older', createdAt: new Date('2026-01-01') },
    { body: 'Newer', createdAt: new Date('2026-01-02') },
  ]);

  const response = await app.inject({ method: 'GET', url: '/api/notes' });

  expect(response.statusCode).toBe(200);
  const answer = notesSchema.parse(response.json());
  expect(answer.notes.map(({ body }) => body)).toEqual(['Newer', 'Older']);
});
