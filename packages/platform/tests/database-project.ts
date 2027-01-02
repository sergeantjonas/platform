import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, sep } from 'node:path';
import { type Packages, writeTemplate } from '../../create/src/template.ts';

const REPO = join(import.meta.dirname, '../../..');
const TEMPLATE_MODULES = join(REPO, 'packages/create/template/node_modules');

// What pnpm and Vitest add for this repo would hide what the project itself lacks.
const added = /^(npm_|pnpm_config_|pnpm_script|vitest|node_env$|base_url$|force_color$)/i;
// Of a command in a project. A test's own limit cannot stop one that the test waits for:
// Vitest's clock stands still until then. Without this, a command that hangs takes the
// whole job with it, and nothing says which it was. What it started itself goes on, so
// on a laptop there can be containers left. The slowest one takes about a minute.
const LIMIT_MINUTES = 3;
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !added.test(name))),
  PATH: process.env.PATH?.split(delimiter)
    .filter((path) => !path.startsWith(REPO + sep))
    .join(delimiter),
  // The pipeline asks for colours, and a test could not read what comes out then.
  NO_COLOR: '1',
  // In a pull request, `verify` asks the site of a project what is live.
  GITHUB_EVENT_NAME: '',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

/**
 * A project from the template that has a database, installed and with one
 * commit. It has everything a real one has, so its checks can all run.
 */
export function newDatabaseProject(name: string) {
  const root = mkdtempSync(join(tmpdir(), 'with-database-'));
  const removeAll = () => {
    const images = execFileSync('docker', ['images', '--quiet', name], { encoding: 'utf8' });
    const ids = [...new Set(images.split('\n').filter(Boolean))];
    if (ids.length > 0) execFileSync('docker', ['rmi', '--force', ...ids], { stdio: 'ignore' });
    rmSync(root, { recursive: true, force: true });
  };
  // On GitHub, the build asks whether the image could be uploaded.
  const origin = `https://github.com/vyoh-test/${name}.git`;
  const folder = join(root, 'project');
  mkdirSync(folder);
  const checkout = checkoutIn(folder);
  const { must } = checkout;
  const project = {
    ...checkout,
    removeAll,
    leaveOutBrowsers: () => leaveOutBrowsers(folder),
    /** Runs these checks of the project, without its browsers. */
    verify(...checks: string[]) {
      leaveOutBrowsers(folder);
      return checkout.pnpm('verify', ...checks);
    },
    /** The last commit in a folder of its own, installed. */
    clone() {
      const fresh = join(root, 'clone');
      must('git', 'clone', '--quiet', folder, fresh);
      const { must: mustThere, ...clone } = checkoutIn(fresh);
      mustThere('pnpm', 'install', '--frozen-lockfile');
      return clone;
    },
  };
  try {
    const packages = {
      '@vyoh/platform': pack('platform', folder),
      '@vyoh/server': pack('server', folder),
      '@vyoh/ui': pack('ui', folder),
    };
    writeFiles(folder, name, packages);

    must('git', 'init', '--quiet', '--initial-branch=main');
    must('git', 'remote', 'add', 'origin', origin);
    must('pnpm', 'install');
    must('pnpm', 'platform', 'contract');
    must('pnpm', 'format');
    project.commit();
    return project;
  } catch (error) {
    removeAll();
    throw error;
  }
}

/**
 * The same project with the packages of this repo linked and not installed. It is
 * there at once, for what needs no image. Never run pnpm in it: that would write
 * through the links.
 */
export function newLinkedProject(name: string) {
  const root = mkdtempSync(join(tmpdir(), 'linked-'));
  const folder = join(root, 'project');
  mkdirSync(folder);
  const linked = { '@vyoh/platform': 'linked', '@vyoh/server': 'linked', '@vyoh/ui': 'linked' };
  writeFiles(folder, name, linked);
  const { must, ...checkout } = checkoutIn(folder, linkPackages(folder));
  must('git', 'init', '--quiet', '--initial-branch=main');
  return {
    ...checkout,
    name,
    removeAll: () => rmSync(root, { recursive: true, force: true }),
    /** A commit in a folder of its own, with only so many before it, as on GitHub. */
    checkOut(commit: string, depth: number, more: NodeJS.ProcessEnv = {}) {
      const fresh = mkdtempSync(join(root, 'checkout-'));
      const { must, ...there } = checkoutIn(fresh, { ...linkPackages(fresh), ...more });
      must('git', 'init', '--quiet');
      must('git', 'remote', 'add', 'origin', `file://${folder}`);
      must('git', 'fetch', '--quiet', `--depth=${depth}`, 'origin', commit);
      must('git', 'checkout', '--quiet', 'FETCH_HEAD');
      return there;
    },
  };
}

/** The same project as the job that deploys it finds it: checked out, with nothing installed. */
export function newCheckout(name: string) {
  const root = mkdtempSync(join(tmpdir(), 'checkout-'));
  const folder = join(root, 'project');
  mkdirSync(folder);
  const own = pack('platform', folder);
  writeFiles(folder, name, { '@vyoh/platform': own, '@vyoh/server': 'none', '@vyoh/ui': 'none' });
  const checkout = checkoutIn(folder);
  checkout.git('init', '--quiet', '--initial-branch=main');
  return { ...checkout, removeAll: () => rmSync(root, { recursive: true, force: true }) };
}

