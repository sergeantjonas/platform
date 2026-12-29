import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { putOnline, type World } from '../src/launch.ts';
import type { Api, SignIn } from '../src/lib/github.ts';
import { readProject } from '../src/lib/project.ts';
import { NotPublic } from '../src/lib/registry.ts';
import type { InUse } from '../src/lib/server.ts';
import type { Entry } from '../src/lib/server-list.ts';
import type { Answer } from '../src/lib/visit.ts';
import { git } from './github.ts';

type Pull = { number: number; branch: string; mergeable: boolean | null };
type Body = Record<string, unknown>;
type Policy = { id: number; name: string; type: string };
type Key = { id: number; title: string; key: string; read_only: boolean };

const PIPELINE = '.github/workflows/pipeline.yml';
const TEMPLATE = join(import.meta.dirname, '../../create/template');

export const hello: Entry = {
  name: 'hello',
  address: 'hello.vyoh.gg',
  repo: 'me/hello',
  port: 2100,
  audience: 'users',
};
const ENVIRONMENT = 'repos/me/notes/environments/deploy';
const listOf = (...entries: Entry[]) => `${JSON.stringify({ projects: entries }, null, 2)}\n`;

/**
 * For every test, a project called `notes` in a folder of its own, and what is
 * outside it: GitHub with the list of the server, the server, and the registry.
 * The repos are real ones for git, and the rest is what `state` says.
 */
