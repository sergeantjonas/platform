import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';
import { type Deploy, type Wanted, writeDeploy } from '../src/lib/deploy-branch.ts';

type Changes = Partial<Parameters<typeof writeDeploy>[1]>;

/**
 * For every test, a bare repo that stands in for GitHub, and a clone of it that
 * stands in for the laptop. Both are in a temporary folder.
 */
export function standIn() {
  const at = { folder: '', github: '', clone: '' };
  // Every step starts git a few times, which takes long on a busy machine.
  vi.setConfig({ testTimeout: 30_000 });

  beforeEach(() => {
    // The settings of whoever runs this must not decide how git behaves.
    process.env.GIT_CONFIG_GLOBAL = '/dev/null';
    for (const role of ['AUTHOR', 'COMMITTER']) {
      process.env[`GIT_${role}_NAME`] = 'test';
      process.env[`GIT_${role}_EMAIL`] = 'test@example.com';
    }
    at.folder = mkdtempSync(join(tmpdir(), 'deploy-'));
    at.github = join(at.folder, 'github.git');
    git(at.folder, 'init', '--quiet', '--bare', '--initial-branch=main', at.github);
    at.clone = newClone('clone');
  });
  afterEach(() => rmSync(at.folder, { recursive: true, force: true }));

  function newClone(name: string): string {
    const directory = join(at.folder, name);
    git(at.folder, 'init', '--quiet', '--initial-branch=main', directory);
    git(directory, 'remote', 'add', 'origin', `file://${at.github}`);
    return directory;
  }

  const write = (wanted: Wanted, changes: Changes = {}) =>
    writeDeploy(wanted, {
      directory: at.clone,
      findDigest: async (commit) => digestOf(commit),
      ...changes,
    });

  return {
    at,
    newClone,
    /** As the pipeline does, with the digest from the job before it. */
    deploy: (commit: string, changes?: Changes, digest: string | undefined = digestOf(commit)) =>
      write({ form: 'checked out', commit, digest }, changes),
    /** As `launch` does. */
    first: (commit: string, changes?: Changes) => write({ form: 'first', commit }, changes),
    goBack: (commit: string, changes?: Changes) => write({ form: 'go back', commit }, changes),
    release: (changes?: Changes) => write({ form: 'release' }, changes),
    /** Puts a new commit on main on GitHub, as a merge does. */
    merge(from = at.clone): string {
      git(from, 'commit', '--quiet', '--allow-empty', '--message', 'merge');
      git(from, 'push', '--quiet', 'origin', 'main');
      return git(from, 'rev-parse', 'HEAD');
    },
    /** Commits one file to the deploy branch, as someone could do by hand. */
    commitByHand(file: string, content: string): void {
      const blob = feed(content, at.github, 'hash-object', '-w', '--stdin');
      const tree = feed(`100644 blob ${blob}\t${file}\n`, at.github, 'mktree');
      const commit = git(at.github, 'commit-tree', tree, '-p', 'deploy', '-m', 'by hand');
      git(at.github, 'update-ref', 'refs/heads/deploy', commit);
    },
    /** What the server would read now. */
    live(): Deploy | undefined {
      if (git(at.github, 'branch', '--list', 'deploy') === '') return undefined;
      return JSON.parse(git(at.github, 'show', 'deploy:deploy.json'));
    },
    liveText: () => git(at.github, 'show', 'deploy:deploy.json'),
  };
}

export const digestOf = (commit: string) => `sha256:${commit.padEnd(64, '0')}`;

export function git(directory: string, ...args: string[]): string {
  return feed('', directory, ...args);
}

/** The same, for a command that reads its input. */
function feed(input: string, directory: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: directory, encoding: 'utf8', input }).trim();
}
