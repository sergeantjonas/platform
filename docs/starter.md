# The starter

**Status:** Done. The plan was agreed on 2026-12-24, and its eleven build steps were finished on 2026-12-25: `hello` is live at `hello.vyoh.gg`, and every merge in `github.com/sergeantjonas/hello` goes live by itself. The deployer from `deployer/` in this repo runs on the server and follows the list in the private repo `github.com/sergeantjonas/infra`. Since 2026-12-26 it can give a project a database, and `hello` has one (see [`database.md`](database.md)). How projects share contracts was decided on 2026-12-25 (see Contracts). Since 2026-12-27 it also gives a project its secrets (see [`pulse.md`](pulse.md)). The packages are in `packages/` and on npm. `hello` runs on them, except for `@vyoh/ui`, which no project uses yet. A new project is made with `pnpm create @vyoh` and goes online with `pnpm platform launch`. What comes next is under Later.

The starter turns an idea into a running project, and a merge into a live site. The first slice is done when an empty project, created and launched with the starter, is live at its own address. The throwaway project of step 10 was, on 2026-12-25. The first project, `hello.vyoh.gg`, starts by hand and becomes the template. A version that fails its check must leave the site running, and one that breaks in its first minute must be replaced by the previous version.

The first slice has no database, sign-in or second server. Three other parts of the platform are mentioned below. Pulse hears from every deploy and backup, and tells the owner when something fails or stays away. The console is a page that shows the state of every project. Both are in [`pulse.md`](pulse.md). Keycloak handles sign-in (see [`sign-in.md`](sign-in.md)).

## The project file

Every project has one `platform.jsonc` in its root:

```jsonc
{
  "$schema": "./node_modules/@vyoh/platform/project.schema.json",
  "name": "hello",              // a-z, 0-9 and dashes; folder, image and container
  "address": "hello.vyoh.gg",
  "audience": "users"           // or "me", for a personal tool
}
```

Four more fields are for a project that needs them: `database` (see [`database.md`](database.md)), `memory` and `cpus` for more than 256 MB and one core, and `secrets` with the names of its secrets (see [`pulse.md`](pulse.md), "Secrets"). The README of [`@vyoh/platform`](../packages/platform/README.md) shows them.

It is plain data, so the pipeline and later the console can read it without running project code. A project for `me` gets a password in nginx until sign-in exists. Later, `audience` also decides whether translations are expected.

Rules for growing it:

- A new field is optional, and leaving it out means the project does not need it. The four above came this way, and `signIn`, `signals`, `libraries` and `containers` will.
- An unknown field is an error in the project's own command, so a typo is caught. The console reads projects on many versions and ignores fields it does not know.
- An address is one name directly under `vyoh.gg`, because the server's certificate and its nginx entry cover no other. Only `vyoh.gg` itself can be one too, for the site that has its own of both. A project with a domain of its own needs more than another rule here.
- The installed version of `@vyoh/platform` decides what is valid. The file has no version number of its own. A renamed field is a big version of the platform, and its pull request rewrites the file.
- The port on the server is not in this file but in the server's own list (see The deploy). Every project answers `/health` on port 3000 inside its container, with its commit and its deploy number.

## What a project contains

```
platform.jsonc
contract.json                        what other projects may use, written by a command
package.json
pnpm-workspace.yaml                  pnpm's settings only
tsconfig files, biome.json           extend the platform's settings; server, page and tools apart
vite.config.ts, index.html, public/
vitest.config.ts, playwright.config.ts
README.md, AGENTS.md
.github/workflows/pipeline.yml       managed: rewritten by the starter, not edited
src/contract/hello.ts                zod schema of the API's answer
src/server/main.ts, app.ts, hello.ts the start, the list of routes, the example route
src/web/                             router, example page, what stands in for a page, styles, and the
                                     look in look.css
docs/look.md                         what the look is for: six questions
tests/api.test.ts, page.spec.ts, image.spec.ts
```

A project with a database has more files, which are in [`database.md`](database.md) under "What a project does".

Three things that the page does with the server are in `@vyoh/server/page`, so that a fix reaches every project: the reload of an old tab after a deploy, asking the server and checking its answer, and telling it about errors in the page. The client of TanStack Query is in `@vyoh/server/query`, since vyoh.gg, Engram and the template each had other rules for how long an answer is fresh and when to ask again. It has no hooks of its own.

The router asks for what a page needs once the mouse is on its link, and leaves it to that client how long the answer is good. It goes back to the same place on a page. `src/web/instead.tsx` has what it shows in the place of a page: one that breaks, one that is not there, and one that takes longer than a second.

The look file is the project's own, and starts neutral. The questions in `docs/look.md` are answered before the first screen. The button comes from `@vyoh/ui`, and so do the styles that every look builds on (see [`design-system.md`](design-system.md)).

- It is one package. Browser libraries are in `devDependencies`, because Vite bundles them and the image installs only `dependencies`.
- Fastify serves the API and the built page, so a project is one image on one address. The API lives under `/api` in every project. That is a fixed rule and not a setting, like `/health` and the port.
- Node 26 runs the Fastify code's TypeScript directly. Only the page has a build step. So server code names imported files with `.ts` and uses no enums or parameter properties.
- In the template the files are as they are in a project, and are checked by this repo's own Biome. Three have an underscore in front of their name. npm would leave a `.gitignore` out of the package, and Biome and pnpm would take `biome.json` and `pnpm-workspace.yaml` as settings of this repo. The template is a project with a database, and `create` leaves the marked parts out for one without.
- `package.json` pins the exact Node version in `devEngines.runtime`. pnpm downloads it into its own store and runs every script with it, so the Node on the machine is not used. The image takes the same version from that line.
- `GET /api/hello` returns the name, the commit and the start time. The page shows them, so a deploy is visible in the browser.
- pnpm blocks install scripts and waits a day before it installs a new version. Packages under `@vyoh` skip the wait. A fresh clone installs by itself the first time a script runs, so `pnpm verify` is the only command it needs.
- The README says the project is for own use and has no support, and `package.json` says `UNLICENSED`.

The tests it starts with:

- **API, in Vitest:** the answer matches the contract, and an unknown path under `/api` gives a JSON 404.
- **Page, in Playwright against the built image:** it shows the API's data, and an error with a retry when the API fails. The page, its error and the not-found page have no accessibility errors that axe can find, in light and in dark, and do not scroll sideways. The look keeps the floor of [`design-system.md`](design-system.md#a-look). Each test runs at phone size in WebKit, the engine of Safari, and at desktop size in Chromium.
- **Image, also in Playwright:** the built image answers `/health`, and sends its files compressed and with the right caching.

## The commands

