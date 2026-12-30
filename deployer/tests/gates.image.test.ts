import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, inject, type TestContext, test } from 'vitest';
import { deployerContainer, entryOf } from './deployer.ts';
import { publish, removeAfterwards } from './projects.ts';
import { writeDeploy, writeList } from './repos.ts';
import { standInForKeycloak } from './stand-ins.ts';

const SECRETS = { 'gate-vyoh': 'a-secret-of-gate-vyoh', 'gate-argus': 'a-secret-of-gate-argus' };
const mine = (name: string, server = 'vyoh') => ({
  ...entryOf(name, server === 'vyoh' ? 2130 : 2132),
  audience: 'me' as const,
  server,
});
const at = (...entries: { address: string }[]) =>
  entries.map(({ address }) => `https://${address}/oauth2/callback`).sort();

/** The deployer as it is on the server where Keycloak runs. */
async function start(name: string, context: TestContext) {
  const keycloak = await standInForKeycloak(context);
  const deployer = await deployerContainer(name, inject('registry'), context.onTestFinished, {
    more: [
      ...['--env', `KEYCLOAK=${keycloak.address}`, '--env', 'KEYCLOAK_KEYS=/repos/keycloak-keys'],
      ...['--env', 'ALSO_BEHIND_GATE=gate-argus=logs.example.com'],
    ],
  });
  const keys = JSON.stringify({ deployer: keycloak.key, ...SECRETS });
  await writeFile(join(deployer.repos, 'keycloak-keys'), keys);
  return { keycloak, deployer };
}

describe.concurrent('the gates and the deployer', () => {
  test('a Keycloak that hangs or is away holds up no deploy', async (context) => {
    const { expect, onTestFinished } = context;
    const { keycloak, deployer } = await start('gates-hang', context);
    keycloak.state = 'hangs';
    const project = { ...entryOf('behind-gate', 2131), audience: 'me' as const };
    removeAfterwards(project, onTestFinished);
    await publish(project, 'none');
    writeList(deployer.repos, [project]);
    writeDeploy(deployer.repos, project, 1, 'none');
    await deployer.start();
    await deployer.says('sign-in: Keycloak gave no answer within 5 seconds');
    await deployer.says(`${project.name}: 1 is live`);
    keycloak.state = 'away';
    await deployer.says('sign-in: Keycloak cannot be reached');
    expect(keycloak.clients.size).toBe(0);

    keycloak.state = 'fine';
    await deployer.says('sign-in: the last error is over');
    expect(keycloak.backTo('gate-vyoh')).toEqual(at(project));
    expect(keycloak.backTo('gate-argus')).toEqual(at({ address: 'logs.example.com' }));
    const log = await deployer.log();
    // Once, and not at every round.
    for (const message of ['no answer', 'cannot be reached'])
      expect(log.filter((line) => line.includes(message))).toHaveLength(1);
    for (const secret of [keycloak.key, ...Object.values(SECRETS)])
      expect(log.join('\n')).not.toContain(secret);
  });

  test('one that is stopped between the two goes on where it was', async (context) => {
    const { expect } = context;
    const { keycloak, deployer } = await start('gates-stopped', context);
    const [here, there] = [mine('here'), mine('there', 'vyoh-argus')];
    writeList(deployer.repos, [here, there]);
    keycloak.hangsAtWrite = 2;
    await deployer.start();
    const writes = () => keycloak.requests.filter((one) => one === 'POST' || one === 'PUT').length;
    await expect.poll(writes, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
    await deployer.kill();
    expect([...keycloak.clients.keys()]).toEqual(['gate-vyoh']);
    keycloak.hangsAtWrite = undefined;
    // The list changed meanwhile, and the copy that it starts with is the old one.
    const logs = { address: 'logs.example.com' };
    const more = { ...mine('more', 'vyoh-argus'), port: 2133 };
    writeList(deployer.repos, [here, there, more]);
    const before = writes();
    await deployer.start();
    await deployer.says('sign-in: registered gate-argus');
    expect(writes()).toBe(before + 1);
    expect(keycloak.backTo('gate-vyoh')).toEqual(at(here));
    expect(keycloak.backTo('gate-argus')).toEqual(at(logs, more, there));

    // A list with a mistake changes nothing there either.
    writeList(deployer.repos, [here, here]);
    await deployer.says('so nothing changes');
    const rounds = () => keycloak.requests.filter((one) => one === 'sign in').length;
    const now = rounds();
    await expect.poll(rounds, { timeout: 10_000 }).toBeGreaterThan(now + 1);
    expect(keycloak.backTo('gate-argus')).toEqual(at(logs, more, there));
    // A project that moves is behind the other gate a round later.
    writeList(deployer.repos, [{ ...here, server: 'vyoh-argus' }, there]);
    await expect.poll(() => keycloak.backTo('gate-vyoh'), { timeout: 10_000 }).toEqual([]);
    await expect
      .poll(() => keycloak.backTo('gate-argus'), { timeout: 10_000 })
      .toEqual(at(here, { address: 'logs.example.com' }, there));
  });

  test('the one on the other server registers nothing', async (context) => {
    const { expect, onTestFinished } = context;
    const { keycloak, deployer } = await start('gates-first', context);
    const there = mine('there', 'vyoh-argus');
    writeList(deployer.repos, [there]);
    const settings = { server: 'vyoh-argus', repos: deployer.repos };
    const registry = inject('registry');
    const second = await deployerContainer('gates-second', registry, onTestFinished, settings);
    await second.start();
    await second.says(`the list has ${there.name}`);
    // It would have done so by now: it looks every second.
    await second.says('cannot use its deploy.json');
    await new Promise((done) => setTimeout(done, 3_000));
    expect(keycloak.requests).toEqual([]);
    expect((await second.log()).join()).not.toContain('sign-in');
    // The first one does it for both.
    await deployer.start();
    await deployer.says('sign-in: registered gate-argus');
    expect(keycloak.backTo('gate-argus')).toEqual(at({ address: 'logs.example.com' }, there));
  });
});
