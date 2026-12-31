# @vyoh/platform

What every project on `vyoh.gg` is checked, built and deployed with. It goes in a project's `devDependencies`, so nothing of it reaches the image. The reasons are in [`docs/starter.md`](https://github.com/sergeantjonas/platform/blob/main/docs/starter.md). It is made for my own projects: there is no license to use it, and no support.

## The project file

Every project has a `platform.jsonc` in its root:

```jsonc
{
  "$schema": "./node_modules/@vyoh/platform/project.schema.json",
  "name": "notes", // folder, image and container
  "address": "notes.vyoh.gg",
  "audience": "users", // or "me", for a personal tool
  "database": "postgres-18", // left out: no database
  "databaseMemory": 512, // in MB, from 256 to 2048; left out: 256. A change restarts it at the next deploy
  "memory": 512, // in MB, at most 2048; left out: 256
  "cpus": 1.5, // at most 4; left out: 1
  "secrets": { "API_KEY": "example" } // see "Secrets"
}
```

Its rules are in [`src/lib/project-file.ts`](https://github.com/sergeantjonas/platform/blob/main/packages/platform/src/lib/project-file.ts), and only there. The build writes `project.schema.json` from them, which gives the editor the same rules. The build writes `database`, the limits and the names of the secrets into the image, as the labels that the deployer reads. They are in the [README of the deployer](https://github.com/sergeantjonas/platform/blob/main/deployer/README.md). What a project with a database has in its code is in the README of [`@vyoh/server`](https://github.com/sergeantjonas/platform/blob/main/packages/server/README.md), under "With a database".

### Several containers

A project with more than one program names each of them. `memory`, `cpus` and the secrets then belong to a container:

```jsonc
"database": "postgres-18",
"secrets": { "API_KEY": "example" },
"containers": {
  "web": { "start": "node apps/web/server.ts", "memory": 512 },
  "api": {
    "start": "node apps/api/main.js",
    "memory": 1024, // left out: 256
    "cpus": 3, // left out: 1
    "database": true, // left out: it cannot reach the database
    "secrets": ["API_KEY"] // left out: none
  }
}
```

- **One has to be called `web`,** because the address leads to it. The names `app`, `database` and `migration` are taken. They reach each other by name, as in `http://api:3000`.
- **`start`** is a program with its arguments. No shell reads it, so signs such as `&&` and `$` are refused.
- **All of them run from one image,** each on port 3000, where it answers `/health` with the commit and the deploy number.
- **Every secret is named by at least one container.** The code of every container finds `EXAMPLE_SECRETS`, also when it has no secret itself.
- **A project that is live with one container** first gets `ports` in the place of `port` in its entry on the server's list, with a port for each. `web` keeps the port that the project has now. Without them the new version waits, and `deploy` only says that it did not appear.

### A Dockerfile of its own

A `Dockerfile` in the root of a project is used in the place of the shared one, for a project that is built in another way. `verify` gives it `NODE_VERSION` and `COMMIT` as build arguments, and puts the labels on the image. It has to do the rest:

- `ENV COMMIT=$COMMIT`, which `/health` answers with, and `ENV PORT=3000`, unless the code has that port itself.
- `USER node`, or another user without root rights. `verify` refuses an image that runs as root.
- No `ENTRYPOINT` of its own: it would get `start` and the migration as its arguments.
- `src/server/migrate.ts` under the folder that the image starts in, in a project with a database.
- A `.dockerignore` that names what may go in, so that no `.env` ends up in a public image. `verify` asks for that file, and does not read it.

### Several packages

When `pnpm-workspace.yaml` has `packages`, `verify` runs the script `typecheck` and then the script `test` of every package, and of the root when it has them. So a script of that name in the root checks only the root's own files. `verify` names the packages that do not have the script, and fails when none has it. The settings of Biome and Playwright stay in the root, and so does every library that `verify` starts.

### Tests in parts

A project whose checks take long can run them side by side on GitHub. `"testParts": 3` gives it a pipeline with a job for each third of the tests, one for the image, and one for everything else. `"pageParts": 4` does that for the page tests, with a job for each quarter. A project can have one of the two or both, each from 2 to 10. Run `pnpm platform update` after a change of such a number. On a laptop `pnpm verify` stays the same.

- **`verify` is the job that the merge rule asks for,** as in the usual pipeline. It fails unless every job of a pull request passed.
- **Each share goes to Vitest** as `--shard=1/3`. In a repo with several packages every `test` script gets it at its end, so that has to be `vitest run`, or end with it. Any other command gets it too, and most do not know it. A package without tests is refused, as in one go.
- **The page tests are dealt out one by one,** in the place of Playwright's own pieces, which put all tests of the slowest browser together. Tests that a loop makes go to the shares in turn. A file or a `describe` whose tests run in order stays whole, so with one long file `fullyParallel` has to be on, as in the template. In a share the output is that of `list`, and not of the `reporter` in the settings.
- **Every share of the page tests gets the one image that was built,** as a file, and refuses it when its id differs. After a merge that is also the image that is uploaded.
- **After a merge** the image is uploaded with only the tag `unchecked`, as soon as it is built, and without `pageParts` as soon as it is tested. The next upload moves that tag. The image gets the tag of its commit once every job passed, and only then can it be deployed.
- **Two jobs can write images,** `upload` and `main`, and both run only after a merge. Only `deploy` has the deploy key.

Every job installs the project again, so this only pays for a project with slow tests or a large image. A share of the page tests starts about two minutes after the pipeline, because it waits for the image and then installs the browsers. Leave the number of workers as it is: Playwright takes 2 on GitHub's machine for a public repo, and with 3 or 4 the tests of `ui-page` ran out of their time (2026-12-30).

## The commands

```sh
pnpm platform launch                    # puts the project online, in two runs
pnpm platform launch --server <name>    # the same, on another server than vyoh
pnpm platform update                    # makes the project fit the installed version
pnpm platform contract                  # writes contract.json from the routes
pnpm platform contract take <repo>      # takes over the contract of another project
pnpm platform secret <NAME>             # asks for a secret, and seals it for the server
pnpm platform dev                       # starts the server and the page
pnpm platform database run <command>    # runs a command with the project's database
pnpm platform database reset            # starts that database over
pnpm platform verify                    # every check a change has to pass
pnpm platform verify build page         # only these checks, in their own order
pnpm platform verify --part 1/3         # what one job of a pipeline in parts checks
pnpm platform verify --part page:1/4    # the same, for a share of the page tests
pnpm platform push                      # uploads the image that verify built
pnpm platform push --unchecked          # the same, while other jobs still check the commit
pnpm platform save <file>               # writes that image to a file, for another job
pnpm platform load <file> <id>          # reads it there, and refuses another image
pnpm platform tag                       # gives that image the tag of the commit
pnpm platform deploy                    # brings the checked-out commit live
pnpm platform deploy <commit>           # goes back to a commit, and holds the next merges
pnpm platform deploy <commit> --anyway  # the same, also when its tables are gone
pnpm platform deploy --release          # ends the hold with the newest commit of main
pnpm platform backup restore <project>  # puts a dump that is on the server back
pnpm platform backup drill              # tests the copies at Backblaze
pnpm platform compress <folder>         # writes the compressed copies of a built page
```

`dev` runs the `dev:` scripts of the project side by side. They get a free port for the server in `PORT`, which the server listens on and which `vite.config.ts` passes `/api` and `/health` on to. So two projects can run at once. Vite takes the next free port for the page and prints it. To choose the port of the server: `PORT=3000 pnpm dev`. A `PORT` that your shell always sets is used as well, and then two projects get the same one again. A project from before this command changes two lines together: `"dev": "platform dev"` in `package.json`, and in `vite.config.ts` the address, which becomes `` `http://127.0.0.1:${process.env.PORT || 3000}` ``.

`verify` stops at the first check that fails:

1. `setup`: the project fits the installed version of this package, see below. When it has the file `src/web/look.css` or uses `@vyoh/ui`, a test in `tests/` also has to call `checkLook` from [`@vyoh/ui/test`](https://github.com/sergeantjonas/platform/blob/main/packages/ui/README.md#the-check-of-a-look). This only reads the text of the tests, so it does not notice one that is skipped.
2. `format`: formatting and lint, with Biome
3. `types`: the three parts of the project, each with its own `tsconfig` file. A repo with [several packages](#several-packages) checks each of them.
4. `contract`: see below. A project with neither `contract.json` nor `src/server/app.ts` has none, and passes.
5. `copies`, in a project that took over a contract: see below
6. `migrations`, in a project with a database: see below
7. `api`: the tests that Vitest finds, or those of each package
8. `build`: the image, with the [`Dockerfile`](https://github.com/sergeantjonas/platform/blob/main/packages/platform/Dockerfile) of this package, or with [its own](#a-dockerfile-of-its-own). It then removes the images of earlier commits of this project that got their tag more than 24 hours ago and that no container uses.
9. `page`: the tests that Playwright finds, against that image. It runs with the project's own limits, and otherwise with the settings the server uses, from [`src/lib/service.ts`](https://github.com/sergeantjonas/platform/blob/main/packages/platform/src/lib/service.ts). When the project has a database, it first starts an empty one as the server has it, and runs the image's own `src/server/migrate.ts` on it. With several containers all of them run, and each has to turn healthy, say in `/health` which version it is, and stop cleanly. The tests get the address of `web` in `BASE_URL`, and in `CONTAINERS` the `id` and `url` of each by its name, as JSON. With the `id` a test can run something in a container, such as a script that fills the database: `docker exec <id> node seed.js`.

The tools are the project's own, so it lists them in its `devDependencies`. The image build runs the project's `build` script, which is `vite build && platform compress dist/web`.

`deploy` writes to the `deploy` branch of the project, which the server follows, and waits until the site runs that commit.

- **The image:** `push` hands the digest of the image that it uploaded to the job that deploys, in `DEPLOY_DIGEST`. Without that, a commit that was deployed before keeps the image it had then. Only by hand, and for a commit that was never deployed, the tag decides: the first deploy by `launch`, `--release`, and `deploy <commit>`. To deploy the checked-out commit by hand for the first time, give the digest that `push` printed, from `sha256:` on: `DEPLOY_DIGEST=sha256:… pnpm platform deploy`.
- **The sign-in:** in the pipeline, `DEPLOY_KEY` holds the project's own deploy key, which `launch` made. When it is gone, the deploy stops with "DEPLOY_KEY is empty" or "Permission denied (publickey)", and `pnpm platform launch` puts a new one there. On a laptop, git signs in as it always does.
- **No libraries:** that job has only this package, from `npm pack`, and none of its libraries. So `src/deploy.ts` and what it imports load nothing of others, and [`tests/deploy-job.test.ts`](https://github.com/sergeantjonas/platform/blob/main/packages/platform/tests/deploy-job.test.ts) runs the job from the template to check that.

## A new version

A new version of this package comes together with those of `@vyoh/server` and `@vyoh/ui` that have the same number. Put it in `package.json` for each of them that the project uses, and run:

```sh
pnpm platform update
```

pnpm first installs them, and then the command writes what the new version decides in the project's own files:

- `.github/workflows/pipeline.yml`. It is the same in every project, except for those with [`testParts` or `pageParts`](#tests-in-parts), so a change of your own in it is gone.
- `drizzle-orm` and `drizzle-kit` in `package.json`, and the lockfile, in a project with a database that uses them. Both get the version that the installed `@vyoh/server` works with.
- `contract.json`, when the project has a contract, and the types of the contracts that it took over.

It leaves `schema.ts` and the migrations alone. When `schema.ts` has to change for a new Drizzle, change it in the same pull request, without a migration: `verify` refuses one there, because it cannot read the tables of the version from before.

Without the command, `verify` stops at its first check when the pipeline or Drizzle is not the one of the installed version, and names the command. So a project that forgets it cannot merge the new version. When the packages do not have the same version, `verify` and the command both stop, and leave it to you which one is right. A project that keeps its old version keeps working as it did, with the pipeline of that version.

## A database for the work

A project with a database gets one on this machine too, in Docker, with the Postgres and the settings of the server. So Docker needs at least 3 processors here, and in the pipeline too: GitHub gives a private repo only two. `pnpm create @vyoh --database` makes a project with everything in this section and the next.

```jsonc
// package.json, under "scripts"
"dev:server": "platform database run node --watch src/server/main.ts"
```

`database run` starts the project's database when it does not run, runs `src/server/migrate.ts`, and starts the command with the address in `DATABASE_URL`. The data stays, and so does the container, which takes about 15 MB when nobody uses it. Two projects can run side by side, because the database of each has a container and a free port of its own too. A copy of the project in another folder shares its database. A migration that is added while the command runs is there after the next start.

```ts
// vitest.config.ts
import { testDatabase } from '@vyoh/platform/vitest';
import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { include: ['tests/**/*.test.ts'], ...testDatabase } });
```

With this, every test file has a database of its own, with all migrations and without data. `DATABASE_URL` is set before the file imports the app. The Postgres of a run has its data in memory, and is gone when the run ends or is killed. A watch and an editor keep it, and run a new migration before the next tests. When a migration was changed after it ran, start the watch again. A project with a `globalSetup` or `setupFiles` of its own puts them in one list with these.

## Secrets

A project names its secrets in `platform.jsonc`, each with an example, and gets them as environment variables. A name has capitals, digits and underscores, and starts with a letter. Those that the platform sets itself, such as `PORT` and `DATABASE_URL`, are taken. What should not show in a public repo is a secret. Any other setting is a line in the code.

`verify` uses the examples and never a real value, and so does `dev` as long as the terminal has none. Both also set `EXAMPLE_SECRETS`, which the code finds as `app.deployment.hasExampleSecrets` (see the README of [`@vyoh/server`](https://github.com/sergeantjonas/platform/blob/main/packages/server/README.md), under "Work that starts by itself"). A migration on the server gets none, and the image test tries it that way too.

**`platform secret <NAME>`** gives the server the real value. It asks for it without showing it, and opens a pull request in the private repo `infra` with the file `secrets/<project>/<NAME>.age`. It needs `gh` with a sign-in, and [`age`](https://age-encryption.org). Merge that pull request, and the server has the value a minute later. A version that waits for it then goes live. One that runs already keeps the value that it has until the next deploy, which can be `pnpm platform deploy`, without a new commit.

- **Only the server and the owner can open the file.** It is the server that the project has on the list, or in an open pull request for it. So run `launch` first: the command refuses a project that is in neither. Seal every secret again after a move to another server. Their public keys are in `secrets/keys.json` in `infra`. The command shows both before it asks for the value. Wait for that question: a paste that comes earlier can show on the screen, and is refused.
- **A value with several lines,** such as a private key, comes from a file: `pnpm platform secret GITHUB_KEY < key.pem`. Never give a value in the command itself, because the shell remembers it.
- **To read one back,** open it on the laptop with the owner's private key: `age --decrypt --identity <private key> secrets/<project>/<NAME>.age` in `infra`. That shows the value on the screen, in JSON.
- **When a secret has leaked,** make a new one where it comes from first, give it with this command, and then deploy. In the history of `infra` the old file stays, still sealed.

With the examples:

- **To try a real value on the laptop,** set it in the terminal, where it goes before the example. `read -rs API_KEY` asks for it without showing it. Then run `export API_KEY EXAMPLE_SECRETS=false` and `pnpm dev`. With only the value, the code still hears that its secrets are examples.
- **An editor and `pnpm vitest`** know nothing of the examples until `vitest.config.ts` has them:

  ```ts
  import { exampleSecrets } from '@vyoh/platform/vitest';
  import { defineConfig } from 'vitest/config';

  export default defineConfig({ test: { env: exampleSecrets() } });
  ```

## Migrations

While a migration runs, the version from before still answers visitors, and it comes back when the new one is refused. So `verify` runs the migrations on a database of its own, and refuses a change when:

- `src/server/db/schema.ts` has a new `timestamp` without a zone, or a new `date` that comes back as a `Date`. A moment is `timestamp({ withTimezone: true })`, and a day is `date()`, which gives text such as `2026-12-28`. Drizzle takes a `timestamp` without a zone for UTC, while `now()` of Postgres and plain SQL take it for their own zone. A `Date` of a day is a midnight, which is the day before in another zone. One that is on `main` already is only named, because removing it takes two merges. It cannot tell this of a type that you write yourself with `customType` and that makes a `Date` of a `date`.
- `src/server/db/schema.ts` describes something that no migration makes. Run `pnpm db:generate`, which is `drizzle-kit generate`.
- the version from before cannot work after one of the new migrations: something it names is gone or has another type, or it can no longer add a row. A text may get more room. On GitHub that version is the commit before this one, and in a pull request also the one that is live. On a laptop it is the commit where the work left `main`.
- a migration that is on `main` was changed or removed. It may have run on the server already, so a new one has to change it.

Something new is therefore optional or has a default. Removing, renaming or requiring something takes two merges. To remove a column:

1. Take it out of `schema.ts`, and do not run `pnpm db:generate`: that would drop it now. When the column is required, `pnpm drizzle-kit generate --custom` makes an empty migration for `ALTER TABLE … ALTER COLUMN … DROP NOT NULL`.
2. Once that is live, `pnpm db:generate` writes the migration that drops it.

To make an optional column required, the first merge has only `.notNull()` in `schema.ts`, with code that always fills it in. `verify` says that the migration is still to come, and lets it pass. Once that is live, `pnpm db:generate` writes the migration.

**When a migration fails on the server's data,** it stays on `main` as it is, and none after it runs. Write one that repairs the data, in a folder with an earlier time in its name than the one that fails: they run in the order of their names. Make that folder by hand, called `<time>_<name>` like the others, with only a `migration.sql` in it. `drizzle-kit generate --custom` would add a `snapshot.json` that says it comes after the newest one, and `pnpm db:generate` then refuses from there on.

It looks at tables and columns, and not at views, indexes or rules such as `unique`. The tables are read from `src/server/db/schema.ts`, which has to export all of them, and the migrations are the folders in `src/server/db/migrations`. A project that brings another tool than Drizzle has only the image test.

`platform deploy <commit>` asks the same before it goes back: whether that commit can work with the migrations of every version that was ever deployed. This needs Docker on the laptop. `--anyway` skips the question.

## Backups

The deployer dumps a database before every deploy, and every night a second program does and sends a sealed copy to Backblaze, and from `vyoh` also to a second server. Both commands run on the owner's laptop, in any project. What the server does is in [`docs/database.md`](https://github.com/sergeantjonas/platform/blob/main/docs/database.md).

**`platform backup restore <project>`** shows the dumps on the project's server and asks which one to put back. It needs `ssh vyoh`, and `ssh vyoh-argus` for a project there. The list says where the project is, and every deployer has a copy of that. The deployer does the work, within a minute or after the deploy that is under way, and the command waits until it says how that went. The data from before stays on the server under another name, and the command ends with the line that removes it. To skip the question, give the name of the dump behind the project.

On a new server, deploy the project first, which gives it an empty database. Then download a copy from the bucket, open it, and put it where the deployer looks. After that, the same command restores it:

```sh
age --decrypt --identity <private key> --output <dump> <dump>.age
ssh vyoh 'docker exec --interactive platform_deployer-deployer-1 sh -c "umask 077; cat > /backups/<project>/<dump>"' < <dump>
```

**`platform backup drill`** gets the newest copy of every project from Backblaze, opens it with the private key, restores it in a Postgres of its own, and removes everything again. With the name of a project it takes only that one. It needs [`age`](https://age-encryption.org) and a file that only you can read:

```jsonc
// ~/.config/vyoh/backups.json, with mode 600
{
  "bucket": "<name>",
  "keyId": "…", // a key that may only list and read the files of this bucket
  "key": "…",
  "identity": "~/.config/vyoh/backups.key" // the private key; it may have a password
}
```

Without the name of a project it also tells [pulse](https://github.com/sergeantjonas/pulse) how it went, and pulse says so when there is no next one within 95 days. That needs a key in `~/.config/vyoh/pulse.json`, with mode 600 too: `{ "key": "…" }`. Without that file it says that pulse does not hear of it. A drill that could not look at every copy, for example because Backblaze does not answer, tells pulse nothing, unless another copy is of no use. A wrong password for the private key counts as a copy that cannot be opened. When pulse does not take the result after three tries, the command ends with an error, also when every copy is good.

## Going online

`launch` puts a project on GitHub and on the server. It needs `gh` with a sign-in, and `ssh vyoh`. With `--server vyoh-argus` the project goes there, which needs `ssh vyoh-argus`, and every other command then finds it by the list. A project that is on the list already stays where it is. It takes two runs, because someone has to merge the change to the server's list in between.

1. The first run makes the public repo and pushes `main`. It gives the pipeline a deploy key, in the environment `deploy` that only `main` can use. Then it sets the rulesets and the alerts: only the owner can merge, and only the owner and that key can write to the `deploy` branch. GitHub also deletes every branch after its merge from then on. At the end it opens a pull request that adds the project to the server's list. It ends with what is left to do: merge that pull request, give the server each secret that it does not have, and wait until the pipeline has uploaded the image. For `vyoh-argus`, the address also needs a DNS record and a certificate there.
2. The second run checks both, switches on the deploy after every merge, and makes the first deploy.

A run does only what is not there yet, so it can be stopped at any point and started again. What cannot work, such as a name that is in use on the server or still has a database there, is refused before anything is made. On a project that is live, a run only puts back what is missing from the first one, and names a guard that someone switched off. It also names a ruleset that has the right name and is not as it has to be, such as an older `main` that does not ask for `verify`. It changes neither. When another branch than `main` could use the environment, it also makes the key again. When its `pipeline.yml` on `main` is from before 0.3.0 and does not use the key, the rule for the `deploy` branch waits, and `launch` says so.

It cannot choose the repo for the App that opens the updates, so the second run ends with the link for that. Nothing has to be done for the status page: pulse checks every live project, and shows those for `users` there, except the few that its own list leaves out.

## The contract

`contract.json` describes the routes that other projects use, as OpenAPI 3.1. `pnpm platform contract` writes it, and it is committed with the change. It reads the app that `buildApp(options)` in `src/server/app.ts` gives. That passes its options on to `createServer` of `@vyoh/server`, and must work without a database.

A route is in the file when it says who uses it, under `config.contract`, and it then needs a schema for its answer. `/health` is always in it.

`verify` refuses a file that no longer fits the routes, and a change that breaks what a caller counts on. On GitHub it compares with the commit before this one, so the pipeline has to check out two: `fetch-depth: 2` under `actions/checkout`. On a laptop it compares with the commit where the work left `main`.

To rename or remove something, first add the new one beside it and mark the old one. Once that is merged, the old one can go:

```ts
const noteSchema = z.object({
  title: z.string(),
  name: z.string().register(z.globalRegistry, { deprecated: true }),
});
```

A route that will go gets `deprecated: true` in its `schema`.

## The contract of another project

```sh
pnpm platform contract take sergeantjonas/pulse
```

This writes `src/contract/others/pulse.json`, a copy of the `contract.json` in the newest commit of that repo, and `pulse.ts` with its types. The files are named after the project, as its contract says, and not after the repo. Commit both, and change neither by hand. Once they are there, `take pulse` is enough to bring a newer one. To stop using a contract, remove its two files.

```ts
import type { Pulse } from '../contract/others/pulse.ts';

type State = Pulse['GET /api/state'][200];
```

A route has its answers by their status, and `body`, `params`, `querystring` and `headers` when it takes them. The types only have the routes that name this project under `users`. When the owner names it nowhere, they have every route, and the command says so.

`verify` compares the copy with the newest commit of the owner, and refuses it when something that this project uses was removed or changed. Then run `take` again: the check of the types shows the code that has to change. What the owner only added passes, and so does what it marked as deprecated, which the check names. It needs GitHub: without an answer it fails in the pipeline, and on a laptop it says that nothing was compared.

The owner has to be a public repo, because the pipeline reads it without signing in.

## The shared settings

```jsonc
// tsconfig.server.json, and the same for `web` and `tools`
{
  "extends": "@vyoh/platform/tsconfig/server",
  "include": ["src/server", "src/contract", "tests/**/*.test.ts", "vitest.config.ts"]
}
```

```jsonc
// biome.json
{ "extends": ["@vyoh/platform/biome"] }
```

A project names its own files under `include`. A list of its own in `biome.json`, under `files.includes`, is added to the shared one. So it names only what else to skip, such as `"!generated"`, and does not start with `"**"`. The shared one skips `contract.json` and the folders `db/migrations` and `src/contract/others`, which commands write. This repo is checked with the same settings.

## Working on it

```sh
pnpm verify  # builds, then checks the types and runs the tests
```
