import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { inParts, readPart } from '../src/lib/parts.ts';
import { readPipeline } from '../src/lib/setup.ts';

const TEMPLATE = join(import.meta.dirname, '../../create/template/.github/workflows/pipeline.yml');
const usual = readFileSync(TEMPLATE, 'utf8');
const parts = inParts(usual, 3);

/** Every job, with its text and without the comment of the next one. */
const jobsOf = (pipeline: string): Record<string, string> =>
  Object.fromEntries(
    (pipeline.split('\njobs:\n')[1] ?? '').split(/^(?= {2}\w+:$)/m).flatMap((text) => {
      const name = /^ {2}(\w+):$/m.exec(text.split('\n')[0] ?? '')?.[1];
      return name === undefined ? [] : [[name, text.replace(/\n+( {2}#.*\n?)*$/, '')]];
    }),
  );
const namesWith = (pipeline: string, text: string | RegExp) =>
  Object.entries(jobsOf(pipeline))
    .filter(([, job]) => (typeof text === 'string' ? job.includes(text) : text.test(job)))
    .map(([name]) => name);

test('a project without parts has the pipeline of the template, to the letter', () => {
  expect(readPipeline({ testParts: undefined })).toBe(usual);
});

test('no job can do more than one of the usual pipeline', () => {
  expect(Object.keys(jobsOf(parts))).toEqual([
    ...['checks', 'tests', 'image', 'verify', 'upload', 'main', 'deploy'],
  ]);
  // Only after a merge, and as `main` of the usual one.
  expect(namesWith(usual, 'packages: write')).toEqual(['main']);
  expect(namesWith(parts, 'packages: write')).toEqual(['upload', 'main']);
  for (const name of ['upload', 'main']) {
    expect(jobsOf(parts)[name]).toContain("\n    if: github.event_name == 'push'\n");
  }
  expect(parts).toContain('\npermissions:\n  contents: read\n');
  expect(namesWith(parts, /^ {4}permissions:/m)).toEqual(['upload', 'main']);
  // Beside the right to write images it runs nothing of others.
  expect(jobsOf(parts).main).not.toContain('pnpm/action-setup');
  expect(namesWith(parts, /secrets\./)).toEqual(['deploy']);
  expect(namesWith(parts, /^ {4}environment:/m)).toEqual(['deploy']);
  expect(namesWith(parts, 'github.token')).toEqual(['upload', 'main']);
  expect(jobsOf(parts).deploy).toBe(jobsOf(usual).deploy);
});

test('it uses the same actions, and each checkout forgets the sign-in', () => {
  const uses = (text: string) => new Set(text.match(/uses: .*/g));
  expect(uses(parts)).toEqual(uses(usual));
  const count = (text: string) => parts.split(text).length;
  expect(count('persist-credentials: false')).toBe(count('uses: actions/checkout@'));
});

test('nothing goes on after a job that did not pass', () => {
  // Without `always()` a red job skips this one, and GitHub takes that for a good one.
  expect(jobsOf(parts).verify).toContain(
    "\n    needs: [checks, tests, image]\n    if: always() && github.event_name == 'pull_request'\n",
  );
  // Without a word on the result, GitHub skips these two when any job before them failed.
  expect(jobsOf(parts).main).toContain(
    "\n    needs: [checks, tests, upload]\n    if: github.event_name == 'push'\n",
  );
  expect(jobsOf(parts).deploy).toContain('\n    needs: main\n');
});

test('`verify` fails unless every job passed', () => {
  const condition = /- if: (.*)/.exec(jobsOf(parts).verify ?? '')?.[1] ?? '';
  const isRefused = (...[checks, tests, image]: string[]) => {
    const needs = {
      checks: { result: checks },
      tests: { result: tests },
      image: { result: image },
    };
    return new Function('needs', `return ${condition}`)(needs);
  };
  expect(isRefused('success', 'success', 'success')).toBe(false);
  for (const other of ['failure', 'cancelled', 'skipped']) {
    expect(isRefused(other, 'success', 'success')).toBe(true);
    expect(isRefused('success', other, 'success')).toBe(true);
    expect(isRefused('success', 'success', other)).toBe(true);
  }
});

test.each(['0/3', '4/3', '1/0', '3', '1/3/3', '', 'tests'])('%j is no part', (text) => {
  expect(readPart(text)).toBeUndefined();
});
