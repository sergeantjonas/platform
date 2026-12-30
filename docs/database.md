# Databases

**Status:** Done. The plan was agreed on 2026-12-26, and its eight build steps were finished on 2026-12-27. A project gets its own Postgres with one line in its project file, and `hello` has had one since 2026-12-26. The deployer makes the database, dumps it before every deploy, runs the migrations, and restores a dump when it is asked to. A second program makes the nightly backups, and sends them to our own second server and to Backblaze. The packages have their part of this from version 0.2.0 on, and `platform backup drill` without the name of a project from 0.2.1 on. What the proof on the server showed is at step 8 of the build steps, at the end.

A project that has to remember something gets its own Postgres with one line in its project file. The server makes the database at the first deploy, changes it safely at later ones, and backs it up every night. A project without that line notices nothing of all this.

How a project is made, checked and deployed is in [`starter.md`](starter.md). This document says only what a database adds to it. The times and sizes below were measured on 2026-12-25 and 26 with Postgres 18.6 in containers on the laptop, unless it says otherwise.

## What a project does

```jsonc
{
  "name": "notes",
  "address": "notes.vyoh.gg",
  "audience": "me",
  "database": "postgres-18"     // left out: no database
}
```

The major version is part of the value, because a newer Postgres refuses the data of an older one (tried with 19 on data of 18). So the laptop, the pipeline and the server always run the same version, and moving to another one is a job of its own.

`pnpm create @vyoh` asks "Does it need a database?", with no as the default, and takes `--database` as a flag. With a yes, these files are added:

```
drizzle.config.ts
src/server/db/schema.ts        the tables, with one as an example
src/server/db/migrations/      written by `pnpm db:generate`, and committed
src/server/migrate.ts          runs the migrations; the deployer starts this file
src/server/notes.ts            an example route that reads the table, page by page
src/contract/notes.ts          the schema of its answer
tests/notes.test.ts, notes.spec.ts
```

The example route only reads. A project can go online as it was made, and a route that writes would then be open to anyone. The example can go without a trace until the project is launched, as its README says. After that, removing its table takes two merges, like that of any other.

The template has no relations between tables, and `openDatabase` takes none: a join works without them. A project that wants them needs a change in `@vyoh/server` first.

Everything the server needs is under `src/server`, so it reaches the image without a change to the Dockerfile. `src/server/migrate.ts` has a fixed place, like `/health` and the port. A project that uses another tool than Drizzle puts its own code in that file. It ends with 0 when all is done, with 75 only when a table was in use and nothing has changed, and with anything else when it failed.

## One Postgres per project

Every project with a database has a Postgres container of its own. Keycloak, which handles sign-in (see [`sign-in.md`](sign-in.md)), gets one too, from the private repo `infra` and not from the deployer. The other option was one shared instance, with a database and a role for each project.

- **Memory is no reason to share.** Five small instances with five connections each used 125 MB together. One shared instance with the same 25 connections used 125 MB too. A small one uses 45 to 58 MB under load. The two were not compared under load.
- **One project cannot take the others down.** A query that used too much memory made Postgres drop every connection in the instance, in all nine runs. In seven it answered again within 0.2 seconds. In two the whole container stopped.
- **Each project moves to a new major version alone,** with a dump and a restore. `pg_upgrade` moves a whole instance at once.

Sharing would win with dozens of small projects, because there is then one container to look after. A project can still move to a shared instance with one dump and one restore.

Each instance gets a limit of 256 MB, with 32 MB for `shared_buffers` and at most 20 connections. A project that needs more says so with `databaseMemory` in its project file, up to 2048 MB, and `shared_buffers` stays an eighth of it. With a limit of 128 MB, and the other settings as they come, filling a database with 566 MB and making its index ran out of memory. The container runs without root rights or extra Linux privileges, its own file system is read-only, and it starts again after a crash or a reboot. The exact image, these settings and the way the data is made are in one file, `packages/platform/src/lib/database.ts`, for the deployer and for `platform verify`, like those of the project's own container.

It can use 3 processors, the same for every project. Both servers have four. The figures are of Engram's `/next-up`, on four cores of the laptop, with one processor for the app and three runs each (2026-12-30):

| Processors | 10 at once: answers a second, 95% within | 100 at once: answers a second, middle answer |
|---|---|---|
| 1 | 267 to 462, 80 to 88 ms | 254 to 490, 200 to 393 ms |
| 1.5 | 969 to 1001, 57 to 58 ms | 965 to 993, 99 to 101 ms |
| 2 | 1324 to 1330, 37 to 46 ms | 1341 to 1369, 80 to 81 ms |
| 3 | 1957 to 2054, 7 to 8 ms | 2021 to 2051, 48 ms |
| 4 | 1985 to 2085, 7 to 8 ms | 2054 to 2108, 46 to 48 ms |

