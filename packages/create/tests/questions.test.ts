import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, expect, test } from 'vitest';
import type { Answers } from '../src/answers.ts';
import { neededAnswers } from '../src/flags.ts';
import { ask, Stopped } from '../src/questions.ts';
import { answers } from './answers.ts';

const start = process.cwd();
afterEach(() => process.chdir(start));

/** Types one line at each question, and ends the input when there are none left. */
function talk(given: Partial<Answers>, ...lines: string[]) {
  return talkWith(true, given, ...lines);
}

async function talkWith(gitHasEmail: boolean, given: Partial<Answers>, ...lines: string[]) {
  const input = new PassThrough();
  const output = new PassThrough().setEncoding('utf8');
  let said = '';
  output.on('data', (text: string) => {
    said += text;
    if (!/[?)] $/.test(text)) return;
    const line = lines.shift();
    if (line === undefined) input.end();
    else input.write(`${line}\n`);
  });
  const result = await ask(given, neededAnswers(gitHasEmail), input, output).catch(
    (error: unknown) => error,
  );
  return { result, said };
}

test('it asks for everything, and proposes the usual address', async () => {
  const { result, said } = await talk({}, answers.name, '', answers.description, 'me', '', '');
  expect(result).toEqual({ ...answers, address: 'reading-list.vyoh.gg' });
  expect(said).toContain('online? (reading-list.vyoh.gg)');
  expect(said).toContain('Does it need a database? (no)');
  expect(said).toContain('Which look does it start with? (neutral)');
});

test('it lists the looks, and takes no other', async () => {
  const { look: _, ...rest } = answers;
  const { result, said } = await talk(rest, 'platform', 'lantern');
  expect(result).toEqual({ ...answers, look: 'lantern' });
  expect(said).toContain('  lantern   one lamp in a dark room, and dark only\n');
  expect(said).toContain('"look" is "platform". It has to be one of "neutral", "ebb",');
});

test('it takes a yes for a database, and nothing that is neither yes nor no', async () => {
  const { database: _, ...rest } = answers;
  const { result, said } = await talk(rest, 'postgres', 'Yes');
  expect(result).toEqual({ ...answers, database: true });
  expect(said).toContain('"postgres" is no answer to that. It has to be "yes" or "no".');
});

test('it does not ask for what is given', async () => {
  const { address, description, ...given } = answers;
  const { result, said } = await talk(given, address, description);
  expect(result).toEqual(answers);
  expect(said).not.toMatch(/called|for,|database|look/);
});

test('it asks for a mail address when git has none, unless it is given', async () => {
  const asked = await talkWith(false, answers, 'me', 'me@example.com');
  expect(asked.result).toEqual({ ...answers, email: 'me@example.com' });
  expect(asked.said).toContain('"email" is "me". It has to be a mail address');
  const given = { ...answers, email: 'me@example.com' };
  expect(await talkWith(false, given)).toEqual({ result: given, said: '' });
  expect((await talk(answers)).said).toBe('');
});

test('it says what is wrong with an answer, and asks again', async () => {
  const lines = [
    'My list',
    answers.name,
    'http://x',
    '',
    '',
    answers.description,
    'all',
    'users',
    'n',
    '',
  ];
  const { result, said } = await talk({}, ...lines);
  expect(result).toMatchObject({ address: 'reading-list.vyoh.gg', audience: 'users' });
  expect(said).toContain('"name" is "My list". It has to be made of a-z');
  expect(said).toContain('"address" is "http://x". It has to be one name directly under vyoh.gg');
  expect(said).toContain('"description" is "". It has to be one sentence');
  expect(said).toContain('"audience" is "all". It has to be "users", or "me"');
});

test('a name whose folder is there already is refused before the other questions', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'taken-'));
  mkdirSync(join(folder, 'taken'));
  process.chdir(folder);
  const { said } = await talk({}, 'taken');
  process.chdir(start);
  rmSync(folder, { recursive: true });
  expect(said).toContain('taken is already there.');
  expect(said).not.toContain('online?');
});

test('a text that is pasted in one go loses no line', async () => {
  const pasted = `${answers.name}\n${answers.address}\nTwo\nlines.`;
  const { result, said } = await talk({}, pasted, 'me', 'no', '');
  expect(result).toEqual({ ...answers, description: 'Two' });
  expect(said).toContain('"audience" is "lines."');
});

test('ending the input stops it', async () => {
  expect((await talk({}, answers.name)).result).toBeInstanceOf(Stopped);
});
