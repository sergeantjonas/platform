import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test, vi } from 'vitest';
import { seal } from '../src/lib/age.ts';
import type { Api } from '../src/lib/github.ts';
import type { Project } from '../src/lib/project.ts';
import { readOpened } from '../src/lib/secrets.ts';
import { giveSecret } from '../src/secret.ts';

const VALUE = 'https://discord.com/api/webhooks/1/made-up';
const FILE = 'secrets/pulse/DISCORD.age';
const OWNER = `age1${'o'.repeat(58)}`;
const SERVER = `age1${'s'.repeat(58)}`;
const ARGUS = `age1${'a'.repeat(58)}`;

const project = {
  name: 'pulse',
  repo: 'https://github.com/me/pulse',
  needs: { memory: 256, cpus: 1, database: false, secrets: ['DISCORD'] },
  examples: { DISCORD: 'an example', EXAMPLE_SECRETS: 'true' },
} as unknown as Project;

/** The repo with the list, as GitHub's API shows it. */
const github = {
  branches: {} as Record<string, Record<string, string>>,
  pulls: [] as { head: string; title: string; html_url: string }[],
  /** The branches of pull requests that change the list. */
  proposed: [] as string[],
};
const said: string[] = [];

beforeEach(() => {
  const keys = JSON.stringify({ owner: OWNER, servers: { vyoh: SERVER, 'vyoh-argus': ARGUS } });
  const entry = {
    name: 'pulse',
    address: 'pulse.vyoh.gg',
    repo: 'Me/Pulse',
    port: 2101,
    audience: 'me',
  };
  const list = JSON.stringify({ projects: [entry] });
  github.branches = { main: { 'secrets/keys.json': keys, 'projects.json': list } };
  github.pulls = [];
  github.proposed = [];
  said.length = 0;
  for (const where of ['log', 'error'] as const) {
    vi.spyOn(console, where).mockImplementation((line) => said.push(line));
  }
  return () => vi.restoreAllMocks();
});

