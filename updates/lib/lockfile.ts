// Rule 6: the lockfile is the same when it is made again. pnpm does not notice when
// a lockfile has another library than the one that belongs there, and in a real one
// nobody would see it.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CheckFailed } from '../../packages/platform/src/lib/run.ts';
import { type Raise, readChecksum, readPnpm } from './manifest.ts';
import { splitLockfile, writeBlock } from './pnpm-block.ts';
import { LOCKFILE, MANIFEST, type Pull, readRuns, type World } from './pull.ts';
import { list, plain } from './rules.ts';
import type { Version } from './versions.ts';

const SETTINGS = 'pnpm-workspace.yaml';
const DAY_MINUTES = 1440;
const TIMEOUT_MS = 5 * 60_000;

/**
 * Makes it again from main and the new versions. Only for a pull request that
 * changes nothing but versions in each package.json: pnpm reads those files.
 */
export async function checkLockfile(pull: Pull, raises: Raise[], world: World): Promise<string[]> {
  const { base, commit, changes, manifests, git, folder, read } = pull;
  const changed = manifests.filter((path) => changes.some((change) => change.path === path));
  const inPull = read(commit, LOCKFILE);
  if (changed.length === 0 && inPull === read(base, LOCKFILE)) return [];

  // A version that came out later does not count. GitHub sets this time, and whoever
  // pushes a commit sets the time of that.
  const starts = readRuns(pull, world).map((run) => Date.parse(run.created_at));
  const start = Math.min(...starts);
  if (!Number.isFinite(start)) {
    return ['It cannot be made again before `verify` has started, because that sets the time.'];
  }

  // Everything but the versions comes from main: also the settings, and patches.
  git('checkout', '--quiet', '--detach', base);
  const { packageManager } = JSON.parse(read(base, MANIFEST));
  const newPnpm = raises.filter(({ kind }) => kind === 'pnpm');
  for (const path of changed) {
    // The pnpm of main stays, or it would fetch the other one and start that.
    const text = newPnpm.reduce(
      (now, { texts }) => now.replace(texts.to, texts.from),
      read(commit, path),
    );
    writeFileSync(join(folder, path), text);
  }
  if (changed.length === 0) rmSync(join(folder, LOCKFILE));

  const made = makeLockfile(folder, packageManager, start, join(folder, '.git', 'judge'));
  const next = newPnpm[0]?.to;
  const expected =
    next === undefined ? made : (await writeBlock(next, world.npm)) + splitLockfile(made).rest;
  return expected === inPull ? [] : describe(inPull, expected);
}

/**
 * Lets the pnpm that `packageManager` names write the lockfile of a folder, with what
 * it could take at that moment. `tools` is an empty place for that pnpm.
 */
export function makeLockfile(
  folder: string,
  packageManager: string,
  moment: number,
  tools: string,
): string {
  const pnpm = readPnpm(packageManager);
  if (pnpm === undefined) throw new CheckFailed(`${MANIFEST} on main names no version of pnpm.`);
  const program = installPnpm(pnpm, readChecksum(packageManager), tools);
  const settings = readFileSync(join(folder, SETTINGS), 'utf8');
  const wait = Number(/^minimumReleaseAge:\s*(\d+)/m.exec(settings)?.[1] ?? DAY_MINUTES);
  // pnpm counts back from now, so not before it is there.
  const passed = Math.ceil((Date.now() - moment) / 60_000);
  runPnpm(program, folder, join(tools, 'home'), wait + passed);
  return readFileSync(join(folder, LOCKFILE), 'utf8');
}

/** From npm, whatever this machine has: another pnpm can write another lockfile. */
function installPnpm({ text }: Version, checksum: string | undefined, tools: string): string {
  mkdirSync(tools, { recursive: true });
  // On a Mac the temporary folder is a link, and npm then names what it installs otherwise.
  const folder = realpathSync(tools);
  const quiet = ['--ignore-scripts', '--no-audit', '--no-fund', '--loglevel', 'error'];
  // Not the token that `gh` can have in here.
  const { PATH, HOME } = process.env;
  execFileSync('npm', ['install', '--prefix', folder, ...quiet, `pnpm@${text}`], {
    cwd: folder,
    env: { PATH, HOME },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const installed = JSON.parse(
    readFileSync(join(folder, 'node_modules/.package-lock.json'), 'utf8'),
  );
  const found = installed.packages['node_modules/pnpm']?.integrity;
  if (checksum !== undefined && found !== checksum) {
    throw new CheckFailed(`npm gave another pnpm ${text} than the one that main names.`);
  }
  return join(folder, 'node_modules/pnpm/bin/pnpm.mjs');
}

function runPnpm(program: string, folder: string, home: string, age: number): void {
  mkdirSync(home);
  // No script runs, and no file of the project is loaded.
  const nothing = ['--lockfile-only', '--no-frozen-lockfile', '--ignore-scripts'];
  const options = [...nothing, '--ignore-pnpmfile', `--config.minimumReleaseAge=${age}`];
  // Not what is set up on this machine, and nothing that could be a key.
  const PATH = `${dirname(process.execPath)}:/usr/bin:/bin`;
  const { status, stdout, stderr } = spawnSync(process.execPath, [program, 'install', ...options], {
    cwd: folder,
    env: { PATH, HOME: home, CI: 'true' },
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
  });
  if (status === 0) return;
  const reason = `${stdout}${stderr}`.split('\n').find((line) => /ERR_|error/i.test(line));
  throw new CheckFailed(`pnpm could not make it again: ${plain(reason ?? 'it gave no reason')}`);
}

/** What the difference is, in libraries when it can be said in those. */
function describe(inPull: string, expected: string): string[] {
  const problem = 'It is not what pnpm makes from main and the new versions.';
  const [theirs, ours] = [inPull, expected].map(readLibraries);
  const onlyTheirs = [...(theirs ?? [])].filter((name) => !ours?.has(name));
  const onlyOurs = [...(ours ?? [])].filter((name) => !theirs?.has(name));
  if (onlyTheirs.length + onlyOurs.length === 0) {
    const lines = expected.split('\n');
    const line = inPull.split('\n').find((line, index) => line !== lines[index]) ?? '';
    return [
      `${problem} The libraries are the same, but not all lines. The first: ${plain(line.trim())}`,
    ];
  }
  return [
    problem,
    ...(onlyTheirs.length > 0 ? [`Only the pull request has ${list(onlyTheirs)}.`] : []),
    ...(onlyOurs.length > 0 ? [`Only pnpm takes ${list(onlyOurs)}.`] : []),
  ];
}

function readLibraries(lockfile: string): Set<string> {
  const lists = lockfile.matchAll(/^packages:\n([\s\S]*?)^\S/gm);
  const names = [...lists].flatMap(([, list = '']) => [...list.matchAll(/^ {2}(\S.*):$/gm)]);
  return new Set(names.map(([, name = '']) => name.replace(/^'(.*)'$/, '$1')));
}
