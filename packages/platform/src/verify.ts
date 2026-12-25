import { api } from './checks/api.ts';
import { build } from './checks/build.ts';
import { contract } from './checks/contract.ts';
import { format } from './checks/format.ts';
import { page } from './checks/page.ts';
import { types } from './checks/types.ts';
import { readProject } from './lib/project.ts';
import { CheckFailed, WrongUse } from './lib/run.ts';

const checks = [
  { name: 'format', title: 'Formatting and lint', run: format },
  { name: 'types', title: 'Types', run: types },
  { name: 'contract', title: 'The contract', run: contract },
  { name: 'api', title: 'API tests', run: api },
  { name: 'build', title: 'Build of the page and the image', run: build },
  { name: 'page', title: 'Page tests against the image', run: page },
];

/**
 * Runs the checks a change has to pass, in order, and stops at the first that
 * fails. The same command runs on a laptop and in the pipeline.
 */
export async function verify(wanted: string[]): Promise<void> {
  const unknown = wanted.filter((name) => !checks.some((check) => check.name === name));
  if (unknown.length > 0) {
    const names = checks.map((check) => check.name).join(', ');
    throw new WrongUse(`No check is called ${unknown.join(' or ')}. There are: ${names}.`);
  }
  // A mistake in the project file would otherwise show only after the first checks.
  readProject();

  const started = Date.now();
  for (const [index, check] of checks.entries()) {
    if (wanted.length > 0 && !wanted.includes(check.name)) continue;
    console.log(`\n── ${index + 1}/${checks.length} ${check.title} ──\n`);
    const checkStarted = Date.now();
    try {
      await check.run();
    } catch (error) {
      if (!(error instanceof CheckFailed)) throw error;
      throw new CheckFailed(`${check.title} failed: ${error.message}`);
    }
    console.log(`\n✓ ${check.title}, ${seconds(checkStarted)}`);
  }
  console.log(`\nAll checks passed in ${seconds(started)}.`);
}

function seconds(since: number): string {
  return `${((Date.now() - since) / 1000).toFixed(1)} s`;
}
