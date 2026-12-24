import { inject, type TestContext } from 'vitest';
import type { Project, Version } from '../src/deploy.ts';
import { docker } from '../src/docker.ts';
import { type Fault, OWNER } from './versions.ts';

const versions = inject('versions');

type Named = Pick<Project, 'name'>;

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
 * Removes a project's containers and networks when the test is done. Docker has
 * room for about 30 networks, and every project takes one or two. The hook has
 * to come from the test itself: Vitest's global one mixes up concurrent tests.
 */
export function removeAfterwards(
  { name }: Named,
  onTestFinished: TestContext['onTestFinished'],
): void {
  onTestFinished(async () => {
    for (const composeProject of [`${name}_check`, name]) {
      await docker(['compose', '--project-name', composeProject, 'down', '--timeout', '0']);
    }
  });
}
