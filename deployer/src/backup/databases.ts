import { VOLUME_LABEL } from '../../../packages/platform/src/lib/database.ts';
import { docker } from '../docker.ts';

export type Database = {
  /** Whose data it is. Its dumps go in a folder with this name. */
  project: string;
  volume: string;
};

/** Of every table, whether it has any rows. */
export type Tables = Record<string, boolean>;

/** Every database on this server, also of a project that is not on the list any more. */
export async function findDatabases(): Promise<Database[]> {
  const format = `{{.Name}} {{.Label "${VOLUME_LABEL}"}}`;
  const filter = ['--filter', `label=${VOLUME_LABEL}`];
  const found = await docker(['volume', 'ls', ...filter, '--format', format]);
  return found
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [volume = '', project = ''] = line.split(' ');
      return { volume, project };
    });
}

/** The container that runs on this data, or `undefined` when nothing does. */
export async function containerOn(volume: string): Promise<string | undefined> {
  const filters = [
    `volume=${volume}`,
    'status=running',
    // What a deploy starts for a moment to look at the data is not from Compose.
    'label=com.docker.compose.service',
  ].flatMap((filter) => ['--filter', filter]);
  const [id] = (await docker(['ps', '--quiet', ...filters])).split('\n');
  return id || undefined;
}

// Other sessions have temporary tables, which are in a schema `pg_temp_…`.
const TABLES = `
select coalesce(json_object_agg(
  format('%I.%I', schemaname, tablename),
  (xpath('/row/filled/text()', query_to_xml(
    format('select exists (select from %I.%I) as filled', schemaname, tablename), false, true, ''
  )))[1]::text = 'true'
), '{}')
from pg_tables
where schemaname !~ '^pg_' and schemaname <> 'information_schema'`;

export async function tablesIn(container: string): Promise<Tables> {
  // Postgres itself stops it when a table stays locked.
  const env = ['--env', 'PGOPTIONS=-c statement_timeout=60s'];
  const psql = ['psql', '--username', 'postgres', '--no-psqlrc', '--tuples-only', '--no-align'];
  const answer = await docker(['exec', ...env, container, ...psql, '--command', TABLES, 'app']);
  return JSON.parse(answer);
}
