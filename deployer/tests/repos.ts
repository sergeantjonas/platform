import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Entry } from '../src/list.ts';
import { versionOf } from './projects.ts';
import type { Fault } from './versions.ts';

/** Commits one file to a branch of a bare repo, which it makes when needed. */
export function commitFile(repo: string, branch: string, file: string, content: string): void {
  commitFiles(repo, branch, { [file]: content });
}

/** The same for all the files of a commit, by path. */
export function commitFiles(repo: string, branch: string, files: Record<string, string>): void {
  if (!existsSync(repo)) execFileSync('git', ['init', '--quiet', '--bare', repo]);
  const git = (args: string[], input = '') =>
    execFileSync('git', ['-C', repo, ...args], { input, encoding: 'utf8' }).trim();
  git(['read-tree', '--empty']);
  for (const [path, content] of Object.entries(files)) {
    const blob = git(['hash-object', '-w', '--stdin'], content);
    git(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`]);
  }
  const tree = git(['write-tree']);
  const who = ['-c', 'user.name=test', '-c', 'user.email=test@example.com'];
  const commit = git([...who, 'commit-tree', tree, '-m', 'change']);
  git(['update-ref', `refs/heads/${branch}`, commit]);
}

/** `more` is what else is in the repo with the list. */
export function writeList(repos: string, projects: object[], more: Record<string, string> = {}) {
  const list = { 'projects.json': JSON.stringify({ projects }) };
  commitFiles(join(repos, 'list.git'), 'main', { ...list, ...more });
}

/** What `platform deploy` will write, here by hand. */
export function writeDeploy(repos: string, entry: Entry, deployNumber: number, fault: Fault): void {
  const { commit, image } = versionOf(entry, deployNumber, fault);
  const digest = image.split('@')[1];
  const file = JSON.stringify({ format: 1, commit, digest, deployNumber, hold: null });
  commitFile(join(repos, `${entry.repo}.git`), 'deploy', 'deploy.json', file);
}