**`pnpm create @vyoh`** asks for a name, an address (`<name>.vyoh.gg` by default), one sentence about the project, who it is for, and whether it needs a database (no by default). Each answer can also be a flag, and is then not asked. With a yes, the project also has an example table and its first migration (see [`database.md`](database.md)). A wrong name or address is refused with the message that `platform verify` gives, from the same rules. When git has no mail address for a new project, it asks for that too and keeps it in the project's own git settings. That happens on a machine that picks the address by the remote, because a new project has none. It writes the files, installs, runs the checks and makes the first commit. Nothing leaves the laptop. With `--packages` it takes the three other packages from a checkout of this repo instead of from npm, as files in the project. A project that is not launched is an experiment: it has no pipeline, so no check blocks it.

**`pnpm platform launch`** puts the project online, using the laptop's `gh` sign-in and its ssh access to the server. It is run twice, because someone has to merge the change to the server's list in between. Each run looks at what is there and does the rest, so it can be stopped at any point. With `--server vyoh-argus` the project goes to the second server.

Before it makes anything, it refuses what cannot work:

- The `gh` sign-in misses a right. It names the right, with the command that adds it. It always needs `repo`. It needs `workflow` only when git signs in to GitHub through `gh`, over https: with an ssh key GitHub does not ask for it.
- The repo is private, has other commits, belongs to someone else, or has another default branch than `main`. Or the remote called `origin` is not on GitHub.
- The name, the address or the repo is on the server's list for another project, or in an open pull request for that list.
- The name is in use by a Compose project on the server, or the deployer still has the folder of an earlier project with that name. It would refuse the first deploy numbers of the new one. Or the name still has a database there (see [`database.md`](database.md), "When a project goes away"). The list shows none of these, so `launch` asks the server over ssh, and also which ports are in use there.
- Another site answers at the address. A free one gives nginx's own 404 page.

The first run:

1. Creates a public GitHub repo and pushes `main`. The remote has to be there before the push, because the image's repo label comes from it.
2. Makes a deploy key that can write to this repo, and puts its private half in the environment `deploy`, as the secret `DEPLOY_KEY`. That environment is open to `main` only. When GitHub made it already, it is open to every branch, so `launch` closes it before the key goes in. The key is made in memory, so it is never in a file on the laptop, and nothing prints it.
3. Sets four rulesets, after the first push, which they would otherwise refuse. `main` requires a pull request with a green `verify`, and `deploy` blocks deleting that branch and forced pushes to it (see The deploy). Neither has an exception, so they hold for the owner too. `main-writers` lets only the owner change `main`, also by merging, and `deploy-writers` lets only the owner and the deploy key write to `deploy`. This step also switches on GitHub's alerts for known problems in dependencies, secret scanning with its block on pushes, and that GitHub deletes a branch after its merge.
4. Opens a pull request that adds the project to the server's list, with the lowest port that is free on the list, in the open pull requests for it, and on the server. For another server than `vyoh`, the entry says which. It copies `audience` from the project file to the entry, because nginx asks for a password when it is `me`.
5. Prints what is left to do: merging that pull request, giving the server the secrets that it does not have yet, and waiting until the pipeline has uploaded the image. It says so when the pipeline failed. When another project was merged into the list first, the pull request conflicts: `launch` then says to close it, and the next run opens a new one. The nginx entry and the certificate are shared by all projects (see The deploy), so neither is handwork. Another server than `vyoh` needs a DNS record and a certificate for each address, and `launch` says that too.

The second run checks that the project can go live: the entry is on the list and says the same as the project file, the image of the newest commit can be pulled without signing in, and `/health` at the address answers that the project is not running. That answer comes from nginx, and shows that nginx knows the project. Right after the merge it waits for that answer, for three minutes at most. Any other page of a project for `me` asks for the password first. On `vyoh` the certificate says nothing here, because it is valid for every name under `vyoh.gg`. It then switches deploys on with a variable on the GitHub repo, `DEPLOYS` with the value `on`, makes the first deploy, and prints the lines for the status page and the link that lets the updates in (see [`updates.md`](updates.md)). Until then the pipeline stops after `push`, so it does not fail on a site that cannot work yet.

Every run also looks at the key, the environment and the rulesets, and puts back what is gone, on a project that is live too. A key that `gh` added disappears when the sign-in of `gh` is withdrawn. The pipeline then stops with "Permission denied (publickey)", the site keeps running, and `launch` makes a new key. Nobody can read a secret back, so when one half is gone it makes both again. It also makes a new key when it finds the environment open to other branches, because one of those can have read the old one. A ruleset that someone switched off, and another deploy key that can write, are only named. In a project with an older `pipeline.yml`, which does not use the key, `launch` leaves out `deploy-writers` and says so, because that rule would refuse every deploy.

An image that is private has to be made public on GitHub's website, and `launch` then gives the link instead of going on. GitHub's documentation says that every new image is private, but the first one of the trial project was public by itself (2026-12-25).

When the second run is stopped while it waits for the first deploy, the next one makes another deploy of the same commit, unless the site already answers.

**`pnpm platform dev`** is what `pnpm dev` runs. It picks a free port for the server and gives it to the server and to Vite, so two projects can run at once. With a fixed port, the page of the second project showed the data of the first, without a word.

**`pnpm platform update`** makes a project fit the version of `@vyoh/platform` that is installed: its pipeline, its version of Drizzle, `contract.json`, and the types of the contracts that it took over (see [`updates.md`](updates.md)).

**`pnpm platform contract`** writes `contract.json` from the project's routes, and `pnpm platform contract take <account>/<repo>` takes over the contract of another project (see Contracts).

**`pnpm platform verify`, `push` and `deploy`** are the pipeline. They also run on a laptop. Another command, `platform compress`, is for the project's own `build` script. It writes the compressed copies of the page's files.

**`pnpm platform secret <NAME>`** asks for the value of a secret, seals it for the server and the owner, and opens a pull request with it in `infra` (see [`pulse.md`](pulse.md), "Secrets").

**`pnpm platform database` and `platform backup`** are for a project with a database. The first gives a command on the laptop the project's own database, and the second restores a dump on the server or tests a copy at Backblaze (see [`database.md`](database.md)).

## The packages

| Package | Holds | In a project |
|---|---|---|
| `@vyoh/create` | the template and its questions | run once |
| `@vyoh/platform` | the `platform` command, project file schema, shared settings, Dockerfile | `devDependencies` |
| `@vyoh/server` | the Fastify server, described below | `dependencies` |
| `@vyoh/ui` | the parts and looks that projects share (see [`design-system.md`](design-system.md)) | `devDependencies`, because Vite bundles what comes from it |

