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
  const project = readProject();
  const wrong = findOtherDrizzle(project).map(
    ({ library, version, wanted }) => `${library} is ${version}, and has to be ${wanted}`,
  );
  if (!hasPipeline(project)) {
    const parts = (['testParts', 'pageParts'] as const)
      .filter((field) => project[field] !== undefined)
      .map((field) => `"${field}": ${project[field]}`);
    const having = parts.length > 0 ? ` with ${parts.join(' and ')}` : '';
    wrong.unshift(`${PIPELINE} is not the one of that version${having}`);
  }
  const version = `@vyoh/platform ${readVersion()}`;
  if (wrong.length > 0) {
    throw new CheckFailed(
      `this project does not fit the ${version} that is installed:\n  ${wrong.join('\n  ')}\nRun \`pnpm platform update\`, and commit what it writes.`,
    );
  }
  needLookCheck();
  console.log(`This project fits ${version}.`);
}
