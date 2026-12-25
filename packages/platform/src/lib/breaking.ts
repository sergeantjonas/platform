import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CheckFailed } from './run.ts';

const OASDIFF = createRequire(import.meta.url).resolve('@oasdiff/oasdiff/bin/oasdiff.js');

type Change = { text: string; operation: string; path: string };

/**
 * What a caller can no longer count on. Without an earlier contract, this only
 * finds out whether oasdiff can read the new one.
 */
export function breakingChanges(now: string, before?: string): string[] {
  // Outside the project, because oasdiff also reads settings from its folder.
  const folder = mkdtempSync(join(tmpdir(), 'contract-'));
  try {
    writeFileSync(join(folder, 'contract.json'), now);
    if (before !== undefined) writeFileSync(join(folder, 'earlier.json'), before);
    const base = before === undefined ? 'contract.json' : 'earlier.json';
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        ...[OASDIFF, 'breaking', base, 'contract.json', '--format', 'json'],
        // It only warns when a request loses a field that nobody has to send. A
        // caller that does send it would lose the value without a word.
        ...['--fail-on', 'WARN'],
      ],
      { cwd: folder, encoding: 'utf8' },
    );
    if ((status !== 0 && status !== 1) || !stdout.startsWith('[')) {
      throw new CheckFailed(
        `oasdiff cannot read the contract, or not compare it with the earlier one.\n${stderr || stdout}`,
      );
    }
    const changes: Change[] = JSON.parse(stdout);
    return changes.map(({ operation, path, text }) => `${operation} ${path}: ${text}`);
  } finally {
    rmSync(folder, { recursive: true });
  }
}