- They live in this repo, are public on npm, and always carry the same version number. The repo is one pnpm workspace, so they can use each other before a version is on npm. The deployer is in it too, because it uses the same tools.
- They are published as JavaScript with type files, because Node refuses TypeScript inside `node_modules`.
- The version is raised by hand in a pull request, without a changelog tool. After the merge, the pipeline uploads it to npm through trusted publishing, so no npm key is stored. The pipeline may only offer a version. The owner approves it with a second factor, with `pnpm stage approve` or on npm's website. In the terminal that is once per package when the second factor is a passkey, because pnpm wants a typed code after the first one (11.29.1). npm's website can approve several at once, but its documentation says that not every account has that yet (read on 2026-12-25). npm looks at the repo and the workflow file, not at the branch. So the job runs in an environment that GitHub opens to `main` only, and npm asks for that too. The pipeline offers a version only after a merge that raised it, because it may not see which ones wait already. The README of this repo has the steps and the settings.
- The scope belongs to the npm account `vyoh`. An organisation is not needed.
- Vite, Vitest, Playwright, Biome and TypeScript are listed in the project itself, because the editor and the tests look for them there. `@vyoh/platform` names the versions it works with as peer dependencies.
- The project lists Fastify itself too, as a peer dependency of `@vyoh/server`. The package adds to Fastify's types, and with a second copy of Fastify the type check of a project fails (tested with 5.12.9 beside 5.12.10). A project with a database lists `pg` and `drizzle-orm` too. For the others these peer dependencies are optional, and pnpm does not install them.

`@vyoh/server` handles the health check, logs and a clean shutdown, checks requests and shapes answers by their contract (see Contracts), and serves the page:

- The build writes a Brotli and a gzip copy beside each text file, because nginx on the server does not compress them. The server sends the copy the browser accepts.
- Files under `assets/`, which all carry a hash in their name, are cached for a year. Everything else is checked again on every visit. The libraries are in a file of their own, so a change of the page leaves them in the browser's cache: a first visit to `hello` is 98.7 kB compressed, and a change of the page costs a returning visitor 2 kB.
- An address whose last part has no extension gets the page, and the router in the browser decides what it shows. Anything else that is not a file gets a 404, so a missing file never gets the page. An open tab that asks for a file from before a deploy then reloads itself, with `reloadAfterDeploy` from `@vyoh/server/page`. A page address can therefore not end in a part with a dot.
- Each file is its own route, listed when the server starts. With one catch-all route, `/` and every folder answered 403 to a browser that accepts no compression (@fastify/static 11.0.0).
- A `DEPLOY_NUMBER` that is set but is not a whole number above zero stops the start.
- `app.deployment` tells the code what runs: the name, the commit, the deploy number, and in `isCheck` whether this is the check container of a new version. Work that starts by itself waits for the live one. In `hasExampleSecrets` it says whether the secrets are only the examples of the project file.
- `@vyoh/server/database` opens the project's database, runs its migrations, and makes the next page of a list. In a project with a database, `/health` answers 503 when that does not answer (see [`database.md`](database.md), "In the server's code").
- `@vyoh/server/query` is the page's half of that: an answer is fresh for a minute, a change names the addresses that it makes old, and the key of a query comes from its address. TanStack Query is an optional peer dependency of it. With this client and the settings of the router, the first visit to the template's page went from 99.7 to 100.1 kB, compressed.
- `@vyoh/server/dates` writes dates, durations and sizes, for the server and the page. The words are ours, because `Intl` has others in Safari than in Node and Chrome, and a page that a server draws is then drawn twice, as in vyoh.gg. It made the first visit to the template's page 0.9 kB larger, compressed. A moment (`2026-12-28T17:05:00Z`) and a day (`2026-12-28`) are two things, and it refuses the one in the place of the other.
- An error that nobody catches is answered without its own text, unless the error itself has a status below 500. Fastify sends that text by default, and it can hold anything, such as the address of a database. The log has it in full.
- `request.ip` is the address of the visitor, which nginx puts at the end of `X-Forwarded-For`. The server trusts only that last one, because the visitor can have typed the others. That is safe because only nginx and what else runs on that machine can reach the port of a project. It ignores `X-Forwarded-Host`, which nginx passes on as it came. The address of the visitor stays out of the log.
- It writes errors of the page in its log, which the page sends to `/api/page-errors`. Ten a minute at most, because anyone can post there. Otherwise nobody hears of a page that stays blank, because pulse only sees that the site answers. A full error tracker waits.
- Once it is asked to stop, every answer closes its connection. A request in flight on a connection that stays open otherwise held the stop until the timeout of 8 seconds, with exit code 1. A live stream has no end of its own and held it too, so the server ends that one.

## Contracts

A contract says what others can count on when they use a project's data. It has four parts: the shape of the data, who uses it, how often to expect it, and what a caller does when it is down. It lives in the project that owns the data, first in the code and then in one OpenAPI 3.1 file that is written from it. OpenAPI was chosen because it is the established standard and is not tied to a library: Fastify and NestJS both have an official module that writes it. An npm package per contract would add a release and an approval to every change. A copied TypeScript file would tie every caller to zod.

The numbers and tests in this section are from 2026-12-25, on the laptop, in a copy of `hello`. Those about a caller are from 2026-12-28, except where it says otherwise.

**In the code,** a route names the schema of its answer, and of its request when it takes input. The schemas are in `src/contract`. A route that others use also says the other three parts. A sketch, from the trial:

```ts
app.get('/hello', {
  config: { contract: { users: ['console'], expect: 'asked when its page opens', whenDown: 'shows the project as unknown' } },
  schema: { response: { 200: helloSchema } },
}, handler);
```

- Schemas are written in `zod/mini`, because the page checks answers against them too. Checking with it makes the first visit 4.0 kB larger after compression, against 18.9 kB for the full zod and 1.1 kB for valibot, the lightest. zod was chosen over valibot because it is far more widely used and writes JSON Schema itself. Tools and scripts use the full zod.
- A list answers with `items` and `next`, also when it is short. `next` is what the next page starts after, and `null` at the end. An answer that is a bare list can never get a second field.
- A request that does not fit gets a 400 that names the field, in a line of text and in a list that a form in the page can use. A project refuses in the same form with `Refusal` from `@vyoh/server`. Its schema may not check asynchronously: Fastify would then let every request through, so the server answers with a 500 instead. `zod/mini` on its own only says "Invalid input", so a server that takes input loads zod's English texts.
- An answer goes through Fastify's own serializer, with the JSON Schema of its contract. That leaves out every field the contract does not have, which the type check does not notice, and gives a 500 when a required one is missing. It does not check the rest: a number where text belongs is sent as text, and a wrong date passes. An answer of 200 rows takes 44 µs this way, 25 without a schema, and 95 when zod checks every value.
- `@vyoh/server`, whose `createServer` makes the Fastify server, does not know zod. It accepts any schema that follows Standard Schema, an agreement between validation libraries on how to check a value and pass on its type. A project can then change library without a new version of the package. Standard Schema does not cover JSON Schema, so the project gives `createServer` the converter of its library, in one line. For zod that line has to ask for the input form (`io: 'input'`). The default form forbids unknown fields, and every new field in an answer would then count as breaking.
- A project's server now loads zod when it starts, where `hello` only used the type. In its image it starts in 168 ms instead of 147 (median of 15 starts), and uses 45 MB instead of 41 before the first request. After 2,000 requests both use about 64 MB, of the 256 MB they may have.

