import { execFile } from 'node:child_process';

const LIMIT_MS = 10 * 60 * 1000;

/** Writes a copy of a file to `sealed` that only the owner of the private key can open. */
export function seal(recipient: string, path: string, sealed: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const args = ['--recipient', recipient, '--output', sealed, path];
    const options = { timeout: LIMIT_MS, killSignal: 'SIGKILL' as const };
    execFile('age', args, options, (error, _stdout, stderr) => {
      if (!error) return resolve();
      reject(new Error(error.killed ? 'age took too long' : stderr.trim() || error.message));
    });
  });
}
