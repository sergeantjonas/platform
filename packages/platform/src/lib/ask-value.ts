import { spawnSync } from 'node:child_process';
import { buffer } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { CheckFailed } from './run.ts';

/** The lines of one paste arrive closer together than this. */
const PASTE_MS = 300;

const CTRL_D = '\x04';
const ENDS = ['\r', '\n', CTRL_D];
/** What some terminals put around a paste. */
const PASTE_MARKS = ['\x1b[200~', '\x1b[201~'];

export type Typing = {
  /** Asks for one line. Throws when something else came before it or right after it. */
  ask: (question: string) => Promise<string>;
  /** Shows again what is typed. Returns whether more came in after the answer. */
  end: () => Promise<boolean>;
};

/**
 * Hides what is typed from here on, and not only while it asks: someone can paste
 * a secret before the question is there, and the end of a slow paste can come after
 * it. When the input is a file or another command, all of that is the answer.
 */
export function hideTyping(): Typing {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) return { ask: readAll, end: async () => false };

  let typed = '';
  stdin.setEncoding('utf8');
  stdin.setRawMode(true);
  // That also takes Ctrl+C away, which has to stop a command that waits for GitHub.
  spawnSync('stty', ['isig'], { stdio: ['inherit', 'ignore', 'ignore'] });
  stdin.on('data', (text: string) => {
    typed += text;
  });
  /** Until nothing has come in for a while. */
  const untilQuiet = async () => {
    for (let known = -1; known !== typed.length; ) {
      known = typed.length;
      await sleep(PASTE_MS);
    }
  };

  return {
    async ask(question) {
      await untilQuiet();
      if (typed !== '') {
        throw new CheckFailed(
          'something was typed before the question, and it can be on the screen. Nothing was sent. If it was the value, clear the terminal, and wait for the question the next time.',
        );
      }
      stdout.write(`${question}: `);
      while (!ENDS.some((end) => typed.includes(end))) await sleep(20);
      await untilQuiet();
      stdout.write('\n');
      const [line = '', ...more] = PASTE_MARKS.reduce(
        (text, mark) => text.replaceAll(mark, ''),
        typed,
      )
        .replaceAll('\r\n', '\r')
        .replaceAll('\n', '\r')
        .replaceAll(CTRL_D, '\r')
        .split('\r');
      typed = '';
      if (more.join('') === '' && more.length === 1) return withoutErased(line).trim();
      throw new CheckFailed(
        'that has more than one line, and nothing was sent. Put it in a file, and give that as the input: pnpm platform secret <NAME> < <file>',
      );
    },
    async end() {
      await untilQuiet();
      stdin.setRawMode(false);
      stdin.pause();
      return typed !== '';
    },
  };
}

/** The terminal itself does nothing any more with backspace and Ctrl+U. */
function withoutErased(line: string): string {
  const left: string[] = [];
  for (const character of line) {
    if (character === '\x15') left.length = 0;
    else if (character === '\x7f' || character === '\b') left.pop();
    else left.push(character);
  }
  return left.join('');
}

async function readAll(): Promise<string> {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await buffer(process.stdin));
    // An editor puts an end at the last line, which is no part of the value.
    return text.replace(/[\r\n]+$/, '');
  } catch {
    throw new CheckFailed('the input is not text.');
  }
}