**`contract.json`** holds only the routes that say who uses them. The type check fails when a route names its users and leaves out one of the other parts. A route that only the project's own page uses stays out, and can change freely. `/health` is in it in every project, because `platform deploy`, the deployer and the status page ask for it while projects run different versions of `@vyoh/server`. When a new version adds a field there, its update has to write the file again. The command leaves out what a library adds by itself, such as a pattern beside a date format, and writes a rule that has several forms in one of them. Without that, a change of library looked like three breaking changes, and an innocent limit on a text that can be null looked like one too. One difference stays: for a number in an address, zod writes a number and valibot a text. So a change from zod to valibot passes there, and one from valibot to zod is refused. The order of the routes in the code does not matter either. A schema that has a name or repeats itself goes under `components`, because OpenAPI cannot follow it in its own place. The shared Biome settings skip the file, because a command writes it.

The command finds the routes in one fixed place: `src/server/app.ts` exports `buildApp(options)`, which passes the options on to `createServer`. It starts that app without listening, so building the app must not need a database. `createServer` lets the command in before the first route exists, because Fastify's official module `@fastify/swagger` only sees routes that come after it. It also refuses a route that is added to the app directly and not in a plugin. Fastify adds such a route before it loads any plugin, so it would be missing from the file without a word. The module comes with `@vyoh/platform`, so it does not reach the image. It describes the routes and never sees their schemas, because it drops the content of a schema that has a name. The command puts those in itself. A route that names its users and has no schema for its answer is refused, because the check would then guard nothing.

**A breaking change fails `verify` in the project that owns the contract, before the merge.** `verify` compares the file with the one from before the change, using oasdiff, which takes 0.2 seconds. It also fails when the committed file no longer fits the routes. A new field in an answer is free, and so is a new optional field or a higher limit in a request. It refuses:

- a field of an answer that is removed, renamed, made optional, or given another type or a new possible value;
- a field of a request that becomes required, gets a lower limit, or is removed;
- a route that is removed.

It has one gap: in an address or a header, oasdiff does not see a lower limit on the items of a list, or on a value that can also be something else. In a body it sees both.

oasdiff only warns when a request loses a field that nobody has to send, and in 23 other cases, such as a changed pattern. A warning fails too, because a caller that still sends the field would lose its value without a word.

Adding `deployNumber` to `/api/hello` passed. Renaming `startedAt` to `started` failed with "removed the required property `startedAt` from the response with the `200` status".

Renaming or removing therefore takes two merges. The first adds the new field beside the old one and marks the old one `deprecated`. The second removes it, which the check only allows because it was marked. A whole route is marked in the same way. With an end date (`x-sunset`) it also refuses to remove it earlier. The check does not see a change of meaning with the same shape, such as minutes that become seconds. It also cannot see whether a caller still uses the old field, so look at the users in the contract before the second merge.

"Before the change" is the first parent of the commit on GitHub, for a pull request and for a run on `main`, so the pipeline checks out two commits. On a laptop it is the last commit shared with `origin/main`, so commits that are not pushed yet are compared too. An experiment has no `origin/main` and compares with its own `main`. The newest `main` would be wrong: when a second merge has already added a field, the run of the first one would fail on it and leave no image. The check asks GitHub nothing. When there is no earlier commit, or that commit has no contract, only the fit with the routes is checked. When the earlier commit cannot be found at all, the check fails, so it cannot switch itself off. In the pipeline that is a checkout of only one commit, and on a laptop a clone without any `main`.

**A caller takes the contract over** with `pnpm platform contract take <account>/<repo>`. That writes two files in `src/contract/others`, from where the server and the page can both import. For pulse they are:

- `pulse.json`, the file of pulse itself, with the repo and the commit that it came from in front.
- `pulse.ts`, its types, in one interface with a field for each route: `Pulse['GET /api/state'][200]` is what pulse answers there. They check nothing while the project runs.

Only the routes that name the caller as a user count, so a change for someone else does not stop it. Once one route names it, a route that does not gets no types and is not checked. When no route names it, all of them count, and the command says that the owner has to add the caller.

**A field that the owner removed fails `verify` in the caller,** in a check of its own, `copies`. It compares the copy with the newest commit of the owner, using oasdiff, and took 0.3 seconds with the contract of `hello`. What the owner added passes, and the check says that there is something new. After a failure, taking the contract over again brings the new types, and the type check then names the code that still uses the field. A merge at the owner can therefore make the next run of a caller red, also when that run is for something else.

- **When the owner marks a field as deprecated,** the check stays green and says which one it is. Once the field is gone, the check is red. oasdiff would allow that for a copy that was taken over after the mark, because that copy has the mark too. So the check takes the marks out of the copy before it compares. It takes them out of the owner's file too, because oasdiff refuses a new mark with an end date that has passed.
- **A copy or types that someone changed** fail. The check fetches the file of the commit that the copy names, and makes the types again.
- **When GitHub does not answer** three times in a row, the check fails in the pipeline. On a laptop it passes, and says that nothing was compared: only the types are checked then. Of 800 questions from 20 of GitHub's machines at once, one failed.
- **The owner has to be a public repo,** because the pipeline of the caller has no key for another one. The command refuses a private one, as `launch` does. The other options were a check on the laptop only, which stops no merge, and a key in the pipeline of every caller.
- **The types come from `json-schema-to-typescript`,** which also works with TypeScript 7. The two best-known generators for OpenAPI, `openapi-typescript` 7.13.0 and `@hey-api/openapi-ts` 0.99.0, crash on TypeScript 7 (tested on 2026-12-25). `@vyoh/platform` names one exact version, because another one can write the same types differently. It adds 23 MB to the tools of every project, and less than a second to an install without a cache.

The facts that a project announces, such as "episode ready", fit in the same file, under `webhooks`. There the project sends the request, and oasdiff takes that into account: a new field is free, and a removed one is refused. They wait for the first project that needs them (see Later).

vyoh.gg can join without a rewrite. NestJS writes the same kind of file, tested with version 11 and one of its request classes. An answer that is typed with only an interface came out empty, so each route in the file needs a schema. NestJS 12 accepts Standard Schema.

## The pipeline

`verify` stops at the first failure:

1. The setup: `@vyoh/server` and `@vyoh/ui` have the same version as `@vyoh/platform`, the pipeline is the one of that version, so is Drizzle in a project with a database, and a project with a look file or `@vyoh/ui` has a test that measures its look
2. Formatting and lint
3. Types
4. The contract: `contract.json` fits the routes, and breaks nothing that was in it before the change
5. In a project that took over a contract, the copy: the owner still does what it says (see Contracts)
6. In a project with a database, the migrations: they make the tables that the code names, and the version from before can work after each of them (see [`database.md`](database.md))
7. API tests
8. Build of the page and the image, printing the page's compressed size as measured on the files inside the image. The image build takes the Node version from `package.json` and installs pnpm from npm, in the version `package.json` names. The page is built inside the image build, so nothing from the machine's own folders ends up in it. The Dockerfile and the list of files that Docker may read stay in `@vyoh/platform`, so a project has neither.
9. Page tests against that image, installing the browsers first where they are missing. On GitHub they also need some 220 MB of system libraries. Those come from the mirror of GitHub's machines, and what is not there after a minute from Ubuntu's own: on 2026-12-27 the first gave a machine 100 kB per second, and GitHub stopped the job after 15 minutes. The image runs with the same limits and health check as on the server, from one definition in this repo. The check also fails when the container does not turn healthy in 30 seconds or does not stop cleanly, and it prints the memory in use.

