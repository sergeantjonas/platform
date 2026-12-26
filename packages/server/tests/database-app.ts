// An app with a database, that `start-app.ts` starts as a process of its own.
import { createServer, type Server, start } from '@vyoh/server';
import { openDatabase } from '@vyoh/server/database';
import { sql } from 'drizzle-orm';
import * as schema from './schema.ts';

const app = createServer({ name: 'test', toJsonSchema: (schema) => schema });
const db = openDatabase(app, schema);
app.register(async (api: Server) => {
  api.get('/notes', async () => db.query.notes.findMany());
  api.get('/slow', async () => db.execute(sql`select pg_sleep(60)`));
  api.get('/slower', async () =>
    db.transaction(async (tx) => {
      await tx.execute(sql`set local statement_timeout = 0`);
      await tx.execute(sql`select pg_sleep(60)`);
    }),
  );
  // Never gives it back, so nothing but the server listens to it.
  api.get('/take', async () => {
    await db.$client.connect();
    return 'taken';
  });
});
await start(app);
