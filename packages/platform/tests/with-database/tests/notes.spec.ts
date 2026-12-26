import { expect, test } from '@playwright/test';

test('a note is kept', async ({ request }, { project }) => {
  const body = `from ${project.name}`;
  expect((await request.post('/api/notes', { data: { body } })).status()).toBe(204);

  const { notes } = await (await request.get('/api/notes')).json();
  expect(notes).toContain(body);
});
