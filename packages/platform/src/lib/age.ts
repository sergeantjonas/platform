import { spawnSync } from 'node:child_process';
import { CheckFailed, read } from './run.ts';

export function needAge(): void {
  if (read('age', ['--version']) === undefined) {
    throw new CheckFailed('age does not answer. Install it with `brew install age`.');
  }
}

/** Returns a text that only these can open. It goes in as input, so no list of processes has it. */
export function seal(text: string, recipients: string[]): string {
  const to = recipients.flatMap((recipient) => ['--recipient', recipient]);
  const { status, stdout, stderr } = spawnSync('age', ['--armor', ...to], {
    input: text,
    encoding: 'utf8',
  });
  if (status !== 0)
    throw new CheckFailed(`age could not seal it: ${stderr?.trim() || 'it did not start'}`);
  return stdout;
}
