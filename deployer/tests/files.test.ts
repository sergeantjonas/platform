import { appendFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeEach, expect, inject, test } from 'vitest';
import type { Version } from '../src/deploy.ts';
import { keepCopy } from '../src/files.ts';
import { fileIn } from '../src/git.ts';
import { addToHistory, type Line, linesOf, readHistory } from '../src/history.ts';
import { commitFile } from './repos.ts';

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(inject('stateDirectory'), 'files-'));
});

test('a file in a repo is read again after every change', async () => {
  const repo = join(directory, 'repo.git');
  const read = fileIn(join(directory, 'copy.git'), 'deploy', 'deploy.json');
  await expect(read(`file://${repo}`)).rejects.toThrow('does not appear to be a git repository');
  commitFile(repo, 'main', 'deploy.json', 'not this one');
  await expect(read(`file://${repo}`)).rejects.toThrow("couldn't find remote ref");
  commitFile(repo, 'deploy', 'deploy.json', 'first');
  expect(await read(`file://${repo}`)).toBe('first');
  // Without a common ancestor, as after a forced push.
  commitFile(repo, 'deploy', 'deploy.json', 'second');
  expect(await read(`file://${repo}`)).toBe('second');
});

test('a copy is written only when that changes it', async () => {
  const copy = join(directory, 'copy.json');
  expect(await keepCopy(copy, 'first')).toBe(true);
  expect(await keepCopy(copy, 'first')).toBe(false);
  expect(await keepCopy(copy, 'second')).toBe(true);
  expect(await readFile(copy, 'utf8')).toBe('second');
});

test('a git that was killed does not hold up the next one', async () => {
  const repo = join(directory, 'repo.git');
  const copy = join(directory, 'copy.git');
  commitFile(repo, 'deploy', 'deploy.json', 'first');
  await fileIn(copy, 'deploy', 'deploy.json')(`file://${repo}`);
  await writeFile(join(copy, 'shallow.lock'), '');
  await mkdir(join(copy, 'refs', 'heads'), { recursive: true });
  await writeFile(join(copy, 'refs', 'heads', 'deploy.lock'), '');
  commitFile(repo, 'deploy', 'deploy.json', 'second');
  expect(await fileIn(copy, 'deploy', 'deploy.json')(`file://${repo}`)).toBe('second');
});

test('the history says once that a site is down and that a version waits', async () => {
  const add = (deployNumber: number, ...line: [Line['result'], string?]) =>
    addToHistory(directory, 'one', { deployNumber, commit: 'a'.repeat(40), image: '' }, ...line);
  await add(1, 'live');
  for (let round = 1; round <= 3; round += 1) {
    await add(1, 'down', `it does not answer, in round ${round}`);
    await add(2, 'waits', round < 3 ? 'for ONE and TWO' : 'for TWO');
  }
  await add(1, 'back');
  await add(1, 'back');
  await add(1, 'down', 'again');

  const lines = linesOf(await readHistory(directory));
  expect(lines.map((line) => `${line?.deployNumber} ${line?.result} ${line?.reason}`)).toEqual([
    '1 live undefined',
    '1 down it does not answer, in round 1',
    '2 waits for ONE and TWO',
    '2 waits for TWO',
    '1 back undefined',
    '1 down again',
  ]);
});

test('the history has one line per deploy, also when it was stopped while writing', async () => {
  const path = join(directory, 'history.jsonl');
  const version: Version = { deployNumber: 1, commit: 'a'.repeat(40), image: '' };
  await addToHistory(directory, 'one', version, 'live');
  await addToHistory(directory, 'one', version, 'live');
  await addToHistory(directory, 'two', version, 'live');
  const cutOff = `{"project":"one","deployNumber":2,"commit":"${version.commit}","result":"live"`;
  await appendFile(path, cutOff);
  await addToHistory(directory, 'one', { ...version, deployNumber: 2 }, 'live');

  const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
  expect(lines).toHaveLength(4);
  expect(lines[2]).toBe(cutOff);
  const whole = lines.filter((line) => line !== cutOff).map((line) => JSON.parse(line));
  expect(whole.map(({ project, deployNumber }) => `${project} ${deployNumber}`)).toEqual([
    'one 1',
    'two 1',
    'one 2',
  ]);
  expect(whole[0]).toEqual({
    project: 'one',
    deployNumber: 1,
    commit: version.commit,
    result: 'live',
    time: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
  });
});
