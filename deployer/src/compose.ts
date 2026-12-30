import { join } from 'node:path';
import { MIGRATION_FILE } from '../../packages/platform/src/lib/database.ts';
import { APP, type ContainerNeeds, type Limits } from '../../packages/platform/src/lib/needs.ts';
import { PORT, service } from '../../packages/platform/src/lib/service.ts';
import type { Project, Version } from './deploy.ts';
import { containersOf, DEPLOY_NUMBER_LABEL, DockerRefused, docker } from './docker.ts';
import { PRIVATE, replaceFile } from './files.ts';
import { type Fault, whichOf } from './needs.ts';
import type { Secrets } from './secrets.ts';

type Service = { environment: Record<string, string>; [part: string]: unknown };
type ComposeFile = { name: string; services: Record<string, object>; [part: string]: unknown };

// No project can be called these: names have no underscore.
export const checkNameOf = (project: Project) => `${project.name}_check`;
export const migrateNameOf = (project: Project) => `${project.name}_migrate`;
/** Of the Compose project, the network and the volume. */
export const databaseNameOf = (project: Project) => `${project.name}_database`;

/** What a version gets to run with. */
export type Given = {
  /** By name, each with its port on the server. */
  containers: Record<string, ContainerNeeds & { port: number }>;
  /** The address of its database, with the password. */
  databaseUrl?: string | undefined;
  /** Of all its containers together. Each gets only those that it names. */
  secrets: Secrets;
};

export type GivenToMigration = { limits: Limits; databaseUrl: string | undefined };

// The values are in no Compose file. Compose fills them in from its environment, as
// they are, so a dollar or a line in one means nothing to it. Not under their own
// names, because `DOCKER_HOST` would mean something. By hand, such a file does not
// start: the mark at the end makes a value that is not there an error.
const variableOf = (name: string) => `SECRET_${name}`;
const namesFor = (secrets: Secrets) =>
  Object.fromEntries(Object.keys(secrets).map((name) => [name, `\${${variableOf(name)}:?}`]));
const valuesFor = (secrets: Secrets) =>
  Object.fromEntries(Object.entries(secrets).map(([name, value]) => [variableOf(name), value]));

/** Set in a check container only, for work that must not run beside the version that is live. */
const CHECK = 'DEPLOY_CHECK';

/** What every container gets, with the number that tells which deploy it is of. */
function serviceOf(version: Version, limits: Limits) {
  const labels = { [DEPLOY_NUMBER_LABEL]: String(version.deployNumber) };
  return { ...service(version, limits), labels };
}

/** Lets a container reach the database, over a network beside the ones that it has. */
function withDatabase(app: Service, databaseUrl: string | undefined, networks: string[]): Service {
  if (databaseUrl === undefined) throw new Error('the address of its database is not known');
  const environment = { ...app.environment, DATABASE_URL: databaseUrl };
  return { ...app, environment, networks: [...networks, 'database'] };
}

const databaseNetwork = (project: Project) => ({
  networks: { database: { name: databaseNameOf(project), external: true } },
});

/**
 * The Compose file of a version. Its containers find each other by name in the normal
 * network of the file, and only those that ask for the database are in that network too.
 * Two versions can be in there at once. Docker looks for a name in it last, because it
 * has no way out, so each version finds its own containers first.
 */
function fileOf(
  name: string,
  project: Project,
  version: Version,
  { containers, databaseUrl, secrets }: Given,
  more: (port: number) => { environment?: Record<string, string>; [part: string]: unknown },
): ComposeFile {
  const services = Object.entries(containers).map(([container, needs]) => {
    const { port, start, database } = needs;
    const base = serviceOf(version, needs);
    const own = Object.entries(secrets).filter(([secret]) => needs.secrets.includes(secret));
    const { environment, ...rest } = more(port);
    const app = {
      ...base,
      ...(start !== undefined && { command: start }),
      environment: {
        ...namesFor(Object.fromEntries(own)),
        ...base.environment,
        ...environment,
      },
      ...rest,
    };
    return [container, database ? withDatabase(app, databaseUrl, ['default']) : app];
  });
  const hasDatabase = Object.values(containers).some(({ database }) => database);
  return {
    name,
    services: Object.fromEntries(services),
    ...(hasDatabase && databaseNetwork(project)),
  };
}

