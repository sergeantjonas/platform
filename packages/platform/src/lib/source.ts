// The code of a project as it is now, or as it was in a commit, in a folder of
// its own. Its migrations and its schema.ts can run there.

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import type { Table } from './fits.ts';
import { CheckFailed, read } from './run.ts';

/** In a project with Drizzle. In a fixed place, like `src/server/migrate.ts`. */
export const SCHEMA_FILE = 'src/server/db/schema.ts';
export const MIGRATIONS = 'src/server/db/migrations';

// All that the server's code can read. The app takes its name from the second.
const PARTS = ['src', 'package.json'];
const READ_TABLES = `read-tables${extname(import.meta.filename)}`;

/** Where the sources of one check go, all in one folder that `remove` takes away. */
export function newSources() {
  const root = mkdtempSync(join(tmpdir(), 'migrations-'));
  const newFolder = () => {
    const folder = mkdtempSync(join(root, 'source-'));
    // With the packages as they are now. Installing those of a commit takes long.
    symlinkSync(resolve('node_modules'), join(folder, 'node_modules'));
    return folder;
  };
  return {
    remove: () => rmSync(root, { recursive: true, force: true }),
    /** The files as they are, also when they are not committed. */
    now(): string {
      const folder = newFolder();
      for (const part of PARTS) cpSync(part, join(folder, part), { recursive: true });
      return folder;
    },
    of(commit: string): string {
      const folder = newFolder();
      const limits = { maxBuffer: Number.POSITIVE_INFINITY };
      // Asking for one that the commit does not have is an error.
      const parts = PARTS.filter((part) => read('git', ['ls-tree', commit, '--', part]));
      if (parts.length === 0) return folder;
      const packed = spawnSync('git', ['archive', '--format=tar', commit, '--', ...parts], limits);
      let errors = packed.stderr;
      if (packed.status === 0) {
        const input = packed.stdout;
        const unpacked = spawnSync('tar', ['-x', '-f', '-', '-C', folder], { ...limits, input });
        if (unpacked.status === 0) return folder;
        errors = unpacked.stderr;
      }
      throw new CheckFailed(`git could not give the code of commit ${commit}:\n${errors}`);
    },
  };
}

/** The migrations of Drizzle in the order that they run in: a folder for each. */
export function migrationsIn(folder: string): string[] {
  const path = join(folder, MIGRATIONS);
  if (!existsSync(path)) return [];
  return readdirSync(path)
    .filter((name) => existsSync(join(path, name, 'migration.sql')))
    .sort();
}

/** What is in a migration. */
export function readMigration(folder: string, name: string): string {
  return readFileSync(join(folder, MIGRATIONS, name, 'migration.sql'), 'utf8');
}

/** Gives a source the migrations of another one, and nothing else of it. */
export function takeMigrations(from: string, folder: string): void {
  rmSync(join(folder, MIGRATIONS), { recursive: true, force: true });
  cpSync(join(from, MIGRATIONS), join(folder, MIGRATIONS), { recursive: true });
}

export function addMigration(from: string, folder: string, name: string): void {
  cpSync(join(from, MIGRATIONS, name), join(folder, MIGRATIONS, name), { recursive: true });
}

/**
 * The tables that a source's schema.ts describes. When it fails, `whose` says
 * which one that is, and `wayOut` what to do.
 */
export function tablesIn(folder: string, whose: string, wayOut = ''): Table[] {
  cpSync(join(import.meta.dirname, READ_TABLES), join(folder, READ_TABLES));
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [READ_TABLES, SCHEMA_FILE, 'tables.json'],
    { cwd: folder, encoding: 'utf8' },
  );
  if (status !== 0) {
    throw new CheckFailed(
      `${SCHEMA_FILE} ${whose} cannot be read with the packages that are installed now:\n${stdout}${stderr}${wayOut}`.trimEnd(),
    );
  }
  return JSON.parse(readFileSync(join(folder, 'tables.json'), 'utf8'));
}
