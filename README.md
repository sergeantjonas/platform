# platform

What every project on `vyoh.gg` shares. How it fits together, and what is still to be built, is in [`docs/starter.md`](docs/starter.md).

| Folder                                     | Holds                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------ |
| [`packages/server/`](packages/server/)     | `@vyoh/server`, the Fastify server that every project runs on            |
| [`packages/platform/`](packages/platform/) | `@vyoh/platform`, the project file and the settings every project shares |
| [`deployer/`](deployer/)                   | runs on the server and keeps every project at the version it wants       |

```sh
pnpm verify      # everything the pipeline checks; needs Docker, and takes about three minutes
pnpm run format  # fixes the formatting
```

It is one pnpm workspace. The versions of Node, pnpm and the tools are in the `package.json` here, and no other `package.json` repeats them. pnpm downloads that Node by itself, so run everything through `pnpm`.
