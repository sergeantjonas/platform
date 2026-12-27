import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';

const FILE = join(import.meta.dirname, '../src/lib/ask-value.ts');
// Says only how long the value is, as nothing may ever print it.
const ASK = `const { askValue } = await import(${JSON.stringify(FILE)});
await askValue('The value').then(
  (value) => console.log(\`got \${Buffer.from(value).toString('hex')}\`),
  (error) => console.log(\`refused: \${error.message}\`),
);
process.exit();`;
const node = [process.execPath, '--input-type=module', '--eval', ASK];
const hex = (text: string) => Buffer.from(text).toString('hex');

// Node cannot make a terminal, so Python does. It types once it was asked, and
// prints everything that such a terminal shows.
const TERMINAL = `import os, pty, sys
child, screen = pty.fork()
if child == 0: os.execvp(sys.argv[2], sys.argv[2:])
shown = b""
while True:
    try: new = os.read(screen, 4096)
    except OSError: break
    if not new: break
    if b"The value: " in shown + new and b"The value: " not in shown:
        os.write(screen, sys.argv[1].encode())
    shown += new
sys.stdout.buffer.write(shown)`;
const inTerminal = async (typed: string) =>
  (await promisify(execFile)('python3', ['-I', '-c', TERMINAL, typed, ...node])).stdout;

test('a terminal shows nothing of what is typed', async () => {
  const shown = await inTerminal('a real $value\r');
  expect(shown).toContain(`got ${hex('a real $value')}`);
  expect(shown).not.toContain('real');
});

test('a paste of several lines is refused as a whole', async () => {
  for (const typed of ['first line\rsecond line\r', 'first line\rsecond line']) {
    const shown = await inTerminal(typed);
    expect(shown).toContain('refused: that has more than one line');
    expect(shown).not.toMatch(/first|second/);
  }
});

test('Ctrl+C and an empty end stop it', async () => {
  expect(await inTerminal('half\x03')).toContain('refused: it was stopped');
  expect(await inTerminal('\x04')).toContain('refused: there was no value');
});

test('a file is taken as it is, without the end of its last line', async () => {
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
  expect(await fromFile(`${key}\n`)).toBe(`got ${hex(key)}\n`);
  expect(await fromFile(Buffer.from([0xff, 0xfe, 0x00]))).toBe('refused: the input is not text.\n');
});
