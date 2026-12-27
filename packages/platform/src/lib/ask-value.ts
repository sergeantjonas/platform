import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { CheckFailed } from './run.ts';

/** The lines of one paste arrive closer together than this. */
const PASTE_MS = 300;

/**
 * Asks for a secret value and shows nothing of it. When the input is a file or
 * another command, all of that is the value, without the end of its last line.
 */
export async function askValue(question: string): Promise<string> {
  if (process.stdin.isTTY) return askInTerminal(question);
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await buffer(process.stdin));
    return text.replace(/\r?\n$/, '');
  } catch {
    throw new CheckFailed('the input is not text.');
  }
}

async function askInTerminal(question: string): Promise<string> {
  // What is typed goes to the output of the question, so that is nowhere.
  const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
  const terminal = createInterface({
    input: process.stdin,
    output: nowhere,
    terminal: true,
    historySize: 0,
  });
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const lines: string[] = [];
  let timer: NodeJS.Timeout | undefined;
  terminal.on('line', (line) => {
    lines.push(line);
    clearTimeout(timer);
    // What comes after the first line would otherwise end up in the shell, on screen.
    timer = setTimeout(resolve, PASTE_MS);
  });
  terminal.on('SIGINT', () => reject(new CheckFailed('it was stopped, and nothing was sent.')));
  terminal.on('close', () => reject(new CheckFailed('there was no value, and nothing was sent.')));
  process.stdout.write(`${question}: `);
  try {
    await promise;
    if (terminal.line !== '') lines.push(terminal.line);
  } finally {
    clearTimeout(timer);
    terminal.close();
    process.stdout.write('\n');
  }
  const [value = '', ...more] = lines;
  if (more.length === 0) return value.trim();
  throw new CheckFailed(
    'that has more than one line, and nothing was sent. Put it in a file, and give that as the input: pnpm platform secret <NAME> < <file>',
  );
}
