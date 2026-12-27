// What a pull request changes in a package.json. Only versions may change.

import { parseVersion, type Version } from './versions.ts';

export type Raise = {
  kind: 'library' | 'pnpm' | 'node';
  name: string;
  from: Version;
  to: Version;
  /** As package.json has them. */
  texts: { from: string; to: string };
};

type Path = string[];
type Values = { from: unknown; to: unknown };

const GROUPS = ['dependencies', 'devDependencies', 'optionalDependencies'];
const [LIST, OBJECT] = [Symbol('list'), Symbol('object')];
const NAME = /^(@[\w.~-]+\/)?[\w.~-]+$/;
const PNPM = /^pnpm@([^+]+)(?:\+sha512\.([0-9a-f]{128}))?$/;

/**
 * Finds every new version, and everything else that is different. With `ranges`,
 * `^1.2.0` may become `^1.3.0`: our own packages name their libraries like that.
 */
export function compareManifests(
  before: string,
  after: string,
  { ranges = false } = {},
): { raises: Raise[]; problems: string[] } {
  let now: Map<string, unknown>;
  try {
    now = leaves(JSON.parse(after));
  } catch {
    return { raises: [], problems: ['is not JSON any more'] };
  }
  const old = leaves(JSON.parse(before));
  const raises: Raise[] = [];
  const problems: string[] = [];
  for (const key of new Set([...old.keys(), ...now.keys()])) {
    const values = { from: old.get(key), to: now.get(key) };
    if (values.from === values.to) continue;
    const path: Path = JSON.parse(key);
    const name = path.join('.');
    if (!old.has(key)) problems.push(`gets ${name}, which is new`);
    else if (!now.has(key)) problems.push(`loses ${name}`);
    else {
      const raise = readRaise(path, values, ranges, old);
      if (typeof raise === 'string') problems.push(raise);
      else raises.push(raise);
    }
  }
  // JSON can name a field twice, and not every program then takes the same one.
  if (problems.length === 0 && !onlyVersionsDiffer(before, after, raises)) {
    problems.push('is also written differently in places where no version changes');
  }
  return { raises, problems };
}

/** The new version, or what is wrong with it. */
function readRaise(
  path: Path,
  { from, to }: Values,
  ranges: boolean,
  old: Map<string, unknown>,
): Raise | string {
  const [group = '', name = ''] = path;
  const texts = { from: String(from), to: String(to) };
  const wrong = `names ${name || group} as ${JSON.stringify(to)}, which is not one exact version`;

  if (path.length === 2 && GROUPS.includes(group)) {
    const mark = /^[~^]?/.exec(texts.to)?.[0] ?? '';
    const versions = [texts.from, texts.to].map((text) =>
      text.startsWith(mark) ? parseVersion(text.slice(mark.length)) : undefined,
    );
    const [older, newer] = versions;
    if (newer === undefined || typeof to !== 'string' || (mark !== '' && !ranges)) return wrong;
    // It is printed, and asked for at npm.
    if (!NAME.test(name)) return `names ${name}, which is no library on npm`;
    // What a range stood for can be higher than the version that takes its place.
    if (older === undefined) {
      return `names ${name} as ${to}, and before as ${JSON.stringify(from)}, which does not say what it was`;
    }
    return { kind: 'library', name, from: older, to: newer, texts };
  }
  if (path.length === 1 && group === 'packageManager') {
    const [older, newer] = [PNPM.exec(texts.from), PNPM.exec(texts.to)];
    const versions = { from: parseVersion(older?.[1] ?? ''), to: parseVersion(newer?.[1] ?? '') };
    if (newer?.[2] === undefined || versions.to === undefined || versions.from === undefined) {
      return `names packageManager as ${JSON.stringify(to)}, which is not a pnpm with its checksum`;
    }
    return { kind: 'pnpm', name: 'pnpm', from: versions.from, to: versions.to, texts };
  }
  if (path.join('.') === 'devEngines.runtime.version') {
    if (old.get(JSON.stringify(['devEngines', 'runtime', 'name'])) === 'node') {
      const [older, newer] = [parseVersion(texts.from), parseVersion(texts.to)];
      if (older === undefined || newer === undefined) return wrong.replace(name, 'Node');
      return { kind: 'node', name: 'node', from: older, to: newer, texts };
    }
  }
  return `changes ${path.join('.')}`;
}

/** The checksum that `packageManager` names, as npm writes it. */
export function readChecksum(packageManager: string): string | undefined {
  const hash = PNPM.exec(packageManager)?.[2];
  return hash && `sha512-${Buffer.from(hash, 'hex').toString('base64')}`;
}

/** The exact version of pnpm that `packageManager` names. */
export const readPnpm = (packageManager: unknown): Version | undefined =>
  parseVersion(PNPM.exec(String(packageManager))?.[1] ?? '');

/** Every value, by where it is. */
function leaves(value: unknown, path: Path = []): Map<string, unknown> {
  if (typeof value !== 'object' || value === null) return new Map([[JSON.stringify(path), value]]);
  const entries = Object.entries(value);
  // Otherwise nobody would see an empty one come or go.
  const own: [string, unknown] = [JSON.stringify(path), Array.isArray(value) ? LIST : OBJECT];
  return new Map([own, ...entries.flatMap(([key, item]) => [...leaves(item, [...path, key])])]);
}

function onlyVersionsDiffer(before: string, after: string, raises: Raise[]): boolean {
  const [old, now] = [before.split('\n'), after.split('\n')];
  if (old.length !== now.length) return false;
  const different = old.flatMap((line, index) => {
    const other = now[index] ?? '';
    return line === other ? [] : [{ line, other }];
  });
  return (
    different.length === raises.length &&
    different.every(({ line, other }) =>
      raises.some(
        ({ texts }) => line.replace(JSON.stringify(texts.from), JSON.stringify(texts.to)) === other,
      ),
    )
  );
}
