import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { CheckFailed, run } from './run.ts';

/** In seconds, until apt-get starts to install. On GitHub the first takes 5 to 50. */
const LIMITS = { first: 60, second: 240 };
const TOO_SLOW = 124;
const LIST_BROWSERS = join(import.meta.dirname, `list-browsers${extname(import.meta.filename)}`);

/** The browsers that the project's own settings of Playwright use. Starts none, and no test. */
export function browsersOfProject(): string[] {
  const folder = mkdtempSync(join(tmpdir(), 'browsers-'));
  const file = join(folder, 'browsers.json');
  try {
    // The settings of the template refuse to be read without an address.
    const env = { ...process.env, BROWSERS_FILE: file, BASE_URL: 'http://127.0.0.1' };
    const list = ['test', '--list', '--reporter', LIST_BROWSERS];
    const { error, stdout, stderr } = spawnSync('playwright', list, { env, encoding: 'utf8' });
    if (error) throw new CheckFailed(`Could not start playwright: ${error.message}`);
    // A mistake in a test fails the list too. The tests themselves say it better.
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
    throw new CheckFailed(
      `Playwright could not list the browsers of the project:\n${stdout}${stderr}`,
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * Installs the browsers that Playwright names like this, when they are not there yet.
 * On a build machine also the system libraries that they need, which takes root rights.
 */
export function installBrowsers(names: string[]): void {
  if (process.env.CI) installLibraries(names);
  run('playwright', ['install', '--only-shell', ...names]);
}

/**
 * The libraries are some 220 MB. GitHub's machines get them from a mirror of their own,
 * which is the fastest, but now and then gives one of them 100 kB per second. apt-get
 * goes to another mirror only when one fails. So what is not there after a minute comes
 * from Ubuntu's own mirror, which is slower and steady. What is there already stays.
 */
export function installLibraries(names: string[], limits = LIMITS): void {
  const codename = codenameOfUbuntu();
  // Another kind of machine has other mirrors.
  if (codename === undefined) {
    run('playwright', ['install-deps', ...names]);
    return;
  }
  const install = ['playwright', 'install-deps', ...names];
  const folder = mkdtempSync(join(tmpdir(), 'libraries-'));
  try {
    let status = asRoot(install, folder, '', limits.first);
    if (status === TOO_SLOW) {
      console.log(
        `\nThe libraries were not here within ${limits.first} seconds. The rest comes from archive.ubuntu.com.\n`,
      );
      status = asRoot(install, folder, ownMirror(folder, codename), limits.second);
    }
    if (status === TOO_SLOW) {
      throw new CheckFailed(
        `both mirrors of Ubuntu were too slow for the libraries that the browsers need. Nothing is wrong with the project: try again later.`,
      );
    }
    if (status !== 0) throw new CheckFailed('playwright install-deps failed.');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function codenameOfUbuntu(): string | undefined {
  const file = '/etc/os-release';
  if (process.platform !== 'linux' || process.arch !== 'x64' || !existsSync(file)) return undefined;
  const about = readFileSync(file, 'utf8');
  return /^ID=ubuntu$/m.test(about) ? /^VERSION_CODENAME=(\w+)$/m.exec(about)?.[1] : undefined;
}

// Stops a command and all that it started when the file is not there in time. The file
// says that the download is done: what comes after it must not be cut off. The command
// has a group of its own for that, so a stop from outside has to be passed on.
const WITHIN = `downloaded=$1 left=$(($2 * 5)); shift 2
setsid "$@" &
command=$!
trap 'kill -- "-$command"' INT TERM HUP
while kill -0 "$command" 2>/dev/null && [ ! -e "$downloaded" ]; do
  if [ "$left" -le 0 ]; then kill -- "-$command"; wait "$command"; exit ${TOO_SLOW}; fi
  sleep 0.2; left=$((left - 1))
done
wait "$command"`;

function asRoot(
  command: string[],
  folder: string,
  settings: string,
  seconds: number,
): number | null {
  const [file, downloaded] = [join(folder, 'apt.conf'), join(folder, 'downloaded')];
  // apt-get runs this right before it starts to install.
  writeFileSync(file, `DPkg::Pre-Invoke { "touch '${downloaded}'"; };\n${settings}`);
  const environment = ['env', `PATH=${process.env.PATH}`, `APT_CONFIG=${file}`];
  const within = ['sh', '-c', WITHIN, 'sh', downloaded, String(seconds), ...command];
  const [program = '', ...args] = [
    ...(process.getuid?.() === 0 ? [] : ['sudo']),
    ...environment,
    ...within,
  ];
  const { status, error } = spawnSync(program, args, { stdio: 'inherit' });
  if (error) throw new CheckFailed(`Could not start ${program}: ${error.message}`);
  return status;
}

/** Leaves out every other source of packages of this machine, and keeps what it knows of those. */
function ownMirror(folder: string, codename: string): string {
  const list = join(folder, 'sources.list');
  const key = '[signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg]';
  const lines = ['', '-updates', '-security'].map(
    (part) =>
      `deb ${key} http://archive.ubuntu.com/ubuntu ${codename}${part} main restricted universe multiverse\n`,
  );
  writeFileSync(list, lines.join(''));
  const only = [`Dir::Etc::sourcelist "${list}"`, 'Dir::Etc::sourceparts "-"'];
  return [...only, 'APT::Get::List-Cleanup "false"'].map((setting) => `${setting};\n`).join('');
}
