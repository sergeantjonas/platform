import { expect, test } from 'vitest';
import { parseProjectFile } from '../../platform/src/lib/project-file.ts';
import { isEnough, neededAnswers, readFlags, withoutAsking } from '../src/flags.ts';
import { answers } from './answers.ts';

const flags = (given: Record<string, string | boolean>) =>
  Object.entries(given).flatMap(([name, value]) => {
    if (typeof value === 'string') return [`--${name}`, value];
    return value ? [`--${name}`] : [];
  });

test('every answer can be a flag, and then nothing is asked', () => {
  const { given, packages } = readFlags(flags({ ...answers, packages: '../platform' }));
  expect(isEnough(given, neededAnswers(true))).toBe(true);
  expect(withoutAsking(given, neededAnswers(true))).toEqual(answers);
  expect(packages).toBe('../platform');
});

test('an address that is left out follows from the name', () => {
  const { address: _, ...rest } = answers;
  const { given } = readFlags(flags(rest));
  expect(isEnough(given, neededAnswers(true))).toBe(true);
  expect(withoutAsking(given, neededAnswers(true)).address).toBe('reading-list.vyoh.gg');
});

test('a project gets a database only when that is asked', () => {
  const { given } = readFlags(flags({ ...answers, database: true }));
  expect(withoutAsking(given, neededAnswers(true))).toEqual({ ...answers, database: true });
});

test('a project starts with the look that is asked, and with the neutral one otherwise', () => {
  const { look: _, ...rest } = answers;
  const lookOf = (given: Record<string, string | boolean>) =>
    withoutAsking(readFlags(flags(given)).given, neededAnswers(true)).look;
  expect(lookOf(rest)).toBe('neutral');
  expect(lookOf({ ...rest, look: 'lantern' })).toBe('lantern');
  expect(failureOf(() => readFlags(['--look', 'platform']))).toBe(
    '"look" is "platform". It has to be one of "neutral", "ebb", "nightjar", "lantern", "polder", "verso", "kitchen", "sounding", "slate".',
  );
});

test('a wrong answer is refused in the words of `platform verify`', () => {
  const wrong = { name: 'My list', address: 'https://books.vyoh.gg', audience: 'everyone' };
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
  expect(isEnough(given, neededAnswers(true))).toBe(false);
  const refused = failureOf(() => withoutAsking(given, neededAnswers(true)));
  expect(refused).toContain('"name" is missing.');
  expect(refused).toContain('"description" is missing.');
  expect(refused).not.toMatch(/audience|address/);
});

test('a mail address is only needed when git has none', () => {
  const needed = neededAnswers(false);
  expect(isEnough(answers, needed)).toBe(false);
  expect(failureOf(() => withoutAsking(answers, needed))).toContain('"email" is missing.');
  const { given } = readFlags(flags({ ...answers, email: 'me@example.com' }));
  expect(isEnough(given, needed)).toBe(true);
  expect(withoutAsking(given, needed)).toEqual({ ...answers, email: 'me@example.com' });
  expect(failureOf(() => readFlags(['--email', 'me']))).toContain('"email" is "me".');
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
