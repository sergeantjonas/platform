import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import type { Api } from '../../packages/platform/src/lib/github.ts';
import type { Verdict } from '../lib/judge.ts';
import { makeLockfile } from '../lib/lockfile.ts';
import { describe, findOpen, judgeAll, summarize } from '../lib/open.ts';
import { BOT, SOMEONE } from './judge-world.ts';

const COMMIT = 'c'.repeat(40);
const verdict = (number: number, problems: string[] = []): Verdict => ({
  ...{ repo: 'me/notes', number, commit: COMMIT, raises: [] },
  findings: [{ about: 'Files', problems }],
  yes: problems.length === 0,
});

test('every open pull request of the bot is found, also behind a full page of others', () => {
  const others = Array.from({ length: 100 }, (_, index) => ({ number: index + 1, user: SOMEONE }));
  const answers: Record<string, unknown[]> = {
    'users/me/repos?type=owner&per_page=100&page=1': [{ full_name: 'me/a' }, { full_name: 'me/b' }],
    'repos/me/a/pulls?state=open&per_page=100&page=1': [{ number: 7, user: BOT }],
    'repos/me/b/pulls?state=open&per_page=100&page=1': others,
    'repos/me/b/pulls?state=open&per_page=100&page=2': [{ number: 101, user: BOT }],
  };
  const api = ((path) => answers[path]) as Api;
  expect(findOpen(api, 'me')).toEqual([
    { repo: 'me/a', number: 7 },
    { repo: 'me/b', number: 101 },
  ]);
  expect(() => findOpen(api, 'you')).toThrow('GitHub has no users/you/repos');
});

test('one that cannot be judged is named, and the others are still judged', async () => {
  const places = [1, 2, 3].map((number) => ({ repo: 'me/notes', number }));
  const answers = await judgeAll(places, async (_, number) => {
    if (number === 1) throw new Error('git fetch failed\n````\n[a link](https://example.com)');
    return verdict(number, number === 2 ? ['It also changes src/main.ts.'] : []);
  });
  const text = summarize(answers);
  const row = (number: number) =>
    text.split('\n').find((line) => line.startsWith(`| [me/notes ${number}]`));
  expect(row(1)).toContain('| could not be judged |');
  expect(row(2)).toContain(`| no | \`${COMMIT}\` |`);
  expect(row(3)).toContain(`| **yes** | \`${COMMIT}\` |`);
  expect(text).toContain('  - It also changes src/main.ts.');
  // It stays inside its block, and nothing in it becomes a link.
  expect(text.match(/^````$/gm)).toHaveLength(3);
});

test('a yes comes with the line that merges that commit, and says so in the commit', () => {
  expect(describe(verdict(3))).toContain(
    `gh pr merge 3 --repo me/notes --squash --match-head-commit ${COMMIT} --body "pnpm judge said yes"`,
  );
  expect(describe(verdict(3, ['It changes nothing.']))).not.toContain('gh pr merge');
});

test('the job that judges has no key, and cannot keep the bot from running', () => {
  const file = join(import.meta.dirname, '../../.github/workflows/updates.yml');
  const [, judge = '', renovate = ''] =
    /^ {2}judge:\n([\s\S]*)^ {2}renovate:\n([\s\S]*)/m.exec(readFileSync(file, 'utf8')) ?? [];
  expect(judge).toContain('node updates/judge.ts');
  expect(judge).not.toMatch(/secrets\.|environment:|permissions:/);
  expect(renovate).toContain('needs: [plan, node, judge]\n');
  expect(renovate).toMatch(/if: .*!cancelled\(\)/);
});

/** A folder with a program that takes the place of another one. */
function withProgram(name: string, script: string) {
  const folder = mkdtempSync(join(tmpdir(), 'program-'));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  writeFileSync(join(folder, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return { folder, PATH: `${folder}${delimiter}${process.env.PATH}` };
}

test.each([
  ['nothing is open', "echo '[]'", 0, 'The bot has no open pull request.'],
  ['GitHub does not answer', 'echo away >&2; exit 1', 1, '✗ It could not be judged'],
])('the page of the run says so when %s', (_, script, status, says) => {
  const { folder, PATH } = withProgram('gh', script);
  const page = join(folder, 'page.md');
  const command = join(import.meta.dirname, '../judge.ts');
  const env = { ...process.env, PATH, GITHUB_STEP_SUMMARY: page };
  expect(spawnSync(process.execPath, [command], { env }).status).toBe(status);
  expect(readFileSync(page, 'utf8')).toContain(says);
});

test('npm does not get the token of gh', () => {
  const { folder, PATH } = withProgram('npm', 'env > "$(dirname "$0")/env"; exit 1');
  const before = { ...process.env };
  onTestFinished(() => {
    process.env = before;
  });
  Object.assign(process.env, { PATH, GH_TOKEN: 'a-token' });
  expect(() => makeLockfile(folder, 'pnpm@11.29.1', 0, join(folder, 'tools'))).toThrow();
  const seen = readFileSync(join(folder, 'env'), 'utf8');
  expect(seen).toContain('HOME=');
  expect(seen).not.toContain('a-token');
});
