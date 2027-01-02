# project-name

One sentence about the project.

For own use, without support. It has no licence.

## Working on it

You need pnpm and Docker. pnpm fetches the right Node itself: the version is in
`package.json`, and the Node on your machine is not used or changed.

```sh
pnpm dev                # the page on http://localhost:5173, the API behind it
pnpm verify             # the checks a change has to pass
pnpm format             # fixes formatting and what the linter can fix
pnpm platform contract  # writes contract.json, after a change to a route that others use
<!-- database -->
pnpm db:generate        # writes a migration, after a change to a table
<!-- /database -->
```

`pnpm dev` gives the server a free port, so two projects can run at once. The page
of the second one is then on the next port, which Vite prints.

`pnpm verify` stops at the first check that fails. A name runs one check alone,
such as `pnpm verify api`. The checks are:

1. `setup`: the project fits the installed version of `@vyoh/platform`, and its
   tests measure its look. When it does not fit, `pnpm platform update` writes what
   is missing.
2. `format`: formatting and lint
3. `types`: types
4. `contract`: `contract.json` fits the routes and breaks nothing for its users
5. `api`: API tests
6. `build`: build of the page and the image, with the page's size
7. `page`: page tests against that image, at phone size in WebKit and at desktop
   size in Chromium

The last one fetches both browsers the first time, about 170 MB.

In a project that uses the contract of another one, `copies` comes after
`contract`: the other project still does what the copy says. The README of
`@vyoh/platform` says how to take one over.
<!-- database -->

Between `contract` and `api` comes `migrations`: the migrations make the tables
that the code names, and the version from before can work after each of them.

## The database

It is Postgres, in Docker on this machine. `pnpm dev` starts it and runs the
migrations that wait. Its data stays until `pnpm platform database reset`. The
tests have databases of their own.

To change a table, change `src/server/db/schema.ts`, run `pnpm db:generate`, and
commit the folder that this writes. `pnpm dev` runs it the next time it starts.
While a migration runs on the server, the version from before still answers. So
removing, renaming or requiring a column takes two merges. The README of
`@vyoh/platform` says how, under "Migrations".

The table `notes` and its route are an example. Replace them before the project
goes online, because removing that table takes two merges after that:

1. Put your own tables in `src/server/db/schema.ts`, and change the code and the
   tests that use `notes`.
2. Remove the folder in `src/server/db/migrations`, and run `pnpm db:generate`.
3. Run `pnpm platform database reset`, if `pnpm dev` has run.
4. Make it part of the first commit, with `git commit --amend`. Then run
   `pnpm verify`, which compares the migrations with those of that commit.
<!-- /database -->

## The pipeline

GitHub runs `pnpm verify` on every pull request. After a merge it runs it again
on `main`, uploads the tested image to `ghcr.io` under the hash of its commit,
and brings it live at `project-name.vyoh.gg`. That last job is skipped until the
repo has a variable `DEPLOYS` with the value `on`.

`pnpm platform launch` sets all of this up. It takes two runs, and says after the
first one what to do in between.

```sh
pnpm run deploy <commit>   # goes back to a commit, and holds the next merges
pnpm run deploy --release  # ends the hold with the newest commit of main
```

Going back holds the deploys, because the next merge would bring the fault back.
A merge during a hold still uploads its image, and its run then fails and says
how to release the hold.

## Where things are

| Path             | What                                                         |
| ---------------- | ------------------------------------------------------------ |
| `platform.jsonc` | name, address and audience of the project                    |
| `contract.json`  | what other projects may use, written by a command            |
| `src/contract/`  | the shape of what the API answers, shared by server and page |
| `src/server/`    | the API                                                      |
| `src/web/`       | the page, with its look in `look.css`                        |
| `public/`        | its icon, for the tab and for the home screen of a phone     |
| `docs/look.md`   | what the look is for, to settle before the first screen      |
| `tests/`         | API tests (`*.test.ts`), page and image tests (`*.spec.ts`)  |
| `.github/`       | the pipeline, the same in every project                      |

The server is `@vyoh/server`: it answers `/health` with the commit and the
deploy number, and serves the built page. The checks, the image and the deploy
are `@vyoh/platform`. The button, and what else projects share of how they look, is
`@vyoh/ui`.