A pull request runs `verify` and never uploads an image. It does check whether its image could be uploaded, so a fault there shows before the merge. A failure blocks the merge. After a merge, `main` runs `verify`, `push` and `deploy`, one merge at a time. Every merge waits its turn (`queue: max`): by default GitHub keeps one waiting run and drops it when the next arrives, which would leave a commit without an image to go back to. The image that goes live is the one that was just tested.

`verify` and `push` run in one job after a merge, because the image that is uploaded has to be the tested one. `deploy` has a job of its own after it, which gets the digest of that image from the first one. A deploy that failed can be repeated alone. Repeating a deploy job of an older commit is refused.

The deploy job has a key that can write to the `deploy` branch, in an environment that GitHub opens to `main` only. That key stays valid until someone removes it, and every step of a job can get at its secrets. So the job runs nothing of others besides GitHub's own checkout. It uses the Node and npm of GitHub's machine, not pnpm, and downloads only `@vyoh/platform` from npm, in the version that `main` names. The package comes without its libraries, so a deploy that needs one stops with an error (see [`updates.md`](updates.md), "Who may do what").

GitHub's file checks out the code, sets up pnpm, and calls these commands. pnpm fetches Node itself, as on a laptop, so there is no Node step. The deploy job is the exception, as described above. Only the job that uploads the image logs in to GitHub's image registry (`ghcr.io`). The actions it uses are pinned by commit. Each project has its own copy, which `pnpm platform update` writes and `verify` compares, so the npm package is the only platform version to follow. The file gives GitHub's own token read rights only, except that the job that uploads the image can write packages. Anyone who can push to a project's repo can change that file on a branch and upload an image with it, but cannot bring it live: `launch` makes the rules for that (see [`updates.md`](updates.md), "Who may do what").

The image gets one tag, the full commit hash. There is no `latest`. On a laptop the tag ends in `-dirty` when files differ from that commit, and `push` refuses such an image. The deploy uses the digest that `push` got for the image, because a tag can be overwritten. The commit is also inside the image, for the health check, the example page and a label. A second label names the repo, which links the image to it at the first upload. Without that link GitHub can refuse the pipeline's uploads. The label comes from the clone's GitHub remote and is empty without one, and `push` refuses that too.

The server is x86. On a Mac with an Apple chip, `verify` runs the same checks on an image for that chip, and `push` refuses to upload it. While GitHub's pipeline is down, nothing goes live unless another x86 machine runs the same commands, and passes the digest that `push` prints, from `sha256:` on, to `deploy` in `DEPLOY_DIGEST`.

`verify` and `push` together take about two minutes, measured on 2026-12-24 with GitHub's standard x86 machine: 1 min 42 s without caches, and 1 min 52 s and 1 min 59 s with them. `verify` itself takes 73 to 84 seconds, against 14 on the laptop. About 40 seconds go to the system libraries of the browsers, which are installed on every run, 16 to 20 to the image build, which starts without a cache, and 18 to the page tests. Caches for pnpm's store and for the browsers won nothing: restoring each took as long as the download it saved, so the pipeline has none. There is no build cache either. With the deploy, the run of a merge takes about five minutes. The first one was live 3 min 18 s after the merge and ended after 4 min 53 s, because the command watches the site for 90 more seconds (see The deploy). The deploy job needed 16 seconds before its script started, when it still installed every library.

A known security problem in a dependency is reported and does not block a merge.

This repo has the same merge rule, for the deployer's image and with `release` in the place of `deploy`. That job offers the packages to npm. The job `offer` takes the same steps on every pull request and uploads nothing, because 0.7.0 failed only after its merge. The job `verify` needs it, so after a merge the images wait for it too. The repo also has the ruleset `main-writers`, which was set with `gh`, because `launch` does not run here. Each part of `pnpm verify` has a job of its own here, which starts from a fresh clone, and all of them run at the same time. A pull request then takes five to six minutes, and took ten to twelve with one part after the other (2026-12-27). `verify` then says whether every one succeeded. It always runs, because GitHub skips a job when one that it needs has failed, and counts a skipped job as a good one.

The deployer's tests take the longest, because they watch good versions for the full minute and one waits out the three minutes of a migration, so they are in two jobs. Those that use its image run in the job that builds it. After a merge that job hands the image to `upload`, the only job that can write packages, which uploads it when it has the id of the one that was tested. With an even split both would have to wait for the image to be built and handed over. Making a project of each kind from the packages and checking both takes under three minutes.

## The deploy

GitHub has no access to the server. The deployer, a program on the server, looks for changes every minute with `git fetch`, because GitHub's API allows only 60 requests an hour without a login.

1. `platform deploy`, in the pipeline, writes `deploy.json` to a `deploy` branch in the project's own repo. It signs in with a deploy key that can write to that repo only.
2. The deployer sees the change and pulls the image by its digest, unless it is already there. A failed pull means "not yet" and is tried again every minute. When the project has a database, it then dumps that and runs the migrations (see Database changes below).
3. It starts the new version in a separate container, without visitors and with the same settings. If that container is not healthy within 30 seconds or carries another commit, the old version keeps running and nothing is replaced. On the server no visit noticed such a version (680 visits, 2026-12-24).
4. Compose replaces the old version. The site is down for about a second: 0.7 and 0.8 seconds on the server, and 0.3 seconds on the laptop.
5. For the next 60 seconds the deployer watches the new version. If it gives no good answer for 5 seconds, turns unhealthy, stops, restarts or could not start, the previous one comes back. After that the version no longer changes, and Docker restarts a container that crashes.
6. `platform deploy` waits until the public address reports the new deploy number and its commit, and keeps asking until 90 seconds later. The run fails when the number has not appeared within 10 minutes, when the old one comes back, or when the site gives no good answer between 90 and 120 seconds after the number appeared. It also fails when a newer deploy takes over within a minute, because it then cannot tell whether this one was good. The message says what happened and gives the two commands that show the reason on the server. It is also on the page of the run, and GitHub can send an email. While it waits, the command says about every 15 seconds what the site runs, so it does not look like a command that hangs.

The deployer reads the restarts, the result of the health check and two labels of the image through Docker: the commit, and the database that the project asks for. In the watch it also asks `/health` itself, every second, on the port nginx uses. Docker's own check needs 10 to 24 seconds to call a version unhealthy, and checking more often would cost every project processor time all day. A new version that is still starting gets 30 seconds for its first good answer, as in its check. Once Docker calls it healthy it gets the same 5 seconds, so one that nobody outside can reach does not keep the site down. A version that passed its check and then does not come up at all is the one fault that takes 30 seconds.

