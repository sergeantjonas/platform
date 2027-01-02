// Makes a project of each kind the way a person does: with this package as npm
// would send it, and with the three others from this commit. That runs every check
// of the project, so a fault in one of the four packages, or in how they fit,
// shows here.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, sep } from 'node:path';
import { chooseColour, colourIn } from '../src/icon.ts';
import type { Look } from '../src/looks.ts';
import { isForDatabase, LEFT_BEHIND } from '../src/template.ts';

const REPO = join(import.meta.dirname, '../../..');
const TEMPLATE = join(import.meta.dirname, '../template');
const folder = mkdtempSync(join(tmpdir(), 'create-'));

// Two runs at the same time must not share an image.
const WITHOUT = `create-try-${process.pid}`;
const NAMES = { without: WITHOUT, with: nameWithColourOf(WITHOUT) };

/** A name that would get the same icon as the other, if that one was not beside it. */
function nameWithColourOf(other: string): string {
  // Nothing is in the folder yet.
  const colour = (name: string) => chooseColour(name, folder);
  let turn = 0;
  while (colour(`${other}-database-${turn}`) !== colour(other)) turn++;
  return `${other}-database-${turn}`;
}

// What `pnpm run` adds for this repo would hide what the project itself lacks.
// Only this repo's folders, because on GitHub pnpm is in a node_modules too.
const added = /^(npm_|pnpm_config_|pnpm_script)/i;
const outside = Object.entries(process.env).filter(([name]) => !added.test(name));
const env = {
  ...Object.fromEntries(outside),
  PATH: process.env.PATH?.split(delimiter)
    .filter((path) => !path.startsWith(REPO + sep))
    .join(delimiter),
  // A build machine has no name for git, and nobody's own settings should count.
  // Without a mail address, as where git picks one by the remote.
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'user.useConfigOnly',
  GIT_CONFIG_VALUE_0: 'true',
  GIT_CONFIG_KEY_1: 'user.name',
  GIT_CONFIG_VALUE_1: 'try',
};
const EMAIL = 'try@example.com';

function run(command: string, args: string[], cwd: string): void {
  const { status } = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
  if (status !== 0) throw new Error(`${command} ${args[0]} failed. The reason is above.`);
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();

try {
  run('pnpm', ['pack', '--pack-destination', folder], join(import.meta.dirname, '..'));
  const [packed = ''] = readdirSync(folder);
  if (process.env.CI) {
    // The project's own check leaves out what they need of the system, because it runs
    // as on a laptop.
    const install = join(REPO, 'packages/platform/scripts/install-browsers.ts');
    run('pnpm', ['exec', 'node', install, 'webkit', 'chromium'], TEMPLATE);
  }
  const command = `file:${join(folder, packed)}`;
  makeProject(command, NAMES.without, false);
  // One with a look of @vyoh/ui, whose fonts have to be found, and with one mode only.
  makeProject(command, NAMES.with, true, 'lantern');
  const [one, other] = Object.values(NAMES).map(colourOf);
  assert.notEqual(one, other, 'Two projects beside each other have the same icon.');
} catch (error) {
  console.error(`\n✗ No good project came out: ${(error as Error).message}`);
  process.exitCode = 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
  // Only there when the project did not get to its first commit.
  for (const name of Object.values(NAMES)) {
    spawnSync('docker', ['image', 'rm', '--force', `${name}:uncommitted`], { stdio: 'ignore' });
  }
}

function colourOf(name: string): number {
  const colour = colourIn(git(join(folder, name), 'show', 'HEAD:public/favicon.svg'));
  assert.ok(colour !== undefined, `${name} has no letter in one of the colours as its icon.`);
  return colour;
}

/** Makes one with the command, and looks at what is in its first commit. */
function makeProject(command: string, name: string, database: boolean, look?: Look): void {
  // With every character that has a meaning in one of the files, and too long for
  // one line of code.
  const description =
    'Keeps "notes" & <lists> for {me}, costs $& nothing, and says so in a sentence that has to be broken in two.';
  const answers = [
    '--name',
    name,
    '--description',
    description,
    '--audience',
    'me',
    '--email',
    EMAIL,
    ...(database ? ['--database'] : []),
    ...(look ? ['--look', look] : []),
  ];
  run('pnpm', ['dlx', command, ...answers, '--packages', REPO], folder);

  // npm can leave a file out, and the checks of a project do not need them all.
  const template = git(TEMPLATE, 'ls-files', '--cached', '--others', '--exclude-standard');
  const wanted = template
    .split('\n')
    .filter((file) => !LEFT_BEHIND.test(file) && (database || !isForDatabase(file)))
    .map((file) => file.replace(/(^|\/)_([^/]*)$/, '$1$2'));
  wanted.push('contract.json', 'pnpm-lock.yaml');
  wanted.push(...['platform', 'server', 'ui'].map((name) => `vyoh-${name}-….tgz`));
  const project = join(folder, name);
  const committed = git(project, 'ls-files').replace(/-[0-9a-f]{10}\.tgz$/gm, '-….tgz');
  assert.deepEqual(committed.split('\n').sort(), wanted.sort());
  assert.equal(git(project, 'status', '--porcelain'), '', 'Something is not in the first commit.');
  assert.equal(git(project, 'rev-list', '--count', 'main'), '1', 'There is not one commit.');
  assert.equal(git(project, 'remote'), '', 'The project has a remote.');
  assert.equal(git(project, 'log', '--format=%ae %ce'), `${EMAIL} ${EMAIL}`);
  for (const kind of ['container', 'volume', 'network']) {
    const all = kind === 'container' ? ['--all'] : [];
    const left = ['ls', ...all, '--quiet', '--filter', `name=${name}`];
    const found = execFileSync('docker', [kind, ...left], { encoding: 'utf8' });
    assert.equal(found, '', `The checks left a ${kind} behind in Docker.`);
  }
}
