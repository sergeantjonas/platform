import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, test } from 'vitest';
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

test('a project without the pipeline does not fit', () => {
  project.remove('.github');
  expect(check()).toEqual({ status: 1, output: expect.stringContaining('pipeline.yml is not') });
});
