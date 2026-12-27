import { readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { service } from '../../packages/platform/src/lib/service.ts';
import { deploy, type Project } from '../src/deploy.ts';
import { containersOf, docker } from '../src/docker.ts';
import {
  folders,
  neverUploaded,
  projectOf,
  publish,
  removeAfterwards,
  versionOf,
} from './projects.ts';
import type { Fault } from './versions.ts';
import { visit } from './visitor.ts';

const { stateDirectory } = folders;

function deployTo(project: Project, deployNumber: number, fault: Fault) {
  const log = (message: string) => console.log(`${project.name}: ${message}`);
  return deploy(project, versionOf(project, deployNumber, fault), { ...folders, log });
}

const quiet = { ...folders, log: () => {} };

const running = async (project: Project) =>
  (await containersOf(project.name)).map(({ deployNumber, status }) => ({ deployNumber, status }));

describe('one project, one version after the other', () => {
  const project = projectOf('five', 2190);

  beforeAll(async () => {
    const broken: Fault[] = ['never healthy', 'turns unhealthy', 'hangs', 'crashes'];
    await publish(project, 'none', ...broken, 'is unreachable');
    expect(await deployTo(project, 1, 'none')).toEqual({ result: 'live', running: 1 });
  });

  test('without a database it gets nothing of one', async () => {
    const files = await readdir(join(stateDirectory, project.name));
    expect(files.filter((file) => file.includes('database'))).toEqual([]);
    const volumes = ['volume', 'ls', '--quiet', '--filter', `name=${project.name}`];
    expect(await docker(volumes)).toBe('');
    expect(await readdir(folders.backupsDirectory)).not.toContain(project.name);
    const fileIn = (name: string) =>
      JSON.parse(readFileSync(join(stateDirectory, project.name, name), 'utf8'));
    const version = versionOf(project, 1, 'none');
    expect(fileIn('compose.yaml')).toEqual({
      name: project.name,
      services: {
        app: {
          ...service(version, { memory: 256, cpus: 1 }),
          labels: { 'gg.vyoh.deploy-number': '1' },
          ports: [`127.0.0.1:${project.port}:3000`],
          restart: 'unless-stopped',
        },
      },
    });
    const { app } = fileIn('check.yaml').services;
    expect(app.environment).toEqual({ DEPLOY_NUMBER: '1', DEPLOY_CHECK: 'true' });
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
    const wanted = { ...versionOf(project, 3, 'none'), commit: 'f'.repeat(40) };
    const outcome = await deploy(project, wanted, quiet);
    expect(outcome).toMatchObject({ result: 'failed', running: 1 });
  });

  test.each([
    { deployNumber: 5, fault: 'turns unhealthy' },
    { deployNumber: 6, fault: 'hangs' },
    { deployNumber: 7, fault: 'crashes' },
    { deployNumber: 8, fault: 'is unreachable' },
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
    expect(await deployTo(project, 7, 'crashes')).toEqual({ result: 'failed before', running: 1 });
    const evidence = readFileSync(join(stateDirectory, project.name, 'failed-7.txt'), 'utf8');
    expect(evidence).toMatch(/it crashed.*crashing/s);
    // From the events, or from the container when it was not started again yet.
    expect(evidence).toMatch(/die exit code 3|"ExitCode": 3/);
  });

  test('an image that is not there yet changes nothing', async () => {
    const wanted = neverUploaded(versionOf(project, 9, 'none'));
    const outcome = await deploy(project, wanted, quiet);
    expect(outcome).toMatchObject({ result: 'not yet', running: 1 });
    expect(await running(project)).toEqual([{ deployNumber: 1, status: 'running' }]);
  });

  test('a number lower than one that came before is refused', async () => {
    await expect(deployTo(project, 4, 'none')).rejects.toThrow('4 is lower than 8');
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
    { ...projectOf('refused', 2191), ...project },
    { ...versionOf({ name: 'refused' }, 1, 'none'), ...version },
    quiet,
  );
  await expect(wanted).rejects.toThrow(`Cannot deploy with the ${what}`);
});

test('a first version that breaks is stopped', async ({ onTestFinished }) => {
  const project = projectOf('first', 2191);
  removeAfterwards(project, onTestFinished);
  await publish(project, 'turns unhealthy');
  const outcome = await deployTo(project, 1, 'turns unhealthy');
  expect(outcome).toMatchObject({ result: 'failed', running: null });
  expect(await running(project)).toEqual([{ deployNumber: 1, status: 'exited' }]);
});
