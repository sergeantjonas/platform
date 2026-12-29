# Updates

**Status:** Agreed on 2026-12-27, and being built. Steps 1 to 6 of the build steps at the end are done. `hello` runs on version 0.4.0 of the packages and deploys with a key of its own. `hello` and `platform` have the new rules, and get their updates from the bot. Until step 7 is done, someone runs `pnpm judge` for each pull request and merges it by hand. The run in the morning judges them too, as a dry run.

New versions of our own packages, of libraries, of Node and of pnpm reach every project as pull requests. Small ones merge by themselves when all checks are green, and are live a few minutes later. Large ones wait for us, and so does everything in `platform`.

Renovate opens the pull requests. It runs in GitHub Actions in the `platform` repo, as a GitHub App of our own. GitHub does not let it merge, write to `deploy` or write a new workflow. A small program of our own, with a second App, does the merging.

How a project is made, checked and deployed is in [`starter.md`](starter.md), and what a database adds in [`database.md`](database.md). The trials below ran on 2026-12-26 and 27, in the throwaway repos `rules-trial` and `guards-trial`, and in copies on the laptop, with Renovate 45.55.0.

## What is updated, and how

| What | In `platform` | In a project |
|---|---|---|
| `@vyoh/platform`, `@vyoh/server`, `@vyoh/ui` | version raised by hand, approved on npm | one pull request: `hello` at once, the others a day later |
| `@vyoh/create` | the same | nothing: it runs once |
| Drizzle | a pull request of its own | in the pull request of our own packages |
| Other libraries | a pull request a week | a pull request a week |
| Libraries that come with other libraries | a pull request a month that makes the lockfile from nothing | the same, and it waits for us |
| Node and pnpm | a pull request a week, for the repo and the template together. A security fix of Node comes at once | the same |
| The pinned GitHub Actions | a pull request a quarter from Dependabot | by hand, with `pipeline.yml` |
| The Postgres image, within 18 | a pull request | nothing: it comes with a new deployer and our packages |
| Docker's command in the deployer's image, and Renovate itself | a pull request | nothing |
| Keycloak, and the tool that brings in its settings | a pull request for each | nothing |
| oauth2-proxy, which is the gate | a pull request | nothing |
| The images for logs and numbers, and Grafana's plugin | a pull request for each. Then the new digest in `infra` by hand | nothing |
| The deployer's image | uploaded after every merge | by hand in `infra`, as now |

- **Three days.** Renovate proposes a version three days after its release, because an author can withdraw it from npm in that time. The same goes for Docker images, and for Renovate itself. The gate's is the exception: it is only on quay.io, which gives no release dates, and Renovate then waits forever without a word (tried with 7.15.5). So its pull request comes at once, and says to look at the date first. Our own packages skip the wait: the owner has approved them. A pull request for a known security problem comes at once, from GitHub's alerts or for Node from a check of our own, but until the version is three days old it waits for us.
- **One day is the floor.** pnpm refuses a younger version in `verify`, whoever put it in the lockfile. With the limit set to 30 days, it refused 95 entries of `hello` in 0.9 seconds. So a security fix can wait up to a day too. Libraries that come with other libraries only have this one day. For a security problem in one of those, someone starts the monthly pull request early.
- **Once a week, together.** All small library updates of a project are one pull request. When one of them breaks a check, the rest waits until someone leaves that one out in the settings. Each large version is a pull request of its own, and so is a new middle number below 1.0. Libraries that belong together, such as `react` and `react-dom`, share one.
- **Ranges are raised in `package.json` too.** `@vyoh/server` and `@vyoh/platform` name their libraries as `^1.2.0`. Renovate would by default change only the lockfile there, and such a change cannot be made again from `package.json` (see "Who may do what").
- **`overrides` stay as they are.** In `pnpm-workspace.yaml` a project can force a library of another library to a safe version. The bot leaves those alone, because someone wrote each with a reason, and a pull request that changes that file is always judged with a no. A project has one only for a library that runs live and has no other fix, and the comment beside it says when it can go. It is raised by hand. GitHub's alerts still tell when one is too low, but the bot opens no pull request for that alert. Every other repair comes from the bot and the monthly lockfile.
- **Drizzle follows its tag `rc`.** Without that, Renovate proposed `1.0.0-rc.5-ab785fc`, a test build, as an update of rc.6.
- **Postgres stays within 18.** Another major version is a job of its own (see [`database.md`](database.md), "Later"). The pull request says that the deployer in `infra` has to be updated after the merge.

