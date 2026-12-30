import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { inParts, readPart } from '../src/lib/parts.ts';
import { readPipeline } from '../src/lib/setup.ts';

const TEMPLATE = join(import.meta.dirname, '../../create/template/.github/workflows/pipeline.yml');
const usual = readFileSync(TEMPLATE, 'utf8');
const parts = inParts(usual, { testParts: 3 });
const both = inParts(usual, { testParts: 3, pageParts: 4 });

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
  expect(readPipeline({ testParts: undefined, pageParts: undefined })).toBe(usual);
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

test('with the page tests in parts, only the same jobs can do more', () => {
  expect(namesWith(both, 'packages: write')).toEqual(['upload', 'main']);
  expect(namesWith(both, /^ {4}permissions:/m)).toEqual(['upload', 'main']);
  expect(namesWith(both, 'github.token')).toEqual(['upload', 'main']);
  expect(namesWith(both, /secrets\./)).toEqual(['deploy']);
  expect(jobsOf(both).deploy).toBe(jobsOf(usual).deploy);
});

test.each([
  { name: 'page', from: 'image', event: 'pull_request' },
  { name: 'uploaded', from: 'upload', event: 'push' },
])('`$name` tests the image that `$from` built', ({ name, from, event }) => {
  const [job = '', builds = ''] = [jobsOf(both)[name], jobsOf(both)[from]];
  expect(job).toContain(`\n    needs: ${from}\n    if: github.event_name == '${event}'\n`);
  expect(job).toContain('share: [1/4, 2/4, 3/4, 4/4]');
  expect(job).toContain(`BUILT: $\{{ needs.${from}.outputs.id }}`);
  expect(job).not.toContain('--part image');
  expect(builds).toContain(`\n      id: $\{{ steps.save.outputs.id }}\n`);
  // Handed on before it is uploaded, and not built again in between.
  expect(builds.match(/--part image|platform save|run push --unchecked/g)).toEqual([
    ...['--part image', 'platform save'],
    ...(event === 'push' ? ['run push --unchecked'] : []),
  ]);
});

test('a job for the tests is there only when they are in parts', () => {
  const page = inParts(usual, { testParts: undefined, pageParts: 4 });
  expect(Object.keys(jobsOf(page))).toEqual([
    ...['checks', 'image', 'page', 'verify', 'upload', 'uploaded', 'main', 'deploy'],
  ]);
  expect(jobsOf(page).verify).toContain('\n    needs: [checks, image, page]\n');
  expect(jobsOf(page).main).toContain('\n    needs: [checks, upload, uploaded]\n');
});

test('the actions that only this pipeline has are those of this repo', () => {
  const own = join(import.meta.dirname, '../../../.github/workflows/pipeline.yml');
  const uses = (text: string) => new Set(text.match(/uses: .*/g));
  const known = uses(readFileSync(own, 'utf8'));
  const more = [...uses(both)].filter((action) => !uses(usual).has(action));
  expect(more).toHaveLength(2);
  expect(more.filter((action) => !known.has(action))).toEqual([]);
});

test('it uses the same actions, and each checkout forgets the sign-in', () => {
  const uses = (text: string) => new Set(text.match(/uses: .*/g));
  expect(uses(parts)).toEqual(uses(usual));
  const count = (text: string) => both.split(text).length;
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
  expect(jobsOf(both).main).toContain(
    "\n    needs: [checks, tests, upload, uploaded]\n    if: github.event_name == 'push'\n",
  );
  expect(jobsOf(parts).deploy).toContain('\n    needs: main\n');
});

test('`verify` fails unless every job passed', () => {
  const condition = /- if: (.*)/.exec(jobsOf(both).verify ?? '')?.[1] ?? '';
  const names = ['checks', 'tests', 'image', 'page'];
  const isRefused = (wrong?: string, result = 'success') => {
    const needs = names.map((name) => [name, { result: name === wrong ? result : 'success' }]);
    return new Function('needs', `return ${condition}`)(Object.fromEntries(needs));
  };
  expect(isRefused()).toBe(false);
  for (const result of ['failure', 'cancelled', 'skipped']) {
    for (const name of names) expect(isRefused(name, result), name).toBe(true);
  }
});

test('a share is of the tests, or of the page tests', () => {
  expect(readPart('1/3')).toEqual({ of: 'tests', share: '1/3' });
  expect(readPart('page:2/4')).toEqual({ of: 'page', share: '2/4' });
});

test.each(['0/3', '4/3', '1/0', '3', '1/3/3', '', 'tests', 'page', 'page:5/4', 'api:1/3'])(
  '%j is no part',
  (text) => {
    expect(readPart(text)).toBeUndefined();
  },
);
