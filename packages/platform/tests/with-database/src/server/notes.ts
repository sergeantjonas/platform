import type { Server } from '@vyoh/server';
import type { Database } from '@vyoh/server/database';
import * as z from 'zod/mini';
import * as schema from './db/schema.ts';

const newNote = z.object({ body: z.string() });
const answer = z.object({ notes: z.array(z.string()) });

export const notes = (db: Database<typeof schema>) => async (app: Server) => {
  app.get('/notes', { schema: { response: { 200: answer } } }, async () => {
    const rows = await db.query.notes.findMany();
    return { notes: rows.map(({ body }) => body) };
  });
  app.post('/notes', { schema: { body: newNote } }, async ({ body }, reply) => {
    await db.insert(schema.notes).values(body);
    return reply.code(204).send();
  });
};
