// What a deploy needs to know of the project, read without a library. In the
// pipeline it runs beside the deploy key, and nothing of others may run there.

import { existsSync, readFileSync } from 'node:fs';
import type { Project } from './project.ts';
import { CheckFailed, read } from './run.ts';

export const PROJECT_FILE = 'platform.jsonc';
export const NO_PROJECT_FILE = `${PROJECT_FILE} is missing. Run this in the root of a project.`;

/** The parts that a deploy uses. `verify` has checked the file with all its rules by then. */
export function readClone(): Pick<Project, 'name' | 'address' | 'commit' | 'repo'> {
  if (!existsSync(PROJECT_FILE)) throw new CheckFailed(NO_PROJECT_FILE);
  const site = parseSite(readFileSync(PROJECT_FILE, 'utf8'));
  return { ...site, commit: readCommit(), repo: readRepo() };
}

export function parseSite(content: string): Pick<Project, 'name' | 'address'> {
  let file: Record<string, unknown> | null = null;
  try {
    file = JSON.parse(withoutComments(content));
  } catch {
    // Then it has no name either.
  }
  const { name, address } = file ?? {};
  if (typeof name !== 'string' || typeof address !== 'string') {
    throw new CheckFailed(
      `${PROJECT_FILE} gives no name and address. \`pnpm verify\` says what is wrong with it.`,
    );
  }
  return { name, address };
}

/**
 * Whether the project has several containers, by the text of its file. The deployer
 * starts them, but follows only `web` after that, so a broken one would stay.
 */
export function hasSeveral(content: string): boolean {
  try {
    return JSON.parse(withoutComments(content)).containers !== undefined;
  } catch {
    return false;
  }
}

export const SEVERAL = `${PROJECT_FILE} names several containers, and the server does not watch all of those yet. \`pnpm verify\` works, and going online waits for a newer version of the platform.`;

/** Takes the comments out, and then the commas that have nothing behind them. */
function withoutComments(text: string): string {
  // A text between quotes is found first, so what looks like a comment in it stays.
  const keepText = (_: string, quoted = '') => quoted;
  return text
    .replace(/("(?:\\.|[^"\\])*")|\/\/.*|\/\*[\s\S]*?\*\//g, keepText)
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, keepText);
}

/** The checked-out commit, with `-dirty` when files differ from it. */
export function readCommit(): string {
  const head = read('git', ['rev-parse', 'HEAD']);
  if (head === undefined) return 'uncommitted';
  return read('git', ['status', '--porcelain']) === '' ? head : `${head}-dirty`;
}

/** The GitHub address of the repo, or empty when it has none yet. */
export function readRepo(): string {
  const origin = read('git', ['remote', 'get-url', 'origin']) ?? '';
  const match = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(origin);
  return match ? `https://github.com/${match[1]}/${match[2]}` : '';
}
