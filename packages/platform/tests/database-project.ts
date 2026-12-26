import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, sep } from 'node:path';
import { writeTemplate } from '../../create/src/template.ts';
import server from '../../server/package.json' with { type: 'json' };

const REPO = join(import.meta.dirname, '../../..');
const DATABASE_FILES = join(import.meta.dirname, 'with-database');

// What pnpm and Vitest add for this repo would hide what the project itself lacks.
const added = /^(npm_|pnpm_config_|pnpm_script|vitest|node_env$|base_url$)/i;
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !added.test(name))),
  PATH: process.env.PATH?.split(delimiter)
    .filter((path) => !path.startsWith(REPO + sep))
    .join(delimiter),
  GIT_CONFIG_GLOBAL: '/dev/null',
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
  const { must, ...checkout } = checkoutIn(folder);
  const project = {
    ...checkout,
    removeAll,
    /** The last commit in an empty folder, as the pipeline gets it. */
    clone() {
      const fresh = join(root, 'clone');
      must('git', 'clone', '--quiet', folder, fresh);
      const { must: mustThere, ...clone } = checkoutIn(fresh);
      mustThere('git', 'remote', 'set-url', 'origin', origin);
      return clone;
    },
  };
  try {
    const packages = {
      '@vyoh/platform': pack('platform', folder),
      '@vyoh/server': pack('server', folder),
    };
    const answers = { name, address: `${name}.vyoh.gg`, audience: 'me', description: 'A test.' };
    writeTemplate(folder, answers as Parameters<typeof writeTemplate>[1], packages);
    cpSync(DATABASE_FILES, folder, { recursive: true });
    change(
      folder,
      'platform.jsonc',
      '"audience": "me"',
      '"audience": "me", "database": "postgres-18"',
    );
    const { pg, 'drizzle-orm': drizzle, '@types/pg': types } = server.devDependencies;
    const libraries = `"pg": "${pg}", "drizzle-orm": "${drizzle}", "@types/pg": "${types}",`;
    change(folder, 'package.json', '"dependencies": {', `"dependencies": { ${libraries}`);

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

function checkoutIn(folder: string) {
  const options = { cwd: folder, env };
  const run = (command: string, args: string[]) => {
    const { status, stdout, stderr } = spawnSync(command, args, { ...options, encoding: 'utf8' });
    return { status, output: `${stdout}${stderr}` };
  };
  const must = (command: string, ...args: string[]) => {
    const { status, output } = run(command, args);
    if (status !== 0) throw new Error(`${command} ${args.join(' ')} failed:\n${output}`);
    return output.trim();
  };
  return {
    must,
    /** Runs a script of the project, or a command of its packages. */
    pnpm: (...args: string[]) => run('pnpm', args),
    /** Starts something that goes on, in a group of its own, as a terminal does. */
    start(command: string, ...args: string[]) {
      const child = spawn(command, args, { ...options, detached: true, stdio: 'ignore' });
      const ended = once(child, 'exit');
      return {
        /** Reaches everything it started, as Ctrl+C does. Resolves when it has ended. */
        async signal(signal: NodeJS.Signals): Promise<void> {
          if (child.pid === undefined) throw new Error(`${command} did not start.`);
          process.kill(-child.pid, signal);
          await ended;
        },
      };
    },
    write: (file: string, text: string) => writeFileSync(join(folder, file), text),
    remove: (path: string) => rmSync(join(folder, path), { recursive: true }),
    head: () => must('git', 'rev-parse', 'HEAD'),
    commit() {
      const who = ['-c', 'user.name=test', '-c', 'user.email=test@example.com'];
      must('git', 'add', '--all');
      must('git', ...who, 'commit', '--quiet', '--message', 'change');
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

function change(folder: string, file: string, from: string, to: string): void {
  const path = join(folder, file);
  const text = readFileSync(path, 'utf8');
  if (!text.includes(from)) throw new Error(`${file} has no ${from}`);
  writeFileSync(
    path,
    text.replace(from, () => to),
  );
}
