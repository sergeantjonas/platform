import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { findServer, findServerIfPossible } from '../src/lib/server.ts';

// Instead of ssh, this gives the copy of the list that a server has. One without a
// file here cannot be reached.
const SSH = `#!/bin/sh
for word in "$@"; do
  case "$word" in vyoh*) server=$word; break;; esac
done
cat >/dev/null
echo "$server" >>"$SERVERS/asked"
cat "$SERVERS/$server.json" 2>/dev/null || exit 255
`;

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'servers-'));
  writeFileSync(join(folder, 'ssh'), SSH, { mode: 0o755 });
  vi.stubEnv('PATH', `${folder}:${process.env.PATH}`);
  vi.stubEnv('SERVERS', folder);
  return () => rmSync(folder, { recursive: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const LIST = { projects: [{ name: 'hello' }, { name: 'pulse', server: 'vyoh-argus' }] };
const keepList = (server: string) =>
  writeFileSync(join(folder, `${server}.json`), JSON.stringify(LIST));

test('any server knows where a project is', () => {
  keepList('vyoh');
  expect(findServer('hello')).toBe('vyoh');
  expect(findServer('pulse')).toBe('vyoh-argus');
  expect(() => findServer('gone')).toThrow('gone is not on the list of projects.');
});

test('the second server is asked when the first cannot be reached', () => {
  keepList('vyoh-argus');
  expect(findServer('pulse')).toBe('vyoh-argus');
  rmSync(join(folder, 'vyoh-argus.json'));
  expect(() => findServer('pulse')).toThrow(
    'neither vyoh nor vyoh-argus says which of them has pulse',
  );
});

test.each([
  ['nothing', ''],
  ['no list', '{}'],
  ['an option of ssh', '{"projects":[{"name":"pulse","server":"-oProxyCommand=touch hacked"}]}'],
])('a server that gives %s is passed over', (_, text) => {
  writeFileSync(join(folder, 'vyoh.json'), text);
  expect(() => findServer('pulse')).toThrow('neither vyoh nor vyoh-argus');
  keepList('vyoh-argus');
  expect(findServer('pulse')).toBe('vyoh-argus');
});

test('after a failed deploy, not knowing the server is no failure of its own', () => {
  vi.stubEnv('CI', '');
  expect(findServerIfPossible('pulse')).toBeUndefined();
  keepList('vyoh');
  expect(findServerIfPossible('pulse')).toBe('vyoh-argus');
  // The pipeline has no key for a server, and does not try.
  rmSync(join(folder, 'asked'));
  vi.stubEnv('CI', 'true');
  expect(findServerIfPossible('pulse')).toBeUndefined();
  expect(existsSync(join(folder, 'asked'))).toBe(false);
});
