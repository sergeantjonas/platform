import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, inject, type TestContext, test } from 'vitest';
import { service } from '../../packages/platform/src/lib/service.ts';
import { startCheck, startMigration, takeDown } from '../src/compose.ts';
import { databaseUrlIn } from '../src/database.ts';
import { deploy, type Project, resume, type Version } from '../src/deploy.ts';
import { type Container, containersOf, docker } from '../src/docker.ts';
import { readFacts, writeFacts } from '../src/files.ts';
import { appsOf, containersFor, historyOf, killAt, liveProject } from './halfway.ts';
import { folders, publish, versionOf } from './projects.ts';
import { PREFIX } from './versions.ts';
import { ask, visit } from './visitor.ts';

// Every `web` in here is only healthy when it reaches an `api` of its own version. So a
// version that is live has found its own.

/** Such as `api:1:running web:2:created`. In one command, as `stateOf` does it. */
async function partsOf(composeProject: string): Promise<string> {
  const format =
    '{{.Label "com.docker.compose.service"}}:{{.Label "gg.vyoh.deploy-number"}}:{{.State}}';
  const filter = `label=com.docker.compose.project=${composeProject}`;
  const containers = await docker(['ps', '--all', '--filter', filter, '--format', format]);
  return containers.split('\n').sort().join(' ');
}

/** `web` asks `api` first, and a busy machine can need more than a second for the two. */
const PATIENCE_MS = 3_000;
const LIVE_1 = 'api:1:running web:1:running';
const LIVE_2 = 'api:2:running web:2:running';
const quiet = { ...folders, log: () => {} };

async function deployAndListen(
  project: Project,
  version: Version,
  secrets = {},
  listen: (message: string) => void = () => {},
) {
  const said: string[] = [];
  const log = (message: string) => {
    said.push(message);
    listen(message);
  };
  const openSecrets = async () => ({ secrets });
  const outcome = await deploy(project, version, { ...folders, openSecrets, log });
  return { outcome, said };
}

/** The names of what a container got, and the networks that it is in. */
async function insideOf(composeProject: string, name: string) {
  const container = (await containersOf(composeProject)).find((one) => one.service === name);
  const [found] = JSON.parse(await docker(['container', 'inspect', container?.id ?? '']));
  const variables: string[] = found.Config.Env.map((one: string) => one.split('=')[0]);
  const ours = ['API_KEY', 'DATABASE_URL', 'DEPLOY_CHECK', 'DEPLOY_NUMBER'];
  return {
    variables: variables.filter((one) => ours.includes(one)).sort(),
    networks: Object.keys(found.NetworkSettings.Networks).sort(),
    memory: found.HostConfig.Memory / 1024 ** 2,
  };
}

const containerOf = async ({ name }: Project, service: string) =>
  (await containersOf(name)).find((one) => one.service === service);

/** Docker can say that this failed, because the container is gone before the command is. */
async function end(container: Container | undefined) {
  if (!container) throw new Error('there is no container to end');
  await docker(['exec', container.id, 'sh', '-c', 'kill 1']).catch(() => {});
}

/** Lets a container end, and waits until Docker has started it again. */
async function crash(project: Project, service: string, { expect }: Pick<TestContext, 'expect'>) {
  const before = await containerOf(project, service);
  await end(before);
  const isBack = async () => {
    const after = await containerOf(project, service);
    return after?.status === 'running' && after.restarts > (before?.restarts ?? 0);
  };
  await expect.poll(isBack, { timeout: 30_000 }).toBe(true);
}

const startOf = async (project: Project, service: string) => {
  const container = await containerOf(project, service);
  const format = '{{.State.StartedAt}}';
  return docker(['container', 'inspect', '--format', format, container?.id ?? '']);
};

const stopDatabase = ({ name }: Project) =>
  docker(['compose', '--project-name', `${name}_database`, 'stop', '--timeout', '0']);