const api = ((path, change) => {
  const { pathname, searchParams } = new URL(path, 'https://api.github.com');
  const [, what = '', rest = ''] = /^\/repos\/me\/infra\/(\w+)\/?(.*)$/.exec(pathname) ?? [];
  // biome-ignore lint/suspicious/noExplicitAny: whatever the command sends.
  const body = (change?.body ?? {}) as any;
  if (what === 'contents' && !change) {
    const text = github.branches[searchParams.get('ref') ?? '']?.[rest];
    return text === undefined ? undefined : { content: btoa(text), sha: `sha of ${text}` };
  }
  if (what === 'contents') {
    const files = github.branches[body.branch];
    const before = files?.[rest];
    // GitHub refuses a change that does not name what it replaces.
    if (!files || body.sha !== (before && `sha of ${before}`)) throw new Error('409');
    files[rest] = atob(body.content);
    return {};
  }
  if (what === 'git' && !change) {
    const branch = rest.replace('ref/heads/', '');
    return github.branches[branch] && { object: { sha: branch } };
  }
  if (what === 'git') {
    const branch = (body.ref ?? rest).replace(/^refs\/heads\//, '');
    // As GitHub: one that is there cannot be made, and is only moved back by force.
    const isThere = github.branches[branch] !== undefined;
    if (isThere !== (change?.method === 'PATCH' && body.force === true)) throw new Error('422');
    github.branches[branch] = { ...github.branches[body.sha] };
    return {};
  }
  if (what === 'pulls' && !change) {
    const head = searchParams.get('head')?.replace('me:', '');
    if (head === undefined) {
      const html_url = 'https://github.com/me/infra/pull/9';
      return github.proposed.map((sha) => ({ number: 9, html_url, head: { sha } }));
    }
    return github.pulls.filter((pull) => pull.head === head);
  }
  if (what === 'pulls') {
    const html_url = `https://github.com/me/infra/pull/${github.pulls.length + 1}`;
    github.pulls.push({ ...body, html_url });
    return { html_url };
  }
  throw new Error(`Nothing answers ${path}.`);
}) as Api;

const give = (value: string, changes: Partial<Project> = {}, name = 'DISCORD') =>
  giveSecret({ ...project, ...changes }, name, {
    signIn: { login: 'me', rights: ['repo'], protocol: 'ssh' },
    api,
    askValue: async () => value,
    // Opened again below, to see what the server and the owner would read.
    seal: (text, recipients) => JSON.stringify({ text, recipients }),
  });

/** What is in the file on a branch, for this project or for another one. */
function open(branch: string, owner = { project: 'pulse', repo: 'me/pulse', name: 'DISCORD' }) {
  const { text } = JSON.parse(github.branches[branch]?.[FILE] ?? '{}');
  return readOpened(text, owner);
}

test('a value goes sealed into a pull request, and is shown nowhere', async () => {
  await give(VALUE);

  const branch = 'secret/pulse/DISCORD';
  expect(open(branch)).toEqual({ value: VALUE });
  const { recipients } = JSON.parse(github.branches[branch]?.[FILE] ?? '');
  expect(recipients).toEqual([SERVER, OWNER]);
  expect(github.branches.main).not.toHaveProperty([FILE]);
  expect(github.pulls).toMatchObject([
    { head: branch, base: 'main', title: 'feat: give the secret DISCORD of pulse' },
  ]);
  expect(said.join('\n')).toContain('https://github.com/me/infra/pull/1');
  expect(JSON.stringify([said, github.pulls])).not.toContain(VALUE);
});

test('a second value goes into the pull request that waits, and otherwise into a new one', async () => {
  await give('mistyped');
  await give(VALUE);
  expect(github.pulls).toHaveLength(1);
  expect(open('secret/pulse/DISCORD')).toEqual({ value: VALUE });

  // Merged. The branch is still there, with something that never got to main.
  github.branches.main = { ...github.branches['secret/pulse/DISCORD'] };
  github.branches['secret/pulse/DISCORD'] = { 'left-behind.txt': 'of a run that was stopped' };
  github.pulls = [];
  await give('a new one');
  expect(open('main')).toEqual({ value: VALUE });
  expect(open('secret/pulse/DISCORD')).toEqual({ value: 'a new one' });
  expect(github.branches['secret/pulse/DISCORD']).not.toHaveProperty(['left-behind.txt']);
  expect(github.pulls).toMatchObject([{ title: 'feat: change the secret DISCORD of pulse' }]);
});

test('a value is sealed for the server that the project is on', async () => {
  const branch = 'secret/pulse/DISCORD';
  const recipients = () => JSON.parse(github.branches[branch]?.[FILE] ?? '{}').recipients;
  const { 'projects.json': list = '' } = github.branches.main ?? {};
  const moved = list.replace('"port"', '"server":"vyoh-argus","port"');
  github.branches.main = { ...github.branches.main, 'projects.json': moved };
  await give(VALUE);
  expect(recipients()).toEqual([ARGUS, OWNER]);

  // Its entry waits for a merge.
  const empty = JSON.stringify({ projects: [] });
  github.branches.main['projects.json'] = empty;
  github.branches['launch/pulse'] = { 'projects.json': moved };
  github.proposed = ['launch/pulse'];
  await give(VALUE);
  expect(recipients()).toEqual([ARGUS, OWNER]);

  // Without an entry nobody knows the server.
  github.proposed = [];
  await expect(give('another')).rejects.toThrow(
    /^pulse is not on the list.*`pnpm platform launch` first, with `--server <name>`/,
  );
});

test('only the project that it was sealed for gets it', async () => {
  await give(VALUE);
  const others = [
    [{ project: 'other', repo: 'me/pulse', name: 'DISCORD' }, 'was sealed for another project'],
    [{ project: 'pulse', repo: 'me/pulse', name: 'OTHER' }, 'or under another name'],
    [{ project: 'pulse', repo: 'me/other', name: 'DISCORD' }, 'was sealed for another repo'],
  ] as const;
  for (const [owner, fault] of others) {
    const opened = open('secret/pulse/DISCORD', owner);
    expect(opened.fault).toContain(fault);
    expect(JSON.stringify(opened)).not.toContain(VALUE);
  }
  // GitHub does not tell names apart by their capitals.
  const owner = { project: 'pulse', repo: 'Me/Pulse', name: 'DISCORD' };
  expect(open('secret/pulse/DISCORD', owner)).toEqual({ value: VALUE });
  for (const text of [VALUE, `"${VALUE}"`, 'null', `{"value":"${VALUE}"}`]) {
    expect(readOpened(text, owner)).toEqual({ fault: 'was not sealed by `platform secret`' });
  }
});

test.each([
  ['', 'it is empty'],
  ['an example', 'that is the example from platform.jsonc'],
  ['a\u001b[31mb', 'it has an invisible character'],
  ['x'.repeat(32_001), 'it is longer than 32 kB'],
])('a value that cannot be right is not sent (%#)', async (value, reason) => {
  const { message } = await give(value).then(
    () => new Error('It was sent.'),
    (error) => error,
  );
  expect(message).toContain(reason);
  if (value !== '') expect(message).not.toContain(value);
  expect(Object.keys(github.branches)).toEqual(['main']);
});

test('what is wrong is said before the value is asked for', async () => {
  const none = { needs: { ...project.needs, secrets: [] } };
  await expect(give(VALUE, none)).rejects.toThrow('It names none. Add it under "secrets" first');
  await expect(give(VALUE, {}, VALUE)).rejects.toThrow(/^(?!.*made-up).*It names DISCORD/);
  await expect(give(VALUE, { repo: 'https://github.com/me/fork' })).rejects.toThrow(
    'the list in me/infra has pulse from Me/Pulse, and this folder is me/fork',
  );
  const { 'projects.json': list = '' } = github.branches.main ?? {};
  const keys = (text: string) => ({ 'projects.json': list, 'secrets/keys.json': text });
  github.branches.main = keys(JSON.stringify({ owner: OWNER, servers: {} }));
  await expect(give(VALUE)).rejects.toThrow('has no key of vyoh');
  github.branches.main = keys('{ "owner": "AGE-SECRET-KEY-1" }');
  await expect(give(VALUE)).rejects.toThrow('it is not a public key of age');
  github.branches.main = { 'projects.json': list };
  await expect(give(VALUE)).rejects.toThrow('me/infra has no secrets/keys.json');
});

test('age gets the value as its input, where no list of processes has it', ({ onTestFinished }) => {
  const bin = mkdtempSync(join(tmpdir(), 'age-'));
  vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(bin, { recursive: true });
  });
  writeFileSync(join(bin, 'age'), '#!/bin/sh\necho "$*"\ncat\n', { mode: 0o755 });
  expect(seal(VALUE, [SERVER, OWNER])).toBe(
    `--armor --recipient ${SERVER} --recipient ${OWNER}\n${VALUE}`,
  );
});
