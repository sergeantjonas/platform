import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ask, Refused } from './ask.ts';

/** Where a copy goes. */
export type Place = {
  name: string;
  /**
   * Throws when the whole copy is not there at the end. A name has only letters,
   * digits, dots, hyphens and slashes, which mean the same in every place.
   */
  send(path: string, name: string): Promise<void>;
};

export type Backblaze = {
  kind: 'backblaze';
  /** The name of the bucket. */
  bucket: string;
  keyId: string;
  key: string;
  /** Where its API is. Only the tests give another one. */
  address?: string;
};

export type Server = {
  kind: 'server';
  /** What the report calls it. */
  name: string;
  /** Such as `ssh://receiver@192.0.2.1`. */
  address: string;
  /** Its own SSH key, as `ssh-ed25519 AAAA…`. */
  hostKey: string;
  /** The file with the private key that signs in there. */
  identity: string;
};

const LIMITS = { answerMs: 30_000, uploadMs: 10 * 60 * 1000 };

/**
 * Three calls and no tool: those ask what is there already, and the key on the
 * server may only write. The copies go away by the rules of the bucket.
 */
export function backblaze(settings: Backblaze, limits = LIMITS): Place {
  const { bucket, keyId, key, address = 'https://api.backblazeb2.com' } = settings;
  const signIn = `Basic ${Buffer.from(`${keyId}:${key}`).toString('base64')}`;

  async function send(path: string, name: string): Promise<void> {
    const account = await ask('signing in', `${address}/b2api/v4/b2_authorize_account`, {
      headers: { authorization: signIn },
      limitMs: limits.answerMs,
    });
    const { apiUrl, allowed } = account.apiInfo?.storageApi ?? {};
    // Every time, and not only on the day that the key was made: with one that
    // can also remove, who breaks into the server can reach the copies too.
    const { capabilities, buckets } = allowed ?? {};
    const onlyWrites = capabilities?.length === 1 && capabilities[0] === 'writeFiles';
    if (!onlyWrites || buckets?.length !== 1 || buckets[0].name !== bucket) {
      const what = `${list(capabilities)} in ${list(buckets?.map((one: Bucket) => one.name))}`;
      throw new Refused(`its key may only do writeFiles in ${bucket}, and this one does ${what}`);
    }

    // New for every try: Backblaze can take back an address, and gives another.
    const query = new URLSearchParams({ bucketId: buckets[0].id });
    const target = await ask('asking where to', `${apiUrl}/b2api/v4/b2_get_upload_url?${query}`, {
      headers: { authorization: account.authorizationToken },
      limitMs: limits.answerMs,
    });
    // Backblaze keeps nothing when what arrives has another checksum.
    const sha1 = await checksumOf('sha1', path);
    const stored = await ask('uploading', target.uploadUrl, {
      headers: {
        authorization: target.authorizationToken,
        'x-bz-file-name': name,
        'x-bz-content-sha1': sha1,
        'content-type': 'application/octet-stream',
      },
      send: { file: path },
      limitMs: limits.uploadMs,
    });
    if (stored.contentSha1 !== sha1) throw new Error('uploading: it has another checksum there');
  }

  return { name: 'Backblaze', send };
}

/** Longer than the 45 minutes after which it gives up itself, and says why. */
const TAKES_AT_MOST_MS = 50 * 60 * 1000;

/**
 * A server that takes a copy over SSH, and never gives, changes or removes one.
 * It has one command, `store <name> <sha256>`, and answers `stored <sha256>`. The
 * same copy again gets the same answer.
 */
export function server(settings: Server, limitMs = TAKES_AT_MOST_MS): Place {
  const { address, hostKey, identity } = settings;
  const options = {
    BatchMode: 'yes',
    ConnectTimeout: '10',
    // Notices within a minute that the other side is gone, also while it waits.
    ServerAliveInterval: '15',
    // As an option and not with -i, which goes on to other keys without the file.
    IdentityFile: identity,
    IdentitiesOnly: 'yes',
    IdentityAgent: 'none',
    // Only this key and no list of known ones: someone in between could
    // otherwise answer that a copy is stored.
    StrictHostKeyChecking: 'yes',
    HostKeyAlgorithms: 'ssh-ed25519',
    KnownHostsCommand: `/bin/echo %H ${hostKey}`,
    UserKnownHostsFile: 'none',
    GlobalKnownHostsFile: 'none',
  };
  const ssh = [
    '-F',
    'none',
    ...Object.entries(options).flatMap(([option, value]) => ['-o', `${option}=${value}`]),
    address,
  ];

  async function send(path: string, name: string): Promise<void> {
    const sha256 = await checksumOf('sha256', path);
    const file = await open(path);
    try {
      const child = spawn('ssh', [...ssh, `store ${name} ${sha256}`], {
        stdio: [file.fd, 'pipe', 'pipe'],
        timeout: limitMs,
        killSignal: 'SIGKILL',
      });
      const [answer, errors, [code, signal]] = await Promise.all([
        textOf(child.stdout),
        textOf(child.stderr),
        once(child, 'close'),
      ]);
      if (child.killed) throw new Error(`sending: no answer within ${limitMs / 1000} seconds`);
      if (code !== 0) {
        const lines = errors.split('\n');
        const refused = lines.find((line) => line.startsWith('refused: '));
        // Its own way to say that the same try will never work.
        const Fault = refused && code === 2 ? Refused : Error;
        // The last line of ssh only says that it failed, and the reason is before it.
        const why = refused ?? (lines.slice(-3).join(' ') || `ssh ended with ${code ?? signal}`);
        throw new Fault(`sending: ${why.slice(0, 300)}`);
      }
      if (answer !== `stored ${sha256}`) {
        throw new Error('sending: it did not say that it has this copy');
      }
    } finally {
      await file.close();
    }
  }

  return { name: settings.name, send };
}

const textOf = async (stream: Readable | null) =>
  Buffer.concat((await stream?.toArray()) ?? [])
    .toString()
    .trim();

type Bucket = { id: string; name: string | null };

const list = (names: unknown[] | undefined | null) => names?.join(', ') || 'nothing it names';

async function checksumOf(algorithm: 'sha1' | 'sha256', path: string): Promise<string> {
  const hash = createHash(algorithm);
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}
