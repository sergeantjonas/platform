// Lets the job `release` wait until the pipeline is done with every earlier merge, when
// this one raised the version. Merges are checked at the same time, so a later one can be
// ready first, and versions have to reach npm in the order of the merges. The pipeline
// runs it with the Node of GitHub's machine, so it uses no library:
//
//   GH_TOKEN=... node packages/create/scripts/turn.ts

import { setTimeout as sleep } from 'node:timers/promises';
import { api, mustHave } from '../../platform/src/lib/github.ts';
import { CheckFailed } from '../../platform/src/lib/run.ts';
import { earlierIn, type Run } from './earlier.ts';
import { readVersion } from './version.ts';

const { GITHUB_REPOSITORY, GITHUB_RUN_NUMBER } = process.env;
/** Many more than ever go at the same time. */
const RUNS = `repos/${GITHUB_REPOSITORY}/actions/workflows/pipeline.yml/runs?branch=main&event=push&per_page=100`;

/** What this one still waits for, or `undefined` when nothing. */
function reasonToWait(): string | undefined {
  const { workflow_runs } = mustHave<{ workflow_runs: Run[] }>(api, RUNS);
  const earlier = earlierIn(workflow_runs, Number(GITHUB_RUN_NUMBER));
  if (earlier === undefined) return 'GitHub does not list this run yet.';
  return earlier.length > 0 ? `Waits for the runs ${earlier.join(', ')}.` : undefined;
}

/** The same, for when GitHub answered before: one answer that fails is no reason to stop. */
function reasonToWaitOn(): string | undefined {
  try {
    return reasonToWait();
  } catch (error) {
    if (error instanceof CheckFailed) return error.message;
    throw error;
  }
}

try {
  const { version, isRaised } = readVersion();
  // Also when nothing has to wait, so that a fault in it shows before there is a version.
  let reason = reasonToWait();
  if (isRaised) {
    while (reason !== undefined) {
      console.log(reason);
      await sleep(30_000);
      reason = reasonToWaitOn();
    }
    console.log(`No earlier merge is in the pipeline, so ${version} can be offered.`);
  } else {
    console.log(`The version is still ${version}, so nothing has to wait.`);
  }
} catch (error) {
  if (!(error instanceof CheckFailed)) throw error;
  console.error(`\n✗ ${error.message}`);
  process.exitCode = 1;
}
