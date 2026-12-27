import { chmodSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { judge } from '../lib/judge.ts';
import { REPO, SOMEONE, standIn } from './judge-world.ts';

// One pull request that may be merged, and then one thing wrong with it at a time.
// How the lockfile is made again is tested in lockfile.test.ts.

const checksum = (digit: string) => `+sha512.${digit.repeat(128)}`;
const root = {
  name: 'notes',
  packageManager: `pnpm@11.29.0${checksum('a')}`,
  devEngines: { runtime: { name: 'node', version: '26.15.0', onFail: 'download' } },
  scripts: { verify: 'platform verify' },
  devDependencies: { vite: '8.4.5' },
};
const api = {
  name: 'api',
  dependencies: {
    '@vyoh/server': '0.4.0',
    'drizzle-orm': '1.0.0-rc.5',
    fastify: '5.12.9',
    'class-variance-authority': '0.7.1',
  },
};
const LOCKFILE = "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n\n  packages/api:\n\npackages:\n";
const { at, git, github, internet, world, merge, push, publish } = standIn({
  'package.json': root,
  'packages/api/package.json': api,
  'packages/api/fixture/package.json': { name: 'fixture' },
  'pnpm-lock.yaml': LOCKFILE,
  'src/main.ts': 'start();\n',
});

const newRoot = {
  ...root,
  packageManager: `pnpm@11.29.1${checksum('b')}`,
  devEngines: { runtime: { ...root.devEngines.runtime, version: '26.15.1' } },
  devDependencies: { vite: '8.4.6' },
};
const withApi = (changes: Record<string, string>) => ({
  ...api,
  dependencies: { ...api.dependencies, ...changes },
});
const update = {
  'package.json': newRoot,
  'packages/api/package.json': withApi({ fastify: '5.13.0' }),
  'pnpm-lock.yaml': `${LOCKFILE}# made again\n`,
};

const OLD = '2026-12-01T00:00:00Z';
beforeEach(() => {
  publish('vite', { '8.4.4': OLD, '8.4.6': OLD, '8.4.7-beta.1': OLD, '9.0.0': OLD });
  publish('fastify', { '5.13.0': OLD, '5.13.1': '2026-12-19T00:00:00Z' });
  publish('class-variance-authority', { '0.7.2': OLD, '0.8.0': OLD });
  const integrity = `sha512-${Buffer.from('b'.repeat(128), 'hex').toString('base64')}`;
  publish('pnpm', { '11.29.1': OLD }, { dist: { integrity } });
  publish('@vyoh/server', { '0.5.0': OLD }, { peerDependencies: { 'drizzle-orm': '1.0.0-rc.6' } });
  internet['https://nodejs.org/dist/index.json'] = [{ version: 'v26.15.1', date: '2026-12-10' }];
  internet['https://hello.vyoh.gg/health'] = { commit: '1'.repeat(40) };
  push(update);
});

const lockfile = async () => [];
/** What is wrong, by rule. */
async function problems(repo = REPO) {
  const { findings, yes } = await judge(world, repo, 20, { lockfile });
  const wrong = findings.filter(({ problems }) => problems.length > 0);
  expect(yes).toBe(wrong.length === 0);
  return Object.fromEntries(wrong.map(({ about, problems }) => [about, problems.join('\n')]));
}
/** The pull request again, with another commit in the place of its own. */
function pushInstead(files: Parameters<typeof push>[0]) {
  git('checkout', '--quiet', 'main');
  git('branch', '-D', 'update');
  push(files);
}

test('a small update of libraries, Node and pnpm may be merged, and the commit is named', async () => {
  const verdict = await judge(world, REPO, 20, { lockfile });
  expect(verdict.findings.flatMap(({ problems }) => problems)).toEqual([]);
  expect(verdict).toMatchObject({ yes: true, commit: at.commit });
  expect(verdict.raises.map(({ name }) => name)).toEqual(['pnpm', 'node', 'vite', 'fastify']);
});

test('our own packages may take any step, together with the Drizzle that they ask for', async () => {
  pushInstead({
    'packages/api/package.json': withApi({ '@vyoh/server': '0.5.0', 'drizzle-orm': '1.0.0-rc.6' }),
  });
  expect(await problems()).toEqual({});
});

type Case = [what: string, arrange: () => void, rule: string, says: string];
const cases: Case[] = [
  // Who made it.
  [
    'someone else opened it',
    () => Object.assign(github.pull, { user: SOMEONE }),
    'Who made it',
    'someone opened it, and not vyoh-updates.',
  ],
  [
    'it has a second commit',
    () => push({}),
    'Who made it',
    'It has 2 commits, and the bot makes one.',
  ],
  [
    'its commit is by someone else',
    () => Object.assign(github.maker, { author: SOMEONE }),
    'Who made it',
    'is by someone, and not by vyoh-updates.',
  ],
  [
    'its commit only says that it is by the bot',
    () => Object.assign(github.maker, { verified: false }),
    'Who made it',
    'says that it is by vyoh-updates, but GitHub did not sign it.',
  ],
  [
    'its commit is signed with the key of someone else',
    () => Object.assign(github.maker, { committer: SOMEONE }),
    'Who made it',
    'but GitHub did not sign it.',
  ],
  [
    'GitHub cannot check the signature on its commit',
    () => Object.assign(github.maker, { reason: 'gpgverify_unavailable' }),
    'Who made it',
    'but GitHub did not sign it.',
  ],
  [
    'it comes from a fork',
    () => Object.assign(github.pull.head, { repo: { id: 8, full_name: 'someone/notes' } }),
    'Who made it',
    'It comes from another repo, someone/notes.',
  ],
  [
    'it goes to another branch',
    () => Object.assign(github.pull.base, { ref: 'next' }),
    'Who made it',
    'It goes to next, and not to main.',
  ],

  // verify and main.
  [
    'verify is red',
    () => github.verify.push({ conclusion: 'failure', created_at: '2026-12-20T13:00:00Z' }),
    'verify and main',
    '`verify` is red: https://github.com/runs/1',
  ],
  [
    'verify is still busy',
    () => Object.assign(github.verify[0] ?? {}, { conclusion: null }),
    'verify and main',
    '`verify` has not ended',
  ],
  [
    'verify was stopped',
    () => Object.assign(github.verify[0] ?? {}, { conclusion: 'cancelled' }),
    'verify and main',
    '`verify` ended as "cancelled"',
  ],
  [
    'verify ran more often than GitHub gives at once',
    () => Object.assign(github, { unread: 1 }),
    'verify and main',
    'This could not be found out: the pipeline ran 2 times for it, too many to read.',
  ],
  [
    'verify only ran for another pull request with the same commit',
    () => Object.assign(github.verify[0] ?? {}, { created_at: '2026-12-20T11:00:00Z' }),
    'verify and main',
    '`verify` did not run for its newest commit.',
  ],
  [
    'it went to another branch when verify ran',
    () => Object.assign(github, { moves: 1 }),
    'verify and main',
    'It went to another branch before.',
  ],
  [
    'it misses the newest main',
    () => Object.assign(github.main, { head_sha: merge() }),
    'verify and main',
    'It misses the newest commit of main.',
  ],

  // Files.
  [
    'a source file changes',
    () => pushInstead({ ...update, 'src/main.ts': 'stop();\n' }),
    'Files',
    'It also changes src/main.ts.',
  ],
  [
    'a package.json changes that is no package of the repo',
    () => pushInstead({ ...update, 'packages/api/fixture/package.json': { name: 'other' } }),
    'Files',
    'It also changes packages/api/fixture/package.json.',
  ],
  [
    'the lockfile can be started as a program',
    () => {
      chmodSync(join(at.folder, 'pnpm-lock.yaml'), 0o755);
      push({});
    },
    'Files',
    'pnpm-lock.yaml is removed, or is another kind of file now.',
  ],
  [
    'a package.json becomes a link',
    () => {
      git('checkout', '--quiet', 'main');
      git('branch', '-D', 'update');
      rmSync(join(at.folder, 'package.json'));
      symlinkSync('packages/api/package.json', join(at.folder, 'package.json'));
      git('checkout', '--quiet', '-b', 'update');
      push({});
    },
    'Files',
    'package.json is removed, or is another kind of file now.',
  ],

  // Fields.
  [
    'a script changes',
    () => pushInstead({ 'package.json': { ...newRoot, scripts: { verify: 'true' } } }),
    'Fields',
    'package.json changes scripts.verify.',
  ],
  [
    'a field changes that looks harmless',
    () =>
      pushInstead({
        'package.json': {
          ...newRoot,
          devEngines: { runtime: { ...newRoot.devEngines.runtime, onFail: 'ignore' } },
        },
      }),
    'Fields',
    'package.json changes devEngines.runtime.onFail.',
  ],
  [
    'a library comes in',
    () => pushInstead({ 'packages/api/package.json': withApi({ 'left-pad': '1.3.0' }) }),
    'Fields',
    'packages/api/package.json gets dependencies.left-pad, which is new.',
  ],
  [
    'another library takes the name of one that was there',
    () => pushInstead({ 'packages/api/package.json': withApi({ fastify: 'npm:left-pad@1.3.0' }) }),
    'Fields',
    'names fastify as "npm:left-pad@1.3.0", which is not one exact version.',
  ],
  [
    'the name of a library is none',
    () => {
      const odd = (version: string) => ({ ...root, devDependencies: { 'a\n::error::b': version } });
      git('checkout', '--quiet', 'main');
      git('branch', '-D', 'update');
      at.main = push({ 'package.json': odd('1.0.0') });
      git('branch', '-f', 'main', at.main);
      push({ 'package.json': odd('1.0.1') });
    },
    'Fields',
    'package.json names a??error?b, which is no library on npm.',
  ],
  [
    'a version becomes a range',
    () => pushInstead({ 'packages/api/package.json': withApi({ fastify: '^5.13.0' }) }),
    'Fields',
    'names fastify as "^5.13.0", which is not one exact version.',
  ],
  [
    'a field is there twice, and programs can disagree on which one counts',
    () => {
      const text = `${JSON.stringify(newRoot, null, 2)}\n`;
      pushInstead({ 'package.json': text.replace('{', '{\n  "scripts": { "verify": "true" },') });
    },
    'Fields',
    'package.json is also written differently in places where no version changes.',
  ],

  // Versions.
  [
    'a version goes down',
    () => pushInstead({ 'package.json': { ...root, devDependencies: { vite: '8.4.4' } } }),
    'Versions',
    'vite goes from 8.4.5 to 8.4.4, which is not higher.',
  ],
  [
    'a library takes a large step',
    () => pushInstead({ 'package.json': { ...root, devDependencies: { vite: '9.0.0' } } }),
    'Versions',
    'vite goes from 8.4.5 to 9.0.0, which is a large step.',
  ],
  [
    'the middle number goes up below 1.0',
    () =>
      pushInstead({
        'packages/api/package.json': withApi({ 'class-variance-authority': '0.8.0' }),
      }),
    'Versions',
    'class-variance-authority goes from 0.7.1 to 0.8.0, which is a large step.',
  ],
  [
    'a version is younger than three days',
    () => pushInstead({ 'packages/api/package.json': withApi({ fastify: '5.13.1' }) }),
    'Versions',
    'fastify 5.13.1 came out 2.2 days ago, and has to be 3 days old.',
  ],
  [
    'it takes a test version',
    () => pushInstead({ 'package.json': { ...root, devDependencies: { vite: '8.4.7-beta.1' } } }),
    'Versions',
    'vite 8.4.7-beta.1 is a test version.',
  ],
  [
    'npm does not have the version',
    () => pushInstead({ 'package.json': { ...root, devDependencies: { vite: '8.4.99' } } }),
    'Versions',
    'This could not be found out: npm has no vite 8.4.99.',
  ],
  [
    'pnpm has another checksum than on npm',
    () =>
      pushInstead({
        'package.json': { ...root, packageManager: `pnpm@11.29.1${checksum('c')}` },
      }),
    'Versions',
    'The checksum of pnpm 11.29.1 is not the one that npm has.',
  ],
  [
    'Drizzle changes alone',
    () => pushInstead({ 'packages/api/package.json': withApi({ 'drizzle-orm': '1.0.0-rc.6' }) }),
    'Versions',
    'drizzle-orm only changes together with @vyoh/server.',
  ],
  [
    'Drizzle goes to another version than our package asks for',
    () =>
      pushInstead({
        'packages/api/package.json': withApi({
          '@vyoh/server': '0.5.0',
          'drizzle-orm': '1.0.0-rc.7',
        }),
      }),
    'Versions',
    'drizzle-orm goes to 1.0.0-rc.7, and @vyoh/server 0.5.0 works with 1.0.0-rc.6.',
  ],
  [
    'our own package goes down',
    () => pushInstead({ 'packages/api/package.json': withApi({ '@vyoh/server': '0.3.0' }) }),
    'Versions',
    '@vyoh/server goes from 0.4.0 to 0.3.0, which is not higher.',
  ],
  [
    'our own package is not live in hello yet',
    () => {
      github.live['@vyoh/server'] = '0.4.0';
      pushInstead({ 'packages/api/package.json': withApi({ '@vyoh/server': '0.5.0' }) });
    },
    'Versions',
    '@vyoh/server 0.5.0 is not live in hello, which runs 0.4.0.',
  ],
  [
    'only the lockfile changes',
    () => pushInstead({ 'pnpm-lock.yaml': `${LOCKFILE}# from nothing\n` }),
    'Versions',
    'Only the lockfile changes, as in the monthly pull request.',
  ],

  // The newest main.
  [
    'the newest run on main is red',
    () => Object.assign(github.main, { conclusion: 'failure' }),
    'The newest main',
    'The newest run on main is not green: https://github.com/runs/99',
  ],
  [
    'the newest commit of main has no run yet',
    () => Object.assign(github.main, { head_sha: '2'.repeat(40) }),
    'The newest main',
    'The pipeline has not run yet for',
  ],
  [
    'deploys are on hold',
    () => Object.assign(github, { hold: { since: '2026-12-19T00:00:00Z' } }),
    'The newest main',
    'Deploys are on hold',
  ],

  // Since then.
  [
    'someone pushes to it while it is judged',
    () => Object.assign(github, { meanwhile: () => push({}) }),
    'Since then',
    'Someone pushed to it in the meantime.',
  ],
  [
    'main gets a commit while it is judged',
    () => Object.assign(github, { meanwhile: merge }),
    'Since then',
    'main got a new commit in the meantime.',
  ],
  [
    'main gets a commit, and another branch with nearly its name stays',
    () => {
      git('update-ref', 'refs/heads/x/refs/heads/main', at.main);
      Object.assign(github, { meanwhile: merge });
    },
    'Since then',
    'main got a new commit in the meantime.',
  ],
];
test.each(cases)('no when %s', async (_, arrange, rule, says) => {
  arrange();
  const found = await problems();
  expect(found[rule]).toContain(says);
});

// As in Engram until its move.
test('without a deploy branch it is a no, and a red main still shows', async () => {
  Object.assign(github, { deploys: false });
  const unknown = `Whether deploys are on hold could not be found out: ${REPO} has no deploy.json on its deploy branch.`;
  expect(await problems()).toEqual({ 'The newest main': unknown });

  Object.assign(github.main, { conclusion: 'failure' });
  const red = 'The newest run on main is not green: https://github.com/runs/99';
  expect(await problems()).toEqual({ 'The newest main': `${red}\n${unknown}` });
});

test('a run for a fork with the same commit counts for nothing', async () => {
  github.verify.push({ conclusion: null, created_at: '2026-12-20T13:00:00Z', repo: 8 });
  expect(await problems()).toEqual({});
});

test('a try is compared with its own branch, and is never a yes', async () => {
  const base = push({ 'src/main.ts': 'stop();\n' });
  git('branch', 'trial', base);
  push({
    'packages/api/package.json': withApi({
      fastify: '5.13.0',
      'class-variance-authority': '0.7.2',
    }),
  });
  const about = async (against: string) => {
    const { findings, yes } = await judge(world, REPO, 20, { lockfile, against });
    const wrong = findings.filter(({ problems }) => problems.length > 0);
    return { yes, wrong: wrong.flatMap(({ problems }) => problems) };
  };
  // Without this, what the branch has would reach main unseen.
  for (const against of ['trial', base]) {
    const wrong = [`It goes to main, and was compared with ${against}.`];
    expect(await about(against)).toEqual({ yes: false, wrong });
  }
  github.pull.base.ref = 'trial';
  expect((await about('trial')).wrong).toEqual(['It goes to trial, and not to main.']);
});

test('what GitHub does not answer counts as wrong', async () => {
  const silent = {
    ...world,
    api: ((path) => {
      if (path.endsWith('/pulls/20')) return world.api(path);
      throw new Error('GitHub is away.');
    }) as typeof world.api,
  };
  const { findings, yes } = await judge(silent, REPO, 20, { lockfile });
  expect(yes).toBe(false);
  for (const about of ['Who made it', 'verify and main', 'The newest main']) {
    const { problems } = findings.find((finding) => finding.about === about) ?? {};
    expect(problems).toEqual(['This could not be found out: GitHub is away.']);
  }
});

test('the lockfile is not made again from a package.json with other changes', async () => {
  pushInstead({ 'package.json': { ...newRoot, scripts: { verify: 'true' } } });
  const never = async () => {
    throw new Error('it was made again');
  };
  const { findings } = await judge(world, REPO, 20, { lockfile: never });
  const { problems } = findings.find(({ about }) => about === 'Lockfile') ?? {};
  expect(problems?.[0]).toContain('It was not made again');
});

test('in platform nothing merges by itself, and a range may be raised', async () => {
  // Drizzle and our own packages have no rules of their own there.
  const manifest = { name: 'api', dependencies: { fastify: '^5.12.9' } };
  git('checkout', '--quiet', 'main');
  git('branch', '-D', 'update');
  at.main = push({ 'packages/api/package.json': manifest });
  git('branch', '-f', 'main', at.main);
  push({
    ...{ 'packages/api/package.json': { ...manifest, dependencies: { fastify: '^5.13.0' } } },
    'pnpm-lock.yaml': `${LOCKFILE}# made again\n`,
  });
  github.pull.base.repo.full_name = 'sergeantjonas/platform';
  expect(await problems('sergeantjonas/Platform')).toEqual({
    'Which repo': expect.stringContaining('Nothing merges by itself in platform'),
  });
});
