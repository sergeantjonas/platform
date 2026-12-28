import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import { readVersion } from '../src/lib/setup.ts';
import { newLinkedProject } from './database-project.ts';

// `with-database.test.ts` has what `platform update` does about these.

let project: ReturnType<typeof newLinkedProject>;
let manifest: string;
beforeAll(() => {
  project = newLinkedProject(`platform-test-${process.pid}-setup`);
  manifest = readFileSync(join(project.folder, 'package.json'), 'utf8');
  return project.removeAll;
});
const check = () => project.run('platform', 'verify', 'setup');

test('a project from the template fits', () => {
  expect(check()).toMatchObject({ status: 0 });
});

test('Drizzle has to fit only in a project that has a database and uses it', () => {
  project.write('package.json', manifest.replace(/("drizzle-kit": )"[^"]+"/, '$1"1.0.0-rc.5"'));
  expect(check()).toEqual({
    status: 1,
    output: expect.stringMatching(/^ {2}drizzle-kit is 1\.0\.0-rc\.5, and has to be 1\.0\.0-/m),
  });
  const file = readFileSync(join(project.folder, 'platform.jsonc'), 'utf8');
  project.write('platform.jsonc', file.replace(/,\s*"database": "[^"]+"/, ''));
  expect(check()).toMatchObject({ status: 0 });

  project.write('platform.jsonc', file);
  project.write('package.json', manifest.replace(/"drizzle-(orm|kit)": "[^"]+",/g, ''));
  expect(check()).toMatchObject({ status: 0 });
});

test('our packages have to have the same version', () => {
  const file = '.github/workflows/pipeline.yml';
  const pipeline = readFileSync(join(project.folder, file), 'utf8');
  project.write(file, 'another one');
  project.write('package.json', manifest);
  // Only a link, so the package itself stays.
  project.remove('node_modules/@vyoh/server');
  project.write('node_modules/@vyoh/server/package.json', '{ "version": "0.0.1" }');
  for (const command of [['verify', 'setup'], ['update']]) {
    expect(project.run('platform', ...command)).toEqual({
      status: 1,
      output: expect.stringMatching(/@vyoh\/server is 0\.0\.1, .* Give both the same version/),
    });
  }
  // Refused before anything is written.
  expect(readFileSync(join(project.folder, file), 'utf8')).toBe('another one');

  // A project with a server of its own.
  project.write(file, pipeline);
  project.remove('node_modules/@vyoh/server');
  expect(check()).toMatchObject({ status: 0 });

  // A link too, and what is written through it would land in the package itself.
  project.remove('node_modules/@vyoh/ui');
  const ui = 'node_modules/@vyoh/ui/package.json';
  project.write(ui, JSON.stringify({ version: readVersion() }));
  expect(check()).toMatchObject({ status: 0 });
  project.write(ui, '{ "version": "0.0.2" }');
  expect(check()).toEqual({
    status: 1,
    output: expect.stringContaining('@vyoh/ui is 0.0.2, and they belong together'),
  });
  project.remove('node_modules/@vyoh/ui');
});

test('a look has to be measured by a test', () => {
  const file = 'tests/page.spec.ts';
  const tests = readFileSync(join(project.folder, file), 'utf8');
  // Only the look file is left then.
  const ui = 'node_modules/@vyoh/ui';
  rmSync(join(project.folder, ui), { recursive: true, force: true });
  const refused = { status: 1, output: expect.stringContaining('this project has a look') };

  project.write(file, tests.replace(/(expect\(await checkLook)/, '// $1'));
  expect(check()).toEqual(refused);
  project.write(file, tests.replace(/^test\('has a look [\s\S]*?^}\);\n/m, ''));
  expect(check()).toEqual(refused);

  // In a file beside it.
  project.write('tests/look.spec.ts', `const files = '/assets/*';\n${tests}`);
  expect(check()).toMatchObject({ status: 0 });
  project.remove('tests/look.spec.ts');

  // One that uses nothing of the design system has nothing to measure.
  const look = readFileSync(join(project.folder, 'src/web/look.css'), 'utf8');
  project.remove('src/web/look.css');
  expect(check()).toMatchObject({ status: 0 });
  // With the package, the look can be in another place.
  project.write(`${ui}/package.json`, JSON.stringify({ version: readVersion() }));
  expect(check()).toEqual(refused);
  project.remove(ui);

  project.write('src/web/look.css', look);
  project.write(file, tests);
  expect(check()).toMatchObject({ status: 0 });
});

test('a project without the pipeline does not fit', () => {
  project.remove('.github');
  expect(check()).toEqual({ status: 1, output: expect.stringContaining('pipeline.yml is not') });
});
