import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { newCaller, newProject } from './contract-project.ts';

const TSC = join(import.meta.dirname, '../node_modules/.bin/tsc');

const state = (fields: string) =>
  `api.get('/state', { config: forReader, schema: { response: { 200: z.object({ ${fields} }) } } }, async () => ({}));`;
const BOTH = state('at: z.string(), sites: z.array(z.string())');
const NO_SITES = state('at: z.string()');
const LOSES_SITES = 'GET /api/state: removed the required property `sites` from the response';

/** A project that others use, and one that took over its contract. */
function newPair(routes = BOTH) {
  const owner = newProject('owner');
  const merge = (changed: string) => {
    owner.writeRoutes(changed);
    return owner.commit();
  };
  const commit = merge(routes);
  const caller = newCaller(owner);
  const taken = caller.take();
  expect(taken).toMatchObject({ status: 0 });
  return { owner, caller, merge, commit, taken };
}

test('the copy says which commit it is from, and has the types of what the project uses', () => {
  const { owner, caller, commit, taken } = newPair(`
    const site = z.object({ name: z.string(), get parts() { return z.array(site); } });
    site.register(z.globalRegistry, { id: 'Site' });
    api.post('/state', { config: forReader, schema: {
      querystring: z.object({ sort: z.optional(z.string()) }),
      body: z.object({ title: z.string() }),
      response: { 200: z.object({ at: z.nullable(z.string()), sites: z.array(site) }) },
    } }, async () => ({}));
    api.post('/facts', { config: { contract: { ...contract, users: ['the backups'] } }, schema: {
      body: z.object({ secret: z.string() }), response: { 200: z.string() },
    } }, async () => '');`);
  expect(taken.output).toContain(`at commit ${commit.slice(0, 7)} of me/owner`);
  expect(taken.output).toMatch(/owner\.ts, with POST \/api\/state\n$/);
  expect(JSON.parse(caller.read('owner.json'))).toEqual({
    'x-taken-from': { repo: 'me/owner', commit },
    ...owner.contract(),
  });
  expect(
    caller
      .read('owner.ts')
      .replace(/^\/\/.*\n/gm, '')
      .trim(),
  ).toBe(
    `
export interface Owner {
  "POST /api/state": {
    "200": {
      at: string | null;
      sites: Site[];
    };
    body: {
      title: string;
    };
    querystring: {
      sort?: string;
    };
  };
}
export interface Site {
  name: string;
  parts: Site[];
}`.trim(),
  );
  expect(caller.checkOnGitHub()).toMatchObject({ status: 0 });
});

test('verify refuses a field that the owner removed, also when it was marked before', () => {
  const { caller, merge, commit } = newPair();
  mkdirSync(join(caller.folder, 'src/web'));
  caller.write(
    'src/web/page.ts',
    `import type { Owner } from '../contract/others/owner.ts';
export const count = (state: Owner['GET /api/state'][200]) => state.sites.length;`,
  );
  const checkTypes = () => {
    const settings = ['--noEmit', '--strict', '--allowImportingTsExtensions', '--module', 'esnext'];
    const args = [...settings, '--moduleResolution', 'bundler', 'src/web/page.ts'];
    return spawnSync(TSC, args, { cwd: caller.folder, encoding: 'utf8' });
  };
  expect(checkTypes()).toMatchObject({ stdout: '', status: 0 });

  merge(state('at: z.string(), sites: old(z.array(z.string()))'));
  expect(caller.checkOnGitHub()).toEqual({
    status: 0,
    output: expect.stringContaining('GET /api/state: response property `sites` deprecated'),
  });
  // The owner may remove it after this, and the copy says that it may.
  caller.take('owner');
  merge(NO_SITES);
  const refused = caller.checkOnGitHub();
  expect(refused.status).toBe(1);
  expect(refused.output).toContain(LOSES_SITES);
  expect(refused.output).not.toContain(commit.slice(0, 7));

  // With what the owner has now, the code that still uses it is what is wrong.
  caller.take('owner');
  expect(caller.checkOnGitHub()).toMatchObject({ status: 0 });
  expect(checkTypes().stdout).toContain("Property 'sites' does not exist");
});

test('verify accepts what the owner added, and what it changed for others', () => {
  const others = (field: string) =>
    `api.get('/own', { config: { contract: { ...contract, users: ['another'] } }, schema: { response: { 200: z.object({ ${field}: z.string() }) } } }, async () => ({}));`;
  const { caller, merge } = newPair(BOTH + others('old'));
  merge(BOTH + state('').replace('/state', '/new') + others('other'));
  expect(caller.checkOnGitHub()).toEqual({
    status: 0,
    output: expect.stringContaining('broke nothing that this project counts on'),
  });
  // Marked with an end date that has passed, and still there.
  const late = `z.array(z.string()).register(z.globalRegistry, { deprecated: true, 'x-sunset': '2026-01-01' })`;
  merge(state(`at: z.string(), sites: ${late}`));
  expect(caller.checkOnGitHub()).toEqual({
    status: 0,
    output: expect.stringContaining('so stop using this first:\n  GET /api/state: '),
  });

  // Nobody can tell what counts when the owner does not know this project.
  const unnamed = (routes: string) =>
    routes.replaceAll('config: forReader,', 'config: { contract: { ...contract, users: ["x"] } },');
  merge(unnamed(BOTH));
  expect(caller.take('owner').output).toContain('No route there names reader as a user');
  merge(unnamed(NO_SITES));
  expect(caller.checkOnGitHub()).toEqual({
    status: 1,
    output: expect.stringContaining(LOSES_SITES),
  });
});

