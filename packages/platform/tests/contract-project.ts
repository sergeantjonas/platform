import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, vi } from 'vitest';

const PACKAGES = join(import.meta.dirname, '../..');
const CLI = join(PACKAGES, 'platform/dist/cli.js');
const STAND_IN = pathToFileURL(join(import.meta.dirname, 'stand-in-for-github.ts')).href;
const LIBRARIES = ['zod', 'valibot', '@valibot/to-json-schema'];

const folders: string[] = [];
// Every step starts the command or git, which takes long on a busy machine.
vi.setConfig({ testTimeout: 30_000 });
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true });
});

function newFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), 'contract-test-'));
  folders.push(folder);
  return folder;
}

/** A project without a commit, whose routes a test writes. */
export function newProject(name = 'test') {
  const folder = join(newFolder(), name);
  const write = (file: string, text: string) => writeFileSync(join(folder, file), text);
  mkdirSync(join(folder, 'src/server'), { recursive: true });
  linkPackages(folder);
  write('.gitignore', 'node_modules\n');
  write('platform.jsonc', `{ "name": "${name}", "address": "${name}.vyoh.gg", "audience": "me" }`);
  const runtime = { name: 'node', version: '26.15.1' };
  write('package.json', JSON.stringify({ name, type: 'module', devEngines: { runtime } }));
  git(folder, 'init', '--quiet', '--initial-branch=main');
  return {
    folder,
    write,
    /** The text of `src/server/app.ts`, with these routes under /api. */
    writeRoutes: (routes: string, options = '...options,') =>
      write('src/server/app.ts', appWith(name, routes, options)),
    /** What the file says now. */
    contract: () => JSON.parse(readFileSync(join(folder, 'contract.json'), 'utf8')),
    /** Writes the contract as the routes are, and commits everything. */
    commit(): string {
      const { status, output } = platform(folder, ['contract']);
      if (status !== 0) throw new Error(output);
      git(folder, 'add', '--all');
      git(folder, 'commit', '--quiet', '--message', 'change');
      return git(folder, 'rev-parse', 'HEAD');
    },
    git: (...args: string[]) => git(folder, ...args),
    platform: (...args: string[]) => platform(folder, args),
  };
}

type Github = 'answers' | 'is away' | 'is busy at first';

/** A project that can take over the contract of `owner`, whose folder stands in for `me/<name>`. */
export function newCaller(owner: { folder: string }) {
  const project = newProject('reader');
  project.writeRoutes('');
  project.commit();
  const run = (args: string[], github: Github, CI = '') =>
    platform(project.folder, args, {
      CI,
      GITHUB: github,
      OWNERS: dirname(owner.folder),
      NODE_OPTIONS: `--import ${STAND_IN}`,
    });
  const at = (file: string) => join(project.folder, 'src/contract/others', file);
  return {
    ...project,
    take: (repo = `me/${basename(owner.folder)}`) => run(['contract', 'take', repo], 'answers'),
    check: (github: Github = 'answers') => run(['verify', 'copies'], github),
    checkOnGitHub: (github: Github = 'answers') => run(['verify', 'copies'], github, 'true'),
    read: (file: string) => readFileSync(at(file), 'utf8'),
    change: (file: string, from: string, to: string) =>
      writeFileSync(at(file), readFileSync(at(file), 'utf8').replace(from, to)),
    remove: (file: string) => rmSync(at(file)),
  };
}

/** Checks a commit as GitHub does, in a checkout of only so many commits. */
export function verifyOnGitHub(from: string, commit: string, depth: number) {
  const folder = newFolder();
  git(folder, 'init', '--quiet');
  git(folder, 'fetch', '--quiet', `--depth=${depth}`, `file://${from}`, commit);
  git(folder, 'checkout', '--quiet', 'FETCH_HEAD');
  linkPackages(folder);
  return platform(folder, ['verify', 'contract'], { CI: 'true' });
}

function linkPackages(folder: string): void {
  const modules = join(folder, 'node_modules');
  for (const scope of ['@vyoh', '@valibot']) mkdirSync(join(modules, scope), { recursive: true });
  symlinkSync(join(PACKAGES, 'server'), join(modules, '@vyoh/server'));
  for (const library of LIBRARIES) {
    symlinkSync(join(PACKAGES, 'server/node_modules', library), join(modules, library));
  }
}

function appWith(name: string, routes: string, options: string): string {
  return `
import { toJsonSchema } from '@valibot/to-json-schema';
import { createServer } from '@vyoh/server';
import * as v from 'valibot';
import * as z from 'zod/mini';

const contract = { users: ['console'], expect: 'when its page opens', whenDown: 'shows nothing' };
const config = { contract };
const forReader = { contract: { ...contract, users: ['reader'] } };
const old = (schema) => schema.register(z.globalRegistry, { deprecated: true });
const convert = (schema) =>
  schema['~standard'].vendor === 'valibot'
    ? toJsonSchema(schema, { typeMode: 'input' })
    : z.toJSONSchema(schema, { io: 'input' });

export function buildApp(options) {
  const app = createServer({ name: '${name}', toJsonSchema: convert, ${options} });
  app.register(async (api) => { ${routes} }, { prefix: '/api' });
  return app;
}
`;
}

function platform(folder: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], {
    cwd: folder,
    encoding: 'utf8',
    env: { ...process.env, CI: '', ...env },
  });
  return { status, output: `${stdout}${stderr}` };
}

function git(folder: string, ...args: string[]): string {
  const who = ['-c', 'user.name=test', '-c', 'user.email=test@example.com'];
  return execFileSync('git', [...who, '-c', 'commit.gpgsign=false', ...args], {
    cwd: folder,
    encoding: 'utf8',
    // The settings of whoever runs this must not decide how git behaves.
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
  }).trim();
}
