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
