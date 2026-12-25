# platform

What every project on `vyoh.gg` shares. How it fits together, and what is still to be built, is in [`docs/starter.md`](docs/starter.md).

| Folder                                     | Holds                                                              |
| ------------------------------------------ | ------------------------------------------------------------------ |
| [`packages/create/`](packages/create/)     | `@vyoh/create`, which makes a new project, and the template for it |
| [`packages/server/`](packages/server/)     | `@vyoh/server`, the Fastify server that every project runs on      |
| [`packages/platform/`](packages/platform/) | `@vyoh/platform`, which checks, builds and deploys every project   |
| [`deployer/`](deployer/)                   | runs on the server and keeps every project at the version it wants |

```sh
pnpm verify      # everything the pipeline checks; needs Docker, and takes about four minutes on a laptop
pnpm run format  # fixes the formatting
```

It is one pnpm workspace. The versions of Node, pnpm and the tools are in the `package.json` here, and only the template repeats them, because a project needs its own. A test keeps the two the same. pnpm downloads that Node by itself, so run everything through `pnpm`.
