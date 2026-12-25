import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { readProject } from '../../platform/src/lib/project.ts';
import { CheckFailed, needDocker, read, run } from '../../platform/src/lib/run.ts';
import type { Answers } from './answers.ts';
import { copyPackages, needPackages } from './packages.ts';
import { publishedPackages, writeTemplate } from './template.ts';

/** Fails on what would otherwise show only when the project is half made. */
export function needEverything(repo: string | undefined): void {
  if (repo === undefined) publishedPackages();
  else needPackages(repo);
  needDocker();
  if (read('git', ['var', 'GIT_COMMITTER_IDENT'], 'show') === undefined) {
    throw new CheckFailed('git does not know who you are, so it cannot make the first commit.');
  }
}

/**
 * Makes a project in a new folder with its name: the files, the libraries, a run
 * of all checks and the first commit. Nothing leaves the machine.
 */
export function create(answers: Answers, repo: string | undefined): void {
  const folder = resolve(answers.name);
  if (existsSync(folder)) throw new CheckFailed(`${folder} is already there.`);
  mkdirSync(folder);
  try {
    const packages = repo === undefined ? publishedPackages() : copyPackages(repo, folder);
    writeTemplate(folder, answers, packages);
  } catch (error) {
    rmSync(folder, { recursive: true });
    throw error;
  }
  try {
    process.chdir(folder);
    finish();
  } catch (error) {
    if (!(error instanceof CheckFailed)) throw error;
    throw new CheckFailed(
      `${error.message}\nThe project is in ${folder}, without a commit. Remove the folder to start again, or correct it there: what is left is \`pnpm verify\` and the first commit.`,
    );
  }
  console.log(
    `\n✓ ${answers.name} is in ${folder}, with its first commit. Nothing is online yet.\nStart it there with \`pnpm dev\`, and put it online with \`pnpm platform launch\`.`,
  );
}

/** From the files of a project to its first commit, in the current folder. */
function finish(): void {
  run('git', ['init', '--quiet', '--initial-branch=main']);
  run('pnpm', ['install']);
  run('pnpm', ['platform', 'contract']);
  // The sentence about the project can be longer than a line of code may be.
  run('pnpm', ['format']);
  // On a build machine, `verify` also asks whether the image can be uploaded.
  // Without a commit and a repo on GitHub it cannot.
  run('pnpm', ['verify'], { CI: '' });
  const { image } = readProject();
  run('git', ['add', '--all']);
  run('git', ['commit', '--quiet', '--message', 'feat: start from the template']);
  // Named after a project without a commit, so nothing would use it again.
  read('docker', ['image', 'rm', image]);
}