The deployer passes the deploy number to the container as `DEPLOY_NUMBER`, which `/health` reports. The check container also gets `DEPLOY_CHECK`, so that work that starts by itself can wait until the version is live. A previous version that comes back starts with its own old number. A restart counts as broken in step 5, because Docker resets the health result each time. A test version that crashed every four seconds never showed as unhealthy (Docker 29.8.2, 2026-12-24).

**`deploy.json`** holds a format number, the commit, the digest, the deploy number and a hold, as shown in `deployer/README.md`. Besides the image it is all the deployer reads from a project, so the project file can change without the server following. It names no image: the deployer makes that name from the list, as `ghcr.io/<owner of the repo>/<name>`, so a project cannot bring another one's image live. The hold is for `platform deploy` only, and the deployer brings the version in the file live either way. Every write raises the deploy number by one, also for a commit that was live before. A failed deploy number is not tried again, and a number lower than one that already had a result is refused.

**`platform deploy`** has three forms, which do the same on a laptop and in the pipeline:

| Command | What it does |
|---|---|
| `platform deploy` | Deploys the commit that is checked out, which must be on `main`. While the hold is set it fails, and says since when and how to release it. The pipeline uses this form. On a laptop, a commit that was never deployed needs its digest in `DEPLOY_DIGEST`. |
| `platform deploy <commit>` | Deploys that commit and sets the hold, because the next merge would bring the fault back. This is how to go back. In a project with a database it refuses a commit whose tables are gone, unless `--anyway` comes behind it. |
| `platform deploy --release` | Removes the hold and deploys the newest commit of `main`. It refuses while that commit has no image yet, so it cannot fall back to the faulty one. |

Only a commit of `main` that has an image can be deployed. In the pipeline the digest comes from the job that uploaded the image, and the command refuses anything that is not a digest. When none is given, a commit that was deployed before keeps the digest it had then, which is in the history of the `deploy` branch. The tag decides only in three deploys by hand, where nothing else knows the image: the first one of `launch`, `--release`, and going back to a commit that was never deployed. The command then asks the registry without signing in, because the server pulls without signing in too. The first form refuses a commit older than that of the deploy that counts, so repeating an old run cannot put an old version back. The deploy that counts is the one with the highest number in the whole history of the `deploy` branch. What someone commits there by hand and the server would refuse is passed over. Going back a second time during a hold keeps the time of the first. When two writes to the `deploy` branch collide, the second reads the file again, including the hold, before it retries. It never forces a push. GitHub refuses forced pushes to that branch, and refuses deleting it, because either one starts the deploy numbers again too low and the server then refuses new deploys. In the pipeline it signs in with the project's deploy key, over ssh, and accepts only GitHub's own host key. On a laptop it uses the git sign-in that is there.

A version that fails its check never shows its number. The deployer knows it after 30 seconds and pulse hears it within a minute after that, but the command asks neither, so the run waits its full 10 minutes and the next merge waits with it. That is accepted for now: `verify` has tested the same image with the same limits, so it should be rare, and visitors keep the old version. Later the command can ask pulse and stop sooner.

**The server's list** has one entry per project with its name, address, repo and port, and with who it is for (`audience`). It is one list for both servers: an entry can name its `server`, and is on `vyoh` without that (see [`pulse.md`](pulse.md)). A project with several containers has `ports` in the place of `port`. The deployer takes them only from there, so a project cannot take the place of another. Whether a project asks for a password also depends on the list, and not on the project file, so a merge in the project cannot remove it. Ports 2100 to 2199 are reserved for these projects. One mistake in it, such as a port that is used twice, refuses the whole list. A list that cannot be read changes nothing on the server. When an entry disappears, its address gives the 404 page about a minute later. Its containers keep running without new versions, and are then removed by hand, with the project's folder in the deployer (see `deployer/README.md`). A database stays until it is removed by hand too. A name must also not be in use by a Compose project that runs on the server without the platform, such as `vyoh-prod`, because Compose could then replace a container of that project. The deployer does not check that, so `launch` does, and whoever adds an entry by hand has to. The list is in the private repo `infra`, which the server reads with a read-only key. That key is added on GitHub's website, because one that `gh` added disappears when its sign-in is withdrawn.

**The Compose file** is written by the deployer and is the same for every project, except for what its image asks for: a database with its address and its network, more memory or cores, and secrets. It sets a loopback port, 256 MB of memory and one CPU without such a wish, and a cap on processes and logs. The container runs without root rights or extra Linux privileges, and starts again after a crash or a reboot. The deployer also sets the health check and its timing. The image has none, so an older image is checked the same way. The check is a small Node command, because the image has no curl: it asks `/health` through `node:http`, which took half the memory and less time than `fetch` (8 against 17 MB at the peak, 57 against 71 ms). The check container is started through Compose too, as the project `<name>_check`, from the same definition without the port and the restart rule, and with `DEPLOY_CHECK`. `platform verify` starts the image that it tests the same way. The settings are in one file for both, `packages/platform/src/lib/service.ts`. The deployer's image gets a copy of it, because it installs no packages. `hello` itself uses 48 MB of the 256 MB after its page tests (2026-12-25). Before it loaded zod that was 41 MB, and 61 MB while answering 11,000 requests a second (2026-12-24).

**The deployer** lives in this repo under `deployer/` and runs as a container, because the server has no Node. It starts from its own Compose file in `infra`, pinned by digest, and is updated by hand. On the server it is in `/srv/platform`. Both servers have the same file, and a second one with what differs (see [`pulse.md`](pulse.md)). It has the same restart rule as the projects, because only the deployer can finish a swap that a reboot interrupted. After a reboot of the server, `hello` answered again after 28 seconds and the deployer ran again too (2026-12-24). It controls Docker, which equals root on the server. It runs on the server's own network, because it asks projects for their health on the loopback address. Its image has a second program, for the nightly backups, which runs in a container of its own from the same Compose file (see [`database.md`](database.md)).

