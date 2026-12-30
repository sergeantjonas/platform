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
        contract: { users: ['console'], expect: 'when its page opens', whenDown: 'shows no notes' },
      },
      schema: { querystring: searchSchema, response: { 200: notesSchema } },
    },
    async ({ query }) => findNotes(query),
  );
}
```

- **Schemas** can come from any library that follows Standard Schema, such as zod or valibot. The handler gets its types from them.
- **A request** that does not fit gets a 400 that names the field, such as `querystring.limit`. Values in an address arrive as text, so use `z.coerce.number()` for a number. Names of headers arrive in lowercase, so write them that way in the schema. A body has one schema, not one per content type, and no schema of a request may be asynchronous.
- **A refusal** has a list beside its text, so that a form can put each message beside its field:

  ```json
  {
    "statusCode": 400,
    "code": "FST_ERR_VALIDATION",
    "error": "Bad Request",
    "message": "body.title: Too small: …; body.guests.0.age: Too small: …",
    "issues": [
      { "in": "body", "path": ["title"], "message": "Too small: …" },
      { "in": "body", "path": ["guests", 0, "age"], "message": "Too small: …" }
    ]
  }
  ```

  `in` is `body`, `query`, `path` or `header`. The line of text has Fastify's words for them, such as `querystring`. `path` and `message` are those of Standard Schema, so the page finds the same ones with the same schema. The texts are those of the library: zod leaves out the value that was sent, and valibot can name it. A request that does not fit gets ten at most. `code` is Fastify's, and only there for such a request.

- **To refuse something yourself,** in the same form: `throw new Refusal(409, 'The title is taken.', [{ in: 'body', path: ['title'], message: 'Choose another one.' }])`, from `@vyoh/server`. The status is from 400 to 499, and the list can be left out. An error handler of your own has to send the list itself. Only a `Refusal` sends a list: the issues of a library can hold what was sent.
- **A route that describes its own 400 or 409,** or a `default`, gets `issues` in that schema by itself, when it is a plain object. It is then in `contract.json` too. Otherwise the list is a promise of this package to every project, as `/health` is: a field may come, and none is renamed or removed.
- **An answer** loses the fields its schema does not have, and becomes a 500 when a required one is missing. The rest is not checked.
- **An error that nobody catches** gives a 500 without its text, which is only in the log. An error that has a `statusCode` or `status` keeps that. Below 500 its text is sent too. That is right for a 404 that you throw yourself, but a library can do the same, so catch its errors. To say something with a 503, send that answer instead of throwing it.
- **nginx's entry for projects compresses an answer in JSON or HTML** from 1 kB on, with gzip, so the server does not. A live stream goes out as it is. In `pnpm dev` and the tests nothing is compressed.
- **An answer with a secret beside something that the visitor sent** should not be compressed. Its size then says how much the two are alike, and another site can try one text after another and guess the secret. Keep the two in different answers, or let the route set `content-encoding: identity`, which nginx leaves alone.
- **`contract`** is for a route that others use. It says who they are, how often to expect the data, and what a caller does when it is down: all three, or none. A route that will go gets `deprecated: true` in its `schema` first.
- **`request.ip`** is the address of the visitor, `request.host` the name that was asked for, and `request.protocol` is `https`. All three come from nginx. Without nginx, as in `pnpm dev` and the tests, they are what the server sees itself.
- **A change that a page of another site sends is refused,** with a 403, before the route hears of it. The browser of a visitor adds their password or cookie to such a request by itself, so it would count as theirs. This holds for every method but `GET`, `HEAD` and `OPTIONS`. So a `GET` never changes anything: a link on any site can send one. The server looks at `Sec-Fetch-Site`, and without that at `Origin`, which both come from the browser. A program such as `curl` sends neither and gets through. Another name under `vyoh.gg` counts as another site.
- **Not covered is a WebSocket,** which begins with a `GET`. A route that opens one has to look at `Origin` itself.
- **At a port of its own,** such as 8443, nginx passes on a host without that port. A browser that does not send `Sec-Fetch-Site` is then refused on the project's own page. That is one from before 2023, or any one without HTTPS.
- **A route that has to take changes from other sites** says why: `config: { fromOtherSites: 'the sign-in page sends its answer as a form' }`. It then has to know by itself who sends them.
- **In `pnpm dev`** the page and the server have to see the same host. Write the proxy of Vite as `'/api': { target }`, because its short form `'/api': target` changes the host. A page on `http://192.168.…` is then refused.
- **The log** has the method, the path and the name that were asked for, and not who asked.
- **Put every route in a plugin.** `createServer` refuses one that is added to the app directly, because whatever reads the routes would miss it.

