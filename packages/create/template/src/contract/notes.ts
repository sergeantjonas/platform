import * as z from 'zod/mini';

/** What `GET /api/notes` answers. */
export const notesSchema = z.object({
  notes: z.array(z.object({ id: z.uuid(), body: z.string(), createdAt: z.iso.datetime() })),
});
