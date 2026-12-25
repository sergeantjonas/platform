import { join } from 'node:path';
import { PORT, service } from '../../packages/platform/src/lib/service.ts';
import type { Project, Version } from './deploy.ts';
import { containersOf, DEPLOY_NUMBER_LABEL, DockerRefused, docker } from './docker.ts';
import { replaceFile } from './files.ts';

/** What every project gets, with the number that tells which deploy a container is. */
function serviceOf(version: Version) {
  const labels = { [DEPLOY_NUMBER_LABEL]: String(version.deployNumber) };
  return { ...service(version), labels };
}

type ComposeFile = {
  name: string;
  services: { app: { labels: Record<string, string>; [setting: string]: unknown } };
};

// No project can be called this: names have no underscore.
export const checkNameOf = (project: Project) => `${project.name}_check`;

/** Starts a version beside the running one, where no visitor can reach it. */
export function startCheck(project: Project, version: Version, directory: string) {
  return up(join(directory, 'check.yaml'), {
    name: checkNameOf(project),
    services: { app: serviceOf(version) },
  });
}

export async function removeCheck(project: Project): Promise<void> {
  await docker(['compose', '--project-name', checkNameOf(project), 'down', '--timeout', '0']);
}

/** Makes this version the one that runs, and does nothing when it already is. */
export function start(project: Project, version: Version, directory: string) {
  return up(join(directory, 'compose.yaml'), {
    name: project.name,
    services: {
      app: {
        ...serviceOf(version),
        ports: [`127.0.0.1:${project.port}:${PORT}`],
        // Back after a crash or a reboot, unless the deployer stopped it.
        restart: 'unless-stopped',
      },
    },
  });
}

/** Returns why it could not start, or `undefined` when it did. */
async function up(path: string, file: ComposeFile): Promise<string | undefined> {
  // JSON is valid YAML, and needs no library to write.
  await replaceFile(path, `${JSON.stringify(file, null, 2)}\n`);
  try {
    // The name is in the file too, but a COMPOSE_PROJECT_NAME would go before that.
    const project = ['--project-name', file.name, '--file', path];
    await docker(['compose', '--progress', 'quiet', ...project, 'up', '--detach']);
    return undefined;
  } catch (error) {
    if (!(error instanceof DockerRefused)) throw error;
    const wanted = file.services.app.labels[DEPLOY_NUMBER_LABEL];
    const containers = await containersOf(file.name);
    const tried = containers.find((one) => String(one.deployNumber) === wanted && one.error);
    // Docker did not get as far as starting it: there is no room, or no free
    // network. That is not the version's fault.
    if (!tried) throw error;
    return `it could not start: ${tried.error}`;
  }
}
