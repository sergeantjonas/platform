// The list of projects that the servers follow. It is one file in a repo of its
// own, and one mistake in it makes every server refuse all of it.

import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import * as z from 'zod';
import { type Api, mustHave } from './github.ts';
import { CheckFailed } from './run.ts';
import { SERVERS } from './servers.ts';

export const LIST = 'projects.json';
// Kept free on every server for these projects.
export const PORTS = { first: 2100, last: 2199 };

// Only what is needed to read it. The deployer checks the rest.
const listSchema = z.object({
  projects: z.array(
    z.object({
      name: z.string(),
      address: z.string(),
      /** On GitHub: `<owner>/<name>`. */
      repo: z.string(),
      port: z.number().optional(),
      ports: z.record(z.string(), z.number()).optional(),
      audience: z.string(),
      /** Ends up in commands that someone copies. */
      server: z.enum(SERVERS).optional(),
    }),
  ),
});

export type Entry = z.infer<typeof listSchema>['projects'][number];
type List = { text: string; entries: Entry[]; sha: string };

/** `where` says which version of the list it is, for whoever has to correct it. */
export function readList(api: Api, repo: string, ref: string, where = `in ${repo}`): List {
  const file = api<{ content: string; sha: string }>(`repos/${repo}/contents/${LIST}?ref=${ref}`);
  if (file === undefined) {
    throw new CheckFailed(`${repo} on GitHub has no ${LIST} for this gh sign-in to read.`);
  }
  const text = Buffer.from(file.content, 'base64').toString('utf8');
  try {
    return { text, entries: listSchema.parse(JSON.parse(text)).projects, sha: file.sha };
  } catch (error) {
    const reason = error instanceof z.ZodError ? z.prettifyError(error) : (error as Error).message;
    throw new CheckFailed(`${LIST} ${where} is not a list of projects:\n${reason}`);
  }
}

export type Pull = { number: number; html_url: string; head: { sha: string } };
type Known = { entry: Entry; where: string; pull?: Pull };

/**
 * Finds a project on the list, or in an open pull request for it. When it is in
 * neither, `others` has every entry of both.
 */
export function findEntry(
  api: Api,
  repo: string,
  name: string,
): { known: Known; others?: undefined } | { known?: undefined; others: Entry[] } {
  const others = readList(api, repo, 'main').entries;
  const listed = others.find((entry) => entry.name === name);
  if (listed) return { known: { entry: listed, where: `the list in ${repo}` } };
  for (const pull of mustHave<Pull[]>(api, `repos/${repo}/pulls?state=open&per_page=100`)) {
    const where = `in the open pull request ${pull.html_url}`;
    const { entries } = readList(api, repo, pull.head.sha, where);
    const entry = entries.find((one) => one.name === name);
    if (entry) return { known: { entry, where: `the list ${where}`, pull } };
    others.push(...entries);
  }
  return { others };
}

/** Adds the entry as the last line, and leaves every other character as it is. */
export function withEntry(text: string, entry: Entry): string {
  const fields = Object.entries(entry).map(([key, value]) => `"${key}": ${JSON.stringify(value)}`);
  const line = `\n    { ${fields.join(', ')} }`;
  const root = parseTree(text);
  const list = root && findNodeAtLocation(root, ['projects']);
  if (list === undefined) throw new Error(`${LIST} has no "projects".`);
  const last = list.children?.at(-1);
  if (last === undefined) {
    return `${text.slice(0, list.offset)}[${line}\n  ]${text.slice(list.offset + list.length)}`;
  }
  const end = last.offset + last.length;
  return `${text.slice(0, end)},${line}${text.slice(end)}`;
}

/** The lowest that nothing uses. */
export function freePorts(count: number, taken: number[]): number[] {
  const free: number[] = [];
  for (let port = PORTS.first; port <= PORTS.last && free.length < count; port += 1) {
    if (!taken.includes(port)) free.push(port);
  }
  if (free.length === count) return free;
  const left = free.length === 0 ? 'every one' : `every one but ${free.join(' and ')}`;
  throw new CheckFailed(
    `there are not enough free ports: of those from ${PORTS.first} to ${PORTS.last}, ${left} is in use.`,
  );
}
