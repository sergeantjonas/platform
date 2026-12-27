import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { newLinkedProject } from './database-project.ts';
import { digestOf } from './github.ts';

let project: ReturnType<typeof newLinkedProject>;
let folder: string;
beforeEach(() => {
  project = newLinkedProject('notes');
  folder = mkdtempSync(join(tmpdir(), 'push-'));
});
afterEach(() => {
  project.removeAll();
  rmSync(folder, { recursive: true });
});

test('on GitHub, the digest of the uploaded image goes to the job that deploys', async () => {
  project.git('remote', 'add', 'origin', 'https://github.com/Me/notes');
  const commit = project.commit();
  const digest = digestOf(commit);
  // Stands in for Docker, with an image that `verify` built.
  const docker = `#!/bin/sh
case "$*" in
  *RepoDigests*) echo 'ghcr.io/me/other@${digestOf('other')}'; echo 'ghcr.io/me/notes@${digest}' ;;
  *Architecture*) echo 'linux/amd64 ${commit} https://github.com/Me/notes' ;;
  version*) echo 29 ;;
esac
`;
  writeFileSync(join(folder, 'docker'), docker, { mode: 0o755 });
  const outputs = join(folder, 'outputs');
  writeFileSync(outputs, 'earlier=1\n');

  const run = project.start('platform', ['push'], {
    PATH: `${folder}${delimiter}${project.path}`,
    GITHUB_OUTPUT: outputs,
  });
  expect({ code: await run.ended, output: run.output() }).toEqual({
    code: 0,
    output: expect.stringContaining(`Digest: ghcr.io/me/notes@${digest}`),
  });
  expect(readFileSync(outputs, 'utf8')).toBe(`earlier=1\ndigest=${digest}\n`);
});
