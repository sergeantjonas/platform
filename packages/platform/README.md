# @vyoh/platform

What every project on `vyoh.gg` is checked, built and deployed with. It goes in a project's `devDependencies`, so nothing of it reaches the image. The reasons are in [`docs/starter.md`](https://github.com/sergeantjonas/platform/blob/main/docs/starter.md).

## The project file

Every project has a `platform.jsonc` in its root:

```jsonc
{
  "$schema": "./node_modules/@vyoh/platform/project.schema.json",
  "name": "hello", // folder, image and container
  "address": "hello.vyoh.gg",
  "audience": "users" // or "me", for a personal tool
}
```

Its rules are in [`src/lib/project-file.ts`](https://github.com/sergeantjonas/platform/blob/main/packages/platform/src/lib/project-file.ts), and only there. The build writes `project.schema.json` from them, which gives the editor the same rules.

## The commands

```sh
pnpm platform verify              # every check a change has to pass
pnpm platform verify build page   # only these checks, in their own order
pnpm platform push                # uploads the image that verify built
pnpm platform deploy              # brings the checked-out commit live
pnpm platform deploy <commit>     # goes back to a commit, and holds the next merges
pnpm platform deploy --release    # ends the hold with the newest commit of main
pnpm platform compress <folder>   # writes the compressed copies of a built page
```

`verify` stops at the first check that fails:

1. `format`: formatting and lint, with Biome
2. `types`: the three parts of the project, each with its own `tsconfig` file
3. `api`: the tests that Vitest finds
4. `build`: the image, with the [`Dockerfile`](https://github.com/sergeantjonas/platform/blob/main/packages/platform/Dockerfile) of this package. A project has none of its own.
5. `page`: the tests that Playwright finds, against that image. It runs with the settings the server uses, from [`src/lib/service.ts`](https://github.com/sergeantjonas/platform/blob/main/packages/platform/src/lib/service.ts).

The tools are the project's own, so it lists them in its `devDependencies`. The image build runs the project's `build` script, which is `vite build && platform compress dist/web`.

`deploy` writes to the `deploy` branch of the project, which the server follows, and waits until the site runs that commit. In the pipeline, `DEPLOY_TOKEN` holds the token it signs in to GitHub with.

## The shared settings

```jsonc
// tsconfig.server.json, and the same for `web` and `tools`
{
  "extends": "@vyoh/platform/tsconfig/server",
  "include": ["src/server", "src/contract", "tests/**/*.test.ts", "vitest.config.ts"]
}
```

```jsonc
// biome.json
{ "extends": ["@vyoh/platform/biome"] }
```

A project names its own files under `include`. A list of its own in `biome.json`, under `files.includes`, is added to the shared one. So it names only what else to skip, such as `"!generated"`, and does not start with `"**"`. This repo is checked with the same settings.

## Working on it

```sh
pnpm verify  # builds, then checks the types and runs the tests
```