- **Why so much more than the processors:** Docker counts the limit per 100 ms. The connections use it up together, and then all wait for the next 100.
- **What it does not change:** one request at a time took 1.4 to 1.5 ms with each limit, and ten at once with a rest after them 18 to 20 ms. The limit only counts when the work goes on.
- **What the others notice:** with a heavy query on all five connections of one project, a single request to another project took 4 ms, and 1.5 to 1.7 with a limit of 1 or 2. Beside two busy projects it took 3 to 7 ms with 2, 3 and 4 alike, and 1.5 to 1.8 with 1. With ten at once the others win too: 95% of the answers came within 11 to 19 ms, and within 57 to 73 when every database had 1 processor.
- **Why not 4:** it was hardly faster for the project itself: 2 to 4% with a hundred at once, and nothing with ten. The others noticed the same with 3 and 4, so the one that is left is room for the rest of the server, and not a measured gain. A lower weight (`cpu_shares`) for the databases changed nothing for the quiet project in an earlier run, because its own database has the same weight.
- **It also counts for the container that makes the data and for the nightly test of a backup.** What that test takes from the projects with 3 was not measured.
- **A machine needs at least 3 processors,** because Docker refuses a container with a limit above what is there. GitHub's machines have four for a public repo, and two for a private one.

Text is sorted by Postgres' own `C.UTF-8`, and not by the locale of the image. Otherwise a new base image could sort differently and break indexes. It puts capitals before small letters and accents last. A query that sorts for people asks for `collate "und-x-icu"`.

## How the server makes one

The build writes the value of `database` into the image as the label `gg.vyoh.database`, beside the commit. Without a database the label is empty or not there. The deployer reads the label, so it always belongs to the version that runs, and going back to an older one needs nothing else. A field on the server's list was the other option. It would take a second pull request to add a database, and the list and the project could disagree.

- **A Compose project of its own,** called `<name>_database`. So nothing that is done to the app's containers can remove the database, also not `down --volumes`. Its volume is made apart from Compose, and carries a label with the project's name. A small file beside the data says which repo it belongs to. It is written before the database is complete, so a complete one always has it. A version from another repo is refused, so a name that is used again does not get the old data. When a repo is renamed, that file is changed by hand, with a command in the deployer's README.
- **A network of its own,** without a way out to the internet. The app, the check container and the migration join it, and find the database under the name `database`. The app and the check keep their normal network too, and the migration has only this one. A project with a database therefore uses two of the roughly 30 networks that Docker has room for by default.
- **Made in a way that can be cut off.** The deployer lets `initdb` fill a folder with another name, and renames that when it is complete. After that it makes the role and the database with statements that can be repeated. With the first start of the Postgres image itself, 6 of 8 interrupted starts came back wrong, and 5 of those said that they were ready. With the rename, six other starts were killed at different moments, and all of them were right the second time.
- **The password** is made on the server and stays in the project's folder of the deployer. When it is lost, the deployer sets a new one from inside the container, without the old one, and makes the running container again with it.
- **Every round looks at it.** When a deploy was cut off while it replaced the database's container, the next round finishes that, also when no new version waits. Like the app, a database that someone stopped by hand is left alone until the next deploy.
- **Never empty by surprise.** The deployer makes new data only for a project that it keeps no password for. When data is gone, the log says so, and nothing goes on with an empty database without a word. On a new server it does make one.
- **Never two at once.** Postgres in one container does not see one in another container on the same data, and both would write. So the deployer removes what a replacement that was cut off left behind before it starts anything.
- **The administrator** can only sign in from inside the database's container, without a password. Over the network Postgres accepts only `app`.
- **The app signs in as `app`,** which owns the database `app` and is no administrator. The names are the same in every project, so a dump of one can be restored anywhere.
- **The address** reaches the containers as `DATABASE_URL`.

The deployer checks the commit and the label of an image before it does anything with the database. It refuses a version whose label names another major version than the data that is there, or one that it does not know. A refused version counts as failed, the reason is in the log, and the version that runs goes on.

## In the server's code

`@vyoh/server/database` has three functions and a table, so a fix reaches every project. It uses the driver `pg` and Drizzle, as optional peer dependencies: a project with a database lists both itself, and one without installs neither. Its README says how a project uses it.

**`openDatabase(app, schema)`** returns a typed Drizzle `db`.