- It keeps two facts per project: the last version that passed its watch, and the deploy numbers that failed. For a project with a database it also keeps the password and, while a deploy has no result yet, whether it made the dump, how often a table was in use, and whether the database went away. It also notes when a restore began, and that it stopped the project for that. For a project with secrets it keeps their values, as the version that runs was started with them. Every project has its own files, written under a temporary name and then renamed, so loops cannot overwrite each other. Each container carries its deploy number as a label. Everything else it reads from Docker, every round again.
- A restart therefore needs no special recovery. The next round removes leftover containers of a check or a migration. When a Compose container already carries the wanted number, its check has passed. The round then runs Compose again with that version, in case the swap was interrupted, and watches it for a full 60 seconds. Compose from 5.7.0 to at least 5.8.1 does not start the new container then, and says that all went well (tested on 2026-12-27). So the deployer looks, and runs it once more. A failed one makes place for the last good one.
- That needs no network. The deployer keeps a copy of the last list it could read, and every round finishes what was cut off before it asks GitHub anything. After a reboot a project that was cut off in its swap does not stay down until GitHub answers.
- A watch that was cut off is finished first, also when a newer version is waiting by then. Otherwise a version that was never fully watched could stay, or be skipped without a word.
- It records a failure before it goes back, so after a reboot in between the broken version is replaced at once, and not watched again.
- When the last good version cannot start, the deployer removes its container, and the next round makes a new one. Docker forgets the networks that a failed start did not get to, and would start the same container without its database (seen with Docker 29.8.2 on 2026-12-26).
- When Docker cannot even make a container, because there is no room or no free network, that is not the version's fault. Nothing is recorded, the old version keeps running, and the next round tries again. A port that something else holds does count against the version, because Docker reports it as a failed start.
- With no watch left to finish, a round first makes sure that the last good version runs, because going back can be cut off as well. It leaves one that someone stopped by hand alone. When that version is lost, for example because its image is gone, a newer one can still go live.
- After that a round looks whether someone asked to restore a dump (see [`database.md`](database.md)), and only then for a new version.
- Each project has its own loop, so projects do not wait for each other. Within one project, a change that arrives during a watch waits until the watch ends.
- Before it removes a failed container, it saves the last log lines, the exit code and the health output under the deploy number. The site is down at that moment, so each part gets 2 seconds and can be missing.
- It writes in a history file what became of each deploy, with the project, the number, the commit, the time, the result, and the reason when it is not good. Pulse gets every line of it, and the console shows these later (see [`pulse.md`](pulse.md)). A deploy that a newer one overtook before it had a result has no line.
- When a deploy failed, waits for a secret, or the last good version cannot be brought back, pulse tells the owner. Until pulse checks the sites itself, the status page also watches `/health`. It asks every 15 minutes and sends an alert after two failures in a row, so 15 to 30 minutes after a site goes down. `hello` is on it, and a new project is added there by hand.
- It finds containers by their Compose label and the deploy number, because an interrupted swap leaves the new one under another name.
- Before all that, a round finishes work on a database that was cut off (see [`database.md`](database.md)).
- It pulls the previous image again when a cleanup has removed it.
- When a first version breaks there is nothing to go back to. The deployer stops it and the run fails. The restart rule is `unless-stopped`, so it also stays down after a reboot.
- Every project has its own network, and a second one when it has a database. Docker's default settings have room for about 30, and a check uses one for a moment. On the server, a network of its own also keeps projects apart. `hello` could not reach any container or database of the three other projects there, and the ports they publish on the server's loopback address refused it (Docker 29.10.0, 2026-12-24). It does reach what the server offers to everyone, which is nginx and ssh. On the laptop a container did answer one in another network, so this can only be tested on the server.
- After a good deploy it removes that project's images except the current one and the one that was last good before it, which is the way back. It never cleans up images of others. Docker has an older and a newer way to store images, and they list them differently. GitHub's machines use the older one and the laptop the newer, so the tests cover both.
- Its image holds Node, git, ssh for the private list, `age` for the nightly backups, and the `docker` command with Compose from Docker's own image. Its first process is `tini`, because Node ignores a stop there: it then took 10 seconds and a kill (tested).

**Database changes** run between the pull and the check, after a dump. A change has to work with the previous version too, so going back never touches the database. Removing or renaming a column therefore takes two deploys, and `platform verify` blocks a merge that does it in one. A failed dump stops the deploy and is tried again, and a failed migration counts against the version. The dumps are on the server in `/backups/<name>`. How this works is in [`database.md`](database.md), under "The deploy".

The check in step 3 runs before the project's own Compose file is used. Inside that file, as a `depends_on` step, it takes the site down. Compose stops the old container even when the check fails (tested with Compose 5.5.0 on 2026-12-24). In the same test, coming back from an unhealthy version took 14 seconds, almost all of it waiting for the health check to give up. With the deployer's own questions, the previous version is back after 5 seconds when the new one answers with errors or not at all, after 7 when nobody can reach it, and within 1 when it crashes. That is measured on the laptop, from the first visit without an answer to the first good one (2026-12-24). On the server, visited over the internet, it took 5.2 seconds with a version that answered with errors from 15 seconds after its start.

**Nginx** has one entry for all projects, and one certificate for `*.vyoh.gg`. Both are in place since 2026-12-25, and `*.vyoh.gg` points to the server. So a new project on `vyoh` needs no DNS record, no nginx entry and no certificate (one on `vyoh-argus` needs the first and the last, see [`pulse.md`](pulse.md)): about a minute after its entry on the list is merged, its address says that it is not running, and from the first deploy on it shows the project. The files are in `infra`, and its README says how to change them.

- The address and the port come from the list. systemd watches the deployer's copy of it, which has only the projects of that server, and a script then writes the file for nginx. Nginx tests that file before it gets in place, so a refused one never takes the other sites down, also not after a reboot. The deployer does not do this itself, because its container has no nginx to test the file with.
- An address has to be one name directly under `vyoh.gg`, because the certificate covers no other. Only `vyoh.gg` itself is allowed too, for the site that has an entry and a certificate of its own. The rules of the project file say so. The deployer does not check it. A site with an nginx entry of its own keeps its address and its certificate, also when a project on the list asks for the same address.
- A name without a project gets a 404 page. A project on the list that does not answer, because it was never deployed or is being replaced, gives a page that says it is not running, with a 503. For a project for `me` that page comes after the password, or on `/health`.
- A project for `me` asks for a password, the same one for all of them, except on `/health`. The deployer refuses a list with an entry that does not say who it is for, and the script opens only what says `users`. Nginx checks the password on every request, so it is stored in a form that is fast to check: 0.14 ms, where bcrypt took 40 (on the laptop). Such a form is also fast to guess, so the password is long and random. The project does not get to see it.
- The entry has HTTP/2, compresses API answers, and keeps its connections to a project open. On the laptop it was as fast as the entry `hello` had for itself, side by side. On the server, nginx adds about 0.1 ms to a request.
- The certificate fits every other site under `vyoh.gg` too, so a browser may ask for those over the connection it has with a project. Without HTTP/2 on such a site, nginx answers 421, and Safari's engine shows that. So HTTP/2 is on for the whole server.
- Let's Encrypt gives such a certificate only after a check through DNS. One record passes the name of that check, `_acme-challenge.vyoh.gg`, on to the server, where certbot answers it on port 53, only during a renewal. So the server has no access to the DNS settings. The status page warns when the certificate is not renewed in time.

## Build steps

Each step fits one session and is merged on its own. The deploy comes first, because it holds most of the risk. `hello` is live after step 5, and publishing comes last. The `platform` repo starts with this document.

