// How the database of every project is made and run. The deployer does it with
// exactly this on the server, and `platform verify` too, so a project meets the
// same Postgres everywhere.
//
// The deployer has no packages in its image. So this file imports nothing.

/** In an image, what it asks for. Without it, or empty, a project has no database. */
export const DATABASE_LABEL = 'gg.vyoh.database';
/** On a volume, the project whose data it holds. A backup finds databases by it. */
export const VOLUME_LABEL = 'gg.vyoh.database-of';
/** The only database there is. A newer Postgres cannot read the data of an older one. */
export const DATABASE = 'postgres-18';
export const MAJOR = '18';
/** In a project, what runs its migrations. In a fixed place, like `/health` and the port. */
export const MIGRATION_FILE = 'src/server/migrate.ts';
/** How that ends when a table stayed in use. It has changed nothing then. */
export const TABLE_IN_USE = 75;
/** How long it may take. */
export const MIGRATION_MINUTES = 3;
/** The version is only here to be read: Docker goes by the digest. */
export const DATABASE_IMAGE =
  'postgres:18.7-alpine3.25@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5';

/** Where the volume goes. The data is in a folder per major version. */
const FOLDER = '/var/lib/postgresql';
/** In MB, for a project that asks for nothing else. */
export const DATABASE_MEMORY = 256;
/** With 128, filling a database ran out of memory. See `docs/database.md`. */
export const LEAST_DATABASE_MEMORY = DATABASE_MEMORY;
/** As much as one container of a project. */
export const MOST_DATABASE_MEMORY = 2048;

/** What the container that makes the data and the one that runs it have in common. */
const LIMITS = {
  user: 'postgres',
  cap_drop: ['ALL'],
  security_opt: ['no-new-privileges'],
  // With one, ten requests at once wait for each other. One less than the servers
  // have, so that one database cannot take them whole. See `docs/database.md`.
  cpus: 3,
  pids_limit: 128,
};

/** The database, as Compose describes it. Containers on its network find it by this name. */
export const SERVICE = 'database';

export function databaseService(volume: string, memory = DATABASE_MEMORY) {
  return {
    ...LIMITS,
    mem_limit: `${memory}m`,
    memswap_limit: `${memory}m`,
    image: DATABASE_IMAGE,
    // Not the image's own start: that makes the data itself when there is none,
    // and leaves it half made when it is cut off.
    entrypoint: ['postgres', '-D', `${FOLDER}/${MAJOR}/docker`],
    command: [
      'listen_addresses=*',
      `shared_buffers=${Math.floor(memory / 8)}MB`,
      'max_connections=20',
    ].flatMap((setting) => ['-c', setting]),
    read_only: true,
    // 70 is the user postgres in this image.
    tmpfs: ['/tmp', '/var/run/postgresql:uid=70,gid=70'],
    volumes: [`${volume}:${FOLDER}`],
    logging: { options: { 'max-size': '10m', 'max-file': '3' } },
  };
}

/**
 * The same limits for `docker run`, with the volume and without a network. What it does
 * needs no more memory than the least, whatever the project asks for.
 */
export function makerArguments(volume: string): string[] {
  const memory = `${DATABASE_MEMORY}m`;
  return [
    ...['--user', LIMITS.user, '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'],
    ...['--memory', memory, '--memory-swap', memory, '--cpus', String(LIMITS.cpus)],
    ...['--pids-limit', String(LIMITS.pids_limit), '--network', 'none'],
    ...['--volume', `${volume}:${FOLDER}`, '--entrypoint', 'sh'],
  ];
}

/**
 * Makes the data when there is none and `MAKE` is set, and prints what is there:
 * a line with the major versions, and one with the repo it belongs to.
 *
 * It can be killed at any point. The data gets its real name when it is
 * complete, and by then the file with the repo is there too.
 */
export const MAKE_DATA = `set -e
cd ${FOLDER}
versions() { for data in */docker; do if [ -e "$data" ]; then echo "\${data%/docker}"; fi; done; }
if [ -n "$MAKE" ] && [ -z "$(versions)" ]; then
  rm -rf making
  # Sorted by Postgres itself, so another base image cannot break an index.
  initdb --pgdata=making --username=postgres --auth=trust --encoding=UTF8 \\
    --locale-provider=builtin --locale=C.UTF-8 >/dev/null
  # The administrator only signs in from inside the container.
  printf 'local all postgres trust\\nhost all app all scram-sha-256\\n' >making/pg_hba.conf
  echo "$REPO" >repo
  mkdir -p ${MAJOR}
  # initdb has synced its own files. Without names, this would also write out
  # what every other program on the server has waiting.
  sync making/pg_hba.conf making repo .
  mv making ${MAJOR}/docker
  sync ${MAJOR} .
fi
echo versions $(versions)
echo repo "$(if [ -e repo ]; then cat repo; fi)"`;

/**
 * For `psql`, on its input so that the password is in no list of processes.
 * Makes the role and the database when they are not there, sets the password,
 * and signs in with it over the network, the way a project does.
 */
export const setUp = (password: string) => `\\set ON_ERROR_STOP on
select 'create role app' where not exists (select from pg_roles where rolname = 'app') \\gexec
alter role app login password '${password}';
select 'create database app owner app'
  where not exists (select from pg_database where datname = 'app') \\gexec
\\connect ${databaseUrl(password, '127.0.0.1')}
select 1;
`;

export function databaseUrl(password: string, host = SERVICE): string {
  return `postgres://app:${password}@${host}:5432/app`;
}