**`infra` gets no bot.** It is a private repo, and GitHub's free plan has no branch rules there. A bot that can write in it could change the server's list, which the server follows by itself.

## Who may do what

Without new rules, every sign-in that can write to a project can also write to its `deploy` branch, and can merge anything green. `verify` is no protection against such a sign-in: it runs the script that `package.json` in the pull request names.

Two new rulesets change that. They stand beside the rulesets `main` and `deploy`, which have no exceptions. So a red pull request stays blocked for everyone, the owner included.

| Ruleset | Forbids | Except for |
|---|---|---|
| `main-writers` | every change of `main`, also by merging | the owner, and later the App that merges |
| `deploy-writers` | making or changing `deploy` | the owner, and the project's deploy key |

In the trial GitHub's own token stood in for the bot first, and on 2026-12-27 the App `vyoh-updates` itself did the same, with the rights below. Both ended the same way:

| Attempt | Result |
|---|---|
| Push to the protected branch, move it or write a file on it through the API | refused |
| Push to `main`, or write a file on it through the API | refused |
| Merge a green pull request, with `gh` and through the API | refused |
| Push a branch with a workflow that the repo does not have yet, or that only the history has | refused |
| Push a branch with a changed workflow that another branch has already | allowed |
| Push any other branch and open a pull request | allowed |
| Merge a red pull request, as the App or as the owner, also with a green `verify` that was made by hand | refused |
| Merge a green pull request as the owner | allowed |

**A workflow is only refused when it is new.** GitHub's documentation says so too: the same file, with the same content, may be pushed again when another branch of the repo has it. So the bot can only bring back a version that some branch still has, and a branch has to go after its merge. GitHub does that by itself, with the setting "Automatically delete head branches". `launch` switches it on, and `platform` got it by hand. The branch of a pull request that is closed without a merge always goes by hand. Whether GitHub also counts a file from a fork's pull request is not tested. If it does, a stolen token could push a workflow that overwrites the tag of an image. It still could not write `main` or `deploy`, or read a key.

The exception has to be of the kind `exempt`. With `always`, GitHub shows every pull request of the owner as blocked, and `gh pr merge` refuses it.

**The pipeline gets a key of its own for `deploy`.** GitHub's own token cannot be an exception in a personal account ("must be part of the ruleset source or owner organization"). So `launch` makes a deploy key for each project and puts it in an environment that GitHub opens to `main` only, like the one for npm. In the trial the key could write the branch, but could not force it back or write to `main`. A workflow on another branch did not get the key. After this, no job in a project needs GitHub's token with the right to write files.

This key stays valid until someone removes it, where GitHub's own token ends with its job. So nothing that the bot updates runs beside it, in the whole job, because every step of a job can get at its secrets. The job uses Node and npm as they are on GitHub's machine. It fetches our own package from npm, in the version that `main` names, and loads nothing else. A test runs that job from the template, and one with a library that slipped in, which stops before the key is used.

**The image that goes live is the one that was tested.** A tag can be overwritten by anyone who may upload images. So the job that uploads the image hands its digest to the `deploy` job, as a variable and never as part of a command. That job refuses anything that is not a digest. When none is given, a commit that was deployed before keeps the digest from the history of `deploy`. Three deploys by hand still go by the tag, because nothing else knows the image: the first one of `launch`, `--release`, and going back to a commit that was never deployed. As long as nobody can start another workflow, only the pipeline on `main` uploads images, so that is accepted.

GitHub knows an exception for deploy keys, and not for one of them. So it holds for every deploy key of the repo that can write, and a project should have only this one. `launch` names any other.

A key that `gh` added disappears when the sign-in of `gh` is withdrawn. Deploys then fail, and the sites keep running. `launch` puts a new key in place when it runs again.

**The bot's App, `vyoh-updates`,** has these rights, and is installed only on `platform` and the projects:

| Right | For |
|---|---|
| Contents, write | its branches |
| Pull requests, write | opening and closing them |
| Commit statuses, write | the mark that a version is old enough |
| Dependabot alerts, read | security fixes |

It has no right to workflows, settings, secrets, packages or GitHub Actions. Its private key is in an environment of `platform` that is open to `main` only. The workflow makes a token from it that is valid for an hour, and Renovate gets only that token.

