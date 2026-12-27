// One pull request, at one commit, with the commit of main that it builds on. All
// files come from git, so they are the ones of that commit, also when someone
// pushes in the meantime.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Api } from '../../packages/platform/src/lib/github.ts';
import { CheckFailed } from '../../packages/platform/src/lib/run.ts';
import { type Git, gitIn } from './git.ts';
import type { Npm } from './npm.ts';
import { splitLockfile } from './pnpm-block.ts';

export const MANIFEST = 'package.json';
export const LOCKFILE = 'pnpm-lock.yaml';
export const PIPELINE = 'repos/%/actions/workflows/pipeline.yml/runs';

/** What is not on this machine. */
export type World = {
  api: Api;
  npm: Npm;
  /** Reads JSON from an address. */
  ask: (address: string) => Promise<unknown>;
  /** Where git finds a repo. */
  remote: (repo: string) => string;
  now: () => number;
};

/** What GitHub says about it. */
export type Info = {
  state: string;
  merged: boolean;
  created_at: string;
  user: { id: number; login: string };
  head: { sha: string; repo: { id: number; full_name: string } | null };
  base: { ref: string; repo: { id: number; full_name: string } };
};

export type Run = {
  id: number;
  head_sha: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  html_url: string;
  head_repository: { id: number } | null;
};

export type Change = { path: string; kind: string; modes: [string, string] };

export type Pull = {
  repo: string;
  number: number;
  info: Info;
  /** The newest one of the pull request when this began. Everything is about this one. */
  commit: string;
  /** The branch that it is compared with: main, except to try something. */
  target: string;
  /** The newest commit of that branch. */
  newest: string;
  /** Where the pull request leaves it. */
  base: string;
  /** Its own commits. */
  commits: string[];
  changes: Change[];
  /** The package.json of every package, as main has them. */
  manifests: string[];
  git: Git;
  folder: string;
  /** A file in a commit. */
  read: (commit: string, path: string) => string;
};

/**
 * Fetches it into a folder of its own, which `close` removes. `against` takes the
 * place of main: a branch, or a commit when that branch is gone.
 */
export function openPull(
  world: World,
  name: string,
  number: number,
  against = 'main',
): { pull: Pull; close: () => void } {
  const info = world.api<Info>(`repos/${name}/pulls/${number}`);
  if (info === undefined) throw new CheckFailed(`${name} has no pull request ${number}.`);
  // As GitHub writes it, because rules depend on it, and GitHub also takes `Platform`.
  const repo = info.base.repo.full_name;
  const commit = info.head.sha;

  const folder = mkdtempSync(join(tmpdir(), 'judge-'));
  const close = () => rmSync(folder, { recursive: true, force: true });
  try {
    const git = gitIn(folder);
    git('init', '--quiet');
    git('remote', 'add', 'origin', world.remote(repo));
    const isCommit = /^[0-9a-f]{40}$/.test(against);
    const target = isCommit ? against : `refs/heads/${against}`;
    git(
      ...['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', commit],
      ...['+refs/heads/main:refs/main', `+${target}:refs/target`],
    );
    const [newest = ''] = git('rev-parse', 'refs/target').split('\n');
    const base = git('merge-base', newest, commit).trim();
    const read = (from: string, path: string) => git('show', `${from}:${path}`);
    const pull: Pull = {
      ...{ repo, number, info, commit, newest, base, git, folder, read, target: against },
      commits: git('rev-list', `${base}..${commit}`).split('\n').filter(Boolean),
      changes: readChanges(git('diff-tree', '-r', '-z', '--no-renames', base, commit)),
      manifests: findManifests(read(base, LOCKFILE)),
    };
    return { pull, close };
  } catch (error) {
    close();
    throw error;
  }
}

/** What moved while this looked at it. */
export function findMoves({ git, number, newest, commit, target }: Pull): string[] {
  const [branch, own] = [`refs/heads/${target}`, `refs/pull/${number}/head`];
  // git also gives every branch whose name only ends like that.
  const now = git('ls-remote', 'origin', branch, own).split('\n');
  const stays = target === newest || now.includes(`${newest}\t${branch}`);
  return [
    ...(now.includes(`${commit}\t${own}`) ? [] : ['Someone pushed to it in the meantime.']),
    ...(stays ? [] : [`${target} got a new commit in the meantime.`]),
  ];
}

/** The runs of the pipeline for its commit. */
export function readRuns({ repo, info, commit }: Pull, { api }: World): Run[] {
  const path = `${PIPELINE.replace('%', repo)}?head_sha=${commit}&event=pull_request&per_page=100`;
  const found = api<{ total_count: number; workflow_runs: Run[] }>(path);
  if (found === undefined) throw new CheckFailed(`${repo} has no pipeline.yml.`);
  if (found.total_count !== found.workflow_runs.length) {
    throw new CheckFailed(`the pipeline ran ${found.total_count} times for it, too many to read.`);
  }
  // Anyone can open a pull request from a fork with the same commit, and its run then
  // waits for an approval.
  return found.workflow_runs.filter((run) => run.head_repository?.id === info.base.repo.id);
}

function readChanges(raw: string): Change[] {
  const parts = raw.split('\0');
  const changes: Change[] = [];
  for (let at = 0; at + 1 < parts.length; at += 2) {
    const [from = '', to = '', , , kind = ''] = (parts[at] ?? '').slice(1).split(' ');
    changes.push({ path: parts[at + 1] ?? '', kind, modes: [from, to] });
  }
  return changes;
}

/** pnpm lists every package of the repo in the lockfile. */
function findManifests(lockfile: string): string[] {
  const [, list = ''] = /^importers:\n([\s\S]*?)^\S/m.exec(splitLockfile(lockfile).rest) ?? [];
  const folders = [...list.matchAll(/^ {2}(\S.*?):(?: \{\})?$/gm)].map(([, name = '']) =>
    name.replace(/^'(.*)'$/, '$1'),
  );
  if (!folders.includes('.')) throw new CheckFailed(`${LOCKFILE} on main lists no packages.`);
  return folders.map((folder) => (folder === '.' ? MANIFEST : `${folder}/${MANIFEST}`));
}