test('verify refuses a copy or types that someone changed', () => {
  const { caller } = newPair();
  const typesDoNotFit = 'owner.ts does not fit src/contract/others/owner.json';
  caller.change('owner.ts', 'at: string', 'at: number');
  expect(caller.check()).toEqual({ status: 1, output: expect.stringContaining(typesDoNotFit) });
  // The types would give a change in a field away, and say nothing of the rest.
  caller.platform('contract');
  caller.change('owner.json', 'when its page opens', 'never');
  expect(caller.check()).toEqual({
    status: 1,
    output: expect.stringMatching(/owner\.json is not what commit .* of me\/owner has/),
  });
  caller.change('owner.json', '"commit"', '"from"');
  const refused = (reason: string) =>
    expect(caller.check()).toEqual({ status: 1, output: expect.stringContaining(reason) });
  refused('not a contract that says which commit it came from');
  expect(caller.take()).toMatchObject({ status: 0 });
  expect(caller.check()).toMatchObject({ status: 0 });
  caller.remove('owner.json');
  refused('owner.json is missing');
  caller.remove('owner.ts');
  refused('this project took over no contract of another one');
});

test('a contract that is wrong is refused, and one with code in it brings none', () => {
  const { owner, caller } = newPair();
  const good = owner.contract();
  const publish = (contract: object) => {
    owner.write('contract.json', JSON.stringify(contract));
    owner.git('add', '--all');
    owner.git('commit', '--quiet', '--message', 'by hand');
  };
  const refused = (reason: string, repo?: string) =>
    expect(caller.take(repo)).toEqual({ status: 1, output: expect.stringContaining(reason) });

  publish({ ...good, openapi: '3.0.3' });
  refused('contract.json of me/owner is not a contract in OpenAPI 3.1');
  publish({ ...good, info: { ...good.info, title: '../../server/main' } });
  refused('the title in contract.json of me/owner is not the name of a project');
  publish({ ...good, paths: { '/api/state': { get: { parameters: 'none' } } } });
  refused('no types can be made from the contract of owner');
  owner.git('rm', '--quiet', 'contract.json');
  owner.git('commit', '--quiet', '--message', 'without');
  refused('me/owner has no contract.json in its newest commit');

  const line = 'string }\nconsole.log(1);\nexport interface More {';
  const code = { type: 'string', tsType: line };
  const names = { type: 'string', enum: ['a'], tsEnumNames: ['A'] };
  const { get } = good.paths['/api/state'];
  get.responses['200'].content['application/json'].schema.properties = {
    ...{ at: code, by: { ...code, tsType: [line] }, sites: names },
    // Fields can be called the same.
    ...{ tsType: { type: 'string' }, tsEnumNames: { type: 'string' } },
  };
  publish({ ...good, 'x-taken-from': { repo: 'me/another', commit: 'a'.repeat(40) } });
  expect(caller.take()).toMatchObject({ status: 0 });
  expect(caller.checkOnGitHub()).toMatchObject({ status: 0 });
  expect(caller.read('owner.ts')).not.toMatch(/console|enum/);
  expect(caller.read('owner.ts')).toContain('tsType?: string');
  expect(caller.read('owner.json')).not.toContain('me/another');

  cpSync(owner.folder, `${owner.folder}-too`, { recursive: true });
  refused('owner.json came from me/owner, and me/owner-too calls itself owner too', 'me/owner-too');
});

test('without an answer of GitHub, only the pipeline fails', () => {
  const { caller } = newPair();
  expect(caller.checkOnGitHub('is busy at first')).toMatchObject({ status: 0 });
  expect(caller.checkOnGitHub('is away')).toEqual({
    status: 1,
    output: expect.stringContaining('nobody can tell whether owner still does what'),
  });
  expect(caller.check('is away')).toEqual({
    status: 0,
    output: expect.stringContaining('owner: not compared with what it has now'),
  });
});

test('an owner that not everyone can read is refused, and one in the same account needs no account', () => {
  const { owner } = newPair();
  const caller = newCaller(owner);
  expect(caller.take('me/private')).toEqual({
    status: 1,
    output: expect.stringContaining('GitHub shows no me/private to someone who is not signed in'),
  });
  expect(caller.take('owner')).toEqual({
    status: 2,
    output: expect.stringContaining('Give the account too'),
  });
  caller.git('remote', 'add', 'origin', 'https://github.com/me/reader.git');
  expect(caller.take('owner')).toMatchObject({ status: 0 });
  rmSync(owner.folder, { recursive: true });
  expect(caller.check()).toEqual({
    status: 1,
    output: expect.stringContaining('GitHub shows no me/owner to someone who is not signed in'),
  });
});
