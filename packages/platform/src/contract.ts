import { writeFileSync } from 'node:fs';
import { typesOf } from './lib/caller-types.ts';
import {
  asCopy,
  copyFile,
  REPO,
  readContract,
  readCopy,
  readOwners,
  readRepoOf,
  typesFile,
  usedBy,
  writeCopy,
} from './lib/copies.ts';
import { contractAt, newestCommit } from './lib/owner.ts';
import { type Project, readProject } from './lib/project.ts';
import { CONTRACT_FILE, hasContract, readRoutes } from './lib/routes.ts';
import { CheckFailed, WrongUse } from './lib/run.ts';

/** Writes the project's own contract, or takes over the one of another project. */
export async function contract(args: string[]): Promise<void> {
  const [action, owner, ...more] = args;
  if (action === undefined) return await write();
  if (action === 'take' && owner !== undefined && more.length === 0) return await take(owner);
  throw new WrongUse(
    'Give nothing, to write contract.json from the routes, or `take <account>/<repo>`, to take over the contract of another project.',
  );
}

/** Writes `contract.json` from the routes that say who uses them, and the types of every copy. */
async function write(): Promise<void> {
  const owners = readOwners();
  // Without both there is nothing to write, and reading the routes says what is missing.
  if (hasContract() || owners.length === 0) {
    const { file, routes } = await readRoutes();
    writeFileSync(CONTRACT_FILE, file);
    console.log(`Wrote ${CONTRACT_FILE}, with ${routes.join(', ')}.`);
  }
  const { name } = readProject();
  for (const owner of owners) {
    writeFileSync(typesFile(owner), await typesOf(owner, readCopy(owner).contract, name));
    console.log(`Wrote ${typesFile(owner)}, from the copy beside it.`);
  }
}

async function take(wanted: string): Promise<void> {
  const project = readProject();
  const repo = repoOf(wanted, project);
  const commit = await newestCommit(repo);
  const file = await contractAt(repo, commit);
  if (file === undefined) {
    throw new CheckFailed(`${repo} has no ${CONTRACT_FILE} in its newest commit, ${commit}.`);
  }
  const { owner, contract } = readContract(file, repo);
  const before = readRepoOf(owner);
  if (before !== undefined && before.toLowerCase() !== repo.toLowerCase()) {
    throw new CheckFailed(
      `${copyFile(owner)} came from ${before}, and ${repo} calls itself ${owner} too. When it takes the place of the other one, remove the two files of ${owner} first.`,
    );
  }
  // Before anything is written, because it can fail.
  const types = await typesOf(owner, contract, project.name);
  writeCopy(owner, asCopy(file, { repo, commit }));
  writeFileSync(typesFile(owner), types);

  const { routes, isNamed } = usedBy(project.name, contract);
  console.log(`Took over the contract of ${owner} at commit ${commit.slice(0, 7)} of ${repo}:`);
  console.log(`  ${copyFile(owner)}`);
  console.log(`  ${typesFile(owner)}, with ${routes.map(({ name }) => name).join(', ')}`);
  if (isNamed) return;
  console.log(
    `No route there names ${project.name} as a user, so every route counts here, and ${owner} cannot see who needs it. Add "${project.name}" to the users of the routes that it calls.`,
  );
}

/** A name alone is that of a project that was taken over before, or of a repo beside this one. */
function repoOf(wanted: string, project: Project): string {
  if (REPO.test(wanted)) return wanted;
  const known = readOwners().includes(wanted) ? readRepoOf(wanted) : undefined;
  if (known !== undefined) return known;
  const account = /^https:\/\/github\.com\/([^/]+)\//.exec(project.repo)?.[1];
  const repo = `${account}/${wanted}`;
  if (account === undefined || !REPO.test(repo)) {
    throw new WrongUse(
      `"${wanted}" does not say which repo that is. Give the account too: \`pnpm platform contract take <account>/<repo>\`.`,
    );
  }
  return repo;
}
