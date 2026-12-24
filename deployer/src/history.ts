import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Version } from './deploy.ts';

/**
 * Adds one line about a deploy to `history.jsonl`, unless it is there already.
 * All projects share the file: each line is written in one go, so two loops
 * cannot mix theirs.
 */
export async function addToHistory(
  stateDirectory: string,
  project: string,
  { deployNumber, commit }: Version,
  result: 'live' | 'failed',
): Promise<void> {
  const path = join(stateDirectory, 'history.jsonl');
  const history = await readFile(path, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const start = JSON.stringify({ project, deployNumber, commit, result }).slice(0, -1);
  if (history.split('\n').some((line) => line.startsWith(start) && line.endsWith('}'))) return;
  // The power can go halfway a line, and the next one must not end up behind it.
  const newLine = history === '' || history.endsWith('\n') ? '' : '\n';
  const line = `${start},"time":"${new Date().toISOString()}"}\n`;
  await appendFile(path, newLine + line, { flush: true });
}
