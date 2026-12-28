import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'vitest';
import { deploy, type Project, resume } from '../src/deploy.ts';
import { containersOf, docker } from '../src/docker.ts';
import { opener } from '../src/secrets.ts';
import { historyOf, killAt, liveProject, query, stateOf } from './halfway.ts';
import { folders, projectOf, publish, versionOf } from './projects.ts';

const [GOOD, BREAKS] = ['none, with a secret', 'turns unhealthy, with a secret'] as const;
const NAME = 'API_KEY';
// Everything that Compose, a shell, YAML or JSON would read as something else.
const ODD = `a$HOME \${PATH} $$ "b" 'c' \\n #: {{.ID}}\n\tsecond line é`;

/** As long as a deploy lasts, with everything that the deployer says in it. */
function optionsWith(value: string | undefined, listen: (message: string) => void = () => {}) {
  const said: string[] = [];
  const log = (message: string) => {
    said.push(message);
    listen(message);
  };
  const openSecrets = async (_project: Project, names: string[]) => {
    if (value === undefined) return { missing: `${NAME} is not there` };
    return { secrets: Object.fromEntries(names.map((name) => [name, value])) };
  };
  return { ...folders, openSecrets, log, said };
}

/** The value that the running container of a project has. */
async function valueIn(composeProject: string): Promise<string | undefined> {
  const [app] = await containersOf(composeProject);
  const env = await docker([
    'container',
    'inspect',
    '--format',
    '{{json .Config.Env}}',
    app?.id ?? '',
  ]);
  const found = (JSON.parse(env) as string[]).find((one) => one.startsWith(`${NAME}=`));
  return found?.slice(NAME.length + 1);
}

/** The files in the project's folder that have a text in them. */
async function filesWith(text: string, directory: string): Promise<string[]> {
  const files = (await readdir(directory, { withFileTypes: true })).filter((one) => one.isFile());
  const inside = files.map(async ({ name }) => ({
    name,
    content: await readFile(join(directory, name), 'utf8'),
  }));
  // In JSON some characters are written in another way.
  const forms = [text, JSON.stringify(text).slice(1, -1)];
  return (await Promise.all(inside))
    .filter(({ content }) => forms.some((form) => content.includes(form)))
    .map(({ name }) => name);
}

