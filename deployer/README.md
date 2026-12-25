# The deployer

Runs on the server and keeps every project on its list at the version that project wants. It pulls the image, checks it in a separate container, swaps it in through Compose, and watches it for a minute. A version that breaks makes place for the last good one. How and why is in [`docs/starter.md`](../docs/starter.md), under "The deploy".

```sh
pnpm verify    # types, the image and the tests
pnpm run push  # uploads the image that verify built; the pipeline does this
```

Run these in this folder. The formatting, and the versions of Node and the tools, belong to the whole repo: see its [`README.md`](../README.md).

The tests need Docker and git and take about three minutes, because a good version is watched for its full minute. They start their own registry and use the ports 2150 to 2191. Everything they make is called `deployer-test-…` and is removed afterwards.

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

## Running it

It is a container that needs Docker's socket, the server's own network and a volume on `/state`. Only one may run at a time. It can be stopped at any point, and goes on where it was when it starts again.

The Compose file it runs from on the server is in the private repo `infra`. The list is there too, so git reads it over ssh with a key. That file sets `GIT_SSH_COMMAND` for it.

| Variable           | Holds                                          | Without it           |
| ------------------ | ---------------------------------------------- | -------------------- |
| `LIST_REPO`        | the address of the repo with the list, for git | it does not start    |
| `REPOS`            | where the projects' repos are                  | `https://github.com` |
| `REGISTRY`         | where their images are                         | `ghcr.io`            |
| `INTERVAL_SECONDS` | the time between two looks at a repo           | 60                   |
| `STATE_DIRECTORY`  | where it keeps what is below                   | `/state`             |

To remove a project, take it off the list first. The deployer then says in its log that it leaves the project as it is, and its containers and its folder can go. The folder holds the deploy numbers it has had, so a new project with the same name would have its first deploys refused:

```sh
docker compose --project-name <name> down
docker exec platform_deployer-deployer-1 rm -r /state/<name>
```

## What it keeps

A deploy that was overtaken by a newer one before it had a result has no line in the history. When a number has two lines, the last one counts.

| File                            | Holds                                                             |
| ------------------------------- | ----------------------------------------------------------------- |
| `history.jsonl`                 | one line per deploy: project, number, commit, result and time     |
| `projects.json`                 | the last list that could be read, for a start without a network   |
| `<name>/facts.json`             | the last good version, and the deploy numbers that failed         |
| `<name>/compose.yaml`           | the Compose file of the version that runs                         |
| `<name>/check.yaml`             | the same for the check container                                  |
| `<name>/failed-<number>.txt`    | why that deploy failed, with its log and exit codes               |
| `list.git`, `<name>/deploy.git` | copies of the branches it reads, which it makes again when needed |
