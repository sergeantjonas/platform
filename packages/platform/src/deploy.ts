import { appendFileSync } from 'node:fs';
import { readClone } from './lib/clone.ts';
import { short, type Wanted, writeDeploy } from './lib/deploy-branch.ts';
import { findDigest, imageName } from './lib/registry.ts';
import { CheckFailed, WrongUse } from './lib/run.ts';
import { findServerIfPossible } from './lib/server.ts';
import { waitUntilLive } from './lib/wait.ts';

/**
 * Brings a commit live. It writes the commit and its image to the `deploy`
 * branch, which the server follows, and waits until the site runs it.
 *
 * In the pipeline the project's deploy key is in the same job, and stays valid
 * until someone removes it. So that form loads no library, and the job has none.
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
  await report((checkedOut) => wantedBy(given, checkedOut), anyway);
}

/** The first deploy of a project, with a commit of main, whatever is checked out. */
export async function deployCommit(commit: string): Promise<void> {
  await report(() => ({ form: 'first', commit }));
}

async function report(choose: (checkedOut: string) => Wanted, anyway = false): Promise<void> {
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
  choose: (checkedOut: string) => Wanted,
  anyway: boolean,
  onWritten: (deployNumber: number) => void,
): Promise<string> {
  const project = readClone();
  const image = imageName(project.repo, project.name);
  if (image === undefined) {
    throw new CheckFailed('this clone has no GitHub remote called origin.');
  }

  const written = await writeDeploy(choose(project.commit), {
    directory: '.',
    findDigest: (commit) => findDigest(image, commit),
    mayGoBack: anyway
      ? undefined
      : async (commit, deployed) => {
          // Only here, because it loads libraries.
          const { needToFit } = await import('./lib/going-back.ts');
          await needToFit(commit, deployed);
        },
    key: process.env.DEPLOY_KEY,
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
  const site = { name: project.name, url, findServer: () => findServerIfPossible(project.name) };
  const live = await waitUntilLive(site, written);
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
  return { form: 'checked out', commit: checkedOut, digest: process.env.DEPLOY_DIGEST };
}

/** On GitHub, how it ended is also on the page of the run. */
function showOnRun(message: string): void {
  const page = process.env.GITHUB_STEP_SUMMARY;
  if (page) appendFileSync(page, `\`\`\`text\n${message}\n\`\`\`\n`);
}