describe.concurrent('a version that names a secret', () => {
  test('waits while it is missing, and its migration never gets it', async (context) => {
    const { expect } = context;
    const fault = 'none, with a secret, with a database';
    const live = await liveProject('no-secret', 2143, context, ['none, with a database', fault]);
    const { project, directory, broken: next } = live;
    const options = optionsWith(undefined);
    expect(await deploy(project, next, options)).toEqual({
      result: 'not yet',
      reason: `${NAME} is not there`,
      running: 1,
    });
    expect(options.said).toContain(`cannot give 2 its secrets yet: ${NAME} is not there`);
    // Pulse hears it once, and not in every round.
    await deploy(project, next, options);
    expect(await historyOf(project)).toEqual(['2 waits']);
    // Neither dumped nor migrated.
    expect(await readdir(folders.backupsDirectory)).not.toContain(project.name);
    expect(await query(project, "select to_regclass('migrated') is null")).toBe('t');
    expect(await stateOf(project.name)).toBe('1:running');

    // The same version, once the value is there.
    expect(await deploy(project, next, optionsWith('a value'))).toMatchObject({ result: 'live' });
    expect(await historyOf(project)).toEqual(['2 waits', '2 live']);
    expect(await valueIn(project.name)).toBe('a value');
    const environmentIn = async (file: string) =>
      JSON.parse(await readFile(join(directory, file), 'utf8')).services.app.environment;
    expect(await environmentIn('check.yaml')).toHaveProperty(NAME);
    expect(await environmentIn('migrate.yaml')).not.toHaveProperty(NAME);

    // What it went live with is there when it has to come back.
    await publish(project, 'turns unhealthy, with a database');
    const broken = versionOf(project, 3, 'turns unhealthy, with a database');
    expect(await deploy(project, broken, optionsWith('another value'))).toMatchObject({
      result: 'failed',
      running: 2,
    });
    expect(await valueIn(project.name)).toBe('a value');
    expect(await filesWith('a value', directory)).toEqual(['secrets.json']);
  });

  test('gets a changed value, and the one before comes back with its own', async (context) => {
    const { expect } = context;
    const live = await liveProject('changed-value', 2144, context, [GOOD, BREAKS], {
      [NAME]: 'the first value',
    });
    const { project, directory, broken } = live;
    let during: Promise<unknown[]> | undefined;
    const options = optionsWith(ODD, (message) => {
      if (message !== 'watching 2') return;
      during = Promise.all([valueIn(project.name), filesWith(ODD, directory)]);
    });
    expect(await deploy(project, broken, options)).toMatchObject({ result: 'failed', running: 1 });
    // As it is, and in one file only, which nobody else can read.
    expect(await during).toEqual([ODD, ['secrets.json']]);
    expect((await stat(join(directory, 'secrets.json'))).mode & 0o777).toBe(0o600);

    expect(await valueIn(project.name)).toBe('the first value');
    expect(await filesWith(ODD, directory)).toEqual([]);
    expect(await filesWith('the first value', directory)).toEqual(['secrets.json']);
    expect(options.said.join()).not.toMatch(/HOME|second line|the first value/);
  });

  test('goes on with the value it had when its deploy was cut off', async (context) => {
    const { expect } = context;
    const first = { [NAME]: 'the first value' };
    const live = await liveProject('cut-value', 2145, context, [GOOD, BREAKS], first);
    const { project, broken } = live;
    const second = { [NAME]: 'the second value' };
    await killAt('swapping to 2', /2:created$/, project, broken, undefined, second);
    let during: Promise<string | undefined> | undefined;
    const options = optionsWith('the third value', (message) => {
      if (message === 'watching 2') during = valueIn(project.name);
    });
    // What is left of it is done before the deploy itself.
    expect(await deploy(project, broken, options)).toEqual({ result: 'failed before', running: 1 });
    expect(await during).toBe('the second value');
    expect(await valueIn(project.name)).toBe('the first value');
  });

  test('makes place when the value it had is lost', async (context) => {
    const { expect } = context;
    const first = { [NAME]: 'the first value' };
    const live = await liveProject('lost-value', 2146, context, [GOOD, BREAKS], first);
    const { project, directory, broken } = live;
    const second = { [NAME]: 'the second value' };
    await killAt('swapping to 2', /2:created$/, project, broken, undefined, second);
    await writeFile(join(directory, 'secrets.json'), JSON.stringify({ 1: first }));
    const options = optionsWith('the third value');
    expect((await resume(project, options)).lost).toBeUndefined();
    expect(options.said).toContain('the secrets of 2 are lost');
    expect(await stateOf(project.name)).toBe('1:running');
    expect(await valueIn(project.name)).toBe('the first value');

    // Of the last good one too: then the newest value is better than no site.
    await writeFile(join(directory, 'secrets.json'), '{ damaged');
    await docker(['compose', '--project-name', project.name, 'down', '--timeout', '0']);
    expect((await resume(project, options)).lost).toBeUndefined();
    expect(options.said).toContain('the secrets of 1 are lost, so it gets the newest ones');
    expect(await valueIn(project.name)).toBe('the third value');
    // Nobody knows whether that one is right, so it is not kept.
    expect(await filesWith('the third value', directory)).toEqual([]);

    // The next deploy makes the damaged file good again.
    let during: Promise<string[]> | undefined;
    const last = optionsWith('the last value', (message) => {
      if (message === 'watching 2') during = filesWith('the last value', directory);
    });
    expect(await deploy(project, broken, last)).toMatchObject({ result: 'failed', running: 1 });
    expect(await during).toEqual(['secrets.json']);
  });

  test('waits when the deployer has no key', async ({ expect }) => {
    const project = projectOf('no-key', 2147);
    const open = (key: string) => opener(async () => 'sealed', key)(project, [NAME]);
    for (const key of ['/no-key', tmpdir()]) {
      expect(await open(key)).toEqual({
        missing: `this deployer has no key for secrets at ${key}`,
      });
    }
  });
});
