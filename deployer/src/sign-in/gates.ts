import { readFile } from 'node:fs/promises';
import { serverOf } from '../../../packages/platform/src/lib/servers.ts';
import type { Entry } from '../list.ts';
import { type Registration, signInToKeycloak } from './keycloak.ts';

/** What Keycloak calls the gate of each server. */
export const GATES: Record<string, string> = { vyoh: 'gate-vyoh', 'vyoh-argus': 'gate-argus' };

export type Settings = {
  /** On the loopback address of this server, such as `http://127.0.0.1:2200`. */
  address: string;
  /** The file with the keys: the one of the deployer, and the secret of each gate. */
  keys: string;
  /** Behind a gate, and on no list. Addresses by the name of the gate. */
  also: Record<string, string[]>;
  /** The projects of every server, or `undefined` before the first list. */
  list: () => Entry[] | undefined;
};

/** Reads `gate-argus=logs.vyoh.gg`, with a space between two of them. */
export function parseAlso(text: string): Record<string, string[]> {
  const also: Record<string, string[]> = {};
  for (const one of text.split(' ').filter(Boolean)) {
    const [, gate = '', address = ''] = /^([\w-]+)=([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/.exec(one) ?? [];
    if (!Object.values(GATES).includes(gate)) {
      throw new Error(`"${one}" is not a gate and an address, such as gate-argus=logs.vyoh.gg`);
    }
    also[gate] = [...(also[gate] ?? []), address];
  }
  return also;
}

/** The addresses behind each gate: every project that is not open for everyone. */
export function addressesOf(
  list: Entry[],
  also: Record<string, string[]>,
): { gate: string; addresses: string[] }[] {
  return Object.entries(GATES).map(([server, gate]) => {
    const own = list.filter((entry) => serverOf(entry) === server && entry.audience !== 'users');
    const addresses = new Set([...own.map((entry) => entry.address), ...(also[gate] ?? [])]);
    return { gate, addresses: [...addresses].sort() };
  });
}

/**
 * Keeps both gates registered at Keycloak, with every address where somebody can come
 * back to. All from here, so that no two write the same. Each round looks at all of it,
 * so it repairs a restored Keycloak, and what a stop left half done.
 */
export function registrar({ address, keys, also, list }: Settings) {
  return async (say: (message: string) => void): Promise<'go on'> => {
    const projects = list();
    // Not from the copy with only this server's own: it would close the other one.
    if (!projects) throw new Error('nothing is registered before the whole list is known');
    const { deployer, ...secrets } = await readKeys(keys);
    if (!deployer) {
      say(`the gates are not registered, because there is no key for the deployer in ${keys}`);
      return 'go on';
    }
    const register = await signInToKeycloak(address, deployer);
    const faults: string[] = [];
    for (const { gate, addresses } of addressesOf(projects, also)) {
      const secret = secrets[gate];
      if (!secret) {
        say(`${gate} is not registered, because it has no secret in ${keys}`);
        continue;
      }
      const wanted: Registration = {
        clientId: gate,
        description: 'Lets the owner in to the projects that are for nobody else',
        secret,
        redirectUris: addresses.map((one) => `https://${one}/oauth2/callback`),
      };
      try {
        const changed = await register(wanted);
        const names = addresses.join(', ') || 'no address';
        if (changed === 'all') say(`registered ${gate} for ${names}`);
        else if (changed) say(`put right the ${changed.join(', ')} of ${gate}, for ${names}`);
      } catch (error) {
        // The other one can still be fine.
        faults.push((error as Error).message);
      }
    }
    if (faults.length > 0) throw new Error([...new Set(faults)].join(', and '));
    return 'go on';
  };
}

/** Read each time, because it can be replaced. Only what can be a key is in the answer. */
async function readKeys(path: string): Promise<Record<string, string>> {
  const text = await readFile(path, 'utf8').catch(() => '{}');
  let keys: unknown;
  try {
    keys = JSON.parse(text);
  } catch {
    // The error of the parser would quote it.
    throw new Error(`what is in ${path} is not JSON`);
  }
  const good = Object.entries(keys ?? {}).filter(
    ([, key]) => typeof key === 'string' && /^[\x21-\x7e]{16,}$/.test(key),
  );
  return Object.fromEntries(good);
}
