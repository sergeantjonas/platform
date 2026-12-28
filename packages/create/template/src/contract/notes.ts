import * as z from 'zod/mini';

/** Which notes to answer: those after the last page, or the first ones. */
export const notesQuerySchema = z.object({ after: z.optional(z.string()) });

/** What `GET /api/notes` answers. */
export const notesSchema = z.object({
  items: z.array(z.object({ id: z.uuid(), body: z.string(), createdAt: z.iso.datetime() })),
  /** What the next page starts after. Null when this is the last one. */
  next: z.nullable(z.string()),
});
