import { appendFileSync } from 'node:fs';
import { short, type Wanted, writeDeploy } from './lib/deploy-branch.ts';
import { needToFit } from './lib/going-back.ts';
import { type Project, readProject } from './lib/project.ts';
import { findDigest, imageName } from './lib/registry.ts';
import { CheckFailed, WrongUse } from './lib/run.ts';
import { waitUntilLive } from './lib/wait.ts';

/**
 * Brings a commit live. It writes the commit and its image to the `deploy`
 * branch, which the server follows, and waits until the site runs it.
 */
export async function deploy(args: string[]): Promise<void> {
  const anyway = args.includes('--anyway');
  const [given, ...more] = args.filter((arg) => arg !== '--anyway');
  const isCommit = /^[0-9a-f]{7,40}$/.test(given ?? '');
  if (more.length > 0 || (anyway ? !isCommit : given && given !== '--release' && !isCommit)) {
    throw new WrongUse(
      'Give nothing, --release, or the hash of a commit. Only after a commit there can be --anyway.',
    );
  }
  await report((project) => wantedBy(given, project.commit), anyway);
}

/** The same for a commit of main, whatever is checked out. */
export async function deployCommit(commit: string): Promise<void> {
  await report(() => ({ form: 'checked out', commit }));
}

async function report(choose: (project: Project) => Wanted, anyway = false): Promise<void> {
  let title = 'Deploy stopped';
  try {
    const message = await bringLive(choose, anyway, (deployNumber) => {
      title = `Deploy ${deployNumber} failed`;
    });
    console.log(`\n✓ ${message}`);
    showOnRun(`✓ ${message}`);
  } catch (error) {
    if (!(error instanceof CheckFailed)) throw error;
    showOnRun(`✗ ${title}: ${error.message}`);
    throw new CheckFailed(`${title}: ${error.message}`);
  }
}

async function bringLive(
  choose: (project: Project) => Wanted,
  anyway: boolean,
  onWritten: (deployNumber: number) => void,
): Promise<string> {
  const project = readProject();
  const image = imageName(project.repo, project.name);
  if (image === undefined) {
    throw new CheckFailed('this clone has no GitHub remote called origin.');
  }

  const written = await writeDeploy(choose(project), {
    directory: '.',
    findDigest: (commit) => findDigest(image, commit),
    mayGoBack: anyway ? undefined : needToFit,
    token: process.env.DEPLOY_TOKEN,
  });
  const { deployNumber, commit, hold } = written;
  onWritten(deployNumber);
  console.log(`Deploy ${deployNumber} is written: commit ${short(commit)}, ${written.digest}.`);
  if (hold) {
    console.log('Merges are on hold from now on, until `pnpm platform deploy --release`.');
  }

  const url = `https://${project.address}`;
  console.log(`Waiting for ${url}. The server looks for a new deploy every minute.`);
  console.log('Stopping this command does not stop the deploy.');
  const live = await waitUntilLive({ name: project.name, url }, written);
  return live === deployNumber
    ? `Deploy ${deployNumber} is live at ${url}, with commit ${short(commit)}.`
    : `Deploy ${deployNumber} was live at ${url}, and deploy ${live} has already followed it.`;
}

function wantedBy(given: string | undefined, checkedOut: string): Wanted {
  if (given === '--release') return { form: 'release' };
  if (given !== undefined) return { form: 'go back', commit: given };
  if (!/^[0-9a-f]{40}$/.test(checkedOut)) {
    throw new CheckFailed(
      'files differ from the last commit, and only a merged commit can be deployed. Commit or undo the changes.',
    );
  }
  return { form: 'checked out', commit: checkedOut };
}

/** On GitHub, how it ended is also on the page of the run. */
function showOnRun(message: string): void {
  const page = process.env.GITHUB_STEP_SUMMARY;
  if (page) appendFileSync(page, `\`\`\`text\n${message}\n\`\`\`\n`);
}