/** Returns the environment that finds their commands. */
export function linkPackages(folder: string): NodeJS.ProcessEnv {
  const modules = join(folder, 'node_modules');
  const link = (library: string) => {
    mkdirSync(dirname(join(modules, library)), { recursive: true });
    symlinkSync(join(TEMPLATE_MODULES, library), join(modules, library));
  };
  for (const entry of readdirSync(TEMPLATE_MODULES)) {
    if (entry === '.bin' || /^[a-z]/.test(entry)) link(entry);
    if (!entry.startsWith('@')) continue;
    for (const library of readdirSync(join(TEMPLATE_MODULES, entry))) link(`${entry}/${library}`);
  }
  const path = `${join(modules, '.bin')}${delimiter}${env.PATH}`;
  // As on a laptop, also when these tests run on GitHub.
  return { PATH: path, CI: '' };
}

/** The environment of a command that gets this for everything that it `asked` with `fetch`. */
export function withAnswer(answer: string): NodeJS.ProcessEnv {
  const code = encodeURIComponent(`globalThis.fetch = async (...asked) => { ${answer} };`);
  return { NODE_OPTIONS: `--import=data:text/javascript,${code}` };
}

/**
 * Makes installing browsers do nothing in a project. The page test does it first, and on
 * GitHub that also gets some 220 MB of system libraries. No test here opens a page.
 */
function leaveOutBrowsers(folder: string): void {
  const command = join(folder, 'node_modules/.bin/playwright');
  // Every install of the project puts its own back.
  if (readFileSync(command, 'utf8').includes('playwright-itself')) return;
  renameSync(command, `${command}-itself`);
  // Both `install` and `install-deps`.
  const script =
    '#!/bin/sh\ncase "$1" in install*) echo "playwright $*"; exit;; esac\nexec "$(dirname "$0")/playwright-itself" "$@"\n';
  writeFileSync(command, script, { mode: 0o755 });
}

function writeFiles(folder: string, name: string, packages: Packages): void {
  const text = { name, address: `${name}.vyoh.gg`, description: 'A test.' };
  const answers = { ...text, audience: 'me', database: true, look: 'neutral' } as const;
  // Any folder without projects, so that the icon follows from the name alone.
  writeTemplate(folder, answers, packages, folder);
}

export function checkoutIn(folder: string, changes: NodeJS.ProcessEnv = {}) {
  const options = { cwd: folder, env: { ...env, ...changes } };
  const run = (command: string, args: string[]) => {
    const { status, stdout, stderr, error } = spawnSync(command, args, {
      ...options,
      encoding: 'utf8',
      timeout: LIMIT_MINUTES * 60_000,
      killSignal: 'SIGKILL',
    });
    const output = `${stdout}${stderr}`;
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') {
      const what = [command, ...args].join(' ');
      throw new Error(`${what} was not done within ${LIMIT_MINUTES} minutes. It said:\n${output}`);
    }
    return { status, output };
  };
  const must = (command: string, ...args: string[]) => {
    const { status, output } = run(command, args);
    if (status !== 0) throw new Error(`${command} ${args.join(' ')} failed:\n${output}`);
    return output.trim();
  };
  return {
    folder,
    path: options.env.PATH,
    must,
    /** Runs a script of the project, or a command of its packages. */
    pnpm: (...args: string[]) => run('pnpm', args),
    run: (command: string, ...args: string[]) => run(command, args),
    /** Starts something that goes on, in a group of its own, as a terminal does. */
    start(command: string, args: string[], more: NodeJS.ProcessEnv = {}) {
      const child = spawn(command, args, {
        ...options,
        env: { ...options.env, ...more },
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const ended = once(child, 'exit').then(([code]) => code as number | null);
      let output = '';
      for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', (text) => {
          output += text;
        });
      }
      return {
        output: () => output,
        /** Its exit code. */
        ended,
        /**
         * Reaches everything it started, as Ctrl+C does, or only the program
         * itself. Resolves when that has ended.
         */
        async signal(signal: NodeJS.Signals, { alone = false } = {}): Promise<void> {
          if (child.pid === undefined) throw new Error(`${command} did not start.`);
          const isOver = child.exitCode !== null || child.signalCode !== null;
          if (!isOver) process.kill(alone ? child.pid : -child.pid, signal);
          await ended;
        },
      };
    },
    write(file: string, text: string): void {
      mkdirSync(dirname(join(folder, file)), { recursive: true });
      writeFileSync(join(folder, file), text);
    },
    git: (...args: string[]) => must('git', ...args),
    remove: (path: string) => rmSync(join(folder, path), { recursive: true }),
    head: () => must('git', 'rev-parse', 'HEAD'),
    /** Commits everything, and returns the hash. */
    commit(): string {
      must('git', 'add', '--all');
      must('git', 'commit', '--quiet', '--message', 'change');
      return must('git', 'rev-parse', 'HEAD');
    },
  };
}

/** The package as npm would send it, and as this run has already built it. */
function pack(name: string, folder: string): string {
  const packed = mkdtempSync(join(tmpdir(), 'packed-'));
  try {
    // Its own build would take the files away that other tests use right now.
    const options = ['--config.ignore-scripts=true', 'pack', '--pack-destination', packed];
    execFileSync('pnpm', options, { cwd: join(REPO, 'packages', name), stdio: 'ignore' });
    const [file = ''] = readdirSync(packed);
    // The Dockerfile lets in what is called vyoh-*.tgz.
    cpSync(join(packed, file), join(folder, `vyoh-${name}.tgz`));
    return `file:./vyoh-${name}.tgz`;
  } finally {
    rmSync(packed, { recursive: true });
  }
}
