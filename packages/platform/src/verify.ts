import { api } from './checks/api.ts';
import { build } from './checks/build.ts';
import { contract } from './checks/contract.ts';
import { copies } from './checks/copies.ts';
import { format } from './checks/format.ts';
import { migrations } from './checks/migrations.ts';
import { page } from './checks/page.ts';
import { setup } from './checks/setup.ts';
import { types } from './checks/types.ts';
import { readOwners } from './lib/copies.ts';
import { type Project, readProject } from './lib/project.ts';
import { PROJECT_FILE } from './lib/project-file.ts';
import { CheckFailed, WrongUse } from './lib/run.ts';

type Check = {
  name: string;
  title: string;
  run: () => void | Promise<void>;
  /** Why this project does not have it, or `undefined` when it does. */
  leftOut?: (project: Project) => string | undefined;
};

const noDatabase = ({ database }: Project) =>
  database === undefined ? `${PROJECT_FILE} asks for no database` : undefined;
const noCopies = () =>
  readOwners().length === 0 ? 'this project took over no contract of another one' : undefined;

const all: Check[] = [
  // First, because with another Drizzle the types fail too, and do not say why.
  { name: 'setup', title: 'The setup', run: setup },
  { name: 'format', title: 'Formatting and lint', run: format },
  { name: 'types', title: 'Types', run: types },
  { name: 'contract', title: 'The contract', run: contract },
  { name: 'copies', title: 'The contracts of others', run: copies, leftOut: noCopies },
  { name: 'migrations', title: 'Migrations', run: migrations, leftOut: noDatabase },
  { name: 'api', title: 'API tests', run: api },
  { name: 'build', title: 'Build of the page and the image', run: build },
  { name: 'page', title: 'Page tests against the image', run: page },
];

/**
 * Runs the checks a change has to pass, in order, and stops at the first that
 * fails. The same command runs on a laptop and in the pipeline.
 */
export async function verify(wanted: string[]): Promise<void> {
  const unknown = wanted.filter((name) => !all.some((check) => check.name === name));
  if (unknown.length > 0) {
    const names = all.map((check) => check.name).join(', ');
    throw new WrongUse(`No check is called ${unknown.join(' or ')}. There are: ${names}.`);
  }
  // A mistake in the project file would otherwise show only after the first checks.
  const project = readProject();
  for (const { name, leftOut } of all) {
    const reason = wanted.includes(name) ? leftOut?.(project) : undefined;
    if (reason !== undefined) throw new CheckFailed(`${reason}, so there is no ${name} to check.`);
  }
  const checks = all.filter(({ leftOut }) => leftOut?.(project) === undefined);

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
