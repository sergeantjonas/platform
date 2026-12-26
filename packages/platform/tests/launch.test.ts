import { writeFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parseList } from '../../../deployer/src/list.ts';
import { freePort, withEntry } from '../src/lib/server-list.ts';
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
  expect(state.rulesets.map(({ name }) => name)).toEqual(['main', 'deploy']);
  expect(state).toMatchObject({ alerts: true, scanning: 'enabled', variables: {}, deployed: [] });
  // The deployer refuses all of a list with one mistake.
  expect(parseList(state.branches['launch/notes'] ?? '')).toEqual([hello, notes]);

  byHand();
  await launch();
  expect(state.variables).toEqual({ DEPLOYS: 'on' });
  expect(state.deployed).toEqual([git('.', 'rev-parse', 'main')]);
  expect(said()).toContain('host = "notes.vyoh.gg"');
});

test('a run that is stopped after any change goes on where it was', async () => {
  await launch();
  const inOneGo = structuredClone(state);
  expect(inOneGo.changes).toBe(8);
  for (let stop = 1; stop <= inOneGo.changes; stop += 1) {
    newProject();
    Object.assign(state, { rulesets: [], alerts: false, scanning: 'disabled', changes: 0 });
    Object.assign(state, { branches: {}, pulls: [], stopAfter: stop });
    await expect(launch(), `stopped after change ${stop}`).rejects.toThrow('stopped');
    state.stopAfter = Number.POSITIVE_INFINITY;
    await launch();
    const { changes: _, stopAfter: __, ...now } = state;
    expect(inOneGo, `stopped after change ${stop}`).toMatchObject(now);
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
    /something else on the server is called "notes"/,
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
  propose('other', { ...hello, name: 'other', address: 'o.vyoh.gg', repo: 'me/o', port: 2101 });
  state.inUse.ports.push(2102);
  await launch();
  expect(state.branches['launch/notes']).toContain('"port": 2103');
  const all = Array.from({ length: 100 }, (_, index) => 2100 + index);
  expect(() => freePort(all)).toThrow('every port from 2100 to 2199 is in use');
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
  expect(words).toContain('host = "notes.vyoh.gg"');
  expect(words).not.toContain('DEPLOYS');

  state.variables = {};
  await launch();
  expect(said()).toContain('DEPLOYS of the repo is not "on"');
  expect(state.variables).toEqual({});
  expect(state.changes).toBe(0);
  expect(state.deployed).toHaveLength(1);
});

test('an entry is added without touching the rest of the list', () => {
  const line =
    '{ "name": "notes", "address": "notes.vyoh.gg", "repo": "me/notes", "port": 2101, "audience": "me" }';
  expect(withEntry('{\n  "projects": [\n    { "name": "a" }\n  ]\n}\n', notes)).toBe(
    `{\n  "projects": [\n    { "name": "a" },\n    ${line}\n  ]\n}\n`,
  );
  expect(withEntry('{ "projects": [] }', notes)).toBe(`{ "projects": [\n    ${line}\n  ] }`);
});
