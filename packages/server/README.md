# @vyoh/server

The Fastify server that every project on `vyoh.gg` runs on. It answers `/health`, serves the built page, holds routes to their schemas, writes the logs and stops cleanly. The reasons are in [`docs/starter.md`](https://github.com/sergeantjonas/platform/blob/main/docs/starter.md), under "The packages" and "Contracts". It is made for my own projects: there is no license to use it, and no support.

```ts
// src/server/app.ts
import { type AppOptions, createServer, type Server } from '@vyoh/server';
import { en } from 'zod/locales';
import * as z from 'zod/mini';
import { notes } from './notes.ts';

// zod/mini has no texts of its own: without these, a refused request only
// hears "Invalid input".
z.config(en());

export function buildApp(options: AppOptions = {}): Server {
  const app = createServer({
    name: 'hello',
    toJsonSchema: (schema) => z.toJSONSchema(schema, { io: 'input' }),
    ...options,
  });
  app.register(notes, { prefix: '/api' });
  return app;
}
```

`start(buildApp({ webRoot }))` then listens on `HOST` and `PORT`. Fastify is a peer dependency, so the project lists it itself. With a second copy of Fastify, the types of the two would not fit together.

## Routes

```ts
export async function notes(app: Server): Promise<void> {
  app.get(
    '/notes',
    {
      config: {
        contract: { users: ['devhub'], expect: 'when its page opens', whenDown: 'shows no notes' },
      },
      schema: { querystring: searchSchema, response: { 200: notesSchema } },
    },
    async ({ query }) => findNotes(query),
  );
}
```

- **Schemas** can come from any library that follows Standard Schema, such as zod or valibot. The handler gets its types from them.
- **A request** that does not fit gets a 400 that names the field, such as `querystring.limit`. Values in an address arrive as text, so use `z.coerce.number()` for a number. Names of headers arrive in lowercase, so write them that way in the schema. A body has one schema, not one per content type, and no schema of a request may be asynchronous.
- **An answer** loses the fields its schema does not have, and becomes a 500 when a required one is missing. The rest is not checked.
- **An error that nobody catches** gives a 500 without its text, which is only in the log. An error that has a `statusCode` or `status` keeps that. Below 500 its text is sent too. That is right for a 404 that you throw yourself, but a library can do the same, so catch its errors. To say something with a 503, send that answer instead of throwing it.
- **`contract`** is for a route that others use. It says who they are, how often to expect the data, and what a caller does when it is down: all three, or none. A route that will go gets `deprecated: true` in its `schema` first.
- **Put every route in a plugin.** `createServer` refuses one that is added to the app directly, because whatever reads the routes would miss it.

## In the page

```ts
// src/web/main.tsx
import { reloadAfterDeploy } from '@vyoh/server/page';

reloadAfterDeploy();
```

After a deploy, a tab that was already open asks for files that are gone, and the server answers 404. This reloads the page then, once a minute at most. It needs a browser that allows storage, because it could go on forever without. Vite bundles this part, and it loads nothing of the server.

## For tools

`beforeRoutes(app, toJsonSchema)` in the options is called before the first route exists. A plugin or hook that is added there sees every route, also `/health`. The schemas of an answer are JSON Schema by then, and `toJsonSchema` converts those of a request.

## Working on it

```sh
pnpm verify  # builds, then checks the types and runs the tests
```

The tests use the built package, as a project does. Every run builds it once at the start, so start a watch again after a change in `src`. One of them holds `/health` to the fields that were promised: a new one is free, and none may be renamed or removed.
