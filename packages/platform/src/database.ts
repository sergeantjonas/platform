import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { constants } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATABASE, SERVICE } from './lib/database.ts';
import {
  letIn,
  localUrl,
  needDatabaseImage,
  ownDatabaseService,
  runMigrations,
} from './lib/postgres.ts';
import { readProject } from './lib/project.ts';
import { PROJECT_FILE } from './lib/project-file.ts';
import { CheckFailed, needDocker, read, WrongUse } from './lib/run.ts';

const TRIES = 4;

/**
 * Gives a command the project's own database on this machine, or starts that
 * over. The data stays between two runs.
 */
export async function database(args: string[]): Promise<void> {
  const [what, ...command] = args;
  if (what === 'run' && command.length > 0) return run(command);
  if (what === 'reset' && command.length === 0) return reset();
  throw new WrongUse('Give `run` with the command that needs the database, or `reset`.');
}

async function run([file = '', ...args]: string[]): Promise<void> {
  const { name, database } = readProject();
  if (database === undefined) {
    throw new CheckFailed(
      `${PROJECT_FILE} asks for no database. Add \`"database": "${DATABASE}"\` to it.`,
    );
  }
  needDocker();
  const url = await start(name);
  try {
    runMigrations(url);
  } catch (error) {
    if (!(error instanceof CheckFailed)) throw error;
    throw new CheckFailed(
      `${error.message}\nWhen a migration was changed after it ran here, start over with \`pnpm platform database reset\`.`,
    );
  }

  const child = spawn(file, args, {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: url },
  });
  // The terminal sends Ctrl+C to the command as well, which decides what it does.
  process.on('SIGINT', () => {});
  for (const signal of ['SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => child.kill(signal));
  }
  const [code, signal] = await once(child, 'exit').catch((error) => {
    throw new CheckFailed(`Could not start ${file}: ${error.message}`);
  });
  process.exit(code ?? 128 + constants.signals[signal as NodeJS.Signals]);
}

// No project can be called this: names have no underscore.
const composeOf = (project: string) => [
  ...['compose', '--progress', 'quiet', '--project-name', `${project}_dev`],
  // Not the project's .env, which is for its server.
  ...['--env-file', '/dev/null'],
];

/** Does nothing when it already runs with these settings. Returns its address. */
async function start(project: string): Promise<string> {
  needDatabaseImage();
  const compose = composeOf(project);
  const service = {
    ...ownDatabaseService('data'),
    ports: ['127.0.0.1::5432'],
    // Docker has room for about 30 networks of their own.
    network_mode: 'bridge',
  };
  const content = { services: { [SERVICE]: service }, volumes: { data: {} } };
  const up = () =>
    spawnSync('docker', [...compose, '--file', '-', 'up', '--detach'], {
      // JSON is valid YAML, and needs no library to write.
      input: JSON.stringify(content),
      encoding: 'utf8',
    });
  let { status, stderr } = up();
  // Two commands can start it at the same moment. The next try then finds it there.
  for (let left = TRIES - 1; status !== 0 && left > 0; left -= 1) {
    await sleep(500);
    ({ status, stderr } = up());
  }
  if (status !== 0) {
    throw new CheckFailed(`Docker Compose could not start the database:\n${stderr.trim()}`);
  }
  await letIn([...compose, 'exec', '--no-TTY', SERVICE]);
  const port = Number(
    read('docker', [...compose, 'port', SERVICE, '5432'])
      ?.split(':')
      .at(-1),
  );
  if (!port) throw new CheckFailed('Docker does not say on which port the database is.');
  return localUrl(port);
}

/** Also for a project that asks for no database any more, and left one here. */
function reset(): void {
  const { name } = readProject();
  needDocker();
  if (
    read('docker', [...composeOf(name), 'down', '--volumes', '--timeout', '0'], 'show') ===
    undefined
  ) {
    throw new CheckFailed('Docker Compose could not remove the database.');
  }
  console.log(
    `The database of ${name} on this machine is gone. The next \`platform database run\` makes an empty one. A server that still runs has to start again for that.`,
  );
}
