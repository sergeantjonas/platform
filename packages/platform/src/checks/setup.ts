import { needLookCheck } from '../lib/look.ts';
import { readProject } from '../lib/project.ts';
import { CheckFailed } from '../lib/run.ts';
import {
  findOtherDrizzle,
  hasPipeline,
  needSameVersion,
  PIPELINE,
  readVersion,
} from '../lib/setup.ts';

/** Whether the project fits the version of this package that it has, and measures its look. */
export function setup(): void {
  // First, because the server decides which Drizzle is right.
  needSameVersion();
  const wrong = findOtherDrizzle(readProject()).map(
    ({ library, version, wanted }) => `${library} is ${version}, and has to be ${wanted}`,
  );
  if (!hasPipeline()) wrong.unshift(`${PIPELINE} is not the one of that version`);
  const version = `@vyoh/platform ${readVersion()}`;
  if (wrong.length > 0) {
    throw new CheckFailed(
      `this project does not fit the ${version} that is installed:\n  ${wrong.join('\n  ')}\nRun \`pnpm platform update\`, and commit what it writes.`,
    );
  }
  needLookCheck();
  console.log(`This project fits ${version}.`);
}