- It opens at most 5 connections, and one more for `/health`, so a busy project does not look like one without a database.
- **Why 5.** Of the 20 places, Postgres keeps 3 for its administrator, and every administrator who is signed in takes one of the other 17 as well. During a deploy the old version and the check of the new one can both have all of theirs, beside the nightly dump and a person who looks. That leaves room for 6 each and not for 7. The migration runs before the check, so it does not count. And 6 is not faster: with a hundred requests at once, Engram's `/next-up` answered 2003 to 2064 a second with 5 and 2017 to 2049 with 6. With ten at once that was 2030 to 2057 and 1994 to 2063 (2026-12-30, on four cores of the laptop, four runs each). One request at a time took 1.5 to 1.6 ms with both.
- A query gets 5 seconds, after at most 2 of waiting for a connection. So a request with one query ends within the 8 seconds that a server takes to stop. A transaction can ask for more time for itself. One that waits for something else is ended after 5 seconds too, because it keeps its locks and a migration would wait for them.
- Postgres itself keeps these limits, and nobody hears of that when the network is gone or Postgres hangs. A query then waited for 16 minutes. So after 4 seconds without an answer the server asks Postgres, over the connection of `/health`, whether it still works on that query, and again every second. When it does not, or says nothing, the connection ends and the query fails. In a container that lost its network, a transaction ended after 4.4 seconds, and a server that was stopped then ended cleanly after 4.8.
- Two simpler ways fell short in the same trial. `keepAlive` ended only a query that was under way when the network went, and not one that was sent after that, or one to a Postgres that hangs. `query_timeout` took 11 seconds in a transaction, because the `rollback` waits as well, and it ends a query that its transaction gave more time. Asking costs less than 1 µs for a query.
- It closes the connections when the server stops. A server that is killed, or gives up on a query, cannot do that. Postgres therefore looks every second whether whoever asked is still there. Otherwise it goes on with the query, and a restore cannot rename the database meanwhile.
- Without a `DATABASE_URL` the app can still be made, because `platform contract` starts it to read its routes. In an image it then refuses to start.
- It has to be called right after `createServer`. Later, `/health` would not know about the database, so it refuses.
- It keeps the server running when the database restarts. Without a handler for that, `pg` ended the whole server. With one, the server answered 503 and was right again 0.1 seconds after the database was back.

**`migrate(folder)`** runs the migrations that have not run yet, all in one transaction, so after a failure nothing has changed. Only Drizzle's own list of what has run can be there then, still empty, because Drizzle makes it before that transaction. A folder without migrations is a failure, because the version would otherwise go live without its tables. So a project has its first migration before its first deploy. `migrate` adds what Drizzle does not have:

- A lock, so two runs wait for each other. Without it, one of two failed.
- A limit of 2 seconds on waiting for a table that is in use, because every visitor waits behind it. It then tries again after 5 seconds, five times in all. When the table is still in use, for example by the nightly dump, it ends with exit code 75. The deployer then tries again a minute later, mostly with a new dump (see The deploy). After the fifth round the version counts as failed. A migration and a visitor who wait for each other count as a table in use as well: Postgres ends one of the two after a second, and that can be the migration.
- An end to a statement whose client is gone, within a second. Postgres otherwise went on for 7 seconds in a trial.

A table that a migration changes stays locked until the last migration is done. A change that rewrites a large table therefore makes visitors wait, and the limit of the deploy is the only end to that.

**`pageOf(order, limit, after)`** makes the next page of a list. It starts where the last one ended, and skips no number of rows. So a row that is added meanwhile makes none come twice, and a page far down is as fast as the first: after 150,000 of 200,000 rows it took 0.2 ms, against 3.6 ms with an `offset` (2026-12-28, on the laptop). It cannot jump to page 7, or say how many there are. Postgres writes where a page ended, because it keeps microseconds and a `Date` of JavaScript only milliseconds. With a `Date`, a list with several rows in one millisecond lost some of them.

**`jobs`** is the table for `daily` of `@vyoh/server/jobs`, with the last run of each job: when it began and ended, and why it failed. A project that has such a job exports the table from its own `schema.ts`, so its migration is one like any other, and `verify` compares it with the database as it does the rest. A later version of the package can give it another column. That one may then be empty, and `verify` asks for `pnpm db:generate` in the project that takes the new version.

**`/health`** answers 503 when the database does not answer, still with the commit and the deploy number. A version that cannot reach its database then never goes live, and pulse warns when it happens later. Docker does not restart a container for it. The answer comes within 1.5 seconds, because the deployer counts 2 seconds without one as no answer. In a container without its database network it took 7 ms, and 0.8 seconds with a DNS server that never answered (measured on 2026-12-26). In a project with a database, `contract.json` has the 503 too. Adding or dropping it does not count as breaking.

