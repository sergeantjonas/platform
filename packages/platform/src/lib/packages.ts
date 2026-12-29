// A repo with several packages. Each has its own settings for types and tests, so
// `verify` runs a script in each, and not the tools themselves.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CheckFailed, read } from './run.ts';

const SETTINGS = 'pnpm-workspace.yaml';

/** Whether pnpm's settings name packages. In a project with one package they do not. */
export const hasPackages = (): boolean =>
  existsSync(SETTINGS) && /^packages:/m.test(readFileSync(SETTINGS, 'utf8'));

const RECURSIVE = ['--recursive', '--include-workspace-root'];

/** For pnpm: a script in every package that has it, the root's own too. */
export const inPackages = (script: string, ...args: string[]) => [
  ...RECURSIVE,
  'run',
  script,
  ...args,
];

/**
 * Names the packages that do not have a script, because nothing else tells when a new
 * one is not checked. Fails when none has it.
 */
export function needPackagesWith(script: string): void {
  const list = read('pnpm', [...RECURSIVE, 'list', '--depth', '-1', '--json'], 'show');
  if (list === undefined) throw new CheckFailed('pnpm could not list the packages of this repo.');
  const packages = (JSON.parse(list) as { name?: string; path: string }[]).map((one) => {
    const { scripts = {} } = JSON.parse(readFileSync(join(one.path, 'package.json'), 'utf8'));
    return { name: one.name ?? one.path, isChecked: Object.hasOwn(scripts, script) };
  });
  const without = packages.filter(({ isChecked }) => !isChecked).map(({ name }) => name);
  if (without.length === packages.length) {
    throw new CheckFailed(`no package has a script called "${script}", so nothing was checked.`);
  }
  if (without.length > 0) console.log(`Without a script "${script}": ${without.join(', ')}\n`);
}
