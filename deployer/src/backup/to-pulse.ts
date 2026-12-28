import { type Fact, send } from '../../../packages/platform/src/lib/pulse.ts';
import { readKey } from '../pulse/key.ts';
import type { ToPulse } from './every-night.ts';
import type { Result } from './night.ts';

export type Settings = {
  /** Such as `https://pulse.vyoh.gg`. */
  address: string;
  /** The file with the key. */
  key: string;
  server: string;
  log: (message: string) => void;
};

/** Tells pulse how the nights of this server went. */
export function toPulse({ address, key: path, server, log }: Settings): ToPulse {
  return {
    factOf: (result, nextBefore) => factOf(server, result, nextBefore, new Date()),
    async tell(fact) {
      const key = await readKey(path);
      if (key === undefined) throw new Error(`pulse hears nothing, because ${path} has no key`);
      const { refused } = await send({ address, key, source: `backups.${server}` }, fact);
      log(refused ? `pulse refused this report: ${refused}` : 'pulse has the report');
    },
  };
}

export function factOf(
  server: string,
  { ok, faults, databases }: Result,
  nextBefore: Date,
  now: Date,
): Fact {
  const time = now.toISOString();
  return {
    // A night that is done again is a new fact, and one that is sent again is not.
    id: `${server}/${time}`,
    type: 'gg.vyoh.backups',
    subject: server,
    time,
    data: {
      outcome: ok ? 'ok' : 'failed',
      ...(ok ? {} : { text: faults.join('; ') }),
      nextBefore: nextBefore.toISOString(),
      databases,
    },
  };
}