Projects start on Drizzle 1.0, which is a release candidate now (rc.6), pinned to an exact version. The stable 0.45 skips a migration that is older than the newest one that ran, needs install scripts that the template blocks, and has another folder layout that would have to be converted.

## On the laptop and in the pipeline

Docker is needed for `verify` already, so every place uses the same Postgres.

- **`pnpm dev`** starts the server through `platform database run node --watch src/server/main.ts`. This command starts the project's own database when it is not there, runs the waiting migrations, and passes `DATABASE_URL` on to the server. The database has a free port, and so has the server, so two projects can run side by side. The data stays between runs, and `platform database reset` starts over. When the database already runs, the server answers 1.4 seconds after `pnpm dev`, and 3.7 seconds the first time (the median of four starts of a new project). The command that picks the port adds 0.03 seconds to a start.
- **The API tests** run against a throwaway Postgres with its data in memory, which is ready in 0.9 seconds. Every test file gets its own copy of the migrated database, in 0.05 seconds. It is started by the settings of Vitest, so it also works from the editor. It ends when the program that started it does, also when that is killed, so no container stays behind. PGlite, which is Postgres inside Node, needs no Docker. But it is version 19 now, and the test process used 928 MB.
- **The image test** starts an empty database as on the server, in a network without a way out, and runs `migrate.ts` from the image on it. The page tests follow only when that succeeds, within the 3 minutes that the deployer gives a migration.

On GitHub's machine `verify` took 59 seconds for a new project with a database, and 53 for one without (the middle of three runs each on 2026-12-26, every run on a new machine). The migrations take 7 seconds of that, and 3 to 5 of those are the download of the Postgres image, which is 123 MB. The API tests take 1 to 2.5 seconds more. From one machine to another, the same project differed more than that: 53 to 66 seconds with a database, and 51 to 57 without.

### Every migration has to fit the previous version

The old version keeps running while the migration runs, and comes back when the new one is refused. So `verify` gets a check of its own, which blocks the merge. It runs all migrations on the test database, and then asks two questions:

1. **Can the previous version live with it?** It takes `src` as it was before the change: on GitHub in the first parent of the commit, and on a laptop where the work left `main`, like the contract check. Every table and column in that `schema.ts` must still be there with the same type, or as a text with more room, and its inserts must still be possible. This is asked after every new migration and not only after the last, so a column that is dropped and made again is seen as well. It starts from exactly the migrations that the previous version has, because a pull request that is run again can lack one that is live by now.
2. **Is every change in a migration?** The same test with the new `schema.ts` fails when somebody forgot `pnpm db:generate`. Only a column that `schema.ts` requires and the database does not is no failure: it is the first half of the change below.

**A moment and a day are two things,** so the check also reads the columns for them. It refuses a new `timestamp` without a zone, because Drizzle takes it for UTC and `now()` of Postgres for its own zone. And it refuses a new `date` that comes back as a `Date`, because midnight in one zone is the day before in another. One that is on `main` already is only named: another type takes two merges, and other changes have to get through meanwhile. Right are `timestamp({ withTimezone: true })` and `date()`. `@vyoh/server/dates` takes these two as they are.

It also refuses a change to a migration that is on `main`, and removing one, because it may have run already. A revert therefore takes back the code and keeps the folder of the migration. `pnpm db:generate` then writes a new migration that undoes it, which follows the two merges below.

A migration can pass here and still fail on the server's data, for example a column that becomes required and is empty in some row. It is on `main` then, and every later one waits for it. The way out is a migration that repairs the data, in a folder with an earlier time in its name: they run in the order of their names. That works on a database where the first one failed, and on one where it already ran (tried with rc.6). That folder is made by hand, called `<time>_<name>` like the others, with only a `migration.sql`. The one that `drizzle-kit generate --custom` makes has a `snapshot.json` too, which names the newest migration as the one before it, and then `pnpm db:generate` refuses every time after.

**The live version can be older than the previous commit,** when the deploy in between was refused. So in the pipeline a pull request is also compared with the version that is live. `verify` asks `/health` for its commit, and fetches that commit from GitHub. When the site does not say which commit it runs, the check says so and compares with the previous commit only: a fix for a site that is down has to get through. After the merge the live version is not asked again. The migration is on `main` by then, and a red check would leave no way out. For the same reason only the migrations count that are not on `main` yet: a site that went back to a version that is too old for `main` would otherwise block every change, also the one that repairs it.

The answer is as old as the last run of the pull request. The second merge of a removal is red until the first one is live, and then needs a new run. When someone goes back by hand between that run and the merge, nothing notices.

