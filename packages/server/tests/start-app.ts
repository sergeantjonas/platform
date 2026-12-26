import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll } from 'vitest';

const running = new Set<ChildProcess>();
// Not after each test, because some run at the same time.
afterAll(() => {
  for (const child of running) child.kill('SIGKILL');
  running.clear();
});

/** Starts an app, and gives its address, its log and a way to stop it. */
export async function startApp(file = 'app.ts', env: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, [join(import.meta.dirname, file)], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '0',
      COMMIT: 'abc',
      DEPLOY_NUMBER: '3',
      LOG_LEVEL: 'info',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  running.add(child);
  const log: { msg: string; [field: string]: unknown }[] = [];
  const lines = createInterface({ input: child.stdout });
  await new Promise<void>((resolve, reject) => {
    child.once('exit', () => reject(new Error('The app stopped before it had started.')));
    lines.on('line', (line) => {
      log.push(JSON.parse(line));
      if (log.at(-1)?.msg === 'started') resolve();
    });
  });
  const address = log.map(({ msg }) => /http:\S+/.exec(msg)?.[0]).find(Boolean);
  const stop = async (signal: NodeJS.Signals = 'SIGTERM') => {
    const since = performance.now();
    child.kill(signal);
    const [code] = await once(child, 'close');
    return { code, seconds: (performance.now() - since) / 1_000 };
  };
  return { address, log, stop };
}
