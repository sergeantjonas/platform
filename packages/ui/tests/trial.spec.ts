import { expect, test } from '@playwright/test';

test('is red in one part', ({}, { project }) => {
  expect(process.env.RED).not.toBe(project.name);
});
