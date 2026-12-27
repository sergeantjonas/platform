import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inject, test } from 'vitest';
import { seal } from '../../packages/platform/src/lib/age.ts';
import { toSeal } from '../../packages/platform/src/lib/secrets.ts';
import { readImage } from '../scripts/lib/image.ts';
import { containersOf, docker, dockerOutput } from '../src/docker.ts';
import { deployerContainer, entryOf } from './deployer.ts';
import { publish, removeAfterwards } from './projects.ts';
import { writeDeploy, writeList } from './repos.ts';
import { PREFIX } from './versions.ts';

const NAME = 'API_KEY';
const image = readImage().tag;

// `age` as it is in the image: a machine that runs these tests may not have it.
const bin = await mkdtemp(join(inject('stateDirectory'), 'bin-'));
const inImage = `docker run --rm --interactive --entrypoint age ${image}`;
await writeFile(join(bin, 'age'), `#!/bin/sh\nexec ${inImage} "$@"\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

/** A key pair, as `age-keygen` makes it on a server. */
function newKey() {
  const args = ['run', '--rm', '--entrypoint', 'age-keygen', image];
  const text = execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return { text, recipient: /public key: (age1\w+)/.exec(text)?.[1] ?? '' };
}

test('a sealed secret reaches its own project only, and no log', async ({
  expect,
  onTestFinished,
}) => {
  const project = entryOf('sealed', 2142 + 5);
  removeAfterwards(project, onTestFinished);
  await publish(project, 'none, with a secret');
  const [server, owner, other] = [newKey(), newKey(), newKey()];
  const keyFile = join(bin, 'secrets-key');
  await writeFile(keyFile, server.text);
  await chmod(keyFile, 0o600);
  const mount = ['--volume', `${keyFile}:/run/secrets/secrets-key:ro`];
  const deployer = await deployerContainer(
    'sealed-deployer',
    inject('registry'),
    onTestFinished,
    mount,
  );
  const own = { project: project.name, repo: project.repo, name: NAME };
  const sealedFor = (recipient: string, whose = own, value = 'made-up-value') =>
    seal(toSeal(whose, value), [recipient, owner.recipient]);
  const put = (content?: string) => {
    const file = `secrets/${project.name}/${NAME}.age`;
    writeList(deployer.repos, [project], content === undefined ? {} : { [file]: content });
  };

  put();
  await writeFile(keyFile, 'no key at all');
  writeDeploy(deployer.repos, project, 1, 'none, with a secret');
  await deployer.start();
  await deployer.says(`cannot give 1 its secrets yet: ${NAME} is not there`);
  put(sealedFor(other.recipient));
  await deployer.says('the key for secrets at /run/secrets/secrets-key cannot be used');
  await writeFile(keyFile, server.text);
  await deployer.says(`${NAME} was sealed for another server`);
  // Someone copies the file of another project, or changes the repo of one.
  put(sealedFor(server.recipient, { ...own, project: 'other' }));
  await deployer.says(`${NAME} was sealed for another project, or under another name`);
  put(sealedFor(server.recipient, { ...own, repo: 'someone/else' }));
  await deployer.says(`${NAME} was sealed for another repo than ${project.repo}`);
  // Put there by mistake, in plain text. `age` would quote it.
  put('made-up-value');
  await deployer.says(`${NAME} cannot be opened`);
  put(seal('made-up-value', [server.recipient]));
  await deployer.says(`${NAME} was not sealed by`);
  expect(await containersOf(project.name)).toEqual([]);

  put(sealedFor(server.recipient));
  await deployer.says('watching 1');
  const [app] = await containersOf(project.name);
  expect(await docker(['exec', app?.id ?? '', 'printenv', NAME])).toBe('made-up-value');

  expect((await deployer.log()).join()).not.toContain('made-up-value');
  // Git packs what it keeps, so the plain text that was committed above does not show
  // here. It is in the copy of the list's repo, as it is in that repo itself.
  const search = ['grep', '-rl', 'made-up-value', '/state'];
  expect(await docker(['exec', `${PREFIX}sealed-deployer`, ...search])).toBe(
    `/state/${project.name}/secrets.json`,
  );
  const { stdout, stderr } = await dockerOutput(['logs', app?.id ?? '']);
  expect(`${stdout}${stderr}`).not.toContain('made-up-value');
});
