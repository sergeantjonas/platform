import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { parseProjectFile } from '../../platform/src/lib/project-file.ts';
import { publishedPackages, writeTemplate } from '../src/template.ts';
import { answers } from './answers.ts';

const REPO = join(import.meta.dirname, '../../..');
const project = mkdtempSync(join(tmpdir(), 'template-'));
afterAll(() => rmSync(project, { recursive: true }));

writeTemplate(project, answers, {
  '@vyoh/platform': 'file:./vyoh-platform-1.tgz',
  '@vyoh/server': 'file:./vyoh-server-2.tgz',
});
const read = (path: string) => readFileSync(join(project, path), 'utf8');
const files = readdirSync(project, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(project, join(entry.parentPath, entry.name)));

test('the answers are where they belong', () => {
  const { $schema: _, ...file } = parseProjectFile(read('platform.jsonc'));
  const { description, ...rest } = answers;
  expect(file).toEqual(rest);
  expect(JSON.parse(read('package.json'))).toMatchObject({
    name: 'reading-list',
    description,
    dependencies: { '@vyoh/server': 'file:./vyoh-server-2.tgz' },
    devDependencies: { '@vyoh/platform': 'file:./vyoh-platform-1.tgz' },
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
  for (const file of files) {
    expect(read(file), file).not.toMatch(/project-name|One sentence about|workspace:/);
  }
});

test('files that cannot have their own name in the template get it back', () => {
  expect(files).toEqual(
    expect.arrayContaining(['.gitignore', 'biome.json', 'pnpm-workspace.yaml']),
  );
  expect(files.filter((file) => /(^|\/)_|node_modules/.test(file))).toEqual([]);
});

// A project gets the two others in the version of the command that makes it.
test('the three packages are released together, from this repo', () => {
  const versions = ['create', 'platform', 'server'].map((name) => {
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
  const actions = (text: string) => new Set(text.match(/uses: .+/g));
  expect(actions(read(PIPELINE))).toEqual(actions(readFileSync(join(REPO, PIPELINE), 'utf8')));
});
