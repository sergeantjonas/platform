# @vyoh/create

Makes a new project for `vyoh.gg`: a page, an API route, and the checks, the image and the pipeline that every project has. The reasons are in [`docs/starter.md`](https://github.com/sergeantjonas/platform/blob/main/docs/starter.md).

```sh
pnpm create @vyoh
```

It asks for a name, an address, one sentence about the project, and who it is for. Then it writes the project in a new folder with that name, installs it, runs `pnpm verify` and makes the first commit. Nothing leaves the machine: `pnpm platform launch` puts the project online, when it is time for that. It needs Docker, git, and Node 22 or newer. The project then gets a Node of its own.

An answer that is given as a flag is not asked. With these three it asks nothing, and the address is `<name>.vyoh.gg`. Without a terminal they are the least it needs:

```sh
pnpm create @vyoh --name reading-list --description "Keeps track of my books." --audience me
```

| Flag            | What                                                    |
| --------------- | ------------------------------------------------------- |
| `--name`        | a-z, 0-9 and dashes; also the name of the folder        |
| `--address`     | where it will be online; `<name>.vyoh.gg` when left out |
| `--description` | one sentence about the project                          |
| `--audience`    | `users`, or `me` for a personal tool                    |
| `--packages`    | a checkout of this repo, see below                      |

The rules for the name, the address and the audience are those of the project file, in `@vyoh/platform`.

## Before the packages are on npm

`--packages` packs `@vyoh/platform` and `@vyoh/server` from a checkout of this repo and puts both files in the project, which commits them:

```sh
pnpm --dir ~/dev/platform/packages/create run build
node ~/dev/platform/packages/create/dist/create/src/cli.js --packages ~/dev/platform
```

Each file has a part of its hash in its name, because pnpm does not notice one that changed and kept its name.

## The template

[`template/`](template/) holds the files of a project as they are, so the editor and Biome check them here. Do not run its scripts there: `pnpm run try` runs them in a project. The name is `project-name` there, and the sentence is "One sentence about the project." A file whose name starts with an underscore loses it in the project: npm would leave a `.gitignore` out of the package, and Biome and pnpm would take theirs as settings of this repo.

## Working on it

```sh
pnpm verify   # builds, checks the types, runs the tests, and then the line below
pnpm run try  # makes a project with the packages as they are here, which runs its checks
```

`try` packs this package as npm would get it, and removes the project afterwards. The pipeline runs it on every pull request.
