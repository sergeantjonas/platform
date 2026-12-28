import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, expect, test, vi } from 'vitest';

// Each list starts Playwright, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const folder = mkdtempSync(join(tmpdir(), 'own-browsers-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
symlinkSync(resolve('node_modules'), join(folder, 'node_modules'));
mkdirSync(join(folder, 'tests'));
writeFileSync(join(folder, 'package.json'), '{ "type": "module" }');
writeFileSync(
  join(folder, 'tests/page.spec.ts'),
  `import { test } from '@playwright/test'; test('it', () => { throw new Error('it ran'); });`,
);
writeFileSync(join(folder, 'setup.ts'), `throw new Error('it was set up');`);

/** What `verify` would install for a project with these settings of Playwright. */
function browsersWith(projects: string, env: NodeJS.ProcessEnv = {}): string[] {
  writeFileSync(
    join(folder, 'playwright.config.ts'),
    `import { defineConfig, devices } from '@playwright/test';
     if (!process.env.BASE_URL) throw new Error('BASE_URL is not set.');
     export default defineConfig({
       testDir: 'tests',
       globalSetup: './setup.ts',
       ${projects}
     });`,
  );
  // As a project gets it.
  const file = resolve('dist/lib/browsers.js');
  const code = `const { browsersOfProject } = await import('${file}');
    console.log('\\n' + JSON.stringify(browsersOfProject()));`;
  const said = execFileSync(process.execPath, ['--input-type=module', '--eval', code], {
    cwd: folder,
    encoding: 'utf8',
    stdio: 'pipe',
    env: { ...process.env, ...env, PATH: `${resolve('node_modules/.bin')}:${process.env.PATH}` },
  });
  return JSON.parse(said.trim().split('\n').at(-1) ?? '');
}

test('the browsers are those of the project, each once', () => {
  const phone = "{ name: 'phone', use: { ...devices['iPhone 15'] } }";
  const desktop = "{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }";
  expect(browsersWith(`projects: [${phone}, ${desktop}]`)).toEqual(['webkit', 'chromium']);
  const firefox = `{ name: 'attacks', use: { ...devices['Desktop Firefox'] }, testMatch: 'none' }`;
  const named = `{ name: 'named', use: { ...devices['iPhone 15'], browserName: 'chromium' } }`;
  expect(browsersWith(`projects: [${named}, ${firefox}, ${desktop}]`)).toEqual([
    'chromium',
    'firefox',
  ]);
  expect(browsersWith('')).toEqual(['chromium']);
});

test('a mistake in a test is left to the run of the tests, and one in the settings is told', () => {
  const page = join(folder, 'tests/page.spec.ts');
  const good = readFileSync(page, 'utf8');
  try {
    writeFileSync(page, good.replace("test('it'", "test.only('it'"));
    const only = 'forbidOnly: Boolean(process.env.CI),';
    expect(browsersWith(only, { CI: 'true' })).toEqual(['chromium']);
    writeFileSync(page, 'this is no code');
    expect(browsersWith('')).toEqual(['chromium']);
  } finally {
    writeFileSync(page, good);
  }
  expect(() => browsersWith('projects: nothing,')).toThrow(
    /browsers of the project:\s+ReferenceError: nothing is not defined/,
  );
});
