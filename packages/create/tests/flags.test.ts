import { expect, test } from 'vitest';
import { parseProjectFile } from '../../platform/src/lib/project-file.ts';
import { isEnough, readFlags, withoutAsking } from '../src/flags.ts';
import { answers } from './answers.ts';

const flags = (given: Record<string, string>) =>
  Object.entries(given).flatMap(([name, value]) => [`--${name}`, value]);

test('every answer can be a flag, and then nothing is asked', () => {
  const { given, packages } = readFlags(flags({ ...answers, packages: '../platform' }));
  expect(isEnough(given)).toBe(true);
  expect(withoutAsking(given)).toEqual(answers);
  expect(packages).toBe('../platform');
});

test('an address that is left out follows from the name', () => {
  const { address: _, ...rest } = answers;
  const { given } = readFlags(flags(rest));
  expect(isEnough(given)).toBe(true);
  expect(withoutAsking(given).address).toBe('reading-list.vyoh.gg');
});

test('a wrong answer is refused in the words of `platform verify`', () => {
  const wrong = { name: 'My list', address: 'https://books.example.org', audience: 'everyone' };
  const said = failureOf(() => parseProjectFile(JSON.stringify(wrong)));
  const mistakes = said.split('\n  ').slice(1);
  expect(mistakes).toHaveLength(3);

  const refused = failureOf(() => readFlags(flags({ ...wrong, description: 'Two\nlines.' })));
  expect(refused.split('\n')).toEqual([
    ...mistakes,
    '"description" is "Two\\nlines.". It has to be one sentence, on one line.',
  ]);
});

test('what is missing is asked, or named when nobody can be asked', () => {
  const { given } = readFlags(['--audience', 'me']);
  expect(isEnough(given)).toBe(false);
  const refused = failureOf(() => withoutAsking(given));
  expect(refused).toContain('"name" is missing.');
  expect(refused).toContain('"description" is missing.');
  expect(refused).not.toMatch(/audience|address/);
});

test('space around an answer does not count', () => {
  expect(readFlags(['--description', ' Says hello. ']).given.description).toBe('Says hello.');
});

test('a flag that does not exist is named', () => {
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
