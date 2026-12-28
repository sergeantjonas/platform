import { askForText, tryAgain } from './ask.ts';
import type { Result } from './night.ts';

const ANSWER_MS = 30_000;
// They keep the first 100 kB.
const MOST = 90_000;

/** Tells healthchecks.io how a night went. It sends the mails. */
export async function reportTo(
  address: string,
  { ok, report }: Pick<Result, 'ok' | 'report'>,
  retryAfterMs: number,
  log: (message: string) => void,
): Promise<void> {
  await tryAgain(
    async () => {
      const { status, text } = await askForText('reporting', ok ? address : `${address}/fail`, {
        send: { text: report.slice(0, MOST) },
        limitMs: ANSWER_MS,
      });
      // It also says 200 when it does not know the check, with more behind the OK.
      if (text.trim() !== 'OK') throw new Error(`reporting: ${status} ${text.slice(0, 200)}`);
    },
    retryAfterMs,
    log,
  );
}
