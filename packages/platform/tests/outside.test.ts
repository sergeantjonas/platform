import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { api, readSignIn } from '../src/lib/github.ts';
import { readInUse } from '../src/lib/server.ts';
import { readAnswer } from '../src/lib/visit.ts';

// What `launch` hears from outside, as it was on 2026-12-25.

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'gh-'));
  vi.stubEnv('PATH', `${folder}${delimiter}${process.env.PATH}`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true });
});

/** Puts a script in the place of `gh`. */
function gh(script: string): void {
  writeFileSync(join(folder, 'gh'), `#!/bin/sh\n${script}\n`);
  chmodSync(join(folder, 'gh'), 0o755);
}

test('what is not on GitHub is not an error, and a change that is refused is one', () => {
  gh('cat > /dev/null; echo "gh: Not Found (HTTP 404)" >&2; exit 1');
  expect(api('repos/me/nothing')).toBeUndefined();
  expect(() => api('repos/me/nothing', { method: 'PATCH' })).toThrow(
    'GitHub did not accept PATCH repos/me/nothing: gh: Not Found (HTTP 404)',
  );
  gh('echo "gh: Bad credentials (HTTP 401)" >&2; exit 1');
  expect(() => api('user')).toThrow('Bad credentials');
});

test('an answer without a text says that it is there', () => {
  gh('exit 0');
  expect(api('repos/me/notes/vulnerability-alerts')).toBe(true);
});

test('a change is sent as JSON', () => {
  gh('echo "{\\"args\\": \\"$*\\", \\"sent\\": $(cat)}"');
  expect(api('user/repos', { method: 'POST', body: { name: 'notes' } })).toEqual({
    args: 'api user/repos --method POST --input -',
    sent: { name: 'notes' },
  });
});

test('the sign-in says who it is and what it may do', () => {
  gh(`if [ "$1" = config ]; then echo ssh; exit; fi
printf 'HTTP/2.0 200 OK\\r\\nX-Accepted-Oauth-Scopes: \\r\\nX-Oauth-Scopes: gist, read:org, repo\\r\\n\\r\\n{"login":"me"}'`);
  expect(readSignIn()).toEqual({
    login: 'me',
    rights: ['gist', 'read:org', 'repo'],
    protocol: 'ssh',
  });
  gh(`printf 'HTTP/2.0 200 OK\\r\\n\\r\\n{"login":"me"}'`);
  expect(readSignIn()).toMatchObject({ rights: [], protocol: 'https' });
});

test('the server says which names, folders, databases and ports are in use', () => {
  const answer = `engram-prod
hello
/
hello
history.jsonl
/
notes
/
LISTEN 0      4096   127.0.0.1:55432 0.0.0.0:*
LISTEN 0      511      0.0.0.0:443   0.0.0.0:*
LISTEN 0      128         [::]:22       [::]:*`;
  expect(readInUse(answer)).toEqual({
    names: ['engram-prod', 'hello'],
    folders: ['hello', 'history.jsonl'],
    databases: ['notes'],
    ports: [55432, 443, 22],
  });
  expect(readInUse('hello\n/\nhello\n/\n/\nLISTEN 0 511 0.0.0.0:443 0.0.0.0:*')).toEqual({
    names: ['hello'],
    folders: ['hello'],
    databases: [],
    ports: [443],
  });
});

test('an address says what is there', () => {
  const version = '{"status":"ok","commit":"e228941","deployNumber":10}';
  expect(readAnswer(200, version)).toEqual({ deployNumber: 10, commit: 'e228941' });
  expect(readAnswer(404, '<main><h1>Nothing here</h1>')).toBe('nothing here');
  expect(readAnswer(503, '<title>Not running</title>')).toBe('not running');
  // The notify hub, Engram, a media site, and a page on GitHub.
  expect(readAnswer(200, '{"status":"ok","service":"notify"}')).toBe('something else');
  expect(readAnswer(200, '<!doctype html>')).toBe('something else');
  expect(readAnswer(302, '<title>302 Found</title>')).toBe('something else');
  expect(readAnswer(404, '<title>Site not found</title>')).toBe('something else');
});
