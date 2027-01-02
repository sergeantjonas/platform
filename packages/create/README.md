# @vyoh/create

Makes a new project for `vyoh.gg`: a page, an API route, and the checks, the image and the pipeline that every project has. The reasons are in [`docs/starter.md`](https://github.com/sergeantjonas/platform/blob/main/docs/starter.md). It is made for my own projects: there is no license to use it, and no support.

```sh
pnpm create @vyoh
```

It asks for a name, an address, one sentence about the project, who it is for, whether it needs a database, and which look it starts with. When git has no mail address for a new project, for example because it picks one by the remote, it asks for that too, and keeps it in that project's own git settings. Then it writes the project in a new folder with that name, installs it, runs `pnpm verify` and makes the first commit. Nothing leaves the machine: `pnpm platform launch` puts the project online, when it is time for that. It needs Docker, git, and Node 22.2 or newer. The project then gets a Node of its own.

An answer that is given as a flag is not asked. With these three it asks nothing, the address is `<name>.vyoh.gg`, there is no database, and the look is neutral. Without a terminal they are the least it needs. When git has no mail address, `--email` belongs beside them in both cases:

```sh
pnpm create @vyoh --name reading-list --description "Keeps track of my books." --audience me
```

| Flag            | What                                                    |
| --------------- | ------------------------------------------------------- |
| `--name`        | a-z, 0-9 and dashes; also the name of the folder        |
| `--address`     | where it will be online; `<name>.vyoh.gg` when left out |
| `--description` | one sentence about the project                          |
| `--audience`    | `users`, or `me` for a personal tool                    |
| `--database`    | gives it a Postgres database; none when left out        |
| `--look`        | the look it starts with; `neutral` when left out        |
| `--email`       | for its commits; only needed when git has none          |
| `--packages`    | a checkout of this repo, see below                      |

The rules for the name, the address and the audience are those of the project file, in `@vyoh/platform`.

The project gets `@vyoh/platform`, `@vyoh/server` and `@vyoh/ui` from npm, in the version of this package.

pnpm waits a day before it installs a new version. A project skips that wait for these packages. On a machine that runs `pnpm create @vyoh` right after a release, pnpm's own settings have to do the same:

```sh
pnpm config set --location=global --json minimumReleaseAgeExclude '["@vyoh/*"]'
```

`pnpm create @vyoh` can still take an older version that pnpm remembers: it made a project on 0.1.0 while 0.2.0 was on npm (2026-12-26). `pnpm create @vyoh@<version>` gets the one you name.

## The look

A project starts with one of nine looks: `neutral`, `ebb`, `nightjar`, `lantern`, `polder`, `verso`, `kitchen`, `sounding` or `slate`. What each one is, is in the [README of `@vyoh/ui`](https://github.com/sergeantjonas/platform/blob/main/packages/ui/README.md#the-looks). `platform` is not offered, because it belongs to sign-in, the gate and the console.

The look is in `src/web/look.css`, and `docs/look.md` has six questions about it, to answer before the first screen. With `neutral` they have no answers yet. Any other look comes with its own answers, to change to those of the project. Both files are the project's own from then on, and only the fonts stay in `@vyoh/ui`. `lantern` is only dark, so its project has no switch for light and dark, and no test of one.

The button and the switch come from [`@vyoh/ui`](https://github.com/sergeantjonas/platform/blob/main/packages/ui/README.md), and the page tests measure whether the look can be read. The reasons are in [`docs/design-system.md`](https://github.com/sergeantjonas/platform/blob/main/docs/design-system.md).

## The icon

A project starts with its first letter as its icon, in one of twelve colours that follows from its name. When a project in a folder beside it has the same letter in a colour that is near, it gets another one. The command sees those neighbours by their `platform.jsonc`, and their colour in `public/favicon.svg`. An icon that was drawn by hand does not count.

The icon is two files: `public/favicon.svg` for the tab, and `public/apple-touch-icon.png` for the home screen of a phone. They are the project's own, so for another icon replace both. To give a project that is there already its letter, run this from a checkout of this repo. `--colour` takes one of the twelve, from 0 to 11, and without it the rule above counts:

```sh
node ~/dev/platform/packages/create/scripts/icon.ts ~/dev/reading-list --colour 8
```

The page needs a line in `index.html` for each file, as in the [template](template/index.html).

## With a database

The project then also has `src/server/db/schema.ts` with an example table, the first migration, `src/server/migrate.ts`, a route that reads the table, and tests for that. `pnpm dev` starts the database, and `pnpm db:generate` writes the next migration. The project's own README says how to change a table, and how to replace the example before the project goes online. What the server does with the database is in [`docs/database.md`](https://github.com/sergeantjonas/platform/blob/main/docs/database.md).

To give a project that is there already a database, make one with `--database` beside it and take over what is different.

## With packages that are not on npm

To try a change in the packages, `--packages` packs all three from a checkout of this repo and puts the files in the project, which commits them:

```sh
pnpm --dir ~/dev/platform/packages/create run build
node ~/dev/platform/packages/create/dist/create/src/cli.js --packages ~/dev/platform
```

Each file has a part of its hash in its name, because pnpm does not notice one that changed and kept its name.

## The template

[`template/`](template/) holds the files of a project as they are, so the editor and Biome check them here. Do not run its scripts there: `pnpm run try` runs them in a project. The name is `project-name` there, and the sentence is "One sentence about the project." A file whose name starts with an underscore loses it in the project: npm would leave a `.gitignore` out of the package, and Biome and pnpm would take theirs as settings of this repo.

The template is a project with a database and a look with two modes. For one without a database, `create` leaves out the files that are listed in [`src/template.ts`](src/template.ts), the libraries that belong to them, and what is marked with `database`. For a look with one mode it leaves out what is marked with `both modes`, and for any other look what is marked with `one mode`. The marks are in no project. There are two kinds:

- **A line** ends in the mark, such as `// database`.
- **A block** has the mark on a line of its own above it, and the same with a slash below it: `<!-- database -->` and `<!-- /database -->` in Markdown, `// both modes` and `// /both modes` in code, and `{/* both modes */}` and `{/* /both modes */}` between the tags of a component.

The looks are not in the template. The build copies them from `@vyoh/ui` to `looks/`, which is not in git, and a test fails when the list in [`src/looks.ts`](src/looks.ts) differs from the looks of that package.

The letters are in [`src/icon.ts`](src/icon.ts). [`icons/`](icons/) has each of them as a PNG in greys, and the command only puts the colours in, so it needs nothing that draws. After a change to a letter, `node scripts/draw-letters.ts` draws them again with Chrome, and `node scripts/icon.ts template` writes the icon of the template.

The first migration has a round time in its name, because the tests of `@vyoh/platform` add others before and after it.

## Working on it

```sh
pnpm verify   # builds, checks the types, runs the tests, and then the line below
pnpm run try  # makes a project of each kind with the packages as they are here, which runs its checks
```

The tests by themselves need `pnpm run build` first, because they read `looks/`.

`try` packs this package as npm would get it, and removes the projects afterwards. The pipeline runs it on every pull request.
