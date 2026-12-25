// The list of projects that the server follows. It is one file in a repo of its
// own, and one mistake in it makes the server refuse all of it.

import { findNodeAtLocation, parseTree } from 'jsonc-parser';
import * as z from 'zod';
import type { Api } from './github.ts';
import { CheckFailed } from './run.ts';

export const LIST = 'projects.json';
// Kept free on the server for these projects.
const PORTS = { first: 2100, last: 2199 };

// Only what is needed to read it. The deployer checks the rest.
const listSchema = z.object({
  projects: z.array(
    z.object({
      name: z.string(),
      address: z.string(),
      /** On GitHub: `<owner>/<name>`. */
      repo: z.string(),
      port: z.number(),
      audience: z.string(),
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

export function freePort(taken: number[]): number {
  for (let port = PORTS.first; port <= PORTS.last; port += 1) {
    if (!taken.includes(port)) return port;
  }
  throw new CheckFailed(`every port from ${PORTS.first} to ${PORTS.last} is in use.`);
}
