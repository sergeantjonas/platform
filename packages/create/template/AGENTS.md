# project-name

What is unusual here. The README has the commands and the layout.

- **Node comes from pnpm.** `package.json` pins it and pnpm downloads it. Run
  everything through `pnpm`: a bare `node` is the machine's own, which may be
  older.
- **The server's TypeScript is not built.** Node runs `src/server` and
  `src/contract` as they are. So imports name the file with its `.ts`, type
  imports say `import type`, and enums and parameter properties do not work.
- **The server's code is `src/server` and `src/contract`.** Only these two reach
  the image. Code elsewhere works on a laptop, and a route that loads it with
  `import()` fails only when it is live.
- **The server has another port at every `pnpm dev`.** Ask the API through the
  address of the page, as in `http://localhost:5173/api/hello`. Vite prints that
  address, and takes the next port when another project runs.
- **The API lives under `/api`,** in every project. What is missing there gets a
  404 as JSON. Any other address gets the page, unless it looks like a file.
- **Every route has a schema for its answer,** in `src/contract`. A field that
  the schema does not have is left out of the answer without a word. Put routes
  in a plugin, as in `src/server/hello.ts`: the server refuses one that is added
  to the app directly.
- **`contract.json` is written by `pnpm platform contract`,** and holds only the
  routes that say who uses them. Commit it with the change. A change that breaks
  a user fails `pnpm verify`. The README of `@vyoh/platform` says how to rename
  or remove something.
- **`src/contract/others` is written by a command too,** from the contract of
  another project: `pnpm platform contract take <account>/<repo>`. Take it over
  again when `pnpm verify` says that the other project changed.
- **`src/contract` uses `zod/mini`,** because the page loads it too.
- **The page reads with `useQuery(from('/api/…', schema))`,** from `@vyoh/server/query`,
  and changes something with `ask()` from `@vyoh/server/page` in a mutation. Never use
  `fetch`, and write no key by hand. Both check the answer against the contract, and
  their errors say whether asking again can help.
- **Until an answer is there, `NoAnswer` of `@vyoh/ui/no-answer` stands in its place,** as in
  `src/web/hello.tsx`. It also says that it did not come, and asks again.
- **A mutation names what it makes old:** `meta: { changes: ['/api/books'] }`. That is the
  address and all below it. An answer is otherwise good for a minute.
- **A list answers with `items` and `next`,** also when it is short. The page reads it
  with `useInfiniteQuery(pagesOf('/api/…', schema))`.
- **`validateSearch` of a route names every field,** also one that is `undefined`. The router
  fills in what is left out with what the address says, unchecked.
- **Dates come from `@vyoh/server/dates`,** and not from `Intl`, which writes others in
  Safari. A moment has a zone (`z.iso.datetime()`), and a day has none (`z.iso.date()`).
- **A `GET` never changes anything.** The server refuses a change from a page of another
  site, and a link on any site can send a `GET`.
- **Refuse a request with `Refusal`** from `@vyoh/server`. Its text and its list are for
  the visitor. `ask()` gives both to the page, so a form can show each message beside
  its field.
- **A form is `useForm(schema, …)` from `@vyoh/ui/form`,** with the schema of the contract
  and the `mutateAsync` of a mutation. Before someone leaves with something that is not
  sent, the page asks. The README of `@vyoh/ui` has the code, under "A form".
- **Errors in the page end in the log of the server,** as `an error in the page`. An
  error that your own code catches is only there when it calls `report()`.
- **A tab that stays open hears of a new version** through `onNewVersion` in
  `src/web/main.tsx`, which shows a message with a button. The words are the project's own.
  It does nothing in `pnpm dev`. Put a `Messages` in each dialog too, as its last child.
- **The look is `src/web/look.css`, for the reasons in `docs/look.md`.** When the answers
  there are still empty, or those of the look that the project started with (its first lines
  then say so), ask the owner for them before the first screen. Colours, fonts and corners
  come from the look, with classes such as `bg-card` and `text-muted-foreground`: write none
  of your own in a component. The title of a page has
  `font-heading font-(--weight-heading)`.
