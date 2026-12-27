import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach } from 'vitest';
import type { Api } from '../../packages/platform/src/lib/github.ts';
import { npmWith } from '../lib/npm.ts';
import type { World } from '../lib/pull.ts';

export const REPO = 'sergeantjonas/notes';
export const BOT = { id: 374073708, login: 'vyoh-updates[bot]' };
export const SOMEONE = { id: 1, login: 'someone' };
export const GITHUB = { id: 19864447, login: 'web-flow' };
/** When `verify` first started for the pull request. */
export const STARTED = '2026-12-20T12:00:00Z';
const NOW = Date.parse('2026-12-21T04:17:00Z');

type Files = Record<string, string | object>;
type Job = { conclusion: string | null; created_at: string; repo?: number };

/**
 * For every test, a repo on GitHub with a project on main, and what GitHub and npm
 * answer. A test changes one thing in it.
 */
export function standIn(project: Files) {
  const at = { folder: '', main: '', commit: '' };
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: at.folder, encoding: 'utf8', stdio: 'pipe' }).trim();

  const first = () => ({
    pull: {
      ...{ state: 'open', merged: false, created_at: '2026-12-20T11:59:00Z', user: BOT },
      head: { repo: { id: 7, full_name: REPO } },
      base: { ref: 'main', repo: { id: 7, full_name: REPO } },
    },
    /** Who made its commits, and what GitHub says of the signature. */
    maker: { author: BOT, committer: GITHUB, verified: true, reason: 'valid' },
    verify: [{ conclusion: 'success', created_at: STARTED }] as Job[],
    /** How many more runs there are than GitHub gives at once. */
    unread: 0,
    /** How many times it went to another branch. */
    moves: 0,
    main: { conclusion: 'success', head_sha: '' },
    /** Whether it has a deploy branch. */
    deploys: true,
    hold: null as { since: string } | null,
    /** What hello runs. */
    live: { '@vyoh/server': '0.5.0' },
    /** Runs when the newest main is asked for, which is near the end. */
    meanwhile: () => {},
  });
  const github = first();
  /** The answers of npm and others, by address. */
  const internet: Record<string, unknown> = {};

  function commit(files: Files): string {
    for (const [file, content] of Object.entries(files)) {
      const text = typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`;
      mkdirSync(dirname(join(at.folder, file)), { recursive: true });
      writeFileSync(join(at.folder, file), text);
    }
    git('add', '--all');
    git('commit', '--quiet', '--allow-empty', '--message', 'chore: update libraries');
    return git('rev-parse', 'HEAD');
  }

  beforeEach(() => {
    process.env.GIT_CONFIG_GLOBAL = '/dev/null';
    for (const role of ['AUTHOR', 'COMMITTER']) {
      process.env[`GIT_${role}_NAME`] = 'test';
      process.env[`GIT_${role}_EMAIL`] = 'test@example.com';
    }
    at.folder = mkdtempSync(join(tmpdir(), 'github-'));
    git('init', '--quiet', '--initial-branch=main');
    // As GitHub does.
    git('config', 'uploadpack.allowAnySHA1InWant', 'true');
    at.main = commit(project);
    Object.assign(github, first());
    for (const address of Object.keys(internet)) delete internet[address];
  });
  afterEach(() => rmSync(at.folder, { recursive: true, force: true }));

  const content = (value: object) => ({
    content: Buffer.from(JSON.stringify(value)).toString('base64'),
  });
  const run = (id: number, { created_at, repo = 7 }: Job) => ({
    head_repository: { id: repo },
    ...{ id, created_at, status: 'completed', html_url: `https://github.com/runs/${id}` },
  });
  const answers: [RegExp, (found: string[]) => unknown][] = [
    [/\/pulls\/20$/, () => ({ ...github.pull, head: { ...github.pull.head, sha: at.commit } })],
    [
      /\/commits\/\w{40}$/,
      () => ({
        ...{ author: github.maker.author, committer: github.maker.committer },
        commit: {
          author: { name: github.maker.author.login },
          verification: { verified: github.maker.verified, reason: github.maker.reason },
        },
      }),
    ],
    [
      /pipeline\.yml\/runs\?head_sha=/,
      () => ({
        total_count: github.verify.length + github.unread,
        workflow_runs: github.verify.map((job, id) => run(id, job)),
      }),
    ],
    [
      /\/actions\/runs\/(\d+)\/jobs/,
      ([, id]) => ({
        jobs: [{ name: 'verify', conclusion: github.verify[Number(id)]?.conclusion ?? null }],
      }),
    ],
    [
      /^graphql$/,
      () => ({
        data: {
          repository: { pullRequest: { timelineItems: { filteredCount: github.moves } } },
        },
      }),
    ],
    [
      /pipeline\.yml\/runs\?branch=main/,
      () => {
        github.meanwhile();
        const { conclusion, head_sha } = github.main;
        const job = { conclusion, created_at: STARTED };
        return {
          workflow_runs: [{ ...run(99, job), conclusion, head_sha: head_sha || at.main }],
        };
      },
    ],
    [
      /\/contents\/deploy\.json/,
      () => (github.deploys ? content({ format: 1, hold: github.hold }) : undefined),
    ],
    [/hello\/contents\/package\.json/, () => content({ dependencies: github.live })],
  ];
  const api = ((path) => {
    for (const [pattern, answer] of answers) {
      const found = pattern.exec(path);
      if (found) return answer(found);
    }
    throw new Error(`no answer for ${path}`);
  }) as Api;
  const ask = async (address: string) => internet[address];
  const world: World = {
    ...{ api, ask, npm: npmWith(ask), now: () => NOW },
    remote: () => `file://${at.folder}`,
  };

  return {
    ...{ at, git, github, internet, world },
    /** A new commit on main. */
    merge: () => {
      git('checkout', '--quiet', 'main');
      return commit({});
    },
    /** Pushes a commit to the pull request, on top of what it has. */
    push(files: Files): string {
      const has = at.commit !== '' && git('branch', '--list', 'update') !== '';
      git('checkout', '--quiet', ...(has ? ['update'] : ['-b', 'update', at.main]));
      at.commit = commit(files);
      git('update-ref', 'refs/pull/20/head', at.commit);
      return at.commit;
    },
    /** What npm says about versions of a library: when each came out, and more. */
    publish(name: string, versions: Record<string, string>, more: object = {}): void {
      const place = `https://registry.npmjs.org/${name.replace('/', '%2f')}`;
      internet[place] = { time: versions, versions };
      for (const version of Object.keys(versions)) {
        internet[`${place}/${version}`] = { version, ...more };
      }
    },
  };
}
