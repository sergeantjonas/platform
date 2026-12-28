import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CheckFailed } from './run.ts';

export type Account = {
  bucket: string;
  keyId: string;
  key: string;
  /** Where its API is. Only the tests give another one. */
  address?: string | undefined;
};

/** Nothing was learned about a copy, good or bad. */
export class CouldNotLook extends CheckFailed {}

const ANSWER_MS = 30_000;
const DOWNLOAD_MS = 30 * 60_000;
// Asking for more at once costs the same as asking again.
const PER_PAGE = 1_000;

type File = { fileName: string; action: string };

/** Signs in with a key that may list and read the files of one bucket. */
export async function openBucket({ bucket, keyId, key, address }: Account) {
  const signIn = `Basic ${Buffer.from(`${keyId}:${key}`).toString('base64')}`;
  const api = address ?? 'https://api.backblazeb2.com';
  const account = await ask(`${api}/b2api/v4/b2_authorize_account`, signIn);
  const { apiUrl, downloadUrl, allowed } = account.apiInfo?.storageApi ?? {};
  const token = account.authorizationToken;
  const id = allowed?.buckets?.find((one: { name: string }) => one.name === bucket)?.id;
  const rights: string[] = allowed?.capabilities ?? [];
  const canRead = rights.includes('listFiles') && rights.includes('readFiles');
  // The copies are what is left when everything else is lost.
  const canHarm = rights.some((right) => /^(write|delete|bypass)/.test(right));
  if (id === undefined || !canRead || canHarm) {
    throw new CheckFailed(
      `the key for Backblaze has to be for the bucket ${bucket}, with listFiles and readFiles, and without a right to write or delete.`,
    );
  }

  /** In the order of their names. With `folders`, only the folders at the top. */
  async function list(prefix: string, { folders = false } = {}): Promise<string[]> {
    const names: string[] = [];
    let start: string | null = null;
    do {
      const query = new URLSearchParams({ bucketId: id, maxFileCount: String(PER_PAGE) });
      // Backblaze refuses an empty one.
      if (prefix !== '') query.set('prefix', prefix);
      if (folders) query.set('delimiter', '/');
      if (start !== null) query.set('startFileName', start);
      const page = await ask(`${apiUrl}/b2api/v4/b2_list_file_names?${query}`, token);
      const files = page.files as File[];
      names.push(
        ...files
          .filter(({ action }) => action === (folders ? 'folder' : 'upload'))
          .map(({ fileName }) => fileName),
      );
      start = page.nextFileName;
    } while (start !== null);
    return names;
  }

  /** Puts a file at `path`. Fails when what arrived is not what Backblaze keeps. */
  async function download(name: string, path: string): Promise<void> {
    const url = `${downloadUrl}/file/${bucket}/${name}`;
    const response = await get(url, token, DOWNLOAD_MS);
    const hash = createHash('sha1');
    const count = new Transform({
      transform(chunk, _encoding, done) {
        hash.update(chunk);
        done(null, chunk);
      },
    });
    try {
      if (!response.body) throw new Error('it was empty');
      await pipeline(Readable.fromWeb(response.body), count, createWriteStream(path));
    } catch (error) {
      throw new CouldNotLook(`downloading ${name} failed: ${(error as Error).message}`);
    }
    if (hash.digest('hex') !== response.headers.get('x-bz-content-sha1')) {
      throw new CheckFailed(`${name} is not what was uploaded: it has another checksum.`);
    }
  }

  return { list, download };
}

// biome-ignore lint/suspicious/noExplicitAny: the shape of someone else's API, read once where it is used.
async function ask(url: string, authorization: string): Promise<any> {
  return (await get(url, authorization, ANSWER_MS)).json();
}

async function get(url: string, authorization: string, limitMs: number): Promise<Response> {
  const { pathname } = new URL(url);
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { authorization },
      signal: AbortSignal.timeout(limitMs),
    });
  } catch (error) {
    throw new CouldNotLook(`Backblaze did not answer ${pathname}: ${(error as Error).message}`);
  }
  if (!response.ok) {
    throw new CouldNotLook(
      `Backblaze refused ${pathname}: ${response.status} ${(await response.text()).trim()}`,
    );
  }
  return response;
}
