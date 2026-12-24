# The deployer

Runs on the server and brings a new version of a project live: it pulls the image, checks it in a separate container, swaps it in through Compose, and watches it for a minute. A version that breaks makes place for the last good one. How and why is in [`docs/starter.md`](../docs/starter.md), under "The deploy".

So far it is one function, `deploy` in `src/deploy.ts`, that handles one deploy. Nothing calls it yet.

```sh
pnpm verify      # formatting, types and the tests
pnpm run format  # fixes the formatting
```

The tests need Docker and take about two and a half minutes, because a good version is watched for its full minute. They start their own registry and use the ports 2180 to 2191. Everything they make is called `deployer-test-…` and is removed afterwards.

In its state directory it keeps a folder per project:

| File                  | Holds                                                     |
| --------------------- | --------------------------------------------------------- |
| `facts.json`          | the last good version, and the deploy numbers that failed |
| `compose.yaml`        | the Compose file of the version that runs                 |
| `check.yaml`          | the same for the check container                          |
| `failed-<number>.txt` | why that deploy failed, with its log and exit codes       |
