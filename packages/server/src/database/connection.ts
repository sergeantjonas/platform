import type { ClientConfig } from 'pg';

/** Where the database is. The deployer, or `platform database`, passes it on. */
export function readDatabaseUrl(): string | undefined {
  return process.env.DATABASE_URL || undefined;
}

/** What every connection has. The name of the database is only ever in `url`. */
export function connectionTo(url: string): ClientConfig {
  return {
    connectionString: url,
    // Postgres looks every second whether whoever asked is still there. It would
    // otherwise finish the query of a server that is gone, and a database cannot
    // be renamed, as a restore does, while it is in use.
    options: '-c client_connection_check_interval=1000',
  };
}
