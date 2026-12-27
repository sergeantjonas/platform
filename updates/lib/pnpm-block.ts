// From version 12 on, pnpm-lock.yaml starts with a block about pnpm itself: its own
// packages, with their checksums. Only the pnpm that it names can write it. That one
// comes with the pull request, and so it is not started here. This writes the same
// text from what npm says about that version. When pnpm changes the layout, the two
// differ, and its update waits for us.

import type { Npm } from './npm.ts';
import type { Version } from './versions.ts';

const START = '---\n';
const FIRST_WITH_BLOCK = 12;

/** Takes the block off a lockfile. It is empty where there is none. */
export function splitLockfile(text: string): { block: string; rest: string } {
  const end = text.startsWith(START) ? text.indexOf(`\n${START}`) : -1;
  const at = end === -1 ? 0 : end + 1 + START.length;
  return { block: text.slice(0, at), rest: text.slice(at) };
}

export async function writeBlock({ text: version, numbers }: Version, npm: Npm): Promise<string> {
  if ((numbers[0] ?? 0) < FIRST_WITH_BLOCK) return '';
  const pnpm = await npm.manifest('pnpm', version);
  // One for each kind of machine.
  const programs = Object.keys(pnpm.optionalDependencies ?? {}).sort();
  const packages = await Promise.all(
    programs.map(async (name) => {
      const { dist, cpu, os, libc } = await npm.manifest(name, version);
      const limits = Object.entries({ cpu, os, libc }).flatMap(([field, values]) =>
        values === undefined ? [] : [`    ${field}: [${values.join(', ')}]`],
      );
      const lines = [`  '${name}@${version}':`, integrity(dist.integrity), ...limits];
      return { name: `${name}@${version}`, lines };
    }),
  );
  // Sorted with the version, which puts `linux-x64-musl@` before `linux-x64@`.
  packages.sort((a, b) => (a.name < b.name ? -1 : 1));

  return [
    '---',
    "lockfileVersion: '9.0'",
    '',
    'importers:',
    '',
    '  .:',
    '    configDependencies: {}',
    '    packageManagerDependencies:',
    '      pnpm:',
    `        specifier: ${version}`,
    `        version: ${version}`,
    '',
    'packages:',
    '',
    ...packages.flatMap(({ lines }) => [...lines, '']),
    `  pnpm@${version}:`,
    integrity(pnpm.dist.integrity),
    `    engines: {node: '${pnpm.engines?.node}'}`,
    '    hasBin: true',
    '',
    'snapshots:',
    '',
    ...packages.flatMap(({ name }) => [`  '${name}':`, '    optional: true', '']),
    `  pnpm@${version}:`,
    '    optionalDependencies:',
    ...programs.map((name) => `      '${name}': ${version}`),
    '',
    START,
  ].join('\n');
}

const integrity = (checksum: string) => `    resolution: {integrity: ${checksum}}`;