## Live streams

A route that keeps sending, for `EventSource` in a page, answers with the type `text/event-stream`. Such an answer has no end of its own, so the server ends it when it is asked to stop. Other answers get 8 seconds to finish.

- **Give it that type.** With `reply.type(…).send(…)` that is enough. When the route writes to `reply.raw` itself, the page also has to send `Accept: text/event-stream`. `EventSource` always does, and `fetch` does not. An answer that such a route writes without any type is taken for a stream when the page asked for one.
- **Stop what the route does for a stream** when `reply.raw` says `close`. That also comes when the visitor leaves.
- **The page has to open it again itself** when its `readyState` is `EventSource.CLOSED`. A browser asks again after a stream that ended, but it gives up after a 503, which nginx answers while the next version starts.

## With a database

A project with a database installs `pg` and `drizzle-orm` itself, the second at exactly the version in this package's `peerDependencies`. After a new version of this package, `pnpm platform update` writes that one. Another project installs neither. The reasons are in [`docs/database.md`](https://github.com/sergeantjonas/platform/blob/main/docs/database.md), under "In the server's code".

```ts
// src/server/app.ts, in buildApp
import { type Database, openDatabase } from '@vyoh/server/database';
import * as schema from './db/schema.ts';

const app = createServer({ ... });
const db = openDatabase(app, schema);
app.register(notes(db), { prefix: '/api' });
```

```ts
// src/server/notes.ts
export const notes = (db: Database<typeof schema>) => async (app: Server) => {
  app.get('/notes', { schema: { response: { 200: notesSchema } } }, () =>
    db.query.notes.findMany(),
  );
};
```

```ts
// src/server/migrate.ts, which the deployer starts before a new version
import { join } from 'node:path';
import { migrate } from '@vyoh/server/database';

await migrate(join(import.meta.dirname, 'db/migrations'));
```

- **Where the database is** comes from `DATABASE_URL`. On a laptop and in the tests, `@vyoh/platform` sets that (see its README, under "A database for the work"). Without it the app can be made and started, and every query fails. With `NODE_ENV=production`, as in the image, `openDatabase` throws.
- **Call `openDatabase` once, right after `createServer`.** In a plugin it throws, because `/health` is there already.
- **`/health`** answers 503 within 2 seconds when the database does not answer, with the same fields and another `status`. The log has the reason once, and a line when the database is back.
- **A query** may take 5 seconds, a limit that Postgres itself keeps, and so may a transaction that waits for something else. For a longer one, start its transaction with ``await tx.execute(sql`set local statement_timeout = '1min'`)``. A page that waits for it needs a longer `timeout` too (see "Asking the server"). A server that stops gives up after 8 seconds and cuts it off.
- **When the database is silent,** because the network is gone or Postgres hangs, a query fails within 6 seconds, also in a transaction with a longer limit. After 4 seconds without an answer, the server asks Postgres over another connection whether it still works on the query. The log says when it ended one.
- **Relations between tables are not known.** `openDatabase` takes only the tables, so `db.query` has no `with`. A join works: `db.select().from(notes).leftJoin(…)`.
- **There are 5 connections.** A query that finds none free for 2 seconds fails.
- **When the server stops,** the connections close after the last request, and after the `onClose` hooks of the project's plugins.
- **`migrate`** runs every migration in the folder that the database does not have yet. It throws when one fails, or when the folder has none. When a table stays in use, it ends the process with exit code 75, so nothing after it runs.

