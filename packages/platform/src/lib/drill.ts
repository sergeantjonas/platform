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
import { setTimeout as sleep } from 'node:timers/promises';
import * as z from 'zod';
import { needAge } from './age.ts';
import { CouldNotLook, openBucket } from './backblaze.ts';
import { ask, startThrowaway } from './postgres.ts';
import { type Fact, send } from './pulse.ts';
import { CheckFailed, kB, MB, needDocker } from './run.ts';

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
type Settings = z.infer<typeof settingsSchema>;

/** Not in the other file: a version from before this one refuses that with one field more. */
const PULSE = '.config/vyoh/pulse.json';
const pulseSchema = z.strictObject({
  /** One word, or `fetch` would name all of it in its error. */
  key: z.string().regex(/^[\x21-\x7e]+$/),
  /** Only the tests give another one. */
  address: z.string().default('https://pulse.vyoh.gg'),
});

/** The drill is done every 3 months. After this, pulse says that it is late. */
const NEXT_WITHIN_DAYS = 95;
const TRIES = 3;
const TRY_AGAIN_MS = 5_000;

type Copy = { name: string; copy: string; bytes: number; tables: number; rows: number };
type Tested = {
  copies: Copy[];
  /** Why others are of no use. */
  faults: string[];
  /** Why nothing is known about the rest. */
  unseen: string[];
};

/**
 * Tests that the copies at Backblaze can be used: gets the newest one of every
 * project, or of one, opens it with the private key and restores it in a
 * Postgres of its own. Nothing of it stays. Pulse hears how that of all of them went.
 */
export async function drill(project?: string): Promise<void> {
  const settings = readSettings();
  // One good copy says nothing about the others, and would close what pulse says of them.
  const pulse = project === undefined ? readPulse() : undefined;
  needAge();
  needDocker();
  const tested = await testCopies(settings, project);
  const { faults, unseen } = tested;
  // One that is of no use is a failure whatever the rest is.
  const isKnown = faults.length > 0 || unseen.length === 0;
  const untold = pulse && isKnown ? await tellPulse(pulse, tested) : undefined;
  if (faults.length > 0 || unseen.length > 0) {
    const what = faults.length > 0 ? 'cannot all be used' : 'could not all be tested';
    const why = [...faults, ...unseen, ...(untold ? [untold] : [])];
    throw new CheckFailed(`the copies ${what}:\n  ${why.join('\n  ')}`);
  }
  console.log('\nEvery copy could be opened and restored, and nothing of them is left here.');
  if (untold) throw new CheckFailed(untold);
}

/** Throws when it could not look, which says nothing about the copies. */
async function testCopies(settings: Settings, project: string | undefined): Promise<Tested> {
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
    const tested: Tested = { copies: [], faults: [], unseen: [] };
    if (folders.length === 0) tested.faults.push(`there are no copies in ${settings.bucket}.`);
    for (const from of folders) {
      try {
        const copy = await testNewest(bucket, from, settings.identity, folder);
        const { bytes, tables, rows } = copy;
        const size = bytes < 1_000_000 ? kB(bytes) : MB(bytes);
        console.log(`✓ ${copy.copy}: ${size}, tables: ${tables}, rows: ${rows}`);
        tested.copies.push(copy);
      } catch (error) {
        if (!(error instanceof CheckFailed)) throw error;
        // The others can still be good, and this is only done every few months.
        console.log(`✗ ${from.slice(0, -1)}`);
        (error instanceof CouldNotLook ? tested.unseen : tested.faults).push(error.message);
      }
    }
    return tested;
  } finally {
    remove();
    for (const signal of SIGNALS) process.off(signal, interrupted);
  }
}

