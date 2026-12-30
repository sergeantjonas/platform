import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, expect, test, vi } from 'vitest';

// Each list starts Playwright, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const folder = mkdtempSync(join(tmpdir(), 'deal-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
symlinkSync(resolve('node_modules'), join(folder, 'node_modules'));
mkdirSync(join(folder, 'tests'));
writeFileSync(join(folder, 'package.json'), '{ "type": "module" }');
writeFileSync(
  join(folder, 'tests/first.setup.ts'),
  `import { test } from '@playwright/test'; test('prepares', () => {});`,
);
writeFileSync(
  join(folder, 'tests/last.teardown.ts'),
  `import { test } from '@playwright/test'; test('cleans up', () => {});`,
);
writeFileSync(
  join(folder, 'tests/page.spec.ts'),
  `import { test } from '@playwright/test';
   for (const name of ['a', 'b', 'c', 'd']) {
     test('slow ' + name, () => {});
     test('quick ' + name, () => {});
   }
   test.describe('in order', () => {
     test.describe.configure({ mode: 'serial' });
     test('one', () => {});
     test('two', () => {});
   });`,
);
writeFileSync(
  join(folder, 'playwright.config.ts'),
  `export default {
     testDir: 'tests',
     fullyParallel: process.env.IN_ORDER === undefined,
     projects: [
       { name: 'before', testMatch: '*.setup.ts', teardown: 'after' },
       { name: 'after', testMatch: '*.teardown.ts' },
       // Has no tests, so nothing is prepared for it, and \`desktop\` is one like the others.
       { name: 'none', testMatch: 'none', dependencies: ['desktop'] },
       { name: 'phone', testMatch: 'none', dependencies: ['desktop'] },
       { name: 'phone', dependencies: ['before'] },
       { name: 'desktop' },
       ...(process.env.UNNAMED === undefined ? [] : [{}]),
     ],
   };`,
);

/** The tests that a share runs, such as `phone slow a`. */
function testsOf(share: string, env: NodeJS.ProcessEnv = {}): string[] {
  const deal = `--reporter=json,${resolve('dist/lib/deal.js')}`;
  const { stdout, status } = spawnSync(
    resolve('node_modules/.bin/playwright'),
    ['test', `--shard=${share}`, deal],
    { cwd: folder, encoding: 'utf8', env: { ...process.env, ...env } },
  );
  const { suites = [] } = JSON.parse(stdout);
  expect(status, stdout).toBe(0);
  type Listed = { suites?: Listed[]; specs: { title: string; tests: { projectName: string }[] }[] };
  const all = (suite: Listed): string[] => [
    ...suite.specs.flatMap(({ title, tests }) =>
      tests.map(({ projectName }) => `${projectName} ${title}`),
    ),
    ...(suite.suites ?? []).flatMap(all),
  ];
  return suites.flatMap(all);
}
const isSetup = (name: string) => ['before prepares', 'after cleans up'].includes(name);
const count = (names: string[], text: string) => names.filter((one) => one.includes(text)).length;

test('every test is in one share, and those of a loop are spread', () => {
  const shares = ['1/4', '2/4', '3/4', '4/4'].map((share) => testsOf(share));
  const once = shares.flat().filter((name) => !isSetup(name));
  expect(once).toHaveLength(20);
  expect(new Set(once).size).toBe(20);
  // Two that stay together can be more than what the others have.
  const sizes = shares.map((names) => names.filter((name) => !isSetup(name)).length);
  expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(2);
  for (const names of shares) {
    expect(count(names, 'phone slow')).toBe(1);
    for (const project of ['phone', 'desktop']) {
      expect(names.includes(`${project} one`)).toBe(names.includes(`${project} two`));
    }
    // Another project needs it, so it runs wherever that one does.
    expect(names.filter(isSetup)).toHaveLength(2);
  }
});

test('a file whose tests run in order stays whole, and a share can be empty', () => {
  const shares = ['1/3', '2/3', '3/3'].map((share) => testsOf(share, { IN_ORDER: 'yes' }));
  expect(shares.map((names) => names.filter((name) => !isSetup(name)).length)).toEqual([10, 10, 0]);
  // Only the first has the tests that something is prepared for.
  expect(shares.map((names) => names.filter(isSetup).length)).toEqual([2, 0, 0]);
});

test('a project without a name is dealt out too', () => {
  const shares = ['1/2', '2/2'].map((share) => testsOf(share, { UNNAMED: 'yes' }));
  const unnamed = shares.flat().filter((name) => name.startsWith(' '));
  expect(unnamed).toHaveLength(10);
  expect(new Set(unnamed).size).toBe(10);
});