### The next page of a list

```ts
import { pageOf } from '@vyoh/server/database';

app.get('/notes', { schema: { querystring, response } }, ({ query: { limit, after } }) => {
  const newestFirst = { column: notes.createdAt, descending: true };
  const page = pageOf([newestFirst, { column: notes.id, descending: true }], limit, after);
  return page.answer(
    db
      .select({ id: notes.id, title: notes.title, cursor: page.cursor })
      .from(notes)
      .where(and(eq(notes.archived, false), page.where))
      .orderBy(...page.orderBy)
      .limit(page.limit),
  );
});
```

The answer has `items`, and in `next` where the next page starts, which is `null` at the end. The page sends `next` back as `after`, and `pagesOf` does that by itself (see "With TanStack Query"). Give every list these two fields, also one that is short today: an answer that is a bare list can never get a second field. Only a list with numbered pages has others, see below.

- **The last column has to be one that is never the same twice,** such as the id. When two rows at the edge of a page are in the same place, `answer` throws, because one of them would be lost.
- **Postgres writes the cursor.** A `Date` has only milliseconds, so with one in the cursor a list loses rows that were made in the same millisecond.
- **A list needs an index on the same columns.** When all go in one direction, a plain one is right for both ways: `index().on(createdAt, id)`. For two directions it is `index().on(createdAt.desc().nullsFirst(), id)`. Drizzle makes something else of `desc()` alone, and Postgres then sorts the whole list for every page. After 150,000 rows a page took 0.2 ms, against 3.6 ms with an `offset`.
- **Empty values come last,** in both directions. Such a column needs `desc()` in its index, without `nullsFirst()`. Far down it is still as slow as an `offset`, so sort by a column that is never empty where you can.
- **Sort by columns of the table that the list is of.** One that comes with a `leftJoin` can be empty where its table says that it cannot, and the next page is then a 400.
- **A cursor of another order,** or one that somebody wrote by hand, is a 400. So give `answer` the query itself, and not its rows. On a request with a cursor, any value that Postgres cannot read or count with is taken for this. A fault of that kind in your own query is then a 400 too, and a 500 on the first page.
- **`limit`** comes from the visitor, so its schema needs a most.

### A page by its number

```ts
import { numberedPageOf } from '@vyoh/server/database';

const querystring = z.object({
  page: z.optional(z.coerce.number().check(z.int(), z.gte(1))),
  q: z.optional(z.string().check(z.maxLength(100))),
});

app.get('/pages', { schema: { querystring, response } }, ({ query: { page: number, q } }) => {
  const byTitle = { column: pages.title };
  const page = numberedPageOf([byTitle, { column: pages.id }], 20, number);
  const found = q ? ilike(pages.title, `%${q}%`) : undefined;
  return page.answer(
    db
      .select({ id: pages.id, title: pages.title })
      .from(pages)
      .where(found)
      .orderBy(...page.orderBy)
      .limit(page.limit)
      .offset(page.offset),
    db.$count(pages, found),
  );
});
```

The answer has `items`, the `total` of all pages, and `perPage`. It has no `next`, because the page of the browser reckons that itself. A list that has `next` today can get the other two later, and the other way round.

- **When to take it:** for a table that someone sorts or searches and comes back to. For what is read from new to old, take `pageOf`. The README of `@vyoh/ui`, under "Which of the two", says more, and has the links to the pages.
- **Give the count the same `where` as the rows.** It is asked only when the rows do not tell how many there are, so a search with a few results counts nothing.
- **The last column has to be one that is never the same twice** here too. Otherwise a row can come on two pages, and another on none. Nothing notices that.
- **Something new on top moves each row on.** Someone who goes to the next page then sees the last row again, and after a row is removed, one is missed. Nothing can repair that: it is what numbers mean.
- **A number past the end** is an answer without `items`, with the real `total`. One that is no page, such as 0, is a 400.

What it costs, in milliseconds in Postgres 18.7 on a laptop, with 20 rows on a page:

