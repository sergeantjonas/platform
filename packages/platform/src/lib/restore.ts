import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { CheckFailed, kB, MB } from './run.ts';
import { deployerLog, findServer, inDeployer, onServer, runInDeployer } from './server.ts';

type Dump = { file: string; bytes: number; madeAt: Date };
/** What the deployer writes beside the request when it is done with it. */
type Result = { askedAt: string } & (
  | { result: 'restored'; replaced: string }
  | { result: 'refused' | 'failed'; reason: string }
);

const TIMES = {
  betweenLooks: 3_000,
  betweenSignsOfLife: 15_000,
  // A deploy can be ahead of it, and the restore itself may take 10 minutes.
  untilItGivesUp: 30 * 60_000,
};

/**
 * Asks the deployer to put a dump in the place of a project's database, and
 * waits until it says how that went. Without the name of a dump, it asks which.
 */
export async function restore(project: string, given?: string): Promise<void> {
  const server = findServer(project);
  const dumps = findDumps(server, project);
  if (given !== undefined && !dumps.some(({ file }) => file === given)) {
    throw new CheckFailed(
      `there is no ${given} of ${project} on ${server}. Without a name, this command shows which there are.`,
    );
  }
  const dump = given ?? (await choose(server, project, dumps));
  if (dump === undefined) return console.log('Nothing was restored.');

  const askedAt = request(server, project, dump);
  console.log(
    `Asked the deployer to restore ${dump}. It looks once a minute, and a deploy goes first.`,
  );
  console.log('Stopping this command does not stop the restore.');
  const result = await waitForResult(server, project, askedAt);
  if (result.result === 'restored')
    return console.log(`\n✓ ${restored(server, project, dump, result)}`);
  throw new CheckFailed(
    [
      `The deployer ${result.result === 'refused' ? 'refused it' : 'could not do it'}: ${result.reason}`,
      ...(result.result === 'failed' ? ['What it did:', `  ${deployerLog(server)}`] : []),
    ].join('\n'),
  );
}

// `exit 3` stands for what is not there. ssh and Docker use other numbers.
const LIST = `cd "\${BACKUPS_DIRECTORY:-/backups}/$1" 2>/dev/null || exit 3
find . -maxdepth 1 -type f -name '*.dump' -printf '%f %s %T@\\n'`;

/** Every complete dump on the server, the newest first. */
function findDumps(server: string, project: string): Dump[] {
  const { status, out } = runInDeployer(server, LIST, [project], [3]);
  const dumps = out
    .split('\n')
    .map((line) => /^([\w.-]+\.dump) (\d+) ([\d.]+)$/.exec(line))
    .filter((match) => match !== null)
    .map(([, file = '', bytes, seconds]) => ({
      file,
      bytes: Number(bytes),
      madeAt: timeIn(file) ?? new Date(Number(seconds) * 1000),
    }));
  if (status === 3 || dumps.length === 0) {
    throw new CheckFailed(`there is no dump of ${project} on ${server}.`);
  }
  return dumps.sort((one, other) => other.madeAt.getTime() - one.madeAt.getTime());
}

/** Of a nightly one, which can have been brought back from somewhere else later. */
function timeIn(file: string): Date | undefined {
  const match = /^nightly-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)Z\.dump$/.exec(file);
  return match ? new Date(`${match[1]}T${match[2]}:${match[3]}:${match[4]}Z`) : undefined;
}