- **Buttons, fields, dialogs and rows that open come from `@vyoh/ui`.** Its README has the
  list. For another look, set a token in `look.css` first, and otherwise write a rule on the
  class of the part in `styles.css`. Make a part of your own only when neither is enough. A
  component that is copied from shadcn takes on the look by itself.
- **Icons come from `@vyoh/ui/icons`,** which has all of Lucide, and `Icon` of
  `@vyoh/ui/icon` draws them. Add no other set and draw none by hand. A button with only
  an icon is an `IconButton` with a `label`, for an icon that everyone knows. For anything
  else a word comes first.
<!-- both modes -->
- **Each colour has both of its values in `light-dark()`,** one for light and one for dark.
- **The switch for light and dark is `ModeSwitch` of `@vyoh/ui/mode-switch`,** at the top of
  `src/web/hello.tsx`. Another page needs its own. The choice counts for every page and,
  online, for every site under `vyoh.gg`. The plugin in `vite.config.ts` sets it before
  anything is drawn. A look with only one mode would change until the next reload: take the
  switch and its test out there.
<!-- /both modes -->
<!-- one mode -->
- **The look has one mode,** which `--only-mode` in `look.css` names. The plugin in
  `vite.config.ts` holds every page in it, so a colour has one value and there is no switch
  for light and dark. For a second mode, take `--only-mode` and its reason out, give each
  colour both values in `light-dark()`, and add `ModeSwitch` of `@vyoh/ui/mode-switch`, with
  a test that the choice is still there after a reload.
<!-- /one mode -->
- **`checkLook` in `tests/page.spec.ts` measures whether the look can be read.**
  `pnpm verify` refuses a project whose tests do not call it.
- **Only `dependencies` reach the image.** What the server imports goes there.
  What the page imports goes in `devDependencies`, because Vite bundles it.
- **`.github/workflows/pipeline.yml` is the same in every project.** The
  Dockerfile, the checks and the shared settings come from `@vyoh/platform`. A
  change to any of these is a change for all projects, in
  `github.com/sergeantjonas/platform`.
- **After a new version of `@vyoh/platform`, run `pnpm platform update`** and
  commit what it writes. Until then `pnpm verify` can fail at its first check.
  `@vyoh/server` and `@vyoh/ui` always get the same version.
- **Install scripts of dependencies do not run,** and a version must be a day
  old before pnpm installs it. Both are settings in `pnpm-workspace.yaml`. A new
  dependency that needs its script stops the install until it is listed there.
- **A new pnpm version changes two things** in `packageManager`: the number and
  the hash behind it.
<!-- database -->
- **After a change in `src/server/db/schema.ts`, run `pnpm db:generate`** and
  commit what it writes. A migration that is on `main` is never changed or
  removed: a new one corrects it. Only the example can be replaced, until the
  project is online. "The database" in the README says how.
- **Removing or renaming a column, or making one required, takes two merges,**
  because the version from before still runs while a migration does. To remove
  one, the first merge takes it out of `schema.ts`, without `pnpm db:generate`:
  that would drop it right away. When the column is required, that merge also
  needs a migration by hand that makes it optional. Once this is live, the second
  merge runs `pnpm db:generate`. Read "Migrations" in the README of
  `@vyoh/platform` first.
- **A list that can grow comes from `pageOf()`,** as in `src/server/notes.ts`, and needs
  an index on the columns it is sorted by. The README of `@vyoh/server` says which. A
  table that someone searches gets numbered pages instead, with `numberedPageOf()`.
- **These places are fixed:** `src/server/db/schema.ts`, which exports every
  table, `src/server/db/migrations`, and `src/server/migrate.ts`, which the
  deployer starts.
- **`DATABASE_URL` is set for you,** by `pnpm dev`, in the tests and on the
  server. Every test file has an empty database of its own.
- **`drizzle-orm` and `drizzle-kit` have the exact version that `@vyoh/server`
  asks for.** `pnpm platform update` sets them. Do not change them by hand.
- **The checks `migrations` and `api` need Docker too,** for a database.
<!-- /database -->
- **Run `pnpm verify` before a commit.** Its last two checks need Docker.