/** Returns why pulse did not take it. */
async function tellPulse(
  { address, key }: z.infer<typeof pulseSchema>,
  { copies, faults }: Tested,
): Promise<string | undefined> {
  const now = new Date();
  const time = now.toISOString();
  // What Postgres says comes on the lines after the first, and can have a row in it.
  const reasons = faults.map((fault) => fault.split('\n')[0]?.replace(/[.:]$/, ''));
  const fact: Fact = {
    id: `drill/${time}`,
    type: 'gg.vyoh.drill',
    subject: 'Backblaze',
    time,
    data: {
      outcome: faults.length === 0 ? 'ok' : 'failed',
      ...(faults.length === 0 ? {} : { text: reasons.join('; ') }),
      nextBefore: new Date(now.getTime() + NEXT_WITHIN_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      copies,
    },
  };
  for (let attempt = 1; ; attempt += 1) {
    try {
      const { refused } = await send({ address, key, source: 'drill' }, fact);
      return refused && `pulse refused the result of this drill: ${refused}`;
    } catch (error) {
      if (attempt === TRIES) {
        return `pulse does not know of this drill, so do it again later: ${(error as Error).message}`;
      }
      await sleep(TRY_AGAIN_MS);
    }
  }
}

/** Returns what came out of the newest copy in a folder of the bucket. */
async function testNewest(
  bucket: Awaited<ReturnType<typeof openBucket>>,
  from: string,
  identity: string,
  folder: string,
): Promise<Copy> {
  // The time is in the name, so the last one is the newest.
  const newest = (await bucket.list(`${from}nightly-`)).at(-1);
  const name = from.slice(0, -1);
  if (newest === undefined) throw new CheckFailed(`there is no copy of ${name}.`);
  const own = mkdtempSync(join(folder, 'copy-'));
  const [sealed, dump] = [join(own, 'copy.age'), join(own, 'copy.dump')];
  try {
    await bucket.download(newest, sealed);
    open(identity, sealed, dump);
    const found = await restoreCopy(dump);
    return { name, copy: newest, bytes: statSync(dump).size, ...found };
  } catch (error) {
    if (!(error instanceof CheckFailed)) throw error;
    const Fault = error instanceof CouldNotLook ? CouldNotLook : CheckFailed;
    throw new Fault(`${newest}: ${error.message}`);
  } finally {
    rmSync(own, { recursive: true, force: true });
  }
}

function readSettings(): Settings {
  const form =
    '{ "bucket": "…", "keyId": "…", "key": "…", "identity": "<the file with the private key>" }';
  const settings = readPrivate(SETTINGS, settingsSchema, form);
  if (settings === undefined) {
    throw new CheckFailed(
      `there is no ~/${SETTINGS}. It has to hold a key for Backblaze that may only list and read the files of the bucket:\n  ${form}`,
    );
  }
  return { ...settings, identity: settings.identity.replace(/^~(?=\/)/, homedir()) };
}

function readPulse(): z.infer<typeof pulseSchema> | undefined {
  const form = '{ "key": "…" }';
  const pulse = readPrivate(PULSE, pulseSchema, form);
  if (pulse === undefined) {
    console.log(`Pulse does not hear of this drill: its key is not in ~/${PULSE}, as ${form}.\n`);
  }
  return pulse;
}

/** A file with a key, or `undefined` when it is not there. Never says what is in it. */
function readPrivate<Schema extends z.ZodType>(
  file: string,
  schema: Schema,
  form: string,
): z.infer<Schema> | undefined {
  const path = join(homedir(), file);
  if (!existsSync(path)) return undefined;
  if ((statSync(path).mode & 0o077) !== 0) {
    throw new CheckFailed(`others can read ~/${file}. Run \`chmod 600 ~/${file}\`.`);
  }
  let content: unknown;
  try {
    content = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    // The parser would quote a part of it, and that can be the key.
    throw new CheckFailed(`~/${file} is not valid JSON.`);
  }
  const result = schema.safeParse(content);
  if (!result.success) throw new CheckFailed(`~/${file} has to look like this:\n  ${form}`);
  return result.data;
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
  const database = await startThrowaway('drill', { onDisk: true }).catch((error) => {
    throw error instanceof CheckFailed ? new CouldNotLook(error.message) : error;
  });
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
