import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { applyEdits, modify } from 'jsonc-parser';
import { readOwners } from './lib/copies.ts';
import type { Misfit } from './lib/drizzle.ts';
import { readProject } from './lib/project.ts';
import { CONTRACT_FILE, hasContract } from './lib/routes.ts';
import { CheckFailed, run, WrongUse } from './lib/run.ts';
import {
  findOtherDrizzle,
  hasPipeline,
  MANIFEST,
  needSameVersion,
  PIPELINE,
  readPipeline,
  readVersion,
} from './lib/setup.ts';

/**
 * Makes the project in this folder fit the version of this package that is
 * installed. It leaves schema.ts and the migrations alone.
 */
export function update(args: string[]): void {
  if (args.length > 0) {
    throw new WrongUse('update takes nothing: it makes the project fit the installed version.');
  }
  const project = readProject();
  needSameVersion();
  const version = `@vyoh/platform ${readVersion()}`;

  const isRight = hasPipeline(project);
  if (!isRight) {
    mkdirSync(dirname(PIPELINE), { recursive: true });
    writeFileSync(PIPELINE, readPipeline(project));
  }
  console.log(isRight ? `· ${PIPELINE}: fits already` : `✓ ${PIPELINE}`);

  // After what this package has in files: pnpm can move it when a library changes.
  const others = findOtherDrizzle(project);
  if (others.length > 0) {
    writeVersions(others);
    // Without this option, pnpm refuses to change the lockfile on a build machine.
    runPnpm(
      ['install', '--no-frozen-lockfile'],
      `pnpm could not install the new versions, which ${MANIFEST} names already. Once the reason above is gone, run \`pnpm platform update\` again.`,
    );
  }
  for (const { library, version, wanted } of others) {
    console.log(`✓ ${library}: from ${version} to ${wanted}`);
  }

  // As a command of its own, because the app has to load what is installed now.
  if (hasContract() || readOwners().length > 0) {
    runPnpm(
      ['platform', 'contract'],
      `only ${CONTRACT_FILE} is not written yet, for the reason above. Once that is corrected, run \`pnpm platform contract\`.`,
    );
  } else {
    console.log(`· ${CONTRACT_FILE}: this project has no contract`);
  }
  console.log(`\n✓ This project fits ${version}. Run \`pnpm verify\`, and commit what changed.`);
}

/** When it fails, its own output has the reason, and `left` says what is left to do. */
function runPnpm(args: string[], left: string): void {
  try {
    run('pnpm', args);
  } catch (error) {
    if (!(error instanceof CheckFailed)) throw error;
    throw new CheckFailed(left);
  }
}

function writeVersions(others: Misfit[]): void {
  let text = readFileSync(MANIFEST, 'utf8');
  for (const { group, library, wanted } of others) {
    text = applyEdits(text, modify(text, [group, library], wanted, {}));
  }
  writeFileSync(MANIFEST, text);
}
