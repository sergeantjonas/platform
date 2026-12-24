import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, inject, test } from 'vitest';
import { deploy, type Project } from '../src/deploy.ts';
import { containersOf } from '../src/docker.ts';
import { PREFIX } from './versions.ts';
import { visit } from './visitor.ts';

const versions = inject('versions');
const stateDirectory = inject('stateDirectory');

function deployTo(project: Project, deployNumber: number, fault: keyof typeof versions) {
  const log = (message: string) => console.log(`${project.name}: ${message}`);
  return deploy(project, { deployNumber, ...versions[fault] }, { stateDirectory, log });
}

const running = async (project: Project) =>
  (await containersOf(project.name)).map(({ deployNumber, status }) => ({ deployNumber, status }));

describe('one project, one version after the other', () => {
  const project = { name: `${PREFIX}five`, port: 2190 };

  beforeAll(async () => {
    expect(await deployTo(project, 1, 'none')).toEqual({ result: 'live', running: 1 });
  });

  test('a version that fails its check never reaches a visitor', async () => {
    const visitor = visit(project.port);
    const outcome = await deployTo(project, 2, 'never healthy');
    await visitor.stop();
    expect(outcome).toMatchObject({ result: 'failed', running: 1 });
    expect(visitor.unanswered()).toBe(0);
    expect(await containersOf(`${project.name}_check`)).toEqual([]);
  });

  test('a version built from another commit is refused', async () => {
    const wanted = { deployNumber: 3, ...versions.none, commit: 'f'.repeat(40) };
    const outcome = await deploy(project, wanted, { stateDirectory, log: () => {} });
    expect(outcome).toMatchObject({ result: 'failed', running: 1 });
  });

  test.each([
    { deployNumber: 4, fault: 'turns unhealthy' },
    { deployNumber: 5, fault: 'hangs' },
    { deployNumber: 6, fault: 'crashes' },
    { deployNumber: 7, fault: 'is unreachable' },
  ] as const)('a version that $fault makes place for the last good one', async (broken) => {
    const visitor = visit(project.port);
    const outcome = await deployTo(project, broken.deployNumber, broken.fault);
    await visitor.stop();
    expect(outcome).toMatchObject({ result: 'failed', running: 1 });
    expect(await running(project)).toEqual([{ deployNumber: 1, status: 'running' }]);

    const down = visitor.swapTime(broken.deployNumber);
    const back = visitor.timeBack(broken.deployNumber, 1);
    const swap = Number.isNaN(down) ? 'never answered' : `${down} s down for the swap`;
    console.log(`${broken.fault}: ${swap}, back after ${back} s`);
    expect(back).toBeLessThan(10);
  });

  test('a failed number is not tried again, and says why it failed', async () => {
    expect(await deployTo(project, 6, 'crashes')).toEqual({ result: 'failed before', running: 1 });
    const evidence = readFileSync(join(stateDirectory, project.name, 'failed-6.txt'), 'utf8');
    expect(evidence).toMatch(/it crashed.*crashing/s);
    // From the events, or from the container when it was not started again yet.
    expect(evidence).toMatch(/die exit code 3|"ExitCode": 3/);
  });

  test('an image that is not there yet changes nothing', async () => {
    const image = `${versions.none.image.split('@')[0]}@sha256:${'0'.repeat(64)}`;
    const wanted = { deployNumber: 8, commit: '8'.repeat(40), image };
    const outcome = await deploy(project, wanted, { stateDirectory, log: () => {} });
    expect(outcome).toMatchObject({ result: 'not yet', running: 1 });
    expect(await running(project)).toEqual([{ deployNumber: 1, status: 'running' }]);
  });
});

test.each([
  ['name', { name: '../elsewhere' }, {}],
  ['port', { port: 0 }, {}],
  ['deploy number', {}, { deployNumber: 1.5 }],
  ['commit', {}, { commit: '' }],
  ['image', {}, { image: 'ghcr.io/someone/project:latest' }],
])('a wrong %s is refused', async (what, project, version) => {
  const wanted = deploy(
    { name: `${PREFIX}refused`, port: 2191, ...project },
    { deployNumber: 1, ...versions.none, ...version },
    { stateDirectory, log: () => {} },
  );
  await expect(wanted).rejects.toThrow(`Cannot deploy with the ${what}`);
});

test('a first version that breaks is stopped', async () => {
  const project = { name: `${PREFIX}first`, port: 2191 };
  const outcome = await deployTo(project, 1, 'turns unhealthy');
  expect(outcome).toMatchObject({ result: 'failed', running: null });
  expect(await running(project)).toEqual([{ deployNumber: 1, status: 'exited' }]);
});