**`platform deploy <commit>`** asks the same question before it goes back to an older commit, on the laptop: does that commit's `schema.ts` fit the migrations of the newest commit that was ever deployed? This takes about a second. If not, it names what is missing and refuses. A version that failed on the server counts as deployed, because its migration may have run. With `--anyway` it goes back without this, for when Docker does not run on the laptop, or a site with one broken page is better than none.

The whole check takes 1.4 seconds with one new migration (measured on the laptop). Postgres itself writes the types of both sides, because Drizzle writes some in its own way and leaves out that a column is a list. The check also sees a default that is gone, a value that a type of the project loses, and a column that Postgres now fills in. The first prototype missed those.

The tables are read with the packages that are installed now, because installing those of an older commit takes long. When a new version of Drizzle cannot read the old `schema.ts`, that version has to be merged first, without a migration.

Removing a column takes two merges:

1. Take it out of `schema.ts`, because Drizzle asks for every column in there, also for one that the code does not use. `pnpm db:generate` waits, because it would drop the column now (tried with rc.6). When the column is required, a migration by hand makes it optional: `pnpm drizzle-kit generate --custom` makes an empty one.
2. Once that version is live, `pnpm db:generate` writes the migration that drops the column.

Making an optional column required takes two merges as well. The first has only `.notNull()` in `schema.ts`, with code that always fills the column in. The check names it and lets it pass. Once that is live, `pnpm db:generate` writes the migration.

The check does not see a view, a change of meaning, a new rule such as `unique`, or a migration that fills the right columns with the wrong values. Against wrong values there is only the dump from before the deploy, and restoring it loses what was written since.

## The deploy

Three steps come between the pull and the check. The old version keeps running all that time. The Postgres image is pulled together with the project's own, before these steps.

| Step | At most | Takes | When it fails |
|---|---|---|---|
| Make sure that the database runs, or make it | 30 s | 0.6 s, or 2 s the first time | Not the version's fault: tried again a minute later |
| Dump it, and let `pg_restore` read the whole dump, to see that it is complete | 2 min | 0.3 s for a small one and 15 s for 200 MB, on the server | The same, so nothing is ever migrated without a dump |
| Run `migrate.ts` from the new image, in a container of its own | 3 min | 0.5 s and the migration itself | The version has failed, and is not tried again. A table that is in use is tried for five rounds first |

With the round of a minute and the check of 30 seconds, a deploy that needs all of this still fits in the 10 minutes that `platform deploy` waits, with 3 minutes left for the pull. A slower pull goes on, and then the run fails while the deploy still goes live. At the speed of the server, the 2 minutes for a dump are enough for about 1.5 GB. That was text that hardly compresses; on the laptop, 566 MB took 8 seconds.

- **The dump is made before every deploy,** also when no migration waits, because new code can damage data too. The last 5 stay, as `/backups/<name>/before-<deploy number>.dump`.
- **A dump that keeps failing stops every deploy of that project,** also going back by hand. The run of the pipeline then fails after its 10 minutes, and the deployer's log says why. A full disk is the likely reason, and the nightly backup warns of that long before. A database that has become too large for the 2 minutes is another.
- **The deployer can be stopped anywhere.** The next round does the three steps again. A migration that was cut off has changed nothing, and one that was finished has nothing left to do. Only the dump of a deploy number that is complete is not made again: a second one could already hold the migration. After exit code 75 it is, because nothing has changed then, but not when an earlier round was cut off in the migration. The deployer notes that it made the dump, and does not go by the file: a project that was removed and made again starts at deploy 1, and could find an old one.
- **The migration has a Compose project of its own,** `<name>_migrate`, so it cannot be mistaken for a new version that was cut off in its swap. A round removes one that was left behind, and stops one that reaches its limit.
- **When the database itself goes away in the minute after the swap,** that is not the version's fault. Before the deployer refuses a version, it asks the database itself. Of a version with several containers, that is only so when one that uses the database broke or does not answer. If the database does not answer within 5 seconds, the deployer makes it run, starts the version again, and begins a new watch. Without that restart the new watch could end at once: Docker still calls the version unhealthy, or waits up to a minute before it starts one that crashed. The deployer does this once per deploy. The second time the version is refused, because its own work may be what stops the database. The database is made to run then too, for the version that comes back.
- **When the new version is refused after its migration ran,** the database keeps the change, and the old version goes on with it.
- **`platform deploy <commit>` with an older commit** works the same way. Its `migrate.ts` finds newer migrations in the database and does nothing.
- **The check container is told that it is a check,** through the variable `DEPLOY_CHECK`, which the code finds as `app.deployment.isCheck` (see the README of `@vyoh/server`). It runs beside the old version, on the real data. Work that starts by itself, such as sending notifications, does not start there, so two versions never do it at the same time. A fault in such work shows only after the swap. A project without a database gets the variable too, because it can have such work as well. The migration container and the check have the same limits as the project itself.
- **A new minor version of Postgres** comes with a new deployer, and reaches a project at its next deploy. Its database is then away while the container is replaced, which was 1.3 seconds in a trial. Another limit on its processors arrives in the same way. Both also arrive when the deployer repairs or restores the database before that. Until updates arrive as pull requests, the owner raises the version by hand.
- **Another `databaseMemory`** belongs to the version that asks for it. So it replaces the database once, at the deploy of that version, before its dump and migration. When the version fails, the database gets the memory of the last good one back, which replaces it a second time: that version can need more than the one that failed. The site comes back first. The deployer notes this in `facts.json`, so a round finishes it when it was cut off. While the new version waits, for a table in use or a dump that fails, the live one runs with the memory of the new one: putting it back would take the database away in every round.
- **The version that visitors use notices each replacement.** When it answered before, and does not within 5 seconds after, the deployer starts it again. A note in `facts.json` brings that to its end too.

