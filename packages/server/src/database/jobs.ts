import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

const moment = (name: string) => timestamp(name, { withTimezone: true });

/**
 * The last run of each job of `daily`. The project exports it from its own `schema.ts`,
 * so its migration is one like any other.
 */
export const jobs = pgTable('jobs', {
  name: text().primaryKey(),
  startedAt: moment('started_at').notNull(),
  /** Empty while it runs, and after it was cut off. */
  endedAt: moment('ended_at'),
  /** Why it failed. Empty when it did not. */
  error: text(),
  /** How often it was started for the same day. More than once when it was cut off. */
  tries: integer().notNull().default(1),
});
