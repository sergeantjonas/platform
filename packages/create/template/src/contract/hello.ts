// zod/mini and not zod: the page checks answers against this file too, and
// the full library adds 15 kB to its script after compression.
import * as z from 'zod/mini';

/** What `GET /api/hello` answers. */
export const helloSchema = z.object({
  name: z.string(),
  commit: z.string(),
  startedAt: z.iso.datetime(),
});

export type Hello = z.infer<typeof helloSchema>;
