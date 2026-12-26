import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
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
    const sha1 = await sha1Of(path);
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

type Bucket = { id: string; name: string | null };

const list = (names: unknown[] | undefined | null) => names?.join(', ') || 'nothing it names';

async function sha1Of(path: string): Promise<string> {
  const hash = createHash('sha1');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}
