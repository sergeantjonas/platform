# The updates

Opens the pull requests with new versions, in this repo and in every project where the GitHub App `vyoh-updates` is installed, and judges whether one may be merged. What is updated, and what the App may do, is in [`docs/updates.md`](../docs/updates.md).

| File                                              | Holds                                                                     |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| `config.ts`                                       | what Renovate looks for, and how it puts that in pull requests            |
| `fit-drizzle.ts`                                  | gives a project the Drizzle that belongs to a new version of our packages |
| `Dockerfile`                                      | the version of Renovate, with both files                                  |
| [`updates.yml`](../.github/workflows/updates.yml) | runs it, early in the morning, from Monday to Friday                      |
| `plan.ts`, `lib/plan.ts`                          | says which jobs go on, so that a day has one planned run                  |
| `report.ts`, `lib/report.ts`                      | tells pulse how the run went, and when the next one is late               |
| `judge.ts`, `lib/`                                | the command that judges a pull request                                    |
| `node.ts`, `lib/node.ts`                          | says which projects run a Node with a known security fault                |

```sh
pnpm verify  # the types, the programs, and whether Renovate accepts the settings; needs Docker
```

## A run by hand

```sh
gh workflow run updates.yml                       # as in the morning, also when that run was there
gh workflow run updates.yml --field early=weekly  # also what waits for Monday
gh workflow run updates.yml --field early=monthly # also the lockfile, made from nothing
```

- **A security problem in a library that comes with another one:** use `early=monthly`. Renovate only raises what a `package.json` names.
- **To try something,** push a branch to a project, for example with older versions, and add `--field early=weekly --field branch=<name>`. The pull requests then go to that branch, from branches that start with `updates-try/`. Every other repo is left alone. The settings always come from `main`. Close those pull requests and remove both kinds of branches afterwards.
- **To see more of what Renovate does,** repeat the run on GitHub with "Enable debug logging".

## When pulse says that the bot failed or did not run

The last job, `report`, tells [pulse](https://github.com/sergeantjonas/pulse) how each run went, and by when the next one has to be heard: 8:17 in the morning, from Monday to Friday. Pulse tells it on Discord, between 9 and 21 h. What starts the bot is in [`docs/updates.md`](../docs/updates.md#what-starts-it).

- **It failed:** the message names the jobs. GitHub also mailed. When the cause is gone, repeat the run on GitHub or start one by hand, as above. The message then changes to "Solved".
- **It did not run:** start it by hand, and look at the runs of that morning. When there was none, look why the timer did not start it, with the command in the README of `infra`. With `Bad credentials` the token is over. A run that was stopped, or that ran out of time, counts as none.
- **Only the job `report` is red:** pulse did not take it three times in a row. The log says why. When it does not know the key, make a new one. This keeps it at GitHub and shows only the hash, which goes in `src/server/lists.ts` of the pulse repo, as that of `update-bot`:

  ```sh
  k=$(openssl rand -hex 32); printf %s "$k" | gh secret set PULSE_KEY --repo sergeantjonas/platform --env updates && printf %s "$k" | shasum -a 256; unset k
  ```

Until it is removed, the check `update bot` at healthchecks.io hears of each run too, and mails when none came by 8:17. Its address is the secret `UPDATES_CHECK`.

## When the job `node` is red

Its answer is on the page of the run on GitHub. How it finds out is in [`docs/updates.md`](../docs/updates.md#the-bot).

- **A project needs another Node:** the same run opened a pull request for it. `pnpm judge` says no until that Node is three days old. Until then it is up to you: merge it when that is the only ✗.
- **A post names no version with a fix:** read it. When no project needs anything, add the last part of its address to `READ` in `lib/node.ts`. That is for good, so when the fix is still to come, wait with it until the projects have that version.
- **A source cannot be read:** start the run again. When nodejs.org changed its form, `lib/node.ts` has to follow.

## Judging a pull request

```sh
pnpm judge           # in the root of this repo: every open pull request of the bot
pnpm judge hello 20  # this one, before you merge it
```

It checks every rule of [What merges by itself](../docs/updates.md#what-merges-by-itself), and changes nothing. It uses the sign-in of `gh`. The answer is about the one commit that it names, and with a yes it prints the line that merges exactly that commit. Run it again after a push.

- **A no is not a red light.** It says what a person has to look at: a large version, for example, or a Dockerfile in `platform`, where the answer is always no.
- **"It is not what pnpm makes from main and the new versions":** the lockfile has something in it that does not follow from the new versions. Do not merge it. When the libraries look right, a version may have become a day old in the minute between the bot and `verify`. Close it then, and let the bot make a new one.
- **A pull request to another branch than `main`,** from a try as above, needs `--against <branch>`. The settings of that branch are used, so name only one of your own.

`lib/lockfile.ts` starts npm and pnpm, but no code of a library, and needs no key. All other files start only git, and `gh` to ask GitHub, because step 7 runs them beside the key that merges.

### Agreeing with a yes

`updates.yml` runs `pnpm judge` for every open pull request, right before the bot starts. The answers are on the page of the run on GitHub, under the job `judge`: `gh run list --workflow updates.yml`, and then `gh run view <id> --web`. A no does not make the run red. Only a fault in the command does, and the bot still runs then. It looks only at public repos, because it has no key.

- **You agree with a yes:** merge with the line that `pnpm judge` prints. It puts "pnpm judge said yes" in the commit.
- **You do not agree:** do not merge, and say why in a comment on the pull request.

This counts how often you agreed, in a clone of a project with the newest `main`:

```sh
git log --oneline --grep "pnpm judge said yes" origin/main
```

A merge with the button on GitHub counts too, but this does not find it. The run of that morning shows the yes.

## Pull requests

- **To leave out a library that breaks a check,** add a rule for it to `config.ts` with `enabled: false`, and say why.
- **A pull request that is closed without a merge** does not come back for that version. One with several updates does come back, in a later run. The branch goes by hand.
- **After someone pushes to a branch of the bot,** the bot leaves that branch alone.

## The key of the App

The App's private key is the secret `UPDATES_KEY`, in the environment `updates`, which is open to `main` only. When that environment is ever gone, make it again with that limit before the next run, because GitHub would make one that every branch can use. When the key is lost or stolen, make a new one on the page of the App, under Settings, Developer settings, GitHub Apps. Put it in place with the line below, and delete the old key on that page.

```sh
gh secret set UPDATES_KEY --repo sergeantjonas/platform --env updates < key.pem
```
