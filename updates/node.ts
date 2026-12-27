// Says which projects run a Node with a known security fault. `updates.yml` runs it,
// with a token of the App that can only read. It ends with 0 only when every project
// has every fix, and all could be found out. docs/updates.md says how.

import { appendFileSync } from 'node:fs';
import { api } from '../packages/platform/src/lib/github.ts';
import { CheckFailed } from '../packages/platform/src/lib/run.ts';
import { checkNode, describe, isFine } from './lib/node.ts';
import { plain } from './lib/rules.ts';

const TIMEOUT_MS = 30_000;
const { BRANCH, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;

async function read(address: string): Promise<string> {
  try {
    const answer = await fetch(address, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!answer.ok) throw new Error(`it answers ${answer.status}`);
    return await answer.text();
  } catch (error) {
    throw new CheckFailed(`${address} cannot be read: ${(error as Error).message}.`);
  }
}

/** On screen, and on the page of the run on GitHub. */
function show(text: string): void {
  console.log(text);
  if (GITHUB_STEP_SUMMARY) {
    appendFileSync(
      GITHUB_STEP_SUMMARY,
      `## The Node of every project\n\n\`\`\`\`text\n${text}\n\`\`\`\`\n`,
    );
  }
}

try {
  const report = await checkNode({ api, read, now: Date.now }, BRANCH);
  show(describe(report));
  // config.ts gets these, and then does not wait for Monday.
  const behind = report.projects.flatMap(({ repo, needs }) =>
    needs ? [`${repo}@${needs.version}`] : [],
  );
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `behind=${behind.join(' ')}\n`);
  process.exitCode = isFine(report) ? 0 : 1;
} catch (error) {
  show(`✗ Whether every Node is safe could not be found out: ${plain((error as Error).message)}`);
  process.exitCode = 1;
}
