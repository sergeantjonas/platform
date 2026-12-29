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

test.each([
  { args: [], tagOf: (commit: string) => commit },
  // Nothing that looks for the image of this commit may find it yet.
  { args: ['--unchecked'], tagOf: () => 'unchecked' },
])(
  'on GitHub, `push` with $args hands on the digest of what it uploads',
  async ({ args, tagOf }) => {
    project.git('remote', 'add', 'origin', 'https://github.com/Me/notes');
    const commit = project.commit();
    const digest = digestOf(commit);
    // Stands in for Docker, with an image that `verify` built.
    const docker = `#!/bin/sh
echo "docker $*" >> '${join(folder, 'asked')}'
case "$*" in
  *RepoDigests*) echo 'ghcr.io/me/other@${digestOf('other')}'; echo 'ghcr.io/me/notes@${digest}' ;;
  *Architecture*) echo 'linux/amd64 ${commit} https://github.com/Me/notes' ;;
  version*) echo 29 ;;
esac
`;
    writeFileSync(join(folder, 'docker'), docker, { mode: 0o755 });
    const outputs = join(folder, 'outputs');
    writeFileSync(outputs, 'earlier=1\n');

    const run = project.start('platform', ['push', ...args], {
      PATH: `${folder}${delimiter}${project.path}`,
      GITHUB_OUTPUT: outputs,
    });
    expect({ code: await run.ended, output: run.output() }).toEqual({
      code: 0,
      output: expect.stringContaining(`Digest: ghcr.io/me/notes@${digest}`),
    });
    const asked = readFileSync(join(folder, 'asked'), 'utf8').split('\n');
    const uploads = asked.filter((line) => /^docker (push|tag) /.test(line));
    const tagged = `ghcr.io/me/notes:${tagOf(commit)}`;
    expect(uploads).toEqual([`docker tag notes:${commit} ${tagged}`, `docker push ${tagged}`]);
    expect(readFileSync(outputs, 'utf8')).toBe(`earlier=1\ndigest=${digest}\n`);
  },
);
