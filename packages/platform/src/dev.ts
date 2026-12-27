import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { readExamples } from './lib/project.ts';
import { runToItsEnd, WrongUse } from './lib/run.ts';

/**
 * Starts the server and the page of the project in this folder, which are its
 * `dev:` scripts. Both get the port of the server, so two projects can run at
 * once: with a fixed one, the page of the second would show the first one's data.
 * The secrets of the project are its examples.
 */
export async function dev(args: string[]): Promise<void> {
  if (args.length > 0) {
    throw new WrongUse('dev takes nothing: it starts the server and the page of this project.');
  }
  // What this terminal has goes first, so a real key can be tried here.
  const examples = Object.entries(readExamples()).filter(([name]) => !process.env[name]);
  const port = process.env.PORT || String(await freePort());
  // The pnpm that runs this script stops everything in it. The pnpm below ends the
  // server in the middle of its work when it hears that a second time.
  const env = { ...Object.fromEntries(examples), PORT: port };
  await runToItsEnd('pnpm', ['run', '/^dev:/'], env, { passOn: false });
}

/** One that nothing listens on now. */
export async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}
