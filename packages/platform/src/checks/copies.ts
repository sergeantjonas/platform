import { existsSync, readFileSync } from 'node:fs';
import { breakingChanges, newMarks } from '../lib/breaking.ts';
import { typesOf } from '../lib/caller-types.ts';
import {
  asCopy,
  type Copy,
  copyFile,
  readContract,
  readCopy,
  readOwners,
  typesFile,
  usedBy,
  withoutMarks,
} from '../lib/copies.ts';
import { contractAt, NoAnswer, newestCommit } from '../lib/owner.ts';
import { readProject } from '../lib/project.ts';
import { CheckFailed } from '../lib/run.ts';

/** Whether the projects whose contract this one took over still do what it says. */
export async function copies(): Promise<void> {
  const project = readProject().name;
  for (const owner of readOwners()) {
    const copy = readCopy(owner);
    const types = typesFile(owner);
    const written = existsSync(types) ? readFileSync(types, 'utf8') : undefined;
    if (written !== (await typesOf(owner, copy.contract, project))) {
      throw new CheckFailed(
        `${types} does not fit ${copyFile(owner)}. Run \`pnpm platform contract\` to write it.`,
      );
    }
    try {
      console.log(`${owner}: ${await compare(owner, copy, project)}`);
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      // The pipeline decides what is merged, so there it may not pass unseen.
      if (process.env.CI) {
        throw new CheckFailed(
          `nobody can tell whether ${owner} still does what ${copyFile(owner)} says. ${error.message}. Run this again once GitHub answers.`,
        );
      }
      console.log(`${owner}: not compared with what it has now. ${error.message}.`);
      console.log('The pipeline does compare it, and fails when it cannot.');
    }
  }
}

/** Fails when the owner broke something that counts here. Returns how the copy stands. */
async function compare(
  owner: string,
  { text, contract, source }: Copy,
  project: string,
): Promise<string> {
  const { repo, commit } = source;
  const at = `commit ${commit.slice(0, 7)} of ${repo}`;
  const again = `\`pnpm platform contract take ${owner}\``;
  const [original, newest] = await Promise.all([contractAt(repo, commit), newestCommit(repo)]);
  if (original === undefined) {
    throw new CheckFailed(
      `GitHub has no contract in ${at}, where ${copyFile(owner)} says it came from. Take it over again, with ${again}.`,
    );
  }
  if (text !== asCopy(original, source)) {
    throw new CheckFailed(
      `${copyFile(owner)} is not what ${at} has, so someone changed it. Take it over again, with ${again}.`,
    );
  }
  if (newest === commit) return `the copy is from its newest commit, ${commit.slice(0, 7)}`;

  const now = await contractAt(repo, newest);
  const since = `since ${at}`;
  if (now === undefined) throw new CheckFailed(`${owner} has no contract any more ${since}.`);
  if (now === original) return `nothing changed in its contract ${since}`;
  const used = usedBy(project, contract).contract;
  const changes = breakingChanges(
    withoutMarks(readContract(now, repo).contract),
    withoutMarks(used),
  );
  if (changes.length > 0) {
    throw new CheckFailed(
      `${owner} no longer does what this project counts on ${since}:\n  ${changes.join('\n  ')}\nTake over what it has now, with ${again}. The check of the types then finds the code that has to change.`,
    );
  }
  const said = `it changed ${since}, and broke nothing that this project counts on. ${again} brings the change`;
  const marks = newMarks(now, JSON.stringify(used));
  if (marks.length === 0) return said;
  return `${said}\nIt will remove something that is in the copy, so stop using this first:\n  ${marks.join('\n  ')}`;
}