/** Starts a version beside the running one, where no visitor can reach it. */
export function startCheck(project: Project, version: Version, directory: string, given: Given) {
  const more = () => ({ environment: { [CHECK]: 'true' } });
  const file = fileOf(checkNameOf(project), project, version, given, more);
  return up(join(directory, 'check.yaml'), file, version, given.secrets);
}

/**
 * Starts the migration of a version, once for all of its containers. It gets no
 * secrets: it only has to change the database.
 */
export function startMigration(
  project: Project,
  version: Version,
  directory: string,
  { limits, databaseUrl }: GivenToMigration,
) {
  const app = {
    ...serviceOf(version, limits),
    command: ['node', MIGRATION_FILE],
    healthcheck: { disable: true },
  };
  const file = {
    name: migrateNameOf(project),
    // It needs nothing but the database, and a network of its own takes time to make.
    services: { [APP]: withDatabase(app, databaseUrl, []) },
    ...databaseNetwork(project),
  };
  return up(join(directory, 'migrate.yaml'), file, version);
}

/** Removes what ran beside a project: its check or its migration. */
export async function takeDown(composeProject: string): Promise<void> {
  await docker(['compose', '--project-name', composeProject, 'down', '--timeout', '0']);
}

/** Makes this version the one that runs, and does nothing when it already is. */
export async function start(
  project: Project,
  version: Version,
  directory: string,
  given: Given,
): Promise<Fault | undefined> {
  const file = fileOf(project.name, project, version, given, (port) => ({
    ports: [`127.0.0.1:${port}:${PORT}`],
    // Back after a crash or a reboot, unless the deployer stopped it.
    restart: 'unless-stopped',
  }));
  const path = join(directory, 'compose.yaml');
  const fault = await up(path, file, version, given.secrets);
  if (fault !== undefined) return fault;
  // When an earlier call was cut off while it replaced a container, there are
  // two of it. Compose from 5.7.0 to at least 5.8.1 then removes the old one, does not
  // start the new one, and says that all went well. The next time it starts it.
  const containers = await containersOf(project.name);
  if (!containers.some((one) => one.status === 'created')) return undefined;
  return up(path, file, version, given.secrets);
}

export async function composeUp(
  path: string,
  file: ComposeFile,
  timeout?: number,
  secrets: Secrets = {},
): Promise<void> {
  // JSON is valid YAML, and needs no library to write.
  await replaceFile(path, `${JSON.stringify(file, null, 2)}\n`, PRIVATE);
  // The name is in the file too, but a COMPOSE_PROJECT_NAME would go before that.
  const project = ['--project-name', file.name, '--file', path];
  const command = ['compose', '--progress', 'quiet', ...project, 'up', '--detach'];
  await docker(command, timeout, '', valuesFor(secrets));
}

/** Returns why it could not start, or `undefined` when it did. */
async function up(
  path: string,
  file: ComposeFile,
  { deployNumber }: Version,
  secrets: Secrets = {},
): Promise<Fault | undefined> {
  try {
    await composeUp(path, file, undefined, secrets);
    return undefined;
  } catch (error) {
    if (!(error instanceof DockerRefused)) throw error;
    const containers = await containersOf(file.name);
    const tried = containers.find((one) => one.deployNumber === deployNumber && one.error);
    // Docker did not get as far as starting it: there is no room, or no free
    // network. That is not the version's fault.
    if (!tried) throw error;
    const reason = `${whichOf(tried.service)} could not start: ${tried.error}`;
    return { reason, containers: [tried.service] };
  }
}
