// Loaded into a command before it starts, with `node --import`. It answers what
// the command asks GitHub, from the folder with projects in OWNERS. A project
// that is not in there does not exist for the command, or is private.

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const { OWNERS = '', GITHUB = 'answers' } = process.env;
const asked = new Map<string, number>();

globalThis.fetch = async (address) => {
  const { hostname, pathname } = new URL(String(address));
  if (GITHUB === 'is away') {
    throw new TypeError('fetch failed', { cause: new Error(`getaddrinfo ENOTFOUND ${hostname}`) });
  }
  if (GITHUB === 'is busy at first') {
    const before = asked.get(pathname);
    asked.set(pathname, before ?? Date.now());
    if (before === undefined)
      return new Response('', { status: 429, headers: { 'retry-after': '2' } });
    // Sooner than asked. An error would only make the command try again.
    if (Date.now() - before < 1_900) return new Response('', { status: 404 });
  }
  const [, account, name = '', commit = '', file] = pathname.split('/');
  if (account !== 'me') throw new Error(`The test has no answer for ${address}.`);
  if (hostname === 'github.com') {
    const newest = git(name.replace(/\.git$/, ''), 'rev-parse', 'HEAD')?.trim();
    if (newest === undefined) return new Response('Repository not found.', { status: 401 });
    return new Response(`001e# service=git-upload-pack\n00000159${newest} HEAD\0multi_ack`);
  }
  const text = git(name, 'show', `${commit}:${file}`);
  return new Response(text ?? '404: Not Found', { status: text === undefined ? 404 : 200 });
};

function git(project: string, ...args: string[]): string | undefined {
  const cwd = join(OWNERS, project);
  const { status, stdout } = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return status === 0 ? stdout : undefined;
}