| Rows in the table | Page at three quarters, by number | The same with `pageOf` | Counting all | Counting what a search with `ilike` found |
| ----------------- | --------------------------------- | ---------------------- | ------------ | ----------------------------------------- |
| 1,000             | 0.04                              | 0.03                   | 0.02         | 0.6                                       |
| 10,000            | 0.24                              | 0.03                   | 0.15         | 5.6                                       |
| 200,000           | 5.5                               | 0.04                   | 5.0          | 149                                       |

So with a few thousand rows nobody notices, and a search in many rows needs an index of its own, whichever way the pages go.

## With sign-in

```ts
import { createServer, type Server } from '@vyoh/server';
import { addSignIn, userOf } from '@vyoh/server/sign-in';

const app = createServer({ name: 'notes', toJsonSchema });
addSignIn(app, { demo: true });

app.register(async (api: Server) => {
  api.get('/api/notes', { config: { allow: 'signed-in' } }, async (request) =>
    notesOf(userOf(request).id),
  );
});
```

People sign in with their account at `id.vyoh.gg`, and stay signed in for 30 days without a visit. How it works and why is in [`docs/sign-in.md`](https://github.com/sergeantjonas/platform/blob/main/docs/sign-in.md), under "In a project". The project lists `openid-client` itself, and one without sign-in does not have it.

**It is not ready for a project on the server yet.** The deployer does not register one until step 7 of that document.

- **Call `addSignIn` once, right after `createServer`.** In a plugin it throws, because its rules would hold for that plugin only.
- **Every route under `/api` says who may use it,** in `config`: `allow: 'anyone'`, `'signed-in'` or `'owner'`. The server does not start when one says nothing. A route elsewhere may say it too. Nobody gets a 401, and somebody else than the owner a 403. A route such as `/*` or `/:part/list` without it gives a 404 for an address under `/api`.
- **`userOf(request)`** gives the `id`, the `name` and the `role`: `owner`, `user` or `demo`. On a route for `anyone` it refuses who is not signed in, and `request.user` is `null` there. Store the `id`, which never changes. A name can change, and two people can have the same.
- **Keycloak knows only who the owner is.** What each `user` may do is in the project's own database.
- **A route without `allow` that only reads does not look at the session,** so `request.user` is `null` there for everyone, and `userOf` gives a 500.

| Address                      | What it does                                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `GET /auth/sign-in?to=/page` | goes to `id.vyoh.gg`, and comes back to that page of the project                                                    |
| `GET /auth/callback`         | where the browser comes back                                                                                        |
| `POST /auth/sign-out`        | ends the session here and at Keycloak. `{ "everywhere": false }` when Keycloak did not hear of it                   |
| `POST /auth/demo`            | an hour of the role `demo`, only with `demo: true`. A 409 for who is signed in, also while Keycloak does not answer |
| `GET /auth/me`               | `{ "user": { "id", "name", "role" } }`, or `{ "user": null }`                                                       |

- **A demo changes nothing.** Every request of one gets a 403, but `GET`, `HEAD`, `OPTIONS`, signing out, and an error of the page for the log. This also holds on a route for `anyone` or without `allow`. It does see each route for `signed-in`. So the handler looks at the role when a visitor may not see everything.
- **The session is in a cookie** that only the project can read and make, and nowhere on the server. Once an hour the project asks Keycloak whether it still counts, with the first request after that hour. So signing out elsewhere, a role that was taken away and a removed account arrive within the hour. After signing out, a copy of the cookie is worth nothing. The server only remembers that for a day and until it restarts, and then the copy works until the next check. When Keycloak did not hear of the signing out, that check says yes, so the copy goes on.
- **An answer that a route writes to `reply.raw`,** such as a stream, cannot renew the cookie. The next ordinary answer does.
- **When Keycloak does not answer,** a page waits a second, or three when the last answer is more than 24 hours old. Then nobody waits for the next ten. Who was confirmed in the last 24 hours stays in. Anyone else counts as not signed in until it answers, and keeps the cookie.
- **A change with a session has to come from the page itself,** and the browser has to say so. This is stricter than the rule under "Routes": a program that sends a session and does not say where it comes from gets a 403. On a route with `fromOtherSites`, the session of a request from elsewhere does not count.
- **A WebSocket is not covered.** It begins with a `GET`, so the route has to look at `Origin` itself, and refuse a demo that writes.

| Variable             | Holds                                                                                                            |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `SIGN_IN_ISSUER`     | the address of the realm: `https://id.vyoh.gg/realms/vyoh`                                                       |
| `SIGN_IN_SECRET`     | **secret:** what the project shows Keycloak                                                                      |
| `SIGN_IN_COOKIE_KEY` | **secret:** closes the sessions, 32 characters or more. Another one than the first. A new one signs everyone out |

With `NODE_ENV=production`, as in the image, `addSignIn` throws without them. Elsewhere the app starts, nobody can sign in, and the demo works until the next start. At Keycloak the project is called `project-<name>`.

## Work that starts by itself

```ts
import { repeat } from '@vyoh/server/jobs';

app.register(repeat({ name: 'alerts', do: deliverAlerts, pause: 15_000 }));
```

`repeat` does something once the server listens, and again 15 seconds after it ended. So it never does the same thing twice at once.

- **It starts when the server listens,** and not when it is only ready. So a test that uses `inject`, and `pnpm verify` when it reads the routes, start nothing. A test of the work itself lets the app listen on port 0.
- **Not in the check of a new version.** That one runs beside the old one, on the same data.
- **`needsSecrets: true`** is for work that calls others. It then stays off where `@vyoh/platform` fills in the example secrets of `platform.jsonc`: in `verify`, also in its image test, and in `pnpm dev`. Other work does run in the image test, on an empty database.
- **When it fails,** it goes on after the same pause. Only the first failure of a row is in the log, and a line when it works again.
- **When the server stops,** it waits for the work, and gives up after 8 seconds. `do` gets an `AbortSignal` that says so: pass it to `fetch`, or look at `stop.aborted` between two things.

For anything else that starts by itself, `app.deployment` says what runs: `isCheck`, `hasExampleSecrets`, and `deployNumber`, which is `null` when nothing deployed the app. It is there once the app has loaded, so read it in a plugin.

### At a time of day

```ts
// src/server/db/schema.ts, and then `pnpm db:generate`
export { jobs } from '@vyoh/server/database';
```

```ts
// src/server/app.ts
import { daily } from '@vyoh/server/jobs';

app.register(
  daily(db, schema.jobs, {
    name: 'remove old notes',
    at: '03:30',
    zone: 'Europe/Brussels',
    do: (stop) => removeOldNotes(db, stop),
  }),
);
```

This needs a database, which remembers the last run of each job. It starts within half a minute of the time, and `needsSecrets` and what is said above hold here too.

- **What was missed is done once,** as soon as the server is back, however many nights it were. A new job has never run, so it also runs at its first start.
- **It has to be harmless to do twice.** What a stop or a crash cut off is done again at the next start, and so is a job that ended while the server stopped. After three starts for the same day it counts as failed, because a job that takes the server down would otherwise do so for ever.
- **When the clock changes,** it still runs once that day. In spring, a time that is skipped runs when the clock jumps over it. In autumn, a time that comes twice runs the first time.
- **To say that it failed, it throws.** It then waits for the next day, so what may work a minute later has to be tried again in the job itself. The log has the error every time.
- **The table has one row per job:** `name`, `startedAt`, `endedAt`, `error` and `tries`. `error` is the text of what was thrown and of its causes, 500 characters at most, and empty when all went well. Of a query that failed, it leaves out the query and its values. With an empty `endedAt` it still runs, or it was cut off. The next run writes over all of it, so whatever tells pulse about a failure has to read it within the day.
- **A job keeps its name.** Under another one it is a new job, and the old row stays.
- **A query** still has its limit of 5 seconds (see "With a database"). Postgres keeps that limit itself, so when it hangs, the job waits until it is back or the server restarts. `/health` says 503 meanwhile.

## In the page

Vite bundles `@vyoh/server/page`, and it loads nothing of the server.

### Asking the server

```ts
import { ask } from '@vyoh/server/page';

const hello = await ask('/api/hello', helloSchema);
const made = await ask('/api/notes', noteSchema, { body: { title: 'First' } });
```

`ask` checks the answer against the schema of the contract, from any library that follows Standard Schema, and gives it back with its type. A `body` goes along as JSON, with POST unless `method` says otherwise. The other options are those of `fetch`. It throws one of three errors:

| Error              | When                                                                                                                                          | What helps               |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `Refused`          | the server said no, such as a 401, a 404 or a 409. It has the `status`, the text of the server as its `message`, and the `issues` of its list | what the visitor changes |
| `Unreachable`      | no answer, none in time, or a 500 and above                                                                                                   | asking again             |
| `UnexpectedAnswer` | an answer that does not fit the schema. The message and the console say where                                                                 | a repair                 |

A `File` or a `Blob` as the `body` goes along as it is, with its own type. When it has none, that is the `content-type` of the `headers`, or `application/octet-stream`. The route needs a parser for that type (`addContentTypeParser` of Fastify), and answers 415 without one.

An answer has to be there in full within 15 seconds. What is sent gets a second more for about every 50 kB, so a file of 5 MB has 115 seconds, because a page cannot see how far it has come. For an answer that takes longer, or one that has to be there sooner, give `ask` a `timeout` in whole milliseconds. A change that ran out of time can have happened all the same, as with any `Unreachable`.

An answer without content fits a schema that expects none, such as `z.undefined()`. What was cancelled with `signal` throws what `fetch` throws: an `AbortError`, as long as `abort()` gets no reason of its own. For a limit in time use `timeout` and not a signal: one from `AbortSignal.timeout()` throws a `TimeoutError`, and not an `Unreachable`. The texts of these errors leave out what follows the `?` in the address, because the page can report them.

### With TanStack Query

```tsx
import { ask, report } from '@vyoh/server/page';
import { createQueryClient, from, pagesOf } from '@vyoh/server/query';

const queryClient = createQueryClient({ report });

const note = useQuery(from('/api/notes/12', noteSchema));
const list = useInfiniteQuery(pagesOf('/api/notes', notesSchema, { sort: '-created' }));
const rename = useMutation({
  mutationFn: (title: string) =>
    ask('/api/notes/12', noteSchema, { method: 'PATCH', body: { title } }),
  meta: { changes: ['/api/notes'] },
});
```

The project installs `@tanstack/react-query` itself. `from` and `pagesOf` make options for its own hooks, so everything else in its documentation is as it says there.

- **An answer stays fresh for a minute.** With 0, as TanStack Query has it, a page can ask a second time for what its loader or a hover asked just before. After that minute, coming back to the tab asks again. A query that has to be fresher sets its own `staleTime`.
- **A query asks once more,** and only after `Unreachable`. So one that hangs is an error after about 31 seconds. For another limit, give the query a `queryFn` of its own: `{ ...from(address, schema), queryFn: ({ signal }) => ask(address, schema, { signal, timeout: 5_000 }) }`. A mutation does not ask again, because what it asks for could then happen twice. For a client of your own, `retry` of `@vyoh/server/page` is this rule.
- **The key is the address in parts,** so nobody writes one. For `setQueryData` it is `from(…).queryKey`. The third argument is what stands after the `?`, and what is `undefined` in it is left out.
- **`meta.changes`** names the addresses that a change makes old. `/api/notes` stands for the list, each of its pages and `/api/notes/12`, and not for `/api/notes-of-others`. What is on the screen is asked again before the mutation is done, so its button stays busy until then. The rest is asked again when a page needs it. After a 404 or a 409 it is asked again too, because the page then shows something that is gone or that changed, and nobody waits for that. After any other refusal nothing is old. After any other error it is, because the server can have done it all the same.
- **`pagesOf`** is for an answer with `items` and `next`. Its `data` is one list of all items. After a change nobody waits for it, because its pages are asked one after another.
- **`report`** hears of a change that failed, of a first answer that did not come, and of every answer that breaks its contract. It does not hear of a refusal or of a change that the page itself stopped, because somebody meant that, nor of a refresh without an answer, because the page still shows the last one.

### Who is signed in

```tsx
import { signIn, signOut, startDemo, useUser } from '@vyoh/server/sign-in/page';

function Account() {
  const user = useUser();
  if (user === undefined) return null;
  if (user === null) return <Button onClick={signIn}>Sign in</Button>;
  return <Button onClick={leave}>Sign out, {user.name}</Button>;
}

async function leave() {
  const { everywhere } = await signOut();
  queryClient.clear();
  if (!everywhere) tell('You are still signed in to the other projects.');
}
```

For a project with sign-in on its server (see "With sign-in").

- **`useUser()`** is `undefined` until the server has said who it is, and `null` for nobody. Every component shares one request. It is only for what the page shows: the server decides what someone may do.
- **It looks again** when `ask` gets a 401, and when the tab comes to the front. So a session that ended shows by itself.
- **`signIn()`** goes to `id.vyoh.gg` and comes back to the same address, at the same place on the page. For that place some component has to use `useUser`. What someone was writing is for the page to keep, in `sessionStorage` for example.
- **`signOut()`** throws `Unreachable` when the project itself does not answer. The page then asks again who is there. What the page had asked for before is still in its memory, so clear that.
- **`startDemo()`** begins an hour as the role `demo`, in a project with `demo: true`. While Keycloak is away it can throw `Refused` with a 409 for someone who was signed in before: call `signOut()` first.
- **It needs React,** also for `signIn` and `signOut`. A page without it goes to `/auth/sign-in?to=…` with a link, and sends the `POST` to `/auth/sign-out` itself.

### Errors in the page

```tsx
import { report, reportErrors } from '@vyoh/server/page';

reportErrors();
createRoot(root, {
  onCaughtError(error, { componentStack }) {
    console.error(error, componentStack);
    if (!isNotFound(error)) report('react', error); // of TanStack Router
  },
});
```

The server writes the errors of a page in its log, as `an error in the page`, with the message, the stack and the path of the page. Without this, nobody hears of a page that stays blank.

- **`reportErrors()`** takes what nothing caught. What React or a query caught never gets there, so `report(kind, error)` tells those. The template does that in `main.tsx`, where `createQueryClient` gets it too. The hook of TanStack Router, `defaultOnCatch`, is only called for a route that has an `errorComponent`, of its own or as the default of the router.
- **The first five errors of a page** are sent, each once. `Refused` and `Unreachable` are not, because the server knows those or cannot be told.
- **Anyone can post to `/api/page-errors`.** So the server refuses more than 8 kB and writes ten a minute at most. One line then says how many it left out. Who posts nonsense can use up those ten, and real errors are then only counted. The route is only there when `createServer` gets a `webRoot`, and it is not in `contract.json`.
- **What is not in that line:** who the visitor is, their browser, and what follows the path in the address. A message can hold what your own code puts in it.
- **Names in the stack are those of the built files.** Nothing groups the errors, and nobody gets a message.

### After a deploy

```ts
import { reloadAfterDeploy } from '@vyoh/server/page';

reloadAfterDeploy();
```

A tab that was already open asks for files that are gone, and the server answers 404. This reloads the page then, once a minute at most. It needs a browser that allows storage, because it could go on forever without.

### A new version while a page is open

```tsx
import { onNewVersion } from '@vyoh/server/page';
import { Messages, tell } from '@vyoh/ui/message';

onNewVersion((onGone) => {
  const onClick = () => window.location.reload();
  tell('There is a new version.', { label: 'Reload', onClick, onGone });
});

// Once, beside the router.
<Messages close="Close" />;
```

It calls the function when the server has another page than the one that is open. It never reloads by itself, because someone can be typing. Call it once, in `main.tsx`.

- **The version is a hash of the built `index.html`,** which names the scripts and styles by their hash. So a deploy that changes only the server or a file in `public/` shows nothing. The server puts it in the header `Server-Timing` of every answer but the files under `assets/`, because that is the one header that a page can read of its own address. A route that sets this header itself replaces it, and is then not counted. Do not call a value in it `page`.
- **`ask` looks at it in each answer,** without a request of its own. A page that heard nothing for five minutes asks `/health` once when its tab comes to the front. One that asks nothing and never leaves the front does not notice. An answer that the browser kept names the page of back then and can put the message off, so do not let it keep what `ask` reads.
- **It appears 75 seconds after the first sign,** once `/health` still says the same, because a deploy can go back in its first minute. Another version in that time starts the 75 seconds again, and so does a `/health` that does not answer or is not well, for as long as that lasts.
- **One message at a time.** What comes while it is open belongs to it. Once `onGone` was called, it does not come back for those versions, and it does for another one. Going back to an older version counts as another one too, unless its message was closed before. A message that is open stays when the server goes back to the page that is open, and the reload then gives the same page.
- **It does nothing** without a commit, as in `pnpm dev`, with a server that does not send the header, on a page without HTTPS that is not on this machine, or when a sign-in answers in the place of the server.
- **In a test,** the clock of Playwright replaces `performance`, and then nothing is shown. The template has a test without it.

## Dates, durations and sizes

```ts
import { dates, duration, en, size } from '@vyoh/server/dates';

const { moment, day, time, dayOf, ago } = dates('Europe/Brussels', en);

moment('2026-09-03T17:56:00Z'); // 3 Sept 2026, 19:56
time('2026-09-03T17:56:00Z'); // 19:56
day('2026-12-28', { weekday: true }); // Mon 28 Dec 2026
dayOf('2026-09-03T22:30:00Z'); // 2026-09-04, the day it was in Brussels
ago('2026-12-28T10:00:00Z', new Date()); // { text: '2 hours ago', changesIn: 3600000 }

duration(7_859_000, en); // 2 h 10 min
size(98_700, en); // 98.7 kB
```

For the server and for the page, and it loads nothing of either. The texts are the same in every browser and in Node. `Intl` does not promise that: Safari writes "3 Sep 2026 at 19:56" for the first one.

- **A moment and a day are two things.** A moment has a time and a zone: `z.iso.datetime()` in a contract, and `timestamptz` in the database, which Drizzle gives as a `Date`. The text that Postgres itself writes, with a space in it, is refused. A day has neither: `z.iso.date()` and `date`. Each function throws on the one in the place of the other, and on a moment without a zone. A day that is read as a moment is midnight in London, which is the day before in New York.
- **The zone has no default,** because a server and a browser would each fill in their own. A tool for the owner names its zone in its code. For others, the page takes the zone of the visitor: `dates(zoneOfVisitor(), en)`. That is UTC when a browser does not know its own.
- **The project chooses the words:** `en` or `nl`. Another language is an object of the type `Words`, of about twenty words.
- **`ago`** also says after how many milliseconds its text changes, a day at most. It is for what is over: a moment that is still to come is "just now".
- **A moment after the year 9999** throws, so leave out a date that stands for "never".
- **`duration`** takes milliseconds and has two units at most. **`size`** counts in thousands, as a disk and npm do. The 256 MB of memory that a container may have are 268 MB this way, because Docker counts in 1024.
- **Other numbers** are the same in every browser with `Intl.NumberFormat`, as long as it gets a language.

## For tools

`beforeRoutes(app, toJsonSchema)` in the options is called before the first route exists. A plugin or hook that is added there sees every route, also `/health`. The schemas of an answer are JSON Schema by then, and `toJsonSchema` converts those of a request.

## Working on it

```sh
pnpm verify  # builds, then checks the types and runs the tests
```

The tests need Docker, for a Postgres with the settings of the server and for the Keycloak of [`keycloak/`](../../keycloak). `verify` builds that image. For a run of `tests/sign-in/keycloak.test.ts` alone, first run `pnpm --filter keycloak run build`, and again after a commit. They use the built package, as a project does. Every run builds it once at the start, so start a watch again after a change in `src`. One of them holds `/health` to the fields that were promised: a new one is free, and none may be renamed or removed.
