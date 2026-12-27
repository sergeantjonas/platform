import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';

const FILE = join(import.meta.dirname, '../src/lib/ask-value.ts');
// As the command does it: something slow before the question, and after the answer.
// It says the value as numbers, so that nothing but the terminal can show it as text.
const ASK = `const { hideTyping } = await import(${JSON.stringify(FILE)});
const typing = hideTyping();
const slow = () => new Promise((resolve) => setTimeout(resolve, 500));
console.log('started');
await slow();
await typing.ask('The value').then(
  async (value) => {
    console.log('got ' + Buffer.from(value).toString('hex'));
    await slow();
  },
  (error) => console.log('refused: ' + error.message),
);
console.log((await typing.end()) ? 'and more' : 'and no more');
process.exit();`;
const node = [process.execPath, '--input-type=module', '--eval', ASK];
const hex = (text: string) => Buffer.from(text).toString('hex');

// Node cannot make a terminal, so Python does. It types each text once the one
// before it in the list is on the screen, and prints everything that was there.
const TERMINAL = `import json, os, pty, sys
steps = json.loads(sys.argv[1])
child, screen = pty.fork()
if child == 0: os.execvp(sys.argv[2], sys.argv[2:])
shown = b""
while True:
    try: new = os.read(screen, 4096)
    except OSError: break
    if not new: break
    shown += new
    while steps and steps[0][0].encode() in shown:
        os.write(screen, steps.pop(0)[1].encode())
sys.stdout.buffer.write(shown)`;

/** What the terminal shows when somebody types these texts, each after another one. */
async function inTerminal(...steps: [after: string, typed: string][]): Promise<string> {
  // The shell stays when Ctrl+C ends the command, and says how the terminal is left.
  const inShell = ['sh', '-c', 'trap : INT; "$@"; stty -a', 'sh', ...node];
  const args = ['-I', '-c', TERMINAL, JSON.stringify(steps), ...inShell];
  const { stdout } = await promisify(execFile)('python3', args, { timeout: 25_000 });
  // What is typed after the command has to show again.
  expect(stdout).toMatch(/[ ;]icanon/);
  expect(stdout).toMatch(/[ ;]echo[ ;]/);
  return stdout;
}
const ASKED = 'The value: ';
// Every command waits up to a second by itself, and GitHub's machine is busy with other
// tests at the same time.
const SLOW = { timeout: 30_000 };

describe.concurrent('a terminal', SLOW, () => {
  test('shows nothing of what is typed', async ({ expect }) => {
    const shown = await inTerminal([ASKED, 'a real $valux\x7fe\r']);
    expect(shown).toContain(`got ${hex('a real $value')}`);
    expect(shown).toContain('and no more');
    expect(shown).not.toMatch(/real|valu[xe]\r/);
  });

  test('takes a long line whole, and a paste with marks around it', async ({ expect }) => {
    const long = 'x'.repeat(5_000);
    expect(await inTerminal([ASKED, `${long}\r`])).toContain(`got ${hex(long)}`);
    const pasted = await inTerminal([ASKED, '\x1b[200~pasted\x1b[201~\r']);
    expect(pasted).toContain(`got ${hex('pasted')}`);
  });

  test('refuses what came before the question', async ({ expect }) => {
    const shown = await inTerminal(['started', 'early\r']);
    expect(shown).toContain('refused: something was typed before the question');
    expect(shown).not.toMatch(/early|got/);
  });

  test('refuses a paste of several lines', async ({ expect }) => {
    for (const typed of ['first\rsecond\r', 'first\rsecond', 'first\nsecond\n']) {
      const shown = await inTerminal([ASKED, typed]);
      expect(shown).toContain('refused: that has more than one line');
      expect(shown).not.toMatch(/first|second/);
    }
  });

  test('keeps the end of a slow paste away from the shell, and says so', async ({ expect }) => {
    const shown = await inTerminal([ASKED, 'first\r'], ['got ', 'second\r']);
    expect(shown).toContain('and more');
    expect(shown).not.toMatch(/first|second/);
  });

  test('is stopped by Ctrl+C at any moment', async ({ expect }) => {
    for (const after of ['started', ASKED]) {
      const shown = await inTerminal([after, '\x03']);
      expect(shown).not.toMatch(/got|refused|no more/);
    }
  });

  // A shell that gets it back shows again what is typed, also after `fg`.
  test('cannot be put aside with Ctrl+Z', async ({ expect }) => {
    expect(await inTerminal([ASKED, 'one\x1atwo\r'])).toContain(`got ${hex('one\x1atwo')}`);
  });

  test('takes one Enter more for what it is', async ({ expect }) => {
    const shown = await inTerminal([ASKED, 'a value\r\r'], ['got ', '\r']);
    expect(shown).toContain(`got ${hex('a value')}`);
    expect(shown).toContain('and no more');
  });
});

test('a file is taken as it is, without the end of its last line', SLOW, async () => {
  const fromFile = async (input: string | Buffer) => {
    const child = spawn(node[0] ?? '', node.slice(1), { stdio: ['pipe', 'pipe', 'inherit'] });
    let said = '';
    child.stdout.on('data', (text) => {
      said += text;
    });
    child.stdin.end(input);
    await once(child, 'close');
    return said;
  };
  const key = '-----BEGIN KEY-----\nabc\n-----END KEY-----';
  expect(await fromFile(`${key}\n\n`)).toContain(`got ${hex(key)}\n`);
  expect(await fromFile(Buffer.from([0xff, 0xfe, 0x00]))).toContain(
    'refused: the input is not text',
  );
});
