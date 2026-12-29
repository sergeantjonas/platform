import { expect, test } from 'vitest';

test('is red in one part', () => {
  expect(process.env.RED).not.toBe(process.env.PART);
});