describe.concurrent('a project with one container', () => {
  test('has the same files as before there were several', async (context) => {
    const { expect } = context;
    const fault = 'none, with a secret, with a database';
    const secrets = { API_KEY: 'one' };
    const live = await liveProject('as-before', 2112, context, [fault, 'none'], secrets);
    const { project, directory, good } = live;
    const databaseUrl = await databaseUrlIn(directory);
    const given = { containers: await containersFor(project, fault), databaseUrl, secrets };
    const limits = { memory: 256, cpus: 1 };
    await startMigration(project, good, directory, { limits, databaseUrl });
    await takeDown(`${project.name}_migrate`);
    await startCheck(project, good, directory, given);

    // As text, because Compose starts a container again when something in it moves.
    const textOf = (file: string) => readFileSync(join(directory, file), 'utf8');
    const labels = { 'gg.vyoh.deploy-number': '1' };
    const own = { ...service(good, limits), labels };
    const networks = { database: { name: `${project.name}_database`, external: true } };
    const write = (name: string, app: object) =>
      `${JSON.stringify({ name, services: { app }, networks }, null, 2)}\n`;
    const variables = { DEPLOY_NUMBER: '1', DATABASE_URL: databaseUrl };
    // biome-ignore lint/suspicious/noTemplateCurlyInString: Compose fills it in.
    const API_KEY = '${SECRET_API_KEY:?}';
    expect(textOf('compose.yaml')).toBe(
      write(project.name, {
        ...own,
        environment: { API_KEY, ...variables },
        ports: ['127.0.0.1:2112:3000'],
        restart: 'unless-stopped',
        networks: ['default', 'database'],
      }),
    );
    expect(textOf('check.yaml')).toBe(
      write(`${project.name}_check`, {
        ...own,
        environment: {
          API_KEY,
          DEPLOY_NUMBER: '1',
          DEPLOY_CHECK: 'true',
          DATABASE_URL: databaseUrl,
        },
        networks: ['default', 'database'],
      }),
    );
    expect(textOf('migrate.yaml')).toBe(
      write(`${project.name}_migrate`, {
        ...own,
        environment: variables,
        healthcheck: { disable: true },
        command: ['node', 'src/server/migrate.ts'],
        networks: ['database'],
      }),
    );
  });

  test('grows, also when that is stopped while the old one makes way', async (context) => {
    const { expect } = context;
    const fault = 'several, and the api with a secret, with a database';
    const secrets = { API_KEY: 'one' };
    const faults = ['is slow to stop', fault] as const;
    const live = await liveProject('grows', 2110, context, [...faults], {}, { api: 2111 });
    const { project, directory, broken: newer } = live;
    const { name } = project;
    const look = () => partsOf(name);
    // Docker can still be stopping it at the first, and at the last it is gone.
    for (const state of ['running', 'exited', 'removed']) {
      await killAt('making way for 2', /^app:1:running$/, project, newer, look, secrets);
      // The kill can also come before Docker was asked to stop it, so this makes sure.
      if (state !== 'running') await docker(['stop', `${name}-app-1`]);
      if (state === 'removed') await docker(['rm', `${name}-app-1`]);
      expect((await resume(project, quiet)).lost).toBeUndefined();
      expect(await look()).toBe('app:1:running');
      expect(await ask(2110)).toBe(1);
      expect((await readFacts(directory)).stoppedToSwap).toBeUndefined();
    }

    let check: Promise<unknown> | undefined;
    const log = (message: string) => {
      // The check is over by then, and its file is what started it.
      if (message === 'swapping to 2') {
        check = Promise.resolve(JSON.parse(readFileSync(join(directory, 'check.yaml'), 'utf8')));
      }
    };
    const openSecrets = async () => ({ secrets });
    const outcome = await deploy(project, newer, { ...folders, openSecrets, log });
    expect(outcome).toEqual({ result: 'live', running: 2 });
    expect(await look()).toBe(LIVE_2);
    expect([await ask(2110), await ask(2111)]).toEqual([2, 2]);
    expect(await insideOf(name, 'web')).toEqual({
      variables: ['DEPLOY_NUMBER'],
      networks: [`${name}_default`],
      memory: 256,
    });
    expect(await insideOf(name, 'api')).toEqual({
      variables: ['API_KEY', 'DATABASE_URL', 'DEPLOY_NUMBER'],
      networks: [`${name}_database`, `${name}_default`],
      memory: 320,
    });
    const { web, api } = ((await check) as { services: Record<string, object> }).services;
    expect(web).toMatchObject({ environment: { DEPLOY_CHECK: 'true', DEPLOY_NUMBER: '2' } });
    expect(JSON.stringify(web)).not.toMatch(/API_KEY|DATABASE_URL|"ports"/);
    expect(api).toMatchObject({ mem_limit: '320m', networks: ['default', 'database'] });
    const migration = JSON.parse(readFileSync(join(directory, 'migrate.yaml'), 'utf8'));
    expect(migration.services).toMatchObject({ app: { mem_limit: '320m' } });
    expect(JSON.stringify(migration)).not.toContain('API_KEY');
    expect((await readFacts(directory)).stoppedToSwap).toBeUndefined();
  });

  test('is started once when it is slow to come back', async (context) => {
    const { expect } = context;
    const live = await liveProject('slow-back', 2129, context, ['never healthy', 'several']);
    const { project, directory, good } = live;
    const idsOf = async () => (await containersOf(project.name)).map(({ id }) => id);
    const first = await idsOf();
    await writeFacts(directory, { lastGood: good, failed: [2], stoppedToSwap: true });
    expect((await resume(project, quiet)).lost?.message).toContain('it does not answer');
    const second = await idsOf();
    expect(second).not.toEqual(first);
    await resume(project, quiet);
    expect(await idsOf()).toEqual(second);
  });

  test('comes back when a container of the next version cannot start', async (context) => {
    const { expect, onTestFinished } = context;
    const holder = `${PREFIX}holds-2116`;
    const { local } = inject('versions').none;
    onTestFinished(async () => void (await docker(['rm', '--force', holder])));
    await docker(['run', '--detach', '--name', holder, '--publish', '127.0.0.1:2116:1', local]);
    const ports = { api: 2116 };
    const live = await liveProject('taken', 2115, context, ['none', 'several'], {}, ports);
    const { project, directory, broken } = live;
    const { outcome } = await deployAndListen(project, broken);
    expect(outcome).toMatchObject({
      result: 'failed',
      reason: expect.stringMatching(/^api could not start: .*2116/),
      running: 1,
    });
    expect(await partsOf(project.name)).toBe('app:1:running');
    expect(await ask(2115)).toBe(1);
    expect((await readFacts(directory)).stoppedToSwap).toBeUndefined();
  });
});