The pipeline does not hear why a deploy failed. A failed migration is known within seconds, and the run still waits its 10 minutes, as with a failed check.

## Backups

The runner is a second program in the deployer's image, in a container of its own on the server. One can stop without the other. It backs up every database that it finds by the label on the volume, and not the projects on the list. So a project that left the list is still backed up, and Keycloak's database only needs the same label. A database that is there and does not run counts as a failure, when it is not back within 30 seconds. One failure makes the whole night a failure, and so does a disk with less than 20 GB free.

Every night, at 02:30 UTC by default, for each of them:

1. Dump it, with the `pg_dump` of its own container.
2. Restore the dump in a throwaway Postgres. Every table has to be there, and may only be empty when the live one is empty too. The live one is asked before and after the dump, so a table that a visitor or a deploy changes meanwhile is no false alarm.
3. Encrypt it with `age`, for a key that only the owner has.
4. Send the encrypted copy away. The dump itself stays on the server for 14 days, unencrypted like the database beside it. Old ones are removed only after a new one passed step 2, so the last good ones stay when every night fails.

A dump that fails step 2 is not sent, and ends in `.untested`. A night that was missed or cut off is done when the runner is back, and at most three times, because something in it could be what stops the runner.

For a database of 86 MB, the first three took 2.7 seconds.

**Where copies go** is a list in the runner's settings. On `vyoh` it has two places, and the same encrypted copy goes to each. The runner on `vyoh-argus`, for the databases of the projects there, has only the second place, since 2026-12-28. When one place fails, the other still gets its copy, and the night is a failure. A copy is tried three times in each place.

1. **Our own second server** keeps copies for 90 days. The runner signs in there over SSH with a key that is for nothing else, and can add a copy but never list, read, change or remove one. The server answers with the checksum of what it stored, and removes old copies itself. The runner knows the server's own SSH key beforehand and refuses any other, because someone in between could otherwise say that a copy is stored.
2. **A bucket at Backblaze** is the last copy, for both servers. It has a lock of 30 days, which nobody can shorten. Each server has a key of its own that can only write in that bucket, and the runner refuses any other, every night again. Such a key can also hide a copy of the other server, or add a false one. The real ones stay until their 30 days are over. When the answer comes too late, Backblaze can end up with the same copy twice, and both go after their 30 days.

**What comes from the scripts of Engram and vyoh.gg:** the three calls to Backblaze, because rclone asks for lists of buckets and files, which a key that can only write may not see. Also no half files under a real name, a checksum that Backblaze verifies, new attempts after a failure, and no passwords in the list of processes.

**Who is told:** pulse, which tells the owner on Discord (see [`pulse.md`](pulse.md)). The runner reports after every night, and names what failed, how large every dump was and where the copies went. A report that pulse did not take stays in the runner's note of that night and goes again every five minutes. Pulse also says when no report came 3 hours after the start of a night, for example because the server is down.

**The copy at Backblaze** is tested by hand, with `platform backup drill` on the laptop, because the private key is not on the server. It gets the newest copy of every project, opens it, restores it in a throwaway container, says how many tables and rows came out, and removes everything again. A file on the laptop that only the owner can read has the key for Backblaze, which may only list and read, and says where the private key is. This test is done at the start, after a change of keys, and every 3 months. It tells pulse how it went, and pulse says so when there is none for 95 days. The second server does not take this over. It has no key that opens the copies, so who breaks into it cannot read them.

**Dumps on the server** are in `/backups/<name>`, a folder that the deployer and the runner share and only root can read. `/backups` is what their containers see of `/var/backups/platform` on the server. That one is made by hand on `vyoh` and by the setup on argus, and without it neither of the two starts. The program that makes one lets `pg_dump` run in the database's container and writes what comes out to a file that ends in `.partial`. That gets its real name when it is complete. The deployer cleans up only files called `before-…`, and the runner only `nightly-…`.

