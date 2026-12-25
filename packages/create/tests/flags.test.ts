import { expect, test } from 'vitest';
import { parseProjectFile } from '../../platform/src/lib/project-file.ts';
import { readFlags } from '../src/flags.ts';
import { answers } from './answers.ts';

const flags = (given: Record<string, string>) =>
  Object.entries(given).flatMap(([name, value]) => [`--${name}`, value]);

test('every answer can be a flag', () => {
  expect(readFlags(flags({ ...answers, packages: '../platform' }))).toEqual({
    answers,
    packages: '../platform',
  });
});

test('the address follows from the name when it is left out', () => {
  const { address: _, ...rest } = answers;
  expect(readFlags(flags(rest)).answers.address).toBe('reading-list.vyoh.gg');
});

test('a wrong answer is refused in the words of `platform verify`', () => {
  const wrong = { name: 'My list', address: 'https://books.example.org', audience: 'everyone' };
  const said = failureOf(() => parseProjectFile(JSON.stringify(wrong)));
  const mistakes = said.split('\n  ').slice(1);
  expect(mistakes).toHaveLength(3);

  const refused = failureOf(() => readFlags(flags({ ...wrong, description: 'Two\nlines.' })));
  for (const mistake of mistakes) expect(refused).toContain(mistake);
  expect(refused).toContain('"description" is "Two\\nlines.". It has to be one sentence');
});

test('what is missing is named, and so is a flag that does not exist', () => {
  const nothing = failureOf(() => readFlags([]));
  for (const flag of ['name', 'description', 'audience']) {
    expect(nothing).toContain(`"${flag}" is missing.`);
  }
  expect(nothing).not.toContain('"address"');
  expect(failureOf(() => readFlags(['--adress', 'x']))).toContain('--adress');
});

function failureOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('It did not fail.');
}
