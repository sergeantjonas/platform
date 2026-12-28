import { expect, test } from '@playwright/test';

// The database starts empty here, so this only works when the migrations in the
// image have made the table.
test('/api/notes answers from the database', async ({ request }) => {
  const response = await request.get('/api/notes');

  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ items: [], next: null });
});