async function choose(server: string, project: string, dumps: Dump[]): Promise<string | undefined> {
  console.log(`The dumps of ${project} on ${server}, the newest first:\n`);
  for (const [index, { file, bytes, madeAt }] of dumps.entries()) {
    const time = madeAt.toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
    const size = bytes < 1_000_000 ? kB(bytes) : MB(bytes);
    console.log(`  ${String(index + 1).padStart(2)}  ${time}  ${size.padStart(9)}  ${file}`);
  }
  console.log(
    `\nWhat ${project} has now stays on the server under another name, and the site is away for a moment.`,
  );
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    terminal.setPrompt('Which one? Its number, or nothing to stop: ');
    terminal.prompt();
    for await (const line of terminal) {
      const answer = line.trim();
      if (answer === '') return undefined;
      const dump = /^\d+$/.test(answer) ? dumps[Number(answer) - 1] : undefined;
      if (dump) return dump.file;
      console.log(`There is no ${answer} in the list.`);
      terminal.prompt();
    }
    return undefined;
  } finally {
    terminal.close();
  }
}

// By the clock of the server, because the deployer refuses an old request. The
// link is there with all of its text or not at all, and never takes the place of
// a request that is there already.
const REQUEST = `cd "\${STATE_DIRECTORY:-/state}/$1" 2>/dev/null || exit 3
at=$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)
echo "{\\"dump\\":\\"$2\\",\\"askedAt\\":\\"$at\\"}" >"restore.$$.new" || { rm -f "restore.$$.new"; exit 1; }
ln "restore.$$.new" restore.json 2>/dev/null
failed=$?
rm "restore.$$.new"
if [ "$failed" != 0 ]; then cat restore.json; exit 4; fi
echo "$at"`;

/** Returns when it was asked, which is how its result is found. */
function request(server: string, project: string, dump: string): string {
  const takeBack = `To take it back:\n  ${inDeployer(server, `rm -f /state/${project}/restore.json`)}`;
  let answer: ReturnType<typeof runInDeployer>;
  try {
    answer = runInDeployer(server, REQUEST, [project, dump], [3, 4]);
  } catch (error) {
    if (!(error instanceof CheckFailed)) throw error;
    // It can have broken off after the request was there.
    throw new CheckFailed(`${error.message}\nThe deployer may have the request. ${takeBack}`);
  }
  const { status, out } = answer;
  if (status === 3) {
    throw new CheckFailed(
      `the deployer does not know ${project}. Deploy it first: that gives it an empty database, and this command then puts the dump in its place.`,
    );
  }
  if (status === 4) {
    throw new CheckFailed(
      `a restore of ${project} was asked for already, and is not done yet:\n  ${out}\n${takeBack}`,
    );
  }
  return out;
}

const RESULT = `cat "\${STATE_DIRECTORY:-/state}/$1/restore-result.json" 2>/dev/null || true`;

async function waitForResult(server: string, project: string, askedAt: string): Promise<Result> {
  const started = performance.now();
  let lastSign = started;
  for (;;) {
    await sleep(TIMES.betweenLooks);
    // Without the server for a moment, the restore goes on.
    const { status, out } = runInDeployer(server, RESULT, [project], 'any');
    const result = parse(out);
    if (result?.askedAt === askedAt) return result;

    const now = performance.now();
    if (now - started >= TIMES.untilItGivesUp) {
      throw new CheckFailed(
        `the deployer said nothing within ${TIMES.untilItGivesUp / 60_000} minutes. The request can still be there, and then it does it later. To take it back:\n  ${inDeployer(server, `rm -f /state/${project}/restore.json`)}\nWhat the deployer did:\n  ${deployerLog(server)}`,
      );
    }
    if (now - lastSign >= TIMES.betweenSignsOfLife) {
      const state = status === 0 ? 'not done yet' : 'the server does not answer';
      console.log(`  ${Math.round((now - started) / 1000)} seconds: ${state}`);
      lastSign = now;
    }
  }
}

function parse(text: string): Result | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function restored(
  server: string,
  project: string,
  dump: string,
  { replaced }: { replaced: string },
): string {
  const drop = `docker compose --project-name ${project}_database exec --no-TTY database psql --username postgres --command "drop database ${replaced}"`;
  return `${dump} is restored, and ${project} runs on it.\nWhat was there is now called ${replaced}, and what was written after the dump is only in there. It takes room until you remove it:\n  ${onServer(server, drop)}`;
}
