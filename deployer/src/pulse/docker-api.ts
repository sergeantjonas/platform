import { request } from 'node:http';

const SOCKET = '/var/run/docker.sock';
// The oldest version that Docker 29 was said to keep, and it has all that is asked here.
const VERSION = 'v1.44';
const LIMIT_MS = 10_000;

/**
 * Asks Docker itself, without its command. A report needs three answers about every
 * container each minute, and a command takes about 10 MB for each. The numbers of a
 * container are not in the command's answers either, only rounded for a reader.
 *
 * Returns `undefined` for what is not there.
 */
export function askDocker<Answer>(path: string): Promise<Answer | undefined> {
  return new Promise((resolve, reject) => {
    const signal = AbortSignal.timeout(LIMIT_MS);
    const options = { socketPath: SOCKET, path: `/${VERSION}${path}`, agent: false, signal };
    const fail = (error: Error) =>
      reject(new Error(`Docker gave no answer: ${signal.aborted ? 'it took too long' : error}`));
    const asked = request(options, async (response) => {
      try {
        const text = Buffer.concat(await response.toArray()).toString();
        if (response.statusCode === 404) return resolve(undefined);
        if (response.statusCode !== 200) throw new Error(text.trim());
        resolve(JSON.parse(text));
      } catch (error) {
        fail(error as Error);
      }
    });
    asked.on('error', fail);
    asked.end();
  });
}
