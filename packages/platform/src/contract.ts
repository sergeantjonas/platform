import { writeFileSync } from 'node:fs';
import { CONTRACT_FILE, readRoutes } from './lib/routes.ts';
import { WrongUse } from './lib/run.ts';

/** Writes `contract.json` from the routes of the project that say who uses them. */
export async function contract(args: string[]): Promise<void> {
  if (args.length > 0) throw new WrongUse('contract takes nothing: it reads the routes.');
  const { file, routes } = await readRoutes();
  writeFileSync(CONTRACT_FILE, file);
  console.log(`Wrote ${CONTRACT_FILE}, with ${routes.join(', ')}.`);
}
