// The last job of `updates.yml`: tells pulse how the run went. Red when pulse did not take
// that, because GitHub then mails, and pulse calls the bot late.

import { setTimeout as sleep } from 'node:timers/promises';
import { send } from '../packages/platform/src/lib/pulse.ts';
import { reportOf } from './lib/report.ts';

const TRIES = 3;
// Together longer than a deploy of pulse.
const TRY_AGAIN_MS = 60_000;

const { PULSE_KEY, PLANNED, JOBS, RUN, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT } = process.env;
if (!PULSE_KEY) throw new Error('There is no secret PULSE_KEY in the environment "updates".');

const report = reportOf(
  {
    id: GITHUB_RUN_ID ?? '',
    attempt: GITHUB_RUN_ATTEMPT ?? '',
    url: RUN ?? '',
    // Someone can repeat the run of yesterday before that of today.
    planned: PLANNED === 'true' && GITHUB_RUN_ATTEMPT === '1',
    jobs: JSON.parse(JOBS ?? '{}'),
  },
  new Date(),
);
const pulse = { address: 'https://pulse.vyoh.gg', key: PULSE_KEY.trim(), source: 'update-bot' };

async function tell(attempt = 1): Promise<string | undefined> {
  try {
    return (await send(pulse, report)).refused;
  } catch (error) {
    if (attempt === TRIES) throw error;
    console.log(`${(error as Error).message}. Trying again.`);
    await sleep(TRY_AGAIN_MS);
    return tell(attempt + 1);
  }
}

const refused = await tell();
if (refused) throw new Error(`pulse refused this report: ${refused}`);
console.log(`pulse has the report: ${JSON.stringify(report.data)}`);
