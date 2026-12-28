import type { Server } from '@vyoh/server';
import { type Database, pageOf } from '@vyoh/server/database';
import { getColumns } from 'drizzle-orm';
import { notesQuerySchema, notesSchema } from '../contract/notes.ts';
import * as schema from './db/schema.ts';

const { id, createdAt } = schema.notes;

/**
 * The example route on the database, the newest note first and 50 at a time. It only
 * reads, because anyone could use one that writes as soon as the project is online.
 */
export const notes = (db: Database<typeof schema>) => async (app: Server) => {
  app.get(
    '/notes',
    { schema: { querystring: notesQuerySchema, response: { 200: notesSchema } } },
    async ({ query }) => {
      // In the order of the index in `schema.ts`.
      const newestFirst = { column: createdAt, descending: true };
      const page = pageOf([newestFirst, { column: id, descending: true }], 50, query.after);
      const { items, next } = await page.answer(
        db
          .select({ ...getColumns(schema.notes), cursor: page.cursor })
          .from(schema.notes)
          .where(page.where)
          .orderBy(...page.orderBy)
          .limit(page.limit),
      );
      return {
        items: items.map((note) => ({ ...note, createdAt: note.createdAt.toISOString() })),
        next,
      };
    },
  );
};