**What can be lost** is a day, when the disk of the server dies. A mistake that nobody notices for 90 days cannot be undone, or for 30 when the second server is lost. For a project on argus it is always 30, because its copies go to Backblaze only. Someone who asked to be removed stays in the copies as long.

**What is not in a dump** is the role `app` and its password. The deployer makes both again. The settings of the runner, with the public key and the key for Backblaze, are in a file on the server, because sealed secrets are for projects only. A script in `infra` looks whether the bucket has its lock, and then makes the key of one server for Backblaze, which goes in that file. When the laptop has none yet, it also makes the one that only reads. The key for the second server was made on the first one and never leaves it. The private key of `age` is with the owner.

vyoh.gg and Engram keep their own database and backups for now.

### Restoring

`platform backup restore <project>` on the laptop shows the dumps that are on the server, both the nightly ones and those from before a deploy, and asks which one. It passes the choice to the deployer as a request: a file in the project's folder, with the name of the dump and the time of asking. The deployer accepts only a complete dump in `/backups/<name>`, and never a `.partial` or an `.untested`. The command waits for the result, which the deployer writes beside the request. A request that is older than an hour when the deployer first sees it is refused, so a deployer that was away for a day does not take a project back a day.

The deployer does the restore itself, as a round of that project. So it never runs at the same time as a deploy, which waits until the restore is over.

1. It restores the dump into a new database beside the damaged one, `app_restored`. Everything in there belongs to `app`, whoever owned it where the dump was made. So a dump from a database that is not ours works too, unless it has something that only the administrator can make, such as some extensions.
2. It runs `migrate.ts` of the live version on the new one, because the dump can be older.
3. It stops the app, swaps the two by name, and starts the app. The swap waits at most 30 seconds for someone else who uses the database, such as the nightly dump.

- **A request is tried once.** When a step fails, or the first two take more than 10 minutes, the app runs again on the database that was there, the request ends, and the command says why. That is also what happens when the app does not answer within 30 seconds on the restored database: the two are swapped back. When someone else uses the database just then, that can fail too. The app then stays on the restored one, and the result says so.
- **One that was cut off is finished by the next round.** What was replaced is called `app_before_<time of asking>`. When that name is there, the swap is done, and the round only starts the app and ends the request. Otherwise it starts the app first, and begins again with step 1, within the same 10 minutes. A swap that is still waiting in the database when the deployer is cut off is ended first. The swap itself is one transaction: a trial that failed halfway left both names as they were.
- **After a deploy that wrote wrong values,** go back to the version before it first, and restore then. Otherwise step 2 would run the same migration again. The deployer refuses the dump from before the deploy that is live, and says this.
- **A deploy that was cut off after its dump** makes a new one after a restore, because the first one has the other data. That one is replaced.
- **An app that someone stopped by hand** is started once the restored database is in place, and left alone when the restore fails before that.

With 86 MB, a restore by the deployer took 2.3 seconds, and the site was away for half a second of that. On the server, with a small database, it was away for 1.4 seconds. What was replaced stays until someone removes it.

**On a new server,** the project is deployed first, which gives it an empty database. The newest copy, from the second server or from Backblaze, or for a project on argus only from Backblaze, is opened on the laptop and put in `/backups/<name>`, and then the same command restores it (tried with a deployer that started empty). What visitors write in between ends up in `app_before_<time>`.

## When a project goes away

The database never goes with it. When a project leaves the server's list, or drops the line from its project file, its database stays, keeps running and is backed up. `verify` then no longer looks at migrations. The README of the deployer has the commands that remove the database by hand: a last dump, the database with its volume, and the dumps in `/backups`. What is at Backblaze stays there until its 30 days are over, also when it holds data of people who asked to be removed. The second server keeps the last copies of a project that sends nothing any more, until someone removes them there by hand.

`launch` refuses a new project with a name that still has a database on the server, and says where those commands are. A project that left the list and comes back is refused too, as it already was for its deploy numbers. The check goes by the label on the volume, so it also finds a database that does not run. Dumps alone do not stop it.

A project that drops the line may remove its migrations with it. To get the same data back later, it needs the line and the same folders again, from git. New migrations would try to make tables that are there already. A database without a project that uses it gets no new minor versions of Postgres.

## Build steps

Each step fits one session and is merged on its own. The parts that touch data come first, because they hold most of the risk. No image asks for a database before step 6, so what is merged or installed earlier changes nothing for `hello`.

