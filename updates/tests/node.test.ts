import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { beforeEach, expect, onTestFinished, test } from 'vitest';
import type { Api } from '../../packages/platform/src/lib/github.ts';
import { checkNode, describe, isFine, POSTS } from '../lib/node.ts';
import { NODE_VERSIONS } from '../lib/rules.ts';

const BLOG = 'https://nodejs.org/en/blog';
const JSON_PARSE = `${BLOG}/vulnerability/december-2026-json-parse-vulnerability`;
const DECEMBER = `${BLOG}/vulnerability/december-2026-security-releases`;
const NOW = Date.parse('2026-12-27T04:17:00Z');

/** As nodejs.org writes them. The menu names the newest version, also without a fix. */
const page = (text: string) =>
  `<html><nav><a href="/en/blog/release/v26.16.0">Latest</a></nav><main class="post">${text}</main></html>`;
const feed = (posts: Record<string, string>) =>
  `<rss><channel><link>https://nodejs.org/en</link>${Object.entries(posts)
    .map(([address, date]) => {
      const day = new Date(date).toUTCString();
      return `<item xmlns:dc="x"><link>${address}</link><pubDate>${day}</pubDate></item>`;
    })
    .join('')}</channel></rss>`;

const versions = [
  { version: 'v26.16.0', date: '2026-12-22', security: false },
  // As it was on 2026-12-27, although it repairs a critical fault.
  { version: 'v26.15.1', date: '2026-12-17', security: false },
  { version: 'v26.15.0', date: '2026-12-07', security: true },
  { version: 'v24.24.0', date: '2026-12-07', security: true },
  { version: 'v24.23.0', date: '2026-11-30', security: false },
  { version: 'v26.0.0', date: '2026-05-05', security: false },
];
const posts = { [JSON_PARSE]: '2026-12-17', [DECEMBER]: '2026-12-09' };

const internet: Record<string, string> = {};
let runs: Record<string, string>;
beforeEach(() => {
  for (const address of Object.keys(internet)) delete internet[address];
  Object.assign(internet, {
    [NODE_VERSIONS]: JSON.stringify(versions),
    [POSTS]: feed(posts),
    [JSON_PARSE]: page('Every version since 26.0.0. Upgrade to 26.15.1 or 27.0.0-alpha.0.4.0.'),
    [DECEMBER]: page('Updates are now available: v24.24.0, v26.15.0.'),
  });
  runs = { 'me/notes': '26.15.1' };
  branch = '';
});

const packageJson = (version: string) => ({
  content: Buffer.from(
    JSON.stringify({ devEngines: { runtime: { name: 'node', version } } }),
  ).toString('base64'),
});
/** The branch that a run by hand names. */
let branch = '';
const api = ((path) => {
  const repos = Object.keys(runs);
  if (path.startsWith('installation/repositories')) {
    return { total_count: repos.length, repositories: repos.map((full_name) => ({ full_name })) };
  }
  const at = branch && `?ref=${branch}`;
  const repo = repos.find((name) => path === `repos/${name}/contents/package.json${at}`);
  return repo && packageJson(runs[repo] ?? '');
}) as Api;
const read = async (address: string) => {
  const text = internet[address];
  if (text === undefined) throw new Error(`${address} cannot be read: it answers 503.`);
  return text;
};
const check = () => checkNode({ api, read, now: () => NOW }, branch);

test('a project on 26.15.0 is red, and one on 26.15.1 is green', async () => {
  runs = { 'me/old': '26.15.0', 'me/new': '26.15.1' };
  const report = await check();
  expect(report).toEqual({
    projects: [
      { repo: 'me/old', node: '26.15.0', needs: { version: '26.15.1', source: JSON_PARSE } },
      { repo: 'me/new', node: '26.15.1' },
    ],
    ...{ faults: [], announced: [] },
  });
  expect(isFine(report)).toBe(false);
  expect(describe(report)).toContain(
    `✗ me/old runs Node 26.15.0, and needs 26.15.1: ${JSON_PARSE}`,
  );

  runs = { 'me/new': '26.15.1' };
  expect(isFine(await check())).toBe(true);
});

test('a fix counts before anyone wrote about it, and only in its own line', async () => {
  internet[POSTS] = feed({ [JSON_PARSE]: '2026-12-17' });
  runs = { 'me/notes': '24.23.0' };
  const { projects } = await check();
  expect(projects[0]?.needs).toEqual({ version: '24.24.0', source: `${BLOG}/release/v24.24.0` });
});

test.each([
  ['the list of versions', NODE_VERSIONS],
  ['the feed', POSTS],
])('nothing is green when %s is down or has another form', async (_, address) => {
  for (const text of [undefined, '', '<html></html>', '[]', '[{"version":"v26.15.1"}]']) {
    if (text === undefined) delete internet[address];
    else internet[address] = text;
    await expect(check()).rejects.toThrow(address);
  }
});

test.each([
  ['is down', undefined, 'cannot be read: it answers 503.'],
  ['has another form', '<html>Upgrade to 26.15.1.</html>', 'has another form'],
  ['names no version', page('A fault in JSON.parse.'), 'names no version with a fix'],
  // As one of January 2026 did with its links.
  ['names only old ones', page('A fault from 26.0.0 to 26.15.0.'), 'names no version with a fix'],
])('a post that %s is red, and does not hide the others', async (_, text, says) => {
  if (text === undefined) delete internet[JSON_PARSE];
  else internet[JSON_PARSE] = text;
  runs = { 'me/notes': '26.15.1', 'me/old': '24.23.0' };
  const report = await check();
  expect(report.faults).toEqual([expect.stringContaining(`${JSON_PARSE} ${says}`)]);
  expect(report.projects[1]?.needs?.version).toBe('24.24.0');

  runs = { 'me/notes': '26.15.1' };
  expect(isFine(await check())).toBe(false);
});