describe.concurrent('a project with several containers', () => {
  test('keeps its version when one of the next breaks in the check', async (context) => {
    const { expect } = context;
    const faults = ['several', 'several, and the api is never healthy'] as const;
    const live = await liveProject('checked', 2113, context, [...faults], {}, { api: 2114 });
    const { project, directory, good, broken } = live;
    const before = await appsOf(project);
    const visitors = [visit(2113, PATIENCE_MS), visit(2114, PATIENCE_MS)];
    const { outcome, said } = await deployAndListen(project, broken);
    // The new `web` was healthy only because it asked the new `api`, which says its number.
    const reason = 'api was not healthy within 30 seconds';
    expect(outcome).toEqual({ result: 'failed', reason, running: 1 });
    expect(said).not.toContain('swapping to 2');

    await publish(project, 'several, and the api cannot start');
    const next = versionOf(project, 3, 'several, and the api cannot start');
    expect((await deployAndListen(project, next)).outcome).toMatchObject({
      result: 'failed',
      reason: expect.stringMatching(/^api could not start: .*no-such-program/),
      running: 1,
    });
    for (const visitor of visitors) await visitor.stop();
    expect(visitors.map((visitor) => visitor.unanswered())).toEqual([0, 0]);
    expect(await appsOf(project)).toEqual(before);
    expect(await partsOf(`${project.name}_check`)).toBe('');
    expect(await historyOf(project)).toEqual(['2 failed', '3 failed']);

    // As after a stop while it made way, and it cannot come back whole without that port.
    await writeFacts(directory, { lastGood: good, failed: [2, 3], stoppedToSwap: true });
    const { lost } = await resume({ ...project, ports: {} }, quiet);
    expect(lost?.message).toContain('the list has no port for api');
    expect(await appsOf(project)).toEqual(before);
  });

  test('loses the container that the next version does not have', async (context) => {
    const { expect } = context;
    const faults = ['several, and the api is slow to stop', 'none'] as const;
    const live = await liveProject('shrinks', 2117, context, [...faults], {}, { api: 2118 });
    const { project, broken: smaller } = live;
    const look = () => partsOf(project.name);
    await killAt('making way for 2', /^api:1:running web:1:\w+$/, project, smaller, look);
    expect((await resume(project, quiet)).lost).toBeUndefined();
    expect(await look()).toBe('api:1:running web:1:running');
    expect((await deployAndListen(project, smaller)).outcome).toEqual({
      result: 'live',
      running: 2,
    });
    expect(await partsOf(project.name)).toBe('app:2:running');
    expect([await ask(2117), await ask(2118)]).toEqual([2, null]);
  });

  test('takes the ports that the list has by then', async (context) => {
    const { expect } = context;
    const live = await liveProject(
      'ports',
      2119,
      context,
      ['several', 'several'],
      {},
      { api: 2120 },
    );
    const { project, broken: next } = live;
    // The other way around, so neither can start before both old ones are gone.
    const moved = { ...project, port: 2120, ports: { api: 2119 } };
    const before = await appsOf(project);
    const reason = 'the list has no port for api';
    const waits = await deployAndListen({ ...moved, ports: {} }, next);
    expect(waits.outcome).toEqual({ result: 'not yet', reason, running: 1 });
    expect(await appsOf(project)).toEqual(before);
    expect(await historyOf(project)).toEqual(['2 waits']);

    const { outcome } = await deployAndListen(moved, next);
    expect(outcome).toEqual({ result: 'live', running: 2 });
    const portsOf = async (name: string) => docker(['port', `${project.name}-${name}-1`, '3000']);
    expect([await portsOf('web'), await portsOf('api')]).toEqual([
      '127.0.0.1:2120',
      '127.0.0.1:2119',
    ]);
    expect(await partsOf(project.name)).toBe(LIVE_2);
  });

  test('finds its own containers when two versions share the database', async (context) => {
    const { expect } = context;
    const fault = 'several, and all with a database';
    const live = await liveProject('shares', 2121, context, [fault, fault], {}, { api: 2122 });
    const { project, broken: next } = live;
    await expect.poll(() => ask(2121), { timeout: 20_000 }).toBe(1);
    const visitor = visit(2121, PATIENCE_MS);
    let unanswered: number | undefined;
    const log = (message: string) => {
      if (message === 'swapping to 2') unanswered = visitor.unanswered();
    };
    expect(await deploy(project, next, { ...folders, log })).toEqual({
      result: 'live',
      running: 2,
    });
    await visitor.stop();
    // The old `web` never reached the new `api` during the check.
    expect(unanswered).toBe(0);
    expect(await partsOf(project.name)).toBe(LIVE_2);
  });

  const POINTS = [
    { step: 'checking 2', halfway: /^api:2:running web:2:running$/, port: 2123 },
    // The old `api` takes ten seconds to stop, and the old `web` is gone by then.
    { step: 'swapping to 2', halfway: /^api:1:running api:2:created web:2:created$/, port: 2125 },
    { step: 'watching 2', halfway: /^api:2:running web:2:running$/, port: 2127 },
  ];
  test.for(POINTS)('goes on after a stop, from "$step"', async (point, context) => {
    const { expect } = context;
    const { step, halfway, port } = point;
    const faults = ['several, and the api is slow to stop', 'several'] as const;
    const ports = { api: port + 1 };
    const live = await liveProject(`stop-${port}`, port, context, [...faults], {}, ports);
    const { project, broken: next } = live;
    const isCheck = step.startsWith('checking');
    const look = () => partsOf(isCheck ? `${project.name}_check` : project.name);
    await killAt(step, halfway, project, next, look, {}, true);
    // Before it knows which version is wanted, two versions are not mixed any more.
    const resumed = await resume(project, quiet);
    expect(await partsOf(project.name)).toBe(isCheck ? 'api:1:running web:1:running' : LIVE_2);
    const outcome = await deploy(project, next, quiet, resumed);
    expect(outcome).toEqual({ result: isCheck ? 'live' : 'already live', running: 2 });
    expect(await partsOf(project.name)).toBe(LIVE_2);
    expect([await ask(port), await ask(port + 1)]).toEqual([2, 2]);
    expect(await historyOf(project)).toEqual(['2 live']);
    expect(await partsOf(`${project.name}_check`)).toBe('');
  });
});