1. **The deployer makes a database.** The label, the shared settings of Postgres, the Compose project with its network and volume, the role and the password, and `DATABASE_URL` for the app and the check. Done when it can be stopped at any point while it makes or replaces one and the next round finishes it, a lost password is replaced, another major version and a volume of another repo are refused, and a project without the label runs as before. `starter.md` is corrected where it says what the deployer reads, what it keeps, and that the Compose file is the same for every project. The deployer's README says how a database is removed, and how it moves to a renamed repo.
2. **The deployer dumps and migrates.** The two steps before the check, their limits, the 5 dumps, the second look at the database in the watch, and the variable that says that it is a check. Done when the tests cover an image whose `migrate.ts` succeeds, fails, says that a table is in use, or never ends, a deployer that is stopped in each of them, a dump that fails, a database that goes away in the watch, and a version that is refused after its migration.
3. **Backups and restoring, on the server's side.** The nightly round with the test restore, the sending and the report, and the restore as a round of the deployer. Done when a night works against a stand-in for Backblaze that refuses, breaks off and answers late, and a damaged database is restored while a new version arrives. The deployer is also stopped before, in and after each step of a restore.
4. **`@vyoh/server/database`.** `openDatabase`, `migrate`, the 503 on `/health`, and `app.deployment.isCheck`. Done when its tests stop and start the database under a running server, a migration waits for a table and gives up with exit code 75, an older set of migrations runs on a newer database, and a project without a database installs nothing new.
5. **`@vyoh/platform`.** The field in the project file, the label in the Dockerfile, `platform database`, the database for the tests, the check on migrations, the same question in `platform deploy <commit>`, the image test with a database, and `platform backup restore` and `drill`. Done when the 12 cases of the prototype are tests, and a stand-in for a live site with an older commit is compared too. `restore` works against a deployer on the laptop, also one that starts empty, and `drill` against the stand-in for Backblaze.
6. **The template, `create` and `launch`.** The question, the added files, and the refusal of a name that still has data. Then the packages are released. Done when this repo's pipeline makes and checks a project of each kind, and the extra time on GitHub's machine is known.
7. **The server.** Done on 2026-12-26. The new deployer, the runner, the bucket with its lock and its two keys, and the check at healthchecks.io. The owner said yes to each change before it was made. Done when `hello` runs as before, a night without databases reports itself, and a failure sends a mail.
8. **The proof.** Done on 2026-12-27. A throwaway project with a database went online, and was given each of the failures below. All of it went as written here:
   - A migration that passed in the pipeline failed on the server's data and changed nothing. Its repair, with an earlier time in its name, went live.
   - A version that broke once it was live was refused 21 seconds into its watch, after its migration. The site was away for 2 seconds, and then ran the version before it, on the changed database.
   - The deployer was killed in the dump, the migration, the check, the swap and the watch of one deploy. That deploy still went live, with the same data. The site was away for 3 seconds, in the swap.
   - `verify` refused to remove a column in one merge, and accepted it in two.
   - The data was damaged and restored twice, from a dump on the server and from the copy at Backblaze. All 201 rows came back with the same checksum.
   - The first night put the same encrypted copy in both places, for two databases in 16 seconds.
   - The project was taken off the list and removed from the server. `launch` refused its name while its database was still there.

   The first copy of `hello` came back from Backblaze. No visit to another site failed during these deploys. What was wrong in this document and in the READMEs is corrected: how to repair a failed migration, how large a database can be for the time that a dump gets, and the images that a removed project leaves behind.

**The second server** got a step of its own between steps 7 and 8. Done on 2026-12-26. The new kind of place in the runner, its key, and the server's own settings. Done when a file sent with the runner's code and key is there with the right checksum and opens on the laptop, and the key cannot list, read, change or remove it. The first real copies arrived there in the night of 2026-12-27. How to send is in the README of the private repo `infra`, under Receiving backups.

`hello` does not need a database. It has one because it is the first project to receive every change of the platform. Without it, nothing on the server would use the database steps or the backups until the next real project.

In this slice `hello` is updated by hand: the version of `@vyoh/platform` and of `@vyoh/server`, at every release. Updates that arrive as pull requests come after it, and before the second real project. The plan for them is in [`updates.md`](updates.md).

## Later

| What | When |
|---|---|
| Moving a project to a new major version of Postgres, as a command | when 18 has to go, or a project wants something newer |
| One copy a month for a year | the first project where a mistake can stay hidden for three months |
| Saving every change as it happens, so less than a day can be lost | the first project that cannot lose a day |
| A limit on the disk space of one project | the first project that stores files or grows fast |
| Files that people upload, which are in no database and so in no dump | the first project that has them |
| An index or a change that cannot run inside a transaction | the first table that is too large to lock |
