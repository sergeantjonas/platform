import { inject, type TestContext } from 'vitest';
import type { Project, Version } from '../src/deploy.ts';
import { docker } from '../src/docker.ts';
import { opener } from '../src/secrets.ts';
import { type Fault, OWNER, PREFIX } from './versions.ts';

const versions = inject('versions');
/** Where the deployer keeps things, in the tests. */
export const folders = {
  stateDirectory: inject('stateDirectory'),
  backupsDirectory: inject('backupsDirectory'),
  /** Without a key it opens nothing, and only a version that names a secret asks. */
  openSecrets: opener(async () => undefined, '/no-key'),
};

type Named = Pick<Project, 'name'>;

export function projectOf(name: string, port: number): Project {
  return { name: `${PREFIX}${name}`, port, repo: `${OWNER}/${PREFIX}${name}` };
}

/** What the deployer calls a project's image, without the digest. */
const nameOf = ({ name }: Named, registry: string) => `${registry}/${OWNER}/${name}`;

/**
 * Uploads versions as this project's own, so that cleaning up after one test
 * cannot take the images of another. They are not on this machine under that
 * name afterwards, and have to be pulled.
 */
export function publish(project: Named, ...faults: Fault[]): Promise<void> {
  return publishTo(inject('registry'), project, ...faults);
}

export async function publishTo(registry: string, project: Named, ...faults: Fault[]) {
  for (const [index, fault] of faults.entries()) {
    const tag = `${nameOf(project, registry)}:${index}`;
    await docker(['tag', versions[fault].local, tag]);
    await docker(['push', '--quiet', tag]);
    await docker(['rmi', tag]);
  }
}

export function versionOf(project: Named, deployNumber: number, fault: Fault): Version {
  const { commit, digest } = versions[fault];
  return { deployNumber, commit, image: `${nameOf(project, inject('registry'))}@${digest}` };
}

export function neverUploaded(version: Version): Version {
  return { ...version, image: `${version.image.split('@')[0]}@sha256:${'0'.repeat(64)}` };
}

/**
 * Removes a project's containers, networks and data when the test is done. Docker has
 * room for about 30 networks, and every project takes one or two. The hook has
 * to come from the test itself: Vitest's global one mixes up concurrent tests.
 */
export function removeAfterwards(
  { name }: Named,
  onTestFinished: TestContext['onTestFinished'],
): void {
  onTestFinished(async () => {
    const database = `${name}_database`;
    // The database last: the others are on its network.
    for (const composeProject of [`${name}_check`, `${name}_migrate`, name, database]) {
      await docker(['compose', '--project-name', composeProject, 'down', '--timeout', '0']);
    }
    await docker(['rm', '--force', `${database}_make`]);
    await docker(['volume', 'rm', '--force', database]);
  });
}
