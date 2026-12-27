import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, test } from 'vitest';

const PACKAGE = join(import.meta.dirname, '..');
const IMAGE = `node:${process.versions.node}-trixie-slim`;
// As GitHub's machines are. Ubuntu's own mirror has nothing for another.
const PLATFORM = 'linux/amd64';

// In the place of Playwright, which only passes on to apt-get. It says from where that
// would get the libraries, and then does what the test is about.
const PLAYWRIGHT = `#!/bin/sh
list=$(sed -n 's/^Dir::Etc::sourcelist "\\(.*\\)";$/\\1/p' "$APT_CONFIG")
mirror=\${list:+$(sed -n 's/.*\\(http[^ ]*\\) .*/\\1/p' "$list" | sort -u)}
echo "$* from \${mirror:-the usual mirror}"
trap 'echo stopped; exit 1' TERM
unpack() { sh -c "$(sed -n 's/^DPkg::Pre-Invoke { "\\(.*\\)"; };$/\\1/p' "$APT_CONFIG")"; }
case "$DOES" in
  'is quick') unpack ;;
  'has nothing to do') ;;
  'is slow') [ -n "$list" ] || sleep 60; unpack ;;
  'unpacks for long') unpack; sleep 4 ;;
  'is always slow') sleep 60 ;;
  fails) exit 100 ;;
esac
echo installed
`;

let folder: string;
beforeAll(async () => {
  // Not on the clock of a test.
  await promisify(execFile)('docker', ['pull', '--quiet', '--platform', PLATFORM, IMAGE]);
  folder = mkdtempSync(join(tmpdir(), 'browsers-'));
  writeFileSync(join(folder, 'playwright'), PLAYWRIGHT, { mode: 0o755 });
  writeFileSync(join(folder, 'os-release'), 'ID=ubuntu\nVERSION_CODENAME=noble\n');
}, 120_000);
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** Installs them on a machine with Ubuntu, where each mirror gets two seconds. */
async function install(does: string) {
  const code = `import { installLibraries } from '/platform/src/lib/browsers.ts';
try { installLibraries(['webkit'], { first: 2, second: 2 }); } catch (error) { console.log('✗ ' + error.message); }`;
  const started = performance.now();
  const { stdout, stderr } = await promisify(execFile)(
    'docker',
    [
      ...['run', '--rm', '--init', '--platform', PLATFORM, '--env', `DOES=${does}`],
      ...['--volume', `${PACKAGE}:/platform:ro`],
      ...['--volume', `${folder}/playwright:/usr/local/bin/playwright:ro`],
      ...['--volume', `${folder}/os-release:/etc/os-release:ro`],
      ...[IMAGE, 'node', '--input-type=module', '--eval', code],
    ],
    { timeout: 100_000 },
  );
  const said = stdout.split('\n').filter(Boolean);
  return { said, stderr, seconds: (performance.now() - started) / 1_000 };
}

const USUAL = 'install-deps webkit from the usual mirror';
const OWN = 'install-deps webkit from http://archive.ubuntu.com/ubuntu';
const REST =
  'The libraries were not here within 2 seconds. The rest comes from archive.ubuntu.com.';

test.concurrent.each([
  ['is quick', [USUAL, 'installed']],
  ['has nothing to do', [USUAL, 'installed']],
  // Once the download is done, nothing may cut it off.
  ['unpacks for long', [USUAL, 'installed']],
  ['is slow', [USUAL, 'stopped', REST, OWN, 'installed']],
  [
    'is always slow',
    [USUAL, 'stopped', REST, OWN, 'stopped', expect.stringMatching(/^✗ both mirrors .* too slow/)],
  ],
  ['fails', [USUAL, '✗ playwright install-deps failed.']],
])('an apt-get that %s', { timeout: 120_000 }, async (does, wanted) => {
  const { said, stderr, seconds } = await install(does);
  expect(said, stderr).toEqual(wanted);
  // What was stopped does not go on in the background.
  expect(seconds).toBeLessThan(40);
});
