import { execFile } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readOpened, sealedFile } from '../../packages/platform/src/lib/secrets.ts';
import type { Project } from './deploy.ts';
import { PRIVATE, replaceFile } from './files.ts';

const LIMIT_MS = 10_000;
const FILE = 'secrets.json';

/** By name. */
export type Secrets = Record<string, string>;

/** Opens the secrets that a version names. Returns why it cannot have one of them, if so. */
export type OpenSecrets = (
  project: Project,
  names: string[],
) => Promise<{ secrets: Secrets; missing?: undefined } | { missing: string; secrets?: undefined }>;

/**
 * `find` gives a file of the repo with the list, or `undefined` when it is not
 * there. `key` is the file with the private key of this server.
 */
export function opener(
  find: (path: string) => Promise<string | undefined>,
  key: string,
): OpenSecrets {
  return async (project, names) => {
    if (names.length === 0) return { secrets: {} };
    try {
      await access(key);
    } catch {
      return { missing: `this deployer has no key for secrets at ${key}` };
    }
    const secrets: Secrets = {};
    const missing: string[] = [];
    for (const name of names) {
      const { value, fault } = await openOne(project, name, find, key);
      if (value === undefined) missing.push(`${name} ${fault}`);
      else secrets[name] = value;
    }
    return missing.length > 0 ? { missing: missing.join(', and ') } : { secrets };
  };
}

async function openOne(
  project: Project,
  name: string,
  find: (path: string) => Promise<string | undefined>,
  key: string,
): Promise<{ value: string; fault?: undefined } | { fault: string; value?: undefined }> {
  const sealed = await find(sealedFile(project.name, name));
  if (sealed === undefined) return { fault: 'is not there: `pnpm platform secret` makes it' };
  const { text, fault } = await open(sealed, key);
  if (text === undefined) return { fault };
  return readOpened(text, { project: project.name, repo: project.repo, name });
}

/**
 * Never passes on what `age` says. It quotes the start of a file that was not
 * sealed, and that can be the value itself, put there by mistake.
 */
function open(
  sealed: string,
  key: string,
): Promise<{ text: string; fault?: undefined } | { fault: string; text?: undefined }> {
  return new Promise((resolve, reject) => {
    const args = ['--decrypt', '--identity', key];
    const options = { timeout: LIMIT_MS, killSignal: 'SIGKILL' as const };
    const command = execFile('age', args, options, (error, stdout, stderr) => {
      if (!error) return resolve({ text: stdout });
      if (error.killed) return reject(new Error('age took too long'));
      if (typeof error.code !== 'number') return reject(new Error('age could not be started'));
      const isForOther = stderr.includes('no identity matched any of the recipients');
      resolve({ fault: isForOther ? 'was sealed for another server' : 'cannot be opened' });
    });
    // It can end before it has read anything, and its exit code says why.
    command.stdin?.on('error', () => {});
    command.stdin?.end(sealed);
  });
}

/**
 * What the versions of a project were started with, by deploy number. The value
 * in the list's repo can be another one by the time that a version comes back,
 * and one that worked has to come back as it was.
 */
type Kept = Record<string, Secrets>;

async function readKept(directory: string): Promise<Kept> {
  try {
    return JSON.parse(await readFile(join(directory, FILE), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    // The parser would quote a part of it.
    throw new Error(`${FILE} cannot be read`);
  }
}

/** Remembers what a version gets, before it starts. */
export async function keepSecrets(
  directory: string,
  deployNumber: number,
  secrets: Secrets,
): Promise<void> {
  if (Object.keys(secrets).length === 0) return;
  await write(directory, { ...(await readKept(directory)), [deployNumber]: secrets });
}

/** What a version was started with. Throws when one of these is not there any more. */
export async function keptSecrets(
  directory: string,
  deployNumber: number,
  names: string[],
): Promise<Secrets> {
  if (names.length === 0) return {};
  const kept = (await readKept(directory))[deployNumber] ?? {};
  const gone = names.filter((name) => kept[name] === undefined);
  if (gone.length === 0) return kept;
  throw new Error(`${FILE} does not have ${gone.join(' and ')} of ${deployNumber} any more`);
}

/** Forgets the values of every version but this one. */
export async function forgetSecrets(directory: string, except: number | undefined): Promise<void> {
  const kept = await readKept(directory);
  const others = Object.keys(kept).filter((number) => number !== String(except));
  if (others.length === 0) return;
  await write(
    directory,
    Object.fromEntries(Object.entries(kept).filter(([number]) => !others.includes(number))),
  );
}

const write = (directory: string, kept: Kept) =>
  replaceFile(join(directory, FILE), `${JSON.stringify(kept, null, 2)}\n`, PRIVATE);
