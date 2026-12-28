import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CheckFailed } from './run.ts';

const OASDIFF = createRequire(import.meta.url).resolve('@oasdiff/oasdiff/bin/oasdiff.js');

type Change = { id: string; text: string; operation: string; path: string };
/** What oasdiff calls it when something is marked, also with an end date that has passed. */
const MARKED = /-(deprecated|deprecated-with-sunset|sunset-date-too-small)$/;

/**
 * What a caller can no longer count on. Without an earlier contract, this only
 * finds out whether oasdiff can read the new one.
 */
export function breakingChanges(now: string, before?: string): string[] {
  // It only warns when a request loses a field that nobody has to send. A
  // caller that does send it would lose the value without a word.
  return askOasdiff(['breaking', '--fail-on', 'WARN'], now, before).map(describe);
}

/** What was marked as deprecated since the earlier contract, so what can go after this. */
export function newMarks(now: string, before: string): string[] {
  const changes = askOasdiff(['changelog'], now, before);
  return changes.filter(({ id }) => MARKED.test(id)).map(describe);
}

const describe = ({ operation, path, text }: Change) => `${operation} ${path}: ${text}`;

function askOasdiff([command = '', ...options]: string[], now: string, before?: string): Change[] {
  // Outside the project, because oasdiff also reads settings from its folder.
  const folder = mkdtempSync(join(tmpdir(), 'contract-'));
  try {
    writeFileSync(join(folder, 'contract.json'), now);
    if (before !== undefined) writeFileSync(join(folder, 'earlier.json'), before);
    const base = before === undefined ? 'contract.json' : 'earlier.json';
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [OASDIFF, command, base, 'contract.json', '--format', 'json', ...options],
      { cwd: folder, encoding: 'utf8' },
    );
    if ((status !== 0 && status !== 1) || !stdout.startsWith('[')) {
      throw new CheckFailed(
        `oasdiff cannot read the contract, or not compare it with the earlier one.\n${stderr || stdout}`,
      );
    }
    return JSON.parse(stdout);
  } finally {
    rmSync(folder, { recursive: true });
  }
}
