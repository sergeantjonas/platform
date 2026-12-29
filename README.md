# platform

What every project on `vyoh.gg` shares. How it fits together, and what comes later, is in [`docs/starter.md`](docs/starter.md). How databases work is in [`docs/database.md`](docs/database.md), and how new versions reach every project in [`docs/updates.md`](docs/updates.md). The plan for pulse, which tells the owner when something fails, is in [`docs/pulse.md`](docs/pulse.md).

| Folder                                     | Holds                                                              |
| ------------------------------------------ | ------------------------------------------------------------------ |
| [`packages/create/`](packages/create/)     | `@vyoh/create`, which makes a new project, and the template for it |
| [`packages/server/`](packages/server/)     | `@vyoh/server`, the Fastify server that every project runs on      |
| [`packages/platform/`](packages/platform/) | `@vyoh/platform`, which checks, builds and deploys every project   |
| [`packages/ui/`](packages/ui/)             | `@vyoh/ui`, the parts and looks that projects share                |
| [`deployer/`](deployer/)                   | runs on the server and keeps every project at the version it wants |
| [`keycloak/`](keycloak/)                   | the image for sign-in, which runs on `vyoh`                        |
| [`gate/`](gate/)                           | the image that asks who opens a project that is only for the owner |
| [`monitoring/`](monitoring/)               | collects logs and numbers of the servers, and shows them           |
| [`images/`](images/)                       | builds and uploads the images of the parts above that have one     |
| [`updates/`](updates/)                     | opens the pull requests with new versions, and judges each of them |

```sh
pnpm verify      # everything the pipeline checks; needs Docker, and takes about six minutes on a laptop
pnpm run format  # fixes the formatting
```

It is one pnpm workspace. The versions of Node, pnpm and the tools are in the `package.json` here, and only the template repeats them, because a project needs its own. A test keeps the two the same. pnpm downloads that Node by itself, so run everything through `pnpm`.

## A new version of the packages

The four carry one version number. Raise it in their `package.json` files, in the pull request that needs it, and squash that when merging: the pipeline looks at the last commit only. After the merge the pipeline offers them to npm, where they wait. Look at them and approve them, in a terminal in this repo:

```sh
pnpm login
pnpm stage list
pnpm stage approve
```

`approve` lets you choose, and asks for the second factor. What is approved can never be replaced. With a passkey, choose one package each time, because pnpm accepts the passkey for the first one it approves and wants a typed code for the next. If it asks for that code, stop it and run `approve` again for what is left. Approve `create` last: a project that it makes asks for the others in the same version.

On every pull request the job `offer` builds and packs all four as `release` would, and uploads nothing. So a package that cannot be built there shows before the merge. It cannot try the sign-in to npm, pnpm's own checks of the branch, or whether npm takes the version.

- **Nothing waits after a merge that raised the version:** the run of that merge failed before its job `release`. Repeat its failed jobs on GitHub. While `turn` still goes, `release` waits for an earlier merge. When a later version was offered already, do not repeat the older one, because npm would then give everyone the older as the newest: raise the version again.
- **`release` itself failed:** turn down what waits already with `pnpm stage reject`, because npm refuses a number that already waits. Then repeat the job. A fault in the code or the pipeline stays in a job that is repeated: repair it in a pull request that raises the version once more, and still turn down what waits, so that it never goes out alone.

npm accepts a version only from the job `release` on `main`, and only as an offer. Each package has these settings on npmjs.com, and a new package needs them too, after a first upload by hand. `pnpm publish --recursive`, on `main`, uploads only what npm does not have yet. npm then took five minutes to show the package, and named only a version `0.0.0-stage` until then (2026-12-28). Release a next version within two days, because the first of these settings expires when nothing used it:

- Trusted Publisher: GitHub Actions, `sergeantjonas`, `platform`, `pipeline.yml`, environment `npm`, and only `npm stage publish` allowed
- Publishing access: two-factor authentication, and no tokens

The environment `npm` is in the settings of this repo on GitHub, and is open to `main` only.