**What a stolen token of the bot can still do:** push branches, also to an open pull request of ours, and open or close pull requests. It can also hide another library in a lockfile. In a trial, a lockfile with `left-pad` in the place of `fastify-plugin` passed pnpm's own check, and in a real one nobody would see it.

So before a merge, the lockfile of every pull request of the bot is made again, from the one on `main` and the `package.json` of the pull request. For the monthly pull request it is made from nothing. Both have to be the same to the last byte. In the trial they were for the four small updates of Renovate, and they were not for the lockfile with `left-pad`. It is made with the pnpm that `main` names, and not the one that the pull request brings. A version that came out later does not count: pnpm is told to look only at what was old enough when the first `verify` of that commit began. GitHub sets that time. The time of a commit is set by whoever pushes it, and an old one would bring back old libraries.

**From version 12 on, pnpm writes itself in the lockfile too,** in a block at the start with its own packages and their checksums. When a pull request leaves pnpm as it is, that block comes from `main`, and is compared like the rest. A new pnpm writes a new block, and only that new one can. It comes with the pull request, so it is not started before the merge. Our own code writes the block instead, from what npm says about that version, and it has to be the same to the last byte too. It was for 12.30.1, also from one pnpm 12 to the next, in pull requests of the bot (2026-12-27). When pnpm changes how the block looks, its update waits for us.

pnpm itself refuses a wrong checksum in that block. It does not notice a wrong one in `packageManager`, so the comparison looks that up at npm (tried with 11.29.1 and 12.30.1). When an older pnpm than 11.29 wrote the block, such as the 11.1.1 on the laptop, it has one package more. That does no harm, and the next new pnpm of the bot removes it.

## The bot

Everything is in a folder `updates/` of `platform`, with the workflow `updates.yml`. A project has no file for it. Which projects take part follows from where the App is installed, which is one click per project on GitHub's website. `launch` prints the link.

