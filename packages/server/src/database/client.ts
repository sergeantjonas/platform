import { Client, type ClientConfig, type Pool } from 'pg';

// Before it, a query can wait `CONNECT_MS` for a connection, and the look after it
// can take twice `CHECK_STEP_MS`, both in `open.ts`. Together, and with
// `ON_ITS_WAY_MS`, that has to stay within the 8 seconds that a server has to stop.
const SILENT_MS = 4_000;
const AGAIN_MS = 1_000;
// Postgres is done with a query just before the last of its answer is here.
const ON_ITS_WAY_MS = 200;

/**
 * A connection that ends when it waits for nothing. Postgres keeps the limits on
 * a query, and nobody hears of that when the network is gone or Postgres hangs.
 * `keepAlive` does not see a query that was sent after that, and `query_timeout`
 * would also end one that its transaction gave more time.
 */
export function clientThatAsks(
  others: Pool,
  warn: (message: string) => void,
): new (
  config?: ClientConfig,
) => Client {
  return class extends Client {
    // biome-ignore lint/suspicious/noExplicitAny: `pg` has a form for each way to call it.
    override query(...asked: any[]): any {
      // A cursor or a stream has no end that shows here.
      if (typeof asked[0]?.submit === 'function') {
        // @ts-expect-error: the same forms.
        return super.query(...asked);
      }
      let timer: NodeJS.Timeout | undefined;
      let waits = true;
      const done = () => {
        waits = false;
        clearTimeout(timer);
      };
      const giveUp = (why: string) => {
        warn(`ended a connection to the database: ${why}`);
        // Its query then fails, and the pool makes another one.
        this.end().catch(() => {});
      };
      const giveUpOnIdle = () => {
        if (waits) giveUp('Postgres does not work on its query');
      };
      const look = async () => {
        const found = await lookAt(others, this);
        if (!waits) return;
        if (found === 'at work') timer = setTimeout(look, AGAIN_MS);
        else if (found !== 'idle') giveUp(`no word from Postgres, ${found.message}`);
        // A server that was busy reads what came in before it gives up.
        else timer = setTimeout(() => setImmediate(giveUpOnIdle), ON_ITS_WAY_MS);
      };

      const callback = asked.at(-1);
      if (typeof callback === 'function') {
        asked[asked.length - 1] = (...answer: unknown[]) => {
          done();
          callback(...answer);
        };
      }
      // @ts-expect-error: the same forms.
      const answer = super.query(...asked);
      if (typeof callback !== 'function') {
        // With the callback in its first argument, `pg` returns nothing.
        if (typeof answer?.then !== 'function') return answer;
        answer.then(done, done);
      }
      timer = setTimeout(look, SILENT_MS);
      return answer;
    }
  };
}

/** Whether Postgres is busy with what this connection asked. */
async function lookAt(others: Pool, client: Client): Promise<'at work' | 'idle' | Error> {
  const { processID } = client as unknown as { processID: number };
  const sql = `select from pg_stat_activity where pid = $1 and state = 'active'`;
  try {
    return (await others.query(sql, [processID])).rowCount === 1 ? 'at work' : 'idle';
  } catch (error) {
    return error as Error;
  }
}
