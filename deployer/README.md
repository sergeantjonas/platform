# The deployer

Runs on the server and keeps every project on its list at the version that project wants. It pulls the image, checks it in a separate container, swaps it in through Compose, and watches it for a minute. A version that breaks makes place for the last good one. When a project has a database, the deployer dumps that before the check, and then runs the project's migrations. How and why is in [`docs/starter.md`](../docs/starter.md), under "The deploy".

The same image has a second program, which makes the [nightly backups](#nightly-backups).

```sh
pnpm verify    # types, the image and the tests
pnpm run push  # uploads the image that verify built; the pipeline does this
```

Run these in this folder. The formatting, and the versions of Node and the tools, belong to the whole repo: see its [`README.md`](../README.md).

The tests need Docker and git and take about ten minutes, because a good version is watched for its full minute and a migration may take three. They start their own registry and use the ports 2110 to 2240. Everything they make is called `deployer-test-…` and is removed afterwards.

A test that uses the deployer's own image is in a file that ends in `.image.test.ts`. The pipeline runs those in the job that builds the image, and the others at the same time in two jobs without that image, in the parts of `tests/verify-part.ts`. Those two take the Docker command and Compose from the image that the [`Dockerfile`](Dockerfile) names, so an update of them is tested too. On a laptop those tests use the laptop's own. After a merge another job uploads the image that was tested, and stops when it has another id.

## What it reads

The list of projects is `projects.json` on the `main` branch of a repo of its own. It is one list for every server, and each deployer takes only the projects of its own. One mistake in it refuses the whole list, on every server, and then nothing changes. A field that this deployer does not know is one too, so it has to be newer than the list. A new port takes effect with the project's next deploy.

```json
{
  "projects": [
    {
      "name": "hello",
      "address": "hello.vyoh.gg",
      "repo": "sergeantjonas/hello",
      "port": 2100,
      "audience": "users"
    },
    {
      "name": "both",
      "address": "both.vyoh.gg",
      "repo": "sergeantjonas/both",
      "server": "vyoh-argus",
      "ports": { "web": 2101, "api": 2102 },
      "audience": "me"
    }
  ]
}
```

- **`server`** is `vyoh` when it is left out. The names that it can have are in [`servers.ts`](../packages/platform/src/lib/servers.ts), and any other one is a mistake. So for a new server, first give every deployer a version that knows its name.
- **`ports`** takes the place of `port` for a project with several containers. It has a port for each, by its name, and the address leads to `web`. A version with a single container gets the port of `web`, and a port without a container does nothing. So when a project gets fewer containers, leave their ports on the list until the smaller version is live: without them the version before it cannot come back. A version with a container that has no port waits, and the log says which one: `cannot start 12 yet: the list has no port for api`. The other projects go on.
- **A name, an address, a repo and a port** may be there once, also when the projects are on two servers. Moving a project to another server is work by hand, because its database stays where it is.

`audience` is `users`, or `me` for a project that is only for the owner. The deployer refuses anything else. It passes it on to pulse, in the report of every minute, and [registers](#the-gates) the projects for `me` at Keycloak. The script in `infra` that tells nginx about the projects reads it, from `projects.json` in the deployer's `/state`.

A project's `deploy.json` is on the `deploy` branch of its own repo:

```json
{
  "format": 1,
  "commit": "<the full hash>",
  "digest": "sha256:…",
  "deployNumber": 12,
  "hold": null
}
```

`hold` is `null`, or `{ "since": "<time>" }`. The deployer brings the version live either way. The image is always `ghcr.io/<owner of the repo>/<name>`.

Three labels of the image count:

| Label                               | Holds                                                                         |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| `org.opencontainers.image.revision` | the commit it was built from, which has to be the one in `deploy.json`        |
| `gg.vyoh.database`                  | `postgres-18` for a project with a database, and otherwise empty or not there |
| `gg.vyoh.run`                       | how it has to run, as JSON                                                    |

A version with another value in the second one is refused. The third one looks like this:

```json
{
  "format": 1,
  "containers": {
    "app": { "memory": 512, "cpus": 1, "database": true, "secrets": ["API_KEY"] }
  },
  "databaseMemory": 256
}
```

- **Memory** is in MB. A container gets at most 2048 MB and 4 cores. The migration has the limits of the container with the database, and of several those of the one with the most memory.
- **`secrets`** are only names (see [Secrets](#secrets)). **`databaseMemory`** is only there with a database, from 256 to 2048 MB (see [`docs/database.md`](../docs/database.md)). An older deployer lets a version that asks for more than 256 wait, and gives a database 256 again when it repairs or restores it.
- **Several containers** each have a name of their own, and in `start` the command that they run (see [Several containers](#several-containers)). One of them has to be called `web`, or `app` for a project with one, and none `database`.
- **Without this label** an image runs as `app`, with 256 MB, one core and no secrets, as before there was one.
- **Another format,** a larger limit, a field that it does not know and anything that cannot be read are refused.
- **A deployer from before commit `39260f7`** does not look at this label. It runs every image with 256 MB and one core. One from before `2915e8e` gives no secrets. So do not go back to such a deployer while a live version names a secret or needs more memory: it would run without them, also after the newer deployer is back, until the next deploy.

## What it tells a project

| Variable        | Holds                                             | In                                                 |
| --------------- | ------------------------------------------------- | -------------------------------------------------- |
| `DEPLOY_NUMBER` | the number of the deploy, which `/health` reports | every container                                    |
| `DATABASE_URL`  | the address of its database, with the password    | those that ask for the database, and the migration |
| `DEPLOY_CHECK`  | `true`: another version is live beside this one   | those of the check only                            |
| each secret     | its value, under the name that the image gives    | those that name it, and never the migration        |

## Several containers

A version can have more than one container, all from the same image and each with its own command. They find each other by name, as in `http://api:3000`.

- **The check** starts all of them together on a network of their own, so the new `web` talks to the new `api`. All have to be healthy within 30 seconds, or nothing is replaced. The reason says which one was not: `api was not healthy within 30 seconds`.
- **The swap** replaces all of them at the same time. They are away until the slowest has stopped and the new ones have started. A container that the next version does not have is stopped and removed first, because it can have the port that the next one needs. So the site is away a bit longer when a project goes from one container to several, or back.
- **When that is cut off,** the next round finishes the swap if a container of the new version is there. Otherwise it brings back all of the last good version, before it asks GitHub anything.
- **The database** is only in reach of the containers that ask for it. When several do, those of the old and the new version share its network during the check. Each still finds its own, because Docker looks there last. Only while the `api` of one version does not run can its `web` reach the other one.
- **The watch** follows all of them for the full minute, each on its own port and with its own restarts. When one breaks, all of them go back together, also to a version with another number of containers. After that minute Docker restarts one that crashes, and leaves the others alone.
- **What broke** is in the reason, with every container that did not answer at that moment: `api crashed, and web does not answer`. One can be silent because it waits for another, so `failed-<number>.txt` has the log of each that the reason names.
- **When the database goes away in the watch,** that is only forgiven when one of the containers in that reason uses it. All of them start again then, because one without the database can need one that has it.
- **When Docker cannot make one of them in the swap,** for example because the disk is full, the deployer brings back all of the last good version right away, and the next round tries again. When there is no room for that one either, the site is down until there is. By then Docker can have removed some of the old containers already. So a site can be away for some seconds in every round for as long as that lasts, but only when the check before it did find room.
- **They cannot go online yet.** `pnpm platform deploy` and `launch` refuse a project with several containers until the servers run a deployer that does all of this.
- **An older deployer** lets such a version wait. When one is live already, it cannot bring that back, so do not go back to one then.

## Secrets

The secrets of a project are files in the repo with the list, `secrets/<project>/<NAME>.age`. [`age`](https://age-encryption.org) sealed them for this server and for the owner. `pnpm platform secret` makes one (see the README of [`@vyoh/platform`](../packages/platform/README.md), under "Secrets"), and the deployer opens it with a key that was made on this server.

- **When one is missing,** or this server cannot open it, the version waits. The log says which one and why: `cannot give 12 its secrets yet: API_KEY was sealed for another server`. The version that runs goes on, and the database is not touched.
- **A file belongs to one project.** What is sealed names the project, its repo and the secret. A file that is copied to another project gives that one nothing, and neither does an entry in the list that got another repo. After a repo is renamed, every secret has to be sealed again.
- **A new value** counts from the next deploy. A version that comes back gets the values that it was started with, so a wrong value cannot take the way back away. When the old value does not work any more, make a new deploy with `pnpm platform deploy`. When the deployer has lost the old ones, the version comes back with the newest.
- **Where the values are:** in `secrets.json` in the project's folder, for the last good version and the one that is being deployed, and in what Docker keeps about a container. `docker inspect` shows them there. Both are for root on the server only, and whoever may use Docker is root. The Compose files, the log of the deployer and the image have no value.
- **What a project writes in its own log** is not hidden, and `failed-<number>.txt` has the end of that log.

## Running it

It is a container that needs Docker's socket on `/var/run/docker.sock`, the server's own network, a volume on `/state` and a folder of the server on `/backups`. Without that last one it dumps nothing, and so brings no version live that has a database. Only one may run at a time. It can be stopped at any point, and goes on where it was when it starts again.

It needs more memory with every project, because at its start it asks Docker about all of them at once: 89 MB with 2 projects, 147 MB with 8 and 203 MB with 16, measured without a deploy. On the server it has 512 MB, and used at most 107 MB with two projects and their deploys. When it runs out of memory at its start, it does so again every time, so give it more in time.

The Compose file it runs from on the server is in the private repo `infra`. That file runs the [nightly backups](#nightly-backups) too. A second file there sets `SERVER`, because each server has its own. The list is in `infra` as well, so git reads it over ssh with a key. The Compose file sets `GIT_SSH_COMMAND` for it.

| Variable            | Holds                                                                   | Without it                                            |
| ------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------- |
| `SERVER`            | what the list calls the server that it runs on                          | it does not start                                     |
| `LIST_REPO`         | the address of the repo with the list, for git                          | it does not start                                     |
| `REPOS`             | where the projects' repos are                                           | `https://github.com`                                  |
| `REGISTRY`          | where their images are                                                  | `ghcr.io`                                             |
| `INTERVAL_SECONDS`  | the time between two looks at a repo                                    | 60                                                    |
| `STATE_DIRECTORY`   | where it keeps what is below                                            | `/state`                                              |
| `BACKUPS_DIRECTORY` | where the dumps of databases go                                         | `/backups`                                            |
| `SECRETS_KEY`       | the file with the private key of `age`                                  | `/run/secrets/secrets-key`                            |
| `PULSE`             | the address of [pulse](#what-it-tells-pulse)                            | it reports nothing                                    |
| `PULSE_KEY`         | the file with its key for pulse                                         | `/run/secrets/pulse-key`                              |
| `WAYS_OUT`          | the file with what it needs to [watch pulse](#watching-pulse)           | it does not watch pulse                               |
| `KEYCLOAK`          | the address of Keycloak on this server, for [the gates](#the-gates)     | it registers nothing                                  |
| `KEYCLOAK_KEYS`     | the file with its keys for that                                         | `/run/secrets/keycloak-keys`                          |
| `ALSO_BEHIND_GATE`  | what is behind a gate and on no list, such as `gate-argus=logs.vyoh.gg` | only the projects. With a wrong one it does not start |

Without the key for secrets it still runs, and only a version that names a secret waits. Without the one for pulse it says so in its log and reports nothing.

**A deployer from before commit `95a2baa`** starts the projects of every server on its own one and gives them to nginx there, and refuses the whole list when an entry has `ports`. So do not go back to it once the list has a `server` or `ports`. The script for nginx has to know `ports` as well before the first entry has them, or nginx refuses what it writes. The same goes for every field that a later deployer adds to the list: an older one then refuses the whole list, and changes nothing until that field is gone.

To remove a project, take it off the list first. The deployer then says in its log that it leaves the project as it is, and its containers and its folder can go. The folder holds the deploy numbers it has had, so a new project with the same name would have its first deploys refused:

```sh
docker compose --project-name <name> down
docker exec platform_deployer-deployer-1 rm -r /state/<name>
docker image ls --all --digests --format '{{.Repository}}@{{.Digest}}' ghcr.io/<owner>/<name> | xargs --no-run-if-empty docker image rm
```

The last line is for its images, which only a later deploy of the same project would clean up. All of this leaves its database, when it has one, and its sealed secrets in the repo with the list.

## The gates

A project for `me` is behind [the gate](../gate) of its server, and Keycloak sends somebody back only to an address that it knows. With `KEYCLOAK`, the deployer keeps both gates registered there, `gate-vyoh` and `gate-argus`, each with the address of every project for `me` on that server. Only the one on `vyoh` has it, because Keycloak runs there, and one deployer does it for both servers from the whole list.

`KEYCLOAK` is `http://127.0.0.1:2200`. `KEYCLOAK_KEYS` is a file, which is read again every time. A key has at least 16 characters:

```json
{ "deployer": "…", "gate-vyoh": "…", "gate-argus": "…" }
```

- **Every minute** it compares what is registered with what should be, and writes only when that differs. So a new project can be opened within two minutes after the list has it, and the same goes for a Keycloak that was restored, a new secret in the file, and one of the settings that it writes, when somebody changed it by hand.
- **No deploy waits for it.** Each question to Keycloak has 5 seconds. What fails is tried again a minute later.
- **Without a key** for the deployer or a gate it says so and leaves that part alone. When the list cannot be read, the last good one counts.
- **A project that goes** from the list, or opens for everyone, goes from its gate too.
- **Its log** says all of this behind `sign-in:`, and never has a key.

## What it tells pulse

[Pulse](https://github.com/sergeantjonas/pulse) works out what is wrong and tells the owner. The deployer sends it facts, as `deployer.<server>` and with a key of its own. What a fact looks like is in the `contract.json` there, and why it works this way in [`docs/pulse.md`](../docs/pulse.md).

| Fact                | When                                                                               | It is a failure when                                                                                  |
| ------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `gg.vyoh.server`    | every minute                                                                       | less than 25 GB of disk is free                                                                       |
| `gg.vyoh.container` | when one turned bad, and when it is good again                                     | it restarted three times in an hour, or did not run in two looks in a row though Docker has to run it |
| `gg.vyoh.deploy`    | for every line in the history                                                      | the deploy failed, it waits for a secret or a port, or the site could not be brought back             |
| `gg.vyoh.restore`   | for a day after a dump took the place of a database                                | never: who asked for a restore sees that on the laptop                                                |
| `gg.vyoh.way-out`   | when it is known whether a [way out](#watching-pulse) works, and when that changes | it did not work for an hour                                                                           |

- **The report of every minute** has the disk and the memory of the server, every project with its audience, what is live, what it wants and its hold, every container with its memory, its processor time and its restarts, and the names of all databases. What it leaves out does not exist any more for pulse. So when Docker does not answer there is no report.
- **A container** is called after its project and its own name, such as `hello/app`, and the one of its database `hello/database`. One that Compose did not start is `docker/<name>`. Everything on the server counts, also what the deployer did not start.
- **One cause is told once.** A new version in its first minute, one that broke and a site that could not be brought back are told by the deploy, and not by the container. The one of its database always counts.
- **In its first 3 minutes** the deployer says nothing about containers, and restarts of that time do not count. After a restart of the server a container can stop a few times until its database is there.
- **Nothing waits for pulse.** When it does not answer, that report is dropped, because the next one says more. The rest goes the next time, also after a restart: `pulse.json` says how far the history was sent, and `containers.json` what was said about each container. The newest deploy of each project goes first, so one that failed and was put right meanwhile gives no message.
- **Once an hour,** and at its start, the newest fact about each deploy and container goes again. After a restore of its database pulse has lost some of them, and a double does no harm.
- **When pulse says that a fact is wrong,** with a 400, the log says why and the deployer goes on with the next. With any other answer it tries again a minute later.

Its log says all of this behind `reporting:`, and each thing once until it is over.

## Watching pulse

With `WAYS_OUT`, the deployer also tells the owner when pulse cannot. Only the one on `vyoh` has it, because the other one is gone together with pulse. It uses the answers that pulse gives to its facts, and looks once a minute.

| It tells                                     | When                                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| "Pulse is silent"                            | 10 minutes without a good answer. One that says that the last round of pulse is more than 2 minutes old is not good |
| "The messages of pulse do not reach Discord" | pulse says that a message waits for 15 minutes. It names the titles                                                 |

- **Each is one message** with a mention of the owner. It changes to "Pulse works again, after 40 min" or "The messages of pulse reach Discord again, after 29 min" when it is over, and that notifies nobody. While it lasts, a new one takes its place every day from 9 in Brussels on. One that is over before Discord took it is not sent. After a time without Discord it asks pulse once more first, because this server can have been the one without a network. A new deployer goes on with the message that is there, and counts the 10 minutes and the hour from its start.
- **A check at healthchecks.io** gets a ping every 5 minutes, from pulse too. The deployer sends none while Discord does not take a message of its own for 15 minutes, or when it did not ask pulse anything for 10. So the mail of that check comes when nobody can tell the owner anything.
- **Both ways out are tried beforehand.** At its start and once a day the deployer asks Discord whether its address still exists, which sends nothing. It reads what healthchecks.io answers to each ping. What fails is tried again every 5 minutes, and after an hour pulse hears of it.
- **When it cannot make a report, or pulse refuses it,** the newest facts go again every minute. Otherwise nobody would know whether pulse still works.

`WAYS_OUT` only does something together with `PULSE`. It is a file with two addresses and an id, and is read again each time: `{ "discord": "https://discord.com/api/webhooks/…", "owner": "<the owner's id at Discord>", "check": "https://hc-ping.com/…" }`. Nothing of it is ever in a log. What it does is behind `watching pulse:`.

## Databases

A project whose image asks for one gets a Postgres of its own. Its Compose project, network and volume are all called `<name>_database`, and the deployer never removes the volume. Why it works this way is in [`docs/database.md`](../docs/database.md).

**Before every deploy** it dumps the database to `/backups/<name>/before-<deploy number>.dump`, lets `pg_restore` read the whole dump, and then runs `src/server/migrate.ts` from the new image. The last 5 dumps stay, and only root can read them. A dump that is not complete ends in `.partial`. Files with another name in that folder are left alone, such as those of the nightly backups.

- A migration gets 3 minutes. When it fails or is not done by then, the version has failed, and `failed-<number>.txt` has the log.
- Exit code 75 means that a table was in use. The next round tries again with a new dump, and after the fifth round the version has failed. When an earlier round was cut off in the migration, the first dump stays.
- A dump that fails stops the deploy, and the next round tries again. The version that runs goes on. The log says `cannot dump its database`, with the reason.

**To restore a dump,** run `pnpm platform backup restore <name>` on the laptop, in any project (see the README of [`@vyoh/platform`](../packages/platform/README.md), under "Backups"). It puts a request in the project's folder here, `restore.json` with the name of the dump and the time, and waits for `restore-result.json`.

The next round of the project puts the dump in a new database, runs the migrations of the live version on it, stops the project, swaps the two and starts it again. A new version waits for that. Everything in the dump belongs to the project afterwards, whoever owned it where it was made, and rights for other roles are left out. So a dump from another server works too. What only the administrator can make stops it, such as the extension `pg_stat_statements`.

- **`restored`:** the data from before is still there, under the name in `replaced`. `dumpedAt` says when the dump was made. It takes room until you remove it, and what was written after the dump is only in there. The command says how, with this line behind `ssh`:

  ```sh
  docker compose --project-name <name>_database exec --no-TTY database psql --username postgres --command 'drop database <replaced>'
  ```

- **`failed`:** the project runs on the database that was there, unless `reason` says something else. A request is tried once, so put a new one to try again. When the migration failed, `failed-restore.txt` has its log.
- **`refused`:** nothing was touched. It takes only a file in `/backups/<name>` that ends in `.dump`, and not the one from before the deploy that is live: go back to the version before that first. A request of more than an hour ago is refused too.

A copy from somewhere else can be put in that folder first, with `docker cp`. The project has to be live, with a database.

**To remove a database,** first remove the project as above, or deploy a version that asks for none. Then make a last dump, and look whether it lists the tables:

```sh
docker compose --project-name <name>_database exec --no-TTY database pg_dump --username postgres --format custom app > <name>.dump
docker compose --project-name <name>_database exec --no-TTY database pg_restore --list < <name>.dump
```

Nothing brings the data back after this, except that dump. The dumps on the server go too:

```sh
docker compose --project-name <name>_database down
docker volume rm <name>_database
docker exec platform_deployer-deployer-1 rm -rf /backups/<name>
docker exec platform_deployer-deployer-1 rm -f /state/<name>/database-password /state/<name>/database.yaml
```

The sealed copies in other places are not touched by this. Those at Backblaze go by themselves. Ours on the second server do not: it keeps the last copies of a project that sends nothing any more, until someone removes the folder there.

**When a repo is renamed,** its database still belongs to the old name, and the next version is refused. Change that together with the server's list, and before the next deploy, because a deploy number that failed is not tried again:

```sh
docker compose --project-name <name>_database exec --no-TTY database sh -c 'echo <owner>/<new name> > /var/lib/postgresql/repo'
```

**When the log says that a database is not there or has no data,** the deployer brings nothing live that asks for one, because it would start with an empty database. To start with an empty one after all, remove the project's `database-password` with the last command under "To remove a database".

**When the log says that a database does not let the project in,** the reason is mostly in its own log:

```sh
docker compose --project-name <name>_database logs --tail 50
```

## Nightly backups

`src/backup/main.ts` runs in a container of its own, with the command `node src/backup/main.ts`. It needs Docker's socket, the same folder on `/backups` as the deployer, and a file with its settings. Only one may run at a time. It can be stopped at any point.

| Variable            | Holds                                        | Without it                       |
| ------------------- | -------------------------------------------- | -------------------------------- |
| `BACKUP_AT`         | the time of every night's round, in UTC      | `02:30`                          |
| `BACKUPS_DIRECTORY` | where the dumps go                           | `/backups`                       |
| `SETTINGS_FILE`     | where the file with the settings is          | `/settings/backups.json`         |
| `PULSE`             | the address of [pulse](#what-it-tells-pulse) | it reports nothing there         |
| `PULSE_KEY`         | the file with its key for pulse              | `/run/secrets/pulse-backups-key` |
| `SERVER`            | the server it runs on, for pulse             | it does not start with `PULSE`   |

```json
{
  "recipient": "age1…",
  "places": [
    {
      "kind": "server",
      "name": "<what the report calls it>",
      "address": "ssh://receiver@<its address>",
      "hostKey": "ssh-ed25519 AAAA…",
      "identity": "/run/secrets/<the private key>"
    },
    { "kind": "backblaze", "bucket": "<name>", "keyId": "…", "key": "…" }
  ]
}
```

`recipient` is the public key of the owner, for [`age`](https://age-encryption.org). `places` is where the copies go, in that order. There are two kinds:

- **`backblaze`** is a bucket there. Its key has to have `writeFiles` for that one bucket and nothing else, or the copy is not sent.
- **`server`** is a server of our own that takes copies over SSH. `hostKey` is that server's own ed25519 key. With any other key nothing is sent, because someone in between could answer that a copy is stored. `identity` is a file in the container with the private key that signs in there, which only its owner may read. What that server has to do is below.

**Every night** it takes each volume with the label `gg.vyoh.database-of`, one after the other. It dumps the database to `/backups/<name>/nightly-<time>.dump`, restores that in a Postgres of its own, and sends a sealed copy to every place as `<name>/nightly-<time>.dump.age`. The log says how that went:

```
backing up hello
hello: 1.2 MB
backing up notes
notes: FAILED: it does not run
disk: 41.3 GB free
The backup of 2026-12-27 02:30 UTC FAILED.
```

- **Dumps stay 14 days.** Old ones go only when there is a new one that could be restored, so a database that fails every night keeps its last good dumps. A dump that could not be restored ends in `.untested`, and stays until there is a newer one.
- **A night that was missed or cut off** is done as soon as the program runs again. After it was cut off three times, it reports that and waits for the next night.
- **Pulse hears of every night,** as `backups.<server>` and with a key of its own: the fact `gg.vyoh.backups`, with for each database the size of its dump, whether that could be restored, and where the copy went. It has to hear of the next one within 3 hours after that begins. When pulse does not take it, it goes again every 5 minutes, also after a restart, until the next night takes its place. When pulse says that it is wrong, with a 400, the log says why and it does not go again. The night is then late for pulse the next morning.
- **To do a night right away,** remove `/backups/last-night.json` and restart the container.
- **What only the administrator can make,** such as the extension `pg_stat_statements`, fails the test of that database, and then no copy of it is sent. A project cannot make such a thing itself, so someone did it by hand.
- **What Postgres says about a row** that it cannot restore is only in the log, and pulse does not hear it.
- **A database that is not the deployer's** is backed up too when its volume has the label, with a name that no other has. Compose has to run it, from an image of Postgres 18 or older. Its database is called `app`, and `postgres` can sign in from inside the container without a password. Whoever owns what is in there, the test gives it to `app`. To restore such a dump where it came from, that owner has to be there first. The test uses `<volume>_test` as the name of a container and a volume, and removes what has that name.

**A server that takes copies** gets `store <name>/nightly-<time>.dump.age <sha256>` as the command, and the copy as its input. It answers `stored <sha256>` once it has the whole copy, also when it had the same one already. It ends with code 2 and says `refused: <why>` when the same try will never work. After anything else the copy is tried again, three times in all. A try ends after 50 minutes, so the server can let one wait for another. The places after it wait as long.

## What it keeps

A deploy that was overtaken by a newer one before it had a result has no line in the history. When a number has two lines, the last one counts. The result in a line is one of these:

- **`live`** and **`failed`,** once for each deploy.
- **`waits`:** it names a secret that this server cannot open yet, or the list has no port for one of its containers.
- **`down`:** the last good version could not be brought back, and the site is down. **`back`** comes after it when that did work later.

`failed`, `waits` and `down` have a `reason`. Lines from before 2026-12-28 have none.

| File                            | Holds                                                                                                      |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `history.jsonl`                 | what became of each deploy: project, number, commit, result, time and reason                               |
| `pulse.json`                    | how many lines of the history pulse has                                                                    |
| `containers.json`               | for every container its restarts of the last hour, and what pulse heard about it                           |
| `watch-pulse.json`              | the messages about pulse, and what pulse heard about the ways out                                          |
| `list.json`                     | the last list that could be read, with the projects of every server, for a start without a network         |
| `projects.json`                 | the same with only the projects of this server, for the script that tells nginx about them                 |
| `<name>/facts.json`             | the last good version, the deploy numbers that failed, and what a deploy or a restore without a result did |
| `<name>/compose.yaml`           | the Compose file of the version that runs                                                                  |
| `<name>/check.yaml`             | the same for its check                                                                                     |
| `<name>/migrate.yaml`           | the same for its migration                                                                                 |
| `<name>/database.yaml`          | the same for its database                                                                                  |
| `<name>/database-password`      | the password of its database: a new one is made when it is lost                                            |
| `<name>/secrets.json`           | the values that the last good version was started with, and the one that is being deployed                 |
| `<name>/failed-<number>.txt`    | why that deploy failed, with its log and exit codes                                                        |
| `<name>/failed-restore.txt`     | the same for the last restore of which the migration failed                                                |
| `<name>/restore.json`           | a dump that someone wants restored, until that has a result                                                |
| `<name>/restore-result.json`    | how the last restore went                                                                                  |
| `list.git`, `<name>/deploy.git` | copies of the branches it reads, which it makes again when needed                                          |
