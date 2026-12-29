import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { hasPackages, inPackages, needPackagesWith } from '../lib/packages.ts';
import { readProject } from '../lib/project.ts';
import { CheckFailed, run } from '../lib/run.ts';

export async function api(share?: string): Promise<void> {
  const { examples } = readProject();
  // Vitest refuses more parts than there are files, unless a part may be empty.
  const only = share === undefined ? [] : [`--shard=${share}`, '--passWithNoTests'];
  let command: [string, string[]] = ['vitest', ['run', ...only]];
  if (hasPackages()) {
    needPackagesWith('test');
    command = ['pnpm', inPackages('test', ...only)];
  }
  // The first part has a file as soon as there is one. So when that is empty there are no
  // tests at all, which Vitest refuses by itself when it runs them in one go.
  if (share?.startsWith('1/')) await runWithTests(...command, examples);
  else run(...command, examples);
}

const NONE = 'No test files found';

/** Shows what the command says, and fails when it says that it found no tests. */
async function runWithTests(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const child = spawn(command, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  });
  let said = '';
  for (const [stream, screen] of [
    [child.stdout, process.stdout],
    [child.stderr, process.stderr],
  ] as const) {
    stream.setEncoding('utf8').on('data', (text: string) => {
      said += text;
      screen.write(text);
    });
  }
  // Only then has all of it arrived.
  const [code] = await once(child, 'close').catch((error) => {
    throw new CheckFailed(`Could not start ${command}: ${error.message}`);
  });
  if (code !== 0) throw new CheckFailed(`${command} ${args[0] ?? ''} failed.`);
  if (said.includes(NONE)) {
    throw new CheckFailed('Vitest found no test files, here or in one of the packages.');
  }
}