1. **`hello` on the laptop.** Done on 2026-12-24. Its own repo, written the way the template will look: the page, the API route, `/health`, the rules for serving files, a clean shutdown, the Dockerfile with its labels, and all tests. The checks and the upload are scripts, which later move into the packages. Done when one command runs all five checks that `verify` had then.
2. **`hello` on GitHub.** Done on 2026-12-24. The public repo, the merge rule, and a workflow that only calls those scripts. Done when a red check blocks a merge, and a merge uploads an x86 image tagged with its commit.
3. **The deployer: one deploy.** Done on 2026-12-24. Pull, check, swap, watch and go back, for one digest. Done when it handles five versions on a laptop: a good one, one that fails its check, one that turns unhealthy after the swap, one that keeps crashing, and a first version that breaks. The previous version is back within 10 seconds of the fault.
4. **The deployer: running by itself.** Done on 2026-12-24. Looking for changes, the list, a loop per project, cleaning up images, the history, and its own image. Done when it can be stopped at any point, and the next round leaves the right version running. `/health` shows the new number after a deploy and the old one after going back. The `platform` repo's pipeline uploads the deployer's x86 image.
5. **The server.** Done on 2026-12-24. The private repo `infra` with the list, the deployer's Compose file and the nginx files, and the deployer on the server. By hand: the nginx entry and the certificate for `hello`. Both images are public. Done when `hello.vyoh.gg` is live from a `deploy.json` written by hand, and two broken x86 images, built and uploaded by hand, leave it running. After a planned reboot of the server, `hello` and the deployer are both back. It is also known whether one project's container can reach another's there.
6. **`platform deploy`.** Done on 2026-12-25. Its three forms, first as a script in `hello`. Done when a merge in `hello` goes live without handwork, and going back by hand holds the next merge.

   **Between steps 6 and 7: contracts.** Decided on 2026-12-25, in a design session. The outcome is under Contracts. `hello` does not have to change before step 7.

7. **`@vyoh/server`.** Done on 2026-12-25. Taken from `hello`, with the schemas on routes added as described under Contracts. Its tests run against the built package. They cover `/health` with its commit and deploy number, compressed files, caching headers, the 404 for a missing file, the JSON 404 and a clean shutdown. They also cover a request that is refused with the name of the field, and an answer that loses a field its contract does not have. The same routes pass with schemas from zod and from valibot. One more test compares `/health` with the fields that were promised: a new field passes, and one that is renamed or removed fails. `createServer` also offers what `platform contract` needs in step 8: a moment before the first route, and the project's converter. A copy of `hello` that installed the packed file passed its own `verify`. The reload after a deploy followed with step 8, as `@vyoh/server/page`.
8. **`@vyoh/platform`.** Done on 2026-12-25. The project file, the shared settings, the Dockerfile, and `verify`, `push` and `deploy`, taken from `hello`. New are `platform contract` and its check in `verify`. The Dockerfile and its list of files also let in a package that is installed from a file, which the copy option of step 9 needs. The rules of the project file are written once, in the full zod: the messages and the `project.schema.json` for the editor both come from them. This repo is checked with the shared settings itself. The tests cover a wrong project file, a renamed and a new field in a contract, a checkout that lacks the earlier commit, and a first commit. A copy of `hello` that installed both packages from files passed its own `verify`.
9. **Template and create command.** Done on 2026-12-25. The template is `hello` without what moved into the packages, with a schema on its example route. That route names no users, so `/health` is the only one in the template's `contract.json`. The create command writes that file, and `hello` got its own in step 11. An option of the create command copies the packages from this repo into the project, for use before a version is on npm. The template's pipeline checks out two commits for `verify`, which the contract needs, and gets the switch that keeps deploys off until `launch` turns them on. `hello` had no such switch, so it was turned on there by hand in step 11. The rules for the name and the address are built into the create command from the source of `@vyoh/platform`. Depending on that package would install Vite, Playwright and the other tools with every `pnpm create @vyoh`. This repo's pipeline creates a project with that option for every pull request, which runs the project's own `verify`. A Dockerfile that no longer let the packed files in made that check fail, and no other test here noticed it.

   **Between steps 9 and 10: one nginx entry for all projects.** Done on 2026-12-25. What came out of it is under The deploy. `hello` moved to it without one missed visit in 109. Certbot's own service renewed the certificate once. A project for `me` without a version was on the list for a few minutes: its address worked without a change to nginx, asked for the password, and left `/health` open. All of it was tried first in a copy of the server on the laptop. That found a way around the password through `/x/../health`, which is closed, and that large uploads to a site of another kind, `files.vyoh.gg`, become ten times slower over HTTP/2, which a larger buffer there solves. That Safari's engine shows the 421 was only seen on the real server.

10. **`launch`.** Done on 2026-12-25. A throwaway project for `me`, created with that option, went live through both runs, and was then taken off the list and the server. Its repo got the same merge rules as `hello`, and GitHub refused a merge before `verify` was green. The address was known 32 seconds after the merge in `infra`. A merge in the project then went live by itself, which was the first time the switch in the template's pipeline was used. The first run was stopped after the repo, after the first ruleset and before the pull request, and the second one after the switch and during the wait. Each time the next run did only the rest. The trial also showed that the image was public without anyone's help, where the plan said that it starts private. The two runs stay, because of the merge in between.
11. **Publishing.** Done on 2026-12-25. The first version of each package, 0.1.0, was uploaded by hand, because npm sets up trusted publishing only for a package that exists. The second one, 0.1.1, went through the pipeline, waited on npm, and was approved. Its files are the same as those packed from `main` on the laptop. A new package took npm a few minutes to show, and its files a little longer. `pnpm create @vyoh` outside this repo, with an empty store, made a project that passed its checks. On the laptop, git had no mail address for a new project, so the command now asks for one. The laptop's own pnpm settings let `@vyoh` skip the one-day wait. pnpm went from 11.1.0 to 11.29.1, because it can offer and approve versions itself since 11.3. The packages stay `UNLICENSED`: they are for the owner's own projects, and a license can still be given to a later version, but not taken back from one that is out. `hello` took over the template's files, became about 1,700 lines shorter, and was live as deploy 11, 3 min 9 s after its merge. The first visit stayed at 98.7 kB, eight kinds of address answered with the same headers as before, and of 250 visits, one a second, one failed during the swap.

## Later

| What | When |
|---|---|
| Claude plugin, and the check that asks a reason for a library outside the default stack | any time, now that the packages are out |
| Updates that arrive as pull requests (see [`updates.md`](updates.md)) | before the second project |
| Announced facts in the contract | the first project that listens to another one |
| The console keeps the record of what should be live, and replaces the `deploy` branches | once the console has a database and sign-in |
| Texts in message files, ready for translation | before the first real project for users; `hello` is exempt |
| A second server, and a warning when something expected does not happen (see [`pulse.md`](pulse.md)) | being built |
| Sign-in (see [`sign-in.md`](sign-in.md)) | after pulse |
| Limit on page size | once a few projects show what is normal |
| Private repos. The server then needs read access per project and a registry sign-in, and GitHub's free plan cannot block a merge on failed checks there | the first project that has to be private |
| Old and new version side by side for zero downtime | a project that cannot miss a second |
| Moving the packages to a self-hosted git server, or not | to be decided after the first slice |