describe.concurrent('the watch of several containers', () => {
  test('sees each of them break, and keeps what that one said', async (context) => {
    const { expect } = context;
    const faults = ['several', 'several, and the api turns unhealthy'] as const;
    const live = await liveProject('breaks', 2210, context, [...faults], {}, { api: 2211 });
    const { project, directory, broken } = live;
    const evidenceOf = (deployNumber: number) =>
      readFileSync(join(directory, `failed-${deployNumber}.txt`), 'utf8');
    expect((await deployAndListen(project, broken)).outcome).toMatchObject({
      result: 'failed',
      reason: expect.stringMatching(/^api gave no good answer for 5 seconds/),
      running: 1,
    });
    expect(await partsOf(project.name)).toBe(LIVE_1);

    await publish(project, 'several, and the api crashes');
    const next = versionOf(project, 3, 'several, and the api crashes');
    expect((await deployAndListen(project, next)).outcome).toMatchObject({
      result: 'failed',
      reason: expect.stringMatching(/^api crashed/),
      running: 1,
    });
    expect(evidenceOf(3)).toMatch(/^Failed because api crashed.*crashing/s);
    expect(evidenceOf(3)).toMatch(/die exit code 3|"ExitCode": 3/);
    expect(await partsOf(project.name)).toBe(LIVE_1);

    // The `web` waits for the `api`, so both are silent and either can be the first.
    await publish(project, 'several, and the api hangs');
    const last = versionOf(project, 4, 'several, and the api hangs');
    expect((await deployAndListen(project, last)).outcome).toMatchObject({
      result: 'failed',
      reason: expect.stringMatching(
        /^(web|api) gave no good answer for 5 seconds, and (web|api) does not answer$/,
      ),
      running: 1,
    });
    expect(evidenceOf(4)).toMatch(/^=== web ===$/m);
    expect(evidenceOf(4)).toMatch(/^=== api ===$/m);
    expect(await partsOf(project.name)).toBe(LIVE_1);
    expect([await ask(2210), await ask(2211)]).toEqual([1, 1]);
  });

  test('counts only new crashes, and leaves one after it to Docker', async (context) => {
    const { expect } = context;
    const faults = ['several', 'several'] as const;
    const live = await liveProject('later', 2212, context, [...faults], {}, { api: 2213 });
    const { project, broken: next } = live;
    const look = () => partsOf(project.name);
    await killAt('watching 2', /^api:2:running web:2:running$/, project, next, look, {}, true);
    await crash(project, 'api', context);
    await resume(project, quiet);
    expect(await historyOf(project)).toEqual(['2 live']);

    const web = await containerOf(project, 'web');
    await crash(project, 'api', context);
    const api = await containerOf(project, 'api');
    const { outcome, said } = await deployAndListen(project, next);
    expect(outcome).toEqual({ result: 'already live', running: 2 });
    expect(said).toEqual([]);
    expect(await containerOf(project, 'web')).toMatchObject({ id: web?.id, restarts: 0 });
    expect(await containerOf(project, 'api')).toMatchObject({ id: api?.id, restarts: 2 });
  });

  test('does not blame the database for a container without one', async (context) => {
    const { expect } = context;
    const fault = 'several, and the api ignores its database, with a database';
    const live = await liveProject('blames', 2214, context, ['several', fault], {}, { api: 2215 });
    const { project, broken } = live;
    let crashed: Promise<unknown> | undefined;
    const { outcome, said } = await deployAndListen(project, broken, {}, (message) => {
      if (message !== 'watching 2') return;
      crashed ??= (async () => {
        // One that is still starting would be silent too, and that one has a database.
        await expect.poll(() => ask(2215), { timeout: 20_000 }).toBe(2);
        await stopDatabase(project);
        await end(await containerOf(project, 'web'));
      })();
    });
    await crashed;
    expect(outcome).toEqual({ result: 'failed', reason: 'web crashed', running: 1 });
    expect(said.filter((message) => message === 'watching 2')).toHaveLength(1);
    expect(await partsOf(project.name)).toBe(LIVE_1);
  });

  test('forgives all of them when the database went away', async (context) => {
    const { expect } = context;
    const fault = 'several, and the api with a secret, with a database';
    const secrets = { API_KEY: 'one' };
    const live = await liveProject(
      'forgives',
      2216,
      context,
      ['several', fault],
      {},
      { api: 2217 },
    );
    const { project, broken: next } = live;
    let stopped: Promise<string> | undefined;
    const { outcome, said } = await deployAndListen(project, next, secrets, (message) => {
      if (message === 'watching 2') {
        stopped ??= startOf(project, 'web').then(async (first) => {
          await stopDatabase(project);
          return first;
        });
      }
    });
    // The `web` has no database, and starts again too.
    expect(await startOf(project, 'web')).not.toBe(await stopped);
    expect(said).toContainEqual(expect.stringMatching(/api.*, and its database does not answer$/));
    expect(outcome).toEqual({ result: 'live', running: 2 });
    expect(await partsOf(project.name)).toBe(LIVE_2);
  });
});

