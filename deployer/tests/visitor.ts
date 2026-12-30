import { get } from 'node:http';

/** Without a number yet while it waits, and with `null` when it got no good answer. */
type Visit = { at: number; deployNumber?: number | null };

/** Visits a project every 50 ms, whether or not the visits before got an answer. */
export function visit(port: number, limit?: number) {
  const visits: Visit[] = [];
  const pending = new Set<Promise<void>>();
  const go = () => {
    const visit: Visit = { at: performance.now() };
    visits.push(visit);
    const answer = ask(port, limit).then((deployNumber) => {
      visit.deployNumber = deployNumber;
      pending.delete(answer);
    });
    pending.add(answer);
  };
  const timer = setInterval(go, 50);

  return {
    async stop(): Promise<void> {
      clearInterval(timer);
      // One more, so that what runs at the end was visited at least once.
      go();
      await Promise.all(pending);
    },
    /** Without those that still wait for their answer, of which there are none after `stop`. */
    unanswered: () => visits.filter((one) => one.deployNumber === null).length,
    /** Seconds without an answer before this version gave its first. */
    swapTime(to: number): number {
      const next = visits.findIndex((one) => one.deployNumber === to);
      const last = visits.findLastIndex((one, at) => at < next && one.deployNumber !== null);
      return secondsBetween(visits[last], visits[next]);
    },
    /**
     * Seconds from the first visit a broken version left unanswered to the first
     * answer of the other. One that crashes answers again in between, and one
     * that never answered is counted from the start of the swap.
     */
    timeBack(broken: number, other: number): number {
      const live = visits.findIndex((one) => one.deployNumber === broken);
      const fault = visits.findIndex((one, at) => at > live && one.deployNumber === null);
      const back = visits.find((one, at) => at > fault && one.deployNumber === other);
      return secondsBetween(visits[fault], back);
    },
  };
}

function secondsBetween(from: Visit | undefined, to: Visit | undefined): number {
  return from && to ? Number(((to.at - from.at) / 1000).toFixed(1)) : Number.NaN;
}

/** The deploy number that answered, or `null` without a good answer. */
export function ask(port: number, limit = 1_000): Promise<number | null> {
  return new Promise((resolve) => {
    const signal = AbortSignal.timeout(limit);
    const options = { host: '127.0.0.1', port, path: '/health', agent: false, signal };
    const request = get(options, async (response) => {
      const chunks = await response.toArray().catch(() => []);
      const complete = response.statusCode === 200 && response.complete;
      resolve(complete ? JSON.parse(Buffer.concat(chunks).toString()).deployNumber : null);
    });
    request.on('error', () => resolve(null));
  });
}
