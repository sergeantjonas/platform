import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { writeDeploy } from '../src/lib/deploy-branch.ts';
import { needToFit } from '../src/lib/going-back.ts';
import { newLinkedProject, withAnswer } from './database-project.ts';
import { digestOf, standIn } from './github.ts';

vi.setConfig({ testTimeout: 60_000 });
const { at, live } = standIn();

const schema = (columns: string) => `
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';
export const notes = pgTable('notes', { id: uuid().primaryKey().defaultRandom(), ${columns} });
void text;
`;
const SCHEMA = 'src/server/db/schema.ts';
const sql = (name: string) => `src/server/db/migrations/${name}/migration.sql`;

const start = process.cwd();
let project: ReturnType<typeof newLinkedProject>;
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  project = newLinkedProject(`platform-test-${process.pid}-back`);
  // The command finds the image by an address on GitHub.
  mkdirSync(join(at.folder, 'github.com/me'), { recursive: true });
  symlinkSync(at.github, join(at.folder, 'github.com/me/notes.git'));
  project.git('remote', 'add', 'origin', `file://${at.folder}/github.com/me/notes.git`);
  // The command runs in the project, and asks its packages.
  process.chdir(project.folder);
});
afterEach(() => {
  process.chdir(start);
  project.removeAll();
  vi.restoreAllMocks();
});

function merge(files: Record<string, string> = {}): string {
  for (const [file, text] of Object.entries(files)) project.write(file, text);
  const commit = project.commit();
  project.git('push', '--quiet', 'origin', 'main');
  return commit;
}
const write = (wanted: Parameters<typeof writeDeploy>[0], mayGoBack?: typeof needToFit) =>
  writeDeploy(wanted, {
    directory: project.folder,
    findDigest: async (commit) => digestOf(commit),
    mayGoBack,
  });
const deploy = (commit: string) => write({ form: 'checked out', commit, digest: digestOf(commit) });
const goBack = (commit: string) => write({ form: 'go back', commit }, needToFit);

const NO_NETWORK = withAnswer('throw new Error()');

test('an older commit goes live again only when its tables are still there', async () => {
  const withBody = merge();
  const withoutBody = merge({
    [SCHEMA]: schema(''),
    [sql('20261202090000_optional')]: 'alter table notes alter body drop not null;',
  });
  const dropped = merge({ [sql('20261203090000_drop')]: 'alter table notes drop body;' });
  await deploy(withBody);
  await deploy(withoutBody);
  await goBack(withBody);
  expect(live()).toMatchObject({ deployNumber: 3, commit: withBody });
  await write({ form: 'release' });
  expect(live()).toMatchObject({ deployNumber: 4, commit: dropped });

  await expect(goBack(withBody)).rejects.toThrow(
    new RegExp(
      `commit ${withBody.slice(0, 7)} cannot work with the database as commit ${dropped.slice(0, 7)} left it:\\n {2}notes\\.body is not there.*--anyway`,
      's',
    ),
  );
  expect(live()).toMatchObject({ deployNumber: 4 });

  await goBack(withoutBody);
  expect(live()).toMatchObject({ deployNumber: 5, commit: withoutBody });
  // What the newest deploy left counts, and not what the last one had.
  await expect(goBack(withBody)).rejects.toThrow('notes.body is not there');

  const platform = (...args: string[]) =>
    project.start('platform', ['deploy', ...args], NO_NETWORK);
  const refused = platform(withBody);
  await refused.ended;
  expect(refused.output()).toContain('notes.body is not there');
  // It was deployed before, so the registry is not asked for its image.
  const anyway = platform(withBody, '--anyway');
  await vi.waitFor(() => expect(anyway.output()).toContain('Waiting for'), { timeout: 20_000 });
  await anyway.signal('SIGKILL');
  expect(anyway.output()).toContain(`Deploy 6 is written: commit ${withBody.slice(0, 7)}`);
  expect(anyway.output()).not.toContain('Asking whether');
});

test('nothing is asked for a commit that has no database, or brings its own migrations', async () => {
  const PROJECT = { name: project.name, address: 'x.vyoh.gg', audience: 'me' };
  const without = merge({ 'platform.jsonc': JSON.stringify(PROJECT) });
  const withDatabase = merge({
    'platform.jsonc': JSON.stringify({ ...PROJECT, database: 'postgres-18' }),
  });
  const newest = merge({ 'README.md': 'more' });
  await deploy(withDatabase);
  await goBack(without);
  await goBack(newest);
  expect(live()).toMatchObject({ deployNumber: 3, commit: newest });
  expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('Asking whether'));
});
