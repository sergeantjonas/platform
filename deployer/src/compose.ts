import { join } from 'node:path';
import { PORT, service } from '../../packages/platform/src/lib/service.ts';
import type { Project, Version } from './deploy.ts';
import { containersOf, DEPLOY_NUMBER_LABEL, DockerRefused, docker } from './docker.ts';
import { PRIVATE, replaceFile } from './files.ts';

type ComposeFile = { name: string; services: Record<string, object>; [part: string]: unknown };

// No project can be called these: names have no underscore.
export const checkNameOf = (project: Project) => `${project.name}_check`;
/** Of the Compose project, the network and the volume. */
export const databaseNameOf = (project: Project) => `${project.name}_database`;

/** What every project gets, with the number that tells which deploy a container is. */
function serviceOf(version: Version) {
  const labels = { [DEPLOY_NUMBER_LABEL]: String(version.deployNumber) };
  return { ...service(version), labels };
}

/** The Compose file of a version. With a database, it joins that network beside its own. */
function fileOf(
  name: string,
  app: ReturnType<typeof serviceOf>,
  project: Project,
  databaseUrl: string | undefined,
): ComposeFile {
  if (databaseUrl === undefined) return { name, services: { app } };
  const environment = { ...app.environment, DATABASE_URL: databaseUrl };
  const networks = ['default', 'database'];
  return {
    name,
    services: { app: { ...app, environment, networks } },
    networks: { database: { name: databaseNameOf(project), external: true } },
  };
}

/** Starts a version beside the running one, where no visitor can reach it. */
export function startCheck(
  project: Project,
  version: Version,
  directory: string,
  databaseUrl?: string,
) {
  const file = fileOf(checkNameOf(project), serviceOf(version), project, databaseUrl);
  return up(join(directory, 'check.yaml'), file, version);
}

export async function removeCheck(project: Project): Promise<void> {
  await docker(['compose', '--project-name', checkNameOf(project), 'down', '--timeout', '0']);
}

/** Makes this version the one that runs, and does nothing when it already is. */
export function start(project: Project, version: Version, directory: string, databaseUrl?: string) {
  const app = {
    ...serviceOf(version),
    ports: [`127.0.0.1:${project.port}:${PORT}`],
    // Back after a crash or a reboot, unless the deployer stopped it.
    restart: 'unless-stopped',
  };
  const file = fileOf(project.name, app, project, databaseUrl);
  return up(join(directory, 'compose.yaml'), file, version);
}

export async function composeUp(path: string, file: ComposeFile, timeout?: number): Promise<void> {
  // JSON is valid YAML, and needs no library to write.
  await replaceFile(path, `${JSON.stringify(file, null, 2)}\n`, PRIVATE);
  // The name is in the file too, but a COMPOSE_PROJECT_NAME would go before that.
  const project = ['--project-name', file.name, '--file', path];
  await docker(['compose', '--progress', 'quiet', ...project, 'up', '--detach'], timeout);
}

/** Returns why it could not start, or `undefined` when it did. */
async function up(
  path: string,
  file: ComposeFile,
  { deployNumber }: Version,
): Promise<string | undefined> {
  try {
    await composeUp(path, file);
    return undefined;
  } catch (error) {
    if (!(error instanceof DockerRefused)) throw error;
    const containers = await containersOf(file.name);
    const tried = containers.find((one) => one.deployNumber === deployNumber && one.error);
    // Docker did not get as far as starting it: there is no room, or no free
    // network. That is not the version's fault.
    if (!tried) throw error;
    return `it could not start: ${tried.error}`;
  }
}
