import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { checkLockfile, makeLockfile } from '../lib/lockfile.ts';
import { npmWith } from '../lib/npm.ts';
import { openPull } from '../lib/pull.ts';
import { readRaises } from '../lib/rules.ts';
import { REPO, STARTED, standIn } from './judge-world.ts';

// With pnpm and the libraries from npm. What npm had at a moment in the past stays
// the same, so these have the same answer every time.

const npm = npmWith(async (address) => (await fetch(address)).json());
/** As package.json names it, with its checksum. */
async function pnpm(version: string): Promise<string> {
  const { dist } = await npm.manifest('pnpm', version);
  const hash = Buffer.from(dist.integrity.replace('sha512-', ''), 'base64').toString('hex');
  return `pnpm@${version}+sha512.${hash}`;
}
const [PNPM_11, PNPM_12, NEXT_PNPM_12] = await Promise.all(
  ['11.29.1', '12.30.0', '12.30.1'].map(pnpm),
);

/** `cookie` 2.0.2 came out two days after it. */
const BEFORE_COOKIE = '2026-11-03T12:00:00Z';

const root = { name: 'notes', private: true, packageManager: PNPM_11 };
// The newer one asks for a newer `cookie` and `fastify-plugin`, so pnpm has to choose.
const api = (version: string) => ({ name: 'api', dependencies: { '@fastify/cookie': version } });
const { at, git, world, push } = standIn({
  'package.json': root,
  'packages/api/package.json': api('11.0.2'),
  'pnpm-workspace.yaml': 'packages: ["packages/*"]\nminimumReleaseAge: 1440\n',
});

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'bot-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/** The lockfile that pnpm makes from the files as they are now, as of a moment. */
function lock(packageManager = PNPM_11, moment = STARTED): string {
  const copy = mkdtempSync(join(folder, 'copy-'));
  cpSync(at.folder, copy, { recursive: true, filter: (path) => !path.includes('.git') });
  const tools = mkdtempSync(join(folder, 'tools-'));
  return makeLockfile(copy, packageManager ?? '', Date.parse(moment), tools);
}
const write = (file: string, content: object) =>
  writeFileSync(
    join(at.folder, file),
    `${JSON.stringify(content, null, 2)}
`,
  );
/** Gives main a lockfile. */
function lockMain(packageManager = PNPM_11, moment = STARTED): void {
  write('package.json', { ...root, packageManager });
  push({ 'pnpm-lock.yaml': lock(packageManager, moment) });
  at.main = at.commit;
  git('branch', '-f', 'main', at.main);
}

async function problems(): Promise<string> {
  const { pull, close } = openPull(world, REPO, 20);
  try {
    return (await checkLockfile(pull, readRaises(pull).raises, { ...world, npm })).join('\n');
  } finally {
    close();
  }
}

test('the lockfile that pnpm makes is the same, and left-pad in the place of another library shows', async () => {
  lockMain();
  write('packages/api/package.json', api('11.1.5'));
  const honest = lock();
  push({ 'pnpm-lock.yaml': honest });
  expect(await problems()).toBe('');

  // As in the trial, where pnpm itself accepted it.
  const [plugin = ''] = /fastify-plugin@[\d.]+/.exec(honest) ?? [];
  const { dist } = await npm.manifest('left-pad', '1.3.0');
  const version = plugin.replace('fastify-plugin@', '');
  const hidden = honest
    .replace(new RegExp(`(${plugin}:\\n    resolution: {integrity: )[^}]+`), `$1${dist.integrity}`)
    .replaceAll(plugin, 'left-pad@1.3.0')
    .replace(`fastify-plugin: ${version}`, 'fastify-plugin: left-pad@1.3.0');
  expect(hidden).not.toBe(honest);
  push({ 'pnpm-lock.yaml': hidden });
  const found = await problems();
  expect(found).toContain('Only the pull request has left-pad@1.3.0.');
  expect(found).toContain(`Only pnpm takes ${plugin}.`);
});

test('an old date on the commit does not bring back an old library', async () => {
  lockMain();
  write('packages/api/package.json', api('11.1.5'));
  const lockfile = lock(PNPM_11, BEFORE_COOKIE);
  process.env.GIT_COMMITTER_DATE = BEFORE_COOKIE;
  process.env.GIT_AUTHOR_DATE = BEFORE_COOKIE;
  try {
    push({ 'pnpm-lock.yaml': lockfile });
  } finally {
    delete process.env.GIT_COMMITTER_DATE;
    delete process.env.GIT_AUTHOR_DATE;
  }
  const found = await problems();
  expect(found).toContain('Only the pull request has cookie@2.0.1.');
  expect(found).toContain('Only pnpm takes cookie@2.0.2.');
});

test('the block of a new pnpm 12 is compared, without starting that pnpm', async () => {
  lockMain(PNPM_12);
  write('package.json', { ...root, packageManager: NEXT_PNPM_12 });
  const lockfile = lock(NEXT_PNPM_12);
  expect(lockfile).toContain('specifier: 12.30.1');
  push({ 'pnpm-lock.yaml': lockfile });
  expect(await problems()).toBe('');

  const { dist } = await npm.manifest('left-pad', '1.3.0');
  const block = /(@pnpm\/exe\.linux-x64@12\.30\.1':\n {4}resolution: {integrity: )[^}]+/;
  push({ 'pnpm-lock.yaml': lockfile.replace(block, `$1${dist.integrity}`) });
  expect(await problems()).toContain('The libraries are the same, but not all lines.');
});

test('the first pnpm 12 brings its block', async () => {
  lockMain();
  write('package.json', { ...root, packageManager: PNPM_12 });
  push({ 'pnpm-lock.yaml': lock(PNPM_12) });
  expect(await problems()).toBe('');
});

test('the monthly lockfile is made from nothing', async () => {
  write('packages/api/package.json', api('11.1.5'));
  lockMain(PNPM_11, BEFORE_COOKIE);
  rmSync(join(at.folder, 'pnpm-lock.yaml'));
  const lockfile = lock();
  expect(lockfile).toContain('cookie@2.0.2');
  push({ 'pnpm-lock.yaml': lockfile });
  expect(await problems()).toBe('');
});
