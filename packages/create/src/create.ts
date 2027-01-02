import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { readProject } from '../../platform/src/lib/project.ts';
import { CheckFailed, needDocker, read, run } from '../../platform/src/lib/run.ts';
import type { Answers } from './answers.ts';
import { copyPackages, needPackages } from './packages.ts';
import { publishedPackages, writeTemplate } from './template.ts';

/** Fails on what would otherwise show only when the project is half made. */
export function needEverything(repo: string | undefined): void {
  if (repo !== undefined) needPackages(repo);
  // With an address, so that only a name can be missing.
  if (read('git', ['-c', 'user.email=x', 'var', 'GIT_COMMITTER_IDENT'], 'show') === undefined) {
    throw new CheckFailed(
      'git does not know your name, so it cannot make the first commit. Set it with `git config --global user.name "Your Name"`.',
    );
  }
  needDocker();
}

/**
 * Whether git finds a mail address for a commit in a folder. For a new project it
 * does not on a machine that picks the address by the remote, which is not there.
 */
export function gitHasEmail(folder = '.'): boolean {
  if (read('git', ['--version']) === undefined) {
    throw new CheckFailed('git does not answer. Check that it is installed, and try again.');
  }
  // With a name, so that only an address can be missing.
  const git = ['-C', folder, '-c', 'user.name=x'];
  return ['AUTHOR', 'COMMITTER'].every(
    (who) => read('git', [...git, 'var', `GIT_${who}_IDENT`]) !== undefined,
  );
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
    writeTemplate(folder, answers, packages, dirname(folder));
    startRepo(folder, answers.email);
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

function startRepo(folder: string, email: string | undefined): void {
  run('git', ['init', '--quiet', '--initial-branch=main', folder]);
  if (email !== undefined) run('git', ['-C', folder, 'config', 'user.email', email]);
  // Inside another repo, git found the address of that one before.
  else if (!gitHasEmail(folder)) {
    throw new CheckFailed('git has no mail address for the new project. Give one with --email.');
  }
}

/** From the files of a project to its first commit, in the current folder. */
function finish(): void {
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
