import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, inject, type TestContext, test } from 'vitest';
import { SERVERS } from '../../packages/platform/src/lib/servers.ts';
import type { Entry } from '../src/list.ts';
import { addressesOf, GATES, parseAlso, registrar } from '../src/sign-in/gates.ts';
import { standInForKeycloak } from './stand-ins.ts';

const entry = (name: string, more: Partial<Entry> = {}): Entry => ({
  ...{ name, address: `${name}.vyoh.gg`, repo: `someone/${name}`, port: 2100, audience: 'me' },
  ...more,
});
const SECRETS = { 'gate-vyoh': 'a-secret-of-gate-vyoh', 'gate-argus': 'a-secret-of-gate-argus' };
const at = (...names: string[]) => names.map((name) => `https://${name}.vyoh.gg/oauth2/callback`);

async function start(context: TestContext, also = {}) {
  const keycloak = await standInForKeycloak(context);
  const keys = join(await mkdtemp(join(inject('stateDirectory'), 'keys-')), 'keycloak-keys');
  const writeKeys = (content: object | string) =>
    writeFile(keys, typeof content === 'string' ? content : JSON.stringify(content));
  await writeKeys({ deployer: keycloak.key, ...SECRETS });
  const said: string[] = [];
  let list: Entry[] | undefined;
  const round = registrar({ address: keycloak.address, keys, also, list: () => list });
  return {
    keycloak,
    said,
    writeKeys,
    /** One round with this list. */
    round: (...projects: Entry[]) => {
      list = projects;
      return round((message) => said.push(message));
    },
    withoutList: () => round((message) => said.push(message)),
    writes: () => keycloak.requests.filter((one) => one === 'POST' || one === 'PUT').length,
  };
}

test('every server has a gate', () => {
  expect(Object.keys(GATES)).toEqual(SERVERS);
});

test('a project that is not open for everyone is behind the gate of its server', () => {
  const list = [
    entry('books'),
    entry('hello', { audience: 'users' }),
    entry('console', { server: 'vyoh-argus' }),
  ];
  expect(addressesOf(list, parseAlso('gate-argus=logs.vyoh.gg'))).toEqual([
    { gate: 'gate-vyoh', addresses: ['books.vyoh.gg'] },
    { gate: 'gate-argus', addresses: ['console.vyoh.gg', 'logs.vyoh.gg'] },
  ]);
});

test.each([
  'logs.vyoh.gg',
  'gate-other=logs.vyoh.gg',
  'gate-argus=https://logs.vyoh.gg',
  'gate-argus=*.vyoh.gg',
])('%s is refused as an address of a gate', (text) => {
  expect(() => parseAlso(text)).toThrow('is not a gate and an address');
});

describe.concurrent('both gates', () => {
  test('are registered, and nothing is written when all is as it should be', async (context) => {
    const { keycloak, round, said, writes } = await start(context);
    await round(entry('books'), entry('console', { server: 'vyoh-argus' }));
    expect(keycloak.clients.get('gate-vyoh')).toMatchObject({
      secret: SECRETS['gate-vyoh'],
      redirectUris: at('books'),
      fullScopeAllowed: false,
      directAccessGrantsEnabled: false,
      attributes: { 'pkce.code.challenge.method': 'S256' },
    });
    expect(keycloak.backTo('gate-argus')).toEqual(at('console'));
    expect(said).toEqual([
      'registered gate-vyoh for books.vyoh.gg',
      'registered gate-argus for console.vyoh.gg',
    ]);
    await round(entry('console', { server: 'vyoh-argus' }), entry('books'));
    expect(writes()).toBe(2);
  });

  test('follow the list: two at once, one that moves, one that opens and one that goes', async (context) => {
    const { keycloak, round, writes } = await start(context);
    await round(entry('books'));
    await round(entry('books'), entry('notes'), entry('films'));
    // In one write, so that neither can undo the other.
    expect(writes()).toBe(3);
    expect(keycloak.backTo('gate-vyoh')).toEqual(at('books', 'films', 'notes'));
    // Keycloak gives them in any order.
    (keycloak.backTo('gate-vyoh') as string[]).reverse();
    await round(entry('books'), entry('notes'), entry('films'));
    expect(writes()).toBe(3);
    await round(entry('books', { server: 'vyoh-argus' }), entry('notes', { audience: 'users' }));
    expect(keycloak.backTo('gate-vyoh')).toEqual([]);
    expect(keycloak.backTo('gate-argus')).toEqual(at('books'));
  });

  test('are put right when Keycloak was restored, or changed by hand', async (context) => {
    const { keycloak, round, said } = await start(context);
    await round(entry('books'));
    const gate = keycloak.clients.get('gate-vyoh');
    if (!gate) throw new Error('It is not there.');
    keycloak.clients.delete('gate-argus');
    const byHand = { secret: 'an old one', fullScopeAllowed: true, webOrigins: ['*'] };
    keycloak.clients.set('gate-vyoh', { ...gate, ...byHand, name: 'Named by hand' });
    await round(entry('books'));
    expect(keycloak.clients.get('gate-vyoh')).toEqual({ ...gate, name: 'Named by hand' });
    expect(keycloak.clients.has('gate-argus')).toBe(true);
    expect(said.slice(2)).toEqual([
      'put right the fullScopeAllowed, webOrigins, secret of gate-vyoh, for books.vyoh.gg',
      'registered gate-argus for no address',
    ]);
  });

  test('wait for a whole list, and for their keys', async (context) => {
    const { keycloak, round, withoutList, writeKeys, said } = await start(context);
    await expect(withoutList()).rejects.toThrow('before the whole list is known');
    await writeKeys({ ...SECRETS });
    await round(entry('books'));
    expect(said.join()).toContain('there is no key for the deployer');
    expect(keycloak.requests).toEqual([]);
    // As when it is being written.
    await writeKeys('{"deployer": "a-key-that-is-cut-o');
    await expect(round(entry('books'))).rejects.toThrow(/^what is in \S+ is not JSON$/);
    await writeKeys({
      deployer: keycloak.key,
      'gate-argus': SECRETS['gate-argus'],
      'gate-vyoh': '',
    });
    await round(entry('books'));
    expect([...keycloak.clients.keys()]).toEqual(['gate-argus']);
    expect(said.at(-2)).toContain('gate-vyoh is not registered, because it has no secret');
  });

  test('say what is wrong without a secret in it', async (context) => {
    const { keycloak, round, writeKeys } = await start(context);
    const tries: [string, () => unknown, string][] = [
      // After a restore, until the settings are brought in again.
      [
        'another key',
        () => writeKeys({ deployer: 'the-key-from-before', ...SECRETS }),
        'does not take the key',
      ],
      ['away', () => (keycloak.state = 'away'), 'Keycloak cannot be reached'],
      ['hangs', () => (keycloak.state = 'hangs'), 'Keycloak gave no answer within 5 seconds'],
    ];
    for (const [what, change, message] of tries) {
      await change();
      const error = await round(entry('books')).then(() => '', String);
      expect(error, what).toContain(message);
      expect(error, what).not.toMatch(/secret|the-key-from-before/);
    }
  });
});
