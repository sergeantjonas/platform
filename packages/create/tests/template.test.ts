import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { DATABASE, MIGRATION_FILE } from '../../platform/src/lib/database.ts';
import { parseProjectFile } from '../../platform/src/lib/project-file.ts';
import { publishedPackages, writeTemplate } from '../src/template.ts';
import { answers } from './answers.ts';

const REPO = join(import.meta.dirname, '../../..');
const { read, files } = write(false);
const withDatabase = write(true);

function write(database: boolean) {
  const project = mkdtempSync(join(tmpdir(), 'template-'));
  afterAll(() => rmSync(project, { recursive: true }));
  writeTemplate(
    project,
    { ...answers, database },
    {
      '@vyoh/platform': 'file:./vyoh-platform-1.tgz',
      '@vyoh/server': 'file:./vyoh-server-2.tgz',
      '@vyoh/ui': 'file:./vyoh-ui-3.tgz',
    },
  );
  return {
    read: (path: string) => readFileSync(join(project, path), 'utf8'),
    files: readdirSync(project, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(project, join(entry.parentPath, entry.name))),
  };
}

test('the answers are where they belong', () => {
  const { $schema: _, ...file } = parseProjectFile(read('platform.jsonc'));
  const { description, database: _database, ...rest } = answers;
  expect(file).toEqual(rest);
  expect(JSON.parse(read('package.json'))).toMatchObject({
    name: 'reading-list',
    description,
    dependencies: { '@vyoh/server': 'file:./vyoh-server-2.tgz' },
    devDependencies: {
      '@vyoh/platform': 'file:./vyoh-platform-1.tgz',
      '@vyoh/ui': 'file:./vyoh-ui-3.tgz',
    },
  });
  expect(read('index.html')).toContain('<title>reading-list</title>');
  expect(read('README.md')).toContain('live at `books.vyoh.gg`');
});

test('a sentence stays a sentence in every kind of file', () => {
  expect(read('index.html')).toContain(
    'content="Keeps &quot;notes&quot; &amp; &lt;lists&gt; for {me}, and costs $&amp; nothing."',
  );
  expect(read('src/web/hello.tsx')).toContain(
    '>Keeps "notes" &amp; &lt;lists&gt; for &#123;me&#125;, and costs $&amp; nothing.</p>',
  );
  expect(read('README.md')).toContain('Keeps "notes" & \\<lists> for {me}, and costs $& nothing.');
});

test('nothing of the template is left', () => {
  for (const project of [{ read, files }, withDatabase]) {
    for (const file of project.files) {
      expect(project.read(file), file).not.toMatch(
        /project-name|One sentence about|workspace:|\/\/ database$|<!--/m,
      );
    }
  }
});

test('a project without a database has nothing of one', () => {
  for (const file of files) {
    expect(`${file} ${read(file)}`).not.toMatch(/database|drizzle|migrations\/|\/notes|"pg"/i);
  }
});

test('a project with a database has everything for it', () => {
  const { read, files } = withDatabase;
  expect(parseProjectFile(read('platform.jsonc')).database).toBe(DATABASE);
  expect(files).toEqual(expect.arrayContaining(['drizzle.config.ts', MIGRATION_FILE]));
  // Without its snapshot, the next `pnpm db:generate` would make every table again.
  const migrations = files.filter((file) => file.startsWith('src/server/db/migrations/'));
  expect(migrations.map((file) => file.split('/').at(-1)).sort()).toEqual([
    'migration.sql',
    'snapshot.json',
  ]);
  expect(JSON.parse(read('package.json')).scripts).toMatchObject({
    'dev:server': 'platform database run node --watch src/server/main.ts',
    'db:generate': 'drizzle-kit generate',
  });
  expect(read('README.md')).toContain('## The database');
  expect(read('AGENTS.md')).toContain('takes two merges');
});

test('a new project starts with the neutral look', () => {
  const values = (css: string) => css.slice(css.indexOf(':root'));
  const neutral = readFileSync(join(REPO, 'packages/ui/looks/neutral.css'), 'utf8');
  expect(values(read('src/web/look.css'))).toBe(values(neutral));
  expect(read('docs/look.md')).toContain('# The look of reading-list');
});

// The server's package was tested with these, and Drizzle is a release candidate.
test('Drizzle and pg have the versions of @vyoh/server', () => {
  const server = JSON.parse(readFileSync(join(REPO, 'packages/server/package.json'), 'utf8'));
  const { dependencies, devDependencies } = JSON.parse(withDatabase.read('package.json'));
  const { pg, 'drizzle-orm': drizzle, '@types/pg': types } = server.devDependencies;
  expect(dependencies).toMatchObject({ pg, 'drizzle-orm': drizzle });
  expect(devDependencies).toMatchObject({ '@types/pg': types, 'drizzle-kit': drizzle });
  expect(server.peerDependencies['drizzle-orm']).toBe(drizzle);
});

test('files that cannot have their own name in the template get it back', () => {
  expect(files).toEqual(
    expect.arrayContaining(['.gitignore', 'biome.json', 'pnpm-workspace.yaml']),
  );
  expect(files.filter((file) => /(^|\/)_|node_modules/.test(file))).toEqual([]);
});

// A project gets the others in the version of the command that makes it.
test('the four packages are released together, from this repo', () => {
  const versions = ['create', 'platform', 'server', 'ui'].map((name) => {
    const file = readFileSync(join(REPO, 'packages', name, 'package.json'), 'utf8');
    const { version, private: hidden, repository } = JSON.parse(file);
    // npm takes a version from the pipeline only when it names the pipeline's repo.
    expect(repository).toEqual({
      type: 'git',
      url: 'git+https://github.com/sergeantjonas/platform.git',
      directory: `packages/${name}`,
    });
    expect(hidden).toBeUndefined();
    return version;
  });
  expect(new Set(versions).size).toBe(1);
  expect(publishedPackages()).toEqual({
    '@vyoh/platform': versions[0],
    '@vyoh/server': versions[0],
    '@vyoh/ui': versions[0],
  });
});

// A new project starts with what the packages were tested with.
test('the template has the same versions as this repo', () => {
  const mine = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
  const { packageManager, devEngines, devDependencies } = JSON.parse(read('package.json'));
  expect({ packageManager, devEngines }).toEqual({
    packageManager: mine.packageManager,
    devEngines: mine.devEngines,
  });
  expect(devDependencies).toMatchObject(mine.devDependencies);

  const PIPELINE = '.github/workflows/pipeline.yml';
  const actions = (text: string) => [...new Set(text.match(/uses: .+/g))];
  expect(actions(read(PIPELINE))).not.toEqual([]);
  // This repo uses more of them, because its image goes from one job to another.
  expect(actions(readFileSync(join(REPO, PIPELINE), 'utf8'))).toEqual(
    expect.arrayContaining(actions(read(PIPELINE))),
  );
});
