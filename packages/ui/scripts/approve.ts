// Approves the new pictures of the parts: takes those that the pipeline made of the commit
// that is checked out, and commits them. Pushing stays with you.
//
//   pnpm --filter @vyoh/ui run approve

import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PICTURES = join(import.meta.dirname, '../tests/pictures');

const read = (command: string, ...args: string[]) =>
  execFileSync(command, args, { cwd: PICTURES, encoding: 'utf8' }).trim();

function stop(why: string): never {
  console.error(`✗ ${why}`);
  process.exit(1);
}

if (read('git', 'status', '--porcelain', '--', '.')) {
  stop('tests/pictures has changes that are not committed.');
}
const commit = read('git', 'rev-parse', 'HEAD');
const runs = ['run', 'list', '--workflow=pipeline.yml', `--commit=${commit}`];
const [run] = JSON.parse(read('gh', ...runs, '--json=databaseId,url'));
if (!run) stop(`The pipeline has no run of ${commit.slice(0, 7)}. Push it first.`);

const folder = mkdtempSync(join(tmpdir(), 'pictures-'));
const download = ['run', 'download', String(run.databaseId), '--name=pictures', `--dir=${folder}`];
const { status, stderr } = spawnSync('gh', download, { cwd: PICTURES, encoding: 'utf8' });
if (status !== 0) stop(`${run.url} has no new pictures, or not yet: ${stderr.trim()}`);
const names = readdirSync(folder);
// Whoever opened the pull request decides what is in there.
if (names.length === 0 || !names.every((name) => /^[\w-]+\.png$/.test(name))) {
  stop(`${run.url} has something else than pictures: ${names.join(', ') || 'nothing'}`);
}
for (const name of names) copyFileSync(join(folder, name), join(PICTURES, name));
rmSync(folder, { recursive: true });

read('git', 'add', '--', ...names);
const what = names.length === 1 ? 'the new picture' : `${names.length} new pictures`;
read('git', 'commit', `--message=test: approve ${what} of the parts`, '--', ...names);
console.log(`Committed ${what} from ${run.url}:\n  ${names.join('\n  ')}`);