test('an announcement is only red when the fix is there, or should have been for a week', async () => {
  const january = `${BLOG}/vulnerability/january-2027-security-releases`;
  internet[january] = page('The project will release new versions of the 26.x release line.');
  internet[POSTS] = feed({ ...posts, [january]: '2026-12-26' });
  const report = await check();
  expect(report.announced).toEqual([january]);
  expect(isFine(report)).toBe(true);

  internet[POSTS] = feed({ ...posts, [january]: '2026-12-12' });
  expect((await check()).faults).toEqual([expect.stringContaining(january)]);

  internet[POSTS] = feed({ ...posts, [january]: '2026-12-26' });
  internet[january] = page(
    'Updates are now available. The project will release new versions of 26.x.',
  );
  expect((await check()).faults).toEqual([expect.stringContaining(january)]);
});

test('a post from long before the oldest Node is left alone', async () => {
  // 26.15.1 came out on 2026-12-17.
  const old = `${BLOG}/vulnerability/an-old-one`;
  internet[POSTS] = feed({ ...posts, [old]: '2026-12-02' });
  expect(isFine(await check())).toBe(true);
  internet[POSTS] = feed({ ...posts, [old]: '2026-12-04' });
  expect((await check()).faults).toEqual([expect.stringContaining(old)]);
});

test('a run for a branch looks only at the repos that have it', async () => {
  branch = 'try-node';
  runs = { 'me/notes': '26.15.0' };
  expect((await check()).projects).toHaveLength(1);
  const without = ((path, change) =>
    path.startsWith('installation/') ? api(path, change) : undefined) as Api;
  const run = checkNode({ api: without, read, now: () => NOW }, branch);
  await expect(run).rejects.toThrow('No repo with the App has a branch try-node.');
});

test.each([
  ['^26.15.1', 'names no exact Node'],
  ['26.99.0', 'which nodejs.org does not have'],
])('a project that names Node as %s is red', async (version, says) => {
  runs = { 'me/notes': version };
  const report = await check();
  expect(report.faults).toEqual([expect.stringContaining(says)]);
  expect(isFine(report)).toBe(false);
});

test.each([
  [
    'a project is behind',
    '26.15.0',
    1,
    'behind=me/notes@26.15.1\n',
    '✗ me/notes runs Node 26.15.0',
  ],
  ['all is well', '26.15.1', 0, 'behind=\n', '✓ me/notes runs Node 26.15.1'],
  ['nodejs.org is down', '', 1, '', `${NODE_VERSIONS} cannot be read: it answers 503.`],
])('the run on GitHub ends well only when it should: %s', (_, version, status, output, says) => {
  const folder = mkdtempSync(join(tmpdir(), 'node-'));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  const repos = JSON.stringify({ total_count: 1, repositories: [{ full_name: 'me/notes' }] });
  const file = JSON.stringify(packageJson(version));
  const gh = `#!/bin/sh\ncase "$2" in installation/*) echo '${repos}';; *) echo '${file}';; esac\n`;
  writeFileSync(join(folder, 'gh'), gh, { mode: 0o755 });
  // Takes the place of the internet.
  const texts = JSON.stringify(version === '' ? {} : internet);
  const preload = `const texts = ${texts}; globalThis.fetch = async (at) => new Response(texts[at] ?? '', { status: at in texts ? 200 : 503 });`;
  const [out, summary] = ['output', 'summary'].map((name) => join(folder, name));
  for (const path of [out, summary]) writeFileSync(path ?? '', '');
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      `data:text/javascript,${encodeURIComponent(preload)}`,
      join(import.meta.dirname, '../node.ts'),
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${folder}${delimiter}${process.env.PATH}`,
        ...{ GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary, BRANCH: '' },
      },
    },
  );
  expect(run.stdout).toContain(says);
  expect(run.status).toBe(status);
  expect(readFileSync(out ?? '', 'utf8')).toBe(output);
  expect(readFileSync(summary ?? '', 'utf8')).toContain(says);
});

test('the job has a token that can only read, and its answer reaches the bot', () => {
  const file = join(import.meta.dirname, '../../.github/workflows/updates.yml');
  const text = readFileSync(file, 'utf8');
  const [, node = '', renovate = ''] =
    /^ {2}node:\n([\s\S]*?)^ {2}judge:\n[\s\S]*^ {2}renovate:\n([\s\S]*)/m.exec(text) ?? [];
  expect(node.match(/permission-.*/g)).toEqual(['permission-contents: read']);
  expect(node).toMatch(/outputs:\n +behind: .*steps\.check\.outputs\.behind/);
  expect(node).toMatch(/- id: check\n +run: node updates\/node\.ts/);
  expect(renovate).toMatch(/NODE_BEHIND: .*needs\.node\.outputs\.behind/);
  expect(renovate).toContain('--env NODE_BEHIND ');

  // On a Friday the other two stay away, except for the bot when a project is behind.
  const crons = [...text.matchAll(/cron: "(.*)"/g)].map(([, cron]) => cron);
  const away = [...text.matchAll(/if: .*github\.event\.schedule != '(.*?)'/g)].map(
    ([, cron]) => cron,
  );
  expect(crons).toEqual(['17 5 * * 1-4', '17 5 * * 5']);
  expect(away).toEqual(['17 5 * * 5', '17 5 * * 5']);
});
