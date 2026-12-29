import { expect, test } from 'vitest';
import { earlierIn } from '../scripts/earlier.ts';

const runs = [
  { run_number: 9, status: 'in_progress' },
  { run_number: 8, status: 'in_progress' },
  { run_number: 7, status: 'queued' },
  { run_number: 6, status: 'completed' },
];

test('a version waits for each earlier merge that is still in the pipeline, and for no later one', () => {
  expect(earlierIn(runs, 8)).toEqual([7]);
  expect(earlierIn(runs, 7)).toEqual([]);
});

test('a list without the run itself says nothing yet', () => {
  expect(earlierIn(runs, 10)).toBeUndefined();
});
