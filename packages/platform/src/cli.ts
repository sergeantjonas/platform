#!/usr/bin/env node
import { CheckFailed, WrongUse } from './lib/run.ts';

// Each loads only what it needs: `compress` also runs inside the image build.
const commands: Record<string, () => Promise<(args: string[]) => void | Promise<void>>> = {
  launch: async () => (await import('./launch.ts')).launch,
  update: async () => (await import('./update.ts')).update,
  contract: async () => (await import('./contract.ts')).contract,
  secret: async () => (await import('./secret.ts')).secret,
  dev: async () => (await import('./dev.ts')).dev,
  database: async () => (await import('./database.ts')).database,
  verify: async () => (await import('./verify.ts')).verify,
  push: async () => (await import('./push.ts')).push,
  save: async () => (await import('./save.ts')).save,
  load: async () => (await import('./load.ts')).load,
  tag: async () => (await import('./tag.ts')).tag,
  deploy: async () => (await import('./deploy.ts')).deploy,
  backup: async () => (await import('./backup.ts')).backup,
  compress: async () => (await import('./compress.ts')).compress,
};

const USAGE = `pnpm platform launch                    puts the project online, in two runs
pnpm platform launch --server <name>    the same, on another server than vyoh
pnpm platform update                    makes the project fit the installed version
pnpm platform contract                  writes contract.json from the routes
pnpm platform contract take <repo>      takes over the contract of another project
pnpm platform secret <NAME>             asks for a secret, and seals it for the server
pnpm platform dev                       starts the server and the page
pnpm platform database run <command>    runs a command with the project's database
pnpm platform database reset            starts that database over
pnpm platform verify                    every check a change has to pass
pnpm platform verify build page         only these checks, in their own order
pnpm platform verify --part <part>      one job of a pipeline in parts
pnpm platform push                      uploads the image that verify built
pnpm platform push --unchecked          the same, while other jobs still check the commit
pnpm platform save <file>               writes that image to a file, for another job
pnpm platform load <file> <id>          reads it there, and refuses another image
pnpm platform tag                       gives that image the tag of the commit
pnpm platform deploy                    brings the checked-out commit live
pnpm platform deploy <commit>           goes back to a commit, and holds the next merges
pnpm platform deploy <commit> --anyway  the same, also when its tables are gone
pnpm platform deploy --release          ends the hold with the newest commit of main
pnpm platform backup restore <project>  puts a dump that is on the server back
pnpm platform backup drill              tests the copies at Backblaze
pnpm platform compress <folder>         writes the compressed copies of a built page`;

const [name = '', ...args] = process.argv.slice(2);
try {
  const load = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (load === undefined) {
    throw new WrongUse(`${name ? `There is no command "${name}"` : 'Give a command'}:\n\n${USAGE}`);
  }
  const command = await load();
  await command(args);
  // The project's app may have left something running, such as a timer.
  process.exit(0);
} catch (error) {
  if (error instanceof WrongUse) {
    console.error(error.message);
    process.exit(2);
  }
  if (!(error instanceof CheckFailed)) throw error;
  console.error(`\n✗ ${error.message}`);
  process.exit(1);
}
