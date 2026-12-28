import { readFile } from 'node:fs/promises';

/** Read each time, because it can be replaced. `undefined` when there is none yet. */
export async function readKey(path: string): Promise<string | undefined> {
  const key = (await readFile(path, 'utf8').catch(() => '')).trim();
  if (key === '') return undefined;
  if (!/^[\x21-\x7e]+$/.test(key)) throw new Error(`what is in ${path} is not one key`);
  return key;
}