It runs from Monday to Thursday, at 5:17 in the morning (see [What starts it](#what-starts-it)). Nothing goes live by itself just before or in a weekend. What comes once a week is opened on Monday, and what comes once a month on the first Monday. On the other days the bot brings its open pull requests up to date with `main`, and with versions that became old enough. The first run, with five pull requests in two repos, took three minutes.

On a Friday only the check of Node below runs, and Renovate too when that finds a project that is behind. So a fix that came out on a Thursday does not wait for Monday.

Someone can also start it by hand, and can then have what is weekly or monthly at once. How is in the [README of `updates/`](../updates/README.md).

**Renovate runs in a container,** on GitHub's machine. The step before it makes the token from the App's private key, and only the token goes in. The token gets the four rights above by name, also when the App ever has more.

**After a new version of our packages,** Renovate runs one small script of ours. It reads from npm which Drizzle the new `@vyoh/server` asks for, writes that in `package.json`, and updates the lockfile. In the trial, with a stand-in for that script, one pull request held the new versions of both packages, `drizzle-orm`, `drizzle-kit` and the lockfile. Renovate runs no other command of ours.

**No library of a project runs beside the token.** Renovate only works out the lockfile, with the pnpm that the project names. That pnpm and its Node could read the token, as Renovate itself can. That is why the bot does not write `contract.json`: that starts the project's app, with everything it loads.

Renovate itself is about a thousand packages of others, so its version is pinned by digest, and a new one waits for us. That pin is in `updates/Dockerfile`, because the bot could not propose it in a workflow. `verify` checks that the version in it accepts our settings.

**A Node with a known security fault makes the run red,** and GitHub then mails the owner. GitHub's alerts cover libraries and not Node, so the first job, `node`, compares the Node of every project where the App is installed with the newest security fix of its line, such as 26. It names the project, its version, the version that it needs, and where nodejs.org says so. Renovate gets that list, and opens a pull request for exactly that version in the same run, without waiting for Monday or for three days.

- **It reads two sources,** because neither has every fix. In [the list of versions](https://nodejs.org/dist/index.json) most of them are marked, but 26.15.1 was not, which repaired a critical fault in `JSON.parse` (CVE-2026-143945). [The posts about faults](https://nodejs.org/en/feed/vulnerability.xml) name the versions with the fix, but three of 2024 did not. Node's own list of faults for programs, in `nodejs/security-wg`, was two months behind on 2026-12-27.
- **What cannot be read is red too:** a source that is down or looks different, a project without an exact Node, and a post that names no version from around its own date. Two or three posts a year are like that, and someone then reads them (see the [README of `updates/`](../updates/README.md)). Node announces most fixes about a week before they are there. Such a post is only shown. It is red when the fix is there and it still names no version, or after two weeks.
- **From Monday to Friday is enough.** Of the 25 posts about fixes from 2022 to 2026, five came on a Thursday, two on a Friday and none in a weekend. A fix of a Friday is found on Monday.
- **It does not notice a line that gets no fixes any more.** Node 26 gets them until April 2029.
- **It has a token of its own,** which can only read, and loads no library. For pulse it is a part of the bot's run: when that failed, pulse says so.

### What starts it

GitHub leaves out most planned runs of this account: of an hourly one, 1 to 6 a day came from 22 November to 27 December 2026, and the first one of the bot did not come at all. So GitHub's own schedule is only the second clock.

1. **A timer on argus,** at 5:17 from Monday to Friday, after the backups of the night. When argus was down at that time, it starts the bot once argus is back. It is the role `clock` in `infra`.
2. **GitHub's schedule,** every hour from 6:47 to 11:47, because one time would mostly be left out.

The first job, `plan`, looks whether the planned run of that day was there already, and then ends the run. So a day gets one run, however often it is started. A run that failed counts, because GitHub mails about it. One that was stopped does not. `plan` also keeps a Friday to the check of Node, and a start that comes in a weekend to nothing. A run by hand always goes on, and so does one that someone repeats on GitHub.

**When a run failed, or none was heard of by 8:17, pulse says so** on Discord, from 9 on. The last job, `report`, tells pulse how the run went and when the next one has to be heard. A run by hand counts too, so a good one closes what an earlier one left open. On a Friday that is also so when only the check of Node ran: Renovate, when it still fails, says so again on Monday. A start that only finds the run of that day tells nothing. Neither does a run that was stopped or ran out of time, so pulse calls that one late.

**The timer's key** is a token of the owner that may only do something with the Actions of `platform`. GitHub has no right for one workflow. Whoever has it can start the bot, stop or repeat runs, switch workflows off and remove their logs. They cannot write code, merge, or read a secret. It is a token and not a key of an App, because GitHub mails about a red run to whoever started it.

**The GitHub Actions,** of `platform` and of the template, come from Dependabot, in `platform` only, once a quarter. It is part of GitHub, so there is no key of ours to steal. For everything else it falls short: it does not raise the Node version of `devEngines`, pnpm or the Postgres image, and cannot run our script.

## `pnpm platform update`

This command makes a project fit the version of `@vyoh/platform` that is installed. It is for the laptop, and writes:

1. `.github/workflows/pipeline.yml`, from the installed package. The template stays the source, and the build of `@vyoh/platform` copies it.
2. The versions of `drizzle-orm` and `drizzle-kit`, in a project with a database, and the lockfile. Both get the version that the installed `@vyoh/server` asks for of `drizzle-orm`, because Drizzle releases the two together.
3. `contract.json`, and the types of the contracts that the project took over.

It never touches a migration or `schema.ts`. A renamed field in `platform.jsonc` will be its work too, once there is one.

`verify` starts with a check of the first two in every project, because another Drizzle can break the types without saying why. It already checks the third. When one does not fit, it says so and names the command. So nobody can edit the pipeline of one project without noticing.

**Someone who takes the new packages and forgets the command** has a red pull request when the pipeline or Drizzle changed between the two versions. When neither did, nothing is missing, and it is green. A project that stays on its old version is checked by that version, and notices nothing. Version 0.3.0 and older have no such check. Someone who raises only one of our packages is stopped by the same check, and the command does not choose between them. That works once `@vyoh/platform` is newer than 0.4.0. Until then only pnpm warns.

**By hand, in every project,** is therefore a release that changes `pipeline.yml` or what `/health` answers. The bot's pull request is then red. Someone runs the command on its branch and pushes. For the Actions that is about four times a year. The README and `AGENTS.md` of a project came from the template once and are its own since then, so the command leaves them alone. When a release changes a command or a check, someone corrects them too, and no check notices when that is forgotten.

## What merges by itself

Beside the check of Node, and the first and the last job, `updates.yml` has two jobs now: a dry run, which judges every open pull request by all rules and merges nothing, and then Renovate. With step 7 these become three, one after the other:

1. **Compare,** without any key. It makes the lockfile of each open pull request of the bot again, and says for each commit whether it is the same.
2. **Merge,** with the key of `vyoh-merge`, in an environment of its own. That App may write files and pull requests, and read the results of checks. The job runs only Node and our own files. It checks all other rules itself, and takes nothing else from the first job. It merges exactly the commit that it looked at.
3. **Renovate.** It also runs when a merge failed, so the other projects still get their updates.

So a pull request is open for at least a night. It merges by itself when all of this is true:

1. `vyoh-updates` opened it, to `main`, and made the one commit in it. GitHub signed that commit, because anyone who pushes can write the name of the bot on one.
2. `verify` is green for its newest commit, and the branch has the newest `main`. The pull request never went to another branch, because `verify` does not run again when that changes.
3. Only `package.json` and `pnpm-lock.yaml` changed. In a repo with several packages, that is the `package.json` of every package, and not only the one in the root.
4. In each `package.json` only these changed: versions of libraries that were there already, `packageManager`, and the version in `devEngines.runtime`. Each is one exact version.
5. Each new version is higher, within the same large version, and at least three days old. Below 1.0, a new middle number counts as large. A test version, such as `2.0.0-beta.1`, waits for us.
6. The lockfile is the same when it is made again. Otherwise the pull request waits for us.
7. The newest run on `main` is green, and `deploy.json` has no hold.

Our own packages may go to any higher version, at once. Drizzle may only change together with them, to the version that they ask for. In every project except `hello`, the new version must also be live in `hello`.

One pull request per project merges in a run, and the job then waits for the run on `main`. When that fails, `updates.yml` fails too, and GitHub mails the owner. Without this nobody would hear of it: GitHub mails whoever started a run, and here that is an App. Nothing else merges in that project until `main` is green again.

**Nothing merges by itself in `platform`.** What is merged there builds the next release, and that reaches every project without a wait. The monthly pull request of a project waits too: it can change hundreds of libraries that are only a day old.

Until this program exists, the owner or Claude merges. All of these rules are one command, `pnpm judge hello 20`, which is in the [README of `updates/`](../updates/README.md). It judges one commit, names it, and says for each rule what is wrong. What it cannot find out counts as wrong. So a merge by hand has the same check, also in `platform`.

**Engram and vyoh.gg take part before they move to the platform.** Until then they are deployed by hand. Each has a pipeline of its own that is called `pipeline.yml` and has a job `verify`, so the command judges them by the same rules. Only a hold on deploys cannot be found out, because they have no `deploy` branch. So the answer there is always no, and when that is the only thing it says is wrong, whoever merges can take it as a yes. The bot does not touch Engram's Drizzle.

**What the command cannot catch:**

- **A bad version that follows the rules.** Whoever has the bot's token can choose which new version a pull request brings, also one with a known fault, as long as it is higher and three days old. Of our own packages it can be any higher version, and at once, but the owner approved each of those on npm. What npm, nodejs.org and GitHub say themselves is taken as it is.
- **A new library that another one asks for.** When it really belongs to the new version, the lockfile is the same. It is at least a day old, and not three.
- **A pull request that waited.** Its lockfile is made as of its first `verify`, so its libraries can be weeks old. They are never older than those of `main`.
- **What moves after the answer,** except for the pull request's own commit, which is in the line for the merge. `main` can get a new commit, and GitHub merges a branch that is behind, because the rule on `main` does not ask for the newest one. The pull request can also be sent to another branch.
- **An update that is held back.** With the token someone can close pull requests. Without any key, someone can open one from a fork with the same commit a hundred times, and the answer is then no.

## A project with a database

**A new Drizzle never comes with a migration.** The check on migrations reads the previous version's `schema.ts` only when a pull request has a new migration. The pull request of our packages has none, so it passes even when the new Drizzle cannot read the old file.

- When the project's own `schema.ts` has to change for the new Drizzle, `verify` is red. Someone changes it on the bot's branch, still without a migration.
- A pull request with a migration waits until the version with the new Drizzle is live. Before that, the check may not be able to read the live version.
- Going back by hand to a commit from before the new Drizzle can be refused for the same reason. `--anyway` then goes back without asking.
- `verify` always starts with an empty database. So the first time that a new Drizzle finds migrations of an old one is on the server, in `hello`. The dump from before that deploy is the way back.

**A new Postgres 18** reaches a project at its first deploy after the deployer on the server was updated.

## What can go wrong

| What | What stops it |
|---|---|
| The bot's token is stolen | It cannot merge, write to `deploy` or write a new workflow. A library that it hides in a lockfile shows when that is made again |
| A bad version of a library | Three days of waiting, `verify`, the check of the new container on the server, and the previous version that comes back. A version that behaves well in all of these goes live |
| Node has a security fault | The run is red within a day, and on Monday after a weekend. The pull request with the fix is there after the same run |
| A bad release of our own | `hello` gets it first, and the others only once it is live there |
| Two updates that only fail together | A branch must have the newest `main` before it is merged, and one is merged at a time |
| A merged update fails on the server | The previous version comes back, a mail goes out, and no other update follows. `main` still has the update, so someone reverts it before the next merge |
| A project's deploy key is stolen | It can bring any image live, and start a workflow that uploads one. So no code of others runs beside it, and only `main` can read it. Removing the key on GitHub ends it |
| The private key of `vyoh-merge` is stolen | Nothing in GitHub's rules: whoever has it can bring a version live. So no code of others runs beside it, and only `main` of `platform` can read it |
| The bot stops running | Pulse says so when no run was heard of by 8:17, whatever the reason is: argus is down, the timer's token ended, or GitHub is |
| The timer's token is stolen | It can stop the bot, and then pulse says that no run came. It can write no code and read no secret. Removing it on GitHub ends it |

## Build steps

Each step fits one session. Changing settings on GitHub waits for a yes from the owner, who also makes the second App.

1. **`platform deploy` with a key of its own.** Done on 2026-12-27. It signs in with the key and loads nothing of others. The digest comes from the job that uploaded the image or from the history of `deploy`, and from the tag only in the three cases above. The template's pipeline uses the environment. Done when the tests cover a deploy with a key, a digest that is none, a tag that was overwritten, and a library that slips in beside the key.
2. **`launch` makes the guards.** Done on 2026-12-27, with version 0.3.0. The key, the environment that is open to `main` only, also when GitHub made it already, and the two rulesets. It sets the rule on `deploy` only when the pipeline on GitHub uses the key, because every deploy would fail otherwise. The packages are released with it. Done when a second run changes nothing and puts back a key that was removed. That was tried in `rules-trial` on 2026-12-27: GitHub had made the environment open to every branch, `launch` closed it, and the deploy job wrote to `deploy` with the new key while the rule was on. After the key was removed, the next run put one back that worked too.
3. **`hello` and `platform` get the guards.** Done on 2026-12-27. The 45 old branches of both repos went first, because the bot could have brought back the workflow of each (see Who may do what). `platform` got the rule on `main` with `gh`, because `launch` does not run there. In `hello`, `launch` ran from the branch with 0.3.0, so the key was there before the merge, and once more after it for the rule on `deploy`.

   - **In `hello`,** the merge went live with the key, as deploy 15 ([the run](https://github.com/sergeantjonas/hello/actions/runs/52108869161)). The site was away for about a second, in the swap, as at every deploy. The rule on `deploy` came right after it. With that rule on, going back to an earlier commit and `--release` still worked from the laptop, as deploys 16 and 17.
   - **In the throwaway project `guards-trial`,** which went through the two runs of a new project, a merge went live with the key while the rule on `deploy` was on. GitHub's own token had the right to write, and could push another branch. It was refused on `main` and on `deploy`, with a push, by moving the branch and by writing a file through the API, and it could not merge a green pull request. A job that asked for the key was refused before it started, on another branch and in a pull request. Without the environment, the key was empty.
4. **`pnpm platform update`** and its check in `verify`, with a release that `hello` takes over through the command. Done on 2026-12-27, with version 0.4.0. In the same release, `launch` also switches on that GitHub deletes a branch after its merge. Done when a changed line in `pipeline.yml` and a Drizzle that does not fit each make `verify` red, and the command makes it green again. A test has a pull request with a Drizzle that cannot read the old `schema.ts`: it passes without a migration and is refused with one. A run of `launch` on a project without that setting switches it on, and the next run changes nothing.

   - **In `hello`,** `verify` stopped at its first check once the two versions were raised, and named the command. The command wrote the pipeline, `verify` was green, and the merge went live as deploy 18 ([the run](https://github.com/sergeantjonas/hello/actions/runs/52123087179)). Drizzle stayed the same in this release, so only the tests show what the check and the command do with it.
   - **In `rules-trial`,** `launch` switched the setting on, and a later run found nothing to change. A run within a few seconds of the first one switched it on once more, which does no harm. After such a change GitHub still gives the old value for about 11 seconds (9 of the 10 times that this was measured).
5. **The bot.** Done on 2026-12-27. The App is installed on `platform` and `hello`, and its key is in the environment `updates`, open to `main` only. `updates.yml` runs with the settings and the script, and Dependabot looks after the Actions. Done when `hello` gets a pull request for a release of our packages, for libraries and for Node, each with only the changes above, and `verify` runs on them without a click. An older Postgres and Drizzle in a branch of `platform` are found, and a test build of Drizzle is not. The case of a fork was not tried, because the owner has no second account.

   - **On a branch of `hello` that was one version behind,** the bot opened five pull requests: our packages with Drizzle, the small libraries, Node, pnpm 12, and the monthly one. Each changed only `package.json` and the lockfile, the monthly one only the lockfile, and had one commit, signed as the App's. `verify` started without a click and was green on all five. Except for pnpm 12, each lockfile was the same when it was made again. The pull requests and their branches are gone again.
   - **The first run on `main`** opened two pull requests in `hello` and three in `platform`. The small libraries were merged in both, and went live in `hello` as deploy 19 ([the run](https://github.com/sergeantjonas/hello/actions/runs/52134578819)).
   - **The older Postgres and Drizzle** were in a copy of `platform` on the laptop, where Renovate only looks and opens nothing. From rc.5 it proposed rc.6, and not the test build of rc.5, which npm counts as newer than both.
6. **The command that judges a pull request,** with all rules above, and a way to compare the lockfile from pnpm 12 on. Done on 2026-12-27, as `pnpm judge` in `updates/`. Done when the tests refuse one pull request for each rule, the lockfile with `left-pad` and one with an old date, and the command agrees with a pull request of the bot in `hello`.

   - **On the ten pull requests of the first day,** every lockfile is the same when it is made again, also the three with pnpm 12 that did not pass by hand. It says no to all ten, because by now each is merged, closed, behind `main`, or a large version.
   - **On two new ones in `hello`** ([the libraries](https://github.com/sergeantjonas/hello/pull/23), and [Node with pnpm 12.30.0 to 12.30.1](https://github.com/sergeantjonas/hello/pull/24)), every rule held but one: they went to a branch for the trial, and not to `main`.
   - **A pull request that tries to get past it** ([the trial](https://github.com/sergeantjonas/hello/pull/22)) had two commits with the name of the bot, one pushed and one made through GitHub's API. GitHub signed neither. Its `verify` was green for another branch, and stayed green after it was moved to `main`. GitHub would have let the owner merge it. The command refuses it for both.
7. **Merging by itself.** This can be built when all three are true:

   - `pnpm judge` said yes to about five real pull requests of the bot, and the owner agreed each time.
   - One of those was a release of our own packages.
   - There is a second project that benefits.

   Since 2026-12-27 `updates.yml` therefore judges every open pull request before the bot starts, as a dry run that merges nothing. How the owner agrees, and how that is counted, is in the [README of `updates/`](../updates/README.md#agreeing-with-a-yes).

   It brings the second App, the two other jobs, and `launch` that adds the App to rulesets that exist already. GitHub's rule on `main` then also has to ask for the newest `main`, so that nothing is merged when `main` moves after the check. Done when a small update of `hello` goes live without anyone, and a branch that changes between the check and the merge is not merged. A deploy that is made to fail sends a mail and stops the next merge.

**An App can be the exception that step 7 needs.** That was tried on 2026-12-27, with `vyoh-updates` as an exception in `main-writers` for a moment. It could merge a green pull request, and only with the commit that was its newest. A red one and a push to `main` were still refused. `verify` ran on its pull request without a click, and the merge started the run on `main`.

`starter.md` and `database.md` change with the steps: "The pipeline" and "The deploy" where they say that GitHub's token is enough, the first run of `launch`, "Later", and the last paragraph of "Build steps" in `database.md`.

## Later

| What | When |
|---|---|
| A job without any key prepares `contract.json` and the bot adds it | when running the command in every project becomes a chore |
| Updates in `infra`: the deployer's image, Docker and Ansible | when it can have branch rules, or the console keeps the list |
| A page that shows which project runs which version | in the console, once the reports to pulse name the versions |
