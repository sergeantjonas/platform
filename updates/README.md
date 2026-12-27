# The updates

Opens the pull requests with new versions, in this repo and in every project where the GitHub App `vyoh-updates` is installed. What is updated, and what the App may do, is in [`docs/updates.md`](../docs/updates.md).

| File                                              | Holds                                                                     |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| `config.ts`                                       | what Renovate looks for, and how it puts that in pull requests            |
| `fit-drizzle.ts`                                  | gives a project the Drizzle that belongs to a new version of our packages |
| `Dockerfile`                                      | the version of Renovate, with both files                                  |
| [`updates.yml`](../.github/workflows/updates.yml) | runs it, from Monday to Thursday early in the morning                     |

```sh
pnpm verify  # the types, the script, and whether Renovate accepts the settings; needs Docker
```

## A run by hand

```sh
gh workflow run updates.yml                       # as in the morning
gh workflow run updates.yml --field early=weekly  # also what waits for Monday
gh workflow run updates.yml --field early=monthly # also the lockfile, made from nothing
```

- **A security problem in a library that comes with another one:** use `early=monthly`. Renovate only raises what a `package.json` names.
- **To try something,** push a branch to a project, for example with older versions, and add `--field early=weekly --field branch=<name>`. The pull requests then go to that branch, from branches that start with `updates-try/`. Every other repo is left alone. The settings always come from `main`. Close those pull requests and remove both kinds of branches afterwards.
- **To see more of what Renovate does,** repeat the run on GitHub with "Enable debug logging".

## Pull requests

- **To leave out a library that breaks a check,** add a rule for it to `config.ts` with `enabled: false`, and say why.
- **A pull request that is closed without a merge** does not come back for that version. One with several updates does come back, in a later run. The branch goes by hand.
- **After someone pushes to a branch of the bot,** the bot leaves that branch alone.

## The key

The App's private key is the secret `UPDATES_KEY`, in the environment `updates`, which is open to `main` only. When that environment is ever gone, make it again with that limit before the next run, because GitHub would make one that every branch can use. When the key is lost or stolen, make a new one on the page of the App, under Settings, Developer settings, GitHub Apps. Put it in place with the line below, and delete the old key on that page.

```sh
gh secret set UPDATES_KEY --repo sergeantjonas/platform --env updates < key.pem
```
