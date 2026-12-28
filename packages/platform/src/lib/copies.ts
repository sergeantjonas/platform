// The contracts of other projects that this one uses. Of each there is a copy,
// which says where it came from, and a file with its types. A command writes both.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, parse } from 'node:path';
import * as z from 'zod';
import { mistakesIn } from './project-file.ts';
import { CONTRACT_FILE } from './routes.ts';
import { CheckFailed } from './run.ts';
import type { Json } from './tidy.ts';

/** Under `src/contract`, because the server and the page can both import from there. */
const FOLDER = 'src/contract/others';
const SOURCE = 'x-taken-from';
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

/** `<account>/<name>` on GitHub. It ends up in an address. */
export const REPO = /^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/;

const sourceSchema = z.object({
  repo: z.string().regex(REPO),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
});
const contractSchema = z.looseObject({
  openapi: z.string().startsWith('3.1'),
  info: z.looseObject({ title: z.string() }),
  paths: z.record(z.string(), z.record(z.string(), z.unknown())),
});

export type Contract = z.infer<typeof contractSchema>;
export type Source = z.infer<typeof sourceSchema>;
export type Copy = { text: string; contract: Contract; source: Source };

export const copyFile = (owner: string) => join(FOLDER, `${owner}.json`);
export const typesFile = (owner: string) => join(FOLDER, `${owner}.ts`);

/** The projects whose contract this one has, also when half of what belongs to it is gone. */
export function readOwners(): string[] {
  if (!existsSync(FOLDER)) return [];
  const files = readdirSync(FOLDER).map((file) => parse(file));
  const ours = files.filter(({ ext }) => ext === '.json' || ext === '.ts');
  return [...new Set(ours.map(({ name }) => name))].sort();
}

/** The text of a copy. The same contract from the same commit always gives the same. */
export function asCopy(file: string, source: Source): string {
  const copy = { [SOURCE]: source, ...JSON.parse(file) };
  // The owner can have a field with that name too, and it says nothing here.
  copy[SOURCE] = source;
  return `${JSON.stringify(copy, null, 2)}\n`;
}

export function readCopy(owner: string): Copy {
  const file = copyFile(owner);
  const again = `Take the contract over again, with \`pnpm platform contract take <account>/<repo>\`, or remove what is left of it in ${FOLDER}.`;
  if (!existsSync(file)) throw new CheckFailed(`${file} is missing. ${again}`);
  const text = readFileSync(file, 'utf8');
  const content = readJson(text);
  const contract = contractSchema.safeParse(content);
  const source = sourceSchema.safeParse(contract.data?.[SOURCE]);
  if (!contract.success || !source.success) {
    throw new CheckFailed(
      `${file} is not a contract that says which commit it came from. ${again}`,
    );
  }
  return { text, contract: contract.data, source: source.data };
}

/** Where a copy came from, or `undefined` when there is none, or none that says so. */
export function readRepoOf(owner: string): string | undefined {
  const file = copyFile(owner);
  if (!existsSync(file)) return undefined;
  const content = readJson(readFileSync(file, 'utf8')) as Json | undefined;
  return sourceSchema.safeParse(content?.[SOURCE]).data?.repo;
}

/** Reads what a repo has as its contract, and the name of the project that it is from. */
export function readContract(file: string, repo: string): { owner: string; contract: Contract } {
  const { data, error } = contractSchema.safeParse(readJson(file));
  if (error) {
    throw new CheckFailed(
      `${CONTRACT_FILE} of ${repo} is not a contract in OpenAPI 3.1:\n${z.prettifyError(error)}`,
    );
  }
  // It becomes the name of two files here.
  const [mistake] = mistakesIn('name', data.info.title);
  if (mistake !== undefined) {
    throw new CheckFailed(
      `the title in ${CONTRACT_FILE} of ${repo} is not the name of a project: ${mistake}`,
    );
  }
  return { owner: data.info.title, contract: data };
}

export function writeCopy(owner: string, text: string): void {
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(copyFile(owner), text);
}

type Route = { name: string; operation: Json };
type Used = { contract: Contract; routes: Route[]; isNamed: boolean };

/**
 * The part of a contract that counts for this project: the routes that name it
 * as a user. When none does, that is every route, because nobody can tell then.
 */
export function usedBy(project: string, contract: Contract): Used {
  const named = keepRoutes(contract, ({ 'x-users': users }) =>
    Array.isArray(users) ? users.includes(project) : false,
  );
  if (named.routes.length > 0) return { ...named, isNamed: true };
  return { ...keepRoutes(contract, () => true), isNamed: false };
}

function keepRoutes(contract: Contract, isKept: (operation: Json) => boolean) {
  const routes: Route[] = [];
  const paths: Contract['paths'] = {};
  for (const [path, item] of Object.entries(contract.paths)) {
    const kept = Object.entries(item).filter(([method, part]) => {
      // Besides its methods, a path can have something that holds for all of them.
      if (!METHODS.includes(method)) return true;
      const operation = part as Json;
      if (!isKept(operation)) return false;
      routes.push({ name: `${method.toUpperCase()} ${path}`, operation });
      return true;
    });
    if (kept.some(([key]) => METHODS.includes(key))) paths[path] = Object.fromEntries(kept);
  }
  return { contract: { ...contract, paths }, routes };
}

/**
 * The contract as if nothing in it was marked as deprecated. An owner may remove
 * what was, and oasdiff says nothing then, but whoever still uses it has to hear.
 * Both sides need this: with only the older one, a mark of the owner looks new,
 * and oasdiff refuses a new one with an end date that has passed.
 */
export function withoutMarks(contract: unknown): string {
  return JSON.stringify(contract, (key, value) => {
    // A field of an answer can have the same name, and then has a schema here.
    const isMark =
      (key === 'deprecated' && value === true) || (key === 'x-sunset' && typeof value === 'string');
    return isMark ? undefined : value;
  });
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
