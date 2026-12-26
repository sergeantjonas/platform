import { pgTable, text, uuid } from 'drizzle-orm/pg-core';

export const notes = pgTable('notes', {
  id: uuid().primaryKey().defaultRandom(),
  body: text().notNull(),
});