export function standIn() {
  const start = process.cwd();
  const at = { folder: '' };
  const state = {
    isPrivate: false,
    isAdmin: true,
    defaultBranch: 'main',
    rulesets: [] as Body[],
    /** The environment `deploy`. Without a limit, every branch can use it. */
    environment: undefined as { isLimited: boolean; policies: Policy[] } | undefined,
    secrets: {} as Record<string, string>,
    keys: [] as Key[],
    alerts: false,
    scanning: 'disabled',
    deletesMerged: false,
    variables: {} as Record<string, string>,
    list: '',
    branches: {} as Record<string, string>,
    pulls: [] as Pull[],
    pipeline: { status: 'in_progress', conclusion: '' },
    /** What the registry says of the newest commit. */
    image: 'private' as 'private' | 'missing' | 'public',
    /** The files with a secret that are on main. */
    sealed: [] as string[],
    /** The server that was last asked what it has in use. */
    askedServer: '',
    inUse: { names: ['hello'], folders: ['hello'], databases: [], ports: [2100] } as InUse,
    answers: ['nothing here'] as Answer[],
    deployed: [] as string[],
    changes: 0,
    /** Stops right after this change, as when someone presses Ctrl+C. */
    stopAfter: Number.POSITIVE_INFINITY,
  };
  const signIn: SignIn = { login: 'me', rights: ['repo'], protocol: 'ssh' };
  const fresh = structuredClone({ state, signIn });
  vi.setConfig({ testTimeout: 60_000 });

  beforeEach(() => {
    Object.assign(state, structuredClone(fresh.state), { list: listOf(hello) });
    Object.assign(signIn, structuredClone(fresh.signIn));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    at.folder = mkdtempSync(join(tmpdir(), 'launch-'));
    // Git goes to this folder for everything on github.com.
    const settings = join(at.folder, 'gitconfig');
    const here = `file://${at.folder}/github.com/`;
    writeFileSync(
      settings,
      `[url "${here}"]\n  insteadOf = git@github.com:\n  insteadOf = https://github.com/\n[user]\n  name = test\n  email = test@example.com\n`,
    );
    process.env.GIT_CONFIG_GLOBAL = settings;
    newProject();
  });
  afterEach(() => {
    process.chdir(start);
    rmSync(at.folder, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  /** With what GitHub added to the rulesets of `hello` by itself, as read on 2026-12-29. */
  function asGitHubSays(ruleset: Body | undefined): Body | undefined {
    const more: Record<string, Body> = {
      pull_request: {
        allowed_merge_methods: ['merge', 'squash', 'rebase'],
        require_extra_approval_for_unattributed_changes: true,
        required_reviewers: [],
      },
      required_status_checks: { do_not_enforce_on_create: false },
    };
    const { rules, bypass_actors, ...rest } = ruleset ?? {};
    return (
      ruleset && {
        ...rest,
        rules: (rules as { type: string; parameters?: Body }[]).map((rule) =>
          rule.parameters
            ? { ...rule, parameters: { ...more[rule.type], ...rule.parameters } }
            : rule,
        ),
        // In another order than they were given.
        bypass_actors: (bypass_actors as Body[]).toReversed(),
      }
    );
  }

  /** A project with its first commit, as `@vyoh/create` leaves it. */
  function newProject(): void {
    const folder = join(at.folder, 'notes');
    mkdirSync(folder);
    process.chdir(folder);
    writeFileSync(
      'platform.jsonc',
      '{ "name": "notes", "address": "notes.vyoh.gg", "audience": "me" }',
    );
    const runtime = { name: 'node', version: '26.15.1' };
    writeFileSync(
      'package.json',
      JSON.stringify({ name: 'notes', description: 'Keeps notes.', devEngines: { runtime } }),
    );
    cpSync(join(TEMPLATE, PIPELINE), PIPELINE);
    git('.', 'init', '--quiet', '--initial-branch=main');
    git('.', 'add', '--all');
    git('.', 'commit', '--quiet', '--message', 'feat: start from the template');
  }

  const bare = () => join(at.folder, 'github.com/me/notes.git');
  function makeRepo(): void {
    git('.', 'init', '--quiet', '--bare', '--initial-branch=main', bare());
  }
  const pushed = () =>
    existsSync(bare()) ? git(bare(), 'branch', '--list', 'main') !== '' : false;
  const pullAt = (pull: Pull) => ({
    number: pull.number,
    html_url: `https://github.com/me/infra/pull/${pull.number}`,
    mergeable: pull.mergeable,
    head: { sha: pull.branch },
  });

  function answer(path: string): unknown {
    if (path === 'repos/me/notes') {
      return existsSync(bare())
        ? {
            private: state.isPrivate,
            default_branch: state.defaultBranch,
            permissions: { admin: state.isAdmin },
            ssh_url: 'git@github.com:me/notes.git',
            clone_url: 'https://github.com/me/notes.git',
            delete_branch_on_merge: state.deletesMerged,
            security_and_analysis: {
              secret_scanning: { status: state.scanning },
              secret_scanning_push_protection: { status: state.scanning },
            },
          }
        : undefined;
    }
    if (path === 'repos/me/notes/branches/main') {
      return pushed() ? { commit: { sha: git(bare(), 'rev-parse', 'main') } } : undefined;
    }
    if (path.startsWith('repos/me/notes/branches?')) {
      return git(bare(), 'branch', '--list').split('\n').filter(Boolean);
    }
    if (path === 'repos/me/notes/rulesets?per_page=100') {
      // GitHub says here nothing of what a ruleset holds.
      return state.rulesets.map(({ name, target, enforcement }, id) => ({
        ...{ id, name, target, enforcement },
      }));
    }
    if (path.startsWith('repos/me/notes/rulesets/')) {
      return asGitHubSays(state.rulesets[Number(path.split('/').at(-1))]);
    }
    if (path === `repos/me/notes/contents/${PIPELINE}?ref=main`) {
      const text = git(bare(), 'show', `main:${PIPELINE}`);
      return { content: Buffer.from(text).toString('base64') };
    }
    if (path === 'repos/me/notes/keys?per_page=100') return state.keys;
    if (path === ENVIRONMENT) {
      const limit = { protected_branches: false, custom_branch_policies: true };
      return (
        state.environment && {
          deployment_branch_policy: state.environment.isLimited ? limit : null,
        }
      );
    }
    if (path === `${ENVIRONMENT}/deployment-branch-policies?per_page=100`) {
      return state.environment && { branch_policies: state.environment.policies };
    }
    if (path.startsWith(`${ENVIRONMENT}/secrets/`)) {
      const name = path.split('/').at(-1) ?? '';
      return state.secrets[name] === undefined ? undefined : { name };
    }
    if (path === 'repos/me/notes/vulnerability-alerts') return state.alerts || undefined;
    if (path.startsWith('repos/me/notes/actions/variables/')) {
      const value = state.variables[path.split('/').at(-1) ?? ''];
      return value === undefined ? undefined : { value };
    }
    if (path.startsWith('repos/me/notes/actions/runs?')) {
      const run = { id: 7, html_url: 'https://github.com/me/notes/actions/runs/7' };
      return { workflow_runs: [{ ...run, ...state.pipeline }] };
    }
    if (path.startsWith('repos/me/infra/pulls?')) {
      const head = /&head=me:(.*)$/.exec(path)?.[1];
      return state.pulls.filter(({ branch }) => (head ?? branch) === branch).map(pullAt);
    }
    if (path.startsWith('repos/me/infra/contents/secrets/')) {
      const [, file = ''] = /contents\/(.*)\?ref=main$/.exec(path) ?? [];
      return state.sealed.includes(file) ? { content: '', sha: 'sealed' } : undefined;
    }
    if (path.startsWith('repos/me/infra/pulls/')) {
      const pull = state.pulls.find(({ number }) => path.endsWith(`/${number}`));
      return pull && pullAt(pull);
    }
    if (path.startsWith('repos/me/infra/contents/')) {
      const ref = path.split('?ref=')[1] ?? '';
      const text = ref.startsWith('main') ? state.list : state.branches[ref];
      return { content: Buffer.from(text ?? '').toString('base64'), sha: `blob of ${text}` };
    }
    if (path === 'repos/me/infra/git/ref/heads/main') return { object: { sha: 'main-sha' } };
    if (path.startsWith('repos/me/infra/git/ref/heads/')) {
      return state.branches[path.slice('repos/me/infra/git/ref/heads/'.length)];
    }
    if (path.startsWith('repos/you/')) return undefined;
    throw new Error(`The stand-in does not know GET ${path}.`);
  }

  function change(method: string, path: string, body: Body): unknown {
    if (method === 'DELETE') return remove(path);
    switch (`${method} ${path}`) {
      case 'POST user/repos':
        if (existsSync(bare())) throw new Error('GitHub says that it exists.');
        return makeRepo();
      case 'POST repos/me/notes/rulesets':
        if (!pushed()) throw new Error('These rules would refuse the first push.');
        return state.rulesets.push(body);
      case `PUT ${ENVIRONMENT}`:
        state.environment = { policies: [], ...state.environment, isLimited: true };
        return true;
      case `POST ${ENVIRONMENT}/deployment-branch-policies`:
        if (!state.environment?.isLimited) throw new Error('GitHub says 404.');
        return state.environment.policies.push({ id: 90, ...body } as Policy);
      case 'POST repos/me/notes/keys':
        return state.keys.push({ id: 80, ...body } as Key);
      case 'PUT repos/me/notes/vulnerability-alerts':
        state.alerts = true;
        return true;
      case 'PATCH repos/me/notes':
        if ('security_and_analysis' in body) state.scanning = 'enabled';
        if ('delete_branch_on_merge' in body) {
          state.deletesMerged = body.delete_branch_on_merge === true;
        }
        return true;
      case 'POST repos/me/notes/actions/variables':
      case 'PATCH repos/me/notes/actions/variables/DEPLOYS':
        state.variables[String(body.name)] = String(body.value);
        return true;
      case 'POST repos/me/infra/git/refs': {
        const branch = String(body.ref).slice('refs/heads/'.length);
        if (state.branches[branch] !== undefined) throw new Error('GitHub says that it exists.');
        state.branches[branch] = state.list;
        return true;
      }
      case 'PATCH repos/me/infra/git/refs/heads/launch/notes':
        state.branches['launch/notes'] = state.list;
        return true;
      case 'PUT repos/me/infra/contents/projects.json': {
        const branch = String(body.branch);
        if (body.sha !== `blob of ${state.branches[branch]}`) throw new Error('409');
        state.branches[branch] = Buffer.from(String(body.content), 'base64').toString('utf8');
        return true;
      }
      case 'POST repos/me/infra/pulls':
        return pullAt(propose(String(body.head)));
      default:
        throw new Error(`The stand-in does not know ${method} ${path}.`);
    }
  }

  function remove(path: string): true {
    const among = path.startsWith(`${ENVIRONMENT}/deployment-branch-policies/`)
      ? (state.environment?.policies ?? [])
      : path.startsWith('repos/me/notes/keys/')
        ? state.keys
        : [];
    const at = among.findIndex(({ id }) => path.endsWith(`/${id}`));
    if (at < 0) throw new Error(`The stand-in has nothing at ${path} to remove.`);
    among.splice(at, 1);
    return true;
  }

  /** Opens a pull request in the repo with the list. With entries, those are what it adds. */
  function propose(branch: string, ...entries: Entry[]): Pull {
    if (entries.length > 0) state.branches[branch] = listOf(hello, ...entries);
    const pull: Pull = { number: state.pulls.length + 5, branch, mergeable: null };
    state.pulls.push(pull);
    return pull;
  }

  const api: Api = <T>(path: string, wanted?: Parameters<Api>[1]) => {
    if (wanted === undefined) return structuredClone(answer(path)) as T | undefined;
    const result = change(wanted.method, path, (wanted.body ?? {}) as Body);
    countChange();
    return result as T;
  };
  function countChange(): void {
    state.changes += 1;
    if (state.changes === state.stopAfter) throw new Error('stopped');
  }

  const world: World = {
    signIn,
    api,
    keepSecret: (repo, environment, name, value) => {
      if (`repos/${repo}/environments/${environment}` !== ENVIRONMENT || !state.environment) {
        throw new Error(`The stand-in has no environment ${environment} in ${repo}.`);
      }
      // GitHub gives it to every branch that the environment is open to.
      expect(state.environment).toMatchObject({
        isLimited: true,
        policies: [{ name: 'main', type: 'branch' }],
      });
      state.secrets[name] = value;
      countChange();
    },
    askServer: (server) => {
      state.askedServer = server;
      return state.inUse;
    },
    visit: async () => (state.answers.length > 1 ? state.answers.shift() : state.answers[0]) ?? '…',
    findDigest: async () => {
      if (state.image === 'private') throw new NotPublic('It is private.');
      return state.image === 'public' ? 'sha256:…' : undefined;
    },
    deployCommit: async (commit) => {
      state.deployed.push(commit);
    },
    times: { untilKnown: 1_000, betweenLooks: 1 },
  } as World;

  return {
    state,
    signIn,
    world,
    makeRepo,
    propose,
    newProject: () => {
      process.chdir(at.folder);
      rmSync('notes', { recursive: true });
      rmSync('github.com', { recursive: true, force: true });
      newProject();
    },
    launch: (server?: string) => putOnline(readProject(), world, server),
    /** What happens in between: someone merges the pull request, and the pipeline is done. */
    byHand(): void {
      const pull = state.pulls.pop();
      if (pull) state.list = state.branches[pull.branch] ?? '';
      state.pipeline = { status: 'completed', conclusion: 'success' };
      state.image = 'public';
      state.answers = ['nothing here', 'not running'];
    },
    /** Everything it printed since the last time this was asked. */
    said(): string {
      const calls = vi.mocked(console.log).mock.calls;
      return calls.splice(0).join('\n');
    },
  };
}
