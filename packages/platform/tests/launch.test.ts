import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { parseList } from '../../../deployer/src/list.ts';
import { freePorts, withEntry } from '../src/lib/server-list.ts';
import { git } from './github.ts';
import { hello, standIn } from './launch-world.ts';

const { state, signIn, world, makeRepo, propose, newProject, launch, byHand, said } = standIn();

const notes = {
  name: 'notes',
  address: 'notes.vyoh.gg',
  repo: 'me/notes',
  port: 2101,
  audience: 'me',
};

test('two runs, with the work of a person in between, put a project online', async () => {
  await launch();
  expect(said()).toMatch(
    /1\. Merge https:\/\/github\.com\/me\/infra\/pull\/5\..*\n2\. Wait until the pipeline has uploaded the image: .*runs\/7\n3\. Run `pnpm platform launch` again/,
  );
  expect(state.rulesets.map(({ name }) => name)).toEqual([
    ...['main', 'deploy', 'main-writers', 'deploy-writers'],
  ]);
  expect(state).toMatchObject({ alerts: true, scanning: 'enabled', deletesMerged: true });
  expect(state).toMatchObject({ variables: {}, deployed: [] });
  // As in a clone.
  expect(git('.', 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')).toBe('origin/main');
  // The deployer refuses all of a list with one mistake.
  expect(parseList(state.branches['launch/notes'] ?? '')).toEqual([hello, notes]);

  byHand();
  await launch();
  expect(state.variables).toEqual({ DEPLOYS: 'on' });
  expect(state.deployed).toEqual([git('.', 'rev-parse', 'main')]);
  expect(said()).toContain('It is not on https://status.vyoh.gg');
});

test('a run that is stopped after any change goes on where it was', async () => {
  await launch();
  const inOneGo = structuredClone(state);
  expect(inOneGo.changes).toBe(15);
  for (let stop = 1; stop <= inOneGo.changes; stop += 1) {
    newProject();
    Object.assign(state, { rulesets: [], alerts: false, scanning: 'disabled', changes: 0 });
    Object.assign(state, { deletesMerged: false, branches: {}, pulls: [], stopAfter: stop });
    Object.assign(state, { environment: undefined, secrets: {}, keys: [] });
    await expect(launch(), `stopped after change ${stop}`).rejects.toThrow('stopped');
    state.stopAfter = Number.POSITIVE_INFINITY;
    await launch();
    // Every run makes another key, and a stopped one can leave half of it.
    const { changes: _, stopAfter: __, secrets, keys, ...now } = state;
    expect(inOneGo, `stopped after change ${stop}`).toMatchObject(now);
    expect(keys.map(({ key }) => key)).toEqual([publicHalfOf(secrets.DEPLOY_KEY)]);
  }
});

test('a second run that is stopped makes the first deploy the next time', async () => {
  await launch();
  byHand();
  state.changes = 0;
  state.stopAfter = 1;
  await expect(launch()).rejects.toThrow('stopped');
  expect(state).toMatchObject({ variables: { DEPLOYS: 'on' }, deployed: [] });
  await launch();
  // Stopped while it waited, and the server has not started the deploy yet.
  await launch();
  expect(state.changes).toBe(1);
  expect(state.deployed).toHaveLength(2);
});

test('only the owner and the pipeline on main can bring something live', async () => {
  await launch();
  const owner = { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'exempt' };
  const key = { actor_id: null, actor_type: 'DeployKey', bypass_mode: 'exempt' };
  const [main, deploy, mainWriters, deployWriters] = state.rulesets;
  // A red pull request stays blocked for the owner too.
  expect(main).toMatchObject({ bypass_actors: [] });
  expect(deploy).toMatchObject({ bypass_actors: [] });
  expect(mainWriters).toMatchObject({
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'] } },
    rules: [{ type: 'update' }],
    bypass_actors: [owner],
  });
  expect(deployWriters).toMatchObject({
    conditions: { ref_name: { include: ['refs/heads/deploy'] } },
    rules: [{ type: 'creation' }, { type: 'update' }],
    bypass_actors: [owner, key],
  });

  expect(state.environment).toMatchObject({ isLimited: true, policies: [{ name: 'main' }] });
  expect(state.keys).toMatchObject([{ title: 'platform deploy', read_only: false }]);
  expect(state.keys[0]?.key).toBe(publicHalfOf(state.secrets.DEPLOY_KEY));
  expect(said()).not.toContain('PRIVATE KEY');
});

test('a second run changes nothing, and puts back a key that is gone', async () => {
  await launch();
  const { changes, ...first } = structuredClone(state);
  await launch();
  expect(state).toEqual({ changes, ...first });

  const removals = [
    // As when the sign-in of gh is withdrawn.
    () => state.keys.splice(0),
    () => {
      state.secrets = {};
    },
    () => {
      for (const key of state.keys) key.read_only = true;
    },
  ];
  for (const remove of removals) {
    const before = state.keys[0]?.key;
    remove();
    // Somebody's own, for something else.
    state.keys.push({ id: 7, title: 'laptop', key: 'ssh-ed25519 …', read_only: true });
    await launch();
    expect(state.keys.splice(0, 1)).toMatchObject([{ id: 7 }]);
    expect(state.keys).toMatchObject([{ title: 'platform deploy', read_only: false }]);
    expect(state.keys[0]?.key).toBe(publicHalfOf(state.secrets.DEPLOY_KEY));
    expect(state.keys[0]?.key).not.toBe(before);
  }

  // Stopped after the old key is removed, after the secret, and after the new key.
  for (const stop of [1, 2, 3]) {
    state.secrets = {};
    Object.assign(state, { changes: 0, stopAfter: stop });
    await expect(launch()).rejects.toThrow('stopped');
    await launch();
    expect(state.keys.map(({ key }) => key)).toEqual([publicHalfOf(state.secrets.DEPLOY_KEY)]);
  }
});

test('a project from before a setting gets only that one', async () => {
  await launch();
  Object.assign(state, { deletesMerged: false, changes: 0 });
  said();
  await launch();
  expect(said()).toContain('✓ deleting a branch after its merge');
  expect(state).toMatchObject({ deletesMerged: true, changes: 1 });
  await launch();
  expect(state.changes).toBe(1);
});

test('an environment that is open to other branches is closed before it gets the key', async () => {
  // GitHub makes it like this when a job names it.
  state.environment = { isLimited: false, policies: [] };
  await launch();
  const mainOnly = { isLimited: true, policies: [{ name: 'main', type: 'branch' }] };
  expect(state.environment).toMatchObject(mainOnly);

  // Another branch can have read the key by now, also when the run that sees it is stopped.
  for (const stop of [1, Number.POSITIVE_INFINITY]) {
    const before = state.keys[0]?.key;
    state.environment.policies.unshift({ id: 1, name: '*', type: 'branch' });
    state.environment.policies.push({ id: 2, name: 'main', type: 'tag' });
    Object.assign(state, { changes: 0, stopAfter: stop });
    said();
    if (stop === 1) await expect(launch()).rejects.toThrow('stopped');
    else await launch();
    expect(said()).toContain('so the deploy key is made again');
    expect(state.keys.map(({ key }) => key)).not.toContain(before);
    state.stopAfter = Number.POSITIVE_INFINITY;
    await launch();
    expect(state.environment).toMatchObject(mainOnly);
    expect(state.keys.map(({ key }) => key)).toEqual([publicHalfOf(state.secrets.DEPLOY_KEY)]);
  }
});

test('a guard that someone weakened by hand is named, and stays as it is', async () => {
  await launch();
  expect(said()).not.toContain('! ');
  Object.assign(state.rulesets[3] ?? {}, { enforcement: 'disabled' });
  state.keys.push({ id: 7, title: 'laptop', key: 'ssh-ed25519 …', read_only: false });
  state.changes = 0;
  await launch();
  expect(said()).toMatch(
    /! the deploy key "laptop" can write too.*\n(.*\n)*! .*deploy-writers is there, but switched off/,
  );
  expect(state.changes).toBe(0);
});

test('an older rule on main that does not ask for `verify` is named, and not passed over', async () => {
  await launch();
  const [main] = state.rulesets as { rules: { type: string }[] }[];
  if (main) main.rules = main.rules.filter(({ type }) => type !== 'required_status_checks');
  said();
  state.changes = 0;
  await launch();
  const output = said();
  expect(output).toContain(
    '! the ruleset main is there, and is not as it has to be:\n    it does not ask for the check "verify"\n  Correct it at https://github.com/me/notes/settings/rules/0.',
  );
  expect(output).not.toContain('the ruleset main: already there');
  expect(output).toContain('the ruleset deploy: already there');
  expect(state.changes).toBe(0);
});

test('the rule on deploy waits for a pipeline that uses the key', async () => {
  const file = '.github/workflows/pipeline.yml';
  const pipeline = readFileSync(file, 'utf8');
  // As the template was before the key.
  writeFileSync(file, pipeline.replace('secrets.DEPLOY_KEY', 'github.token'));
  git('.', 'commit', '--quiet', '--all', '--amend', '--no-edit');
  await launch();
  const names = () => state.rulesets.map(({ name }) => name);
  expect(names()).toEqual(['main', 'deploy', 'main-writers']);
  expect(said()).toMatch(
    /deploy-writers: not yet, because .*pipeline\.yml on main does not use.*`pnpm platform update`/,
  );
  // The key is there already, so the merge that brings the new pipeline can use it.
  expect(state.keys).toHaveLength(1);

  writeFileSync(file, pipeline);
  git('.', 'commit', '--quiet', '--all', '--message', 'ci: use the deploy key');
  await launch();
  expect(names()).not.toContain('deploy-writers');
  git('.', 'push', '--quiet', 'origin', 'main');
  await launch();
  expect(names()).toContain('deploy-writers');
});

test('a push that failed is tried again', async () => {
  makeRepo();
  git('.', 'remote', 'add', 'origin', 'git@github.com:me/notes.git');
  await launch();
  expect(git('.', 'rev-parse', 'origin/main')).toBe(git('.', 'rev-parse', 'main'));
});

test('a right that the sign-in misses is named before anything is made', async () => {
  signIn.protocol = 'https';
  await expect(launch()).rejects.toThrow(
    /misses the right "workflow", so nothing was made.*\n {2}gh auth refresh --hostname github\.com --scopes workflow$/,
  );
  signIn.rights = ['gist'];
  await expect(launch()).rejects.toThrow('misses the right "repo"');
  signIn.rights = [];
  await expect(launch()).rejects.toThrow('GitHub does not say what the gh sign-in may do');
  expect(state.changes).toBe(0);

  signIn.rights = ['repo', 'workflow'];
  await launch();
  expect(git('.', 'config', 'remote.origin.url')).toBe('https://github.com/me/notes.git');
});

test.each<[string, RegExp, () => void]>([
  [
    'a name on the server',
    /something else on vyoh is called "notes"/,
    () => {
      state.inUse.names.push('notes');
    },
  ],
  [
    'a name the server remembers',
    /rm -r \/state\/notes'$/,
    () => {
      state.inUse.folders.push('notes');
    },
  ],
  [
    'a name that still has a database',
    /still has the database of an earlier project called "notes"\. Choose another name.*"To remove a database"/,
    () => {
      state.inUse.databases.push('notes');
      state.inUse.folders.push('notes');
    },
  ],
  [
    'a name on the list',
    /another project called "notes", from me\/other/,
    () => {
      propose('other', { ...notes, repo: 'me/other' });
    },
  ],
  [
    'an address on the list',
    /"other" .* already has the address notes\.vyoh\.gg/,
    () => {
      propose('other', { ...notes, name: 'other', repo: 'me/other' });
    },
  ],
  [
    'an address with a site',
    /is in use by another site/,
    () => {
      state.answers = ['something else'];
    },
  ],
  [
    'an address without an answer',
    /not certain that the address is free/,
    () => {
      state.answers = ['no answer'];
    },
  ],
  [
    'another password than on the list',
    /the audience is "users", and platform\.jsonc says "me"/,
    () => {
      propose('launch/notes', { ...notes, audience: 'users' });
    },
  ],
  [
    'a list that cannot be read',
    /in the open pull request https:\/\/github\.com\/me\/infra\/pull\/5 is not a list.*audience/s,
    () => {
      propose('other', { ...hello, name: 'other', audience: undefined as unknown as string });
    },
  ],
  [
    'a server that nobody knows',
    /is not a list.*server/s,
    () => {
      propose('other', { ...hello, name: 'other', server: 'vyoh-argos' });
    },
  ],
  [
    'a private repo',
    /me\/notes is private/,
    () => {
      makeRepo();
      state.isPrivate = true;
    },
  ],
  [
    'a repo with other commits',
    /has commits already/,
    () => {
      makeRepo();
      git('.', 'push', '--quiet', 'git@github.com:me/notes.git', 'main');
    },
  ],
  [
    'a repo with another default branch',
    /the default branch of me\/notes is master/,
    () => {
      makeRepo();
      git('.', 'remote', 'add', 'origin', 'git@github.com:me/notes.git');
      git('.', 'push', '--quiet', 'origin', 'main:master', 'main');
      state.defaultBranch = 'master';
    },
  ],
  [
    'a remote outside GitHub',
    /origin is git@example\.com:me\/notes\.git, which is not on GitHub/,
    () => {
      git('.', 'remote', 'add', 'origin', 'git@example.com:me/notes.git');
    },
  ],
  [
    'a remote of someone else',
    /origin is you\/notes, and me cannot make it/,
    () => {
      git('.', 'remote', 'add', 'origin', 'git@github.com:you/notes.git');
    },
  ],
  [
    'another branch',
    /another branch than main/,
    () => {
      git('.', 'switch', '--quiet', '--create', 'idea');
    },
  ],
  [
    'changes without a commit',
    /files differ from the last commit/,
    () => {
      writeFileSync('new.txt', '');
    },
  ],
])('%s is refused before anything is made', async (_, reason, arrange) => {
  arrange();
  await expect(launch()).rejects.toThrow(reason);
  expect(state.changes).toBe(0);
});

test('the port is free on the list, in open pull requests and on the server', async () => {
  const ports = { web: 2101, api: 2102 };
  const both = { name: 'both', address: 'vyoh.gg', repo: 'me/both', audience: 'users', ports };
  propose('other', { ...both, server: 'vyoh-argus' });
  state.inUse.ports.push(2103);
  await launch();
  expect(state.branches['launch/notes']).toContain('"port": 2104');
  const all = Array.from({ length: 100 }, (_, index) => 2100 + index);
  expect(() => freePorts(1, all)).toThrow('of those from 2100 to 2199, every one is in use');
  expect(() => freePorts(2, all.slice(1))).toThrow('every one but 2100 is in use');
});

test('a project can go to another server, and the list then says where it is', async () => {
  await launch('vyoh-argus');
  expect(state.askedServer).toBe('vyoh-argus');
  const entry = { ...notes, server: 'vyoh-argus' };
  expect(parseList(state.branches['launch/notes'] ?? '')).toEqual([hello, entry]);
  const byHandToo = /1\. Point notes\.vyoh\.gg to vyoh-argus, .*certificate.*\n2\. Merge/;
  expect(said()).toMatch(byHandToo);
  // Without the option, also while the entry still waits for its merge.
  await launch();
  expect(said()).toMatch(byHandToo);
  await expect(launch('vyoh')).rejects.toThrow('has notes on vyoh-argus, and not on vyoh.');
  // Once that pull request is closed, nothing but the command says where it goes.
  for (const pull of state.pulls) pull.mergeable = false;
  await launch();
  expect(said()).toMatch(
    /Close .*The next `pnpm platform launch --server vyoh-argus` opens a new one\.\n(.*\n)*\d\. Run `pnpm platform launch --server vyoh-argus` again/,
  );
  for (const pull of state.pulls) pull.mergeable = null;

  byHand();
  state.answers = ['nothing here'];
  world.times.untilKnown = 20;
  await expect(launch()).rejects.toThrow(
    /vyoh-argus still does not know.*ssh vyoh-argus 'docker logs.*not done yet: Point notes/s,
  );
  state.answers = ['not running'];
  await launch();
  expect(state.deployed).toHaveLength(1);
});

test('a project that the list has without a server is on the usual one', async () => {
  await launch();
  expect(state.askedServer).toBe('vyoh');
  expect(said()).not.toContain('Point');
  await launch('vyoh');
  await expect(launch('vyoh-argus')).rejects.toThrow('has notes on vyoh, and not on vyoh-argus.');
});

test('a secret that the server does not have yet is one of the things to do', async () => {
  const file = readFileSync('platform.jsonc', 'utf8');
  const secrets = { API_KEY: 'example', TOKEN: 'example' };
  writeFileSync('platform.jsonc', file.replace('{', `{ "secrets": ${JSON.stringify(secrets)},`));
  git('.', 'commit', '--quiet', '--all', '--amend', '--no-edit');
  await launch();
  expect(said()).toMatch(
    /1\. Merge .*\n2\. Give the server the secret API_KEY: `pnpm platform secret API_KEY`\n3\. Give the server the secret TOKEN: .*\n4\. Wait/,
  );

  byHand();
  state.sealed = ['secrets/notes/API_KEY.age'];
  state.branches['secret/notes/TOKEN'] = state.list;
  propose('secret/notes/TOKEN');
  await launch();
  expect(said()).toMatch(/1\. Merge .*pull\/5, which gives the server the secret TOKEN\.\n2\. Run/);
  expect(state.deployed).toEqual([]);

  state.sealed.push('secrets/notes/TOKEN.age');
  state.pulls = [];
  await launch();
  expect(state.deployed).toHaveLength(1);
});

test('a second run says what still has to be done', async () => {
  await launch();
  const { pulls } = structuredClone(state);
  byHand();
  said();
  // As GitHub's documentation says that every new image is.
  state.image = 'private';
  await launch();
  expect(said()).toMatch(
    /1\. Make the image public.*users\/me\/packages\/container\/notes\/settings\n2\. Run/,
  );

  state.pipeline.conclusion = 'failure';
  await launch();
  expect(said()).toMatch(/1\..*gh run rerun 7 --repo me\/notes\n2\. Run/);

  // An older commit has one that is public, and the newest is still on its way.
  state.image = 'missing';
  state.pipeline.status = 'in_progress';
  await launch();
  expect(said()).toMatch(/1\. Wait until the pipeline.*\n2\. Run/);

  state.image = 'public';
  state.pulls = pulls;
  state.list = `${JSON.stringify({ projects: [hello] })}\n`;
  await launch();
  expect(said()).toMatch(/1\. Merge .*\n2\. Run/);
  // Another project was added in the meantime.
  for (const pull of state.pulls) pull.mergeable = false;
  await launch();
  expect(said()).toMatch(/1\. Close .*pull\/5, because the list has changed.*\n2\. Run/);
  expect(state).toMatchObject({ variables: {}, deployed: [] });
});

test('the first deploy waits for nginx, and is not made where it cannot be seen', async () => {
  await launch();
  byHand();
  state.answers = ['nothing here'];
  world.times.untilKnown = 20;
  await expect(launch()).rejects.toThrow(/still does not know notes\.vyoh\.gg.*docker logs/s);
  state.answers = ['something else'];
  await expect(launch()).rejects.toThrow('not from this project');
  expect(state).toMatchObject({ variables: {}, deployed: [] });
});

test('a project that is live stays as it is', async () => {
  await launch();
  byHand();
  await launch();
  state.answers = [{ deployNumber: 3, commit: 'c'.repeat(40) }];
  state.changes = 0;
  said();
  await launch();
  const words = said();
  expect(words).toContain('✓ https://notes.vyoh.gg is live, with deploy 3, commit ccccccc.');
  expect(words).toContain('It is not on https://status.vyoh.gg');
  expect(words).toContain('https://github.com/apps/vyoh-updates/installations/new');
  expect(words).not.toContain('DEPLOYS');

  state.variables = {};
  await launch();
  expect(said()).toContain('DEPLOYS of the repo is not "on"');
  expect(state.variables).toEqual({});
  expect(state.changes).toBe(0);
  expect(state.deployed).toHaveLength(1);
});

test('a project for users is on the status page by itself', async () => {
  const file = readFileSync('platform.jsonc', 'utf8');
  writeFileSync('platform.jsonc', file.replace('"me"', '"users"'));
  git('.', 'commit', '--quiet', '--all', '--message', 'feat: open it to everyone');
  await launch();
  byHand();
  await launch();
  expect(said()).toContain('It is on https://status.vyoh.gg by itself.');
});

test('an entry is added without touching the rest of the list', () => {
  const line =
    '{ "name": "notes", "address": "notes.vyoh.gg", "repo": "me/notes", "port": 2101, "audience": "me" }';
  expect(withEntry('{\n  "projects": [\n    { "name": "a" }\n  ]\n}\n', notes)).toBe(
    `{\n  "projects": [\n    { "name": "a" },\n    ${line}\n  ]\n}\n`,
  );
  expect(withEntry('{ "projects": [] }', notes)).toBe(`{ "projects": [\n    ${line}\n  ] }`);
});

/** What ssh itself makes of the private half. It only reads a key from a file. */
function publicHalfOf(privateKey = ''): string {
  const folder = mkdtempSync(join(tmpdir(), 'launch-key-'));
  try {
    writeFileSync(join(folder, 'key'), privateKey, { mode: 0o600 });
    const args = ['-y', '-P', '', '-f', join(folder, 'key')];
    return execFileSync('ssh-keygen', args, { encoding: 'utf8' }).trim();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const SEVERAL = { web: { start: 'node web.js' }, api: { start: 'node api.js' } };
/** Gives the project of the test these containers, in a commit. */
function name(containers: object): void {
  const site = { name: 'notes', address: 'notes.vyoh.gg', audience: 'me' };
  writeFileSync('platform.jsonc', JSON.stringify({ ...site, containers }));
  git('.', 'commit', '--quiet', '--all', '--message', 'feat: several containers');
}

// The command itself refuses such a project, for as long as the server cannot run one.
// `several.test.ts` has that, and here is what comes after it.
test('two runs put a project with several containers online, with a port for each', async () => {
  name(SEVERAL);
  state.inUse.ports.push(2102);
  await launch();
  expect(said()).toContain("an entry for the server's list, with port 2101 and 2103");
  const { port: _, ...rest } = notes;
  const ports = { web: 2101, api: 2103 };
  // The deployer takes the port of `web` for the address.
  expect(parseList(state.branches['launch/notes'] ?? '')).toEqual([
    hello,
    { ...rest, ports, port: 2101 },
  ]);

  byHand();
  await launch();
  expect(state.deployed).toEqual([git('.', 'rev-parse', 'main')]);

  // One that went back to a single container keeps what the list has.
  writeFileSync(
    'platform.jsonc',
    '{ "name": "notes", "address": "notes.vyoh.gg", "audience": "me" }',
  );
  git('.', 'commit', '--quiet', '--all', '--message', 'feat: one container');
  state.changes = 0;
  await launch();
  expect(state.changes).toBe(0);
});

test.each([
  [
    { port: 2101 },
    /has no port for api\. Give the entry "ports": \{ "web": 2101, "api": … \} in the place of "port", with a port from 2100 to 2199 that no other/,
  ],
  [
    { port: undefined, ports: { web: 2101 } },
    /has no port for api\. Give the entry "ports": \{ "web": 2101, "api": … \}, with a port/,
  ],
])('an entry with %j is named when a container has no port in it', async (change, reason) => {
  name(SEVERAL);
  propose('launch/notes', { ...notes, ...change });
  await expect(launch()).rejects.toThrow(reason);
  expect(state.changes).toBe(0);
});
