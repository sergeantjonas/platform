import type { Server } from '@vyoh/server';
import type { Database } from '@vyoh/server/database';
import { notesSchema } from '../contract/notes.ts';
import type * as schema from './db/schema.ts';

/**
 * The example route on the database, the newest note first. It only reads,
 * because anyone could use one that writes as soon as the project is online.
 */
export const notes = (db: Database<typeof schema>) => async (app: Server) => {
  app.get('/notes', { schema: { response: { 200: notesSchema } } }, async () => {
    const rows = await db.query.notes.findMany({ orderBy: { createdAt: 'desc' }, limit: 50 });
    return { notes: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })) };
  });
};
