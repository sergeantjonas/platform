# The deployer

Runs on the server and keeps every project on its list at the version that project wants. It pulls the image, checks it in a separate container, swaps it in through Compose, and watches it for a minute. A version that breaks makes place for the last good one. When a project has a database, the deployer dumps that before the check, and then runs the project's migrations. How and why is in [`docs/starter.md`](../docs/starter.md), under "The deploy".

```sh
pnpm verify    # types, the image and the tests
pnpm run push  # uploads the image that verify built; the pipeline does this
```

Run these in this folder. The formatting, and the versions of Node and the tools, belong to the whole repo: see its [`README.md`](../README.md).

The tests need Docker and git and take about four minutes, because a good version is watched for its full minute and a migration may take three. They start their own registry and use the ports 2150 to 2191. Everything they make is called `deployer-test-…` and is removed afterwards.

## What it reads

The server's list is `projects.json` on the `main` branch of a repo of its own. One mistake in it refuses the whole list, and then nothing changes. A new port takes effect with the project's next deploy.

```json
{
  "projects": [
    {
      "name": "hello",
      "address": "hello.vyoh.gg",
      "repo": "sergeantjonas/hello",
      "port": 2100,
      "audience": "users"
    }
  ]
}
```

`audience` is `users`, or `me` for a project behind a password. The deployer refuses anything else, and does nothing more with it. The script in `infra` that tells nginx about the projects reads it, from the copy of the list in the deployer's `/state`.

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

Two labels of the image count:

| Label                               | Holds                                                                         |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| `org.opencontainers.image.revision` | the commit it was built from, which has to be the one in `deploy.json`        |
| `gg.vyoh.database`                  | `postgres-18` for a project with a database, and otherwise empty or not there |

A version with another value in the second one is refused.

## What it tells a project

| Variable        | Holds                                             | In                               |
| --------------- | ------------------------------------------------- | -------------------------------- |
| `DEPLOY_NUMBER` | the number of the deploy, which `/health` reports | every container                  |
| `DATABASE_URL`  | the address of its database, with the password    | every container, with a database |
| `DEPLOY_CHECK`  | `true`: another version is live beside this one   | the check container only         |

## Running it

It is a container that needs Docker's socket, the server's own network, a volume on `/state` and a folder of the server on `/backups`. Without that last one it dumps nothing, and so brings no version live that has a database. Only one may run at a time. It can be stopped at any point, and goes on where it was when it starts again.

The Compose file it runs from on the server is in the private repo `infra`. The list is there too, so git reads it over ssh with a key. That file sets `GIT_SSH_COMMAND` for it.

| Variable            | Holds                                          | Without it           |
| ------------------- | ---------------------------------------------- | -------------------- |
| `LIST_REPO`         | the address of the repo with the list, for git | it does not start    |
| `REPOS`             | where the projects' repos are                  | `https://github.com` |
| `REGISTRY`          | where their images are                         | `ghcr.io`            |
| `INTERVAL_SECONDS`  | the time between two looks at a repo           | 60                   |
| `STATE_DIRECTORY`   | where it keeps what is below                   | `/state`             |
| `BACKUPS_DIRECTORY` | where the dumps of databases go                | `/backups`           |

To remove a project, take it off the list first. The deployer then says in its log that it leaves the project as it is, and its containers and its folder can go. The folder holds the deploy numbers it has had, so a new project with the same name would have its first deploys refused:

```sh
docker compose --project-name <name> down
docker exec platform_deployer-deployer-1 rm -r /state/<name>
```

This leaves its database, when it has one.

## Databases

A project whose image asks for one gets a Postgres of its own. Its Compose project, network and volume are all called `<name>_database`, and the deployer never removes the volume. Why it works this way is in [`docs/database.md`](../docs/database.md).

**Before every deploy** it dumps the database to `/backups/<name>/before-<deploy number>.dump`, lets `pg_restore` read the whole dump, and then runs `src/server/migrate.ts` from the new image. The last 5 dumps stay, and only root can read them. A dump that is not complete ends in `.partial`. Files with another name in that folder are left alone.

- A migration gets 3 minutes. When it fails or is not done by then, the version has failed, and `failed-<number>.txt` has the log.
- Exit code 75 means that a table was in use. The next round tries again with a new dump, and after the fifth round the version has failed. When an earlier round was cut off in the migration, the first dump stays.
- A dump that fails stops the deploy, and the next round tries again. The version that runs goes on. The log says `cannot dump its database`, with the reason.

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

**When a repo is renamed,** its database still belongs to the old name, and the next version is refused. Change that together with the server's list, and before the next deploy, because a deploy number that failed is not tried again:

```sh
docker compose --project-name <name>_database exec --no-TTY database sh -c 'echo <owner>/<new name> > /var/lib/postgresql/repo'
```

**When the log says that a database is not there or has no data,** the deployer brings nothing live that asks for one, because it would start with an empty database. To start with an empty one after all, remove the project's `database-password` with the last command under "To remove a database".

**When the log says that a database does not let the project in,** the reason is mostly in its own log:

```sh
docker compose --project-name <name>_database logs --tail 50
```

## What it keeps

A deploy that was overtaken by a newer one before it had a result has no line in the history. When a number has two lines, the last one counts.

| File                            | Holds                                                                                                           |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `history.jsonl`                 | one line per deploy: project, number, commit, result and time                                                   |
| `projects.json`                 | the last list that could be read, for a start without a network                                                 |
| `<name>/facts.json`             | the last good version, the deploy numbers that failed, and what a deploy without a result did with its database |
| `<name>/compose.yaml`           | the Compose file of the version that runs                                                                       |
| `<name>/check.yaml`             | the same for the check container                                                                                |
| `<name>/migrate.yaml`           | the same for its migration                                                                                      |
| `<name>/database.yaml`          | the same for its database                                                                                       |
| `<name>/database-password`      | the password of its database: a new one is made when it is lost                                                 |
| `<name>/failed-<number>.txt`    | why that deploy failed, with its log and exit codes                                                             |
| `list.git`, `<name>/deploy.git` | copies of the branches it reads, which it makes again when needed                                               |
