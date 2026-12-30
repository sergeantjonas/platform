import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Version } from './deploy.ts';

/** One line about a deploy, or about the site of one that was live. */
export type Line = {
  project: string;
  deployNumber: number;
  commit: string;
  result:
    | 'live'
    | 'failed'
    /** A secret or a port of it is not there yet. The next round looks again. */
    | 'waits'
    /** It was live, and could not be brought back. */
    | 'down'
    /** After that, it could. */
    | 'back';
  time: string;
  /** Of "failed", "waits" and "down". Lines from before this was written have none. */
  reason?: string;
};

/**
 * Adds one line about a deploy to `history.jsonl`, unless it is there already.
 * All projects share the file: each line is written in one go, so two loops
 * cannot mix theirs.
 */
export async function addToHistory(
  stateDirectory: string,
  project: string,
  { deployNumber, commit }: Version,
  result: Line['result'],
  reason?: string,
): Promise<void> {
  const history = await readHistory(stateDirectory);
  const isSame = (line: Line | undefined) =>
    line?.deployNumber === deployNumber && line.commit === commit && line.result === result;
  const own = linesOf(history).filter((line) => line?.project === project);
  // A deploy goes live or fails once. The rest is said in every round, and is only new after
  // something else of its own kind: a version can wait while the site is down.
  const isResult = result === 'live' || result === 'failed';
  const last = own.findLast((line) => line && isAboutSite(line) === isAboutSite({ result }));
  // Another secret can be missing by now. Why a site is down is told once.
  const saysMore = result === 'waits' && last?.reason !== reason;
  if (isResult ? own.some(isSame) : isSame(last) && !saysMore) return;
  // The power can go halfway a line, and the next one must not end up behind it.
  const newLine = history === '' || history.endsWith('\n') ? '' : '\n';
  const time = new Date().toISOString();
  const line: Line = { project, deployNumber, commit, result, time, ...(reason && { reason }) };
  const path = join(stateDirectory, FILE);
  await appendFile(path, `${newLine}${JSON.stringify(line)}\n`, { flush: true });
}

const FILE = 'history.jsonl';

export const isAboutSite = ({ result }: Pick<Line, 'result'>) =>
  result === 'down' || result === 'back';

export async function readHistory(stateDirectory: string): Promise<string> {
  return readFile(join(stateDirectory, FILE), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
}

/** Every line that is complete, with `undefined` in the place of one that was cut off. */
export function linesOf(history: string): (Line | undefined)[] {
  // Behind the last one is nothing yet, or half a line.
  return history.split('\n').slice(0, -1).map(parse);
}

function parse(line: string): Line | undefined {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}
