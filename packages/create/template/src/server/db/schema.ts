import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Every table has to be exported from this file: `pnpm verify` reads them here.

/** The example table. Replace it with the project's own. */
export const notes = pgTable('notes', {
  id: uuid().primaryKey().defaultRandom(),
  body: text().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