describe.concurrent('going back with several containers', () => {
  const BOTH = /^api:2:running web:2:running$/;
  const POINTS = [
    { from: 'none', step: 'watching 2', halfway: BOTH, port: 2218 },
    { from: 'none', step: '2 failed', halfway: BOTH, port: 2220 },
    { from: 'none', step: 'going back to 1', halfway: /^(app:1:created)?$/, port: 2222 },
    { from: 'several', step: 'watching 2', halfway: BOTH, port: 2224 },
    { from: 'several', step: '2 failed', halfway: BOTH, port: 2226 },
    {
      from: 'several',
      step: 'going back to 1',
      halfway: /^((api|web):1:created ?)*$/,
      port: 2228,
    },
  ] as const;
  test.for(POINTS)('to "$from" is finished after a stop, from "$step"', async (point, context) => {
    const { expect } = context;
    const { from, step, halfway, port } = point;
    const faults = [from, 'several, and the api turns unhealthy'] as const;
    const ports = { api: port + 1 };
    const live = await liveProject(`back-${port}`, port, context, [...faults], {}, ports);
    const { project, directory, good, broken } = live;
    const look = () => partsOf(project.name);
    await killAt(step, halfway, project, broken, look, {}, true);
    expect((await resume(project, quiet)).lost).toBeUndefined();
    expect(await look()).toBe(from === 'none' ? 'app:1:running' : LIVE_1);
    expect([await ask(port), await ask(port + 1)]).toEqual([1, from === 'none' ? null : 1]);
    expect(await readFacts(directory)).toEqual({ lastGood: good, failed: [2] });
    expect(await historyOf(project)).toEqual(['2 failed']);
  });

  test.for([
    { from: 'none', port: 2230 },
    { from: 'several', port: 2232 },
  ] as const)('to "$from" when Docker cannot make one of the next', async (point, context) => {
    const { expect, onTestFinished } = context;
    const { from, port } = point;
    const ports = { api: port + 1 };
    const live = await liveProject(`room-${port}`, port, context, [from, 'several'], {}, ports);
    const { project, directory, good, broken: next } = live;
    // Docker refuses a name that is taken, just as it does when there is no room. Compose
    // gives one that takes the place of another the id of that one in front, until it has.
    const old = await containerOf(project, 'api');
    const holder = `${old ? `${old.id.slice(0, 12)}_` : ''}${project.name}-api-1`;
    onTestFinished(async () => void (await docker(['rm', '--force', holder])));
    await docker(['create', '--name', holder, inject('versions').none.local]);

    const whole = from === 'none' ? 'app:1:running' : LIVE_1;
    await expect(deploy(project, next, quiet)).rejects.toThrow('already in use');
    expect(await partsOf(project.name)).toBe(whole);
    expect([await ask(port), await ask(port + 1)]).toEqual([1, from === 'none' ? null : 1]);
    // It is not the fault of the version, so the next round tries it again.
    expect(await readFacts(directory)).toEqual({ lastGood: good, failed: [] });
    await docker(['rm', '--force', holder]);
    expect(await deploy(project, next, quiet)).toEqual({ result: 'live', running: 2 });
    expect(await partsOf(project.name)).toBe(LIVE_2);
  });

  test('is not done while one of them does not answer', async (context) => {
    const { expect } = context;
    const fault = 'several, and the api is never healthy';
    const live = await liveProject('silent', 2234, context, [fault, 'none'], {}, { api: 2235 });
    const { project, directory, good } = live;
    await expect.poll(() => ask(2234), { timeout: 20_000 }).toBe(1);
    await writeFacts(directory, { lastGood: good, failed: [2], down: true });
    await resume(project, quiet);
    expect((await readFacts(directory)).down).toBe(true);
    await writeFacts(directory, { lastGood: good, failed: [2], stoppedToSwap: true });
    expect((await resume(project, quiet)).lost?.message).toBe(
      'The site is down. 1 did not come back: api does not answer',
    );
    expect(await historyOf(project)).toEqual(['1 down']);
  });
});
