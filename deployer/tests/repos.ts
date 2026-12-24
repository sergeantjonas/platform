import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Entry } from '../src/list.ts';
import { versionOf } from './projects.ts';
import type { Fault } from './versions.ts';

/** Commits one file to a branch of a bare repo, which it makes when needed. */
export function commitFile(repo: string, branch: string, file: string, content: string): void {
  if (!existsSync(repo)) execFileSync('git', ['init', '--quiet', '--bare', repo]);
  const git = (args: string[], input = '') =>
    execFileSync('git', ['-C', repo, ...args], { input, encoding: 'utf8' }).trim();
  const blob = git(['hash-object', '-w', '--stdin'], content);
  const tree = git(['mktree'], `100644 blob ${blob}\t${file}\n`);
  const who = ['-c', 'user.name=test', '-c', 'user.email=test@example.com'];
  const commit = git([...who, 'commit-tree', tree, '-m', file]);
  git(['update-ref', `refs/heads/${branch}`, commit]);
}

export function writeList(repos: string, projects: Entry[]): void {
  commitFile(join(repos, 'list.git'), 'main', 'projects.json', JSON.stringify({ projects }));
}

/** What `platform deploy` will write, here by hand. */
export function writeDeploy(repos: string, entry: Entry, deployNumber: number, fault: Fault): void {
  const { commit, image } = versionOf(entry, deployNumber, fault);
  const digest = image.split('@')[1];
  const file = JSON.stringify({ format: 1, commit, digest, deployNumber, hold: null });
  commitFile(join(repos, `${entry.repo}.git`), 'deploy', 'deploy.json', file);
}
