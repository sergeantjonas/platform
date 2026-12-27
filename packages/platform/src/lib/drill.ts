import { spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { constants, homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import * as z from 'zod';
import { openBucket } from './backblaze.ts';
import { ask, startThrowaway } from './postgres.ts';
import { CheckFailed, kB, MB, needDocker, read } from './run.ts';

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

/** On the laptop of the owner, because it says where the private key is. */
const SETTINGS = '.config/vyoh/backups.json';
const settingsSchema = z.strictObject({
  bucket: z.string(),
  keyId: z.string(),
  key: z.string(),
  /** The file with the private key of `age`. */
  identity: z.string(),
  /** Of Backblaze's API. Only the tests give another one. */
  address: z.string().optional(),
});

/**
 * Tests that the copies at Backblaze can be used: gets the newest one of every
 * project, or of one, opens it with the private key and restores it in a
 * Postgres of its own. Nothing of it stays.
 */
export async function drill(project?: string): Promise<void> {
  const settings = readSettings();
  needAge();
  needDocker();
  const folder = mkdtempSync(join(tmpdir(), 'drill-'));
  const remove = () => rmSync(folder, { recursive: true, force: true });
  // Someone's data is in there, in plain.
  const interrupted = (signal: NodeJS.Signals) => {
    remove();
    process.exit(128 + constants.signals[signal]);
  };
  for (const signal of SIGNALS) process.once(signal, interrupted);
  try {
    const bucket = await openBucket(settings);
    const folders =
      project === undefined ? await bucket.list('', { folders: true }) : [`${project}/`];
    if (folders.length === 0) throw new CheckFailed(`there are no copies in ${settings.bucket}.`);
    const failed: string[] = [];
    for (const from of folders) {
      try {
        console.log(`✓ ${await testNewest(bucket, from, settings.identity, folder)}`);
      } catch (error) {
        if (!(error instanceof CheckFailed)) throw error;
        // The others can still be good, and this is only done every few months.
        console.log(`✗ ${from.slice(0, -1)}`);
        failed.push(error.message);
      }
    }
    if (failed.length > 0) {
      throw new CheckFailed(`these copies are of no use:\n  ${failed.join('\n  ')}`);
    }
    console.log('\nEvery copy could be opened and restored, and nothing of them is left here.');
  } finally {
    remove();
    for (const signal of SIGNALS) process.off(signal, interrupted);
  }
}

/** Returns what came out of the newest copy in a folder of the bucket. */
async function testNewest(
  bucket: Awaited<ReturnType<typeof openBucket>>,
  from: string,
  identity: string,
  folder: string,
): Promise<string> {
  // The time is in the name, so the last one is the newest.
  const newest = (await bucket.list(`${from}nightly-`)).at(-1);
  if (newest === undefined) throw new CheckFailed(`there is no copy of ${from.slice(0, -1)}.`);
  const own = mkdtempSync(join(folder, 'copy-'));
  const [sealed, dump] = [join(own, 'copy.age'), join(own, 'copy.dump')];
  try {
    await bucket.download(newest, sealed);
    open(identity, sealed, dump);
    const { tables, rows } = await restoreCopy(dump);
    const { size } = statSync(dump);
    return `${newest}: ${size < 1_000_000 ? kB(size) : MB(size)}, tables: ${tables}, rows: ${rows}`;
  } catch (error) {
    if (!(error instanceof CheckFailed)) throw error;
    throw new CheckFailed(`${newest}: ${error.message}`);
  } finally {
    rmSync(own, { recursive: true, force: true });
  }
}

function readSettings(): z.infer<typeof settingsSchema> {
  const path = join(homedir(), SETTINGS);
  const form =
    '{ "bucket": "…", "keyId": "…", "key": "…", "identity": "<the file with the private key>" }';
  if (!existsSync(path)) {
    throw new CheckFailed(
      `there is no ~/${SETTINGS}. It has to hold a key for Backblaze that may only list and read the files of the bucket:\n  ${form}`,
    );
  }
  if ((statSync(path).mode & 0o077) !== 0) {
    throw new CheckFailed(`others can read ~/${SETTINGS}. Run \`chmod 600 ~/${SETTINGS}\`.`);
  }
  let settings: unknown;
  try {
    settings = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    // The parser would quote a part of it, and that can be the key.
    throw new CheckFailed(`~/${SETTINGS} is not valid JSON.`);
  }
  const result = settingsSchema.safeParse(settings);
  if (!result.success) {
    throw new CheckFailed(`~/${SETTINGS} has to look like this:\n  ${form}`);
  }
  const { identity } = result.data;
  return { ...result.data, identity: identity.replace(/^~(?=\/)/, homedir()) };
}

function needAge(): void {
  if (read('age', ['--version']) === undefined) {
    throw new CheckFailed('age does not answer. Install it with `brew install age`.');
  }
}

/** With the terminal, because the private key can have a password. */
function open(identity: string, sealed: string, dump: string): void {
  const args = ['--decrypt', '--identity', identity, '--output', dump, sealed];
  const { status } = spawnSync('age', args, { stdio: 'inherit' });
  if (status !== 0) throw new CheckFailed('age could not open the copy with this private key.');
}

const COUNT = `
select json_build_object('tables', count(*), 'rows', coalesce(sum((xpath('/row/count/text()',
  query_to_xml(format('select count(*) from %I.%I', schemaname, tablename), false, true, '')
))[1]::text::bigint), 0))
from pg_tables where schemaname !~ '^pg_' and schemaname <> 'information_schema'`;

async function restoreCopy(dump: string): Promise<{ tables: number; rows: number }> {
  // A database can be larger than what fits in memory.
  const database = await startThrowaway('drill', { onDisk: true });
  const input = openSync(dump, 'r');
  try {
    const into = ['--username', 'postgres', '--dbname', 'app'];
    // As the server restores it, or the night could pass and this could not.
    const owner = ['--no-owner', '--no-privileges', '--role', 'app'];
    const options = ['--exit-on-error', '--single-transaction'];
    const { status, stderr } = spawnSync(
      'docker',
      ['exec', '--interactive', database.container, 'pg_restore', ...into, ...owner, ...options],
      { stdio: [input, 'ignore', 'pipe'], encoding: 'utf8' },
    );
    if (status !== 0) throw new CheckFailed(`the copy could not be restored:\n${stderr}`);
    const found = JSON.parse(ask(database.container, COUNT, 'app'));
    if (found.tables === 0) throw new CheckFailed('the copy could be restored, and has no tables.');
    return found;
  } finally {
    closeSync(input);
    await database.stop();
  }
}
